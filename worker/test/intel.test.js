// 市場情報中心：指標同步（FinMind 匯率／原油／黃金、TWSE 月營收）；以假的 fetch 與記憶體資料庫測試
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CBC_USD_API, FX, OIL, cbcUsdRows, fxRows, goldRows, oilRows, revenueRows, syncFxCommodity, syncTwseRevenue } from '../src/intel/series.js';

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
function memDb(latest = {}) {
  const rows = new Map();
  return {
    rows,
    async seriesLatest(key, source) { return latest[source ? `${key}|${source}` : key] || [...rows.values()].filter((r) => r.key === key && (!source || r.source === source)).map((r) => r.date).sort().pop() || null; },
    async upsert(table, list, conflict) { assert.equal(table, 'mi_series'); assert.equal(conflict, 'key,date'); for (const r of list) rows.set(`${r.key}|${r.date}`, r); },
  };
}

test('匯率：只取即期賣出，-99 等無效值略過；原油、黃金每日取最後一筆', () => {
  assert.deepEqual(fxRows([{ date: '2026-12-01', spot_sell: 32.1 }, { date: '2026-12-02', spot_sell: -99 }], 'USD').map((r) => [r.key, r.date, r.value]), [['fx:USD', '2026-12-01', 32.1]]);
  assert.deepEqual(oilRows([{ date: '2026-12-01', name: 'WTI', price: 61.2 }, { date: '2026-12-02', price: null }], 'WTI').map((r) => r.value), [61.2]);
  const g = goldRows([{ date: '2026-12-01 23:55:01', Price: 2010 }, { date: '2026-12-01 00:00:01', Price: 2000 }, { date: '2026-12-02 10:00:00', Price: 2020 }, { date: 'bad', Price: 1 }]);
  assert.deepEqual(g.map((r) => [r.date, r.value]), [['2026-12-01', 2010], ['2026-12-02', 2020]]);
});

test('FinMind 同步：增量（從最新日期隔天開始）、帶 Token、寫入各指標', async () => {
  const urls = []; const auths = [];
  const fetchImpl = async (url, opts) => {
    urls.push(String(url)); auths.push(opts?.headers?.Authorization);
    const u = new URL(url); const ds = u.searchParams.get('dataset');
    if (ds === 'TaiwanExchangeRate') return json({ status: 200, data: [{ date: '2026-12-30', spot_sell: 1.5 }, { date: '2026-12-31', spot_sell: 1.6 }] });
    if (ds === 'CrudeOilPrices') return json({ status: 200, data: [{ date: '2026-12-24', price: 70 }] });
    return json({ status: 200, data: [{ date: '2026-12-31 12:00:00', Price: 2600 }] });
  };
  const db = memDb({ 'fx:USD': '2026-12-29', gold: '2026-12-30' });
  const r = await syncFxCommodity({ db, deps: { fetchImpl, token: 'tkn', enabled: true, sleep: async () => {} }, now: new Date('2026-12-31T08:00:00Z') });
  const usd = urls.find((u) => u.includes('data_id=USD'));
  assert.match(usd, /start_date=2026-12-30/);
  assert.match(urls.find((u) => u.includes('data_id=JPY')), /start_date=2024-01-01/); // 沒有資料：回補 3 年（3 × 365 天）
  assert.match(urls.find((u) => u.includes('GoldPrice')), /start_date=2026-12-31/);
  assert.ok(auths.every((a) => a === 'Bearer tkn'));
  assert.equal(r.detail['fx:USD'], 2);
  assert.equal(db.rows.get('gold|2026-12-31').value, 2600);
  assert.equal(urls.filter((u) => u.includes('CrudeOilPrices')).length, OIL.length);
  assert.equal(urls.filter((u) => u.includes('TaiwanExchangeRate')).length, FX.length);
});

test('FinMind 回傳錯誤狀態：同步失敗並說明', async () => {
  const fetchImpl = async () => json({ status: 402, msg: 'Requests reach the upper limit' });
  await assert.rejects(syncFxCommodity({ db: memDb(), deps: { fetchImpl, enabled: true, sleep: async () => {} } }), /upper limit/);
});

const twse = [
  { 資料年月: '11511', 公司代號: '2731', 公司名稱: '雄獅', 產業別: '觀光餐旅', '營業收入-當月營收': '3000000', '營業收入-上月營收': '2500000', '營業收入-去年當月營收': '2000000', '營業收入-上月比較增減(%)': '20.0', '營業收入-去年同月增減(%)': '50.0', '累計營業收入-當月累計營收': '30000000', '累計營業收入-前期比較增減(%)': '10.5' },
  { 資料年月: '11511', 公司代號: '2702', 公司名稱: '華園', 產業別: '觀光餐旅', '營業收入-當月營收': '1000000', '營業收入-上月營收': '1000000', '營業收入-去年當月營收': '0' },
  { 資料年月: 'bad', 公司代號: '9999', 公司名稱: 'x', '營業收入-當月營收': '1' },
];
test('TWSE 月營收：民國年月轉換、官方增減率；產業合計只在同一批公司都有去年資料時才算年增率', () => {
  const rows = revenueRows(twse);
  const lion = rows.find((r) => r.key === 'rev:2731');
  assert.deepEqual([lion.date, lion.value, lion.extra.yoy, lion.extra.name], ['2026-11-01', 3000000, 50, '雄獅']);
  const ind = rows.find((r) => r.key === 'revind:觀光餐旅');
  assert.deepEqual([ind.value, ind.extra.companies, ind.extra.mom, ind.extra.yoy], [4000000, 2, 14.29, null]); // 華園去年同月為 0 → 不算年增率
  assert.equal(rows.length, 3);
});
test('TWSE 同步：寫入並回傳最新月份；沒有資料時失敗', async () => {
  const db = memDb();
  const r = await syncTwseRevenue({ db, deps: { fetchImpl: async () => json(twse), sleep: async () => {} } });
  assert.deepEqual([r.latest, r.detail.companies, r.detail.industries], ['2026-11-01', 2, 1]);
  await assert.rejects(syncTwseRevenue({ db, deps: { fetchImpl: async () => json([]), sleep: async () => {} } }), /沒有資料/);
});

test('匯率：沒有即期報價的幣別（韓元）整個改用現金賣出並標示，不混用', () => {
  const krw = fxRows([{ date: '2026-12-01', spot_sell: -99, cash_sell: 0.0245 }, { date: '2026-12-02', spot_sell: -99, cash_sell: 0.0246 }], 'KRW');
  assert.deepEqual(krw.map((r) => [r.value, r.extra?.basis]), [[0.0245, 'cash'], [0.0246, 'cash']]);
  const usd = fxRows([{ date: '2026-12-01', spot_sell: 32.1, cash_sell: 32.5 }, { date: '2026-12-02', spot_sell: -99, cash_sell: 32.6 }], 'USD');
  assert.deepEqual(usd.map((r) => [r.value, r.extra]), [[32.1, undefined]]);
});

test('中央銀行美元收盤匯率：日期轉換、無效值略過', () => {
  const rows = cbcUsdRows([{ 日期: '20261230', NTD_USD: '32.512' }, { 日期: '20261231', NTD_USD: '-' }, { 日期: 'bad', NTD_USD: '1' }, { 日期: '20261229', NTD_USD: '0' }]);
  assert.deepEqual(rows.map((r) => [r.key, r.date, r.value]), [['fx:USD', '2026-12-30', 32.512]]);
  assert.match(rows[0].source, /中央銀行/);
});

test('FinMind 預設暫停（授權）：美元改從中央銀行同步（第一次回補 3 年，覆蓋同日期舊資料），其他幣別、原油、黃金不連線', async () => {
  const urls = [];
  const fetchImpl = async (u) => { urls.push(u); assert.equal(u, CBC_USD_API); return json([{ 日期: '20231229', NTD_USD: '30.7' }, { 日期: '20240102', NTD_USD: '30.9' }, { 日期: '20261231', NTD_USD: '32.6' }]); };
  const db = memDb();
  db.rows.set('fx:USD|2026-12-31', { key: 'fx:USD', date: '2026-12-31', value: 32.7, source: 'FinMind TaiwanExchangeRate' });
  const r = await syncFxCommodity({ db, deps: { fetchImpl, sleep: async () => {} }, now: new Date('2026-12-31T08:00:00Z') });
  assert.equal(urls.length, 1);
  assert.equal(r.rows, 2); // 2023-12-29 早於回補起點（2024-01-01）不寫入
  assert.equal(db.rows.get('fx:USD|2026-12-31').value, 32.6);
  assert.match(r.warning, /商用授權/); assert.match(r.warning, /美元/);
  // 第二次：從中央銀行資料的最新日期隔天開始，沒有新資料就不寫入
  const r2 = await syncFxCommodity({ db, deps: { fetchImpl, sleep: async () => {} }, now: new Date('2026-12-31T09:00:00Z') });
  assert.equal(r2.rows, 0);
});

test('中央銀行連線失敗：同步不中斷，回傳警示', async () => {
  const r = await syncFxCommodity({ db: memDb(), deps: { fetchImpl: async () => json({}, 403), sleep: async () => {} } });
  assert.equal(r.rows, 0); assert.match(r.warning, /中央銀行.*HTTP 403/);
});

test('runMarketSync：FinMind 暫停時 fx_commodity 完成並附警示；月營收不受影響', async () => {
  const { runMarketSync } = await import('../src/market.js');
  const finished = []; let n = 0;
  const mdb = { enqueueDue: async () => ({}), claim: async () => (n++ ? null : { id: 'r', dataset: 'fx_commodity', attempts: 1 }), touch: async () => {}, finish: async (id, status, p) => finished.push([status, p.warning]),
    seriesLatest: async () => null, upsert: async () => {} };
  await runMarketSync({ db: mdb, deadline: Date.now() + 60_000, workerId: 'w', log: () => {}, fetchImpl: async () => json([{ 日期: '20261231', NTD_USD: '32.6' }]), finmindEnabled: false });
  assert.equal(finished[0][0], 'done'); assert.match(finished[0][1], /商用授權/);
});
