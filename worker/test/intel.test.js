// 市場情報中心：指標同步（FinMind 匯率／原油／黃金、TWSE 月營收）；以假的 fetch 與記憶體資料庫測試
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CBC_USD_API, FX, OIL, cbcUsdRows, fxRows, goldRows, oilRows, revenueRows, syncFxCommodity, syncTwseRevenue } from '../src/intel/series.js';
import { backfillDates, decodeCsv, parseBotCsv, quotedAtFrom, toRows as botRows } from '../src/intel/bot.js';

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

// ── 臺灣銀行牌告匯率（FinMind 暫停時的匯率來源） ──
const BOT_HEAD = '\uFEFF幣別,匯率,現金,即期,遠期10天,遠期30天,遠期60天,遠期90天,遠期120天,遠期150天,遠期180天,匯率,現金,即期,遠期10天,遠期30天,遠期60天,遠期90天,遠期120天,遠期150天,遠期180天';
const botRow = (c, cb, sb, cs, ss) => [c, '本行買入', cb, sb, '0', '0', '0', '0', '0', '0', '0', '本行賣出', cs, ss, '0', '0', '0', '0', '0', '0', '0'].join(',');
const BOT_CSV = [BOT_HEAD, botRow('USD', '32.06000', '32.38200', '32.41000', '32.53200'), botRow('JPY', '0.20180', '0.20880', '0.21480', '0.21380'),
  botRow('KRW', '0.02080', '0.00000', '0.02470', '0.00000'), botRow('ZAR', '0', '1.70000', '0', '1.79000'), ''].join('\r\n');
const csvRes = (text, disposition = null, status = 200) => ({ ok: status < 400, status, text: async () => text, arrayBuffer: async () => new TextEncoder().encode(text).buffer, headers: { get: (h) => (h === 'content-disposition' ? disposition : null) } });
function botDb(detail = null) {
  const db = memDb();
  db.seriesDates = async (key, source, from) => new Set([...db.rows.values()].filter((r) => r.key === key && r.source === source && r.date >= from).map((r) => r.date));
  db.lastDetail = async () => detail;
  return db;
}

test('臺灣銀行 CSV：即期賣出為值；沒有即期的韓元用現金賣出並標示；0 存成 null；表頭改版時失敗', () => {
  const q = parseBotCsv(BOT_CSV);
  assert.deepEqual(q.map((x) => x.code), ['USD', 'JPY', 'KRW', 'ZAR']);
  const rows = botRows(q, '2027-01-04', FX);
  assert.deepEqual(rows.map((r) => [r.key, r.value, r.extra.basis]), [['fx:USD', 32.532, undefined], ['fx:JPY', 0.2138, undefined], ['fx:KRW', 0.0247, 'cash']]); // ZAR 不在指標清單
  assert.equal(rows[2].extra.ss, null); assert.equal(rows[0].source, '臺灣銀行牌告匯率');
  assert.throws(() => parseBotCsv('foo,bar\nUSD,1'), /表頭格式不符.*foo,bar/);
  assert.throws(() => parseBotCsv('<!DOCTYPE html><html><body>Access denied</body></html>'), /回傳網頁.*Access denied/);
  // 欄位加引號、幣別寫成「美金 (USD)」也能解析
  const quoted = [BOT_HEAD, botRow('美金 (USD)', '32.06', '32.382', '32.41', '32.532').split(',').map((x) => `"${x}"`).join(',')].join('\n');
  assert.deepEqual(parseBotCsv(quoted).map((x) => [x.code, x.ss]), [['USD', 32.532]]);
  // Big5 編碼：UTF-8 解碼失敗時改用 Big5
  const big5 = new Uint8Array([0xb9, 0xf4, 0xa7, 0x4f]); // 「幣別」的 Big5
  assert.equal(decodeCsv(big5), '幣別'); assert.equal(decodeCsv(new TextEncoder().encode('幣別')), '幣別');
  assert.throws(() => parseBotCsv(`${BOT_HEAD}\nUSD,x,1`), /格式不符/);
  assert.deepEqual(parseBotCsv([BOT_HEAD, botRow('USD', '33', '0', '32', '0'), botRow('JPY', '0.2', '0', '0.21', '0')].join('\n')).map((x) => x.code), ['JPY']); // 買入高於賣出：異常列略過
  assert.deepEqual(quotedAtFrom('attachment; filename=ExchangeRate@202701041600.csv'), { at: Date.parse('2027-01-04T16:00:00+08:00'), date: '2027-01-04' });
  assert.equal(quotedAtFrom('attachment; filename=x.csv'), null);
  assert.deepEqual(backfillDates(new Set(['2027-01-01']), new Set(['2026-12-31']), '2027-01-04', 3), ['2026-12-30', '2026-12-29', '2026-12-28']);
});

test('FinMind 暫停：匯率從臺灣銀行同步（當日＋回補），不連線 FinMind／中央銀行；無資料日記錄、下次不重抓', async () => {
  const urls = [];
  const fetchImpl = async (u) => {
    urls.push(u);
    assert.match(u, /^https:\/\/rate\.bot\.com\.tw\/xrt\/flcsv\/0\//);
    if (u.endsWith('/day')) return csvRes(BOT_CSV, 'attachment; filename=ExchangeRate@202701041600.csv');
    if (u.endsWith('2027-01-01')) return csvRes(BOT_HEAD); // 假日：只有表頭
    return csvRes(BOT_CSV);
  };
  const db = botDb({ noData: ['2026-12-31'] });
  db.rows.set('fx:JPY|2027-01-04', { key: 'fx:JPY', date: '2027-01-04', value: 0.22, source: 'FinMind TaiwanExchangeRate' });
  const r = await syncFxCommodity({ db, deps: { fetchImpl, sleep: async () => {} }, now: new Date('2027-01-04T08:30:00Z') });
  assert.ok(!urls.some((u) => /finmind|cbc/.test(u)));
  assert.equal(urls.filter((u) => u.endsWith('2026-12-31')).length, 0); // 上次已確認無資料
  assert.equal(db.rows.get('fx:JPY|2027-01-04').value, 0.2138); // 同日期 FinMind 舊資料被覆蓋
  assert.equal(db.rows.get('fx:USD|2026-12-30').source, '臺灣銀行牌告匯率');
  assert.equal(r.detail.backfilled, 39); assert.ok(r.detail.noData.includes('2027-01-01') && r.detail.noData.includes('2026-12-31'));
  assert.equal(r.latest, '2027-01-04'); assert.match(r.warning, /臺灣銀行/); assert.match(r.warning, /原油、黃金暫停/);
  // 第二次：已有的日子不重抓，繼續往前回補
  const before = urls.length;
  const db2 = db; db2.lastDetail = async () => r.detail;
  await syncFxCommodity({ db: db2, deps: { fetchImpl, sleep: async () => {} }, now: new Date('2027-01-04T09:00:00Z') });
  const again = urls.slice(before).filter((u) => !u.endsWith('/day'));
  const first = new Set(urls.slice(0, before));
  assert.equal(again.length, 40); assert.ok(again.every((u) => !first.has(u))); // 不重抓已有或已確認無資料的日子
});

test('臺灣銀行：當日檔沒有掛牌時間不寫入當日；回補失敗不中斷；完全無法連線時美元改用中央銀行', async () => {
  const db = botDb();
  const r = await syncFxCommodity({ db, deps: { fetchImpl: async (u) => (u.endsWith('/day') ? csvRes(BOT_CSV) : csvRes('', null, 404)), sleep: async () => {} }, now: new Date('2027-01-04T08:30:00Z') });
  assert.equal(r.rows, 0); assert.match(r.warning, /沒有掛牌時間/); assert.match(r.warning, /回補 .*HTTP 404/);
  const urls = [];
  const r2 = await syncFxCommodity({ db: botDb(), deps: { fetchImpl: async (u) => { urls.push(u); return u === CBC_USD_API ? json([{ 日期: '20270104', NTD_USD: '32.4' }]) : csvRes('', null, 503); }, sleep: async () => {} }, now: new Date('2027-01-04T08:30:00Z') });
  assert.equal(r2.rows, 1); assert.match(r2.warning, /臺灣銀行匯率同步失敗：臺灣銀行回應 HTTP 503/);
  assert.equal(urls.filter((u) => u.includes('bot.com.tw')).length, 2); // 5xx 重試 1 次
});
