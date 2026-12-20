// 競品威脅分析流程（ca_jobs.kind = 'analyze'、payload.agents = ['threat']）
// 1. 偵測事件（程式）：歷次功能檢核比對、市場數據 → ti_events（以 fingerprint 去重；回退的功能事件移除）
// 2. Threat Agent 歸納威脅、撰寫說明（必須引用事件）
// 3. 評分（程式）→ ti_threats（跨期同一個 key）＋ ti_threat_versions（本期評估、與上一期比較）
// 4. 本期沒有出現的威脅標示為已解除
import { createRuntime } from '../agents/runtime.js';
import { loadPricing } from '../agents/pricing.js';
import { buildThreatSpec } from '../agents/threat.js';
import { DECLINE, ENTRANTS, detectEntrantEvents, detectFeatureEvents, detectMarketEvents } from './detect.js';
import { FUNCTION_METHOD } from '../agents/function.js';
import { EVENT_NOISE, NEWS, collectNews } from './news.js';
import { scoreThreat, changeOf } from './score.js';

export const MAX_EVENTS = 60; // 交給 AI 的事件上限（最新的優先）
export const EVENT_DAYS = 365; // 只用一年內的事件

// 威脅識別碼：引用事件的主體（同一功能、同一產業 → 同一個威脅）
export function threatKey(events) {
  const subjects = [...new Set(events.map((e) => e.subject || e.kind))].sort();
  return subjects.join('|').slice(0, 200);
}

export async function runThreatAnalysis({ store, project, runNo, budgetUsd, models, callModel, log = console.log, isCancelled, now = new Date(), newsApiKey = process.env.TAVILY_API_KEY, newsSearch }) {
  const T = store.threat;
  const tiRunNo = (await T.lastRunNo(project.id)) + 1;
  const runId = await T.createRun({ project_id: project.id, run_no: tiRunNo, analysis_run_no: runNo, trigger: 'manual', status: 'running' });
  const fail = async (error, cost = 0) => { await T.finishRun(runId, { status: 'failed', error: String(error).slice(0, 300), cost_usd: cost, finished_at: new Date().toISOString() }); return { status: 'failed', error }; };
  try {
    const sites = await store.sitesOf(project.id);
    const pages = await store.pagesForAnalysis(project.id);
    const pagesById = new Map(pages.map((p) => [p.id, p]));
    const history = await store.functionHistory(project.id);
    const pageTimes = store.pageTimes ? await store.pageTimes(project.id) : null;
    const featureEvents = detectFeatureEvents({ history, sites, pagesById, pageTimes });
    let marketEvents = [];
    const codes = project.industries?.codes || [];
    let industryNames = {};
    // 已檢查項目：每個事件來源檢查了什麼、實際數字與門檻（畫面在沒有事件時說明原因；不含 AI 費用）
    const competitorIds = new Set(sites.filter((x) => !x.is_own).map((x) => x.id));
    const comparable = Math.max(0, ...[...competitorIds].map((id) => new Set(history.filter((r) => r.site_id === id && r.data?.method === FUNCTION_METHOD && Array.isArray(r.data?.features)).map((r) => r.run_no)).size));
    const checks = { tiRunNo, checkedAt: now.toISOString(), industriesConfirmed: codes.length > 0,
      feature: { comparableRuns: comparable, required: 2, events: featureEvents.length, competitors: competitorIds.size },
      market: [], entrants: [], errors: [] };
    if (codes.length && store.marketMetrics) {
      try {
        const inds = await store.marketMetrics(codes); industryNames = Object.fromEntries(inds.map((i) => [i.code, i.name])); marketEvents = detectMarketEvents({ industries: inds, now });
        checks.market = inds.map((i) => ({ code: i.code, name: i.name, hasData: !!i.overview?.hasData, yoyPeriod: i.overview?.yoyPeriod ?? null, yoyMonth: i.overview?.yoyMonth ?? null, latestMonth: i.overview?.latestMonth || null,
          threshold: DECLINE, triggered: marketEvents.some((e) => e.detail?.industry === i.code) }));
      } catch (e) { log('[threat] 市場數據讀取失敗', e.message); checks.errors.push('market'); }
    }
    // 新進入者（稅籍設立日期）：資料庫尚未建立或沒有資料時略過，不影響其他事件
    if (codes.length && store.marketNewEntrants) {
      try {
        const ents = await store.marketNewEntrants(codes);
        const evs = detectEntrantEvents({ entrants: ents, names: industryNames, now });
        marketEvents = [...marketEvents, ...evs];
        checks.entrants = ents.map((x) => ({ code: x.code, name: industryNames[x.code] || x.code, hasData: !!x.hasData, recent: x.recent ?? null, previous: x.previous ?? null, index: x.index ?? null, period: x.period || null,
          threshold: ENTRANTS.index, minRecent: ENTRANTS.minRecent, triggered: evs.some((e) => e.detail?.industry === x.code) }));
      } catch (e) { log('[threat] 新進入者資料讀取失敗', e.message); checks.errors.push('entrants'); }
    }
    // 新聞（Tavily）：沒有設定 API Key 時不搜尋；搜尋或篩選失敗只記錄，不影響其他事件
    const rt = createRuntime({ store, projectId: project.id, runNo, budgetUsd, pricing: loadPricing(), callModel, log, isCancelled });
    let newsEvents = [];
    {
      const inds = codes.map((code) => ({ code, name: industryNames[code] || null })).filter((i) => i.name);
      try {
        const n = await collectNews({ sites, industries: inds, apiKey: newsApiKey, rt, model: models.fast, log, now, ...(newsSearch ? { search: newsSearch } : {}) });
        newsEvents = n.events;
        checks.news = { enabled: n.enabled, queries: n.queries, found: n.found, used: n.used, error: n.error };
      } catch (e) { log('[news] 失敗', e.message); checks.news = { enabled: !!newsApiKey, queries: 0, found: 0, used: 0, error: String(e.message || e).slice(0, 200) }; }
    }
    const saved = await T.upsertEvents(project.id, [...featureEvents, ...marketEvents, ...newsEvents]);
    await T.deleteStaleEvents(project.id, 'run_diff', featureEvents.map((e) => e.fingerprint)); // 回退的功能變化不再列為事件
    const since = new Date(now.getTime() - EVENT_DAYS * 864e5).toISOString().slice(0, 10);
    const marketFps = new Set(marketEvents.map((e) => e.fingerprint)); // 市場事件只用最新一期資料（下一期不再下滑時威脅解除；歷史事件保留於時間軸）
    const newsSince = new Date(now.getTime() - NEWS.days * 864e5).toISOString().slice(0, 10); // 新聞事件：近 90 天（本次與先前搜尋到的）
    // 先前存下的產業新聞也套用目前的篩選規則（展覽、獎項類不列為競爭事件；仍保留在事件時間軸）
    const noise = (e) => e.source_key === 'tavily_news' && !e.site_id && EVENT_NOISE.test(`${e.title || ''}${e.detail?.sourceTitle || ''}`);
    // 功能事件只用本次仍成立的（已移除的事件不可再交給 AI；saved 是刪除前讀出的清單）
    const liveFeature = new Set(featureEvents.map((e) => e.fingerprint));
    const events = saved.filter((e) => !noise(e) && (e.source_key !== 'run_diff' || liveFeature.has(e.fingerprint))).filter((e) => (e.source_key === 'run_diff' ? !e.occurred_at || e.occurred_at >= since
      : e.source_key === 'tavily_news' ? (e.occurred_at || String(e.detected_at || '').slice(0, 10) || newsSince) >= newsSince
        : marketFps.has(e.fingerprint))).sort((a, b) => String(b.occurred_at || '').localeCompare(String(a.occurred_at || ''))).slice(0, MAX_EVENTS);
    log(`[threat] 事件：功能 ${featureEvents.length}、市場（消費下滑、新進入者） ${marketEvents.length}，交給 AI ${events.length} 個`);

    // 我方現況與產業重要功能（最新一次分析）
    const own = sites.find((s) => s.is_own) || null;
    const latestOwn = own ? history.filter((r) => r.site_id === own.id && Array.isArray(r.data?.features)).sort((a, b) => b.run_no - a.run_no)[0] : null;
    const ownFeatures = new Map((latestOwn?.data.features || []).map((f) => [f.name, f.value]));
    const runResults = await store.resultsOf(project.id, runNo);
    const compare = runResults.find((r) => r.agent === 'compare' && !r.site_id)?.data;
    const optimize = runResults.find((r) => r.agent === 'optimize' && !r.site_id)?.data;
    const actions = optimize && !optimize.insufficient ? optimize.items || [] : []; // 既有改善建議：威脅先對應到既有項目
    const keyFeatures = new Set((compare?.keyFeatures?.items || []).map((k) => k.feature));

    const previous = await T.threatsOf(project.id); // [{ id, key, resolved_at, latest: { score, level } }]
    const prevByKey = new Map(previous.map((t) => [t.key, t]));
    let threats = []; let cost = 0; let aiData = null;
    if (events.length) {
      const spec = buildThreatSpec({ project, sites, events, ownFeatures, keyFeatures, actions, model: models.strong });
      const r = await rt.runAgent(spec);
      if (r.status !== 'done' || !r.data) return fail(r.note || r.error || '威脅分析沒有產生結果', Math.round(rt.state().spent * 10000) / 10000);
      threats = r.data.threats; aiData = r.data;
    }

    const tiers = Object.fromEntries((await T.sources()).map((s) => [s.key, s.tier]));
    const eventById = new Map(events.map((e) => [e.id, e]));
    const merged = new Map();
    for (const t of threats) {
      const evs = t.eventIds.map((id) => eventById.get(id)).filter(Boolean);
      const key = threatKey(evs);
      if (merged.has(key)) continue; // AI 把同一主體拆成兩個威脅：保留第一個
      merged.set(key, { ...t, evs, key });
    }
    let newCount = 0; let upgraded = 0;
    for (const t of merged.values()) {
      const feature = t.evs.map((e) => e.detail?.feature).find(Boolean);
      const s = scoreThreat(t.evs, {
        tiers, feature: feature || null, keyFeature: !!feature && keyFeatures.has(feature), hasOwn: !!own,
        ownLacks: !!own && !!feature && ownFeatures.get(feature) !== 'yes', marketLevel: t.evs.some((e) => ['market_decline', 'new_registrations'].includes(e.kind)),
      });
      const prev = prevByKey.get(t.key);
      const change = changeOf(s, prev?.resolved_at ? null : prev?.latest);
      if (change === 'new') newCount++; if (change === 'upgraded') upgraded++;
      const status = t.evs.some((e) => e.status === 'confirmed') ? 'confirmed' : 'potential';
      const threatId = await T.upsertThreat({
        project_id: project.id, key: t.key, name: t.name, category: t.category, force: t.force, status,
        site_ids: [...new Set(t.evs.map((e) => e.site_id).filter(Boolean))],
        markets: [...new Map(t.evs.filter((e) => e.detail?.industry).map((e) => [e.detail.industry, { country: 'TW', industry: e.detail.industry, name: e.detail.industryName }])).values()],
        latest_event_at: t.evs.map((e) => e.occurred_at).filter(Boolean).sort().pop() || null, resolved_at: null, updated_at: new Date().toISOString(),
      });
      await T.insertVersion({ threat_id: threatId, run_id: runId, likelihood: s.likelihood, impact: s.impact, credibility: s.credibility, score: s.score, level: s.level,
        needs_verification: s.needsVerification, change, impact_text: t.impact, strategy: t.strategy, features: t.features, validation: t.validation,
        // basis：規則（舊格式的字串清單）＋各維度說明＋ AI 的結構化內容（新欄位不需調整資料表）
        basis: { rules: s.basis, explain: s.explain, detail: { change: t.change || '', why: t.why || '', purpose: t.purpose || '', owner: t.owner || '', gap: t.gap || '' } }, event_ids: t.evs.map((e) => e.id) });
    }
    const resolved = previous.filter((t) => !t.resolved_at && !merged.has(t.key)).map((t) => t.id);
    if (resolved.length) await T.resolveThreats(resolved);
    cost = rt.state().spent; // 含新聞篩選與 Threat Agent
    // 已檢查項目存在同一次分析的 threat 結果中（沒有事件、未呼叫 AI 時也寫入）
    await store.saveResult({ project_id: project.id, run_no: runNo, agent: 'threat', site_id: null, data: { ...(aiData || { threats: [], generatedAt: now.toISOString() }), checks } });
    const done = { status: 'done', event_count: events.length, threat_count: merged.size, new_count: newCount, upgraded_count: upgraded, cost_usd: Math.round(cost * 10000) / 10000, finished_at: new Date().toISOString() };
    // news_queries（SQL 20261222）：資料庫尚未更新時改用不含此欄位的寫法
    if (checks.news?.queries) { try { await T.finishRun(runId, { ...done, news_queries: checks.news.queries }); } catch { await T.finishRun(runId, done); } }
    else await T.finishRun(runId, done);
    log(`[threat] 完成：威脅 ${merged.size}（新增 ${newCount}、升級 ${upgraded}、解除 ${resolved.length}）｜US$${cost.toFixed(4)}`);
    return { status: 'done', threats: merged.size, events: events.length, newCount, upgraded, resolved: resolved.length };
  } catch (e) {
    log('[threat] 失敗', e.message);
    return fail(e.message || e);
  }
}
