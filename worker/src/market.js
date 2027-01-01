// 市場數據同步（競品分析 › 市場數據 第一階段）
// 從政府公開資料取得資料，寫入全站共用的 mk_* 資料表；數值計算在資料庫 RPC，這裡只負責取得、清理與寫入。
//   industries       行業別電子發票開立統計（DonateScaleByBusiCd）→ mk_industries（中類 2 碼＋合併類）
//   consumption      消費通路發票統計（ConsumpInvoiceStatic）→ mk_consumption_monthly（月 × 縣市 × 行業 × 有無載具）
//   business_counts  全國營業(稅籍)登記 CSV → mk_business_counts（行業代號 6 碼 × 縣市 的營業家數彙總）＋ mk_industries 細類
//   population       戶政司 ODRP014 村里單一年齡人口 → mk_population（月 × 鄉鎮 × 5 歲年齡組 × 男女，只存加總）
// 規則：
//   * 不推估、不補值：API 沒有的資料就不寫入。
//   * 筆數比資料庫現有少 30% 以上時不覆蓋（政府資料偶有缺漏），同步標記 warning。
//   * 稅籍資料只彙總家數，不保存個別營業人。
import { syncFxCommodity, syncTwseRevenue } from './intel/series.js';

export const EINVOICE_API = 'https://dataset.einvoice.nat.gov.tw/ods/portal/api/v1';
export const TAX_CSV_URL = 'https://eip.fia.gov.tw/data/BGMOPEN1.csv';
export const POP_API = 'https://www.ris.gov.tw/rs-opendata/api/v1/datastore/ODRP014';
export const CITIES = ['臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市', '基隆市', '新竹市', '嘉義市', '新竹縣', '苗栗縣', '彰化縣',
  '南投縣', '雲林縣', '嘉義縣', '屏東縣', '宜蘭縣', '花蓮縣', '臺東縣', '澎湖縣', '金門縣', '連江縣'];
// 消費資料集以名稱表示行業，且 45／46、47／48 同名 → 合併類
export const GROUPS = { '45-46': { name: '批發業', members: ['45', '46'] }, '47-48': { name: '零售業', members: ['47', '48'] } };
const PAGE = 500;
const SHRINK_LIMIT = 0.7;

export const consumptionCodeOf = (code) => {
  const c = String(code || '');
  if (GROUPS[c]) return c;
  for (const [g, v] of Object.entries(GROUPS)) if (v.members.includes(c.slice(0, 2))) return g;
  return c.slice(0, 2);
};
export const normCity = (s) => String(s || '').trim().replace(/^台/, '臺').replace(/台(?=[北中南東])/g, '臺');
export const cityOfAddress = (addr) => { const c = normCity(String(addr || '').slice(0, 3)); return CITIES.includes(c) ? c : null; };
const ymToDate = (ym) => { const s = String(ym || ''); return /^\d{6}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-01` : null; };
const toInt = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n) : null; };
const taipeiDate = (d = new Date()) => new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10);

// 政府 API：暫時性錯誤（網路、5xx、429）重試 3 次
export async function getJson(url, { fetchImpl = fetch, waits = [2000, 5000, 10000], sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let i = 0; ; i++) {
    let err;
    try {
      const r = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(60_000) });
      if (r.ok) return await r.json();
      err = new Error(`HTTP ${r.status}：${url}`);
      if (r.status < 500 && r.status !== 429) throw err;
    } catch (e) { err = e; if (/HTTP 4\d\d/.test(e.message) && !/HTTP 429/.test(e.message)) throw e; }
    if (i >= waits.length) throw err;
    await sleep(waits[i]);
  }
}

// 分頁取得全部資料（每頁 500 筆，取到不足一頁為止）
export async function fetchAll(path, params, deps) {
  const out = [];
  for (let offset = 0; ; offset += PAGE) {
    const q = new URLSearchParams({ ...params, limit: String(PAGE), offset: String(offset) });
    const rows = await getJson(`${EINVOICE_API}/${path}?${q}`, deps);
    if (!Array.isArray(rows)) throw new Error(`${path} 回傳格式不是陣列`);
    out.push(...rows);
    await deps.touch?.();
    if (rows.length < PAGE) return out;
  }
}

// ── 行業對照 ────────────────────────────────────────────────────────
// 從最近 6 個月內第一個有資料的月份取得 2 碼中類清單；回傳該月全國各行業發票張數供對帳
export async function syncIndustries({ db, deps, now = new Date() }) {
  let rows = []; let ym = null;
  for (let back = 1; back <= 6 && !rows.length; back++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    ym = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    rows = await fetchAll('DonateScaleByBusiCd', { dataYm: ym }, deps);
  }
  if (!rows.length) throw new Error('最近 6 個月都沒有行業別資料');
  const mids = new Map();
  for (const r of rows) if (/^\d{2}$/.test(r.busiCd) && r.busiNm) mids.set(r.busiCd, String(r.busiNm).trim());
  if (mids.size < 50) throw new Error(`行業數只有 ${mids.size} 個，資料可能不完整，不更新`);
  const groupOf = (code) => Object.entries(GROUPS).find(([, g]) => g.members.includes(code))?.[0] || null;
  const upd = new Date().toISOString();
  const list = [...mids].map(([code, name]) => ({ code, name, level: 'mid', parent_code: groupOf(code), consumption_code: consumptionCodeOf(code), sort: Number(code), updated_at: upd }));
  for (const [code, g] of Object.entries(GROUPS)) list.push({ code, name: g.name, level: 'group', parent_code: null, consumption_code: code, sort: Number(g.members[0]), updated_at: upd });
  await db.upsert('mk_industries', list, 'code');
  return { rows: list.length, latest: ymToDate(ym), detail: { month: ym, industries: mids.size, invoices: rows.reduce((s, r) => s + (toInt(r.invoiceCreateCnt) || 0), 0) } };
}

// ── 消費資料 ────────────────────────────────────────────────────────
// 行業名稱 → 消費代碼（名稱唯一的中類；批發業／零售業 → 合併類）
export function nameMap(industries) {
  const byName = new Map();
  for (const i of industries) if (i.level === 'group') byName.set(i.name, i.code);
  for (const i of industries) if (i.level === 'mid' && !i.parent_code && !byName.has(i.name)) byName.set(i.name, i.code);
  return byName;
}

export function cleanConsumption(rows, byName) {
  const out = new Map(); const unmapped = new Map(); let bad = 0;
  for (const r of rows) {
    const month = ymToDate(r.invoiceYm); const city = normCity(r.hsnNm); const amount = toInt(r.invoiceCreateAmt); const invoices = toInt(r.invoiceCreateCnt);
    const code = byName.get(String(r.busiNm || '').trim());
    if (!month || !r.hsnCd || !city || amount === null || invoices === null || !['使用載具', '無載具'].includes(r.carrierTypeNm)) { bad++; continue; }
    if (!code) { unmapped.set(r.busiNm, (unmapped.get(r.busiNm) || 0) + 1); continue; }
    const withCarrier = r.carrierTypeNm === '使用載具';
    const key = `${month}|${r.hsnCd}|${code}|${withCarrier}`;
    const prev = out.get(key);
    // 同一鍵重複出現（理論上不會）：加總，避免後者覆蓋前者
    out.set(key, prev ? { ...prev, amount: prev.amount + amount, invoices: prev.invoices + invoices }
      : { month, city_code: r.hsnCd, city_name: city, industry_code: code, with_carrier: withCarrier, amount, invoices });
  }
  return { rows: [...out.values()], unmapped: Object.fromEntries(unmapped), bad };
}

export async function syncConsumption({ db, deps, runId, concurrency = 3 }) {
  let industries = await db.industries();
  // 行業對照還沒同步（例如第一次執行、或行業同步排在後面重試）：先同步行業對照再繼續
  if (!industries.some((i) => i.level === 'mid')) { await syncIndustries({ db, deps }); industries = await db.industries(); }
  const byName = nameMap(industries);
  const raw = []; const perCity = {};
  let next = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < CITIES.length) {
      const city = CITIES[next++];
      const rows = await fetchAll('ConsumpInvoiceStatic', { hsnNm: city }, deps);
      perCity[city] = rows.length; raw.push(...rows);
    }
  }));
  const { rows, unmapped, bad } = cleanConsumption(raw, byName);
  const empty = CITIES.filter((c) => !perCity[c]);
  const months = [...new Set(rows.map((r) => r.month))].sort();
  const detail = { fetched: raw.length, cleaned: rows.length, bad, unmapped, emptyCities: empty, perCity, from: months[0] || null, to: months.at(-1) || null };
  const existing = await db.count('mk_consumption_monthly');
  if (!rows.length) throw new Error('消費資料 API 沒有回傳資料');
  if (existing && rows.length < existing * SHRINK_LIMIT) {
    return { rows: 0, latest: null, warning: `本次取得 ${rows.length} 筆，比資料庫現有 ${existing} 筆少 30% 以上，未覆蓋舊資料`, detail };
  }
  for (let i = 0; i < rows.length; i += 1000) {
    await db.upsert('mk_consumption_monthly', rows.slice(i, i + 1000).map((r) => ({ ...r, run_id: runId })), 'month,city_code,industry_code,with_carrier');
    await deps.touch?.();
  }
  await db.setHasConsumption([...new Set(rows.map((r) => r.industry_code))]);
  const warnings = [];
  if (empty.length) warnings.push(`沒有資料的縣市：${empty.join('、')}`);
  if (Object.keys(unmapped).length) warnings.push(`無法對應的行業名稱：${Object.entries(unmapped).map(([n, c]) => `${n || '（空白）'} ${c} 筆`).join('、')}`);
  return { rows: rows.length, latest: months.at(-1) || null, warning: warnings.join('；') || null, detail };
}

// ── 營業家數（稅籍登記 CSV，串流讀取） ────────────────────────────────
// 簡易 CSV：支援雙引號欄位與欄位內逗號／雙引號跳脫
export function parseCsvLine(line) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

// 設立日期 → 設立月份（YYYY-MM-01）：民國年 YYYMMDD／YYMMDD（例 1120315）、西元 YYYYMMDD、或以 / - . 分隔；無法解析回傳 null
export function setupMonthOf(raw, now = new Date()) {
  const t = String(raw || '').trim();
  if (!t) return null;
  let y; let m;
  const sep = /^(\d{2,4})[/.-](\d{1,2})(?:[/.-]\d{1,2})?$/.exec(t);
  if (sep) { y = Number(sep[1]); m = Number(sep[2]); if (y < 1000) y += 1911; }
  else if (/^\d{8}$/.test(t) && Number(t.slice(0, 4)) >= 1900) { y = Number(t.slice(0, 4)); m = Number(t.slice(4, 6)); }
  else if (/^\d{6,7}$/.test(t)) { y = Number(t.slice(0, -4)) + 1911; m = Number(t.slice(-4, -2)); }
  else return null;
  if (!(m >= 1 && m <= 12) || y < 1900 || y > now.getUTCFullYear() + 1) return null;
  return `${y}-${String(m).padStart(2, '0')}-01`;
}
export const SETUP_MONTHS = 36; // 只保留近 36 個月設立的家數（新進入者分析用）

// 逐行彙總：行業代號（主行業）× 縣市 → 家數；同時收集細類名稱
// 新進入者：行業代號 × 縣市 × 設立月份（近 SETUP_MONTHS 個月）→ 家數；設立日期無法解析的資料列只計數，不影響營業家數
export async function aggregateTaxCsv(lines, { now = new Date() } = {}) {
  let header = null; const counts = new Map(); const names = new Map(); let total = 0; let skipped = 0;
  const setups = new Map(); let badDates = 0;
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - SETUP_MONTHS + 1, 1)).toISOString().slice(0, 10);
  for await (const rawLine of lines) {
    const line = rawLine.replace(/^﻿/, '');
    if (!line.trim()) continue;
    const cols = parseCsvLine(line);
    if (!header) {
      header = { addr: cols.indexOf('營業地址'), code: cols.indexOf('行業代號'), name: cols.indexOf('名稱'), setup: cols.indexOf('設立日期') };
      if (header.addr < 0 || header.code < 0) throw new Error(`稅籍資料欄位不符：${cols.slice(0, 10).join(',')}`);
      continue;
    }
    const code = cols[header.code]; const city = cityOfAddress(cols[header.addr]);
    if (!/^\d{6}$/.test(code || '') || !city) { skipped++; continue; }
    total++;
    const k = `${code}|${city}`; counts.set(k, (counts.get(k) || 0) + 1);
    if (header.name >= 0 && cols[header.name] && !names.has(code)) names.set(code, cols[header.name]);
    if (header.setup >= 0) {
      const month = setupMonthOf(cols[header.setup], now);
      if (!month) badDates++;
      else if (month >= since) { const sk = `${k}|${month}`; setups.set(sk, (setups.get(sk) || 0) + 1); }
    }
  }
  if (!header) throw new Error('稅籍資料是空的');
  return { counts, names, total, skipped, setups, badDates, hasSetupColumn: header.setup >= 0 };
}

export async function syncBusinessCounts({ db, deps, runId, lines, now = new Date() }) {
  const { counts, names, total, skipped, setups, badDates, hasSetupColumn } = await aggregateTaxCsv(lines, { now });
  const prevTotal = await db.latestBusinessTotal();
  const detail = { total, skipped, codes: names.size, cells: counts.size, previousTotal: prevTotal };
  if (!total) throw new Error('稅籍資料沒有可用的資料列');
  if (prevTotal && total < prevTotal * SHRINK_LIMIT) {
    return { rows: 0, latest: null, warning: `本次營業中家數 ${total}，比上次 ${prevTotal} 少 30% 以上，未寫入`, detail };
  }
  const statDate = taipeiDate(now);
  const mids = new Set((await db.industries()).filter((i) => i.level === 'mid').map((i) => i.code));
  const upd = new Date().toISOString();
  const fine = [...names].map(([code, name]) => ({ code, name, level: 'fine', parent_code: mids.has(code.slice(0, 2)) ? code.slice(0, 2) : null, consumption_code: consumptionCodeOf(code), sort: 0, updated_at: upd }));
  for (let i = 0; i < fine.length; i += 1000) await db.upsert('mk_industries', fine.slice(i, i + 1000), 'code');
  const rows = [...counts].map(([k, n]) => { const [industry_code, city_name] = k.split('|'); return { stat_date: statDate, industry_code, city_name, businesses: n, run_id: runId }; });
  for (let i = 0; i < rows.length; i += 1000) { await db.upsert('mk_business_counts', rows.slice(i, i + 1000), 'stat_date,industry_code,city_name'); await deps.touch?.(); }
  // 新進入者（設立月份）：整批覆蓋、只保留最新快照；資料表尚未建立（未執行 SQL）或寫入失敗時只記錄警告，不影響營業家數
  let warning = null;
  detail.setups = { cells: setups.size, badDates, hasSetupColumn };
  if (!hasSetupColumn) warning = '稅籍資料沒有「設立日期」欄位，未更新新進入者資料';
  else if (db.replaceSetups) {
    try {
      const srows = [...setups].map(([k, n]) => { const [industry_code, city_name, setup_month] = k.split('|'); return { industry_code, city_name, setup_month, businesses: n, stat_date: statDate, run_id: runId }; });
      await db.replaceSetups(srows, statDate, deps.touch);
      detail.setups.rows = srows.length;
    } catch (e) { warning = `新進入者資料未更新：${String(e.message || e).slice(0, 200)}`; }
  }
  return { rows: rows.length, latest: statDate, warning, detail };
}

// ── 人口（戶政司 ODRP014）────────────────────────────────────────────
// 西元年月 ↔ 民國年月（yyymm）
export const rocYm = (d) => `${d.getUTCFullYear() - 1911}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
const rocToDate = (ym) => { const s = String(ym); return `${Number(s.slice(0, -2)) + 1911}-${s.slice(-2)}-01`; };
const addMonthsUtc = (d, n) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
// 村里單一年齡 → 鄉鎮 × 5 歲年齡組（100 歲以上併入 100）× 男女
export function aggregatePopulation(rows) {
  const out = new Map(); let people = 0; let skipped = 0;
  for (const r of rows) {
    const site = String(r.site_id || '').trim(); const code = String(r.district_code || '').slice(0, 8);
    const county = normCity(site.slice(0, 3)); const town = site.slice(3);
    if (!CITIES.includes(county) || !town || code.length !== 8) { skipped++; continue; }
    for (let age = 0; age <= 100; age++) {
      const k = age === 100 ? '100up' : String(age).padStart(3, '0');
      const m = toInt(r[`people_age_${k}_m`]) || 0; const f = toInt(r[`people_age_${k}_f`]) || 0;
      if (!m && !f) continue;
      const band = Math.min(100, Math.floor(age / 5) * 5); const key = `${code}|${band}`;
      const o = out.get(key) || out.set(key, { town_code: code, county, town, age_band: band, male: 0, female: 0 }).get(key);
      o.male += m; o.female += f; people += m + f;
    }
  }
  return { cells: [...out.values()], people, skipped };
}
// 取得某月全部村里（分頁）；該月尚未公布或沒有資料時回傳 null
async function fetchPopulationMonth(yyymm, deps) {
  const rows = [];
  for (let page = 1; ; page++) {
    let o;
    try { o = await getJson(`${POP_API}/${yyymm}?PAGE=${page}`, deps); } catch (e) { if (page === 1 && /HTTP 4\d\d/.test(e.message)) return null; throw e; }
    const data = Array.isArray(o?.responseData) ? o.responseData : null;
    if (!data) { if (page === 1) return null; throw new Error(`人口資料第 ${page} 頁格式錯誤`); }
    rows.push(...data); await deps.touch?.();
    if (page >= Number(o.totalPage || 1)) return rows.length ? rows : null;
  }
}
// 同步最新月份（往前找 4 個月內已公布的）＋ 去年同月（計算年增率用，已有就不重抓）
export async function syncPopulation({ db, deps, runId, now = new Date() }) {
  let latest = null; let rows = null;
  for (let i = 0; i < 4 && !rows; i++) { latest = addMonthsUtc(now, -i); rows = await fetchPopulationMonth(rocYm(latest), deps); }
  if (!rows) throw new Error('近 4 個月沒有可用的人口資料');
  const months = [{ d: latest, rows }];
  const prev = addMonthsUtc(latest, -12);
  if (!(await db.hasPopulation(rocToDate(rocYm(prev))))) { const pr = await fetchPopulationMonth(rocYm(prev), deps); if (pr) months.push({ d: prev, rows: pr }); }
  const detail = { months: [] }; let written = 0; let warning = null;
  for (const m of months) {
    const month = rocToDate(rocYm(m.d));
    const { cells, people, skipped } = aggregatePopulation(m.rows);
    detail.months.push({ month, villages: m.rows.length, people, towns: new Set(cells.map((c) => c.town_code)).size, skipped });
    if (!people) { warning = `${month.slice(0, 7)} 人口資料沒有可用的資料列，未寫入`; continue; }
    const out = cells.map((c) => ({ ...c, stat_month: month, run_id: runId }));
    for (let i = 0; i < out.length; i += 1000) { await db.upsert('mk_population', out.slice(i, i + 1000), 'stat_month,town_code,age_band'); await deps.touch?.(); }
    written += out.length;
  }
  return { rows: written, latest: rocToDate(rocYm(latest)), warning, detail };
}

// 下載稅籍 CSV 為逐行串流
export async function* fetchLines(url, { fetchImpl = fetch } = {}) {
  const r = await fetchImpl(url, { signal: AbortSignal.timeout(20 * 60_000) });
  if (!r.ok || !r.body) throw new Error(`下載稅籍資料失敗：HTTP ${r.status}`);
  const decoder = new TextDecoder('utf-8'); let buf = '';
  for await (const chunk of r.body) {
    buf += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { yield buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1); }
  }
  buf += decoder.decode();
  if (buf) yield buf;
}

// ── 同步迴圈 ────────────────────────────────────────────────────────
export async function runMarketSync({ db, deadline, workerId, log = console.log, fetchImpl = fetch, sleep, finmindToken = process.env.FINMIND_TOKEN || '', finmindEnabled = process.env.FINMIND_ENABLED === '1' }) {
  let handled = 0;
  try { const q = await db.enqueueDue(); if (q?.queued?.length) log(`[market] 排入同步：${q.queued.join('、')}`); } catch (e) { log('[market] 排程檢查失敗', e.message); }
  while (Date.now() < deadline) {
    const run = await db.claim(workerId);
    if (!run) break;
    log(`[market] ${run.dataset} ${run.id} 開始（第 ${run.attempts} 次）`);
    const touch = () => db.touch(run.id).catch(() => {});
    const deps = { fetchImpl, touch, ...(sleep ? { sleep } : {}) };
    try {
      const r = run.dataset === 'fx_commodity' ? await syncFxCommodity({ db, deps: { ...deps, token: finmindToken, enabled: finmindEnabled } })
        : run.dataset === 'twse_revenue' ? await syncTwseRevenue({ db, deps })
        : run.dataset === 'industries' ? await syncIndustries({ db, deps })
        : run.dataset === 'consumption' ? await syncConsumption({ db, deps, runId: run.id })
          : run.dataset === 'population' ? await syncPopulation({ db, deps, runId: run.id })
            : run.dataset === 'business_counts' ? await syncBusinessCounts({ db, deps, runId: run.id, lines: fetchLines(TAX_CSV_URL, { fetchImpl }) })
              : (() => { throw new Error(`這個 Worker 版本不支援資料集 ${run.dataset}，請更新 Worker`); })();
      await db.finish(run.id, 'done', { rows: r.rows, latest: r.latest, warning: r.warning || null, detail: r.detail });
      log(`[market] ${run.dataset} 完成：${r.rows} 筆${r.warning ? `（${r.warning}）` : ''}`);
    } catch (e) {
      const msg = String(e?.message || e).slice(0, 1000);
      await db.finish(run.id, 'failed', { error: msg });
      log(`[market] ${run.dataset} 失敗：${msg}`);
    }
    handled++;
  }
  return handled;
}
