// 共用搜尋服務（競品分析、市場情報共用一份；健檢報告「資源共用」第 1 項）
// - Tavily：新聞／一般搜尋（POST /search）、補內文（POST /extract）；Key 只放 Authorization 標頭
// - Serper：Google 搜尋（/search）、購物（/shopping）；Key 只放 X-API-KEY 標頭
// - 暫時性錯誤（連線中斷、429、5xx）重試 1 次；Key 無效、額度用完不重試；錯誤訊息不含金鑰或回應內容
// - 參數只送官方文件列出的欄位；值為 null 的選項不送（各呼叫端沿用原本送出的內容，行為不變）
// API Key 由環境變數傳入（TAVILY_API_KEY、SERPER_API_KEY，Cloud Run Secret），不寫入程式、資料庫或前端
export const TAVILY_URL = 'https://api.tavily.com';
export const SERPER_URL = 'https://google.serper.dev';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function tavilyPost(path, body, { apiKey, fetchImpl = fetch, sleep = wait, what }) {
  for (let i = 0; ; i++) {
    const r = await fetchImpl(`${TAVILY_URL}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) }).catch(() => ({ ok: false, status: 0 }));
    if (r.ok) return r.json();
    if (i === 0 && (!r.status || r.status === 429 || r.status >= 500)) { await sleep(2000); continue; }
    throw new Error(r.status === 401 ? 'Tavily API Key 無效' : r.status === 432 || r.status === 433 ? 'Tavily 額度已用完' : `Tavily ${what}失敗（HTTP ${r.status || '連線中斷'}）`);
  }
}

// Tavily 額度（官方 GET /usage，https://docs.tavily.com/documentation/api-reference/endpoint/usage）
// 回傳方案名稱、本期已用、上限；方案沒有上限（null）時改用這把 Key 的額度
export async function tavilyUsage({ apiKey, fetchImpl = fetch }) {
  const r = await fetchImpl(`${TAVILY_URL}/usage`, { method: 'GET', headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000) }).catch(() => ({ ok: false, status: 0 }));
  if (!r.ok) throw new Error(r.status === 401 ? 'Tavily API Key 無效' : `Tavily 額度查詢失敗（HTTP ${r.status || '連線中斷'}）`);
  const j = await r.json(); const a = j?.account || {}; const k = j?.key || {};
  const n = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  const planLimit = n(a.plan_limit);
  return { plan: a.current_plan ? String(a.current_plan).slice(0, 60) : null, used: planLimit != null ? n(a.plan_usage) : n(k.usage), limit: planLimit ?? n(k.limit) };
}

/**
 * Tavily 搜尋；預設＝新聞、台灣、近一個月（競品威脅新聞沿用）
 * withUsage: true → 回傳 { results, credits }（市場情報記錄實際額度）；否則回傳 results 陣列
 */
export async function tavilySearch(query, { apiKey, fetchImpl, sleep, topic = 'news', timeRange = 'month', startDate = null, country = 'taiwan', language = null,
  maxResults = 10, includeDomains = null, withUsage = false } = {}) {
  const body = { query, topic, search_depth: 'basic', max_results: maxResults, include_answer: false, include_raw_content: false, include_published_date: true,
    ...(timeRange ? { time_range: timeRange } : {}), ...(startDate ? { start_date: startDate } : {}), ...(country ? { country } : {}), ...(language ? { language } : {}),
    ...(includeDomains?.length ? { include_domains: includeDomains } : {}), ...(withUsage ? { include_usage: true } : {}) };
  const j = await tavilyPost('/search', body, { apiKey, fetchImpl, sleep, what: '搜尋' });
  const results = j.results || [];
  return withUsage ? { results, credits: Number(j.usage?.credits ?? 1) } : results;
}

// Tavily Extract（基本）：只在摘要太短時補內文；每 5 個成功網址 1 個額度，失敗不計費
export async function tavilyExtract(urls, { apiKey, fetchImpl, sleep } = {}) {
  if (!urls.length) return [];
  return tavilyPost('/extract', { urls, extract_depth: 'basic' }, { apiKey, fetchImpl, sleep, what: '擷取' }).then((j) => j.results || []);
}

/**
 * Serper Google 搜尋／購物；只回傳 http(s) 連結
 * full: false（價格來源）→ { link, title }，不保留摘要；full: true（市場情報）→ 另附 snippet、date
 */
export async function serperSearch({ q, kind = 'web', gl = 'tw', hl = 'zh-tw', full = false }, { apiKey, fetchImpl = fetch, timeoutMs = 15_000 } = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${SERPER_URL}/${kind === 'shopping' ? 'shopping' : 'search'}`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ q, gl, hl, num: 10 }),
    }).catch(() => ({ ok: false, status: 0 }));
    if (!res.ok) throw new Error(`Serper ${res.status || '連線中斷'}`); // 不回傳回應內容（避免帶出金鑰或帳號資訊）
    const data = await res.json();
    const list = kind === 'shopping' ? data.shopping : data.organic;
    return (Array.isArray(list) ? list : []).filter((x) => /^https?:\/\//.test(x?.link || ''))
      .map((x) => (full ? { link: x.link, title: String(x.title || '').slice(0, 200), snippet: String(x.snippet || ''), date: x.date || null } : { link: x.link, title: String(x.title || '').slice(0, 200) }));
  } finally { clearTimeout(t); }
}
