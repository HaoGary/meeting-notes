// 市場情報中心：指標同步（FinMind 匯率／原油／黃金、TWSE 月營收）；以假的 fetch 與記憶體資料庫測試
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CBC_USD_API, FX, OIL, cbcUsdRows, fxRows, goldRows, oilRows, revenueRows, syncFxCommodity, syncTwseRevenue } from '../src/intel/series.js';
import { fredCsvUrl, parseFredCsv } from '../src/intel/oil.js';
import { WB_FALLBACK, WB_PAGE, goldMonthly, readSheet } from '../src/intel/gold.js';
import { deflateRawSync } from 'node:zlib';
import { CUSTOMS_CURRENT_URL, CUSTOMS_HISTORY_URL, parseCurrent, parseHistory } from '../src/intel/customs.js';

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
  assert.deepEqual([lion.date, lion.value, lion.extra.yoy, lion.extra.name, lion.extra.prev, lion.extra.ly], ['2026-11-01', 3000000, 50, '雄獅', 2500000, 2000000]);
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

test('runMarketSync：FinMind 暫停時 fx_commodity 完成；有來源失敗才附警示', async () => {
  const { runMarketSync } = await import('../src/market.js');
  const finished = []; let n = 0;
  const mdb = { enqueueDue: async () => ({}), claim: async () => (n++ ? null : { id: 'r', dataset: 'fx_commodity', attempts: 1 }), touch: async () => {}, finish: async (id, status, p) => finished.push([status, p.warning]),
    seriesLatest: async () => null, upsert: async () => {} };
  await runMarketSync({ db: mdb, deadline: Date.now() + 60_000, workerId: 'w', log: () => {}, fetchImpl: async () => json([{ 日期: '20261231', NTD_USD: '32.6' }]), finmindEnabled: false });
  assert.equal(finished[0][0], 'done'); assert.match(finished[0][1], /失敗/); // 測試的假回應讓關務署、原油、黃金失敗
});

// ── 關務署每旬報關匯率（FinMind 暫停時，美元以外的匯率） ──
const CUR = { start: '20270101', end: '20270110', items: [{ code: 'JPY', buyValue: '0.2010', sellValue: '0.2090' }, { code: 'KRW', buyValue: '0.0216', sellValue: '0.0236' },
  { code: 'USD', buyValue: '32.41', sellValue: '32.51' }, { code: 'ZAR', buyValue: '1.7', sellValue: '1.8' }, { code: 'EUR', buyValue: '-', sellValue: '' }] };
const HIST = ['JPY1151130002010000020900', 'KRW1151130000216000002360', 'JPY1121210099999999999999', 'JPY1151230002020000021000', '', 'USD1151210032400003250000'].join('\r\n');
// 最小 xlsx（zip）產生器：測試用
function zip(files) {
  const parts = []; const dir = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text)); const nb = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, nb, data); dir.push(ch, nb); off += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(dir); const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(dir.length / 2, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  const b = Buffer.concat([...parts, cd, e]); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
}
const cell = (r, v) => (typeof v === 'number' ? `<c r="${r}"><v>${v}</v></c>` : `<c r="${r}" t="s"><v>${v.slice(1)}</v></c>`); // 's3' = 共用字串第 3 筆
const WB_XLSX = zip({
  'xl/workbook.xml': '<workbook><sheets><sheet name="Description" sheetId="1" r:id="rId1"/><sheet name="Monthly Prices" sheetId="2" r:id="rId2"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>Crude oil, Brent</t></si><si><t>Gold</t></si><si><r><t>2023</t></r><r><t>M12</t></r></si><si><t>2026M11</t></si><si><t>2026M12</t></si><si><t>…</t></si><si><t>($/troy oz)</t></si></sst>',
  'xl/worksheets/sheet2.xml': `<worksheet><sheetData><row r="5">${cell('B5', 's0')}${cell('C5', 's1')}</row><row r="6">${cell('C6', 's6')}</row>`
    + `<row r="7">${cell('A7', 's2')}${cell('B7', 77.6)}${cell('C7', 2026.1)}</row><row r="8">${cell('A8', 's3')}${cell('B8', 63.6)}${cell('C8', 4087.5)}</row><row r="9">${cell('A9', 's4')}${cell('B9', 62)}${cell('C9', 4309.25)}</row><row r="10">${cell('A10', 's5')}${cell('C10', 's5')}</row></sheetData></worksheet>`,
});

const BRENT = 'observation_date,DCOILBRENTEU\r\n2023-12-29,77.6\r\n2026-12-29,.\r\n2026-12-30,62.5\r\n2026-12-31,63.0\r\n';
const txtRes = (text, status = 200) => ({ ok: status < 400, status, text: async () => text });
function fxDb() {
  const db = memDb();
  db.seriesDates = async (key, source, from) => new Set([...db.rows.values()].filter((r) => r.key === key && r.source === source && r.date >= from).map((r) => r.date));
  return db;
}

test('報關匯率：解析', () => {
  const codes = ['JPY', 'KRW', 'EUR'];
  const c = parseCurrent(JSON.stringify(CUR), codes);
  assert.deepEqual(c.rows.map((r) => [r.key, r.date, r.value, r.extra.buy, r.extra.period]), [['fx:JPY', '2027-01-01', 0.209, 0.201, '2027-01上旬'], ['fx:KRW', '2027-01-01', 0.0236, 0.0216, '2027-01上旬']]);
  assert.equal(c.rows[0].source, '關務署 每旬報關匯率'); assert.equal(c.rows[0].extra.src, 'customs');
  const loose = '{start:"20270111",end:"20270120",items:[{code:"JPY",buyValue:"0.2",sellValue:"0.21"}]}';
  assert.deepEqual(parseCurrent(loose, codes).rows.map((r) => [r.date, r.extra.period]), [['2027-01-11', '2027-01中旬']]);
  assert.throws(() => parseCurrent('<html><body>Maintenance</body></html>', codes), /回傳網頁.*Maintenance/);
  assert.throws(() => parseCurrent('{"foo":1}', codes), /缺少 start/);
  const h = parseHistory(HIST, codes, '2024-01-01');
  assert.deepEqual(h.map((r) => [r.key, r.date, r.value]), [['fx:JPY', '2026-11-21', 0.209], ['fx:KRW', '2026-11-21', 0.0236], ['fx:JPY', '2026-12-21', 0.21]]); // 2023 早於起點、USD 不在清單
  assert.throws(() => parseHistory('<html>oops</html>', codes), /格式不符.*oops/);
});

test('FinMind 暫停：美元從中央銀行、其他幣別從關務署（資料不足時下載歷史檔一次），不連線 FinMind', async () => {
  const urls = [];
  const fetchImpl = async (u) => {
    urls.push(u);
    if (u === CBC_USD_API) return json([{ 日期: '20261231', NTD_USD: '32.6' }]);
    if (u === CUSTOMS_CURRENT_URL) return txtRes(JSON.stringify(CUR));
    if (u === CUSTOMS_HISTORY_URL) return txtRes(HIST);
    if (u.startsWith('https://fred.stlouisfed.org/')) return txtRes(u.includes('BRENT') ? BRENT : 'observation_date,DCOILWTICO\n2026-12-30,60.1\n');
    if (u === WB_PAGE) return txtRes('<a href="https://thedocs.worldbank.org/en/doc/x-0050012027/related/CMO-Historical-Data-Monthly.xlsx">Monthly prices</a>');
    if (u.endsWith('CMO-Historical-Data-Monthly.xlsx')) return { ok: true, status: 200, url: u, arrayBuffer: async () => WB_XLSX };
    throw new Error(`unexpected ${u}`);
  };
  const db = fxDb();
  db.rows.set('fx:JPY|2027-01-01', { key: 'fx:JPY', date: '2027-01-01', value: 0.22, source: 'FinMind TaiwanExchangeRate' });
  const r = await syncFxCommodity({ db, deps: { fetchImpl, sleep: async () => {} }, now: new Date('2027-01-02T08:00:00Z') });
  assert.ok(!urls.some((u) => /finmind|bot\.com/.test(u)));
  assert.equal(db.rows.get('fx:USD|2026-12-31').value, 32.6);
  assert.equal(db.rows.get('fx:JPY|2027-01-01').value, 0.209); // 同日期 FinMind 舊資料被覆蓋
  assert.equal(db.rows.get('fx:KRW|2026-11-21').source, '關務署 每旬報關匯率');
  assert.equal(r.rows, 1 + 2 + 3 + 2 + 1 + 2); assert.equal(db.rows.get('gold|2026-11-01').value, 4087.5);
  assert.ok(urls.includes('https://thedocs.worldbank.org/en/doc/x-0050012027/related/CMO-Historical-Data-Monthly.xlsx')); // 從頁面找到新年度的網址 assert.deepEqual(r.detail.customs, { period: '2027-01-01', currencies: ['JPY', 'KRW'], history: 3 });
  assert.ok(urls.includes(fredCsvUrl('DCOILBRENTEU', '2024-01-03'))); // 第一次回補 3 年
  assert.equal(db.rows.get('oil:Brent|2026-12-30').value, 62.5); assert.equal(db.rows.get('oil:Brent|2026-12-30').extra.src, 'eia');
  // 第二次：從 EIA 最新日期隔天開始
  urls.length = 0;
  await syncFxCommodity({ db, deps: { fetchImpl, sleep: async () => {} }, now: new Date('2027-01-02T08:00:00Z') });
  assert.ok(urls.includes(fredCsvUrl('DCOILBRENTEU', '2027-01-01')));
  assert.ok(!urls.some((u) => u.endsWith('.xlsx'))); // 已有上個月（2026-12）黃金：不再下載
  assert.equal(r.warning, null); // 全部成功：不附警示
  assert.match(r.detail.note, /關務署每旬報關匯率/); assert.match(r.detail.note, /原油使用美國能源資訊署/); assert.match(r.detail.note, /黃金使用世界銀行/);
  assert.equal(db.rows.get('fx:USD|2026-12-31').extra.src, 'cbc');
});

test('原油（EIA 經 FRED）：缺值「.」略過、早於起點略過；表頭不符或回傳網頁時失敗並附內容', () => {
  assert.deepEqual(parseFredCsv(BRENT, 'Brent', '2024-01-01').map((r) => [r.key, r.date, r.value]), [['oil:Brent', '2026-12-30', 62.5], ['oil:Brent', '2026-12-31', 63]]);
  assert.deepEqual(parseFredCsv('DATE,DCOILWTICO\n2026-12-30,60.1', 'WTI').map((r) => r.value), [60.1]);
  assert.throws(() => parseFredCsv('DATE,FOO\n', 'Brent'), /表頭格式不符.*FOO/);
  assert.throws(() => parseFredCsv('<html>blocked</html>', 'Brent'), /回傳網頁.*blocked/);
});

test('黃金（世界銀行 Pink Sheet）：讀 Monthly Prices 的 Gold 欄；早於起點略過；找不到工作表或欄位時失敗', () => {
  const rows = readSheet(WB_XLSX, 'Monthly Prices');
  assert.equal(rows['7'].A, '2023M12'); // 共用字串有多段文字（<r>）也能合併
  assert.deepEqual(goldMonthly(WB_XLSX, '2024-01-01').map((r) => [r.key, r.date, r.value, r.extra.period, r.source]), [['gold', '2026-11-01', 4087.5, '2026-11', '世界銀行 商品價格（Pink Sheet）'], ['gold', '2026-12-01', 4309.25, '2026-12', '世界銀行 商品價格（Pink Sheet）']]);
  assert.throws(() => readSheet(WB_XLSX, 'Nope'), /找不到工作表/);
  assert.throws(() => readSheet(new ArrayBuffer(10), 'x'), /不是有效的 xlsx/);
  assert.ok(WB_FALLBACK.startsWith('https://thedocs.worldbank.org/'));
});

test('報關匯率：歷史檔已足夠就不再下載；關務署或中央銀行失敗都不中斷，回傳警示', async () => {
  const db = fxDb();
  for (let i = 0; i < 90; i++) { const d = new Date(Date.UTC(2026, 11, 21) - i * 10 * 864e5).toISOString().slice(0, 10); db.rows.set(`fx:JPY|${d}`, { key: 'fx:JPY', date: d, value: 0.2, source: '關務署 每旬報關匯率' }); }
  const urls = [];
  await syncFxCommodity({ db, deps: { fetchImpl: async (u) => { urls.push(u); return u === CBC_USD_API ? json([]) : txtRes(JSON.stringify(CUR)); }, sleep: async () => {} }, now: new Date('2027-01-02T08:00:00Z') });
  assert.ok(!urls.includes(CUSTOMS_HISTORY_URL));
  const r = await syncFxCommodity({ db: fxDb(), deps: { fetchImpl: async () => txtRes('', 403), sleep: async () => {} }, now: new Date('2027-01-02T08:00:00Z') });
  assert.equal(r.rows, 0); assert.match(r.warning, /中央銀行美元匯率同步失敗/); assert.match(r.warning, /關務署報關匯率同步失敗：關務署回應 HTTP 403/);
  const r2 = await syncFxCommodity({ db: fxDb(), deps: { fetchImpl: async (u) => (u === CBC_USD_API ? json([]) : u === CUSTOMS_CURRENT_URL ? txtRes(JSON.stringify(CUR)) : txtRes('', 404)), sleep: async () => {} }, now: new Date('2027-01-02T08:00:00Z') });
  assert.equal(r2.rows, 2); assert.match(r2.warning, /歷史匯率未補齊：關務署回應 HTTP 404/);
});

test('FinMind 暫停：四個來源同時執行（一個來源慢不拖累其他）', async () => {
  const started = [];
  const fetchImpl = async (u) => {
    started.push(u); await new Promise((r) => setTimeout(r, 80));
    if (u === CBC_USD_API) return json([]);
    if (u === CUSTOMS_CURRENT_URL) return txtRes(JSON.stringify(CUR));
    return txtRes('', 404);
  };
  const t0 = Date.now();
  await syncFxCommodity({ db: fxDb(), deps: { fetchImpl, sleep: async () => {} }, now: new Date('2027-01-02T08:00:00Z') });
  assert.ok(started.length >= 5);
  assert.ok(Date.now() - t0 < 80 * 4, `應同時執行，實際 ${Date.now() - t0}ms`); // 依序執行至少 5 × 80ms
});
