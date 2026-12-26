// Serper.dev Google Search API：只回傳連結與標題（搜尋摘要與 Shopping 價格不採用，價格由來源頁驗證）
// API Key 由 Worker 環境變數 SERPER_API_KEY 提供（Cloud Run Job Secret），只放在請求標頭
export const SERPER_URL = 'https://google.serper.dev';

export async function serperSearch({ q, kind = 'web', gl = 'tw', hl = 'zh-tw' }, { apiKey, fetchImpl = fetch, timeoutMs = 15_000 } = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${SERPER_URL}/${kind === 'shopping' ? 'shopping' : 'search'}`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ q, gl, hl, num: 10 }),
    });
    if (!res.ok) throw new Error(`Serper ${res.status}`); // 不回傳回應內容（避免帶出金鑰或帳號資訊）
    const data = await res.json();
    const list = kind === 'shopping' ? data.shopping : data.organic;
    return (Array.isArray(list) ? list : []).filter((x) => /^https?:\/\//.test(x?.link || '')).map((x) => ({ link: x.link, title: String(x.title || '').slice(0, 200) }));
  } finally { clearTimeout(t); }
}
