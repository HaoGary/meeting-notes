// AI 分析流程（Master 統籌）
// 1. 單站分析：research → function → rwd（UI/UX 分析已於 0.10.0 停用）（依專案「分析重點」），每個 Agent 對各網站並行（預設 3）
// 2. 跨網站比較 compare → 優化建議 optimize → 結論摘要 master
// 3. 寫入報告 ca_reports（正式分析）；測試模式（run_no = 0）不寫報告
// 預算：單站分析階段會保留跨網站分析所需的最高費用；所有呼叫前都以「預估輸入＋輸出上限」檢查
// 中斷重跑：同一次分析已完成的 Agent 直接沿用，不重複付費
import { marketClean } from './agents/common.js';
import { createRuntime } from './agents/runtime.js';
import { loadPricing, maxCostOf } from './agents/pricing.js';
import { buildUiuxSpec, normalizeUiux } from './agents/uiux.js';
import { buildResearchSpec } from './agents/research.js';
import { buildPositioningSpec } from './agents/positioning.js';
import { buildFunctionSpec, FUNCTION_METHOD } from './agents/function.js';
import { buildRwdSpec } from './agents/rwd.js';
import { buildFacts, usable } from './agents/facts.js';
import { buildCompareSpec } from './agents/compare.js';
import { buildOptimizeSpec } from './agents/optimize.js';
import { buildMasterSpec } from './agents/master.js';
import { recognizeRegistry, suggestIndustries } from './industry.js';
import { buildShotsSpec } from './agents/shots.js';
import { buildFlowplanSpec } from './agents/flowplan.js';
import { buildMarketSpec, buildMarketMetrics, buildPopulationMetrics } from './agents/market.js';
import { buildReportSpec } from './agents/report.js';
import { coverageLimits } from './agents/coverage.js';
import { brandAlias, collectVoc } from './voc.js';
import { collectPricing, pricingPages } from './price/collect.js';
import { serperSearch } from './price/serper.js';
import { createVerifier } from './price/verify.js';
import { runThreatAnalysis } from './threat/index.js';
import { CACHE_AGENTS, CACHE_DAYS, fingerprintOf, imageKeyOf, originKey, pagePathsOf, remapPages } from './cache.js';

export const SITE_AGENTS = {
  research: { build: buildResearchSpec, normalize: null, model: 'fast' },
  // UI/UX 分析已停用（後台不再顯示 UI/UX 頁面）：正式分析不執行；保留程式供測試與舊結果相容
  uiux: { build: buildUiuxSpec, normalize: normalizeUiux, model: 'fast', focus: 'uiux', retired: true },
  function: { build: buildFunctionSpec, model: 'fast', focus: 'function' },
  rwd: { build: buildRwdSpec, model: 'fast', focus: 'rwd' },
};
export const PROJECT_AGENTS = ['compare', 'optimize', 'master'];
const LABEL = { research: '網站架構', uiux: 'UI/UX', function: '功能', rwd: '響應式', compare: '競品比較', positioning: '品牌與產品定位', optimize: '優化建議', master: '結論摘要', flowplan: '流程規劃', market: '市場洞察', report: '綜合報告' };

// 跨網站分析的保守預估（輸入 tokens、輸出上限），用來保留預算
const PROJECT_EST = { compare: { input: 16000, maxOutput: 5000 }, positioning: { input: 9000, maxOutput: 4000 }, optimize: { input: 14000, maxOutput: 10000 }, master: { input: 4000, maxOutput: 3000 }, flowplan: { input: 40000, maxOutput: 16000 }, market: { input: 14000, maxOutput: 6000 }, report: { input: 14000, maxOutput: 7000 } };
// 流程規劃模型（Token 優化第 2 階段 #10）：實測低成本模型（terra）費用 −62%，但有截圖依據的流程步驟從 16／11 個降到 0／3 個、流程從 4／2 條剩 2 條
// （旅遊第 29 次、手搖飲第 33 次），品質明顯下降 → 維持高階模型；環境變數 CA_FLOWPLAN_MODEL=fast 可改用低成本模型，或指定模型名稱
export function flowplanModel(models, env = process.env) {
  const v = String(env.CA_FLOWPLAN_MODEL || '').trim();
  return v === 'fast' ? models.fast : v === 'strong' || !v ? models.strong : v;
}

export function projectReserve(pricing, models, agents = PROJECT_AGENTS) {
  return agents.reduce((n, a) => n + maxCostOf(pricing, models.strong, PROJECT_EST[a]), 0);
}

async function pool(items, size, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

/**
 * 執行一次分析
 * opts.agents：要執行的 Agent（預設依分析重點全部執行）；opts.reuse：沿用同 run_no 已有的結果（中斷重跑、測試模式）
 * opts.writeReport：是否寫入 ca_reports；opts.countPrevSpent：沿用結果時是否把之前的費用計入預算（測試模式不計）
 */
// 本月第一天（台灣時間）：Serper 每月搜尋上限的起算點
export const monthStart = (now = new Date()) => { const t = new Date(now.getTime() + 8 * 3600e3); return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1) - 8 * 3600e3).toISOString(); };

export async function runAnalysis({ store, project, runNo, budgetUsd, models, callModel, log = console.log, isCancelled, agents, reuse = true, writeReport = true, countPrevSpent = true, concurrency = 3, allowRetired = false, industryLines, useCache = false, vocKey = process.env.TAVILY_API_KEY, serperKey = process.env.SERPER_API_KEY, verifyPage = null, serperFetch }) {
  const pricing = loadPricing();
  const focus = project.settings?.focus || ['function', 'rwd']; // 舊專案設定中的 'design'、'uiux' 不再執行
  const devices = project.settings?.devices || ['desktop'];
  // allowRetired（只用於測試的 runSiteAgents）：不受停用與分析重點限制
  const enabled = Object.entries(SITE_AGENTS).filter(([, d]) => allowRetired || (!d.retired && (!d.focus || focus.includes(d.focus)))).map(([k]) => k);
  const want = new Set(agents || [...enabled, ...PROJECT_AGENTS]);
  // 綜合報告：完整分析的最後一步（截圖分析不執行）；也可單獨執行（ca_start_report → agents: ['report']）
  if (!agents && project.settings?.mode !== 'shots') want.add('report');
  if (agents?.includes('market') && project.settings?.mode !== 'shots') want.add('report'); // 市場洞察更新後，報告一併更新
  // 品牌與產品定位：完整分析時執行；市場洞察單獨更新時一併更新（口碑可能已更新）
  if ((!agents || agents.includes('market')) && project.settings?.mode !== 'shots') want.add('positioning');
  // 市場洞察：完整分析時，已確認產業才執行；也可單獨執行（ca_start_market_insight → agents: ['market']）
  const industryCodes = project.industries?.codes || [];
  if (!agents && industryCodes.length && store.marketMetrics && project.settings?.mode !== 'shots') want.add('market');
  const allSites = await store.sitesOf(project.id);
  const sites = allSites.filter((s) => s.pages_done > 0 || s.status !== 'pending');
  const pages = await store.pagesForAnalysis(project.id);
  const pagesById = new Map(pages.map((p) => [p.id, p]));

  // 沿用同一次分析已完成的結果；中斷時留下的執行中紀錄標為失敗
  const prevRuns = reuse ? await store.runsOf(project.id, runNo) : [];
  const prevResults = reuse ? await store.resultsOf(project.id, runNo) : [];
  for (const r of prevRuns.filter((x) => ['pending', 'running'].includes(x.status))) await store.updateAgentRun(r.id, { status: 'failed', error: 'Worker 中斷，已重新執行', finished_at: new Date().toISOString() });
  const initialSpent = !countPrevSpent ? 0 : prevRuns.reduce((n, r) => n + Number(r.cost_usd || 0), 0);
  const rt = createRuntime({ store, projectId: project.id, runNo, budgetUsd, pricing, callModel, log, isCancelled, initialSpent });

  const results = {}; // { agent: { siteId|'project': data } }
  const report = []; // 每個 Agent 的執行摘要
  for (const r of prevResults) (results[r.agent] ||= {})[r.site_id || 'project'] = r.data;
  if (project.settings?.mode === 'shots') return runShots({ store, project, runNo, models, rt, results, report, allSites, pages, reuse, writeReport, log });
  const has = (agent, siteId) => !!results[agent]?.[siteId || 'project'];
  const record = (agent, site, r, meta) => report.push({ agent, site: site?.name || null, status: r.status, costUsd: r.costUsd || 0, note: r.note || r.error || null, meta: meta || null });

  // 1. 單站分析（保留跨網站分析的預算）
  // 流程規劃（跨競品整合的建議流程）：分析重點含「功能流程」時執行；結果記在 function／project
  const planOn = enabled.includes('function') && (agents == null || want.has('flowplan')); // 測試模式可用 CA_TEST_AGENTS=flowplan 單獨執行
  const reserve = Math.min(projectReserve(pricing, models, [...PROJECT_AGENTS.filter((a) => want.has(a)), ...(planOn ? ['flowplan'] : []), ...(want.has('positioning') ? ['positioning'] : []), ...(want.has('market') ? ['market'] : []), ...(want.has('report') ? ['report'] : [])]), budgetUsd * 0.5);
  const capUsd = budgetUsd - reserve;
  for (const key of Object.keys(SITE_AGENTS).filter((k) => enabled.includes(k))) {
    const def = SITE_AGENTS[key];
    const todo = sites.filter((s) => want.has(key) ? !(reuse && agents == null && has(key, s.id)) : false);
    const done = await pool(todo, concurrency, async (site) => {
      const spec = await def.build({ site, pages, devices, store, model: models[def.model] });
      // 單站分析快取：內容未變就沿用（只用於正式分析）；手動截圖與已更換的截圖列入比對
      const cacheOn = useCache && store.siteCache && CACHE_AGENTS.includes(key) && !spec.insufficient;
      const origin = cacheOn ? originKey(site) : null;
      const fp = origin ? fingerprintOf(spec, pagesById, imageKeyOf(pages.filter((p) => p.site_id === site.id))) : null;
      if (fp) {
        const hit = await reuseCached({ store, project, runNo, key, site, spec, origin, fp, pages, pagesById, log }).catch((e) => { log(`[cache] 讀取失敗 ${site.name} ${key}：${e.message}`); return null; });
        if (hit) { (results[key] ||= {})[site.id] = hit.data; return { site, r: hit.r, meta: spec.meta }; }
      }
      const r = await rt.runAgent({ ...spec, postProcess: spec.postProcess || def.normalize, capUsd });
      if (fp && r.status === 'done' && r.data && !r.data.insufficient) {
        await store.siteCache.put({ origin, agent: key, model: spec.model, fingerprint: fp, data: r.data, page_paths: pagePathsOf(r.data, pagesById),
          source_project: project.id, source_run: runNo, cost_usd: Math.round((r.costUsd || 0) * 10000) / 10000, hits: 0, last_hit_at: null,
          created_at: new Date().toISOString(), expires_at: new Date(Date.now() + CACHE_DAYS * 864e5).toISOString() }).catch((e) => log(`[cache] 寫入失敗 ${site.name} ${key}：${e.message}`));
      }
      if (r.data) (results[key] ||= {})[site.id] = r.data;
      else if (r.status === 'skipped' && spec.insufficient) (results[key] ||= {})[site.id] = { insufficient: true, reason: spec.insufficient };
      return { site, r, meta: spec.meta };
    });
    for (const x of done) record(key, x.site, x.r, x.meta); // 依網站順序記錄
  }

  // 分析限制（程式整理，不經 AI）
  const limitations = [];
  for (const key of enabled) for (const s of sites) {
    const d = results[key]?.[s.id];
    if (!d) limitations.push(`${s.name} 的${LABEL[key]}分析未完成`);
    else if (d.insufficient) limitations.push(`${s.name} 的${LABEL[key]}分析資料不足（${d.reason}）`);
  }
  for (const s of allSites.filter((x) => !sites.includes(x))) limitations.push(`${s.name} 尚未擷取，未納入分析`);
  limitations.push(...coverageLimits({ sites, pages, tasks: project.settings?.tasks, keyword: String(project.settings?.testKeyword || '').trim() }));
  if (!enabled.includes('uiux')) limitations.push('未執行 UX 啟發式評估，缺點判斷以功能檢核與截圖為主'); // UI/UX Agent 已停用時 // 關鍵頁面類型缺少、只有手動截圖、重複頁面

  // 2. 跨網站分析
  const siteResults = Object.fromEntries(Object.keys(SITE_AGENTS).map((k) => [k, Object.fromEntries(Object.entries(results[k] || {}).filter(([, d]) => usable(d)))]));
  const facts = buildFacts({ sites, results: siteResults, pagesById });
  // 流程規劃（只依單站功能分析）：單站分析完成後就開始，與後續跨網站分析同時執行，節省約 1 分鐘；同一次分析已完成時沿用
  const planTask = planOn && !(reuse && agents == null && has('function')) ? (async () => {
    try {
      const fnResults = Object.fromEntries(Object.entries(results.function || {}).filter(([k, d]) => k !== 'project' && usable(d)));
      const spec = await buildFlowplanSpec({ project, sites, pages, fnResults, store, model: flowplanModel(models) });
      spec.reuse = runNo > 0;
      const market = !sites.some((x) => x.is_own);
      const r = await rt.runAgent(market ? { ...spec, postProcess: (o) => marketClean('flowplan', spec.postProcess(o)) } : spec);
      return { spec, r };
    } catch (e) { log('[flowplan] 失敗', e.message); return { error: String(e?.message || e).slice(0, 120) }; }
  })() : null;
  let rerun = false; // 前一步重新執行後，後面的跨網站 Agent 也要重跑（避免沿用舊的比較結果）
  const runProject = async (agent, spec) => {
    if (!want.has(agent) || (reuse && agents == null && has(agent) && !rerun)) return results[agent]?.project || null;
    rerun = true;
    spec.reuse = runNo > 0; // 輸入與上次相同時沿用（不再呼叫 AI）
    // 市場研究模式（沒有我方網站）：輸出中不可出現「我方」
    const market = !sites.some((x) => x.is_own);
    const r = await rt.runAgent(market && spec.postProcess !== undefined ? { ...spec, postProcess: (o) => marketClean(agent, spec.postProcess(o)) } : market ? { ...spec, postProcess: (o) => marketClean(agent, o) } : spec);
    record(agent, null, r, spec.meta);
    if (r.data) { results[agent] = { project: r.data }; return r.data; }
    limitations.push(`${LABEL[agent]}${spec.insufficient ? `資料不足（${spec.insufficient}）` : `未完成（${r.note || r.error || r.status}）`}`);
    return null;
  };
  const statuses = limitations.slice();
  // 產業（已確認時）：比較 Agent 依產業挑選 10 項重要功能
  let industry = null;
  if (project.industries?.codes?.length && store.industryCandidates) {
    try { const all = await store.industryCandidates(); industry = project.industries.codes.map((c) => all.find((x) => x.code === c)?.name || c).join('、'); } catch { industry = null; }
  }
  const compare = await runProject('compare', buildCompareSpec({ project, sites, facts, pagesById, model: models.strong, statuses, industry }));
  // 市場指標與市場口碑：在定位之前讀取／蒐集（定位與市場洞察共用，Tavily 次數不變）
  // 口碑只在原本會執行市場洞察（已確認產業且有市場指標）時蒐集；7 天內沿用上次的搜尋結果
  let industries = []; let metrics = []; let marketReadFailed = false; let voc = null;
  if (want.has('market')) {
    try { industries = industryCodes.length && store.marketMetrics ? await store.marketMetrics(industryCodes) : []; }
    catch (e) { log('[market] 市場指標讀取失敗', e.message); marketReadFailed = true; }
    if (!marketReadFailed && (industries.length || !industryCodes.length)) {
      const base = buildMarketMetrics(industries);
      // 人口（戶政司）：尚未同步或讀取失敗時略過，不影響市場洞察
      let pop = null;
      if (store.marketPopulation) { try { pop = await store.marketPopulation(); } catch (e) { log('[market] 人口資料讀取失敗', e.message); } }
      metrics = [...base, ...(base.length ? buildPopulationMetrics(pop, base.length) : [])];
      // 市場口碑（Tavily）：沒有設定 API Key 或失敗時略過，不影響市場洞察
      if (metrics.length) {
        try {
          const cache = store.lastVoc ? await store.lastVoc(project.id).catch(() => null) : null;
          voc = await collectVoc({ sites: sites.map((x) => ({ ...x, alias: brandAlias(x, pages) })), industries: industries.map((i) => ({ code: i.code, name: i.name })), apiKey: vocKey, rt, model: models.fast, log, cache });
          if (!voc.enabled) voc = null;
          else if (voc.error && !voc.themes.length) limitations.push(`市場口碑未完成（${voc.error}）`);
        } catch (e) { log('[voc] 失敗', e.message); voc = null; }
      }
    }
  }
  // 價格（程式＋Serper，不經 AI）：官網價格不足的品牌才搜尋，價格由來源頁驗證；結果提供給品牌定位、分析結果與威脅預警
  let priceData = null;
  if (want.has('positioning')) {
    try {
      const prevRow = store.lastProjectResult ? await store.lastProjectResult(project.id, 'pricing', runNo).catch(() => null) : null;
      const sameRun = prevRow?.run_no === runNo ? prevRow.data : null; // 同一次分析重跑：保留已用的搜尋次數（費用計算）
      const previous = sameRun ? (store.lastProjectResult ? (await store.lastProjectResult(project.id, 'pricing', runNo - 1).catch(() => null))?.data : null) : prevRow?.data || null;
      const key = verifyPage ? serperKey : ''; // 沒有瀏覽器可驗證來源頁時不搜尋
      const monthUsed = key && store.serperUsedSince ? await store.serperUsedSince(monthStart()).catch(() => 0) : 0;
      priceData = await collectPricing({ project, sites, pages, apiKey: key, search: (q) => serperSearch(q, { apiKey: key, ...(serperFetch ? { fetchImpl: serperFetch } : {}) }), verify: verifyPage, previous: previous || sameRun, monthUsed, log });
      priceData.serper.carried = (sameRun?.serper?.searches || 0) + (sameRun?.serper?.carried || 0);
      if (runNo > 0) await store.saveResult({ project_id: project.id, run_no: runNo, agent: 'pricing', site_id: null, data: priceData });
      (results.pricing ||= {}).project = priceData;
      limitations.push(...priceData.limitations);
      log(`[pricing] 搜尋 ${priceData.serper.searches} 次${priceData.serper.cached ? '（沿用快取）' : ''}｜已驗證 ${Object.values(priceData.sites).reduce((n, x) => n + x.items.length, 0)} 筆｜比較 ${priceData.groups.length} 組｜調價 ${priceData.changes.length} 筆`);
    } catch (e) { log('[pricing] 失敗', e.message); priceData = null; }
  }
  // 品牌與產品定位：網站架構分析＋市場口碑＋專案設定＋頁面價格與促銷（程式統計）；結果提供給改善建議與綜合報告
  const research = Object.fromEntries(Object.entries(results.research || {}).filter(([k, d]) => k !== 'project' && usable(d)));
  // 上次送給定位 Agent 的價格統計：本次價格只小幅變動時沿用，避免定位、改善建議、市場洞察與報告整串重跑
  let prevPrices = null;
  if (want.has('positioning') && runNo > 0 && store.lastProjectResult) {
    const prev = (await store.lastProjectResult(project.id, 'positioning', runNo).catch(() => null))?.data;
    if (prev && !prev.insufficient) prevPrices = prev.pricesInput || Object.fromEntries((prev.sites || []).filter((x) => x.prices).map((x) => [x.siteId, x.prices]));
  }
  const positioning = await runProject('positioning', buildPositioningSpec({ project, sites, research, voc, pages: [...pages, ...pricingPages(priceData)], pagesById, industryCodes, model: models.strong, prevPrices }));
  const optimize = await runProject('optimize', buildOptimizeSpec({ project, sites, facts, compare, pagesById, model: models.strong, positioning }));
  // 產業辨識（市場數據）：統一編號 → 稅籍登記行業；查不到時由 Master 從有消費資料的產業推薦。失敗不影響分析
  let registry = []; let candidates = [];
  if (want.has('master') && store.industryCandidates) {
    try {
      candidates = await store.industryCandidates();
      registry = await recognizeRegistry({ store, sites, pages: await store.htmlPagesOf(project.id), log, ...(industryLines ? { lines: industryLines } : {}) });
    } catch (e) { log('[industry] 產業辨識失敗', e.message); }
  }
  const needAi = candidates.length > 0 && !suggestIndustries({ sites, registry, candidates }).length;
  const masterSpec = buildMasterSpec({ project, sites, pages, compare, optimize, limitations: [...new Set(limitations)], pagesById, model: models.fast, // 結論摘要只整理比較與建議：用低成本模型
    industryCandidates: needAi ? candidates : [] });
  const master = await runProject('master', masterSpec);
  // Master 資料不足而略過時，仍保留稅籍登記的辨識結果（寫在 master 的「資料不足」結果中）
  const masterRow = master || (masterSpec.insufficient && want.has('master') ? { insufficient: true, reason: masterSpec.insufficient } : null);
  if (masterRow && candidates.length) {
    const { industryPicks, ...rest } = masterRow;
    const aiPicks = industryPicks || (masterRow.industries?.suggested || []).filter((x) => x.source === 'ai');
    const data = { ...rest, industries: { sites: registry, suggested: suggestIndustries({ sites, registry, candidates, aiPicks }) } };
    results.master = { project: data };
    await store.saveResult({ project_id: project.id, run_no: runNo, agent: 'master', site_id: null, data });
  }

  // 流程規劃：與比較、定位、改善建議同時執行（只依單站功能分析），在市場洞察與綜合報告之前收齊
  if (planTask) {
    const { spec, r, error } = await planTask;
    if (error) limitations.push(`${LABEL.flowplan}未完成（${error}）`);
    else {
      record('flowplan', null, r, spec.meta);
      if (r.data) (results.function ||= {}).project = r.data;
      else limitations.push(`${LABEL.flowplan}${spec.insufficient ? `資料不足（${spec.insufficient}）` : `未完成（${r.note || r.error || r.status}）`}`);
    }
  }

  // 市場洞察：市場指標由程式從資料庫計算（D 編號），競品觀察沿用事實清單；失敗不影響其他分析結果
  let marketDone = null;
  if (want.has('market')) {
    if (marketReadFailed) limitations.push(`${LABEL.market}未完成（市場數據讀取失敗）`);
    else if (industries.length || !industryCodes.length) {
      // 既有改善建議（optimize）：市場訊號先對應到既有項目，避免重複產生建議
      const spec = buildMarketSpec({ project, sites, facts, industries, metrics, pagesById, model: models.strong, actions: optimize?.items || [], voc });
      marketDone = await runProject('market', spec);
    }
  }

  // 綜合報告：整合比較、改善建議、市場洞察與威脅做二次分析；任何一步重新執行後都重新產生
  let reportDone = null;
  if (want.has('report')) {
    let threats = []; let events = [];
    try {
      if (store.threat?.activeThreats) {
        threats = await store.threat.activeThreats(project.id);
        events = await store.threat.eventsByIds(project.id, [...new Set(threats.flatMap((t) => t.eventIds || []))]);
      }
    } catch (e) { log('[report] 威脅讀取失敗', e.message); }
    const proj = Object.fromEntries(['compare', 'optimize', 'market', 'positioning'].map((k) => [k, results[k]?.project || null]));
    proj.function = results.function?.project?.kind === 'flowplan' ? results.function.project : null; // 功能流程（各分頁重點）
    const spec = buildReportSpec({ project, sites, results: proj, threats, events, gaps: facts.facts.filter((f) => f.kind === 'gap'), limitations: [...new Set(limitations)], pagesById, model: models.strong });
    reportDone = await runProject('report', spec);
  }

  // 3. 報告
  const st = rt.state();
  const anyDone = Object.entries(results).some(([k, m]) => k !== 'pricing' && Object.values(m).some(usable)); // 價格是程式統計，不算 AI 分析完成
  const cancelled = st.stopped === '分析已取消';
  const summary = master?.summary || compare?.summary || null;
  const reportRow = {
    project_id: project.id, run_no: runNo,
    summary: summary || `AI 結論摘要未完成：${[...new Set(limitations)].slice(0, 3).join('；') || st.stopped || '原因不明'}`,
    cost_usd: Math.round(st.spent * 10000) / 10000, site_count: sites.length,
    finding_count: facts.facts.filter((f) => f.kind === 'issue').length + (optimize?.items?.length || 0),
    pdf_path: null, // 重新產生報告時舊的 PDF 失效
  };
  if (writeReport && anyDone && !cancelled) await store.saveReport(reportRow);
  return { results: report, reportRow, anyDone, cancelled, limitations: [...new Set(limitations)], facts: facts.facts.length, market: marketDone, report: reportDone, ...st };
}

// 沿用單站分析快取：pageId 換成這個專案的頁面，記錄一筆費用 0 的執行紀錄
async function reuseCached({ store, project, runNo, key, site, spec, origin, fp, pages, pagesById, log }) {
  const row = await store.siteCache.get(origin, key, spec.model, fp);
  if (!row) return null;
  if (key === 'function' && row.data?.method !== FUNCTION_METHOD) return null; // 舊版快取沒有判定方式標記：重新分析並覆蓋（威脅預警需要）
  const { data, dropped } = remapPages(row.data, row.page_paths || {}, pages.filter((p) => p.site_id === site.id));
  const from = row.source_project === project.id ? '本專案' : (row.source_project && store.projectName ? await store.projectName(row.source_project).catch(() => null) : null) || '其他專案';
  const note = `沿用快取（來源：${from}${row.source_run ? `第 ${row.source_run} 次分析` : ''}）${dropped ? `；${dropped} 個引用的頁面這次未擷取，已移除` : ''}`;
  const now = new Date().toISOString();
  const runId = await store.createAgentRun({ project_id: project.id, run_no: runNo, agent: key, site_id: site.id, status: 'pending', model: spec.model });
  await store.saveResult({ project_id: project.id, run_no: runNo, agent: key, site_id: site.id, data });
  await store.updateAgentRun(runId, { status: 'done', started_at: now, finished_at: now, cost_usd: 0, tokens_in: 0, tokens_out: 0, note });
  await store.siteCache.hit(row.id, row.hits || 0).catch(() => {});
  log(`[cache] ${site.name} ${key} ${note}`);
  return { data, r: { status: 'done', costUsd: 0, note, data } };
}

// 只執行指定的單站 Agent（測試用；不沿用、不寫報告）
export async function runSiteAgents({ store, project, runNo, agents, budgetUsd, models, callModel, log = console.log, isCancelled }) {
  return runAnalysis({ store, project, runNo, budgetUsd, models, callModel, log, isCancelled, agents, reuse: false, writeReport: false, countPrevSpent: false, allowRetired: true });
}

// 截圖分析（settings.mode = 'shots'）：一次看全部截圖，結果寫成 compare／optimize／master（畫面與 PDF 共用）
async function runShots({ store, project, runNo, models, rt, results, report, allSites, pages, reuse, writeReport }) {
  const limitations = [];
  let data = reuse ? results.compare?.project : null;
  if (!data || data.insufficient) {
    const spec = await buildShotsSpec({ project, sites: allSites, pages, store, model: models.strong });
    const market = !allSites.some((s) => s.is_own);
    const r = await rt.runAgent(market ? { ...spec, postProcess: (o) => marketClean('compare', spec.postProcess(o)) } : spec);
    report.push({ agent: 'compare', site: null, status: r.status, costUsd: r.costUsd || 0, note: r.note || r.error || null, meta: spec.meta || null });
    if (spec.insufficient) await store.saveResult({ project_id: project.id, run_no: runNo, agent: 'compare', site_id: null, data: { insufficient: true, reason: spec.insufficient } });
    data = r.data || null;
    if (!data) limitations.push(`截圖分析${spec.insufficient ? `資料不足（${spec.insufficient}）` : `未完成（${r.note || r.error || r.status}）`}`);
  }
  if (data?.shots) {
    const market = !allSites.some((s) => s.is_own);
    const opt = market ? marketClean('optimize', data.shots.optimize) : data.shots.optimize;
    await store.saveResult({ project_id: project.id, run_no: runNo, agent: 'optimize', site_id: null, data: { ...opt, model: data.model } });
    await store.saveResult({ project_id: project.id, run_no: runNo, agent: 'master', site_id: null, data: { summary: data.summary, keyPoints: data.shots.keyPoints, limitations, model: data.model } });
  }
  const st = rt.state();
  const cancelled = st.stopped === '分析已取消';
  const anyDone = !!data?.shots;
  const reportRow = {
    project_id: project.id, run_no: runNo, summary: data?.summary || `截圖分析未完成：${limitations[0] || st.stopped || '原因不明'}`,
    cost_usd: Math.round(st.spent * 10000) / 10000, site_count: allSites.length, finding_count: data?.shots?.optimize?.items?.length || 0, pdf_path: null,
  };
  if (writeReport && anyDone && !cancelled) await store.saveReport(reportRow);
  return { results: report, reportRow, anyDone, cancelled, limitations, facts: 0, ...st };
}

// 正式分析任務（ca_jobs.kind = 'analyze'）
export async function processAnalyzeJob(job, { store, models, callModel, log = console.log, touchMs = 60_000, concurrency, threatOpts = {}, browser = null, guard = null }) {
  const verifyPage = browser && guard ? createVerifier({ browser, guard }) : null; // 價格來源頁驗證
  const project = await store.getProject(job.project_id);
  const runNo = job.run_no;
  const budgetUsd = Number(job.payload?.budgetUsd ?? project.settings?.budgetUsd) || 2;
  let cancelled = false;
  const touch = async () => { try { if (await store.touch(job.id)) cancelled = true; } catch { /* 下次再試 */ } };
  const timer = setInterval(touch, touchMs);
  try {
    log(`[analyze] 專案「${project.name}」第 ${runNo} 次分析｜預算 US$${budgetUsd}｜模型 ${JSON.stringify(models)}`);
    // payload.agents：只執行指定的 Agent（例如市場洞察），其他結果沿用同一次分析
    const agents = Array.isArray(job.payload?.agents) && job.payload.agents.length ? job.payload.agents : undefined;
    if (agents) log(`[analyze] 只執行：${agents.join(', ')}`);
    // 競品威脅分析：獨立流程（事件偵測 → Threat Agent → 程式評分），不重跑其他 Agent
    if (agents?.length === 1 && agents[0] === 'threat') {
      if (!store.threat) return { status: 'failed', error: '這個 Worker 版本不支援威脅分析' };
      const r = await runThreatAnalysis({ store, project, runNo, budgetUsd, models, callModel, log, ...threatOpts, isCancelled: async () => { await touch(); return cancelled; } });
      if (cancelled) return { status: 'cancelled' };
      if (r.status !== 'done') return { status: 'failed', error: r.error };
      // 這次分析已有綜合報告：用最新的威脅重新產生（失敗不影響威脅分析結果）
      if ((await store.resultsOf(project.id, runNo)).some((x) => x.agent === 'report' && !x.site_id)) {
        try {
          const rep = await runAnalysis({ store, project, runNo, budgetUsd, models, callModel, log, concurrency, agents: ['report'], isCancelled: async () => { await touch(); return cancelled; } });
          log(`[threat] 綜合報告已依最新威脅更新${rep.report ? '' : '（未產生）'}`);
        } catch (e) { log('[threat] 綜合報告更新失敗', e.message); }
      }
      return { status: 'done' };
    }
    // payload.noCache：「不使用快取，全部重新分析」
    const useCache = !job.payload?.noCache;
    if (!useCache) log('[analyze] 不使用快取');
    const out = await runAnalysis({ store, project, runNo, budgetUsd, models, callModel, log, concurrency, agents, useCache, verifyPage, isCancelled: async () => { await touch(); return cancelled; } });
    log(`[analyze] 完成：US$${out.spent.toFixed(4)}｜${out.results.length} 個 Agent 執行｜限制 ${out.limitations.length} 項`);
    if (out.cancelled || cancelled) return { status: 'cancelled' };
    if (agents?.length === 1 && agents[0] === 'report' && !out.report) return { status: 'failed', error: out.results.find((r) => r.agent === 'report')?.note || out.stopped || '綜合報告沒有產生結果' };
    if (agents?.includes('market') && !out.market) return { status: 'failed', error: out.results.find((r) => r.agent === 'market')?.note || out.stopped || '市場洞察沒有產生結果' };
    if (!out.anyDone) return { status: 'failed', error: out.stopped || out.results.find((r) => r.status === 'failed')?.note || '所有 Agent 都沒有產生結果' };
    return { status: 'done' };
  } finally { clearInterval(timer); }
}

// 測試模式：結果寫在 run_no = 0（後台不顯示），不寫報告
// agents 可指定單站或跨網站 Agent；未指定的單站結果沿用 run 0 既有資料；'all' = 全部重跑
export async function runTestMode({ store, projectId, agents, budgetUsd, models, callModel, log = console.log }) {
  const project = await store.getProject(projectId);
  const full = agents.includes('all');
  log(`[test] 專案「${project.name}」 Agent：${agents.join(', ')}｜預算 US$${budgetUsd}｜模型 ${JSON.stringify(models)}`);
  const out = await runAnalysis({ store, project, runNo: 0, budgetUsd, models, callModel, log, agents: full ? undefined : agents, reuse: !full, writeReport: false, countPrevSpent: false });
  log(`[test] 完成：本次使用 US$${out.results.reduce((n, r) => n + r.costUsd, 0).toFixed(4)}（run 0 累計 US$${out.spent.toFixed(4)}）｜事實 ${out.facts} 條`);
  for (const r of out.results) log(`[test] ${r.agent}｜${r.site || '全部網站'}｜${r.status}｜US$${(r.costUsd || 0).toFixed(4)}${r.note ? `｜${r.note}` : ''}${r.meta?.pages?.length ? `｜${r.meta.pages.length} 頁、${r.meta.tiles} 張截圖` : ''}`);
  if (out.limitations.length) log(`[test] 分析限制：${out.limitations.join('；')}`);
  log(`[test] 報告（測試模式不寫入）：${JSON.stringify(out.reportRow)}`);
  return out;
}
