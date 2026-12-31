// 智慧防詐查詢：POST /functions/v1/fraud-check
//   { number }              電話號碼查詢
//   { kind: 'text', text }  簡訊與對話分析（原文不保存）
//   { kind: 'url', url }    可疑網址查詢（不連線到被查詢的網站）
//
// 流程：登入與權限（tools.fraud_check）→ libphonenumber 統一格式（無效號碼不呼叫外部服務）→ 限流（每分鐘 10、每日 50）
//      → 讀快取（外部證據 7 天有效）→ 快取過期才預扣 AI 點數、Tavily 精確搜尋 → 有含號碼的結果才用 Gemini 分類
//      → 規則計分（證據＋審核通過的使用者通報）→ 結算點數、寫入快取
// - 查無資料只會回「資料不足」，不會回「安全」
// - 不保存、不回傳持有人姓名或地址；外部證據只保留標題、網域、日期與判斷原因
// - 金鑰：TAVILY_API_KEY、GEMINI_API_KEY（Supabase Secrets）；SQL：20270112090000_fraud_check.sql、20270114090000_fraud_text_url.sql
import { createClient } from 'npm:@supabase/supabase-js@2';
import { hashNumber, normalizePhone } from './lib/phone.ts';
import { CATEGORY_LABEL, type Evidence, fallbackSummary, LEVEL_LABEL, score } from './lib/rules.ts';
import { classify, maskPii, SearchError, tavilySearch, toEvidence } from './lib/search.ts';
import { queryProvider } from './lib/provider.ts';
import { ageSignal, type BlockRow, candidates, isGovTw, parseModa, parseNpa, parseUrl, rdapRegistered, scoreUrl, SOURCES, type Source, urlSignals } from './lib/url.ts';
import { analyzeAi, extract, fallbackText, FLASH_LITE, maskText, ruleFlags, scoreText, TEXT_MAX } from './lib/text.ts';

declare const EdgeRuntime: { waitUntil: (p: Promise<unknown>) => void } | undefined;

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const envKey = (name: string, legacy: string) => { try { const k = JSON.parse(Deno.env.get(name) ?? '{}').default; if (k) return k as string; } catch { /* 舊金鑰 */ } return Deno.env.get(legacy)!; };
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SECRET_KEY = envKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
const admin = createClient(SUPABASE_URL, SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const CACHE_DAYS = 7;
const DB_HINT = '資料庫尚未更新：請系統管理者在 Supabase SQL Editor 執行防詐查詢的 SQL（20270112090000、20270114090000）';
const URL_CACHE_HOURS = 24;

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

async function reserveLog(userId: string, key: string, cached: boolean, kind: 'phone' | 'text' | 'url') {
  const reserve = must(await admin.rpc('fraud_reserve', { p_user: userId, p_hash: await hashNumber(key, SECRET_KEY.slice(-24)), p_cached: cached, p_kind: kind })) as { ok: boolean; id?: string; message?: string; code?: string };
  if (!reserve.ok) throw new ApiError(429, reserve.message || '查詢太頻繁，請稍後再試', reserve.code || 'RATE_LIMIT');
  return reserve.id!;
}

// 預扣點數；不足時把紀錄標為失敗並回 402
async function hold(userId: string, logId: string, est: number) {
  const { data: h, error: he } = await admin.rpc('wallet_hold', { p_user: userId, p_tool: 'fraud', p_ref: logId, p_usd: est });
  if (he) { await admin.from('fraud_query_log').update({ status: 'failed', usd: 0 }).eq('id', logId); throw dbError(he); }
  // deno-lint-ignore no-explicit-any
  const x = h as any;
  if (!x?.ok) {
    await admin.from('fraud_query_log').update({ status: 'failed', usd: 0 }).eq('id', logId);
    throw new ApiError(402, `AI 點數不足（餘額 NT$${fmt(x?.balance)}，這次需要 NT$${fmt(x?.need)}），請洽管理員加值`, 'INSUFFICIENT_BALANCE');
  }
}
async function settle(logId: string, usd: number) {
  const { data: st } = await admin.rpc('wallet_settle', { p_tool: 'fraud', p_ref: logId, p_usd: usd });
  // deno-lint-ignore no-explicit-any
  const x = st as any;
  return x?.ok && x.charged != null ? { charged: Number(x.charged), balance: Number(x.balance) } : null;
}
const release = async (logId: string) => { await admin.rpc('wallet_release', { p_tool: 'fraud', p_ref: logId }); await admin.from('fraud_query_log').update({ status: 'failed', usd: 0 }).eq('id', logId); };

async function lookup(userId: string, input: unknown) {
  const phone = normalizePhone(input);
  if (!phone) throw new ApiError(422, '號碼格式不正確：請輸入台灣手機（09 開頭）、市話（含區碼）或含國碼的國際號碼', 'BAD_NUMBER');
  const now = new Date();
  // deno-lint-ignore no-explicit-any
  const cache = must(await admin.from('fraud_lookups').select('*').eq('e164', phone.e164).maybeSingle()) as any;
  const fresh = cache && Date.parse(cache.expires_at) > now.getTime();
  const logId = await reserveLog(userId, phone.e164, !!fresh, 'phone');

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

// ── 政府涉詐網址清單：每天同步一次；第一次（清單是空的）同步完才查詢，之後在背景更新 ──
async function syncSource(src: Source) {
  if (!must(await admin.rpc('fraud_sync_claim', { p_source: src }))) return;
  try {
    const res = await fetch(SOURCES[src].url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows: BlockRow[] = src === 'moda' ? parseModa(await res.json()) : parseNpa(await res.text());
    if (!rows.length) throw new Error('清單是空的或格式不符');
    const uniq = [...new Map(rows.map((r) => [r.domain, { ...r, synced_at: new Date().toISOString() }])).values()];
    for (let i = 0; i < uniq.length; i += 500) must(await admin.from('fraud_url_blocklist').upsert(uniq.slice(i, i + 500)));
    await admin.from('fraud_sync_state').update({ rows: uniq.length, error: null }).eq('source', src);
  } catch (e) {
    console.error('fraud blocklist sync failed', src, (e as Error).message);
    await admin.from('fraud_sync_state').update({ error: String((e as Error).message).slice(0, 200) }).eq('source', src);
  }
}
async function ensureBlocklist() {
  const { count } = await admin.from('fraud_url_blocklist').select('domain', { count: 'exact', head: true });
  const run = Promise.all((Object.keys(SOURCES) as Source[]).map(syncSource));
  if (!count) await run.catch(() => {});
  else if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(run.catch(() => {}));
  else await run.catch(() => {});
}
async function blocklistHits(hosts: string[][]) {
  const all = [...new Set(hosts.flat())];
  if (!all.length) return [] as BlockRow[];
  return must(await admin.from('fraud_url_blocklist').select('domain, source, label, listed_on').in('domain', all)) as BlockRow[];
}
async function syncInfo() {
  const rows = (await admin.from('fraud_sync_state').select('source, synced_at, rows, error')).data ?? [];
  // deno-lint-ignore no-explicit-any
  return (rows as any[]).map((r) => ({ source: r.source, label: SOURCES[r.source as Source]?.label ?? r.source, syncedAt: r.synced_at, rows: r.rows, error: r.error ? '最近一次更新失敗，使用先前的資料' : null }));
}

// ── 可疑網址查詢 ──
async function checkUrl(userId: string, input: unknown) {
  const p = parseUrl(input);
  if (!p) throw new ApiError(422, '網址格式不正確：請貼上完整網址或網域（例如 example.com）', 'BAD_URL');
  const now = new Date();
  await ensureBlocklist();
  const block = await blocklistHits([candidates(p)]);
  // deno-lint-ignore no-explicit-any
  const cache = must(await admin.from('fraud_url_lookups').select('*').eq('host', p.host).maybeSingle()) as any;
  const fresh = cache && Date.parse(cache.expires_at) > now.getTime();
  const tavilyKey = (Deno.env.get('TAVILY_API_KEY') || '').trim();
  const logId = await reserveLog(userId, p.host, !!fresh || !tavilyKey, 'url');

  // deno-lint-ignore no-explicit-any
  let result: any = fresh ? cache.result : null;
  let searchError: string | null = null;
  let wallet: { charged: number; balance: number } | null = null;
  if (!fresh) {
    const rdap = p.isIp ? { registered: null, error: null } : await rdapRegistered(p.domain);
    let evidence: Evidence[] = [];
    if (!tavilyKey) searchError = '尚未設定公開資料搜尋（TAVILY_API_KEY），只比對政府清單與網址特徵';
    else {
      const pr = await prices();
      await hold(userId, logId, pr.tavily);
      try {
        const hits = await tavilySearch([p.domain], null, { apiKey: tavilyKey });
        evidence = toEvidence(hits, [p.domain], null).filter((e) => e.domain !== p.domain && !e.domain.endsWith(`.${p.domain}`));
        await admin.from('fraud_query_log').update({ status: 'completed', usd: pr.tavily }).eq('id', logId);
        wallet = await settle(logId, pr.tavily);
      } catch (e) {
        await release(logId);
        if (!(e instanceof SearchError)) throw e;
        searchError = `${e.message}；只比對政府清單與網址特徵，未扣點`;
        if (cache) evidence = cache.result?.evidence ?? [];
      }
    }
    result = { registered: rdap.registered, rdapError: rdap.error, evidence };
    must(await admin.from('fraud_url_lookups').upsert({ host: p.host, result, searched_at: now.toISOString(), expires_at: new Date(now.getTime() + URL_CACHE_HOURS * 36e5).toISOString() }));
  }

  const signals = urlSignals(p);
  const age = ageSignal(result.registered, now.getTime());
  if (age) signals.push(age);
  const third = (result.evidence as Evidence[]).filter((e) => e.fraud);
  const sc = scoreUrl(block, signals, third.length);
  await admin.from('fraud_query_log').update({ level: sc.level }).eq('id', logId);
  const blockedText = block.map((b) => SOURCES[b.source]?.label).filter(Boolean).join('、');
  const summary = sc.level === 'insufficient' ? '政府涉詐網址清單與網址特徵都沒有發現異常，但這不代表網站安全。'
    : block.length ? `這個網域在「${blockedText}」中，已被政府停止解析。`
    : `網址有 ${signals.length} 項可疑特徵${third.length ? `，另有 ${third.length} 個網站提到它涉及詐騙` : ''}。`;
  return {
    url: { input: p.input, href: p.href, host: p.host, hostUnicode: p.hostUnicode, domain: p.domain, scheme: p.scheme },
    level: sc.level, levelLabel: LEVEL_LABEL[sc.level], score: sc.score,
    blocklist: block.map((b) => ({ domain: b.domain, source: b.source, sourceLabel: SOURCES[b.source]?.label, sourcePage: SOURCES[b.source]?.page, label: b.label, listedOn: b.listed_on })),
    signals, registered: result.registered, rdapError: result.rdapError,
    evidence: third, conclusion: { summary, advice: sc.level === 'high' ? '請不要開啟或輸入任何資料；若已輸入帳密或卡號，請立即聯絡銀行並撥打 165。' : sc.level === 'insufficient' ? '仍請確認網址拼字與官方網站一致，不要在不明網站輸入帳密或卡號。' : '請先透過官方 App 或自行輸入官方網址查證，不要從簡訊連結登入。' },
    searchedAt: fresh ? cache.searched_at : now.toISOString(), cached: !!fresh, searchError, wallet, sources: await syncInfo(),
    notes: [isGovTw(p.host) ? '這是政府網域（.gov.tw），仍請確認網址完整正確。' : null, '系統不會開啟被查詢的網站，只分析網址本身與公開資料。', p.scheme === 'http' ? '這個網址沒有使用 https 加密連線。' : null].filter(Boolean),
  };
}

// ── 簡訊與對話分析 ──
async function analyzeText(userId: string, input: unknown) {
  const text = String(input ?? '').trim();
  if (text.length < 4) throw new ApiError(422, '請貼上簡訊或對話內容', 'EMPTY_TEXT');
  if (text.length > TEXT_MAX) throw new ApiError(422, `內容最多 ${TEXT_MAX} 字，請只貼上可疑的部分`, 'TEXT_TOO_LONG');
  const masked = maskText(text);
  const found = extract(text);
  const flags = ruleFlags(masked);
  const geminiKey = (Deno.env.get('GEMINI_API_KEY') || '').trim();
  const logId = await reserveLog(userId, masked, !geminiKey, 'text');

  const parsedUrls = found.urls.map((u) => parseUrl(u)!).filter(Boolean);
  if (parsedUrls.length) await ensureBlocklist();
  const block = await blocklistHits(parsedUrls.map(candidates));
  const phones = [];
  for (const raw of found.phones) {
    const ph = normalizePhone(raw);
    if (!ph) continue;
    const rep = await reportsOf(ph.e164);
    phones.push({ raw, e164: ph.e164, national: ph.national, reports: rep.approved });
  }

  let ai = null; let aiError: string | null = null; let wallet = null;
  if (!geminiKey) aiError = '尚未設定 AI 分析（GEMINI_API_KEY），只用規則判斷';
  else {
    const pr = await prices();
    await hold(userId, logId, (3000 * pr.flIn + 800 * pr.flOut) / 1e6);
    try {
      const r = await analyzeAi(masked, { apiKey: geminiKey });
      ai = r.out;
      const usd = r.tokens ? (r.tokens.input * pr.flIn + r.tokens.output * pr.flOut) / 1e6 : (3000 * pr.flIn + 800 * pr.flOut) / 1e6;
      await admin.from('fraud_query_log').update({ status: 'completed', usd: Math.round(usd * 1e4) / 1e4, ai_used: true }).eq('id', logId);
      wallet = await settle(logId, usd);
    } catch (e) {
      await release(logId);
      if (!(e instanceof SearchError)) throw e;
      aiError = `${e.message}；只用規則判斷，未扣點`;
    }
  }
  const sc = scoreText(flags, ai, block.length, phones.filter((x) => x.reports > 0).length);
  const fb = fallbackText(sc.level, flags);
  const useAi = !!ai && sc.level !== 'insufficient' && !!ai.summary;
  await admin.from('fraud_query_log').update({ status: 'completed', level: sc.level, tactics: sc.types, tactic_note: ai?.pattern || null }).eq('id', logId);
  const LIKE: Record<string, string> = { likely: '很可能是詐騙', possible: '有可疑之處', unlikely: '看起來是一般訊息', unclear: '內容不足以判斷' };
  return {
    level: sc.level, levelLabel: LEVEL_LABEL[sc.level], score: sc.score,
    types: sc.types.map((t) => ({ key: t, label: CATEGORY_LABEL[t] })),
    flags: flags.map((f) => ({ key: f.key, label: f.label, quote: f.quote })),
    ai: ai ? { likelihood: ai.likelihood, likelihoodLabel: LIKE[ai.likelihood], redFlags: ai.red_flags, pattern: ai.pattern, model: FLASH_LITE } : null,
    conclusion: { summary: useAi ? ai!.summary : fb.summary, advice: useAi && ai!.advice ? ai!.advice : fb.advice, ai: useAi },
    urls: parsedUrls.map((p) => { const b = block.find((x) => candidates(p).includes(x.domain)); return { href: p.href, host: p.host, blocked: b ? SOURCES[b.source]?.label : null }; }),
    phones, aiError, wallet,
    notes: ['原文不會保存，送 AI 分析前已遮蔽電話、帳號、身分證與 Email。', 'AI 判讀僅供參考，請以官方查證為準。'],
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    if (req.method !== 'POST') throw new ApiError(405, '只接受 POST', 'METHOD');
    const userId = await authorize(req);
    // deno-lint-ignore no-explicit-any
    const body: any = await req.json().catch(() => ({}));
    if (body?.kind === 'text') return json(200, await analyzeText(userId, body?.text));
    if (body?.kind === 'url') return json(200, await checkUrl(userId, body?.url));
    return json(200, await lookup(userId, body?.number));
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError(500, '查詢失敗，請稍後再試', 'INTERNAL');
    if (!(e instanceof ApiError)) console.error('fraud-check error', (e as Error)?.message);
    return json(err.status, { error: { code: err.code, message: err.message } });
  }
});
