// AI 市場情報 第 4 階段：AI 深度研究（Gemini Deep Research Agent，官方預覽版）
// 官方文件：https://ai.google.dev/gemini-api/docs/interactions/deep-research
//   * 只能透過 Interactions API：POST /v1beta/interactions（agent、input、background: true、agent_config.type = deep-research）
//   * 背景執行，輪詢 GET /v1beta/interactions/{id}，狀態 in_progress → completed / failed；報告在最後一個 model_output 步驟的文字
//   * 用量：usage.total_input_tokens、total_cached_tokens、total_output_tokens、total_thought_tokens
// 規則：
//   * API Key 只從環境變數 GEMINI_API_KEY 讀取（Cloud Run Secret），只放 x-goog-api-key 標頭，不寫入資料庫、錯誤訊息或紀錄
//   * 一件研究最長 60 分鐘，逾時取消；Worker 執行時間用完時不結束研究，由下一次 Worker 依 interaction_id 接手輪詢
//   * 費用為估算：token × Gemini 3.1 Pro 單價（官方價目表，≤200k 級距；可用環境變數 GEMINI_DR_PRICING 覆寫），
//     工具讀取網頁的 token 以輸入單價計；Google 搜尋次數（usage.grounding_tool_count）另外記錄，費用未計入（每月前 5,000 次免費，之後每千次 US$14）；實際以 Google 帳單為準
export const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta';
export const RESEARCH_AGENT = 'deep-research-preview-04-2026';
const MAX_MINUTES = 60;
// 每百萬 token 美元
const DEFAULT_PRICE = { input: 2, cached: 0.2, output: 12 };
const REGION = { TW: '台灣', JP: '日本', CN: '中國', US: '美國', KR: '韓國', SEA: '東南亞', EU: '歐洲', GLOBAL: '國際' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 提示詞 v2（0.57.0）：依正式環境第一份研究（2027-01-01）的實際用量調整
//   * 該份報告 19,976 字中 66% 是網址：Agent 在文末另列 46 筆 vertexaisearch 轉址清單 → 要求不要另列，程式也會清掉
//   * 「重要數字至少兩個來源」讓 Agent 搜尋 28 次、讀取網頁 92,809 token → 只有關鍵結論要求兩個來源，證據足夠就停止
//   * 帶入主題已收集的情報（標題、日期、網域，最多 8 則），避免新聞收集與深度研究重複查證同一批資料
export const PROMPT_VERSION = 2;
export function buildPrompt(question, topic = {}, known = []) {
  const list = (a) => (Array.isArray(a) ? a.filter(Boolean) : []);
  const ctx = [
    topic.name && `主題：${topic.name}`,
    list(topic.regions).length && `地區：${list(topic.regions).map((r) => REGION[r] || r).join('、')}`,
    list(topic.brands).length && `品牌：${list(topic.brands).slice(0, 8).join('、')}`,
    list(topic.products).length && `產品：${list(topic.products).slice(0, 8).join('、')}`,
    list(topic.keywords).length && `關鍵字：${list(topic.keywords).slice(0, 8).join('、')}`,
  ].filter(Boolean).join('；');
  const kn = list(known).slice(0, 8).map((k) => `- ${k.title}（${[k.date, k.domain].filter(Boolean).join('，')}）`).join('\n');
  return `以繁體中文（台灣用語）寫市場研究報告，讀者是台灣企業主管。
研究問題：${question}
${ctx}
${kn ? `已掌握的情報（系統已收集，可直接引用結論，不必重複查證）：\n${kn}\n` : ''}規則：
1. 優先用政府統計、官方公告、財報與主要媒體；關鍵結論至少 2 個來源，其他數字 1 個可信來源即可；只有單一來源的關鍵結論標示「未經交叉確認」。證據足夠就停止搜尋，不要重複搜尋相同主題。
2. 事實與數字用 Markdown 連結標出處（原始網址）；不要在文末另列參考資料清單，不要 [cite] 標記；不要捏造。
3. 推論寫「推估」或「可能」；不寫缺乏證據或與問題無關的內容。
4. 結構：## 摘要（3–5 點）／## 主要發現／## 關鍵數據（表格最多 8 列）／## 機會與風險／## 建議行動（3–5 點，具體可執行）／## 資料限制。
5. 全文 1,200–2,500 字（不含網址），各段不重複前文。`;
}

// 報告清理（程式處理，不經 AI）：移除文末參考資料清單、vertexaisearch 轉址、[cite: n] 標記與多餘反引號
const REDIRECT = /^https?:\/\/vertexaisearch\.cloud\.google\.com\/grounding-api-redirect\//;
export function cleanReport(md) {
  let s = String(md || '').replace(/\r\n/g, '\n');
  // 文末清單：標題（Sources／參考資料／References…）之後的內容，或連續的轉址編號清單
  s = s.replace(/\n+(?:#{1,4}\s*|\*\*)?(?:Sources|References|參考資料|參考來源|資料來源|引用來源)(?:\*\*)?\s*[:：]?\s*(?:\*\*)?\n[\s\S]*$/i, '');
  s = s.replace(/(?:\n\s*\d+\.\s*\[[^\]]*\]\(https?:\/\/vertexaisearch[^)]*\)\s*)+\s*$/g, '');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, t, u) => (REDIRECT.test(u) ? t : m));
  s = s.replace(/\[cite:\s*[\d,\s]+\]/gi, '').replace(/`(?=\[)/g, '').replace(/(\))`/g, '$1');
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function researchMetrics(u, startedAt, finishedAt = new Date().toISOString()) {
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const searches = (Array.isArray(u?.grounding_tool_count) ? u.grounding_tool_count : []).reduce((a, x) => a + n(x?.count), 0);
  const input = n(u?.total_input_tokens);
  return { searches, cacheRate: input ? Math.round((n(u?.total_cached_tokens) / input) * 1000) / 10 : 0,
    durationSec: startedAt ? Math.max(0, Math.round((Date.parse(finishedAt) - Date.parse(startedAt)) / 1000)) : null, promptVersion: PROMPT_VERSION };
}

export function extractReport(it) {
  const steps = Array.isArray(it?.steps) ? it.steps : [];
  const out = [...steps].reverse().find((s) => s?.type === 'model_output' && Array.isArray(s.content));
  const parts = out ? out.content : Array.isArray(it?.outputs) ? it.outputs : [];
  const text = parts.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n\n');
  return (text || (typeof it?.outputText === 'string' ? it.outputText : '')).trim();
}

export function extractSources(report, limit = 40) {
  const seen = new Map();
  const add = (url, title) => { const u = url.replace(/[)。，、；.,;]+$/u, ''); if (/^https?:\/\//.test(u) && !REDIRECT.test(u) && !seen.has(u)) seen.set(u, { title: (title || '').trim() || new URL(u).hostname, url: u }); };
  for (const m of String(report || '').matchAll(/\[([^\]]{1,200})\]\((https?:\/\/[^\s)]+)\)/g)) add(m[2], m[1]);
  const bare = String(report || '').replace(/\[[^\]]*\]\(https?:\/\/[^\s)]+\)/g, '');
  for (const m of bare.matchAll(/https?:\/\/[^\s)<>\]」』]+/g)) add(m[0], '');
  return [...seen.values()].slice(0, limit);
}

export function costOfUsage(u, env = process.env) {
  if (!u) return 0;
  let p = DEFAULT_PRICE;
  if (env.GEMINI_DR_PRICING) { try { p = { ...DEFAULT_PRICE, ...JSON.parse(env.GEMINI_DR_PRICING) }; } catch { /* 格式錯誤沿用預設 */ } }
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  // 工具讀取網頁的 token（total_tool_use_tokens）不在 total_input_tokens 內，以輸入單價計
  const input = n(u.total_input_tokens) + n(u.total_tool_use_tokens); const cached = Math.min(n(u.total_cached_tokens), input);
  const out = n(u.total_output_tokens) + n(u.total_thought_tokens);
  return Math.round(((input - cached) * p.input + cached * p.cached + out * p.output) / 1e6 * 10000) / 10000;
}

async function call(method, path, { apiKey, fetchImpl, body }) {
  const r = await fetchImpl(`${GEMINI_API}${path}`, { method, headers: { 'x-goog-api-key': apiKey, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(60_000) })
    .catch(() => ({ ok: false, status: 0 }));
  if (r.ok) return r.json();
  const j = await r.json?.().catch(() => null);
  const msg = String(j?.error?.message || '').replace(/AIza[0-9A-Za-z_-]+/g, '***').slice(0, 200);
  throw new Error(r.status === 401 || r.status === 403 ? `Gemini 拒絕存取（HTTP ${r.status}）：請確認 GEMINI_API_KEY 與帳單狀態` : `Gemini API 失敗（HTTP ${r.status || '連線中斷'}）${msg ? `：${msg}` : ''}`);
}

async function finish(db, job, patch) { await db.update(job.id, { ...patch, finished_at: new Date().toISOString(), heartbeat_at: new Date().toISOString() }); }

// 平台費用：研究結束（已寫回結果）後由資料庫函式 mi_research_record_cost 依 mi_research.cost_usd 寫入；
// 失敗只記錄，不影響研究結果（費用紀錄受 cost_records_guard 保護，Worker 不直接寫入）
async function recordCost(db, job, cost, log) {
  if (!(cost > 0)) return;
  try { await db.recordCost(job.id); } catch (e) { log('[research] 平台費用寫入失敗', e.message); }
}

async function runOne(job, { db, apiKey, fetchImpl, sleep, deadline, pollMs, log }) {
  const withMetrics = (u) => (u ? { ...u, metrics: researchMetrics(u, job.started_at) } : null);
  if (!apiKey) { await finish(db, job, { status: 'failed', error: 'Worker 沒有設定 GEMINI_API_KEY，無法執行深度研究' }); return; }
  const opts = { apiKey, fetchImpl };
  let id = job.interaction_id;
  try {
    if (!id) {
      const known = await db.knownItems?.(job.topic_id).catch(() => []) || [];
      // 只開 Google 搜尋與讀取網頁；不開程式執行（市場研究用不到，官方預設會開）
      const it = await call('POST', '/interactions', { ...opts, body: { agent: job.agent || RESEARCH_AGENT, input: buildPrompt(job.question, job.topic, known), background: true,
        tools: [{ type: 'google_search' }, { type: 'url_context' }], agent_config: { type: 'deep-research', thinking_summaries: 'none', visualization: 'off' } } });
      if (!it?.id) throw new Error('Gemini 沒有回傳研究編號');
      id = it.id; await db.update(job.id, { interaction_id: id });
    }
    const started = Date.parse(job.started_at || new Date().toISOString());
    for (;;) {
      if (await db.cancelRequested(job.id)) {
        await call('POST', `/interactions/${id}/cancel`, opts).catch((e) => log('[research] 取消失敗', e.message));
        const it = await call('GET', `/interactions/${id}`, opts).catch(() => null);
        const cost = costOfUsage(it?.usage);
        await finish(db, job, { status: 'cancelled', usage: withMetrics(it?.usage), cost_usd: cost }); await recordCost(db, job, cost, log); return;
      }
      const it = await call('GET', `/interactions/${id}`, opts);
      if (it.status === 'completed') {
        const report = cleanReport(extractReport(it));
        const cost = costOfUsage(it.usage);
        if (!report) await finish(db, job, { status: 'failed', error: 'Gemini 回傳的報告是空的', usage: withMetrics(it.usage), cost_usd: cost });
        else await finish(db, job, { status: 'done', report: report.slice(0, 200000), sources: extractSources(report), usage: withMetrics(it.usage), cost_usd: cost, error: null });
        await recordCost(db, job, cost, log); return;
      }
      if (it.status === 'failed' || it.status === 'cancelled') {
        const cost = costOfUsage(it.usage);
        const msg = String(it.error?.message || it.errors?.[0]?.message || '研究失敗').replace(/AIza[0-9A-Za-z_-]+/g, '***');
        await finish(db, job, { status: 'failed', error: `Gemini：${msg}`.slice(0, 500), usage: withMetrics(it.usage), cost_usd: cost }); await recordCost(db, job, cost, log); return;
      }
      if (Date.now() - started > MAX_MINUTES * 60_000) {
        await call('POST', `/interactions/${id}/cancel`, opts).catch(() => {});
        await finish(db, job, { status: 'failed', error: `研究逾時（超過 ${MAX_MINUTES} 分鐘），已取消` }); return;
      }
      // Worker 時間快用完：不結束研究，留給下一次 Worker 接手（3 分鐘沒有心跳就能重新領取）
      if (Date.now() + pollMs > deadline) { log(`[research] ${job.id} 仍在進行，交給下一次 Worker`); return; }
      await db.update(job.id, { heartbeat_at: new Date().toISOString() });
      await sleep(pollMs);
    }
  } catch (e) {
    log('[research] 錯誤', e.message);
    await finish(db, job, { status: 'failed', error: String(e.message).slice(0, 500) });
  }
}

export async function runMarketResearch({ db, apiKey, deadline, workerId, fetchImpl = fetch, sleep = wait, log = console.log, pollMs = 15_000 }) {
  let n = 0;
  while (Date.now() < deadline) {
    const job = await db.claim(workerId);
    if (!job) break;
    log(`[research] ${job.id} 開始（${job.interaction_id ? '接手' : '新研究'}）`);
    await runOne(job, { db, apiKey, fetchImpl, sleep, deadline, pollMs, log });
    n++;
  }
  return n;
}
