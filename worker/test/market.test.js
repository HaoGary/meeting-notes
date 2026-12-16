// 市場數據同步測試（不連網：以假的 fetch 模擬政府 API 與稅籍 CSV）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CITIES, aggregateTaxCsv, setupMonthOf, syncBusinessCounts, cityOfAddress, cleanConsumption, consumptionCodeOf, getJson, nameMap, parseCsvLine, runMarketSync,
} from '../src/market.js';

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const MIDS = [['01', '農、牧業'], ['45', '批發業'], ['46', '批發業'], ['47', '零售業'], ['48', '零售業'], ['55', '住宿業'], ['56', '餐飲業'], ['79', '旅行及相關服務業'],
  ...[...Array.from({ length: 35 }, (_, i) => 10 + i), ...Array.from({ length: 16 }, (_, i) => 80 + i)].map((c) => [String(c), `測試業${c}`])];

// 假的政府 API：行業別只有 2026-09 有資料；消費資料臺北市 2 頁、其他縣市各 2 筆、連江縣沒有資料
function fakeApi({ calls = [], fail = 0 } = {}) {
  let failures = fail;
  return async (url) => {
    calls.push(url);
    if (failures > 0) { failures--; return json({}, 503); }
    const u = new URL(url); const p = u.searchParams; const off = Number(p.get('offset'));
    if (u.pathname.endsWith('/DonateScaleByBusiCd')) {
      if (p.get('dataYm') !== '202609') return json([]);
      return json(off ? [] : MIDS.map(([busiCd, busiNm]) => ({ busiCd, busiNm, invoiceCreateCnt: 10, dataYm: '202609' })));
    }
    if (u.pathname.endsWith('/ConsumpInvoiceStatic')) {
      const city = p.get('hsnNm');
      if (city === '連江縣') return json([]);
      const row = (ym, busiNm, carrier, amt) => ({ invoiceYm: ym, hsnNm: city, hsnCd: city === '臺北市' ? 'A' : `C${CITIES.indexOf(city)}`, busiNm, carrierTypeNm: carrier, invoiceCreateAmt: amt, invoiceCreateCnt: 2 });
      if (city === '臺北市') {
        if (off === 0) return json(Array.from({ length: 500 }, (_, i) => row(`2023${String((i % 12) + 1).padStart(2, '0')}`, i % 2 ? '餐飲業' : '零售業', i % 3 ? '使用載具' : '無載具', 100 + i)));
        return json([row('202609', '旅行及相關服務業', '無載具', 9000), row('202609', '未知行業', '無載具', 1)]);
      }
      return json([row('202609', '餐飲業', '使用載具', 50), row('202609', '餐飲業', '無載具', 70)]);
    }
    return json({}, 404);
  };
}

function memoryDb() {
  const t = { mk_industries: new Map(), mk_consumption_monthly: new Map(), mk_business_counts: new Map() };
  const runs = []; const keyOf = (row, onConflict) => onConflict.split(',').map((k) => row[k]).join('|');
  return {
    t, runs,
    enqueueDue: async () => { const added = ['industries', 'consumption', 'business_counts'].filter((d) => !runs.some((r) => r.dataset === d)); for (const d of added) runs.push({ id: `r-${d}`, dataset: d, status: 'queued', attempts: 0 }); return { queued: added }; },
    claim: async () => { const r = runs.find((x) => x.status === 'queued'); if (!r) return null; r.status = 'running'; r.attempts++; return { ...r }; },
    touch: async () => true,
    finish: async (id, status, info) => { Object.assign(runs.find((r) => r.id === id), { status }, info); },
    upsert: async (table, rows, onConflict) => { for (const r of rows) t[table].set(keyOf(r, onConflict), { ...t[table].get(keyOf(r, onConflict)), ...r }); },
    industries: async () => [...t.mk_industries.values()].filter((i) => ['mid', 'group'].includes(i.level)),
    count: async (table) => t[table].size,
    setHasConsumption: async (codes) => { for (const i of t.mk_industries.values()) if (['mid', 'group'].includes(i.level)) i.has_consumption = codes.includes(i.code); },
    latestBusinessTotal: async () => 0,
  };
}

test('行業代碼對照：合併類與細類', () => {
  assert.equal(consumptionCodeOf('47'), '47-48');
  assert.equal(consumptionCodeOf('481111'), '47-48');
  assert.equal(consumptionCodeOf('45-46'), '45-46');
  assert.equal(consumptionCodeOf('561111'), '56');
  assert.equal(cityOfAddress('台北市大安區忠孝東路'), '臺北市');
  assert.equal(cityOfAddress('臺中市西屯區'), '臺中市');
  assert.equal(cityOfAddress('臺北縣板橋市'), null);
});

test('消費資料清理：名稱對應、合併類、無法對應與格式錯誤分開計算', () => {
  const byName = nameMap([
    { code: '56', name: '餐飲業', level: 'mid' }, { code: '47', name: '零售業', level: 'mid', parent_code: '47-48' },
    { code: '47-48', name: '零售業', level: 'group' },
  ]);
  const r = cleanConsumption([
    { invoiceYm: '202301', hsnNm: '台北市', hsnCd: 'A', busiNm: '零售業', carrierTypeNm: '使用載具', invoiceCreateAmt: 10, invoiceCreateCnt: 1 },
    { invoiceYm: '202301', hsnNm: '臺北市', hsnCd: 'A', busiNm: '零售業', carrierTypeNm: '使用載具', invoiceCreateAmt: 5, invoiceCreateCnt: 1 },
    { invoiceYm: '202301', hsnNm: '臺北市', hsnCd: 'A', busiNm: '餐飲業', carrierTypeNm: '無載具', invoiceCreateAmt: 7, invoiceCreateCnt: 1 },
    { invoiceYm: '202301', hsnNm: '臺北市', hsnCd: 'A', busiNm: '火星業', carrierTypeNm: '無載具', invoiceCreateAmt: 1, invoiceCreateCnt: 1 },
    { invoiceYm: '2023-1', hsnNm: '臺北市', hsnCd: 'A', busiNm: '餐飲業', carrierTypeNm: '無載具', invoiceCreateAmt: 1, invoiceCreateCnt: 1 },
    { invoiceYm: '202301', hsnNm: '臺北市', hsnCd: 'A', busiNm: '餐飲業', carrierTypeNm: '無載具', invoiceCreateAmt: -1, invoiceCreateCnt: 1 },
  ], byName);
  assert.equal(r.rows.length, 2);
  const retail = r.rows.find((x) => x.industry_code === '47-48');
  assert.deepEqual([retail.city_name, retail.amount, retail.invoices, retail.month], ['臺北市', 15, 2, '2023-01-01']);
  assert.deepEqual(r.unmapped, { 火星業: 1 });
  assert.equal(r.bad, 2);
});

test('CSV 解析：引號欄位、欄位內逗號、BOM 與營業家數彙總', async () => {
  assert.deepEqual(parseCsvLine('a,"b,c","d ""e"""'), ['a', 'b,c', 'd "e"']);
  const lines = ['﻿營業地址,統一編號,總機構統一編號,營業人名稱,資本額,設立日期,組織別名稱,使用統一發票,行業代號,名稱,行業代號1,名稱1',
    '台北市大安區一號,1,,甲,1,1,獨資,Y,561111,餐館,,', '"臺北市大安區二號,3樓",2,,乙,1,1,獨資,Y,561111,餐館,,',
    '臺中市西區,3,,丙,1,1,獨資,Y,479911,其他零售,,', '臺中市西區,4,,丁,1,1,獨資,Y,,,,', '外國地址,5,,戊,1,1,獨資,Y,561111,餐館,,', ''];
  const r = await aggregateTaxCsv((async function* () { yield* lines; })());
  assert.equal(r.total, 3);
  assert.equal(r.skipped, 2);
  assert.equal(r.counts.get('561111|臺北市'), 2);
  assert.equal(r.names.get('479911'), '其他零售');
  await assert.rejects(aggregateTaxCsv((async function* () { yield 'a,b,c'; })()), /欄位不符/);
});

test('政府 API：5xx 重試、4xx 不重試', async () => {
  const calls = [];
  const res = await getJson('https://x/api', { fetchImpl: fakeApiFor([503, 503, 200], calls), sleep: async () => {} });
  assert.deepEqual(res, { ok: true });
  assert.equal(calls.length, 3);
  await assert.rejects(getJson('https://x/api', { fetchImpl: fakeApiFor([404], []), sleep: async () => {} }), /HTTP 404/);
  await assert.rejects(getJson('https://x/api', { fetchImpl: fakeApiFor([500, 500, 500, 500], []), sleep: async () => {} }), /HTTP 500/);
});
function fakeApiFor(codes, calls) { let i = 0; return async (u) => { calls.push(u); const c = codes[Math.min(i++, codes.length - 1)]; return json({ ok: true }, c); }; }

test('同步流程：排程排入 → 行業 → 消費資料（分頁、合併類、警示）→ 營業家數', async () => {
  const db = memoryDb(); const logs = [];
  const tax = ['營業地址,統一編號,總機構統一編號,營業人名稱,資本額,設立日期,組織別名稱,使用統一發票,行業代號,名稱', '臺北市中正區,1,,甲,1,1,獨資,Y,791111,旅行社', '臺北市中正區,2,,乙,1,1,獨資,Y,561111,餐館'];
  const api = fakeApi();
  const fetchImpl = async (url, opts) => (String(url).endsWith('.csv')
    ? { ok: true, status: 200, body: (async function* () { yield new TextEncoder().encode(tax.join('\r\n')); })() }
    : api(url, opts));
  const n = await runMarketSync({ db, deadline: Date.now() + 60_000, workerId: 'w', log: (...a) => logs.push(a.join(' ')), fetchImpl, sleep: async () => {} });
  assert.equal(n, 3);
  const st = Object.fromEntries(db.runs.map((r) => [r.dataset, r]));
  assert.equal(st.industries.status, 'done', st.industries.error);
  assert.equal(st.industries.latest, '2026-09-01');
  assert.ok(db.t.mk_industries.get('47-48') && db.t.mk_industries.get('47').parent_code === '47-48');
  assert.equal(st.consumption.status, 'done', st.consumption.error);
  // 臺北市 500 筆（12 個月 × 零售／餐飲 × 載具）合併後再加旅行業；其餘 20 個縣市各 2 筆
  assert.equal(st.consumption.latest, '2026-09-01');
  assert.match(st.consumption.warning, /連江縣/);
  assert.match(st.consumption.warning, /未知行業/);
  assert.equal(st.consumption.detail.perCity['臺北市'], 502);
  assert.ok([...db.t.mk_consumption_monthly.values()].some((r) => r.industry_code === '47-48'));
  assert.equal(db.t.mk_industries.get('79').has_consumption, true);
  assert.equal(db.t.mk_industries.get('01').has_consumption, false);
  assert.equal(st.business_counts.status, 'done', st.business_counts.error);
  assert.equal(db.t.mk_business_counts.size, 2);
  assert.equal(db.t.mk_industries.get('791111').parent_code, '79');
});

test('資料異常縮水：消費資料不覆蓋、標記警示', async () => {
  const db = memoryDb();
  for (let i = 0; i < 1000; i++) db.t.mk_consumption_monthly.set(`k${i}`, {});
  await runMarketSync({ db, deadline: Date.now() + 60_000, workerId: 'w', log: () => {}, fetchImpl: async (url) => (String(url).endsWith('.csv') ? { ok: false, status: 503 } : fakeApi()(url)), sleep: async () => {} });
  const c = db.runs.find((r) => r.dataset === 'consumption');
  assert.equal(c.status, 'done');
  assert.equal(c.rows, 0);
  assert.match(c.warning, /少 30% 以上/);
  assert.equal(db.t.mk_consumption_monthly.size, 1000);
  // 稅籍下載失敗 → 同步失敗（由資料庫決定是否重試）
  assert.equal(db.runs.find((r) => r.dataset === 'business_counts').status, 'failed');
});

test('消費資料先於行業對照執行：自動先同步行業對照', async () => {
  const db = memoryDb();
  db.runs.push({ id: 'r-c', dataset: 'consumption', status: 'queued', attempts: 0 }, { id: 'r-i', dataset: 'industries', status: 'queued', attempts: 0 }, { id: 'r-b', dataset: 'business_counts', status: 'done', attempts: 1 });
  await runMarketSync({ db, deadline: Date.now() + 60_000, workerId: 'w', log: () => {}, fetchImpl: fakeApi(), sleep: async () => {} });
  assert.equal(db.runs.find((r) => r.id === 'r-c').status, 'done');
  assert.ok(db.t.mk_consumption_monthly.size > 0);
});

test('新進入者：設立日期解析（民國、西元、分隔符）與近 36 個月彙總；無法解析只計數', async () => {
  const now = new Date('2026-12-12T00:00:00Z');
  assert.equal(setupMonthOf('1120315', now), '2023-03-01');
  assert.equal(setupMonthOf('990101', now), '2010-01-01');
  assert.equal(setupMonthOf('20260105', now), '2026-01-01');
  assert.equal(setupMonthOf('115/11/30', now), '2026-11-01');
  assert.equal(setupMonthOf('2025-07-01', now), '2025-07-01');
  for (const bad of ['', '1', '1121315', 'abc', '1990/13/01', '1300101']) assert.equal(setupMonthOf(bad, now), null, bad);
  const lines = ['營業地址,統一編號,總機構統一編號,營業人名稱,資本額,設立日期,組織別名稱,使用統一發票,行業代號,名稱',
    '臺北市一號,1,,甲,1,1151101,獨資,Y,561111,餐館', '臺北市二號,2,,乙,1,1151120,獨資,Y,561111,餐館', '臺北市三號,3,,丙,1,0991201,獨資,Y,561111,餐館',
    '臺北市四號,4,,丁,1,,獨資,Y,561111,餐館'];
  const r = await aggregateTaxCsv((async function* () { yield* lines; })(), { now });
  assert.equal(r.total, 4, '營業家數不受設立日期影響');
  assert.equal(r.setups.get('561111|臺北市|2026-11-01'), 2);
  assert.equal(r.setups.size, 1, '36 個月以前不保留');
  assert.equal(r.badDates, 1); assert.ok(r.hasSetupColumn);
});

test('新進入者：同步時整批覆蓋；資料表尚未建立時只記錄警告，營業家數照常寫入', async () => {
  const lines = () => (async function* () { yield '營業地址,統一編號,總機構統一編號,營業人名稱,資本額,設立日期,組織別名稱,使用統一發票,行業代號,名稱'; yield '臺北市一號,1,,甲,1,1151101,獨資,Y,561111,餐館'; })();
  const db = memoryDb(); const written = [];
  db.replaceSetups = async (rows, statDate) => { written.push({ rows, statDate }); };
  const now = new Date('2026-12-12T04:00:00Z');
  const r = await syncBusinessCounts({ db, deps: {}, runId: 'run1', lines: lines(), now });
  assert.equal(r.warning, null); assert.equal(r.detail.setups.rows, 1);
  assert.deepEqual(written[0].rows[0], { industry_code: '561111', city_name: '臺北市', setup_month: '2026-11-01', businesses: 1, stat_date: '2026-12-12', run_id: 'run1' });
  const db2 = memoryDb(); db2.replaceSetups = async () => { throw new Error('relation "mk_business_setups" does not exist'); };
  const r2 = await syncBusinessCounts({ db: db2, deps: {}, runId: 'run2', lines: lines(), now });
  assert.equal(r2.rows, 1, '營業家數照常寫入'); assert.match(r2.warning, /新進入者資料未更新/);
  assert.equal(db2.t.mk_business_counts.size, 1);
});
