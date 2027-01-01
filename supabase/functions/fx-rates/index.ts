// 匯率資訊：同步臺灣銀行牌告匯率（唯一來源：rate.bot.com.tw 官方 CSV，不需金鑰、不使用 AI 或第三方服務）
// POST /functions/v1/fx-rates  body { action: 'sync' }
//   * 排程：pg_cron 平日 09:00–16:00（台北）每 30 分鐘，標頭 X-Cron-Secret（Vault：fx_cron_secret，以 fx_cron_ok 比對）
//   * 手動：登入者且有「管理市場情報」權限（fx_refresh_check 檢查；60 秒內只同步一次，其餘回傳快取狀態）
// 流程：下載當日 CSV → 驗證 → 與最新資料比較（相同不寫入）→ 寫入 mi_series（key bot:<幣別>，每日一列）
//       → 回補近一年缺少的平日（每次最多 6 天；官方無資料的日子記錄下來不再重抓）→ 更新 app_settings fx_bot_sync
// 失敗時保留最後有效資料，只在同步狀態記錄錯誤；只連線 https://rate.bot.com.tw
import { createClient } from 'npm:@supabase/supabase-js@2';
import { BOT_DAY_URL, BOT_HOST, backfillDates, botDateUrl, parseBotCsv, quotedAtFrom, sameQuote, toRows, tpeDate } from './bot.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const envKey = (jsonName: string, legacy: string) => {
  try { const k = JSON.parse(Deno.env.get(jsonName) ?? '{}').default; if (k) return k as string; } catch { /* 使用舊金鑰 */ }
  return Deno.env.get(legacy)!;
};
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, envKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'), opts);
const PUBLISHABLE_KEY = envKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');

// 只允許臺灣銀行官方 HTTPS 網域；逾時 15 秒；連線中斷或 5xx 重試 1 次
export async function fetchBot(url: string, fetchImpl: typeof fetch = fetch) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.hostname !== BOT_HOST) throw new Error('只允許連線臺灣銀行官方網站');
  for (let i = 0; ; i++) {
    let res: Response | null = null;
    try { res = await fetchImpl(url, { headers: { Accept: 'text/csv', 'Accept-Language': 'zh-TW' }, signal: AbortSignal.timeout(15_000), redirect: 'error' }); } catch { res = null; }
    if (res?.ok) return { text: await res.text(), disposition: res.headers.get('content-disposition') };
    if (i === 0 && (!res || res.status >= 500)) { await new Promise((r) => setTimeout(r, 2000)); continue; }
    throw new Error(res ? `臺灣銀行回應 HTTP ${res.status}` : '無法連線臺灣銀行');
  }
}

type Db = {
  latest(): Promise<Map<string, { date: string; extra: Record<string, unknown> }>>;
  dates(key: string): Promise<Set<string>>;
  upsert(rows: unknown[]): Promise<void>;
  status(): Promise<Record<string, unknown>>;
  saveStatus(v: Record<string, unknown>): Promise<void>;
};

export async function sync(db: Db, { fetchImpl = fetch, now = Date.now(), backfillLimit = 6 } = {}) {
  const prev = await db.status();
  const noData = new Set<string>(Array.isArray(prev.noData) ? prev.noData as string[] : []);
  const st: Record<string, unknown> = { ...prev, at: now, source: BOT_DAY_URL };
  try {
    const { text, disposition } = await fetchBot(BOT_DAY_URL, fetchImpl);
    const quotes = parseBotCsv(text);
    if (!quotes.length) throw new Error('臺灣銀行 CSV 沒有資料');
    const q = quotedAtFrom(disposition);
    const date = q?.date ?? tpeDate(now);
    const latest = await db.latest();
    const changed = quotes.filter((x) => !sameQuote(latest.get(x.code)?.extra, x));
    if (changed.length) await db.upsert(toRows(changed, date, q?.at ?? null));
    // 回補近一年缺少的平日（以美金的日期為準）
    const have = await db.dates('bot:USD'); have.add(date);
    let backfilled = 0;
    for (const d of backfillDates(have, noData, tpeDate(now), backfillLimit)) {
      try {
        const r = parseBotCsv((await fetchBot(botDateUrl(d), fetchImpl)).text);
        if (r.length) { await db.upsert(toRows(r, d, null)); backfilled++; } else noData.add(d);
      } catch { break; } // 回補失敗不影響當日同步，下次再試
    }
    Object.assign(st, { ok: true, error: null, date, quotedAt: q?.at ?? null, currencies: quotes.length, written: changed.length, backfilled,
      lastOkAt: now, noData: [...noData].sort().slice(-400) });
  } catch (e) {
    Object.assign(st, { ok: false, error: String((e as Error).message || e).slice(0, 200) });
  }
  await db.saveStatus(st);
  return st;
}

const supabaseDb: Db = {
  async latest() {
    const { data, error } = await admin.from('mi_series').select('key, date, extra').like('key', 'bot:%').order('date', { ascending: false }).limit(2000);
    if (error) throw new Error(`讀取匯率資料失敗：${error.message}`);
    const m = new Map<string, { date: string; extra: Record<string, unknown> }>();
    for (const r of data || []) { const code = String(r.key).slice(4); if (!m.has(code)) m.set(code, { date: r.date, extra: r.extra }); }
    return m;
  },
  async dates(key) {
    const { data, error } = await admin.from('mi_series').select('date').eq('key', key).gte('date', tpeDate(Date.now() - 400 * 864e5)).limit(1000);
    if (error) throw new Error(`讀取匯率日期失敗：${error.message}`);
    return new Set((data || []).map((r) => r.date as string));
  },
  async upsert(rows) { const { error } = await admin.from('mi_series').upsert(rows, { onConflict: 'key,date' }); if (error) throw new Error(`寫入匯率失敗：${error.message}`); },
  async status() { const { data } = await admin.from('app_settings').select('value').eq('key', 'fx_bot_sync').maybeSingle(); return (data?.value as Record<string, unknown>) || {}; },
  async saveStatus(v) { await admin.from('app_settings').upsert({ key: 'fx_bot_sync', value: v }, { onConflict: 'key' }); },
};

if (import.meta.main) Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: { message: '只接受 POST' } });
  try {
    const cron = req.headers.get('x-cron-secret');
    if (cron) {
      const { data: ok } = await admin.rpc('fx_cron_ok', { p_secret: cron });
      if (!ok) return json(401, { error: { message: '排程密鑰不正確' } });
    } else {
      const auth = req.headers.get('Authorization');
      if (!auth) return json(401, { error: { message: '請先登入', code: 'NOT_LOGGED_IN' } });
      const user = createClient(SUPABASE_URL, PUBLISHABLE_KEY, { ...opts, global: { headers: { Authorization: auth } } });
      const { data, error } = await user.rpc('fx_refresh_check');
      if (error) return json(error.code === 'PT401' ? 401 : 403, { error: { message: error.message, code: error.hint || 'FORBIDDEN' } });
      if (!data?.ok) return json(200, { synced: false, reason: data?.reason || 'recent', status: data?.status });
    }
    const st = await sync(supabaseDb);
    const { noData: _n, ...status } = st;
    return json(200, { synced: true, status });
  } catch (e) {
    return json(500, { error: { message: String((e as Error).message || e).slice(0, 200) } });
  }
});
