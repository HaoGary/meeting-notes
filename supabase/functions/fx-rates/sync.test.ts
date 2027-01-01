// 同步流程：相同資料不寫入、失敗保留舊資料、只連官方網域、回補與無資料日記錄
import { assert, assertEquals, assertMatch, assertRejects } from './assert.ts';
import { CSV } from './fixtures.ts';

Deno.env.set('SUPABASE_URL', 'http://localhost'); Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'x'); Deno.env.set('SUPABASE_ANON_KEY', 'y');
const { sync, fetchBot } = await import('./index.ts');

function memDb(status: Record<string, unknown> = {}) {
  const rows = new Map<string, { key: string; date: string; extra: Record<string, unknown> }>(); let st = status; const writes: unknown[][] = [];
  return {
    rows, writes, get st() { return st; },
    async latest() { const m = new Map(); for (const r of [...rows.values()].sort((a, b) => b.date.localeCompare(a.date))) { const c = r.key.slice(4); if (!m.has(c)) m.set(c, r); } return m; },
    async dates(key: string) { return new Set([...rows.values()].filter((r) => r.key === key).map((r) => r.date)); },
    async upsert(list: any[]) { writes.push(list); for (const r of list) rows.set(`${r.key}|${r.date}`, r); },
    async status() { return st; },
    async saveStatus(v: Record<string, unknown>) { st = v; },
  };
}
const res = (body: string, status = 200, headers: Record<string, string> = {}) => new Response(body, { status, headers });
const NOW = Date.parse('2027-01-04T02:00:00Z'); // 台北 2027-01-04（週一）10:00

Deno.test('同步：寫入當日；再次同步相同資料不寫入；回補前幾個平日，官方無資料的日子記錄', async () => {
  const db = memDb(); const urls: string[] = [];
  const fetchImpl = (async (u: string) => { urls.push(u); if (u.endsWith('/day')) return res(CSV, 200, { 'content-disposition': 'attachment; filename=ExchangeRate@202701041000.csv' });
    if (u.endsWith('2026-12-31')) return res('幣別,匯率\n'); return res(CSV); }) as typeof fetch;
  const st = await sync(db as any, { fetchImpl, now: NOW, backfillLimit: 3 });
  assertEquals(st.ok, true); assertEquals(st.date, '2027-01-04'); assertEquals(st.written, 3); assertEquals(st.backfilled, 2);
  assertEquals(st.quotedAt, Date.parse('2027-01-04T10:00:00+08:00'));
  assertEquals(st.noData, ['2026-12-31']);
  assert(urls.every((u) => u.startsWith('https://rate.bot.com.tw/xrt/flcsv/0/')));
  const st2 = await sync(db as any, { fetchImpl, now: NOW + 1800e3, backfillLimit: 0 });
  assertEquals(st2.written, 0);
});

Deno.test('同步：假日官方沿用前一營業日報價 → 不產生新的一天', async () => {
  const db = memDb();
  db.rows.set('bot:USD|2027-01-01', { key: 'bot:USD', date: '2027-01-01', extra: { cb: 32.06, cs: 32.41, sb: 32.382, ss: 32.532, at: null } });
  const fetchImpl = (async () => res(CSV)) as typeof fetch;
  await sync(db as any, { fetchImpl, now: NOW, backfillLimit: 0 });
  assert(!db.rows.has('bot:USD|2027-01-04'));
  assert(db.rows.has('bot:JPY|2027-01-04')); // 資料庫原本沒有的幣別照常寫入
});

Deno.test('同步失敗：保留舊資料與上次成功時間，狀態記錄錯誤', async () => {
  const db = memDb({ ok: true, lastOkAt: 123, date: '2027-01-01' });
  const st = await sync(db as any, { fetchImpl: (async () => res('down', 503)) as typeof fetch, now: NOW });
  assertEquals(st.ok, false); assertMatch(String(st.error), /HTTP 503/); assertEquals(st.lastOkAt, 123); assertEquals(db.writes.length, 0);
  const st2 = await sync(db as any, { fetchImpl: (async () => res('<html>維護中</html>')) as typeof fetch, now: NOW });
  assertMatch(String(st2.error), /表頭/);
});

Deno.test('只允許臺灣銀行官方 HTTPS 網域', async () => {
  await assertRejects(() => fetchBot('https://example.com/x'), Error, '只允許');
  await assertRejects(() => fetchBot('http://rate.bot.com.tw/xrt/flcsv/0/day'), Error, '只允許');
});
