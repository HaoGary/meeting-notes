// 市場情報中心 › 市場數據：指標時間序列同步（寫入 mi_series，見 migration 20270116100000_market_intel.sql）
//   fx_commodity  FinMind：臺灣銀行即期賣出匯率、布蘭特／西德州原油現貨價、黃金（每日取最後一筆）
//                 FinMind 暫停時：美元用中央銀行「銀行間市場新臺幣對美元收盤匯率」（政府資料開放授權，data.gov.tw 7232，每日）
//                 其他幣別用關務署「每旬報關匯率」（政府資料開放授權，data.gov.tw 6708，每 10 天，見 ./customs.js）
//                 原油用美國能源資訊署 EIA 現貨價（經 FRED CSV，公有領域，見 ./oil.js）
//                 黃金用世界銀行商品價格 Pink Sheet 月平均價（CC BY 4.0，見 ./gold.js）
//   twse_revenue  臺灣證券交易所 OpenAPI：上市公司每月營業收入（千元）與產業合計
// 規則：
//   * 只寫入官方提供的數值，不推估、不補值；無效值（例如 -99）略過。
//   * 增量更新：從資料庫最新日期的隔天開始抓；第一次匯率與原油回補 3 年、黃金 1 年（黃金為 5 分鐘報價，資料量大）。
//   * FinMind Token 選填（環境變數 FINMIND_TOKEN，Cloud Run Secret），不寫入程式或資料庫。
//   * FinMind 預設暫停（授權），FINMIND_ENABLED=1 才同步；上市公司月營收（TWSE OpenAPI）不受影響。
import { getJson } from '../market.js';
import { syncCustoms } from './customs.js';
import { syncOil } from './oil.js';
import { syncGold } from './gold.js';

export const FINMIND_API = 'https://api.finmindtrade.com/api/v4/data';
// 中央銀行 WebAPI：回傳 2008 年起全部日資料 [{ 日期: 'YYYYMMDD', NTD_USD: '32.443' }]
export const CBC_USD_API = 'https://cpx.cbc.gov.tw/api/OpenData/FTDOpenData_Day';
export const CBC_USD_SOURCE = '中央銀行 銀行間收盤匯率';
export const TWSE_REVENUE_API = 'https://openapi.twse.com.tw/v1/opendata/t187ap05_L';
export const FX = ['USD', 'JPY', 'CNY', 'EUR', 'KRW', 'HKD', 'THB', 'SGD'];
export const OIL = ['Brent', 'WTI'];
const BACKFILL_DAYS = { fx: 3 * 365, oil: 3 * 365, gold: 365 };

const day = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => day(new Date(Date.parse(`${s}T00:00:00Z`) + n * 864e5));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

async function finmind(dataset, params, deps) {
  const q = new URLSearchParams({ dataset, ...params });
  const headers = deps.token ? { Authorization: `Bearer ${deps.token}` } : {};
  const fetchImpl = (url, opts = {}) => deps.fetchImpl(url, { ...opts, headers: { ...(opts.headers || {}), ...headers } });
  const j = await getJson(`${FINMIND_API}?${q}`, { ...deps, fetchImpl });
  if (j?.status && Number(j.status) !== 200) throw new Error(`FinMind ${dataset}：${j.msg || j.status}`);
  return Array.isArray(j?.data) ? j.data : [];
}

// 匯率：即期賣出（spot_sell）；沒有即期報價（-99）的日子略過
// 臺灣銀行沒有即期報價的幣別（例如韓元只有現金）：整個幣別改用現金賣出（cash_sell），extra 標示 basis: cash（不混用兩種報價）
export function fxRows(rows, currency) {
  const field = rows.some((r) => num(r.spot_sell) > 0) ? 'spot_sell' : 'cash_sell';
  return rows
    .map((r) => ({ key: `fx:${currency}`, date: String(r.date).slice(0, 10), value: num(r[field]), source: 'FinMind TaiwanExchangeRate', ...(field === 'cash_sell' ? { extra: { basis: 'cash' } } : {}) }))
    .filter((r) => r.value != null && r.value > 0 && /^\d{4}-\d{2}-\d{2}$/.test(r.date));
}
export const oilRows = (rows, name) => rows
  .map((r) => ({ key: `oil:${name}`, date: String(r.date).slice(0, 10), value: num(r.price), source: 'FinMind CrudeOilPrices' }))
  .filter((r) => r.value != null && r.value > 0);
// 黃金：每 5 分鐘一筆 → 每日取最後一筆
export function goldRows(rows) {
  const last = new Map();
  for (const r of rows) {
    const t = String(r.date); const d = t.slice(0, 10); const v = num(r.Price ?? r.price);
    if (v == null || v <= 0 || !/^\d{4}-\d{2}-\d{2}/.test(t)) continue;
    const cur = last.get(d);
    if (!cur || t > cur.t) last.set(d, { t, v });
  }
  return [...last].sort(([a], [b]) => a.localeCompare(b)).map(([date, x]) => ({ key: 'gold', date, value: x.v, source: 'FinMind GoldPrice' }));
}

// 中央銀行美元收盤匯率（新台幣／美元）；非數值（例如 '-'）略過
export const cbcUsdRows = (list) => (Array.isArray(list) ? list : [])
  .map((r) => { const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(r?.['日期'] || '').trim()); return { key: 'fx:USD', date: m ? `${m[1]}-${m[2]}-${m[3]}` : null, value: num(String(r?.NTD_USD ?? '').trim() || null), source: CBC_USD_SOURCE, extra: { src: 'cbc' } }; })
  .filter((r) => r.date && r.value != null && r.value > 0);

// 美元：從中央銀行資料的最新日期隔天開始；第一次回補 3 年，覆蓋同日期的 FinMind 舊資料
async function syncCbcUsd({ db, deps, today }) {
  // 中央銀行 API 一次回傳全部日資料：每次都寫入近 3 年（約 750 筆、一次請求），
  // 讓每一筆都帶 extra.src = 'cbc'，畫面可排除同指標殘留的 FinMind 舊資料（授權）
  const start = addDays(today, -BACKFILL_DAYS.fx);
  const out = cbcUsdRows(await getJson(CBC_USD_API, deps)).filter((r) => r.date >= start && r.date <= today);
  for (let i = 0; i < out.length; i += 500) { await db.upsert('mi_series', out.slice(i, i + 500), 'key,date'); await deps.touch?.(); }
  return out.length;
}

// FinMind 免費方案為非商業授權（官方：公司的任何使用都需 Sponsor Pro），預設暫停；取得商用授權後設定環境變數 FINMIND_ENABLED=1
export const FINMIND_PAUSED = '美元使用中央銀行每日收盤匯率；其他幣別使用關務署每旬報關匯率（每 10 天一筆）；原油使用美國能源資訊署 EIA 現貨價；黃金使用世界銀行月平均價（每月一筆）；FinMind 暫停同步（免費方案不含商用授權），舊資料不顯示';
export async function syncFxCommodity({ db, deps, now = new Date() }) {
  const today = day(now);
  if (!deps.enabled) {
    // 警示只放真正的失敗；資料來源說明放在 detail.note（畫面不再一直顯示警示圖示）
    const warn = []; const detail = { paused: true, note: FINMIND_PAUSED };
    // 四個來源互不相依：同時執行，總時間取最慢的一個（原本依序執行，一個來源逾時會拖慢全部）
    const [usd, cus, oil, gold] = await Promise.allSettled([
      syncCbcUsd({ db, deps, today }),
      syncCustoms({ db, deps, codes: FX.filter((x) => x !== 'USD'), now: now.getTime() }),
      syncOil({ db, deps, today }),
      syncGold({ db, deps, today }),
    ]);
    let rows = 0;
    if (usd.status === 'fulfilled') { rows += usd.value; detail['fx:USD'] = usd.value; } else warn.push(`中央銀行美元匯率同步失敗：${usd.reason?.message}`);
    if (cus.status === 'fulfilled') {
      const c = cus.value; rows += c.rows; detail.customs = { period: c.period, currencies: c.currencies, history: c.history };
      if (c.historyError) warn.push(`關務署歷史匯率未補齊：${c.historyError}`);
    } else warn.push(`關務署報關匯率同步失敗：${cus.reason?.message}`);
    if (oil.status === 'fulfilled') { rows += oil.value.rows; Object.assign(detail, oil.value.detail); if (oil.value.errors.length) warn.push(`原油同步失敗：${oil.value.errors.join('、')}`); }
    if (gold.status === 'fulfilled') { rows += gold.value.rows; detail.gold = gold.value.skipped ? 'up-to-date' : gold.value.rows; } else warn.push(`黃金同步失敗：${gold.reason?.message}`);
    return { rows, latest: today, warning: warn.length ? warn.join('；').slice(0, 300) : null, detail };
  }
  const startOf = async (key, kind) => { const l = await db.seriesLatest(key); return l ? addDays(l, 1) : addDays(today, -BACKFILL_DAYS[kind]); };
  let rows = 0; const detail = {}; const skipped = [];
  for (const c of FX) {
    const start = await startOf(`fx:${c}`, 'fx');
    if (start > today) continue;
    const out = fxRows(await finmind('TaiwanExchangeRate', { data_id: c, start_date: start, end_date: today }, deps), c);
    await db.upsert('mi_series', out, 'key,date'); rows += out.length; detail[`fx:${c}`] = out.length; await deps.touch?.();
  }
  for (const o of OIL) {
    const start = await startOf(`oil:${o}`, 'oil');
    if (start > today) continue;
    const out = oilRows(await finmind('CrudeOilPrices', { data_id: o, start_date: start, end_date: today }, deps), o);
    await db.upsert('mi_series', out, 'key,date'); rows += out.length; detail[`oil:${o}`] = out.length; await deps.touch?.();
  }
  // 黃金按月分段抓（資料量大）
  for (let start = await startOf('gold', 'gold'); start <= today;) {
    const end = [addDays(start, 30), today].sort()[0];
    try {
      const out = goldRows(await finmind('GoldPrice', { start_date: start, end_date: end }, deps));
      await db.upsert('mi_series', out, 'key,date'); rows += out.length; detail.gold = (detail.gold || 0) + out.length;
    } catch (e) { skipped.push(`黃金 ${start}～${end}：${e.message}`); break; }
    await deps.touch?.();
    start = addDays(end, 1);
  }
  return { rows, latest: today, detail, warning: skipped.length ? skipped.join('；').slice(0, 300) : null };
}

// ── 上市公司月營收 ──
const rocMonth = (s) => { const m = /^(\d{3})(\d{2})$/.exec(String(s || '').trim()); return m ? `${Number(m[1]) + 1911}-${m[2]}-01` : null; };
const pct = (v) => { const n = num(v); return n == null ? null : Math.round(n * 100) / 100; };

export function revenueRows(list) {
  const rows = []; const byInd = new Map();
  for (const r of Array.isArray(list) ? list : []) {
    const date = rocMonth(r['資料年月']); const code = String(r['公司代號'] || '').trim(); const cur = num(r['營業收入-當月營收']);
    if (!date || !/^[0-9A-Z]{4,6}$/.test(code) || cur == null) continue;
    const industry = String(r['產業別'] || '').trim() || '其他';
    const prev = num(r['營業收入-上月營收']); const ly = num(r['營業收入-去年當月營收']);
    rows.push({ key: `rev:${code}`, date, value: cur, source: 'TWSE t187ap05_L', extra: {
      name: String(r['公司名稱'] || '').trim(), industry, mom: pct(r['營業收入-上月比較增減(%)']), yoy: pct(r['營業收入-去年同月增減(%)']),
      ytd: num(r['累計營業收入-當月累計營收']), ytdYoy: pct(r['累計營業收入-前期比較增減(%)']), prev, ly } }); // prev／ly：官方公布的上月、去年同月營收（畫面比較用）
    // 產業合計：同一批公司當月、上月、去年同月都有數值才計入，增減率才可比較
    const k = `${industry}|${date}`; const g = byInd.get(k) || { industry, date, cur: 0, prev: 0, ly: 0, n: 0, nPrev: 0, nLy: 0 };
    g.cur += cur; g.n++;
    if (prev != null && prev > 0) { g.prev += prev; g.nPrev++; }
    if (ly != null && ly > 0) { g.ly += ly; g.nLy++; }
    byInd.set(k, g);
  }
  for (const g of byInd.values()) {
    rows.push({ key: `revind:${g.industry}`, date: g.date, value: g.cur, source: 'TWSE t187ap05_L（產業合計）', extra: {
      companies: g.n,
      mom: g.nPrev === g.n && g.prev > 0 ? Math.round(((g.cur - g.prev) / g.prev) * 10000) / 100 : null,
      yoy: g.nLy === g.n && g.ly > 0 ? Math.round(((g.cur - g.ly) / g.ly) * 10000) / 100 : null } });
  }
  return rows;
}

export async function syncTwseRevenue({ db, deps }) {
  const list = await getJson(TWSE_REVENUE_API, deps);
  const rows = revenueRows(list);
  if (!rows.length) throw new Error('TWSE 月營收沒有資料或格式不符');
  for (let i = 0; i < rows.length; i += 500) { await db.upsert('mi_series', rows.slice(i, i + 500), 'key,date'); await deps.touch?.(); }
  const latest = rows.map((r) => r.date).sort().pop();
  const companies = rows.filter((r) => r.key.startsWith('rev:')).length;
  return { rows: rows.length, latest, detail: { companies, industries: rows.length - companies } };
}
