// 市場數據「匯率與原物料」：財政部關務署「每旬報關匯率」（政府資料開放授權條款第 1 版，data.gov.tw 6708，不需金鑰）
// FinMind 暫停期間，美元以外的匯率改用此來源（臺灣銀行牌告網站對伺服器連線有機器人驗證，不使用）
// 數值為臺灣銀行賣出匯率（進口報關適用），每旬（1–10、11–20、21–月底）一筆，點的日期為該旬第一天
//   當旬 JSON：{ start: 'YYYYMMDD', end: 'YYYYMMDD', items: [{ code, buyValue, sellValue }] }（舊版曾出現 key 未加引號，一併容許）
//   歷史文字檔：每列固定寬度「幣別3 年(民國)3 月2 旬1 買入8 賣出8」，8 碼數字前 3 碼為整數（例 03255500 → 32.555）
// 規則：只寫入官方數值，不推估；格式不符的列略過，全部不符時丟錯（附實際開頭內容以便判斷）
export const CUSTOMS_HOST = 'portal.sw.nat.gov.tw';
export const CUSTOMS_CURRENT_URL = `https://${CUSTOMS_HOST}/APGQ/GC331!downLoad?formBean.downLoadFile=CURRENT_JSON`;
export const CUSTOMS_HISTORY_URL = `https://${CUSTOMS_HOST}/APGQ/GC331!downLoad?formBean.downLoadFile=HISTORY_TXT`;
export const CUSTOMS_SOURCE = '關務署 每旬報關匯率';
const SEC_DAY = { 1: '01', 2: '11', 3: '21' };
const SEC_LABEL = { 1: '上旬', 2: '中旬', 3: '下旬' };
const snippet = (t) => String(t || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
const num = (v) => { const s = String(v ?? '').trim(); if (!/^\d+(\.\d+)?$/.test(s)) return null; const n = Number(s); return Number.isFinite(n) && n > 0 ? n : null; };
const ymd = (s) => { const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(s || '').trim()); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };
const secOf = (date) => { const d = Number(date.slice(8, 10)); return d >= 21 ? 3 : d >= 11 ? 2 : 1; };

const row = (code, date, buy, sell) => ({ key: `fx:${code}`, date, value: sell, source: CUSTOMS_SOURCE,
  extra: { src: 'customs', buy, sell, period: `${date.slice(0, 7)}${SEC_LABEL[secOf(date)]}` } });

export function parseCurrent(text, codes) {
  const raw = String(text || '').replace(/^\uFEFF/, '').trim();
  if (raw.startsWith('<')) throw new Error(`關務署回傳網頁而非 JSON：${snippet(raw)}`);
  let j;
  try { j = JSON.parse(raw); } catch {
    try { j = JSON.parse(raw.replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":')); } catch { throw new Error(`關務署 JSON 格式不符：${snippet(raw)}`); }
  }
  const start = ymd(j?.start); const items = Array.isArray(j?.items) ? j.items : null;
  if (!start || !items) throw new Error(`關務署 JSON 缺少 start／items：${snippet(raw)}`);
  const date = `${start.slice(0, 8)}${SEC_DAY[secOf(start)]}`;
  const out = [];
  for (const it of items) {
    const code = String(it?.code || '').trim().toUpperCase(); const buy = num(it?.buyValue); const sell = num(it?.sellValue);
    if (!/^[A-Z]{3}$/.test(code) || sell == null || (codes && !codes.includes(code)) || (buy != null && buy > sell)) continue;
    out.push(row(code, date, buy, sell));
  }
  return { start, end: ymd(j?.end), rows: out };
}

export function parseHistory(text, codes, from) {
  const out = []; let matched = 0; let first = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (first == null) first = line;
    const m = /^([A-Z]{3})(\d{3})(\d{2})([123])(\d{8})(\d{8})/.exec(line.trim());
    if (!m) continue;
    matched++;
    const [, code, rocY, mm, sec, b, s] = m;
    const date = `${Number(rocY) + 1911}-${mm}-${SEC_DAY[sec]}`;
    const buy = num(`${b.slice(0, 3)}.${b.slice(3)}`); const sell = num(`${s.slice(0, 3)}.${s.slice(3)}`);
    if (Number(mm) < 1 || Number(mm) > 12 || sell == null || (codes && !codes.includes(code)) || (from && date < from)) continue;
    out.push(row(code, date, buy, sell));
  }
  if (!matched && first != null) throw new Error(`關務署歷史匯率格式不符：${snippet(first)}`);
  return out;
}

// 只連線關務署官方 HTTPS 網域；逾時 30 秒；連線中斷或 5xx 重試 1 次；不跟隨轉址
export async function fetchCustoms(url, { fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.hostname !== CUSTOMS_HOST) throw new Error('只允許連線關務署官方網站');
  for (let i = 0; ; i++) {
    let res = null;
    try { res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000), redirect: 'error' }); } catch { res = null; }
    if (res?.ok) return await res.text();
    if (i === 0 && (!res || res.status >= 500)) { await sleep(2000); continue; }
    throw new Error(res ? `關務署回應 HTTP ${res.status}` : '無法連線關務署');
  }
}

// 同步：寫入當旬；近 3 年資料不足 80 旬時下載歷史文字檔補齊（只下載一次，之後每次只抓當旬）
export async function syncCustoms({ db, deps, codes, now = Date.now() }) {
  const opts = { fetchImpl: deps.fetchImpl, sleep: deps.sleep };
  const cur = parseCurrent(await fetchCustoms(CUSTOMS_CURRENT_URL, opts), codes);
  if (!cur.rows.length) throw new Error('關務署當旬匯率沒有指定幣別的資料');
  await db.upsert('mi_series', cur.rows, 'key,date');
  let rows = cur.rows.length; let history = 0; let historyError = null;
  const from = new Date(now - 1095 * 864e5).toISOString().slice(0, 10);
  const probe = codes.find((c) => cur.rows.some((r) => r.key === `fx:${c}`));
  const have = await db.seriesDates(`fx:${probe}`, CUSTOMS_SOURCE, from);
  if (have.size < 80) {
    try {
      const out = parseHistory(await fetchCustoms(CUSTOMS_HISTORY_URL, opts), codes, from);
      for (let i = 0; i < out.length; i += 500) { await db.upsert('mi_series', out.slice(i, i + 500), 'key,date'); await deps.touch?.(); }
      history = out.length; rows += out.length;
    } catch (e) { historyError = e.message; }
  }
  return { rows, period: cur.start, currencies: cur.rows.map((r) => r.key.slice(3)), history, historyError };
}
