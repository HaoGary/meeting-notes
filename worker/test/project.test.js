// Phase 5.4：跨網站 Agent（compare / optimize / master）與完整分析流程（假模型，不呼叫 OpenAI）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import sharp from 'sharp';
import { memoryStore } from './fixtures.js';
import { buildFacts, resolveFacts, stripFactIds } from '../src/agents/facts.js';
import { buildCompareSpec, compareSchema } from '../src/agents/compare.js';
import { buildOptimizeSpec, OptimizeSchema } from '../src/agents/optimize.js';
import { MasterSchema } from '../src/agents/master.js';
import { runAnalysis, processAnalyzeJob, runTestMode, projectReserve } from '../src/analyze.js';
import { loadPricing } from '../src/agents/pricing.js';

const page = (id, site, extra = {}) => ({ id, site_id: site, url: `https://${site}.example/${id}`, path: `/${id}`, title: `${id} 頁`, depth: 1, category: 'other', status: 'done', shots: { desktop: 'd', mobile: 'm' }, meta: {}, ...extra });
const sites = [{ id: 'a', name: '我方', is_own: true }, { id: 'b', name: '競品B', is_own: false }];
const pages = [page('a1', 'a', { depth: 0 }), page('a2', 'a'), page('b1', 'b', { depth: 0 }), page('b2', 'b', { shots: { desktop: 'd' } }), page('bx', 'b', { status: 'failed' })];
const pagesById = new Map(pages.map((p) => [p.id, p]));
const feat = (name, value, ev) => ({ name, category: 'x', value, detail: `${name} 說明`, evidence: ev });
const siteResults = {
  uiux: {
    a: { scores: { firstImpression: 60, navigation: 70, readability: null, cta: 50, trust: 65, accessibility: 55 }, strengths: [{ text: '品牌一致', evidence: [{ pageId: 'a1', device: 'desktop' }] }],
      issues: [{ title: '首屏沒有搜尋', severity: 'high', detail: '手機首屏只有輪播', evidence: [{ pageId: 'a1', device: 'mobile' }] }, { title: '編造', severity: 'low', detail: 'x', evidence: [{ pageId: 'zzz', device: null }] }] },
    b: { scores: { firstImpression: 80, navigation: 75, readability: 70, cta: 82, trust: 70, accessibility: 60 }, strengths: [{ text: '首屏搜尋', evidence: [{ pageId: 'b1', device: 'mobile' }] }],
      issues: [{ title: '手機截圖不存在', severity: 'low', detail: 'x', evidence: [{ pageId: 'b2', device: 'mobile' }] }] },
  },
  function: {
    a: { features: [feat('行程搜尋', 'partial', [{ pageId: 'a1' }]), feat('線上付款', 'not_found', [])], flows: [{ name: '預約', frictions: ['欄位多'], evidence: ['a2'] }], forms: [] },
    b: { features: [feat('行程搜尋', 'yes', [{ pageId: 'b1' }]), feat('線上付款', 'yes', [{ pageId: 'b2' }])], flows: [], forms: [] },
  },
  rwd: { a: { score: 58, issues: [], strengths: [] }, b: { insufficient: true, reason: 'x' } },
};

test('事實清單：只保留真實依據、功能差距、分數表與功能矩陣由程式彙整', () => {
  const F = buildFacts({ sites, results: siteResults, pagesById });
  const texts = F.facts.map((f) => f.text);
  assert.ok(texts.some((t) => t.startsWith('首屏沒有搜尋')));
  assert.ok(!texts.some((t) => t.startsWith('編造') || t.startsWith('手機截圖不存在')), '無效依據的事實不納入');
  assert.ok(F.facts.every((f) => f.evidence.length && f.evidence.every((e) => pagesById.get(e.pageId)?.status === 'done')));
  const gap = F.facts.find((f) => f.kind === 'gap');
  assert.equal(gap.id, 'M1'); assert.equal(gap.siteId, 'a'); assert.match(gap.text, /線上付款/); assert.deepEqual(gap.evidence, [{ siteId: 'b', pageId: 'b2', device: null }]);
  const fi = F.scores.find((d) => d.key === 'firstImpression'); assert.deepEqual(fi.scores, { a: 60, b: 80 });
  assert.deepEqual(F.scores.find((d) => d.key === 'readability').scores, { a: null, b: 70 });
  assert.deepEqual(F.scores.find((d) => d.key === 'rwd').scores, { a: 58, b: null });
  assert.deepEqual(F.matrix.find((m) => m.feature === '線上付款').values, { a: 'not_found', b: 'yes' });
  assert.ok(!F.matrix.some((m) => m.feature === 'App 下載'), '兩站都沒有資料的列不顯示');
  assert.equal(resolveFacts(['f1', 'F999'], F.factById).valid.length, 1);
  assert.equal(stripFactIds('我方首屏較弱（F1、F3），競品B 較佳 F2。'), '我方首屏較弱，競品B 較佳。');
});

test('Compare：引用換成依據、無效引用剔除、各站優弱勢只能引用自己的事實', () => {
  const F = buildFacts({ sites, results: siteResults, pagesById });
  const own = F.facts.find((f) => f.siteId === 'a' && f.kind === 'issue').id;
  const comp = F.facts.find((f) => f.siteId === 'b' && f.kind === 'strength').id;
  const spec = buildCompareSpec({ project: { name: 'P' }, sites, facts: F, pagesById, model: 'gpt-5.5' });
  assert.ok(!spec.insufficient);
  assert.match(spec.input[0].content[0].text, /S1＝我方（我方）/);
  const out = spec.postProcess({
    summary: `我方首屏較弱（${own}）。`,
    rows: [
      { topic: '首屏搜尋', takeaway: '競品B 首屏即可搜尋', cells: [{ site: 'S1', verdict: 'lag', pros: [], cons: ['手機首屏只有輪播'], facts: [own] }, { site: 'S2', verdict: 'lead', pros: ['首屏即有搜尋'], cons: [], facts: [comp] }] },
      { topic: '引用別站', takeaway: 'x', cells: [{ site: 'S1', verdict: 'lead', pros: ['用競品的事實'], cons: [], facts: [comp] }, { site: 'S2', verdict: 'par', pros: ['x'], cons: [], facts: [comp] }] },
      { topic: '編造', takeaway: 'x', cells: [{ site: 'S1', verdict: 'lead', pros: ['x'], cons: [], facts: ['F999'] }, { site: 'S2', verdict: 'lag', pros: [], cons: ['x'], facts: ['F999'] }] },
    ],
    perSite: [{ site: 'S1', strengths: [{ text: '引用別站', facts: [comp] }], weaknesses: [{ text: '首屏沒有搜尋', facts: [own] }] }, { site: 'S2', strengths: [{ text: '首屏搜尋', facts: [comp] }], weaknesses: [] }],
    dataGaps: [],
  });
  assert.equal(out.summary, '我方首屏較弱。');
  // 矩陣：每格依據必須是該網站自己的事實；不成立的格子改為資料不足；少於 2 格有效的列剔除
  assert.deepEqual(out.rows.map((r) => r.topic), ['首屏搜尋']);
  assert.deepEqual(out.rows[0].cells.a, { verdict: 'lag', pros: [], cons: ['手機首屏只有輪播'], text: '待改善：手機首屏只有輪播', evidence: [{ siteId: 'a', pageId: 'a1', device: 'mobile' }] });
  assert.deepEqual(out.rows[0].cells.b.pros, ['首屏即有搜尋']);
  assert.equal(out.rows[0].cells.b.verdict, 'lead');
  assert.equal(out.highlights.length, 1); assert.deepEqual(out.highlights[0].sites, ['我方', '競品B']);
  // 已引用的單站發現（畫面「重點發現」不再重複）
  assert.ok(out.cited.includes('a|uiux:issue:0')); assert.ok(out.cited.includes('b|uiux:strength:0')); assert.equal(out.highlights[0].detail, '競品B 首屏即可搜尋');
  assert.deepEqual(out.perSite.a.strengths, []); assert.equal(out.perSite.a.weaknesses[0].evidence[0].pageId, 'a1');
  assert.equal(out._dropped, 6);
  assert.equal(out.dimensions, F.scores); assert.equal(out.matrix, F.matrix);
  // 少於 2 個網站有結果：資料不足
  const one = buildFacts({ sites: [sites[0]], results: siteResults, pagesById });
  assert.match(buildCompareSpec({ project: { name: 'P' }, sites: [sites[0]], facts: one, pagesById, model: 'gpt-5.5' }).insufficient, /少於 2/);
});

test('Optimize：我方建議必須引用我方事實、依優先級排序', () => {
  const F = buildFacts({ sites, results: siteResults, pagesById });
  const own = F.facts.find((f) => f.siteId === 'a' && f.kind === 'issue').id;
  const comp = F.facts.find((f) => f.siteId === 'b' && f.kind === 'strength').id;
  const spec = buildOptimizeSpec({ project: { name: 'P' }, sites, facts: F, compare: null, pagesById, model: 'gpt-5.5' });
  assert.match(spec.instructions, /「我方」（我方）|為「我方」/);
  const item = (priority, facts, title = 't') => ({ priority, area: 'UI/UX', title, problem: 'p', solution: 's', benefit: 'b', cost: '低', facts });
  const out = spec.postProcess({ items: [item('P2', [own], '晚'), item('P0', ['M1', comp], '付款'), item('P1', [comp], '只有競品'), item('P0', ['F999'], '編造')], dataGaps: [] });
  assert.deepEqual(out.items.map((x) => [x.id, x.priority, x.title]), [['o1', 'P0', '付款'], ['o2', 'P2', '晚']]);
  assert.deepEqual(out.target, { siteId: 'a', name: '我方' });
  assert.equal(out._dropped, 2);
  assert.ok(out.items[0].evidence.every((e) => e.siteId === 'b'));
  // 標題相同的建議合併
  const merged = spec.postProcess({ items: [item('P0', [own], '控管浮動元件'), item('P1', [own], '控管 浮動元件')], dataGaps: [] });
  assert.equal(merged.items.length, 1); assert.equal(merged.items[0].priority, 'P0'); assert.equal(merged._dropped, 1);
});

test('跨網站 Agent 輸出格式都能轉為 OpenAI 嚴格 JSON Schema', () => {
  for (const s of [compareSchema(['S1', 'S2']), OptimizeSchema, MasterSchema]) {
    const js = z.toJSONSchema(s);
    const walk = (n) => { if (n?.type === 'object') { assert.deepEqual(Object.keys(n.properties).sort(), [...n.required].sort()); Object.values(n.properties).forEach(walk); } if (n?.items) walk(n.items); (n?.anyOf || []).forEach(walk); };
    walk(js);
  }
});

// ── 完整流程 ──
const mkProjectStore = async ({ budgetUsd = 2 } = {}) => {
  const img = await sharp({ create: { width: 1440, height: 1600, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  const store = memoryStore({ project: { id: 'p1', name: '測試專案', settings: { devices: ['desktop'], focus: ['uiux', 'function'], budgetUsd } },
    sites: [{ id: 'a', name: '我方', is_own: true, origin: 'https://a.example', pages_done: 2, status: 'done' }, { id: 'b', name: '競品B', is_own: false, origin: 'https://b.example', pages_done: 2, status: 'done' },
      { id: 'c', name: '未擷取', is_own: false, origin: 'https://c.example', pages_done: 0, status: 'pending' }] });
  store.db.blobs = { d: img };
  store.db.pages = [page('a1', 'a', { depth: 0, category: 'home', shots: { desktop: 'd' } }), page('a2', 'a', { shots: { desktop: 'd' } }), page('b1', 'b', { depth: 0, category: 'home', shots: { desktop: 'd' } }), page('b2', 'b', { shots: { desktop: 'd' } })];
  return store;
};
const sc = (n, site = 'a') => ({ score: n, confidence: 'medium', reason: 'r', evidence: [{ pageId: `${site}1`, device: 'desktop' }] });
const router = ({ failCompare = false } = {}) => {
  const calls = [];
  const fn = async (args) => {
    calls.push(args);
    const site = args.input?.[0]?.content?.[0]?.text?.match(/網站：(\S+)（https:\/\/(\w)\./)?.[2];
    const p = (x) => `${site}${x}`;
    const out = {
      research: () => ({ summary: 's', audience: null, sections: [], findings: [{ title: '導覽清楚', detail: 'd', evidence: [{ pageId: p('1') }] }], dataGaps: [] }),
      uiux: () => ({ summary: 's', scores: { firstImpression: sc(site === 'a' ? 60 : 80, site), navigation: sc(70, site), readability: sc(70, site), cta: sc(60, site), trust: sc(60, site), accessibility: sc(60, site) },
        strengths: [{ text: '優點', evidence: [{ pageId: p('1'), device: 'desktop' }] }], issues: [{ title: '首屏問題', severity: 'high', detail: 'd', recommendation: 'r', evidence: [{ pageId: p('1'), device: 'desktop' }] }], dataGaps: [] }),
      function: () => ({ summary: 's', features: [{ name: '線上付款', value: site === 'b' ? 'yes' : 'not_found', detail: 'd', evidence: site === 'b' ? [{ pageId: 'b2' }] : [] }], flows: [], formIssues: [], dataGaps: [] }),
      compare: () => { if (failCompare) throw Object.assign(new Error('boom'), { status: 500 }); return { summary: '比較摘要', rows: [{ topic: '首屏', takeaway: '差異', cells: [{ site: 'S1', verdict: 'lag', pros: [], cons: ['首屏問題'], facts: ['F1'] }, { site: 'S2', verdict: 'lead', pros: ['較好'], cons: [], facts: ['F3'] }] }], perSite: [{ site: 'S1', strengths: [], weaknesses: [{ text: '首屏', facts: ['F1'] }] }], dataGaps: [] }; },
      optimize: () => ({ items: [{ priority: 'P0', area: '功能', title: '補上線上付款', problem: 'p', solution: 's', benefit: 'b', cost: '高', facts: ['M1'] }, { priority: 'P1', area: 'UI/UX', title: '首屏', problem: 'p', solution: 's', benefit: 'b', cost: '低', facts: ['F1'] }], dataGaps: [] }),
      master: () => ({ summary: '總結', keyPoints: ['重點一'] }),
    }[args.name]();
    return { output: out, usage: { input: 3000, cached: 0, output: 800 } };
  };
  fn.calls = calls; return fn;
};
const models = { fast: 'gpt-5-mini', strong: 'gpt-5.5' };

test('完整分析：依分析重點執行、跨網站分析、寫入報告、記錄分析限制', async () => {
  const store = await mkProjectStore();
  const call = router();
  const out = await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 2, models, callModel: call, log: () => {} });
  // 舊專案設定含 uiux：UI/UX 分析已停用，不執行
  assert.deepEqual(call.calls.map((c) => c.name), ['research', 'research', 'function', 'function', 'compare', 'optimize', 'master']);
  assert.deepEqual(call.calls.filter((c) => ['compare', 'optimize', 'master'].includes(c.name)).map((c) => c.model), ['gpt-5.5', 'gpt-5.5', 'gpt-5.5']);
  const R = (agent, site = null) => store.db.results.find((r) => r.agent === agent && (r.site_id || null) === site)?.data;
  assert.equal(R('design', 'a'), undefined, '不在分析重點的 Agent 不執行');
  assert.equal(R('uiux', 'a'), undefined, '已停用的 UI/UX 不執行');
  const cmp = R('compare');
  assert.equal(cmp.summary, '比較摘要'); assert.deepEqual(cmp.dimensions, []);
  assert.equal(cmp.perSite.a.weaknesses[0].evidence[0].pageId, 'a1');
  const opt = R('optimize');
  assert.deepEqual(opt.items.map((x) => x.title), ['補上線上付款', '首屏']);
  assert.equal(opt.items[0].evidence[0].pageId, 'b2');
  assert.equal(R('master').summary, '總結');
  assert.ok(R('master').limitations.includes('未擷取 尚未擷取，未納入分析'));
  const rep = store.db.reports[0];
  assert.equal(rep.summary, '總結'); assert.equal(rep.site_count, 2); assert.equal(rep.run_no, 1);
  assert.equal(rep.finding_count, 0 + 2);
  assert.equal(rep.cost_usd, Math.round(out.spent * 10000) / 10000);
  assert.ok(out.spent > 0 && out.spent < 2);
});

test('中斷重跑：已完成的 Agent 沿用，不重複呼叫；之前的費用計入預算', async () => {
  const store = await mkProjectStore();
  await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 2, models, callModel: router({ failCompare: true }), log: () => {}, writeReport: false });
  const firstCost = store.db.agentRuns.reduce((n, r) => n + (r.cost_usd || 0), 0);
  assert.equal(store.db.agentRuns.find((r) => r.agent === 'compare').status, 'failed');
  const call = router();
  const out = await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 2, models, callModel: call, log: () => {} });
  assert.deepEqual(call.calls.map((c) => c.name), ['compare', 'optimize', 'master']);
  assert.ok(out.spent > firstCost);
  assert.equal(store.db.reports.length, 1);
});

test('預算：單站分析保留跨網站分析的費用；預算太少時跨網站分析略過並標記', async () => {
  const pricing = loadPricing({});
  const reserve = projectReserve(pricing, models);
  assert.ok(reserve > 0.2 && reserve < 0.6, `保留 ${reserve}`);
  const store = await mkProjectStore();
  const out = await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 0.12, models, callModel: router(), log: () => {} });
  const st = Object.fromEntries(store.db.agentRuns.filter((r) => !r.site_id).map((r) => [r.agent, r.status]));
  assert.equal(st.compare, 'skipped'); assert.match(store.db.agentRuns.find((r) => r.agent === 'compare').note, /預算不足/);
  assert.ok(out.limitations.some((l) => l.startsWith('競品比較未完成')));
  assert.ok(out.spent <= 0.12);
  assert.match(store.db.reports[0].summary, /AI 結論摘要未完成/);
});

test('分析任務：取消時回報 cancelled、不寫報告；全部失敗時回報錯誤', async () => {
  const store = await mkProjectStore();
  store.db.cancelAt = 3; // 第 3 次 touch 時被要求取消
  const job = { id: 'j1', project_id: 'p1', run_no: 2, payload: { budgetUsd: 2 } };
  const r = await processAnalyzeJob(job, { store, models, callModel: router(), log: () => {}, touchMs: 10_000 });
  assert.equal(r.status, 'cancelled');
  assert.ok(!(store.db.reports || []).length);
  const store2 = await mkProjectStore();
  const bad = async () => { throw Object.assign(new Error('Incorrect API key provided: sk-abcdefghijk'), { status: 401 }); };
  const r2 = await processAnalyzeJob({ ...job, id: 'j2' }, { store: store2, models, callModel: bad, log: () => {}, touchMs: 10_000 });
  assert.equal(r2.status, 'failed'); assert.match(r2.error, /API Key 無效/);
});

test('測試模式：只跑跨網站 Agent 時沿用 run 0 的單站結果、不寫報告', async () => {
  const store = await mkProjectStore();
  await runAnalysis({ store, project: store.db.project, runNo: 0, budgetUsd: 2, models, callModel: router(), log: () => {}, writeReport: false, agents: ['research', 'uiux', 'function'] });
  const call = router();
  const out = await runTestMode({ store, projectId: 'p1', agents: ['compare', 'optimize', 'master'], budgetUsd: 1, models, callModel: call, log: () => {} });
  assert.deepEqual(call.calls.map((c) => c.name), ['compare', 'optimize', 'master']);
  assert.ok(!(store.db.reports || []).length);
  assert.equal(out.reportRow.summary, '總結');
});

// ── Phase 7：報告 PDF ──
test('報告 PDF：內容取自分析結果、附依據、跳脫 HTML、上傳並記錄路徑', async () => {
  const { chromium } = await import('playwright');
  const { buildReportHtml, processPdfJob } = await import('../src/report.js');
  const store = await mkProjectStore();
  store.db.sites.a.name = '我方<script>';
  store.db.sites.a.url = 'https://a.example/';
  await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 2, models, callModel: router(), log: () => {} });
  store.db.reports[0].created_at = new Date('2026-12-01T08:00:00Z').toISOString();
  const rows = await store.resultsOf('p1', 1);
  const agents = {}; for (const r of rows) (agents[r.agent] ||= {})[r.site_id || 'project'] = r.data;
  const html = buildReportHtml({ project: store.db.project, sites: Object.values(store.db.sites).filter((s) => s.pages_done), report: store.db.reports[0], agents, pages: new Map(store.db.pages.map((p) => [p.id, p])) });
  assert.ok(!html.includes('<script>')); assert.ok(html.includes('我方&lt;script&gt;'));
  assert.match(html, /總結/); assert.match(html, /補上線上付款/); assert.ok(!html.slice(html.indexOf('5. 優先改善建議'), html.indexOf('附錄')).includes('依據：'), '改善建議不附依據'); assert.match(html, /P0<\/span>/);
  assert.match(html, /未擷取 尚未擷取，未納入分析/); assert.match(html, /A. 網站概覽/); assert.match(html, /B. 完整功能檢核/); assert.match(html, /2. 競品關鍵差異比較/); assert.match(html, /<th class="pro">優點<\/th>/); assert.match(html, /首屏問題/); assert.match(html, /5. 優先改善建議/); assert.match(html, /2026\/12\/01\s16:00/);
  const browser = await chromium.launch();
  try {
    const r = await processPdfJob({ project_id: 'p1', run_no: 1 }, { store, browser, log: () => {} });
    assert.equal(r.status, 'done');
    const f = store.db.files['p1/reports/run-1.pdf'];
    assert.equal(f.type, 'application/pdf'); assert.ok(f.size > 10_000);
    assert.equal(store.db.reports[0].pdf_path, 'p1/reports/run-1.pdf');
    assert.equal((await processPdfJob({ project_id: 'p1', run_no: 9 }, { store, browser, log: () => {} })).status, 'failed');
  } finally { await browser.close(); }
});

// ── 5.4 實測後修正 ──
test('分數疑似 10 分制時不採用；客群寫成報告讀者時不採用；表單「必填 0」不算問題；摘要不寫「限制為無」', async () => {
  const { suspiciousScores } = await import('../src/agents/common.js');
  const { audienceOk } = await import('../src/agents/research.js');
  const { normalizeUiux } = await import('../src/agents/uiux.js');
  assert.ok(suspiciousScores([7])); assert.ok(!suspiciousScores([72])); assert.ok(!suspiciousScores([null])); assert.ok(!suspiciousScores([8, 65]));
  const u = normalizeUiux({ summary: 's', scores: { firstImpression: { score: 7 }, navigation: { score: 6 }, readability: { score: null } }, strengths: [], issues: [], dataGaps: [] }, { pagesById: new Map() });
  assert.equal(u.scores.firstImpression, null); assert.match(u.dataGaps[0], /10 分制/);
  assert.ok(!audienceOk('此分析針對想了解網站資訊架構的產品/設計/內容團隊或競品分析師；非終端消費者報告。'));
  assert.ok(audienceOk('以家庭旅客與自由行旅客為主'));
  const { buildMasterSpec } = await import('../src/agents/master.js');
  const spec = buildMasterSpec({ project: { name: 'P' }, sites: [], pages: [], compare: { summary: 'x', highlights: [] }, optimize: null, limitations: [], pagesById: new Map(), model: 'gpt-5.5' });
  assert.equal(spec.postProcess({ summary: '優先改善浮動元件；本次分析限制為無。', keyPoints: [] }).summary, '優先改善浮動元件。');
});

test('頁面擷取：沒有 <nav> 時用頁首連結；沒有 <form> 的輸入區也算表單', async () => {
  const { chromium } = await import('playwright');
  const { extractInPage } = await import('../src/extract.js');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<div class="site-header"><a href="/a">國外旅遊</a> <a href="/b">國內旅遊</a> <a href="/c">機票</a> <a href="/d">會員</a></div>
      <main><div class="search-box"><input placeholder="目的地"><select><option>天數</option></select><button>搜尋行程</button></div>
      <form><input name="email" required><button type="submit">訂閱</button></form><p>${'內容'.repeat(50)}</p></main>`);
    const d = await page.evaluate(extractInPage, {});
    assert.deepEqual(d.nav, ['國外旅遊', '國內旅遊', '機票', '會員']);
    assert.equal(d.forms.length, 2);
    const loose = d.forms.find((f) => f.loose);
    assert.deepEqual([loose.fields, loose.required, loose.submit], [2, 0, '搜尋行程']);
  } finally { await browser.close(); }
});
