// 智慧防詐查詢：POST /functions/v1/fraud-check  { number }
//
// 流程：登入與權限（tools.fraud_check）→ libphonenumber 統一格式（無效號碼不呼叫外部服務）→ 限流（每分鐘 10、每日 50）
//      → 讀快取（外部證據 7 天有效）→ 快取過期才預扣 AI 點數、Tavily 精確搜尋 → 有含號碼的結果才用 Gemini 分類
//      → 規則計分（證據＋審核通過的使用者通報）→ 結算點數、寫入快取
// - 查無資料只會回「資料不足」，不會回「安全」
// - 不保存、不回傳持有人姓名或地址；外部證據只保留標題、網域、日期與判斷原因
// - 金鑰：TAVILY_API_KEY、GEMINI_API_KEY（Supabase Secrets）；SQL：20270112090000_fraud_check.sql
import { createClient } from 'npm:@supabase/supabase-js@2';
import { hashNumber, normalizePhone } from './lib/phone.ts';
import { CATEGORY_LABEL, type Evidence, fallbackSummary, LEVEL_LABEL, score } from './lib/rules.ts';
import { classify, maskPii, SearchError, tavilySearch, toEvidence } from './lib/search.ts';
import { queryProvider } from './lib/provider.ts';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const envKey = (name: string, legacy: string) => { try { const k = JSON.parse(Deno.env.get(name) ?? '{}').default; if (k) return k as string; } catch { /* 舊金鑰 */ } return Deno.env.get(legacy)!; };
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SECRET_KEY = envKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
const admin = createClient(SUPABASE_URL, SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const CACHE_DAYS = 7;
const DB_HINT = '資料庫尚未更新：請系統管理者在 Supabase SQL Editor 執行 20270112090000_fraud_check.sql';

class ApiError extends Error { constructor(public status: number, message: string, public code = 'ERROR') { super(message); } }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const fmt = (n: unknown) => Number(n ?? 0).toFixed(2);
// deno-lint-ignore no-explicit-any
function dbError(e: any) {
  if (e?.code === 'PGRST202' || e?.code === '42883' || e?.code === '42P01' || e?.code === 'PGRST205') return new ApiError(503, DB_HINT, 'DB_NOT_MIGRATED');
  const m = /^PT(\d{3})$/.exec(e?.code || '');
  return new ApiError(m ? Number(m[1]) : 500, m ? e.message : '資料庫錯誤，請稍後再試', m ? e.hint || 'DB_ERROR' : 'DB_ERROR');
}
const must = <T>({ data, error }: { data: T; error: unknown }) => { if (error) throw dbError(error); return data; };

async function authorize(req: Request) {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) throw new ApiError(401, '請先登入', 'NOT_LOGGED_IN');
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw new ApiError(401, '登入已失效，請重新登入', 'SESSION_EXPIRED');
  const prof = must(await admin.from('profiles').select('role_id, active, must_change_password').eq('id', data.user.id).maybeSingle()) as { role_id: string; active: boolean; must_change_password: boolean } | null;
  if (!prof?.active || prof.must_change_password) throw new ApiError(403, '帳號無法使用這個功能', 'FORBIDDEN');
  const perm = must(await admin.from('role_permissions').select('permission_key').eq('role_id', prof.role_id).eq('permission_key', 'tools.fraud_check').limit(1)) as unknown[];
  if (!perm.length) throw new ApiError(403, '沒有「智慧防詐查詢」權限，請聯絡系統管理員', 'FORBIDDEN');
  return data.user.id;
}

// 使用者通報：送出即計入（status = approved），同一人只算一次；申訴會降低分數
async function reportsOf(e164: string) {
  const rows = must(await admin.from('fraud_reports').select('kind, category, status, reporter').eq('e164', e164).neq('status', 'rejected').limit(500)) as { kind: string; category: string | null; status: string; reporter: string | null }[];
  const uniq = (list: typeof rows) => new Set(list.map((r) => r.reporter ?? `x${Math.random()}`)).size;
  const ok = rows.filter((r) => r.status === 'approved');
  return {
    approved: uniq(ok.filter((r) => r.kind === 'report')), disputes: uniq(ok.filter((r) => r.kind === 'dispute')),
    pending: rows.filter((r) => r.status === 'pending').length,
    categories: [...new Set(ok.filter((r) => r.kind === 'report' && r.category).map((r) => r.category as string))],
  };
}

async function prices() {
  const [svc, cfg] = await Promise.all([
    admin.from('cost_services').select('unit_price').eq('id', 'tavily').limit(1),
    admin.from('app_settings').select('value').eq('key', 'image_studio_limits').limit(1),
  ]);
  // deno-lint-ignore no-explicit-any
  const fl = (cfg.data?.[0]?.value as any)?.prices?.flashLite || { input: 0.30, output: 2.50 };
  return { tavily: Number(svc.data?.[0]?.unit_price) || 0.008, flIn: Number(fl.input) || 0.30, flOut: Number(fl.output) || 2.50 };
}

async function lookup(userId: string, input: unknown) {
  const phone = normalizePhone(input);
  if (!phone) throw new ApiError(422, '號碼格式不正確：請輸入台灣手機（09 開頭）、市話（含區碼）或含國碼的國際號碼', 'BAD_NUMBER');
  const now = new Date();
  // deno-lint-ignore no-explicit-any
  const cache = must(await admin.from('fraud_lookups').select('*').eq('e164', phone.e164).maybeSingle()) as any;
  const fresh = cache && Date.parse(cache.expires_at) > now.getTime();
  const reserve = must(await admin.rpc('fraud_reserve', { p_user: userId, p_hash: await hashNumber(phone.e164, SECRET_KEY.slice(-24)), p_cached: !!fresh })) as { ok: boolean; id?: string; message?: string; code?: string };
  if (!reserve.ok) throw new ApiError(429, reserve.message || '查詢太頻繁，請稍後再試', reserve.code || 'RATE_LIMIT');
  const logId = reserve.id!;

  let evidence: Evidence[] = fresh ? cache.evidence : [];
  let ai = fresh ? cache.ai : null;
  let searchedAt = fresh ? cache.searched_at : null;
  let searchError: string | null = null;
  let wallet: { charged: number; balance: number } | null = null;

  if (!fresh) {
    const tavilyKey = (Deno.env.get('TAVILY_API_KEY') || '').trim();
    if (!tavilyKey) {
      searchError = '尚未設定公開資料搜尋（TAVILY_API_KEY），目前只顯示使用者通報';
      await admin.from('fraud_query_log').update({ status: 'failed', usd: 0 }).eq('id', logId);
    } else {
      const p = await prices();
      const est = p.tavily + (1500 * p.flIn + 600 * p.flOut) / 1e6;
      const { data: h, error: he } = await admin.rpc('wallet_hold', { p_user: userId, p_tool: 'fraud', p_ref: logId, p_usd: est });
      if (he) { await admin.from('fraud_query_log').update({ status: 'failed', usd: 0 }).eq('id', logId); throw dbError(he); }
      // deno-lint-ignore no-explicit-any
      if (!(h as any)?.ok) {
        await admin.from('fraud_query_log').update({ status: 'failed', usd: 0 }).eq('id', logId);
        // deno-lint-ignore no-explicit-any
        throw new ApiError(402, `AI 點數不足（餘額 NT$${fmt((h as any)?.balance)}，這次需要 NT$${fmt((h as any)?.need)}），請洽管理員加值`, 'INSUFFICIENT_BALANCE');
      }
      try {
        const hits = await tavilySearch(phone.variants, phone.country, { apiKey: tavilyKey });
        let usd = p.tavily; let aiUsed = false; let aiOut = null;
        const geminiKey = (Deno.env.get('GEMINI_API_KEY') || '').trim();
        if (hits.length && geminiKey) {
          try {
            const r = await classify(phone.national, hits, { apiKey: geminiKey });
            aiOut = r.out; aiUsed = true;
            if (r.tokens) usd += (r.tokens.input * p.flIn + r.tokens.output * p.flOut) / 1e6;
          } catch (e) { console.error('fraud ai failed', (e as Error).message); }
        }
        evidence = toEvidence(hits, phone.variants, aiOut);
        ai = aiOut ? { summary: maskPii(aiOut.summary, 80), advice: maskPii(aiOut.advice, 60), used: true } : null;
        searchedAt = now.toISOString();
        const provider = await queryProvider(phone.e164);
        must(await admin.from('fraud_lookups').upsert({ e164: phone.e164, country: phone.country, line_type: phone.type, evidence, ai, provider, searched_at: searchedAt, expires_at: new Date(now.getTime() + CACHE_DAYS * 864e5).toISOString() }));
        await admin.from('fraud_query_log').update({ status: 'completed', usd: Math.round(usd * 1e4) / 1e4, ai_used: aiUsed }).eq('id', logId);
        const { data: st } = await admin.rpc('wallet_settle', { p_tool: 'fraud', p_ref: logId, p_usd: usd });
        // deno-lint-ignore no-explicit-any
        if ((st as any)?.ok && (st as any).charged != null) wallet = { charged: Number((st as any).charged), balance: Number((st as any).balance) };
      } catch (e) {
        await admin.rpc('wallet_release', { p_tool: 'fraud', p_ref: logId });
        await admin.from('fraud_query_log').update({ status: 'failed', usd: 0 }).eq('id', logId);
        if (!(e instanceof SearchError)) throw e;
        searchError = `${e.message}；目前只顯示使用者通報，未扣點`;
        if (cache) { evidence = cache.evidence; ai = cache.ai; searchedAt = cache.searched_at; } // 有舊資料時沿用並標示更新時間
      }
    }
  }

  const reports = await reportsOf(phone.e164);
  const r = score(evidence, reports, now.getTime());
  const text = r.level === 'insufficient' || !ai ? fallbackSummary(r.level, r.signals) : ai;
  return {
    number: { e164: phone.e164, national: phone.national, international: phone.international, country: phone.country, type: phone.typeLabel },
    level: r.level, levelLabel: LEVEL_LABEL[r.level], score: r.score,
    reports: { approved: reports.approved, disputes: reports.disputes, pending: reports.pending },
    types: r.types.map((t) => ({ key: t, label: CATEGORY_LABEL[t] })),
    evidence: r.evidence.filter((e) => e.fraud).map((e) => ({ ...e })),
    related: r.evidence.filter((e) => !e.fraud).length,
    signals: r.signals,
    conclusion: { summary: text.summary, advice: text.advice, ai: !!(ai && r.level !== 'insufficient') },
    searchedAt, cached: !!fresh, expiresAt: fresh ? cache.expires_at : searchedAt ? new Date(Date.parse(searchedAt) + CACHE_DAYS * 864e5).toISOString() : null,
    searchError, wallet,
    notes: ['來電號碼可能被偽造，顯示的號碼不一定是實際撥打者。', '門號可能已重新分配給他人，較舊的紀錄僅供參考。'],
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    if (req.method !== 'POST') throw new ApiError(405, '只接受 POST', 'METHOD');
    const userId = await authorize(req);
    // deno-lint-ignore no-explicit-any
    const body: any = await req.json().catch(() => ({}));
    return json(200, await lookup(userId, body?.number));
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError(500, '查詢失敗，請稍後再試', 'INTERNAL');
    if (!(e instanceof ApiError)) console.error('fraud-check error', (e as Error)?.message);
    return json(err.status, { error: { code: err.code, message: err.message } });
  }
});
