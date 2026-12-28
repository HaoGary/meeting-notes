// Phase 5.4：跨網站 Agent（compare / optimize / master）與完整分析流程（假模型，不呼叫 OpenAI）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import sharp from 'sharp';
import { memoryStore } from './fixtures.js';
import { buildFacts, resolveFacts, stripFactIds } from '../src/agents/facts.js';
import { buildCompareSpec, compareSchema } from '../src/agents/compare.js';
import { buildOptimizeSpec, OptimizeSchema, ownSchema } from '../src/agents/optimize.js';
import { normalizeFlow } from '../src/agents/function.js';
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
    a: { features: [feat('站內搜尋', 'partial', [{ pageId: 'a1' }]), feat('線上付款', 'not_found', [])], flows: [{ name: '預約', frictions: ['欄位多'], evidence: ['a2'] }], forms: [] },
    b: { features: [feat('站內搜尋', 'yes', [{ pageId: 'b1' }]), feat('線上付款', 'yes', [{ pageId: 'b2' }])], flows: [], forms: [] },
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
    highlights: [
      { title: '首屏搜尋', detail: '競品B 首屏即可搜尋', facts: [own, comp] },
      { title: '編造', detail: 'x', facts: ['F999'] },
      { title: '未確認', detail: '我方會員流程無法確認', facts: [own] },
    ],
    perSite: [{ site: 'S1', strengths: [{ text: '引用別站', facts: [comp] }], weaknesses: [{ text: '首屏沒有搜尋', facts: [own] }] }, { site: 'S2', strengths: [{ text: '首屏搜尋', facts: [comp] }], weaknesses: [{ text: '重複擷取影響判讀', facts: [comp] }, { text: '未見完整詳情頁', facts: [comp] }] }],
    dataGaps: [],
  });
  assert.equal(out.summary, '我方首屏較弱。');
  // 0.43.2 起不再產生體驗面向矩陣：rows 為空陣列；關鍵差異必須有有效事實編號，資料不足的不採用
  assert.deepEqual(out.rows, []);
  assert.equal(out.highlights.length, 1); assert.deepEqual(out.highlights[0].sites, ['我方', '競品B']);
  // 已引用的單站發現（畫面「重點發現」不再重複）
  assert.ok(out.cited.includes('a|uiux:issue:0')); assert.ok(out.cited.includes('b|uiux:strength:0')); assert.equal(out.highlights[0].detail, '競品B 首屏即可搜尋');
  assert.deepEqual(out.perSite.a.strengths, []); assert.equal(out.perSite.a.weaknesses[0].evidence[0].pageId, 'a1');
  assert.equal(out._dropped, 3);
  // 系統擷取問題不是網站缺點：移到資料限制
  assert.deepEqual(out.perSite.b.weaknesses, []); assert.deepEqual(out.dataGaps, ['競品B：重複擷取影響判讀']);
  assert.ok(out.unverified.b.includes('未見完整詳情頁'), '「未見」不是缺點：移到未驗證項目');
  assert.equal(out.dimensions, F.scores); assert.equal(out.matrix, F.matrix);
  // 少於 2 個網站有結果：資料不足
  const one = buildFacts({ sites: [sites[0]], results: siteResults, pagesById });
  assert.match(buildCompareSpec({ project: { name: 'P' }, sites: [sites[0]], facts: one, pagesById, model: 'gpt-5.5' }).insufficient, /少於 2/);
});

test('Optimize：「我方沒有」與我方頁面文字矛盾時改為待確認並降一級（旅遊官網搜尋功能第 17 次實測：首頁有「熱門關鍵字」卻建議加入熱門搜尋提示）', async () => {
  const { presentInOwnText } = await import('../src/agents/optimize.js');
  assert.equal(presentInOwnText('強化熱門搜尋提示', ['更多活動 搜 尋 連假攻略 熱門關鍵字 銀山溫泉 關東']), '更多活動搜尋連假攻略熱門關鍵字銀山溫泉關');
  assert.equal(presentInOwnText('加入線上付款', ['首頁 行程 價格 聯絡我們']), null);
  assert.equal(presentInOwnText('補上功能', ['功能 頁面']), null, '泛用詞不算');
  const F = buildFacts({ sites, results: siteResults, pagesById });
  const own = F.facts.find((f) => f.siteId === 'a' && f.kind === 'issue').id;
  const withText = new Map([...pagesById].map(([k, v]) => [k, k === 'a1' ? { ...v, text_excerpt: '首頁 搜 尋 連假攻略 熱門關鍵字 銀山溫泉 關東 郵輪' } : v]));
  const spec = buildOptimizeSpec({ project: { name: 'P', settings: { tasks: ['find', 'convert'] } }, sites, facts: F, compare: null, pagesById: withText, model: 'gpt-5.5' });
  const item = (title, o = {}) => ({ area: 'UI/UX', title, current: '首頁搜尋框在第二屏', competitor: null, gap: '入口較晚出現', solution: '移到首屏', task: 'find', metric: '搜尋使用率', impact: '高', cost: '低', ownFacts: [own], compFacts: [], ...o });
  const out = spec.postProcess({ items: [item('強化熱門搜尋提示', { current: '首頁有搜尋入口，資料未顯示熱門搜尋提示' }), item('移動搜尋框')], dataGaps: [] });
  const by = Object.fromEntries(out.items.map((x) => [x.title, x]));
  assert.equal(by['強化熱門搜尋提示'].defectType, '潛在缺點');
  assert.equal(by['強化熱門搜尋提示'].impact, '中', '影響降一級');
  assert.match(by['強化熱門搜尋提示'].verify, /擷取頁面文字有「.*熱門關鍵字.*」，請確認是否已提供/);
  assert.equal(by['移動搜尋框'].defectType, '已確認缺點', '沒有「我方沒有」敘述的不檢查');
  assert.equal(out.contradicted, 1);
});

test('Optimize（比較模式）：必要欄位、我方依據、假設語氣、未驗證、程式計算優先順序', () => {
  const F = buildFacts({ sites, results: siteResults, pagesById });
  const own = F.facts.find((f) => f.siteId === 'a' && f.kind === 'issue').id;
  const comp = F.facts.find((f) => f.siteId === 'b' && f.kind === 'strength').id;
  const spec = buildOptimizeSpec({ project: { name: 'P', settings: { tasks: ['find', 'convert'] } }, sites, facts: F, compare: null, pagesById, model: 'gpt-5.5' });
  assert.match(spec.instructions, /為「我方」/);
  assert.match(spec.instructions, /禁止假設語氣/);
  const item = (title, o = {}) => ({ area: 'UI/UX', title, current: '首頁搜尋框在第二屏', competitor: null, gap: '入口較晚出現', solution: '移到首屏', task: 'find', metric: '搜尋使用率', impact: '高', cost: '低', ownFacts: [own], compFacts: [], ...o });
  const out = spec.postProcess({ items: [
    item('移動搜尋框', { competitor: '競品B 首屏即有搜尋', compFacts: [comp] }),
    item('補上付款', { ownFacts: ['M1'], impact: '高', cost: '高' }),
    item('搜尋框細節', { impact: '低' }),
    item('只有競品', { ownFacts: [comp] }),
    item('假設', { current: '若會員流程不清楚' }),
    item('未驗證', { current: '預訂流程無法確認' }),
    item('任務不符', { task: 'member' }),
    item('編造', { ownFacts: ['F999'] }),
  ], dataGaps: [] });
  const by = Object.fromEntries(out.items.map((x) => [x.title, x]));
  assert.deepEqual(out.items.map((x) => x.title), ['移動搜尋框', '補上付款', '搜尋框細節']);
  // 我方 a1、競品 b1 都有截圖 → 可信度高 → 影響高 → P0
  assert.equal(by['移動搜尋框'].confidence, '高'); assert.equal(by['移動搜尋框'].priority, 'P0');
  assert.match(by['移動搜尋框'].basis, /影響高・可信度高（我方 1 張、競品 1 張截圖）・成本低/);
  assert.equal(by['移動搜尋框'].taskLabel, '找到商品或內容');
  assert.equal(by['補上付款'].confidence, '中', '功能差距只有競品截圖'); assert.equal(by['補上付款'].priority, 'P1', '只依據「未發現」：潛在缺點，最高 P1');
  assert.deepEqual([by['補上付款'].defectType, by['補上付款'].methods.includes('競品差距'), by['補上付款'].location], ['潛在缺點', true, ['擷取頁面中未見']]);
  assert.match(by['補上付款'].verify, /我方是否已有「線上付款」/);
  assert.deepEqual([by['移動搜尋框'].defectType, by['移動搜尋框'].verify], ['已確認缺點', ''], '我方截圖直接看到的問題'); assert.ok(by['補上付款'].compEvidence.length, '功能差距的依據是競品頁面');
  assert.equal(by['搜尋框細節'].priority, 'P2');
  assert.equal(out.rejected, 3); assert.equal(out._dropped, 2);
  assert.deepEqual(out.unverified, { a: ['預訂流程無法確認'] });
  // P0 最多 3 項，其餘降為 P1；成本低的排前面
  const many = spec.postProcess({ items: [1, 2, 3, 4].map((i) => item(`搜尋建議${i}`, { cost: i === 4 ? '低' : '高', competitor: '競品B 做法', compFacts: [comp] })), dataGaps: [] });
  assert.deepEqual(many.items.map((x) => x.priority), ['P0', 'P0', 'P0', 'P1']);
  assert.equal(many.items[0].title, '搜尋建議4');
  // 有分析說明：主題以外的建議標示其他發現、排在後面且不列 P0；沒有說明時不標示
  const fspec = buildOptimizeSpec({ project: { name: 'P', description: '分析首頁搜尋功能', settings: { tasks: ['find', 'convert'] } }, sites, facts: F, compare: null, pagesById, model: 'gpt-5.5' });
  assert.match(fspec.instructions, /回答說明指定的主題/);
  const focused = fspec.postProcess({ items: [item('補上 App 下載', { current: '擷取頁面未發現 App 下載', relevance: 'other', competitor: '競品B 做法', compFacts: [comp] }), item('移動搜尋框', { relevance: 'direct' })], dataGaps: [] });
  assert.deepEqual(focused.items.map((x) => [x.title, x.offTopic, x.priority]), [['移動搜尋框', false, 'P0'], ['補上 App 下載', true, 'P1']]);
  assert.equal(spec.postProcess({ items: [item('補上 App 下載', { current: '擷取頁面未發現 App 下載', relevance: 'other' })], dataGaps: [] }).items[0].offTopic, false);
  // 無障礙類：分析說明沒提到無障礙時一律算主題以外；說明提到時照 AI 判斷
  assert.equal(fspec.postProcess({ items: [item('補齊圖片替代文字', { current: '首頁圖片缺少替代文字', relevance: 'direct' })], dataGaps: [] }).items[0].offTopic, true);
  const aspec = buildOptimizeSpec({ project: { name: 'P', description: '分析網站無障礙', settings: { tasks: ['find', 'convert'] } }, sites, facts: F, compare: null, pagesById, model: 'gpt-5.5' });
  assert.equal(aspec.postProcess({ items: [item('補齊圖片替代文字', { current: '首頁圖片缺少替代文字', relevance: 'direct' })], dataGaps: [] }).items[0].offTopic, false);
});

test('Optimize（市場研究模式）：假設語氣的做法剔除', () => {
  const mk = [{ id: 'a', name: 'A', is_own: false }, { id: 'b', name: '競品B', is_own: false }];
  const F = buildFacts({ sites: mk, results: siteResults, pagesById });
  const comp = F.facts.find((f) => f.siteId === 'b' && f.kind === 'strength').id;
  const spec = buildOptimizeSpec({ project: { name: 'P' }, sites: mk, facts: F, compare: null, pagesById, model: 'gpt-5.5' });
  const it = (title, problem) => ({ priority: 'P1', area: 'UI/UX', title, problem, solution: 's', benefit: 'b', cost: '低', facts: [comp] });
  const out = spec.postProcess({ items: [it('首屏搜尋', '入口不明顯'), it('會員', '如果會員流程不清楚')], dataGaps: [] });
  assert.deepEqual(out.items.map((x) => x.title), ['首屏搜尋']); assert.equal(out.rejected, 1);
});

test('未驗證：卡關點分 observed／unverified；無法確認的不進事實清單、比較中的移到未驗證項目', () => {
  const r = { ...siteResults, function: { ...siteResults.function, a: { ...siteResults.function.a, flows: [normalizeFlow({ name: '預約', nodes: [{ id: 'n1', type: 'start', label: '首頁', pageId: 'a1' }, { id: 'n2', type: 'end', label: '付款', pageId: null, friction: '付款步驟無法確認' }], edges: [], frictions: [{ text: '欄位多', type: 'observed' }, { text: '是否需登入', type: 'unverified' }, '預訂後續未確認', { text: '送出後是否有回覆信未在擷取頁面中顯示（unverified）', type: 'observed' }, { text: 'unverified: 列表頁無法核實', type: 'unverified' }], evidence: [{ pageId: 'a2' }] }, new Set(['a1', 'a2']))] } } };
  const fl = r.function.a.flows[0];
  assert.deepEqual(fl.frictions, ['欄位多']);
  // 實測（手搖飲料官網）：模型把類型寫進文字、標成 observed 但內容是未擷取 → 移到未驗證並去掉標記
  assert.deepEqual(fl.unverified, ['是否需登入', '預訂後續未確認', '送出後是否有回覆信未在擷取頁面中顯示'], '每條流程最多 3 項');
  assert.equal(fl.nodes[1].friction, null);
  const F = buildFacts({ sites, results: r, pagesById });
  assert.ok(!F.facts.some((f) => /無法確認|未確認|是否需登入/.test(f.text)));
  assert.ok(F.unverified.a.includes('預約：是否需登入'));
  const spec = buildCompareSpec({ project: { name: 'P' }, sites, facts: F, pagesById, model: 'gpt-5.5' });
  const fa = F.facts.find((f) => f.siteId === 'a').id; const fb = F.facts.find((f) => f.siteId === 'b').id;
  const out = spec.postProcess({ summary: 's', highlights: [{ title: '預訂', detail: '競品B 預訂流程較清楚', facts: [fa, fb] }],
    perSite: [{ site: 'S1', strengths: [], weaknesses: [{ text: '表單驗證未確認', facts: [fa] }, { text: '欄位多', facts: [fa] }, { text: '價格資訊未發現', facts: [fa] }] }], dataGaps: [] });
  assert.deepEqual(out.highlights.map((h) => h.title), ['預訂']);
  assert.deepEqual(out.perSite.a.weaknesses.map((x) => x.text), ['欄位多']);
  assert.ok(out.unverified.a.includes('價格資訊未發現'), '「未發現」＝擷取頁面中沒看到，移到未驗證');
  assert.ok(out.unverified.a.includes('表單驗證未確認'));
});

test('跨網站 Agent 輸出格式都能轉為 OpenAI 嚴格 JSON Schema', async () => {
  const { FlowplanSchema } = await import('../src/agents/flowplan.js');
  for (const s of [compareSchema(['S1', 'S2']), OptimizeSchema, ownSchema(['find', 'detail']), MasterSchema, FlowplanSchema, (await import('../src/agents/market.js')).MarketSchema, (await import('../src/agents/report.js')).ReportSchema]) {
    const js = z.toJSONSchema(s);
    const walk = (n) => { if (n?.type === 'object') { assert.deepEqual(Object.keys(n.properties).sort(), [...n.required].sort()); Object.values(n.properties).forEach(walk); } if (n?.items) walk(n.items); (n?.anyOf || []).forEach(walk); };
    walk(js);
  }
});

// ── 完整流程 ──
const mkProjectStore = async ({ budgetUsd = 2 } = {}) => {
  const img = await sharp({ create: { width: 1440, height: 1600, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  const store = memoryStore({ project: { id: 'p1', name: '測試專案', description: '重點看線上付款流程', settings: { devices: ['desktop'], focus: ['uiux', 'function'], budgetUsd } },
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
      compare: () => { if (failCompare) throw Object.assign(new Error('boom'), { status: 500 }); return { summary: '比較摘要', highlights: [{ title: '首屏', detail: '差異', facts: ['F1', 'F3'] }], perSite: [{ site: 'S1', strengths: [], weaknesses: [{ text: '首屏', facts: ['F1'] }] }], dataGaps: [] }; },
      optimize: () => ({ items: [{ area: '功能', title: '補上線上付款', current: '我方擷取頁面中未發現線上付款', competitor: '競品B 提供線上付款', gap: '少了付款', solution: '串接付款', task: 'convert', metric: '線上成交數', impact: '高', cost: '高', ownFacts: ['M1'], compFacts: [] },
        { area: 'UI/UX', title: '首屏', current: '首屏問題', competitor: null, gap: '首屏較弱', solution: 's', task: 'find', metric: '跳出率', impact: '中', cost: '低', ownFacts: ['F1'], compFacts: [] }], dataGaps: [] }),
      master: () => ({ summary: '總結', keyPoints: ['重點一'] }),
      report: () => ({ findings: [{ kind: '差異', title: '我方首屏較弱', detail: '訪客較難找到行程。', basis: 'fact', refs: ['C1'] }, { kind: '影響', title: '沒有依據', detail: 'x', basis: 'fact', refs: ['Z9'] }], tabs: { results: [], market: [], positioning: [], threats: [], function: [] } }),
      flowplan: () => ({ summary: '整合規劃', principles: [{ text: '付款前不強制登入。', reason: '減少流失' }],
        features: [{ key: 'F1', group: '下單', name: '線上付款', desc: '結帳頁直接付款', level: '必要', source: 'observed', shots: ['I3'], merged: ['競品B 結帳付款'] },
          { key: 'F2', group: '下單', name: '訂單追蹤', desc: '付款後可查詢', level: '輔助', source: 'observed', shots: [], merged: [] }],
        flows: [{ name: '下單', goal: 'g', rationale: ['合併確認頁'], nodes: [{ id: 'n1', type: 'start', label: '進入', detail: null, feature: null, source: 'ai', shots: [] },
          { id: 'n2', type: 'action', label: '付款', detail: null, feature: 'F1', source: 'observed', shots: [] }, { id: 'n3', type: 'decision', label: '付款成功？', detail: null, feature: null, source: 'ai', shots: [] },
          { id: 'n4', type: 'system', label: '寄送確認', detail: null, feature: null, source: 'observed', shots: ['I99'] }],
          edges: [{ from: 'n1', to: 'n2', kind: 'next', label: null }, { from: 'n2', to: 'n3', kind: 'next', label: null }, { from: 'n3', to: 'n4', kind: 'branch', label: '成功' }, { from: 'n3', to: 'n2', kind: 'error', label: '失敗' }, { from: 'n3', to: 'zz', kind: 'next', label: null }] }] }),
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
  assert.deepEqual(call.calls.map((c) => c.name), ['research', 'research', 'function', 'function', 'compare', 'optimize', 'master', 'flowplan', 'report']);
  assert.deepEqual(call.calls.filter((c) => ['compare', 'optimize', 'master'].includes(c.name)).map((c) => c.model), ['gpt-5.5', 'gpt-5.5', 'gpt-5-mini'], '結論摘要用低成本模型');
  const R = (agent, site = null) => store.db.results.find((r) => r.agent === agent && (r.site_id || null) === site)?.data;
  assert.equal(R('design', 'a'), undefined, '不在分析重點的 Agent 不執行');
  assert.equal(R('uiux', 'a'), undefined, '已停用的 UI/UX 不執行');
  const cmp = R('compare');
  assert.equal(cmp.summary, '比較摘要'); assert.deepEqual(cmp.dimensions, []);
  assert.equal(cmp.perSite.a.weaknesses[0].evidence[0].pageId, 'a1');
  const opt = R('optimize');
  assert.deepEqual(opt.items.map((x) => x.title), ['首屏', '補上線上付款']); // 已確認缺點排在只依據「未發現」的潛在缺點前面
  assert.equal(opt.items[1].evidence[0].pageId, 'b2');
  assert.equal(R('master').summary, '總結');
  assert.ok(R('master').limitations.includes('未擷取 尚未擷取，未納入分析'));
  const rep = store.db.reports[0];
  assert.equal(rep.summary, '總結'); assert.equal(rep.site_count, 2); assert.equal(rep.run_no, 1);
  assert.equal(rep.finding_count, 0 + 2);
  assert.equal(rep.cost_usd, Math.round(out.spent * 10000) / 10000);
  assert.ok(out.spent > 0 && out.spent < 2);
  // 專案說明作為跨網站分析的重點（單站分析不使用）
  for (const name of ['compare', 'optimize', 'master', 'flowplan']) assert.match(call.calls.find((c) => c.name === name).input[0].content[0].text, /使用者的分析說明.*重點看線上付款流程/, name);
  assert.ok(!call.calls.find((c) => c.name === 'function').input[0].content[0].text.includes('重點看線上付款流程'));
  // 流程規劃：記在 function／project；observed 沒有有效依據改為 AI 規劃建議；功能有依據時節點沿用；無效連線移除；補上終點；判斷至少 2 條分支
  const plan = R('function');
  assert.equal(plan.kind, 'flowplan'); assert.deepEqual(plan.groups, ['下單']);
  assert.equal(plan.principles[0].text, '付款前不強制登入'); // 標題結尾句號去掉
  const fp = call.calls.find((c) => c.name === 'flowplan');
  assert.equal(fp.model, models.strong, '流程規劃維持高階模型（第 2 階段 #10 實測低成本模型品質明顯下降）');
  const { flowplanModel } = await import('../src/analyze.js');
  assert.equal(flowplanModel(models, {}), models.strong);
  assert.equal(flowplanModel(models, { CA_FLOWPLAN_MODEL: 'fast' }), models.fast, '環境變數可改用低成本模型（不必改程式）');
  assert.equal(flowplanModel(models, { CA_FLOWPLAN_MODEL: 'gpt-x' }), 'gpt-x');
  // 截圖減量（第 2 階段 #7，折衷 18 張）：先附功能分析引用的頁面（我方 a1、a2；競品B b2），配額有剩再補其他頁面（b1）
  assert.deepEqual(fp.input[0].content.filter((x) => /\[截圖 I/.test(x.text || '')).map((x) => x.text.match(/（(\/\w+)，/)[1]), ['/a1', '/a2', '/b2', '/b1']);
  const f1 = plan.features.find((f) => f.key === 'F1');
  assert.equal(f1.source, 'observed'); assert.equal(f1.evidence[0].pageId, 'b2', 'I3 是競品B 的 b2'); assert.deepEqual(f1.sites, ['競品B']);
  assert.equal(plan.features.find((f) => f.key === 'F2').source, 'ai', '沒有依據的 observed 改為 AI 規劃建議');
  const fl = plan.flows[0];
  assert.equal(fl.nodes.find((n) => n.id === 'n2').source, 'observed', '節點沿用功能的依據');
  assert.equal(fl.nodes.find((n) => n.id === 'n4').source, 'ai', '引用不存在的截圖改為 AI 規劃建議');
  assert.equal(fl.nodes.find((n) => n.id === 'n1').source, null, '起點不標來源');
  assert.ok(!fl.edges.some((e) => e.target === 'zz'), '連到不存在節點的連線移除');
  assert.ok(fl.nodes.some((n) => n.type === 'end'), '補上終點');
  assert.equal(fl.nodes.find((n) => n.id === 'n3').type, 'decision', '兩條分支（成功／失敗）保留為判斷');
  assert.deepEqual(fl.edges.find((e) => e.source === 'n3' && e.target === 'n2').kind, 'error');
});

test('中斷重跑：已完成的 Agent 沿用，不重複呼叫；之前的費用計入預算', async () => {
  const store = await mkProjectStore();
  await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 2, models, callModel: router({ failCompare: true }), log: () => {}, writeReport: false });
  const firstCost = store.db.agentRuns.reduce((n, r) => n + (r.cost_usd || 0), 0);
  assert.equal(store.db.agentRuns.find((r) => r.agent === 'compare').status, 'failed');
  const call = router();
  const out = await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 2, models, callModel: call, log: () => {} });
  assert.deepEqual(call.calls.map((c) => c.name), ['compare', 'optimize', 'master', 'report']);
  assert.ok(out.spent > firstCost);
  assert.equal(store.db.reports.length, 1);
});

test('預算：單站分析保留跨網站分析的費用；預算太少時跨網站分析略過並標記', async () => {
  const pricing = loadPricing({});
  const reserve = projectReserve(pricing, models);
  assert.ok(reserve > 0.2 && reserve < 0.6, `保留 ${reserve}`);
  const store = await mkProjectStore();
  const out = await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 0.07, models, callModel: router(), log: () => {} });
  const st = Object.fromEntries(store.db.agentRuns.filter((r) => !r.site_id).map((r) => [r.agent, r.status]));
  assert.equal(st.compare, 'skipped'); assert.match(store.db.agentRuns.find((r) => r.agent === 'compare').note, /預算不足/);
  assert.ok(out.limitations.some((l) => l.startsWith('競品比較未完成')));
  assert.ok(out.spent <= 0.07); // 0.43.2 比較的輸出上限降為 5000，預算門檻同步調低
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

test('未驗證：表單問題中看不到送出後畫面的內容移到未驗證；分類辨識 _ 連接的路徑關鍵字（手搖飲料官網實測）', async () => {
  const { buildFunctionSpec } = await import('../src/agents/function.js');
  const { classify } = await import('../src/discover.js');
  const pg = (id, extra) => ({ id, site_id: 's1', url: `https://a.example/${id}`, path: `/${id}`, title: id, depth: 1, category: 'form', status: 'done', source: 'link', shots: { desktop: 'x' }, meta: { formsDetail: [{ fields: 5, required: 2, labels: ['姓名'], submit: '確認送出' }] }, ...extra });
  const spec = await buildFunctionSpec({ site: { id: 's1', name: 'A', origin: 'https://a.example' }, pages: [pg('a', { depth: 0, meta: {} }), pg('b')], devices: ['desktop'], model: 'm' });
  const out = spec.postProcess({ summary: 's', features: [], flows: [], dataGaps: [], formIssues: [{ pageId: 'b', issues: ['表單送出按鈕文字為「確認送出」，但擷取中未顯示送出後的成功或錯誤回饋畫面（資料缺口）', '未觀察到提交後的回應頁', '必填欄位沒有標示'] }] });
  assert.deepEqual(out.forms.find((f) => f.pageId === 'b').issues, ['必填欄位沒有標示']);
  assert.equal(out.unverified.length, 2);
  assert.ok(!out.unverified.some((t) => /unverified/i.test(t)));
  assert.equal(classify('https://www.mr-wish.com/load_page/get_menu_page'), 'listing');
  assert.equal(classify('https://www.mr-wish.com/load_page/get_address_list/all'), 'listing');
  assert.equal(classify('https://www.mr-wish.com/load_page/about_navi_page/1/10'), 'about');
  assert.equal(classify('https://a.com/tours/japan-5d'), 'detail', '既有規則優先');
});


test('截圖分析：一次看全部截圖、引用檢查、我方建議排序、結果寫成 compare／optimize／master 與報告', async () => {
  const img = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#fff' } }).png().toBuffer();
  const store = memoryStore({ project: { id: 'p1', name: '流程比較', settings: { mode: 'shots', brief: '比較兩種報名流程哪個比較順', budgetUsd: 2, devices: ['desktop'], focus: ['function'] } },
    sites: [{ id: 'a', name: '方案 A', is_own: true, status: 'pending', pages_done: 0, url: 'shots://a' }, { id: 'b', name: '方案 B', is_own: false, status: 'pending', pages_done: 0, url: 'shots://b' }] });
  const mp = (id, site, step) => ({ id, site_id: site, project_id: 'p1', url: `manual://${id}`, path: '/（手動上傳）', title: `${site} 步驟 ${step}`, category: 'other', depth: 1, source: 'manual', status: 'done', shots: { desktop: `${id}.png` }, meta: { manual: true, step, note: `步驟 ${step}` } });
  store.db.pages = [mp('a2', 'a', 2), mp('a1', 'a', 1), mp('b1', 'b', 1)];
  store.db.blobs = { 'a1.png': img, 'a2.png': img, 'b1.png': img };
  const calls = [];
  const call = async (args) => {
    calls.push(args);
    return { usage: { input: 9000, cached: 0, output: 2000 }, output: {
      summary: '方案 B 少一個步驟，T1 需要先登入。', keyPoints: ['B 步驟較少'],
      rows: [{ topic: '步驟數', takeaway: 'B 較少', cells: [{ target: 'T1', verdict: 'lag', pros: [], cons: ['多一步登入', '送出後畫面無法確認'], shots: ['I1', 'I2'] }, { target: 'T2', verdict: 'lead', pros: ['一頁完成'], cons: [], shots: ['I3'] }] },
        { topic: '假引用', takeaway: 'x', cells: [{ target: 'T1', verdict: 'lead', pros: ['好'], cons: [], shots: ['I3'] }, { target: 'T2', verdict: 'lag', pros: [], cons: ['差'], shots: ['I9'] }] }],
      perTarget: [{ target: 'T1', strengths: [{ text: '欄位清楚', shots: ['I1'] }], weaknesses: [{ text: '先登入', shots: ['I2'] }] }],
      recommendations: [
        { area: '功能', title: '取消強制登入', current: '報名前要先登入', competitor: 'B 不需登入', gap: '多一步', solution: '改為訪客報名', metric: '報名完成率', impact: '高', cost: '中', ownShots: ['I2'], compShots: ['I3'] },
        { area: '功能', title: '假設', current: '如果欄位太多', competitor: null, gap: 'x', solution: 'x', metric: 'x', impact: '高', cost: '低', ownShots: ['I1'], compShots: [] },
      ],
      unverified: [{ target: 'T2', text: 'unverified: 付款畫面無法確認' }], dataGaps: [],
    } };
  };
  const out = await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 2, models, callModel: call, log: () => {} });
  assert.equal(calls.length, 1); assert.equal(calls[0].name, 'compare'); assert.equal(calls[0].model, 'gpt-5.5');
  const content = calls[0].input[0].content;
  assert.match(content[0].text, /分析需求：比較兩種報名流程哪個比較順/);
  assert.equal(content.filter((c) => c.type === 'input_image').length, 3, '3 張截圖（高度不到一段）');
  assert.match(content.map((c) => c.text || '').join(''), /\[截圖 I1\] 對象 T1（方案 A）・步驟 1/, '依步驟排序');
  const R = (agent) => store.db.results.find((r) => r.agent === agent && !r.site_id)?.data;
  const cmp = R('compare');
  assert.equal(cmp.rows.length, 1, '引用其他對象截圖的列剔除');
  assert.deepEqual(cmp.rows[0].cells.a.cons, ['多一步登入']);
  assert.deepEqual(cmp.rows[0].cells.a.evidence.map((e) => e.pageId), ['a1', 'a2']);
  assert.equal(cmp.summary, '方案 B 少一個步驟，方案 A 需要先登入。');
  assert.ok(cmp.unverified.a.some((t) => /送出後畫面/.test(t))); assert.deepEqual(cmp.unverified.b, ['付款畫面無法確認']);
  const opt = R('optimize');
  assert.equal(opt.items.length, 1); assert.equal(opt.rejected, 1);
  assert.equal(opt.items[0].priority, 'P0'); assert.match(opt.items[0].basis, /可信度高（我方 1 張、競品 1 張截圖）/);
  assert.equal(R('master').summary, cmp.summary);
  assert.equal(store.db.reports[0].site_count, 2); assert.ok(out.anyDone);
  assert.equal(store.db.agentRuns.length, 1); assert.equal(store.db.agentRuns[0].agent, 'compare');
});

test('產業辨識：我方沒有統編 → Master 從候選清單推薦；有統編 → 稅籍登記；結果寫在 master.industries', async () => {
  const cands = [{ code: '79', name: '旅行及相關服務業' }, { code: '56', name: '餐飲業' }];
  // 1. 沒有統編：Master 輸入附候選清單，推薦經程式驗證
  const store = await mkProjectStore();
  store.industryCandidates = async () => cands;
  store.htmlPagesOf = async () => [];
  const call = router();
  const base = call;
  const withPick = async (args) => { const r = await base(args); if (args.name === 'master') r.output = { ...r.output, industries: [{ code: '79', reason: '販售旅遊行程' }, { code: 'xx', reason: '自創' }] }; return r; };
  await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 2, models, callModel: withPick, log: () => {} });
  assert.ok(call.calls.find((c) => c.name === 'master').input[0].content[0].text.includes('產業候選清單'));
  const m = store.db.results.find((r) => r.agent === 'master').data;
  assert.equal(m.summary, '總結');
  assert.equal(m.industryPicks, undefined);
  assert.deepEqual(m.industries.suggested, [{ code: '79', name: '旅行及相關服務業', source: 'ai', reason: '販售旅遊行程' }]);

  // 2. 我方有統編且稅籍查得到：Master 不附清單，建議為登記行業
  const s2 = await mkProjectStore();
  s2.industryCandidates = async () => cands;
  s2.db.blobs.h = Buffer.from('<footer>統一編號：22099131</footer>');
  s2.htmlPagesOf = async () => [{ id: 'a1', site_id: 'a', path: '/', depth: 0, status: 'done', html_path: 'h' }];
  const c2 = router();
  const csv = ['營業地址,統一編號,總機構統一編號,營業人名稱,資本額,設立日期,組織別名稱,使用統一發票,行業代號,名稱', '臺北市,22099131,,甲,1,1,公司,Y,561111,餐館'];
  await runAnalysis({ store: s2, project: s2.db.project, runNo: 1, budgetUsd: 2, models, callModel: c2, log: () => {}, industryLines: () => (async function* () { yield* csv; })() });
  assert.ok(!c2.calls.find((c) => c.name === 'master').input[0].content[0].text.includes('產業候選清單'));
  const m2 = s2.db.results.find((r) => r.agent === 'master').data;
  assert.deepEqual(m2.industries.suggested, [{ code: '56', name: '餐飲業', source: 'registry' }]);
  assert.deepEqual(m2.industries.sites.find((x) => x.siteId === 'a'), { siteId: 'a', ban: '22099131', codes: [{ code: '561111', name: '餐館' }] });
});

test('產業辨識：Master 資料不足略過時，仍保存稅籍登記結果', async () => {
  const store = await mkProjectStore();
  store.industryCandidates = async () => [{ code: '56', name: '餐飲業' }];
  store.db.blobs.h = Buffer.from('<p>統編：22099131</p>');
  store.htmlPagesOf = async () => [{ id: 'a1', site_id: 'a', path: '/', depth: 0, status: 'done', html_path: 'h' }];
  const csv = ['營業地址,統一編號,總機構統一編號,營業人名稱,資本額,設立日期,組織別名稱,使用統一發票,行業代號,名稱', '臺北市,22099131,,甲,1,1,公司,Y,561111,餐館'];
  await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 2, models, callModel: async (args) => { if (['compare', 'optimize'].includes(args.name)) throw Object.assign(new Error('boom'), { status: 400 }); return router()(args); }, log: () => {}, industryLines: () => (async function* () { yield* csv; })() });
  const m = store.db.results.find((r) => r.agent === 'master').data;
  assert.equal(m.insufficient, true);
  assert.deepEqual(m.industries.suggested, [{ code: '56', name: '餐飲業', source: 'registry' }]);
});

test('模型單價：gpt-5-mini 停用後的預設快速模型有單價', async () => {
  const { DEFAULT_PRICING } = await import('../src/agents/pricing.js');
  assert.deepEqual(DEFAULT_PRICING['gpt-6.1-terra'], { input: 1, cached: 0.05, output: 5 });
});

// ── 市場洞察（第四階段） ──
const mkInd = (code, name, extra = {}) => ({
  code, name,
  overview: { hasData: true, period: { from: '2025-11', to: '2026-10', months: 12 }, latestMonth: '2026-10', amount: 501200000000, invoices: 3200000000, avgPerInvoice: 156.6, yoyPeriod: 0.148, yoyMonth: 0.102, carrierShare: 0.4123, businesses: { count: 160321, statDate: '2026-12-01' } },
  byCity: { rows: [{ city: '臺北市', share: 0.2, yoy: 0.05 }, { city: '新北市', share: 0.15, yoy: 0.21 }, { city: '臺中市', share: 0.1, yoy: null }] },
  seasonality: { completeYears: [2023, 2024, 2025], index: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, index: [1.2, 0.9, 1.0, 1.0, 1.0, 1.0, 1.1, 1.15, 0.95, 0.9, 0.85, 0.95][i] })) },
  ...extra,
});

test('市場洞察：市場指標由程式計算；沒有指標依據、自行寫數字的建議剔除；依據強度、我方現況、低估提醒由程式標示', async () => {
  const { buildMarketMetrics, buildMarketSpec } = await import('../src/agents/market.js');
  const industries = [mkInd('56', '餐飲業'), mkInd('79', '旅行及相關服務業', { overview: { hasData: false } })];
  const metrics = buildMarketMetrics(industries);
  assert.ok(metrics.every((m) => m.code === '56'), '沒有資料的產業不產生指標');
  const by = Object.fromEntries(metrics.map((m) => [m.key, m]));
  assert.equal(by.amount.text, 'NT$5012 億'); assert.equal(by.yoyPeriod.text, '+14.8%'); assert.equal(by.carrierShare.text, '41.2%');
  assert.equal(by.peak.text, '1 月（指數 1.20）、8 月（指數 1.15）'); assert.equal(by.low.text, '11 月（指數 0.85）、10 月（指數 0.90）');
  assert.equal(by.fastestCity.text, '新北市 +21.0%'); assert.equal(by.businesses.text, '160,321 家');
  const F = buildFacts({ sites, results: siteResults, pagesById });
  const gap = F.facts.find((f) => f.kind === 'gap'); const compFeat = F.facts.find((f) => f.kind === 'feature' && f.siteId === 'b');
  const spec = buildMarketSpec({ project: { name: 'p' }, sites, facts: F, industries, metrics, pagesById, model: 'gpt-5.5' });
  const text = spec.input[0].content[0].text;
  assert.match(text, /D1｜餐飲業｜消費金額（近 12 個月）｜NT\$5012 億/); assert.match(text, /旅行業多數交易以代收轉付收據開立/);
  const D = (k) => by[k].id;
  const sug = (x) => ({ feature: '加入線上付款', marketFinding: '餐飲消費持續成長', metrics: [D('yoyPeriod')], competitorFacts: [], ownFacts: [], ownStatus: '未發現', actionId: '', reason: 'r', priority: 'P1', ...x });
  const out = spec.postProcess({ summary: '市場成長，建議補上線上付款', opportunities: [{ title: '載具普及', detail: 'd', metrics: [D('carrierShare')], facts: [compFeat.id] }, { title: '無依據', detail: 'd', metrics: ['D99'], facts: [] }],
    hypotheses: [{ text: '旺季可推套餐', metrics: [D('peak')], validation: '旺季訂單' }],
    suggestions: [
      sug({ metrics: [D('yoyPeriod'), D('amount')], competitorFacts: [compFeat.id], ownFacts: [gap.id], priority: 'P0' }),
      sug({ feature: '無指標', metrics: [] }),
      sug({ feature: '自己寫數字', marketFinding: '年增 30%' }),
      sug({ feature: '引用指標的數字可以', marketFinding: '年增 14.8%', priority: 'P0' }),
      sug({ feature: '第三條 P0', ownStatus: '已有', priority: 'P0' }),
      sug({ feature: '編號連接詞', marketFinding: `${D('peak')} 與 ${D('low')} 顯示季節差異。`, metrics: [D('peak'), D('low')], priority: 'P2' }),
    ], toVerify: ['確認外送平台占比'] });
  assert.deepEqual(out.suggestions.map((s) => s.feature), ['加入線上付款', '引用指標的數字可以', '第三條 P0', '編號連接詞']);
  assert.equal(out.suggestions[3].marketFinding, '數據顯示季節差異。', '移除編號與連接詞，補上主詞');
  assert.equal(out._dropped, 2); assert.equal(out.rejected, 1);
  const [s1, s2, s3] = out.suggestions;
  // 只有 1 個競品、類型「其他」與指標無關 → 由強降為中
  assert.equal(s1.strength, '弱'); assert.deepEqual(s1.strengthReasons, ['只有 1 個競品採用', '引用的市場指標與「其他」關聯低']); // 只有整體產業指標（年增率、金額）→ 弱
  assert.deepEqual(s1.competitorRef.sites, ['競品B']); assert.equal(s1.ownStatus, '未發現');
  assert.deepEqual(s1.metrics.map((m) => m.text), ['+14.8%', 'NT$5012 億'], '數字由資料庫帶入');
  assert.equal(s2.strength, '弱'); assert.equal(s2.priority, 'P0'); // 本來就是弱，不再往下降
  assert.equal(s3.priority, 'P1', 'P0 最多 2 條'); assert.equal(s3.ownStatus, '無法判斷', '已有但沒有我方依據');
  assert.deepEqual(out.opportunities.map((o) => o.title), ['載具普及']); assert.deepEqual(out.opportunities[0].sites, ['競品B']);
  assert.equal(out.hypotheses[0].kind, 'hypothesis'); assert.equal(out.metrics[0].kind, 'fact');
  assert.equal(out.warnings.length, 1); assert.deepEqual(out.industryCodes, ['56', '79']);
  // 沒有我方網站：ownStatus 不判斷
  const mspec = buildMarketSpec({ project: { name: 'p' }, sites: sites.map((x) => ({ ...x, is_own: false })), facts: buildFacts({ sites: sites.map((x) => ({ ...x, is_own: false })), results: siteResults, pagesById }), industries, metrics, pagesById, model: 'm' });
  assert.equal(mspec.postProcess({ summary: 's', opportunities: [], hypotheses: [], suggestions: [sug({})], toVerify: [] }).suggestions[0].ownStatus, null);
  // 既有改善建議（A 編號）：對應時沿用該項目的優先級、不保留理由；無效編號視為新建議；新建議才計入 P0 上限
  const actions = [{ id: 'o1', priority: 'P2', title: '加入線上付款' }, { id: 'o2', priority: 'P0', title: '首屏搜尋' }];
  const aspec = buildMarketSpec({ project: { name: 'p' }, sites, facts: F, industries, metrics, pagesById, model: 'm', actions });
  assert.match(aspec.input[0].content[0].text, /A1｜P2｜加入線上付款\nA2｜P0｜首屏搜尋/);
  const mappedOut = aspec.postProcess({ summary: 's', opportunities: [], hypotheses: [], toVerify: [], suggestions: [
    sug({ actionId: 'a1', priority: 'P0', reason: '不保留', type: '線上交易', metrics: [D('carrierShare')] }), sug({ feature: '新建議', actionId: 'A9', priority: 'P0' }), sug({ feature: '新建議二', priority: 'P0' }), sug({ feature: '新建議三', priority: 'P0' }),
    sug({ feature: '首屏搜尋', actionId: 'A2', type: '加盟／招募', metrics: [D('businesses'), D('yoyPeriod')] })] }); // 只以整體產業指標背書 → 不採用
  assert.equal(mappedOut.weakLinks, 1);
  const mapped = mappedOut.suggestions;
  assert.ok(!mapped.some((x) => x.feature === '首屏搜尋'));
  const one = mapped.find((x) => x.feature === '加入線上付款');
  assert.deepEqual([one.actionId, one.actionTitle, one.priority, one.reason], ['o1', '加入線上付款', 'P2', '']);
  assert.equal(mapped.find((x) => x.feature === '新建議').actionId, null);
  assert.deepEqual(mapped.filter((x) => !x.actionId).map((x) => x.priority).sort(), ['P0', 'P0', 'P1']);
  assert.match(buildMarketSpec({ project: { name: 'p' }, sites, facts: F, industries, metrics, pagesById, model: 'm' }).input[0].content[0].text, /既有改善建議：無/);
  // 編號移除後殘留的引導詞一併清掉
  const leftover = aspec.postProcess({ summary: 's', opportunities: [], hypotheses: [], toVerify: [], suggestions: [sug({ feature: '門市', type: '門市／地區', metrics: [D('topCities')], marketFinding: `依據 ${D('topCities')}，消費集中於主要縣市。` })] }).suggestions[0];
  assert.equal(leftover.marketFinding, '消費集中於主要縣市。');
  const verb = aspec.postProcess({ summary: 's', opportunities: [], hypotheses: [], toVerify: [], suggestions: [sug({ feature: '門市', type: '門市／地區', metrics: [D('topCities')], marketFinding: `${D('topCities')} 顯示消費集中於主要縣市` })] }).suggestions[0];
  assert.equal(verb.marketFinding, '數據顯示消費集中於主要縣市', '移除編號後只剩動詞開頭：補上主詞');
  // 類型不適用（加盟／招募）：即使引用特定指標也不對應既有項目
  const fr = aspec.postProcess({ summary: 's', opportunities: [], hypotheses: [], toVerify: [], suggestions: [sug({ feature: '加盟', actionId: 'A1', type: '加盟／招募', metrics: [D('fastestCity')] }), sug({ feature: '首屏付款', actionId: 'A2', type: '線上交易', metrics: [D('carrierShare')] })] });
  assert.equal(fr.weakLinks, 1); assert.deepEqual(fr.suggestions.map((x) => [x.feature, x.actionId]), [['首屏付款', 'o2']]);
  // 指標不能推論的內容：縣市分布（商家所在地）不推論目的地；載具占比只支持付款類；整條沒有可用指標時不採用
  const mis = aspec.postProcess({ summary: 's', toVerify: [],
    opportunities: [{ title: '強化目的地搜尋', detail: '交易集中於主要縣市', metrics: [D('topCities')], facts: [] }, { title: '門市據點', detail: '交易集中', metrics: [D('topCities'), D('peak')], facts: [] }],
    hypotheses: [{ text: '成長縣市是熱門目的地', metrics: [D('fastestCity')], validation: 'v' }],
    suggestions: [sug({ feature: '新增目的地捷徑', type: '門市／地區', metrics: [D('topCities')] }), sug({ feature: '優化詢問表單', type: '線上交易', metrics: [D('carrierShare')] }),
      sug({ feature: '成長地區推薦', actionId: 'A9', type: '門市／地區', metrics: [D('fastestCity'), D('peak')], marketFinding: '前往人數增加' })] });
  assert.deepEqual(mis.opportunities.map((o) => o.title), ['門市據點']);
  assert.deepEqual(mis.hypotheses, []);
  assert.deepEqual(mis.suggestions.map((x) => [x.feature, x.metrics.map((m) => m.id)]), [['成長地區推薦', [D('peak')]]]);
  assert.equal(mis.misused, 5);
  // 2 個競品採用＋引用與類型相關的指標 → 強（沒有降級原因）
  const mF = buildFacts({ sites: sites.map((x) => ({ ...x, is_own: false })), results: siteResults, pagesById });
  const twoComp = mF.facts.filter((f) => f.kind === 'feature' && f.feature === '站內搜尋').map((f) => f.id);
  assert.equal(twoComp.length, 2);
  const strong = mspec.postProcess({ summary: 's', opportunities: [], hypotheses: [], suggestions: [sug({ type: '線上交易', metrics: [D('carrierShare'), D('yoyPeriod')], competitorFacts: twoComp })], toVerify: [] }).suggestions[0];
  assert.equal(strong.strength, '強'); assert.deepEqual(strong.strengthReasons, []); assert.equal(strong.type, '線上交易');
  // 季節差異小：指標標示；季節活動建議降一級、P0 改 P1
  const flat = mkInd('56', '餐飲業', { seasonality: { completeYears: [2024, 2025], index: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, index: [1.09, 0.92, 0.93, 1, 1, 1, 1, 1.09, 1, 1, 1, 1][i] })) } });
  const fm = buildMarketMetrics([flat]);
  const peak = fm.find((m) => m.key === 'peak');
  assert.match(peak.text, /・季節差異小（最高與最低相差 0\.17）$/); assert.ok(peak.weak && fm.find((m) => m.key === 'low').weak);
  const fspec = buildMarketSpec({ project: { name: 'p' }, sites: sites.map((x) => ({ ...x, is_own: false })), facts: mF, industries: [flat], metrics: fm, pagesById, model: 'm' });
  assert.match(fspec.input[0].content[0].text, /季節差異小/);
  const season = fspec.postProcess({ summary: 's', opportunities: [], hypotheses: [], suggestions: [sug({ type: '季節活動', metrics: [peak.id, fm.find((m) => m.key === 'low').id], competitorFacts: twoComp, priority: 'P0' })], toVerify: [] }).suggestions[0];
  assert.equal(season.strength, '中'); assert.deepEqual(season.strengthReasons, ['季節差異小']); assert.equal(season.priority, 'P1');
  // 資料不足
  assert.equal(buildMarketSpec({ project: {}, sites, facts: F, industries: [], metrics: [], pagesById, model: 'm' }).insufficient, '尚未確認產業');
  assert.match(buildMarketSpec({ project: {}, sites, facts: F, industries: [industries[1]], metrics: [], pagesById, model: 'm' }).insufficient, /沒有電子發票/);
});

const marketRouter = (base, { fail = false } = {}) => {
  const fn = async (args) => {
    if (args.name !== 'market') return base(args);
    base.calls.push(args);
    if (fail) throw Object.assign(new Error('boom'), { status: 400 });
    const yoy = args.input[0].content[0].text.match(/(D\d+)｜餐飲業｜近 12 個月年增率/)[1];
    return { output: { summary: '餐飲市場成長', opportunities: [], hypotheses: [], suggestions: [{ feature: '補上線上付款', marketFinding: '市場成長', metrics: [yoy], competitorFacts: [], ownFacts: [], ownStatus: '未發現', actionId: '', reason: 'r', priority: 'P1' }], toVerify: [] }, usage: { input: 3000, cached: 0, output: 800 } };
  };
  fn.calls = base.calls; return fn;
};

test('市場洞察：完整分析時已確認產業才執行；只執行市場洞察的任務沿用其他結果、費用累計、更新報告', async () => {
  const store = await mkProjectStore();
  const asked = [];
  store.marketMetrics = async (codes) => { asked.push(codes); return codes.map((c) => mkInd(c, '餐飲業')); };
  // 未確認產業：不執行
  let call = marketRouter(router());
  await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 2, models, callModel: call, log: () => {} });
  assert.ok(!call.calls.some((c) => c.name === 'market')); assert.equal(asked.length, 0);
  const firstCost = store.db.reports[0].cost_usd;
  const before = JSON.stringify(store.db.results.filter((r) => !['market', 'report', 'positioning', 'pricing'].includes(r.agent)));
  // 確認產業後只執行市場洞察
  store.db.project.industries = { codes: ['56'] };
  call = marketRouter(router());
  const r = await processAnalyzeJob({ id: 'j3', project_id: 'p1', run_no: 1, payload: { budgetUsd: 2, agents: ['market'] } }, { store, models, callModel: call, log: () => {}, touchMs: 10_000 });
  assert.equal(r.status, 'done');
  assert.deepEqual(call.calls.map((c) => c.name), ['market', 'report'], '市場洞察更新後報告一併更新'); assert.deepEqual(asked, [['56']]);
  assert.equal(JSON.stringify(store.db.results.filter((x) => !['market', 'report', 'positioning', 'pricing'].includes(x.agent))), before, '其他結果不變（定位隨市場洞察一併更新）');
  assert.ok(store.db.results.some((x) => x.agent === 'positioning'), '定位一併更新');
  const m = store.db.results.find((x) => x.agent === 'market').data;
  assert.equal(m.suggestions[0].metrics[0].text, '+14.8%'); assert.equal(m.model, 'gpt-5.5');
  assert.equal(store.db.reports.length, 1); assert.equal(store.db.reports[0].summary, '總結');
  assert.ok(store.db.reports[0].cost_usd > firstCost, '報告費用含之前的費用');
  assert.equal(store.db.agentRuns.filter((x) => x.agent === 'market').length, 1);
  // 市場洞察失敗：任務回報失敗（其他結果與報告保留）
  store.db.results.find((x) => x.agent === 'market').data._fp = 'old'; // 輸入相同會沿用快取；模擬輸入有變
  const r2 = await processAnalyzeJob({ id: 'j4', project_id: 'p1', run_no: 1, payload: { budgetUsd: 2, agents: ['market'] } }, { store, models, callModel: marketRouter(router(), { fail: true }), log: () => {}, touchMs: 10_000 });
  assert.equal(r2.status, 'failed'); assert.ok(store.db.reports.length === 1);
  // 新一次完整分析：已確認產業時自動執行
  call = marketRouter(router());
  await runAnalysis({ store, project: store.db.project, runNo: 2, budgetUsd: 2, models, callModel: call, log: () => {} });
  assert.deepEqual(call.calls.slice(-2).map((c) => c.name), ['market', 'report']);
  assert.ok(store.db.results.some((x) => x.agent === 'market' && x.run_no === 2));
});

// ── 單站分析快取（RAG 第 1 階段） ──
const memCache = () => {
  const rows = [];
  return { rows, get: async (o, a, m, f) => rows.find((r) => r.origin === o && r.agent === a && r.model === m && r.fingerprint === f && Date.parse(r.expires_at) > Date.now()) || null,
    hit: async (id, hits) => { const r = rows.find((x) => x.id === id); r.hits = hits + 1; }, put: async (row) => { const i = rows.findIndex((r) => r.origin === row.origin && r.agent === row.agent && r.model === row.model && r.fingerprint === row.fingerprint); const v = { id: `c${rows.length + 1}`, ...row }; if (i >= 0) rows[i] = v; else rows.push(v); },
    cleanup: async () => {} };
};
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const cacheStore = async ({ pid, base, cache, text = '內容' }) => {
  const store = memoryStore({ project: { id: pid, name: `專案${pid}`, description: `說明 ${pid}`, settings: { devices: ['desktop'], focus: ['function'], budgetUsd: 2 } },
    sites: [{ id: `${pid}-a`, name: '我方', is_own: true, origin: 'https://www.a.example', pages_done: 2, status: 'done' }, { id: `${pid}-b`, name: '競品B', is_own: false, origin: 'https://b.example', pages_done: 2, status: 'done' }] });
  const img = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  store.db.blobs = { d: img };
  store.db.pages = [['a', '/', 0], ['a', '/tours', 1], ['b', '/', 0], ['b', '/tours', 1]].map(([s, path, depth], i) => ({ id: uid(base + i), site_id: `${pid}-${s}`, url: `https://${s}.example${path}`, path, title: `${s}${path} ${text}`, depth, category: depth ? 'listing' : 'home', status: 'done', shots: { desktop: 'd' }, meta: {}, text_excerpt: `${s} ${text}` }));
  store.siteCache = cache; store.projectName = async (id) => `專案${id}`;
  return store;
};
const cacheModel = () => {
  const calls = [];
  const fn = async (args) => {
    calls.push(args);
    const ids = [...(args.input?.[0]?.content || []).map((c) => c.text || '').join('\n').matchAll(/pageId[:=] ?([0-9a-f-]{36})/g)].map((m) => m[1]);
    const out = {
      research: () => ({ summary: 's', audience: null, sections: [], findings: [{ title: '導覽清楚', detail: 'd', evidence: [{ pageId: ids[0] }, { pageId: ids[1] }] }], dataGaps: [] }),
      function: () => ({ summary: 's', features: [{ name: '線上付款', value: 'yes', detail: 'd', evidence: [{ pageId: ids[0] }] }], flows: [], formIssues: [], dataGaps: [] }),
      compare: () => ({ summary: '比較', rows: [], perSite: [], dataGaps: [] }), optimize: () => ({ items: [], dataGaps: [] }), master: () => ({ summary: '總結', keyPoints: [] }),
      flowplan: () => ({ summary: 's', principles: [], features: [], flows: [] }),
    }[args.name]();
    return { output: out, usage: { input: 1000, cached: 0, output: 200 } };
  };
  fn.calls = calls; return fn;
};

test('單站分析快取：同網站內容未變時跨專案沿用、pageId 換成新專案頁面、費用 0；內容變更或不使用快取時重新分析', async () => {
  const { remapPages, originKey } = await import('../src/cache.js');
  assert.equal(originKey({ origin: 'https://WWW.A.example/x' }), 'a.example');
  // remap：依據物件的頁面不存在 → 移除；流程步驟保留、pageId 改 null；字串陣列移除
  const r = remapPages({ ev: [{ pageId: 'o1', device: 'desktop' }, { pageId: 'o2' }], steps: [{ label: 's', pageId: 'o2' }], ids: ['o1', 'o2'], keep: 'x' }, { o1: '/', o2: '/gone' }, [{ id: 'n1', path: '/', status: 'done' }]);
  assert.deepEqual(r.data, { ev: [{ pageId: 'n1', device: 'desktop' }], steps: [{ label: 's', pageId: null }], ids: ['n1'], keep: 'x' }); assert.equal(r.dropped, 2);

  const cache = memCache();
  const s1 = await cacheStore({ pid: 'p1', base: 1, cache });
  const c1 = cacheModel();
  await processAnalyzeJob({ id: 'j1', project_id: 'p1', run_no: 1, payload: { budgetUsd: 2 } }, { store: s1, models, callModel: c1, log: () => {}, touchMs: 10_000 });
  assert.equal(c1.calls.filter((c) => ['research', 'function'].includes(c.name)).length, 4);
  assert.equal(cache.rows.length, 4); assert.deepEqual([...new Set(cache.rows.map((x) => x.origin))].sort(), ['a.example', 'b.example']);
  assert.deepEqual(Object.values(cache.rows.find((x) => x.agent === 'research' && x.origin === 'a.example').page_paths).sort(), ['/', '/tours']);

  // 另一個專案、同網站、同內容（頁面 id 不同）→ 沿用，不呼叫模型
  const s2 = await cacheStore({ pid: 'p2', base: 11, cache });
  const c2 = cacheModel();
  await processAnalyzeJob({ id: 'j2', project_id: 'p2', run_no: 1, payload: { budgetUsd: 2 } }, { store: s2, models, callModel: c2, log: () => {}, touchMs: 10_000 });
  assert.deepEqual(c2.calls.map((c) => c.name).filter((n) => ['research', 'function'].includes(n)), []);
  const res = s2.db.results.find((x) => x.agent === 'research' && x.site_id === 'p2-a').data;
  assert.deepEqual(res.findings[0].evidence.map((e) => e.pageId), [uid(11), uid(12)], 'pageId 換成新專案');
  const run = s2.db.agentRuns.find((x) => x.agent === 'research' && x.site_id === 'p2-a');
  assert.equal(run.status, 'done'); assert.equal(run.cost_usd, 0); assert.match(run.note, /^沿用快取（來源：專案p1第 1 次分析）$/);
  assert.equal(cache.rows.find((x) => x.agent === 'research' && x.origin === 'a.example').hits, 1);
  assert.ok(c2.calls.some((c) => c.name === 'compare'), '跨網站分析照常執行');

  // 內容變更 → 重新分析
  const s3 = await cacheStore({ pid: 'p3', base: 21, cache, text: '改版後內容' });
  const c3 = cacheModel();
  await processAnalyzeJob({ id: 'j3', project_id: 'p3', run_no: 1, payload: { budgetUsd: 2 } }, { store: s3, models, callModel: c3, log: () => {}, touchMs: 10_000 });
  assert.equal(c3.calls.filter((c) => ['research', 'function'].includes(c.name)).length, 4);
  // 不使用快取 → 重新分析
  const s4 = await cacheStore({ pid: 'p4', base: 31, cache });
  const c4 = cacheModel();
  await processAnalyzeJob({ id: 'j4', project_id: 'p4', run_no: 1, payload: { budgetUsd: 2, noCache: true } }, { store: s4, models, callModel: c4, log: () => {}, touchMs: 10_000 });
  assert.equal(c4.calls.filter((c) => ['research', 'function'].includes(c.name)).length, 4);
  // 測試模式不使用快取
  const s5 = await cacheStore({ pid: 'p5', base: 41, cache });
  const c5 = cacheModel();
  await runTestMode({ store: s5, projectId: 'p5', agents: ['research'], budgetUsd: 2, models, callModel: c5, log: () => {} });
  assert.equal(c5.calls.filter((c) => c.name === 'research').length, 2);
});

test('重要功能：比較 Agent 依產業挑 10 項；只接受功能清單內的名稱、去重，不足時以預設核心功能補足，太少則不採用', () => {
  const F = buildFacts({ sites, results: siteResults, pagesById });
  const spec = buildCompareSpec({ project: { name: 'P' }, sites, facts: F, pagesById, model: 'gpt-5.5', industry: '餐飲業' });
  const text = spec.input[0].content[0].text;
  assert.match(text, /產業：餐飲業/); assert.match(text, /功能清單（挑選重要功能用）：站內搜尋、篩選與排序/);
  assert.match(spec.instructions, /不要依各網站目前有沒有這個功能來挑/);
  const base = { summary: 's', rows: [], perSite: [], dataGaps: [] };
  const kf = (names) => names.map((feature) => ({ feature, reason: `${feature}理由` }));
  const ai = ['客服電話／門市資訊', '最新消息／公告', '優惠／促銷', '詢問／聯絡表單', '價格資訊', '商品／服務詳情'];
  const out = spec.postProcess({ ...base, keyFeatures: kf([...ai, '價格資訊', '不存在的功能']) });
  assert.equal(out.keyFeatures.basis, '餐飲業');
  assert.equal(out.keyFeatures.items.length, 10);
  assert.deepEqual(out.keyFeatures.items.slice(0, 6).map((x) => x.feature), ai, '依 AI 順序、去重、剔除清單外名稱');
  assert.deepEqual(out.keyFeatures.items.slice(6).map((x) => [x.feature, x.source]), [['站內搜尋', 'default'], ['篩選與排序', 'default'], ['線上購買／預訂', 'default'], ['線上付款', 'default']]);
  assert.equal(out.keyFeatures.items[0].reason, '客服電話／門市資訊理由');
  assert.equal(spec.postProcess({ ...base, keyFeatures: kf(ai.slice(0, 4)) }).keyFeatures, null, '少於 5 項不採用');
  assert.equal(spec.postProcess(base).keyFeatures, null);
  // 沒有確認產業：依專案說明與網站內容判斷
  assert.match(buildCompareSpec({ project: { name: 'P' }, sites, facts: F, pagesById, model: 'm' }).input[0].content[0].text, /產業：未確認（依專案說明與網站內容判斷）/);
});



test('市場洞察：人口指標（戶政司）接在市場指標之後；人口不可說成需求或推論競品客群；客群／年齡類可引用年齡結構', async () => {
  const { buildMarketMetrics, buildPopulationMetrics, buildMarketSpec, misusedMetric } = await import('../src/agents/market.js');
  const pop = {
    all: { hasData: true, statMonth: '2026-11', totals: { total: 23197511, target: 23197511, targetPrev: 23306085 },
      counties: [{ county: '新北市', total: 4031966, ofNation: 0.1738, yoy: -0.002 }, { county: '臺中市', total: 2866478, ofNation: 0.1236, yoy: 0.004 }, { county: '高雄市', total: 2702714, ofNation: 0.1165, yoy: -0.006 }, { county: '連江縣', total: 14000, ofNation: 0.0006, yoy: 0.05 }],
      bands: [{ band: 0, male: 50, female: 50 }, { band: 20, male: 100, female: 100 }, { band: 45, male: 150, female: 150 }, { band: 70, male: 100, female: 100 }] },
    old: { hasData: true, totals: { total: 23197511, target: 4843000, targetPrev: 4700000 }, counties: [{ county: '嘉義縣', share: 0.25 }, { county: '臺北市', share: 0.25 }, { county: '新北市', share: 0.2 }, { county: '桃園市', share: 0.17 }] },
  };
  const base = buildMarketMetrics([mkInd('79', '旅行及相關服務業')]);
  const pm = buildPopulationMetrics(pop, base.length);
  assert.equal(pm[0].id, `D${base.length + 1}`);
  const by = Object.fromEntries(pm.map((m) => [m.key, m]));
  assert.equal(by.popTotal.text, '2,320 萬人（比去年同月 -0.5%）');
  assert.equal(by.popTopCounties.text, '新北市 17.4%、臺中市 12.4%、高雄市 11.7%');
  assert.equal(by.popGrowthCounty.text, '臺中市 +0.4%', '10 萬人以下的縣市不列為成長最快');
  assert.equal(by.popAgeMix.text, '0–19 歲 12.5%、20–39 歲 25.0%、40–64 歲 37.5%、65 歲以上 25.0%');
  assert.equal(by.popAging.text, '484 萬人，占 20.9%，比去年同月 +3.0%');
  assert.equal(by.popOldTopCounties.text, '嘉義縣 25.0%、臺北市 25.0%、新北市 20.0%');
  assert.ok(pm.every((m) => m.industry === '全國人口' && m.period === '2026-11'));
  assert.deepEqual(buildPopulationMetrics(null), []);
  // 誤用：人口不能說成需求、購買力，不能推論競品客群
  assert.ok(misusedMetric(by.popTopCounties, '新北市需求高'));
  assert.ok(misusedMetric(by.popAgeMix, '競品客群以高齡為主'));
  assert.ok(!misusedMetric(by.popAging, '高齡人口增加，可加強長輩友善行程資訊'));
  // 建議：客群／年齡類引用年齡結構可通過；來源標示戶政司
  const F = buildFacts({ sites, results: siteResults, pagesById });
  const metrics = [...base, ...pm];
  const spec = buildMarketSpec({ project: { name: 'p' }, sites, facts: F, industries: [mkInd('79', '旅行及相關服務業')], metrics, pagesById, model: 'm' });
  assert.match(spec.input[0].content[0].text, new RegExp(`${by.popAging.id}｜全國人口｜65 歲以上人口（全國）｜484 萬人`));
  assert.match(spec.instructions, /人口指標（內政部戶政司，戶籍地）/);
  const out = spec.postProcess({ summary: 's', opportunities: [], hypotheses: [], toVerify: [], suggestions: [
    { feature: '加強長輩友善行程資訊', marketFinding: '高齡人口持續增加', metrics: [by.popAging.id, by.popAgeMix.id], competitorFacts: [], ownFacts: [], ownStatus: '未發現', actionId: '', reason: 'r', priority: 'P1', type: '客群／年齡' },
    { feature: '新北市需求高要展店', marketFinding: '新北市需求高', metrics: [by.popTopCounties.id], competitorFacts: [], ownFacts: [], ownStatus: '未發現', actionId: '', reason: 'r', priority: 'P1', type: '門市／地區' },
  ] });
  assert.deepEqual(out.suggestions.map((x) => x.feature), ['加強長輩友善行程資訊']);
  assert.ok(!out.suggestions[0].strengthReasons.some((r) => r.includes('關聯低')));
  assert.equal(out.metrics.find((m) => m.key === 'popAging').source, '內政部戶政司');
  assert.equal(out.misused, 1);
});

test('Optimize（比較模式）：「保留／延續」標題視為延續優勢；標題沒有我方依據支持的不採用', () => {
  const F = buildFacts({ sites, results: siteResults, pagesById });
  const own = F.facts.find((f) => f.siteId === 'a' && f.kind === 'issue').id;
  const spec = buildOptimizeSpec({ project: { name: 'P', settings: { tasks: ['find'] } }, sites, facts: F, compare: null, pagesById, model: 'gpt-5.5' });
  const item = (title, current) => ({ area: 'UI/UX', title, current, competitor: null, gap: 'g', solution: 's', task: 'find', metric: 'm', impact: '高', cost: '低', kind: 'fix', ownFacts: [own], compFacts: [] });
  const out = spec.postProcess({ items: [item('保留首頁搜尋框', '首頁搜尋框在第二屏'), item('加入保障標示', '行程頁整合價格與日期')], dataGaps: [] });
  assert.deepEqual(out.items.map((x) => [x.title, x.keep, x.priority]), [['保留首頁搜尋框', true, 'P2']]);
  assert.equal(out.rejected, 1);
});

test('缺點分類：依依據類型由程式判定；判斷方法依事實來源；商業影響不可宣稱已造成下降', async () => {
  const { classifyDefect, OVERCLAIM } = await import('../src/agents/optimize.js');
  const { methodOf } = await import('../src/agents/facts.js');
  const shot = (e) => e.pageId === 'p1';
  const issue = { kind: 'issue', severity: 'high', src: 'uiux:issue:0', heuristic: '一致性與標準', text: '按鈕樣式不一致', evidence: [{ pageId: 'p1' }] };
  const gap = { kind: 'gap', feature: '評價／口碑', text: '我方擷取頁面中未發現「評價／口碑」', evidence: [{ pageId: 'c1' }] };
  const finding = { kind: 'finding', src: 'research:finding:0', text: '搜尋頁提供地區、日期篩選', evidence: [{ pageId: 'p2' }] };
  const c = (ownFs, o = {}) => classifyDefect({ ownFs, hasComp: true, keep: false, offTopic: false, hasShot: shot, ...o });
  assert.deepEqual(c([issue]), { defectType: '已確認缺點', cap: 'P0', severity: '高', verify: '' });
  assert.deepEqual([c([{ ...issue, evidence: [{ pageId: 'p9' }] }]).defectType, c([{ ...issue, evidence: [{ pageId: 'p9' }] }]).verify], ['潛在缺點', '補截圖確認問題是否存在']);
  assert.deepEqual(c([gap]), { defectType: '潛在缺點', cap: 'P1', severity: null, verify: '我方是否已有「評價／口碑」（擷取頁面中未見）' });
  assert.equal(c([gap], { offTopic: true }).defectType, '策略差異', '與主題無關的功能差距');
  assert.equal(c([gap], { offTopic: true }).cap, 'P2');
  assert.equal(c([finding]).defectType, '改善機會');
  assert.equal(c([finding], { keep: true }).defectType, '延續優勢');
  assert.deepEqual([issue, gap, finding, { kind: 'issue', src: 'function:friction:0:0' }].map(methodOf), ['啟發式評估（一致性與標準）', '競品差距', '網站架構', '任務流程']);
  assert.ok(OVERCLAIM.test('已造成轉換率下降')); assert.ok(OVERCLAIM.test('流失 20%')); assert.ok(!OVERCLAIM.test('可能影響諮詢轉換'));
});

// ── 品牌與產品定位（跨網站）：口碑提前蒐集、定位在改善建議之前、結果提供給改善建議與綜合報告 ──
test('品牌與產品定位：在比較之後、改善建議之前執行；口碑只蒐集一次（7 天快取不呼叫 Tavily）；改善建議與報告收到定位', async () => {
  const { buildVocQueries, queriesKey, brandAlias } = await import('../src/voc.js');
  const store = await mkProjectStore();
  store.db.project.industries = { codes: ['56'] };
  store.db.project.settings.positioning = '中高價位團體旅遊';
  store.marketMetrics = async (codes) => codes.map((c) => mkInd(c, '餐飲業'));
  const sitesNow = (await store.sitesOf()).filter((s) => s.pages_done > 0 || s.status !== 'pending');
  const qs = buildVocQueries({ sites: sitesNow.map((x) => ({ ...x, alias: brandAlias(x, store.db.pages) })), industries: [{ code: '56', name: '餐飲業' }] });
  const item = (code, siteId, sourceType, point) => ({ code, siteId, scope: 'brand', sourceType, sentiment: 'positive', topics: ['價格'], point, quote: '', title: point, url: `https://ex.com/${code}`, domain: 'ex.com' });
  let lastVocCalls = 0;
  store.lastVoc = async () => { lastVocCalls++; return { enabled: true, queryKey: queriesKey(qs), fetchedAt: new Date().toISOString(), error: null, items: [item('R1', 'a', 'consumer', '我方團體行程安排周到'), item('R2', 'b', 'expert', '競品B 價格偏高但產品多')], brands: [], themes: [], counts: null }; };
  const base = router();
  const withPos = async (args) => {
    if (args.name === 'research') {
      const out = await base(args); const site = args.input[0].content[0].text.match(/網站：(\S+)（https:\/\/(\w)\./)[2];
      out.output = { ...out.output, summary: `${site === 'a' ? '我方以團體旅遊為核心，提供海外團體行程與門市諮詢' : '競品B 提供團體、自由行、機票與訂房等多元旅遊商品'}。`, audience: site === 'a' ? '跟團旅客' : '跟團與自由行旅客', sections: [{ name: '主要商品', description: '行程列表', evidence: [{ pageId: `${site}1` }] }] };
      return out;
    }
    if (args.name !== 'positioning') return marketRouter(base)(args);
    base.calls.push(args);
    const text = args.input[0].content[0].text;
    const code = (site, prefix) => text.match(new RegExp(`(${prefix}\\d+)｜${site}｜`))[1];
    const f = (t, basis, refs) => ({ text: t, basis, refs });
    return { output: { summary: '我方主打團體旅遊，競品B 產品線較廣。', axes: { x: 'style', y: 'service' },
      sites: [{ site: 'S1', audience: f('跟團旅客', 'fact', [code('我方', 'W')]), value: f('行程安排周到', 'inference', [code('我方', 'K')]), products: f('海外團體行程', 'fact', [code('我方', 'W')]), price: f('中高價位', 'fact', [code('我方', 'U')]), appeal: f('', 'insufficient', []), differentiation: f('專人門市諮詢', 'inference', [code('我方', 'W')]) },
        { site: 'S2', audience: f('跟團與自由行旅客', 'fact', [code('競品B', 'W')]), value: f('多元選擇', 'inference', [code('競品B', 'W')]), products: f('團體、自由行、機票', 'fact', [code('競品B', 'W')]), price: f('價格偏高', 'inference', [code('競品B', 'K')]), appeal: f('', 'insufficient', []), differentiation: f('完整產品線', 'inference', [code('競品B', 'W')]) }],
      positions: [{ site: 'S1', x: -2, y: -2, refs: [code('我方', 'W')] }, { site: 'S2', x: 0, y: 0, refs: [code('競品B', 'W')] }],
      opportunities: [{ kind: 'gap', text: '競品B 主打自由行，我方未主打', refs: [code('競品B', 'W')] }], guide: { fit: ['強化團體行程說明'], avoid: ['機票訂房單品'] }, dataGaps: [] }, usage: { input: 3000, cached: 0, output: 800 } };
  };
  withPos.calls = base.calls;
  await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 2, models, callModel: withPos, log: () => {}, vocKey: 'test-key' });
  assert.deepEqual(base.calls.map((c) => c.name), ['research', 'research', 'function', 'function', 'compare', 'positioning', 'optimize', 'master', 'flowplan', 'market', 'report']);
  assert.equal(lastVocCalls, 1, '口碑只讀取／蒐集一次，市場洞察沿用');
  const pos = store.db.results.find((r) => r.agent === 'positioning').data;
  assert.equal(pos.sites.find((s) => s.siteId === 'a').fields.price.text, '中高價位');
  assert.equal(pos.sites.find((s) => s.siteId === 'b').fields.price.basis, 'inference');
  assert.equal(pos.axes.x.label, '價格帶', '餐飲業沒有旅遊維度：AI 選了不存在的維度時改用候選第一個');
  const optText = base.calls.find((c) => c.name === 'optimize').input[0].content[0].text;
  assert.match(optText, /品牌與產品定位（系統整理；建議要符合我方定位）/);
  assert.match(optText, /不符合我方定位的方向：機票訂房單品/);
  assert.match(base.calls.find((c) => c.name === 'report').input[0].content[0].text, /品牌與產品定位（系統整理，供判斷結論是否符合我方定位/);
  assert.match(base.calls.find((c) => c.name === 'market').input[0].content[0].text, /競品B 價格偏高但產品多|消費者口碑|D\d+/, '市場洞察照常執行');
  assert.equal(store.db.agentRuns.find((r) => r.agent === 'positioning').model, 'gpt-5.5');
});

test('品牌與產品定位：截圖分析專案不執行；沒有定位資料時不呼叫 AI，改善建議的輸入不變', async () => {
  const { buildOptimizeSpec } = await import('../src/agents/optimize.js');
  const F = buildFacts({ sites, results: siteResults, pagesById });
  const a = buildOptimizeSpec({ project: { name: 'P', settings: { tasks: ['find'] } }, sites, facts: F, compare: null, pagesById, model: 'gpt-5.5' });
  const b = buildOptimizeSpec({ project: { name: 'P', settings: { tasks: ['find'] } }, sites, facts: F, compare: null, pagesById, model: 'gpt-5.5', positioning: { insufficient: true } });
  assert.equal(a.input[0].content[0].text, b.input[0].content[0].text, '定位資料不足時改善建議的輸入與原本相同');
  const store = await mkProjectStore();
  const call = router();
  await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 2, models, callModel: call, log: () => {} });
  assert.ok(!call.calls.some((c) => c.name === 'positioning'));
  assert.equal(store.db.results.find((r) => r.agent === 'positioning').data.insufficient, true);
});

// ── 價格來源（Serper）：完整分析時在品牌定位前執行；搜尋次數計入每月用量；已驗證的價格提供給品牌定位 ──
test('價格來源：官網價格不足的網站才搜尋，來源頁驗證後的價格存入分析結果並提供給品牌定位；沒有瀏覽器時不搜尋', async () => {
  const { monthStart } = await import('../src/analyze.js');
  assert.equal(monthStart(new Date('2026-12-01T03:00:00+08:00')), '2026-11-30T16:00:00.000Z', '台灣時間每月 1 日起算');
  const store = await mkProjectStore();
  const used = []; store.serperUsedSince = async (since) => { used.push(since); return 0; };
  const sitesNow = (await store.sitesOf());
  const b = sitesNow.find((s) => s.id === 'b');
  const calls = [];
  const serperFetch = async (url, init) => { const q = JSON.parse(init.body).q; calls.push(q); return { ok: true, json: async () => ({ organic: q.includes(b.name) ? [{ link: `${b.origin}/menu`, title: `${b.name} 價目表` }] : [] }) }; };
  const verifyPage = async (url) => ({ ok: true, finalUrl: url, title: `${b.name} 價目表`, text: b.name, jsonLd: [JSON.stringify({ '@type': 'Product', name: '經典行程', offers: { price: 32900 } }), ...[25900, 41900, 28800, 36600].map((p, i) => JSON.stringify({ '@type': 'Product', name: `行程${i}`, offers: { price: p } }))] });
  await runAnalysis({ store, project: store.db.project, runNo: 1, budgetUsd: 2, models, callModel: router(), log: () => {}, serperKey: 'k', verifyPage, serperFetch });
  const pr = store.db.results.find((r) => r.agent === 'pricing');
  assert.ok(pr, '價格結果存入分析結果');
  assert.ok(calls.length > 0 && calls.every((q) => /價目表|線上點餐/.test(q)), calls.join());
  assert.equal(pr.data.serper.searches, calls.length);
  assert.equal(pr.data.sites.b.items.length, 5);
  assert.equal(pr.data.sites.b.stats.sufficient, true);
  assert.equal(used.length, 1, '搜尋前檢查本月用量');
  // 沒有瀏覽器可驗證來源頁：不搜尋（只統計官網價格）
  const store2 = await mkProjectStore(); const calls2 = [];
  await runAnalysis({ store: store2, project: store2.db.project, runNo: 1, budgetUsd: 2, models, callModel: router(), log: () => {}, serperKey: 'k', serperFetch: async (u, i) => { calls2.push(i); return { ok: true, json: async () => ({}) }; } });
  assert.equal(calls2.length, 0);
  assert.equal(store2.db.results.find((r) => r.agent === 'pricing').data.serper.enabled, false);
});

test('單站分析快取：有手動截圖的網站也快取；手動截圖的說明、檔案或已更換的截圖改變時才重新分析（手動價格不影響）', async () => {
  const cache = memCache();
  const s = await cacheStore({ pid: 'm1', base: 51, cache });
  const manual = { id: uid(59), site_id: 'm1-b', url: `manual://${uid(59)}`, path: '/（手動上傳）', title: '行程詳情', depth: 1, category: 'detail', status: 'done', source: 'manual', shots: { desktop: 'd' }, meta: { manual: true, note: '行程詳情', prices: [{ product: '北海道五日遊', price: 45900 }] }, text_excerpt: null };
  s.db.pages.push(manual);
  const run = async (runNo) => { const c = cacheModel(); await processAnalyzeJob({ id: `j${runNo}`, project_id: 'm1', run_no: runNo, payload: { budgetUsd: 2 } }, { store: s, models, callModel: c, log: () => {}, touchMs: 10_000 }); return c.calls.filter((x) => ['research', 'function'].includes(x.name)).length; };
  assert.equal(await run(1), 4);
  assert.equal(await run(2), 0, '內容未變：兩個網站都沿用（含有手動截圖的競品B）');
  manual.meta = { ...manual.meta, prices: [{ product: '北海道五日遊', price: 42900 }] };
  assert.equal(await run(3), 0, '手動價格只影響價格分析：網站架構與功能分析照樣沿用（實測 KKday 貼上價格後不必重跑）');
  manual.meta = { ...manual.meta, note: '行程詳情（含價格）' };
  assert.equal(await run(4), 2, '手動截圖說明改變（AI 會讀到）：只重跑競品B 的兩個 Agent');
  manual.shots = { desktop: 'd2' };
  assert.equal(await run(5), 2, '更換手動截圖：重跑競品B');
  const home = s.db.pages.find((p) => p.site_id === 'm1-a' && p.path === '/');
  home.shots = { desktop: 'd3' }; home.meta = { replacedShots: { desktop: { at: 'x' } } };
  assert.equal(await run(6), 2, '我方首頁更換截圖：重跑我方');
  // 手動頁面路徑相同（/（手動上傳））時，沿用結果的依據仍指向正確的手動頁面
  const { pagePathsOf, remapPages } = await import('../src/cache.js');
  const m2 = { ...manual, id: uid(60), url: `manual://${uid(60)}` };
  const byId = new Map([[manual.id, manual], [m2.id, m2]]);
  const paths = pagePathsOf({ ev: [{ pageId: m2.id }] }, byId);
  assert.deepEqual(remapPages({ ev: [{ pageId: m2.id }] }, paths, [manual, m2]).data, { ev: [{ pageId: m2.id }] });
});
