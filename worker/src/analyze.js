// AI 分析入口
// - runSiteAgents：對專案中每個網站執行指定的單站 Agent（目前：uiux）
// - runTestMode：測試模式（環境變數 CA_TEST_PROJECT），結果寫在 run_no = 0，後台畫面不顯示，不影響正式資料
import { createRuntime } from './agents/runtime.js';
import { loadPricing } from './agents/pricing.js';
import { buildUiuxSpec, normalizeUiux } from './agents/uiux.js';
import { buildResearchSpec } from './agents/research.js';
import { buildFunctionSpec } from './agents/function.js';
import { buildDesignSpec } from './agents/design.js';
import { buildRwdSpec } from './agents/rwd.js';

// 已完成實作的單站 Agent（之後的階段逐一加入）
export const SITE_AGENTS = {
  research: { build: buildResearchSpec, model: 'fast' },
  uiux: { build: buildUiuxSpec, normalize: normalizeUiux, model: 'fast' },
  function: { build: buildFunctionSpec, model: 'fast' },
  design: { build: buildDesignSpec, model: 'fast' },
  rwd: { build: buildRwdSpec, model: 'fast' },
};

export async function runSiteAgents({ store, project, runNo, agents, budgetUsd, models, callModel, log = console.log, isCancelled }) {
  const pricing = loadPricing();
  const rt = createRuntime({ store, projectId: project.id, runNo, budgetUsd, pricing, callModel, log, isCancelled });
  const sites = (await store.sitesOf(project.id)).filter((s) => s.pages_done > 0 || s.status !== 'pending');
  const pages = await store.pagesForAnalysis(project.id);
  const devices = project.settings?.devices || ['desktop'];
  const results = [];
  for (const key of agents) {
    const def = SITE_AGENTS[key];
    if (!def) throw new Error(`Agent「${key}」尚未實作`);
    for (const site of sites) {
      const spec = await def.build({ site, pages, devices, store, model: models[def.model] });
      const r = await rt.runAgent({ ...spec, postProcess: spec.postProcess || def.normalize });
      results.push({ agent: key, site: site.name, status: r.status, costUsd: r.costUsd, note: r.note || r.error || null, meta: spec.meta || null });
    }
  }
  return { results, ...rt.state() };
}

export async function runTestMode({ store, projectId, agents, budgetUsd, models, callModel, log = console.log }) {
  const project = await store.getProject(projectId);
  log(`[test] 專案「${project.name}」 Agent：${agents.join(', ')}｜預算 US$${budgetUsd}｜模型 ${JSON.stringify(models)}`);
  const out = await runSiteAgents({ store, project, runNo: 0, agents, budgetUsd, models, callModel, log });
  log(`[test] 完成：已使用 US$${out.spent.toFixed(4)}`);
  for (const r of out.results) log(`[test] ${r.agent}｜${r.site}｜${r.status}｜US$${(r.costUsd || 0).toFixed(4)}${r.note ? `｜${r.note}` : ''}${r.meta ? `｜${r.meta.pages.length} 頁、${r.meta.tiles} 張截圖` : ''}`);
  return out;
}
