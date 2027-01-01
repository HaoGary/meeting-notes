// 共用 Agent 執行層
// - 呼叫模型（預設 OpenAI Agents SDK；測試時注入假模型）
// - 預算：呼叫前以「預估輸入＋輸出上限」檢查，超過專案預算就不呼叫
// - 費用：依 API 回傳的實際用量（輸入／快取／輸出）計算並寫入 ca_agent_runs
// - 重試：429、5xx、逾時、連線中斷，最多 2 次（間隔 2 秒、6 秒）；結構化輸出解析失敗重試 1 次
// - 依據檢查：引用不存在的頁面或截圖的發現會被剔除並記錄
// - 資料不足：不呼叫模型，標記 skipped 並寫明原因
import { costOf, maxCostOf } from './pricing.js';
import { filterByEvidence } from './evidence.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';

// 跨網站 Agent 快取：送給 AI 的文字、指令、輸出格式、模型、後處理程式與 Agent 快取版本都相同時，沿用上一次的結果，不再呼叫 AI
// - 截圖不列入比對（與單站快取相同）
// - 不再用 Worker 版本（每次部署都讓所有快取失效）；後處理程式以原始碼列入比對，其他輔助程式有改動時調高該 Agent 的版本
export const PROJECT_CACHE_VERSION = { default: 1 };
export function projectFingerprint(spec) {
  const texts = (spec.input || []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((c) => c.type === 'input_text').map((c) => c.text);
  let schema = ''; try { schema = JSON.stringify(z.toJSONSchema(spec.schema)); } catch { schema = ''; }
  const name = spec.callName || spec.agent;
  const version = PROJECT_CACHE_VERSION[name] ?? PROJECT_CACHE_VERSION.default;
  const post = typeof spec.postProcess === 'function' ? spec.postProcess.toString() : '';
  return createHash('sha256').update(JSON.stringify([version, spec.agent, name, spec.model, spec.instructions, schema, texts, post])).digest('hex');
}

export class BudgetExceeded extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RETRY_DELAYS = [2000, 6000];

export function isTransient(e) {
  const status = e?.status ?? e?.response?.status ?? e?.error?.status;
  if ([408, 409, 429, 500, 502, 503, 504].includes(status)) return true;
  const name = e?.name || e?.constructor?.name || '';
  const msg = String(e?.message || '');
  return /ModelTimeoutError|AbortError|TimeoutError/.test(name) || /ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|fetch failed|timed out/i.test(msg);
}
// 輸出被截斷（超過輸出長度上限，JSON 沒有寫完）：重試時加大上限
export const isTruncated = (e) => /Unterminated|Unexpected end|end of JSON|in JSON at position|Expected .* after .* in JSON/i.test(String(e?.message || ''));
const isParseError = (e) => /ModelBehaviorError|ZodError|SyntaxError/.test(e?.name || e?.constructor?.name || '') || /parse|schema|invalid json/i.test(String(e?.message || ''));

// 給使用者看的錯誤訊息（不含 API Key 或原始請求）
export function errorMessage(e) {
  const status = e?.status ?? e?.response?.status;
  if (status === 401) return 'OpenAI API Key 無效或已撤銷';
  if (status === 403) return 'OpenAI 帳戶沒有使用此模型的權限';
  if (status === 404) return '找不到指定的模型，請確認模型名稱';
  if (status === 429 && /quota|billing|insufficient/i.test(String(e?.message))) return 'OpenAI 帳戶額度不足或已達用量上限';
  if (status === 429) return 'OpenAI 請求太頻繁，重試後仍失敗';
  if (status >= 500) return `OpenAI 服務暫時無法使用（${status}）`;
  if (/ModelRefusalError/.test(e?.name || '')) return '模型拒絕回答這個請求';
  if (isParseError(e) && isTruncated(e)) return '模型輸出超過長度上限，已加大上限重試仍失敗';
  if (isParseError(e)) return '模型輸出不符合格式，重試後仍失敗';
  if (isTransient(e)) return '呼叫 OpenAI 逾時或連線中斷';
  return String(e?.message || e).replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***').slice(0, 300);
}

// OpenAI Agents SDK 實作：單回合、無工具、結構化輸出
let clientReady = false;
export async function sdkCallModel({ name, model, instructions, input, schema, maxOutputTokens, reasoningEffort = 'low', timeoutMs = 180_000, modelImpl }) {
  const { Agent, run, setDefaultOpenAIClient, setTracingDisabled } = await import('@openai/agents');
  setTracingDisabled(true);
  if (!clientReady && !modelImpl) {
    // 重試由本模組控制（避免 SDK 與本模組重複重試）；不上傳 tracing
    const { default: OpenAI } = await import('openai');
    setDefaultOpenAIClient(new OpenAI({ apiKey: process.env.OPENAI_API_KEY, maxRetries: 0, timeout: timeoutMs }));
    clientReady = true;
  }
  const agent = new Agent({ name, model: modelImpl || model, instructions, outputType: schema, modelSettings: { maxTokens: maxOutputTokens, reasoning: { effort: reasoningEffort }, store: false } });
  const result = await run(agent, input, { maxTurns: 1, signal: AbortSignal.timeout(timeoutMs) });
  const u = result.state.usage;
  const sum = (arr, k) => (arr || []).reduce((n, d) => n + (Number(d?.[k]) || 0), 0);
  return {
    output: result.finalOutput,
    usage: { input: u.inputTokens || 0, cached: sum(u.inputTokensDetails, 'cached_tokens'), output: u.outputTokens || 0, reasoning: sum(u.outputTokensDetails, 'reasoning_tokens'), requests: u.requests || 1 },
  };
}

/**
 * 共用的模型呼叫重試規則（競品分析 runAgent 與市場情報共用同一套判斷）：
 * 暫時性錯誤（429、5xx、逾時、連線中斷）最多重試 2 次（間隔 2 秒、6 秒）；輸出格式錯誤重試 1 次，被截斷時加大輸出上限
 * API Key 無效、額度不足不重試；失敗時丟出的錯誤訊息經 errorMessage() 整理（不含金鑰）
 */
export async function callWithRetry(callModel, req, { sleepFn = sleep, log = () => {} } = {}) {
  let parseRetried = false; let maxOut = req.maxOutputTokens;
  for (let attempt = 0; ; attempt++) {
    try { return await callModel({ ...req, maxOutputTokens: maxOut }); } catch (e) {
      if (isParseError(e) && !parseRetried) { parseRetried = true; if (isTruncated(e) && maxOut) maxOut = Math.round(maxOut * 1.6); log(`[ai] ${req.name} 輸出格式錯誤，重試`); continue; }
      const status = e?.status ?? e?.response?.status;
      const fatal = status === 401 || status === 403 || (status === 429 && /quota|billing|insufficient/i.test(String(e?.message)));
      if (!fatal && isTransient(e) && attempt < RETRY_DELAYS.length) { log(`[ai] ${req.name} 暫時錯誤（${errorMessage(e)}），${RETRY_DELAYS[attempt] / 1000} 秒後重試`); await sleepFn(RETRY_DELAYS[attempt]); continue; }
      throw Object.assign(new Error(errorMessage(e)), { status });
    }
  }
}

/**
 * 建立一次分析（同一個 run_no）的執行環境
 * deps: { store, projectId, runNo, budgetUsd, pricing, callModel, log, isCancelled }
 */
export function createRuntime({ store, projectId, runNo, budgetUsd, pricing, callModel = sdkCallModel, log = () => {}, isCancelled = async () => false, sleepFn = sleep, initialSpent = 0 }) {
  let spent = initialSpent; // 同一次分析中斷後重跑：先計入已花費用
  let inflight = 0; // 同時執行中的 Agent 預留的最高費用（避免並行時超過預算）
  let stopped = null; // 預算不足或取消後，之後的 Agent 都不再呼叫

  const state = () => ({ spent, budgetUsd, remaining: Math.max(0, budgetUsd - spent), stopped });

  /**
   * 執行一個 Agent
   * spec: { agent, siteId, model, instructions, input, schema, maxOutputTokens, estInputTokens, reasoningEffort,
   *         insufficient: 字串（資料不足原因，有值就不呼叫）, evidenceFields, evidenceScope: { siteIds }, pagesById,
   *         postProcess(output) → output, gaps: [] 程式端發現的資料缺口 }
   * 回傳 { status, data?, costUsd, note? }
   */
  async function runAgent(spec) {
    const runId = await store.createAgentRun({ project_id: projectId, run_no: runNo, agent: spec.agent, site_id: spec.siteId || null, status: 'pending', model: spec.model });
    const finish = async (patch) => { await store.updateAgentRun(runId, { finished_at: new Date().toISOString(), ...patch }); };

    if (spec.insufficient) {
      await finish({ status: 'skipped', note: `資料不足：${spec.insufficient}` });
      await store.saveResult({ project_id: projectId, run_no: runNo, agent: spec.agent, site_id: spec.siteId || null, data: { insufficient: true, reason: spec.insufficient } });
      return { status: 'skipped', costUsd: 0, note: spec.insufficient };
    }
    if (stopped) { await finish({ status: 'skipped', note: stopped }); return { status: 'skipped', costUsd: 0, note: stopped }; }
    if (await isCancelled()) { stopped = '分析已取消'; await finish({ status: 'skipped', note: stopped }); return { status: 'skipped', costUsd: 0, note: stopped }; }

    // 跨網站 Agent 快取（spec.reuse）：輸入完全相同時沿用上一次的結果，記錄一筆費用 0 的執行紀錄
    if (spec.reuse && store.lastProjectResult) {
      spec._fp = projectFingerprint(spec);
      const prev = await store.lastProjectResult(projectId, spec.agent, runNo).catch(() => null);
      if (prev?.data?._fp === spec._fp) {
        const note = `沿用第 ${prev.run_no} 次分析的結果（輸入內容相同）`;
        const now = new Date().toISOString();
        const data = spec.refresh ? spec.refresh(prev.data, { cached: true }) : prev.data; // 例如定位：畫面的價格統計換成最新數字
        await store.saveResult({ project_id: projectId, run_no: runNo, agent: spec.agent, site_id: null, data });
        await finish({ status: 'done', started_at: now, cost_usd: 0, tokens_in: 0, tokens_out: 0, tokens_cached: 0, note, error: null });
        log(`[cache] ${spec.agent} ${note}`);
        return { status: 'done', data, costUsd: 0, note, cached: true };
      }
    }
    // 預算預檢（以輸出上限計），超過就停止整次分析的後續呼叫
    const worst = maxCostOf(pricing, spec.model, { input: spec.estInputTokens || 0, maxOutput: spec.maxOutputTokens });
    // 階段上限（例如單站分析要保留預算給比較與建議）：只跳過這一步，不停止後續
    if (spec.capUsd != null && spec.capUsd < budgetUsd && spent + inflight + worst > spec.capUsd) {
      const note = `預算保留給跨網站比較與建議：此階段上限 US$${spec.capUsd.toFixed(2)}，已使用 US$${spent.toFixed(3)}，這一步最多需要 US$${worst.toFixed(3)}，已略過`;
      await finish({ status: 'skipped', note });
      log(`[agent] ${spec.agent} ${note}`);
      return { status: 'skipped', costUsd: 0, note };
    }
    if (spent + inflight + worst > budgetUsd) {
      stopped = `預算不足：已使用 US$${spent.toFixed(3)}，這一步最多需要 US$${worst.toFixed(3)}，超過上限 US$${budgetUsd.toFixed(2)}，已停止`;
      await finish({ status: 'skipped', note: stopped });
      log(`[agent] ${spec.agent} ${stopped}`);
      return { status: 'skipped', costUsd: 0, note: stopped };
    }

    await store.updateAgentRun(runId, { status: 'running', started_at: new Date().toISOString() });
    inflight += worst;
    try { return await call(spec, runId, finish); } finally { inflight -= worst; }
  }

  async function call(spec, runId, finish) {
    let cost = 0; const tokens = { input: 0, cached: 0, output: 0 };
    let lastErr = null; let parseRetried = false; let maxOut = spec.maxOutputTokens;
    for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
      try {
        const res = await callModel({ name: spec.callName || spec.agent, model: spec.model, modelImpl: spec.modelImpl, instructions: spec.instructions, input: spec.input, schema: spec.schema, maxOutputTokens: maxOut, reasoningEffort: spec.reasoningEffort });
        const c = costOf(pricing, spec.model, res.usage);
        cost += c; spent += c;
        tokens.input += res.usage.input; tokens.cached += res.usage.cached; tokens.output += res.usage.output;
        let data = spec.postProcess ? spec.postProcess(res.output) : res.output;
        const notes = [];
        if (spec.evidenceFields?.length) {
          const f = filterByEvidence(data, spec.evidenceFields, spec.pagesById, spec.evidenceScope);
          data = f.data;
          if (f.dropped) notes.push(`剔除 ${f.dropped} 條沒有有效依據的發現`);
          if (f.droppedRefs - f.dropped > 0) notes.push(`移除 ${f.droppedRefs} 個無效的引用`);
        }
        if (data?._dropped) { notes.push(`剔除或降級 ${data._dropped} 條沒有有效依據的內容`); }
        if (data && '_dropped' in data) { const { _dropped, ...rest } = data; data = rest; }
        const gaps = [...(spec.gaps || []), ...(Array.isArray(data?.dataGaps) ? data.dataGaps : [])];
        data = { ...data, dataGaps: [...new Set(gaps)], model: spec.model, ...(spec._fp ? { _fp: spec._fp } : {}) };
        if (spec.refresh) data = spec.refresh(data, { cached: false });
        await store.saveResult({ project_id: projectId, run_no: runNo, agent: spec.agent, site_id: spec.siteId || null, data });
        await finish({ status: 'done', tokens_in: tokens.input, tokens_cached: tokens.cached, tokens_out: tokens.output, cost_usd: round(cost), note: notes.join('；') || null, error: null });
        log(`[agent] ${spec.agent}${spec.siteId ? ` ${spec.siteId}` : ''} 完成 US$${cost.toFixed(4)}（in ${tokens.input} / cached ${tokens.cached} / out ${tokens.output}）${notes.length ? `｜${notes.join('；')}` : ''}`);
        return { status: 'done', data, costUsd: cost, note: notes.join('；') || null };
      } catch (e) {
        lastErr = e;
        if (isParseError(e) && !parseRetried) {
          parseRetried = true;
          if (isTruncated(e) && maxOut) maxOut = Math.round(maxOut * 1.6);
          log(`[agent] ${spec.agent}${spec.siteId ? ` ${spec.siteId}` : ''} 輸出格式錯誤（${String(e?.message || e).slice(0, 160)}），重試${isTruncated(e) ? `，輸出上限加大為 ${maxOut}` : ''}`);
          continue;
        }
        if (isTransient(e) && attempt < RETRY_DELAYS.length) { log(`[agent] ${spec.agent} 暫時錯誤（${errorMessage(e)}），${RETRY_DELAYS[attempt] / 1000} 秒後重試`); await sleepFn(RETRY_DELAYS[attempt]); continue; }
        break;
      }
    }
    const msg = errorMessage(lastErr);
    await finish({ status: 'failed', tokens_in: tokens.input, tokens_cached: tokens.cached, tokens_out: tokens.output, cost_usd: round(cost), error: msg });
    log(`[agent] ${spec.agent} 失敗：${msg}`);
    // API Key 無效、額度不足：之後的 Agent 也不會成功，直接停止
    const status = lastErr?.status ?? lastErr?.response?.status;
    if (status === 401 || status === 403 || (status === 429 && /quota|billing|insufficient/i.test(String(lastErr?.message)))) stopped = msg;
    return { status: 'failed', costUsd: cost, error: msg };
  }

  return { runAgent, state };
}

const round = (n) => Math.round(n * 10000) / 10000;
