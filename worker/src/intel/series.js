// 市場情報中心 › 市場數據：指標時間序列同步（寫入 mi_series，見 migration 20270116100000_market_intel.sql）
//   fx_commodity  四個來源同時執行（皆為可商用的公開資料、不需金鑰）：
//                 美元：中央銀行「銀行間市場新臺幣對美元收盤匯率」（政府資料開放授權，data.gov.tw 7232，每日）
//                 其他幣別：關務署「每旬報關匯率」（政府資料開放授權，data.gov.tw 6708，每 10 天，見 ./customs.js）
//                 原油：美國能源資訊署 EIA 現貨價（經 FRED CSV，公有領域，見 ./oil.js）
//                 黃金：世界銀行商品價格 Pink Sheet 月平均價（CC BY 4.0，見 ./gold.js）
//   twse_revenue  臺灣證券交易所 OpenAPI：上市公司每月營業收入（千元）與產業合計
// 規則：只寫入官方提供的數值，不推估、不補值；無效值略過。
// （FinMind 已移除：免費方案不含商用授權；資料庫殘留的 FinMind 舊資料由 mi_series_get 排除，見 SQL 20270128090000）
import { getJson } from '../market.js';
import { syncCustoms } from './customs.js';
import { syncOil } from './oil.js';
import { syncGold } from './gold.js';

// 中央銀行 WebAPI：回傳 2008 年起全部日資料 [{ 日期: 'YYYYMMDD', NTD_USD: '32.443' }]
export const CBC_USD_API = 'https://cpx.cbc.gov.tw/api/OpenData/FTDOpenData_Day';
export const CBC_USD_SOURCE = '中央銀行 銀行間收盤匯率';
export const TWSE_REVENUE_API = 'https://openapi.twse.com.tw/v1/opendata/t187ap05_L';
export const FX = ['USD', 'JPY', 'CNY', 'EUR', 'KRW', 'HKD', 'THB', 'SGD'];
const BACKFILL_DAYS = 3 * 365;

const day = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => day(new Date(Date.parse(`${s}T00:00:00Z`) + n * 864e5));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

// 中央銀行美元收盤匯率（新台幣／美元）；非數值（例如 '-'）略過
export const cbcUsdRows = (list) => (Array.isArray(list) ? list : [])
  .map((r) => { const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(r?.['日期'] || '').trim()); return { key: 'fx:USD', date: m ? `${m[1]}-${m[2]}-${m[3]}` : null, value: num(String(r?.NTD_USD ?? '').trim() || null), source: CBC_USD_SOURCE, extra: { src: 'cbc' } }; })
  .filter((r) => r.date && r.value != null && r.value > 0);

async function syncCbcUsd({ db, deps, today }) {
  // 中央銀行 API 一次回傳全部日資料：每次都寫入近 3 年（約 750 筆、一次請求），
  // 每一筆都帶 extra.src = 'cbc'（畫面辨識來源）
  const start = addDays(today, -BACKFILL_DAYS);
  const out = cbcUsdRows(await getJson(CBC_USD_API, deps)).filter((r) => r.date >= start && r.date <= today);
  for (let i = 0; i < out.length; i += 500) { await db.upsert('mi_series', out.slice(i, i + 500), 'key,date'); await deps.touch?.(); }
  return out.length;
}

export const SOURCES_NOTE = '美元使用中央銀行每日收盤匯率；其他幣別使用關務署每旬報關匯率（每 10 天一筆）；原油使用美國能源資訊署 EIA 現貨價；黃金使用世界銀行月平均價（每月一筆）';
export async function syncFxCommodity({ db, deps, now = new Date() }) {
  const today = day(now);
  // 警示只放真正的失敗；資料來源說明放在 detail.note
  const warn = []; const detail = { note: SOURCES_NOTE };
  // 四個來源互不相依：同時執行，總時間取最慢的一個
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
