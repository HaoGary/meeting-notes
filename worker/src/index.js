// 競品分析 Worker（Cloud Run Job）
// 啟動 → 回報狀態 → 清理檔案 → 反覆領取任務直到佇列清空或達到執行時間上限 → 結束
// 環境變數：
//   SUPABASE_URL、SUPABASE_SECRET_KEY（必填，service role，只放在 Worker）
//   OPENAI_API_KEY（選填；AI 分析在 Phase 5 啟用）
//   CONCURRENCY（同時處理的網站數，預設 2）、MAX_RUNTIME_MIN（預設 50）
//   MK_SYNC（市場數據同步，預設開啟；設 0 關閉）
//   FINMIND_ENABLED（設 1 才同步 FinMind 匯率、原油、黃金；免費方案不含商用授權，預設暫停）
//   MI_RESEARCH（AI 深度研究，預設開啟；設 0 關閉；需要 GEMINI_API_KEY）
//   MI_COLLECT（市場情報新聞收集，預設開啟；設 0 關閉；需要 TAVILY_API_KEY 或 SERPER_API_KEY，分析需要 OPENAI_API_KEY）
import os from 'node:os';
import { chromium } from 'playwright';
import { createSupabaseStore } from './store.js';
import { createNetGuard } from './netguard.js';
import { crawlSite } from './crawl.js';
import { runCleanup } from './cleanup.js';
import { processAnalyzeJob, runTestMode } from './analyze.js';
import { runMarketSync } from './market.js';
import { runMarketIntel } from './intel/news.js';
import { loadPricing } from './agents/pricing.js';
import { sdkCallModel } from './agents/runtime.js';
import { syncTavilyQuota } from './quota.js';
import { runMarketResearch } from './research.js';

export const VERSION = '0.61.0';
process.env.CA_WORKER_VERSION = VERSION; // 跨網站 Agent 快取：版本不同就重新分析
const AGENTS_READY = true; // Phase 5.4 測試通過（2026-12-02）：有 OPENAI_API_KEY 就回報 AI 可用

const env = process.env;
const log = (...a) => console.log(new Date().toISOString(), ...a);

export async function processJob(job, deps) {
  if (job.kind === 'crawl') return crawlSite(job, deps);
  if (job.kind === 'analyze') {
    if (!AGENTS_READY || !deps.models) return { status: 'failed', error: 'AI 分析尚未啟用（Worker 版本尚未開放 Agent）' };
    if (!process.env.OPENAI_API_KEY) return { status: 'failed', error: 'Worker 沒有設定 OPENAI_API_KEY' };
    return processAnalyzeJob(job, { ...deps, concurrency: Number(process.env.ANALYZE_CONCURRENCY) || 3 });
  }
  // 報告 PDF 匯出已停用（不保留）：舊的 report_pdf 任務直接結束並說明
  if (job.kind === 'report_pdf') return { status: 'failed', error: 'PDF 匯出已停用，請改用報告頁的「匯出到 Notion」或瀏覽器列印' };
  return { status: 'failed', error: `未知的任務類型：${job.kind}` };
}

export async function runWorker({ store, browser, guard, models, concurrency = 2, deadline, workerId, log: logger = log }) {
  let handled = 0;
  const lane = async (n) => {
    while (Date.now() < deadline) {
      const job = await store.claim(`${workerId}#${n}`);
      if (!job) return;
      logger(`[job] ${job.kind} ${job.id} 開始（第 ${job.attempts} 次）`);
      let r;
      try { r = await processJob(job, { store, browser, guard, models, log: logger }); } catch (e) { r = { status: 'failed', error: String(e?.message || e).slice(0, 500) }; logger(`[job] 錯誤`, e); }
      await store.finish(job.id, r.status === 'cancelled' ? 'cancelled' : r.status, r.error || null);
      // 擷取中途發生錯誤而中止：網站狀態不顯示「完成」（資料庫依已擷取頁數判斷，已有頁面時會算成完成）
      if (job.kind === 'crawl' && job.site_id && r.status === 'failed') {
        const site = await store.getSite(job.site_id).catch(() => null);
        if (site && site.status !== 'failed') await store.updateSite(job.site_id, { status: 'partial', error: `擷取中途中止：${String(r.error || '').slice(0, 300)}` }).catch((e) => logger('[job] 更新網站狀態失敗', e.message));
      }
      logger(`[job] ${job.kind} ${job.id} ${r.status}${r.error ? `：${r.error}` : ''}`);
      handled++;
    }
  };
  await Promise.all(Array.from({ length: concurrency }, (_, i) => lane(i + 1)));
  return handled;
}

async function main() {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) { console.error('缺少 SUPABASE_URL 或 SUPABASE_SECRET_KEY'); process.exit(1); }
  const store = createSupabaseStore({ url: env.SUPABASE_URL, key: env.SUPABASE_SECRET_KEY });
  const workerId = env.WORKER_ID || `${env.CLOUD_RUN_EXECUTION || os.hostname()}`;
  const info = { version: VERSION, hasOpenAI: AGENTS_READY && !!env.OPENAI_API_KEY, models: { fast: env.OPENAI_MODEL_FAST || 'gpt-6.1-terra', strong: env.OPENAI_MODEL_STRONG || 'gpt-5.5' } };
  await store.heartbeat(info);

  // 測試模式：只對指定專案執行指定 Agent，結果寫在 run_no = 0（後台不顯示），不處理任務佇列
  if (env.CA_TEST_PROJECT) {
    if (!env.OPENAI_API_KEY) { console.error('測試模式需要 OPENAI_API_KEY'); process.exit(1); }
    const agents = String(env.CA_TEST_AGENTS || 'uiux').split(',').map((x) => x.trim()).filter(Boolean);
    const out = await runTestMode({ store, projectId: env.CA_TEST_PROJECT, agents, budgetUsd: Number(env.CA_TEST_BUDGET) || 0.2, models: info.models });
    console.log(JSON.stringify({ test: true, spent: out.spent, results: out.results }));
    return;
  }
  const beat = setInterval(() => store.heartbeat(info).catch(() => {}), 60_000);
  try { await runCleanup({ store, log }); } catch (e) { log('[cleanup] 失敗', e.message); }
  const browser = await chromium.launch({ args: ['--disable-dev-shm-usage', '--no-sandbox'] });
  try {
    const deadline = Date.now() + (Number(env.MAX_RUNTIME_MIN) || 50) * 60_000;
    // 市場數據同步與競品任務並行（同步只用網路與資料庫，不用瀏覽器）；同步失敗不影響競品任務
    const [n, m, k, r] = await Promise.all([
      runWorker({ store, browser, guard: createNetGuard(), models: info.models, concurrency: Number(env.CONCURRENCY) || 2, deadline, workerId }),
      env.MK_SYNC === '0' ? 0 : runMarketSync({ db: store.market, deadline, workerId, log }).catch((e) => { log('[market] 錯誤', e.message); return 0; }),
      env.MI_COLLECT === '0' ? 0 : runMarketIntel({ db: store.intel, deadline, workerId, log, model: info.models.fast, pricing: loadPricing(), callModel: sdkCallModel,
        keys: { tavily: env.TAVILY_API_KEY || '', serper: env.SERPER_API_KEY || '', openai: env.OPENAI_API_KEY || '' } }).catch((e) => { log('[intel] 錯誤', e.message); return 0; }),
      // AI 深度研究（Gemini Deep Research；背景執行、輪詢，未完成時交給下一次 Worker）
      env.MI_RESEARCH === '0' ? 0 : runMarketResearch({ db: store.research, apiKey: env.GEMINI_API_KEY || '', deadline, workerId, log }).catch((e) => { log('[research] 錯誤', e.message); return 0; }),
    ]);
    // 平台費用：Tavily 官方額度（每小時最多一次；失敗不影響其他工作）
    await syncTavilyQuota({ db: store.costs, apiKey: env.TAVILY_API_KEY || '', log });
    log(`[worker] 完成 ${n} 個任務、${m} 個市場資料同步、${k} 個市場情報收集、${r} 個深度研究，結束`);
  } finally {
    clearInterval(beat);
    await browser.close().catch(() => {});
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
