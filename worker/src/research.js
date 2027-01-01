// AI 市場情報 第 4 階段：AI 深度研究（Gemini Deep Research Agent，官方預覽版）
// 官方文件：https://ai.google.dev/gemini-api/docs/interactions/deep-research
//   * 只能透過 Interactions API：POST /v1beta/interactions（agent、input、background: true、agent_config.type = deep-research）
//   * 背景執行，輪詢 GET /v1beta/interactions/{id}，狀態 in_progress → completed / failed；報告在最後一個 model_output 步驟的文字
//   * 用量：usage.total_input_tokens、total_cached_tokens、total_output_tokens、total_thought_tokens
// 規則：
//   * API Key 只從環境變數 GEMINI_API_KEY 讀取（Cloud Run Secret），只放 x-goog-api-key 標頭，不寫入資料庫、錯誤訊息或紀錄
//   * 一件研究最長 60 分鐘，逾時取消；Worker 執行時間用完時不結束研究，由下一次 Worker 依 interaction_id 接手輪詢
//   * 費用為估算：token × Gemini 3.1 Pro 單價（官方價目表，≤200k 級距；可用環境變數 GEMINI_DR_PRICING 覆寫），
//     Google 搜尋次數沒有在用量中回報，未計入（每月前 5,000 次免費，之後每千次 US$14）；實際以 Google 帳單為準
export const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta';
export const RESEARCH_AGENT = 'deep-research-preview-04-2026';
const MAX_MINUTES = 60;
// 每百萬 token 美元
const DEFAULT_PRICE = { input: 2, cached: 0.2, output: 12 };
const REGION = { TW: '台灣', JP: '日本', CN: '中國', US: '美國', KR: '韓國', SEA: '東南亞', EU: '歐洲', GLOBAL: '國際' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function buildPrompt(question, topic = {}) {
  const list = (a) => (Array.isArray(a) ? a.filter(Boolean) : []);
  const ctx = [
    topic.name && `追蹤主題：${topic.name}`,
    list(topic.regions).length && `關注地區：${list(topic.regions).map((r) => REGION[r] || r).join('、')}`,
    list(topic.brands).length && `關注品牌／企業：${list(topic.brands).join('、')}`,
    list(topic.products).length && `產品／服務：${list(topic.products).join('、')}`,
    list(topic.keywords).length && `關鍵字：${list(topic.keywords).join('、')}`,
  ].filter(Boolean).join('\n');
  return `請以繁體中文（台灣用語）撰寫一份市場研究報告，讀者是台灣企業的經營與行銷主管。

研究問題：${question}

${ctx}

要求：
1. 交叉查證多個可信來源（政府統計、官方公告、上市公司財報、主要媒體），重要數字至少兩個來源；只有單一來源的內容標示「未經交叉確認」。
2. 每個事實與數字都用 Markdown 連結標示出處，例如 [交通部觀光署](https://…)；不要捏造數字或來源。
3. 區分事實與推論：推論請寫「推估」或「可能」。
4. 報告結構依序為：
   ## 摘要（3–5 點）
   ## 主要發現
   ## 關鍵數據（可用表格）
   ## 機會與風險
   ## 建議行動（具體、可執行，3–6 點）
   ## 資料限制
5. 全文 1,500–4,000 字，不要加入與研究問題無關的內容。`;
}

export function extractReport(it) {
  const steps = Array.isArray(it?.steps) ? it.steps : [];
  const out = [...steps].reverse().find((s) => s?.type === 'model_output' && Array.isArray(s.content));
  const parts = out ? out.content : Array.isArray(it?.outputs) ? it.outputs : [];
  const text = parts.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n\n');
  return (text || (typeof it?.outputText === 'string' ? it.outputText : '')).trim();
}

export function extractSources(report, limit = 60) {
  const seen = new Map();
  const add = (url, title) => { const u = url.replace(/[)。，、；.,;]+$/u, ''); if (/^https?:\/\//.test(u) && !seen.has(u)) seen.set(u, { title: (title || '').trim() || new URL(u).hostname, url: u }); };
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
  const input = n(u.total_input_tokens); const cached = Math.min(n(u.total_cached_tokens), input);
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

async function recordCost(db, job, usage, cost) {
  if (!(cost > 0)) return;
  await db.addCost({ usage_date: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10), service_id: 'google-gemini', item: 'AI 市場情報深度研究', model: RESEARCH_AGENT,
    usage_count: 1, tokens: Number(usage?.total_input_tokens || 0) + Number(usage?.total_output_tokens || 0) + Number(usage?.total_thought_tokens || 0), unit_cost: cost, amount: cost, currency: 'USD',
    status: 'estimated', source: 'auto', source_ref: `mi_research:${job.id}`, note: '依 token 用量 × Gemini 3.1 Pro 單價估算，未含 Google 搜尋次數' });
}

async function runOne(job, { db, apiKey, fetchImpl, sleep, deadline, pollMs, log }) {
  if (!apiKey) { await finish(db, job, { status: 'failed', error: 'Worker 沒有設定 GEMINI_API_KEY，無法執行深度研究' }); return; }
  const opts = { apiKey, fetchImpl };
  let id = job.interaction_id;
  try {
    if (!id) {
      const it = await call('POST', '/interactions', { ...opts, body: { agent: job.agent || RESEARCH_AGENT, input: buildPrompt(job.question, job.topic), background: true, agent_config: { type: 'deep-research', thinking_summaries: 'none', visualization: 'off' } } });
      if (!it?.id) throw new Error('Gemini 沒有回傳研究編號');
      id = it.id; await db.update(job.id, { interaction_id: id });
    }
    const started = Date.parse(job.started_at || new Date().toISOString());
    for (;;) {
      if (await db.cancelRequested(job.id)) {
        await call('POST', `/interactions/${id}/cancel`, opts).catch((e) => log('[research] 取消失敗', e.message));
        const it = await call('GET', `/interactions/${id}`, opts).catch(() => null);
        const cost = costOfUsage(it?.usage); await recordCost(db, job, it?.usage, cost);
        await finish(db, job, { status: 'cancelled', usage: it?.usage || null, cost_usd: cost }); return;
      }
      const it = await call('GET', `/interactions/${id}`, opts);
      if (it.status === 'completed') {
        const report = extractReport(it);
        const cost = costOfUsage(it.usage); await recordCost(db, job, it.usage, cost);
        if (!report) { await finish(db, job, { status: 'failed', error: 'Gemini 回傳的報告是空的', usage: it.usage || null, cost_usd: cost }); return; }
        await finish(db, job, { status: 'done', report: report.slice(0, 200000), sources: extractSources(report), usage: it.usage || null, cost_usd: cost, error: null }); return;
      }
      if (it.status === 'failed' || it.status === 'cancelled') {
        const cost = costOfUsage(it.usage); await recordCost(db, job, it.usage, cost);
        const msg = String(it.error?.message || it.errors?.[0]?.message || '研究失敗').replace(/AIza[0-9A-Za-z_-]+/g, '***');
        await finish(db, job, { status: 'failed', error: `Gemini：${msg}`.slice(0, 500), usage: it.usage || null, cost_usd: cost }); return;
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
