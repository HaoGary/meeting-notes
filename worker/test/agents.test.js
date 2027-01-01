// Phase 5.1：共用 Agent 執行層（不呼叫 OpenAI；以假模型測試）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import sharp from 'sharp';
import { costOf, maxCostOf, loadPricing } from '../src/agents/pricing.js';
import { evidenceOk, filterByEvidence, sampleGaps, sufficiency } from '../src/agents/evidence.js';
import { estimateTextTokens, pageBrief, pickKeyPages, screenshotTiles } from '../src/agents/context.js';
import { createRuntime, errorMessage, sdkCallModel } from '../src/agents/runtime.js';
import { memoryStore } from './fixtures.js';

const pricing = loadPricing({});
const page = (id, extra = {}) => ({ id, site_id: 's1', url: `https://a.example/${id}`, path: `/${id}`, depth: 1, category: 'other', status: 'done', shots: { desktop: `${id}-d.jpg`, mobile: `${id}-m.jpg` }, meta: {}, ...extra });
const pages = [
  page('home', { category: 'home', depth: 0, path: '/' }), page('list', { category: 'listing' }), page('detail', { category: 'detail', depth: 2 }),
  page('form', { category: 'form', shots: { desktop: 'f-d.jpg' } }), page('about', { category: 'about' }),
  page('fail', { status: 'failed', shots: {} }), page('other-site', { site_id: 's2' }),
];
const pagesById = new Map(pages.map((p) => [p.id, p]));
const Schema = z.object({
  summary: z.string(),
  score: z.number().nullable(),
  issues: z.array(z.object({ title: z.string(), evidence: z.array(z.object({ pageId: z.string(), device: z.enum(['desktop', 'mobile']).nullable() })) })),
  dataGaps: z.array(z.string()),
});
const goodOutput = {
  summary: '摘要', score: null,
  issues: [
    { title: '有依據', evidence: [{ pageId: 'home', device: 'mobile' }] },
    { title: '部分依據無效', evidence: [{ pageId: 'home', device: 'desktop' }, { pageId: 'nope', device: null }] },
    { title: '頁面不存在', evidence: [{ pageId: 'made-up', device: 'desktop' }] },
    { title: '裝置沒有截圖', evidence: [{ pageId: 'form', device: 'mobile' }] },
    { title: '失敗頁', evidence: [{ pageId: 'fail', device: null }] },
    { title: '其他網站', evidence: [{ pageId: 'other-site', device: 'desktop' }] },
  ],
  dataGaps: ['無法判斷載入速度'],
};
const usage = { input: 20000, cached: 4000, output: 1500 };
const fakeModel = (outputs) => { const calls = []; const fn = async (args) => { calls.push(args); const o = outputs.shift(); if (o instanceof Error) throw o; return { output: o, usage }; }; fn.calls = calls; return fn; };
const httpErr = (status, message = 'err') => Object.assign(new Error(message), { status });
const newStore = () => memoryStore({ project: { id: 'p1', settings: {} }, sites: [{ id: 's1' }] });
const spec = (extra = {}) => ({ agent: 'uiux', siteId: 's1', model: 'gpt-5-mini', instructions: 'x', input: 'x', schema: Schema, maxOutputTokens: 4000, estInputTokens: 20000,
  evidenceFields: ['issues'], evidenceScope: { siteIds: ['s1'] }, pagesById, ...extra });

test('單價與費用：快取 token 以快取單價計', () => {
  assert.equal(costOf(pricing, 'gpt-5-mini', { input: 1e6, cached: 0, output: 0 }), 0.25);
  assert.equal(costOf(pricing, 'gpt-5-mini', { input: 1e6, cached: 1e6, output: 1e6 }), 0.025 + 2);
  assert.equal(maxCostOf(pricing, 'gpt-5.5', { input: 1e6, maxOutput: 1e6 }), 17.5);
  assert.throws(() => costOf(pricing, 'unknown-model', usage), /CA_PRICING/);
  assert.equal(loadPricing({ CA_PRICING: '{"x":{"input":1,"output":2}}' }).x.output, 2);
});

test('依據檢查：不存在、失敗頁、沒有截圖、其他網站都不算', () => {
  assert.ok(evidenceOk({ pageId: 'home', device: 'mobile' }, pagesById));
  assert.ok(!evidenceOk({ pageId: 'made-up' }, pagesById));
  assert.ok(!evidenceOk({ pageId: 'fail' }, pagesById));
  assert.ok(!evidenceOk({ pageId: 'form', device: 'mobile' }, pagesById));
  assert.ok(!evidenceOk({ pageId: 'other-site' }, pagesById, { siteIds: ['s1'] }));
  const r = filterByEvidence(goodOutput, ['issues'], pagesById, { siteIds: ['s1'] });
  assert.deepEqual(r.data.issues.map((x) => x.title), ['有依據', '部分依據無效']);
  assert.equal(r.data.issues[1].evidence.length, 1);
  assert.equal(r.dropped, 4);
});

test('資料充足度', () => {
  assert.equal(sufficiency('uiux', []), '沒有成功擷取的頁面');
  assert.equal(sufficiency('uiux', [page('a', { shots: {} })]), '沒有任何截圖');
  assert.equal(sufficiency('uiux', pages), null);
  assert.match(sufficiency('rwd', pages, { devices: ['desktop'] }), /同時包含/);
  assert.equal(sufficiency('rwd', [page('a', { shots: { desktop: 'x' } })]), '沒有同一頁同時具有 Desktop 與 Mobile 截圖');
  assert.equal(sufficiency('function', [page('a')]), '成功擷取的頁面少於 2 頁，無法分析操作流程');
  assert.deepEqual(sampleGaps([page('a'), page('b', { status: 'failed' })]), ['只有 1 頁成功擷取，樣本較少，結論僅供參考', '有 1 頁擷取失敗，未納入分析']);
});

test('關鍵頁挑選：深度 0 一律當首頁、空頁面不選', async () => {
  const pk = [page('h', { depth: 0, category: 'form', path: '/e_web' }), page('empty', { category: 'listing', title: '無團號資料｜X' }), page('l2', { category: 'listing', path: '/list' })];
  assert.deepEqual(pickKeyPages(pk, { max: 2 }).map((p) => p.id), ['h', 'l2']);
  assert.match(pageBrief(pk[0]), /分類: home（首頁）/);
});

test('關鍵頁挑選與頁面摘要', async () => {
  const picked = pickKeyPages(pages, { max: 4 });
  assert.deepEqual(picked.map((p) => p.id), ['home', 'list', 'detail', 'form']);
  assert.ok(!pickKeyPages(pages, { max: 10 }).some((p) => p.status !== 'done'));
  const brief = pageBrief({ ...pages[0], title: '首頁', text_excerpt: '旅遊'.repeat(2000), meta: { nav: ['A', 'B'], ctas: ['立即預訂'] } }, { textChars: 100 });
  assert.match(brief, /pageId: home/); assert.match(brief, /導覽: A｜B/); assert.ok(brief.length < 600);
  assert.ok(estimateTextTokens('中文字') >= 3 && estimateTextTokens('abcd') <= 2);
});

test('截圖裁切：Desktop 縮為 1024 寬、最多 2 段', async () => {
  const img = await sharp({ create: { width: 1440, height: 5000, channels: 3, background: '#eef2ff' } }).jpeg().toBuffer();
  const tiles = await screenshotTiles(img, 'desktop');
  assert.equal(tiles.length, 2);
  assert.equal(tiles[0].width, 1024); assert.equal(tiles[0].height, 1280);
  assert.match(tiles[0].dataUrl, /^data:image\/jpeg;base64,/);
  const short = await sharp({ create: { width: 390, height: 900, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  assert.equal((await screenshotTiles(short, 'mobile')).length, 1);
  // 指定較小寬度：高度等比例縮小（涵蓋相同畫面範圍）；Mobile 不受影響
  const [small] = await screenshotTiles(img, 'desktop', { maxTiles: 1, tileWidth: 768 });
  assert.equal(small.width, 768); assert.equal(small.height, 960);
  assert.equal((await screenshotTiles(short, 'mobile', { tileWidth: 300 }))[0].width, 390);
});

test('成功：記錄用量與費用、剔除無依據的發現、合併資料缺口', async () => {
  const store = newStore(); const call = fakeModel([structuredClone(goodOutput)]);
  const rt = createRuntime({ store, projectId: 'p1', runNo: 0, budgetUsd: 1, pricing, callModel: call });
  const r = await rt.runAgent(spec({ gaps: ['只有 3 頁成功擷取'] }));
  assert.equal(r.status, 'done');
  const run = store.db.agentRuns[0];
  assert.equal(run.status, 'done'); assert.equal(run.tokens_in, 20000); assert.equal(run.tokens_cached, 4000); assert.equal(run.tokens_out, 1500);
  assert.equal(run.cost_usd, Math.round(costOf(pricing, 'gpt-5-mini', usage) * 10000) / 10000);
  assert.match(run.note, /剔除 4 條/);
  const saved = store.db.results[0].data;
  assert.equal(saved.issues.length, 2);
  assert.deepEqual(saved.dataGaps, ['只有 3 頁成功擷取', '無法判斷載入速度']);
  assert.equal(saved.score, null, '無法判斷的分數保持空值');
  assert.equal(call.calls[0].maxOutputTokens, 4000);
});

test('資料不足：不呼叫模型，標記 skipped 並寫明原因', async () => {
  const store = newStore(); const call = fakeModel([]);
  const rt = createRuntime({ store, projectId: 'p1', runNo: 0, budgetUsd: 1, pricing, callModel: call });
  const r = await rt.runAgent(spec({ insufficient: '沒有任何截圖' }));
  assert.equal(r.status, 'skipped'); assert.equal(call.calls.length, 0);
  assert.equal(store.db.agentRuns[0].note, '資料不足：沒有任何截圖');
  assert.deepEqual(store.db.results[0].data, { insufficient: true, reason: '沒有任何截圖' });
});

test('預算：預估會超過就不呼叫，之後的 Agent 也停止', async () => {
  const store = newStore(); const call = fakeModel([structuredClone(goodOutput)]);
  const rt = createRuntime({ store, projectId: 'p1', runNo: 0, budgetUsd: 0.02, pricing, callModel: call });
  assert.equal((await rt.runAgent(spec())).status, 'done'); // 最多 0.013
  const second = await rt.runAgent(spec({ siteId: 's2', estInputTokens: 40000 }));
  assert.equal(second.status, 'skipped'); assert.match(second.note, /預算不足/);
  const third = await rt.runAgent(spec({ agent: 'compare', siteId: null, estInputTokens: 10 }));
  assert.equal(third.status, 'skipped'); assert.match(third.note, /預算不足/);
  assert.equal(call.calls.length, 1);
  assert.ok(rt.state().spent <= 0.02);
});

test('重試：429 與逾時會重試；格式錯誤重試一次', async () => {
  const store = newStore(); const waits = [];
  const call = fakeModel([httpErr(429), Object.assign(new Error('Request timed out'), { name: 'ModelTimeoutError' }), structuredClone(goodOutput)]);
  const rt = createRuntime({ store, projectId: 'p1', runNo: 0, budgetUsd: 1, pricing, callModel: call, sleepFn: async (ms) => waits.push(ms) });
  assert.equal((await rt.runAgent(spec())).status, 'done');
  assert.deepEqual(waits, [2000, 6000]);
  const call2 = fakeModel([Object.assign(new Error('Invalid output'), { name: 'ModelBehaviorError' }), structuredClone(goodOutput)]);
  const rt2 = createRuntime({ store: newStore(), projectId: 'p1', runNo: 0, budgetUsd: 1, pricing, callModel: call2 });
  assert.equal((await rt2.runAgent(spec())).status, 'done');
  // 輸出被截斷（JSON 沒寫完）：重試時輸出上限加大 1.6 倍；仍失敗時顯示「超過長度上限」
  const cut = () => Object.assign(new Error('Invalid output type: Unterminated string in JSON at position 18234'), { name: 'ModelBehaviorError' });
  const call3 = fakeModel([cut(), structuredClone(goodOutput)]);
  const rt3 = createRuntime({ store: newStore(), projectId: 'p1', runNo: 0, budgetUsd: 1, pricing, callModel: call3 });
  assert.equal((await rt3.runAgent(spec())).status, 'done');
  assert.deepEqual(call3.calls.map((c) => c.maxOutputTokens), [4000, 6400]);
  const rt4 = createRuntime({ store: newStore(), projectId: 'p1', runNo: 0, budgetUsd: 1, pricing, callModel: fakeModel([cut(), cut()]) });
  assert.equal((await rt4.runAgent(spec())).error, '模型輸出超過長度上限，已加大上限重試仍失敗');
});

test('無法恢復的錯誤：API Key 無效時標記失敗並停止後續 Agent', async () => {
  const store = newStore(); const call = fakeModel([httpErr(401, 'Incorrect API key provided: sk-abcdefghijk')]);
  const rt = createRuntime({ store, projectId: 'p1', runNo: 0, budgetUsd: 1, pricing, callModel: call, sleepFn: async () => {} });
  const r = await rt.runAgent(spec());
  assert.equal(r.status, 'failed'); assert.equal(r.error, 'OpenAI API Key 無效或已撤銷');
  assert.equal(store.db.agentRuns[0].error, 'OpenAI API Key 無效或已撤銷');
  assert.equal((await rt.runAgent(spec({ siteId: 's2' }))).status, 'skipped');
  assert.equal(call.calls.length, 1);
  assert.ok(!errorMessage(new Error('bad sk-abcdefghijklmnop')).includes('abcdefghij'), '錯誤訊息不含金鑰');
  assert.equal(errorMessage(httpErr(429, 'You exceeded your current quota')), 'OpenAI 帳戶額度不足或已達用量上限');
});

test('取消：開始前檢查', async () => {
  const store = newStore(); const call = fakeModel([]);
  const rt = createRuntime({ store, projectId: 'p1', runNo: 0, budgetUsd: 1, pricing, callModel: call, isCancelled: async () => true });
  assert.equal((await rt.runAgent(spec())).note, '分析已取消');
  assert.equal(call.calls.length, 0);
});

test('Agents SDK 串接：結構化輸出與用量解析（假模型，不連網）', async () => {
  const { Usage } = await import('@openai/agents');
  let request = null;
  const modelImpl = {
    async getResponse(req) {
      request = req;
      return {
        usage: new Usage({ requests: 1, inputTokens: 1234, outputTokens: 321, totalTokens: 1555, inputTokensDetails: [{ cached_tokens: 200 }], outputTokensDetails: [{ reasoning_tokens: 100 }] }),
        output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify(goodOutput) }] }],
      };
    },
    async *getStreamedResponse() { throw new Error('not used'); },
  };
  const input = [{ role: 'user', content: [{ type: 'input_text', text: '分析' }, { type: 'input_image', image: 'data:image/jpeg;base64,AAAA', detail: 'high' }] }];
  const r = await sdkCallModel({ name: 'uiux', model: 'gpt-5-mini', instructions: '說明', input, schema: Schema, maxOutputTokens: 3000, modelImpl });
  assert.equal(r.output.summary, '摘要');
  assert.deepEqual(r.usage, { input: 1234, cached: 200, output: 321, reasoning: 100, requests: 1 });
  assert.equal(request.modelSettings.maxTokens, 3000);
  assert.equal(request.modelSettings.reasoning.effort, 'low');
  assert.equal(request.modelSettings.store, false);
  assert.equal(request.outputType.type, 'json_schema');
  assert.ok(JSON.stringify(request.input).includes('input_image'));
});

test('UI/UX Agent：截圖與資料包、依據檢查、資料缺口、格式整理（假模型）', async () => {
  const { runSiteAgents } = await import('../src/analyze.js');
  const store = memoryStore({ project: { id: 'p1', settings: { devices: ['desktop'] } }, sites: [{ id: 's1', name: '測試網站', origin: 'https://a.example', pages_done: 3, status: 'done' }, { id: 's2', name: '被擋網站', origin: 'https://b.example', pages_done: 0, status: 'failed' }] });
  const img = await sharp({ create: { width: 1440, height: 3000, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  store.db.blobs = { 'h.jpg': img, 'l.jpg': img, 'd.jpg': img };
  store.db.pages = [
    page('home', { category: 'home', depth: 0, path: '/', shots: { desktop: 'h.jpg' }, title: '首頁', text_excerpt: '精選行程' }),
    page('list', { category: 'listing', shots: { desktop: 'l.jpg' } }),
    page('detail', { category: 'detail', shots: { desktop: 'd.jpg' } }),
    page('x', { site_id: 's2', status: 'failed', shots: {} }),
  ];
  const output = {
    summary: '整體清楚',
    scores: { firstImpression: { score: 72, confidence: 'medium', reason: '首屏有搜尋', evidence: [{ pageId: 'home', device: 'desktop' }] },
      navigation: { score: 60, confidence: 'medium', reason: '引用不存在的頁面', evidence: [{ pageId: 'zzz', device: 'desktop' }] },
      readability: { score: 70, confidence: 'high', reason: '首頁以外', evidence: [{ pageId: 'list', device: 'desktop' }, { pageId: 'list', device: 'mobile' }] },
      cta: { score: 55, confidence: 'medium', reason: 'x', evidence: [] }, trust: { score: null, confidence: 'low', reason: '看不到評價區', evidence: [] }, accessibility: { score: 50, confidence: 'low', reason: 'x', evidence: [{ pageId: 'detail', device: null }] } },
    strengths: [{ text: '首屏搜尋明顯', evidence: [{ pageId: 'home', device: 'desktop' }] }, { text: '編造的', evidence: [{ pageId: 'zzz', device: 'desktop' }] }],
    issues: [
      { title: '低', severity: 'low', detail: 'd', recommendation: 'r', evidence: [{ pageId: 'list', device: 'desktop' }] },
      { title: '高', severity: 'high', detail: 'd', recommendation: 'r', evidence: [{ pageId: 'home', device: 'desktop' }] },
      { title: '引用手機截圖但沒有', severity: 'medium', detail: 'd', recommendation: 'r', evidence: [{ pageId: 'home', device: 'mobile' }] },
    ],
    dataGaps: ['無法判斷手機版'],
  };
  const calls = [];
  const callModel = async (args) => { calls.push(args); return { output: structuredClone(output), usage: { input: 9000, cached: 0, output: 2500 } }; };
  const out = await runSiteAgents({ store, project: store.db.project, runNo: 0, agents: ['uiux'], budgetUsd: 0.2, models: { fast: 'gpt-5-mini' }, callModel, log: () => {} });
  // 被擋網站：資料不足，不呼叫模型
  assert.equal(calls.length, 1);
  assert.deepEqual(out.results.map((r) => r.status), ['done', 'skipped']);
  assert.equal(out.results[1].note, '沒有成功擷取的頁面');
  // 輸入：每張截圖前有 pageId 標示，首頁 2 段、其他 1 段
  const content = calls[0].input[0].content;
  assert.equal(content.filter((c) => c.type === 'input_image').length, 4);
  assert.ok(content.some((c) => c.type === 'input_text' && c.text.includes('[截圖] pageId=home device=desktop 第 2 段')));
  assert.equal(calls[0].model, 'gpt-5-mini');
  // 結果：分數為數字或 null、問題依嚴重度排序、無依據的剔除、程式端缺口合併
  const r = store.db.results.find((x) => x.site_id === 's1').data;
  assert.equal(r.scores.firstImpression, 72); assert.equal(r.scores.trust, null);
  assert.equal(r.scoreDetails.trust.reason, '看不到評價區');
  // 分數依據：不存在的頁面、沒有依據 → 不評分；沒有截圖的裝置剔除
  assert.equal(r.scores.navigation, null); assert.match(r.scoreDetails.navigation.note, /沒有有效的依據/);
  assert.equal(r.scores.cta, null);
  assert.equal(r.scores.readability, 70); assert.deepEqual(r.scoreDetails.readability.evidence, [{ pageId: 'list', device: 'desktop' }]);
  assert.equal(r.scores.accessibility, 50);
  assert.deepEqual(r.scoreDetails.firstImpression.evidence, [{ pageId: 'home', device: 'desktop' }]);
  assert.deepEqual(r.issues.map((x) => x.title), ['高', '低']);
  assert.deepEqual(r.strengths.map((x) => x.text), ['首屏搜尋明顯']);
  assert.ok(r.dataGaps.includes('沒有 Mobile 截圖，未評估手機版體驗'));
  assert.ok(!r.dataGaps.includes('無法判斷手機版'), '與系統已知缺口重複的移除');
  assert.match(store.db.agentRuns.find((x) => x.site_id === 's1').note, /剔除 2 條/);
  assert.deepEqual(store.db.results.find((x) => x.site_id === 's2').data, { insufficient: true, reason: '沒有成功擷取的頁面' });
});

test('UI/UX 輸出格式可轉為 OpenAI 嚴格 JSON Schema', async () => {
  const { UiuxSchema } = await import('../src/agents/uiux.js');
  const { z } = await import('zod');
  const js = z.toJSONSchema(UiuxSchema);
  assert.equal(js.type, 'object');
  assert.deepEqual(js.required.sort(), ['dataGaps', 'issues', 'scores', 'strengths', 'summary']);
});

test('UI/UX 文字整理：pageId 換成頁面名稱、重複的缺口移除', async () => {
  const { cleanText, normalizeUiux } = await import('../src/agents/uiux.js');
  const m = new Map([['8b9687fb-1111-2222-3333-444455556666', { id: '8b9687fb-1111-2222-3333-444455556666', path: '/search', title: '搜尋結果｜喜鴻' }]]);
  assert.equal(cleanText('搜尋頁（pageId:8b9687fb...）按鈕太淡', m), '搜尋頁「搜尋結果」按鈕太淡');
  assert.equal(cleanText('見 8b9687fb-1111-2222-3333-444455556666 device=desktop', m), '見 「搜尋結果」');
  const r = normalizeUiux({ summary: 's', scores: {}, strengths: [], issues: [], dataGaps: ['沒有提供任何 mobile 截圖：無法評估', '無法檢測 ARIA'] }, { pagesById: m, knownGaps: ['沒有 Mobile 截圖，未評估手機版體驗'] });
  assert.deepEqual(r.dataGaps, ['無法檢測 ARIA']);
});

// ── 5.3 單站 Agent ──
const mkStore = async ({ devices = ['desktop', 'mobile'], withMobile = true } = {}) => {
  const store = memoryStore({ project: { id: 'p1', settings: { devices } }, sites: [{ id: 's1', name: '測試網站', origin: 'https://a.example', pages_done: 4, status: 'done', robots: { found: true, sitemapUrls: 12 } }] });
  const img = await sharp({ create: { width: 1440, height: 2000, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  const mimg = await sharp({ create: { width: 390, height: 2000, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  store.db.blobs = { d: img, m: mimg };
  const shots = withMobile ? { desktop: 'd', mobile: 'm' } : { desktop: 'd' };
  const style = { colors: [{ value: '#111111', count: 50 }, { value: '#0e7490', count: 10 }], backgrounds: [{ value: '#ffffff', count: 40 }, { value: '#0e7490', count: 8 }], borders: [{ value: '#e5e7eb', count: 9 }],
    fonts: [{ value: 'Noto Sans TC', count: 60 }], sizes: [{ value: '16|400|1.60', count: 40 }, { value: '32|700|1.20', count: 4 }, { value: '13|400|1.50', count: 12 }],
    radius: [{ value: '6', count: 10 }, { value: '999', count: 2 }], spacing: [{ value: '16', count: 20 }, { value: '8', count: 15 }],
    buttons: [{ text: '立即預訂', bg: '#0e7490', color: '#ffffff', border: null, radius: 6, height: 44, paddingY: 12, paddingX: 24, fontSize: 15 }], inputs: [{ height: 40, border: '#d1d5db', radius: 4, bg: '#ffffff' }], cards: [] };
  store.db.pages = [
    page('home', { category: 'home', depth: 0, path: '/', shots, style, title: '首頁', source: 'start', meta: { nav: ['國外旅遊', '會員'], ctas: ['搜尋'], viewportMeta: 'width=device-width' } }),
    page('list', { category: 'listing', shots, style, source: 'sitemap', meta: { nav: ['國外旅遊', '會員'] } }),
    page('book', { category: 'form', shots, style, title: '線上預約｜A', meta: { formsDetail: [{ fields: 8, required: 5, labels: ['姓名', '電話'], submit: '送出' }] } }),
    page('faq', { category: 'article', shots, style }),
  ];
  return store;
};
const runOne = async (store, agent, output, devices) => {
  const { runSiteAgents } = await import('../src/analyze.js');
  const calls = [];
  const callModel = async (args) => { calls.push(args); return { output: structuredClone(output), usage: { input: 5000, cached: 0, output: 1000 } }; };
  const out = await runSiteAgents({ store, project: { ...store.db.project, settings: { devices } }, runNo: 0, agents: [agent], budgetUsd: 0.2, models: { fast: 'gpt-5-mini' }, callModel, log: () => {} });
  return { out, calls, data: store.db.results.find((r) => r.agent === agent)?.data, run: store.db.agentRuns.find((r) => r.agent === agent) };
};

test('Research Agent：統計由程式計算、區塊依據檢查', async () => {
  const store = await mkStore();
  const { data, calls, run } = await runOne(store, 'research', {
    summary: '旅遊網站', audience: null,
    sections: [{ name: '團體旅遊', description: 'd', evidence: [{ pageId: 'list' }] }, { name: '編造', description: 'd', evidence: [{ pageId: 'zz' }] }],
    findings: [{ title: '導覽清楚', detail: 'd', evidence: [{ pageId: 'home' }] }], dataGaps: [],
  }, ['desktop', 'mobile']);
  assert.equal(data.stats.pageCount, 4); assert.deepEqual(data.stats.categories, { home: 1, listing: 1, form: 1, article: 1 });
  assert.deepEqual(data.navigation, ['國外旅遊', '會員']); assert.equal(data.sitemap, true);
  assert.deepEqual(data.sections.map((s) => s.name), ['團體旅遊']);
  assert.match(run.note, /剔除 1 條/);
  assert.ok(calls[0].input[0].content[0].text.includes('擷取統計：成功 4 頁'));
});

test('Function Agent：沒有依據的「有」改為「未發現」、流程步驟頁面檢查、表單數字由程式提供', async () => {
  const store = await mkStore();
  const { FEATURES } = await import('../src/agents/function.js');
  const { data, run } = await runOne(store, 'function', {
    summary: 's',
    features: [{ name: '站內搜尋', value: 'yes', detail: '首頁有搜尋', evidence: [{ pageId: 'home' }] }, { name: '線上付款', value: 'yes', detail: '猜的', evidence: [] }, { name: '評價／口碑', value: 'partial', detail: 'x', evidence: [{ pageId: 'zz' }] }],
    flows: [
      { name: '預約', nodes: [{ id: 'n1', type: 'start', label: '首頁', detail: null, pageId: 'home', friction: null }, { id: 'n2', type: 'end', label: '付款', detail: null, pageId: 'zz', friction: null }],
        edges: [{ from: 'n1', to: 'n2', label: null, kind: 'next' }], frictions: ['欄位多'], evidence: [] },
      { name: '編造流程', nodes: [{ id: 'x', type: 'step', label: 'x', detail: null, pageId: null, friction: null }], edges: [], frictions: [], evidence: [{ pageId: 'zz' }] },
    ],
    formIssues: [{ pageId: 'book', issues: ['必填未標示'] }, { pageId: 'zz', issues: ['x'] }], dataGaps: [],
  }, ['desktop']);
  assert.equal(data.features.length, FEATURES.length);
  const f = Object.fromEntries(data.features.map((x) => [x.name, x]));
  assert.equal(f['站內搜尋'].value, 'yes'); assert.equal(f['線上付款'].value, 'not_found'); assert.equal(f['評價／口碑'].value, 'not_found'); assert.equal(f['App 下載'].value, 'not_found');
  assert.equal(f['站內搜尋'].category, '搜尋');
  assert.deepEqual(data.flows.map((x) => x.name), ['預約']);
  assert.deepEqual(data.flows[0].stepPages, ['home', null]);
  assert.deepEqual(data.forms, [{ name: '線上預約', pageId: 'book', fields: 8, required: 5, submit: '送出', issues: ['必填未標示'] }]);
  assert.match(run.note, /3 條/);
  assert.ok(!('_dropped' in data));
});

test('RWD Agent：只有 Desktop 時資料不足；有成對截圖時送出對照', async () => {
  const s1 = await mkStore({ withMobile: false });
  const a = await runOne(s1, 'rwd', {}, ['desktop']);
  assert.equal(a.calls.length, 0); assert.equal(a.run.status, 'skipped'); assert.match(a.run.note, /同時包含 Desktop 與 Mobile/);
  const s2 = await mkStore();
  const b = await runOne(s2, 'rwd', { score: 70, confidence: 'medium', scoreReason: '手機版改為單欄', scoreEvidence: [{ pageId: 'home', device: 'mobile' }, { pageId: 'zz', device: 'mobile' }], summary: 's', strengths: [], issues: [{ title: '按鈕太小', severity: 'medium', detail: 'd', recommendation: 'r', evidence: [{ pageId: 'home', device: 'mobile' }] }], dataGaps: [] }, ['desktop', 'mobile']);
  const imgs = b.calls[0].input[0].content.filter((c) => c.type === 'input_image').length;
  assert.equal(imgs, 8); // 4 頁 × 2 裝置
  assert.equal(b.data.score, 70); assert.equal(b.data.issues.length, 1);
  assert.deepEqual(b.data.scoreDetail, { confidence: 'medium', reason: '手機版改為單欄', evidence: [{ pageId: 'home', device: 'mobile' }] });
  assert.ok(!('scoreEvidence' in b.data));
  // 只引用 Desktop 截圖：不評分
  const c = await runOne(await mkStore(), 'rwd', { score: 70, confidence: 'medium', scoreReason: 'x', scoreEvidence: [{ pageId: 'home', device: 'desktop' }], summary: 's', strengths: [], issues: [], dataGaps: [] }, ['desktop', 'mobile']);
  assert.equal(c.data.score, null); assert.match(c.data.scoreDetail.note, /Mobile/);
});

test('所有單站 Agent 的輸出格式都能轉為 OpenAI 嚴格 JSON Schema', async () => {
  for (const [mod, name] of [['research', 'ResearchSchema'], ['function', 'FunctionSchema'], ['rwd', 'RwdSchema'], ['uiux', 'UiuxSchema']]) {
    const schema = (await import(`../src/agents/${mod}.js`))[name];
    let req;
    const modelImpl = { async getResponse(r) { req = r; throw new Error('stop'); }, async *getStreamedResponse() {} };
    await sdkCallModel({ name: mod, model: 'gpt-5-mini', instructions: 'x', input: 'x', schema, maxOutputTokens: 10, modelImpl }).catch(() => {});
    assert.equal(req.outputType.strict, true, mod);
  }
});

// ── 0.5.4 品質修正 ──
import { cleanText, stripSeverity, dedupeGaps } from '../src/agents/common.js';
import { siteStats } from '../src/agents/research.js';

test('cleanText：短碼 pageId 換成頁面標題，未知短碼與數字不動', () => {
  const pages = new Map([['16c2dd8f-1111-4222-8333-444455556666', { id: '16c2dd8f-1111-4222-8333-444455556666', title: '首頁｜喜鴻', path: '/' }],
    ['27217b59-1111-4222-8333-444455556666', { id: '27217b59-1111-4222-8333-444455556666', title: '團體旅遊', path: '/group' }]]);
  const t = cleanText('例如 pageId 16c2dd8f 的公告與 pageId 27217b59 mobile；另見 pageId:27217b59...、多個 pageId 列出缺 alt；價格 20261203；色碼 #deadbeef；abcdef12', pages);
  assert.ok(!/16c2dd8f|27217b59|pageId/i.test(t), t);
  assert.match(t, /「首頁」/); assert.match(t, /「團體旅遊」/);
  assert.match(t, /20261203/); assert.match(t, /#deadbeef/); assert.match(t, /abcdef12/);
});

test('stripSeverity / dedupeGaps 上限', () => {
  assert.equal(stripSeverity('浮動客服遮擋按鈕（高）'), '浮動客服遮擋按鈕');
  assert.equal(stripSeverity('文字太小 (low)'), '文字太小');
  assert.equal(dedupeGaps(['a', 'b', 'c', 'd', 'e', 'f', 'a']).length, 5);
});

test('research：導覽以出現頁數排序，單頁大量項目不會蓋過', () => {
  const nav = ['國內', '國外', '機票', '訂房', '會員'];
  const done = [
    { status: 'done', depth: 0, category: 'home', meta: { nav } },
    { status: 'done', depth: 1, category: 'list', meta: { nav } },
    { status: 'done', depth: 2, category: 'other', meta: { nav: ['台灣銀行', '玉山銀行', '國泰世華', '中國信託', '富邦', '台新', '永豐'] } },
    { status: 'done', depth: 1, category: 'list', source: 'sitemap', meta: { nav: ['國內'] } },
  ];
  const s = siteStats({ robots: {} }, done);
  assert.deepEqual(s.navigation, nav);
  assert.equal(s.fromSitemap, 1);
});

test('流程圖資料：節點與連線檢查、條件分支、返回路徑、開始結束補齊、步驟順序', async () => {
  const { normalizeFlow } = await import('../src/agents/function.js');
  const known = new Set(['home', 'list', 'book']);
  const fl = normalizeFlow({
    name: '搜尋並預訂',
    nodes: [
      { id: 'a', type: 'step', label: '首頁搜尋', detail: '首屏搜尋框', pageId: 'home', friction: null },
      { id: 'b', type: 'step', label: '行程列表', detail: null, pageId: 'list', friction: null },
      { id: 'c', type: 'decision', label: '是否登入', detail: null, pageId: null, friction: null },
      { id: 'd', type: 'step', label: '登入', detail: null, pageId: 'zzz', friction: '登入欄位多' },
      { id: 'e', type: 'step', label: '填寫預約', detail: null, pageId: 'book', friction: null },
      { id: 'e', type: 'step', label: '重複代號', detail: null, pageId: null, friction: null },
      { id: 'f', type: 'step', label: '完成', detail: null, pageId: null, friction: null },
    ],
    edges: [
      { from: 'a', to: 'b', label: null, kind: 'next' }, { from: 'b', to: 'c', label: null, kind: 'next' },
      { from: 'c', to: 'd', label: '未登入', kind: 'branch' }, { from: 'c', to: 'e', label: '已登入', kind: 'branch' },
      { from: 'd', to: 'e', label: null, kind: 'next' }, { from: 'e', to: 'b', label: '返回修改', kind: 'back' },
      { from: 'e', to: 'f', label: null, kind: 'next' }, { from: 'e', to: 'f', label: null, kind: 'next' },
      { from: 'f', to: 'ghost', label: null, kind: 'next' }, { from: 'f', to: 'f', label: null, kind: 'next' },
    ],
    frictions: [], evidence: [],
  }, known);
  assert.equal(fl.nodes.length, 6, '重複代號的節點移除');
  assert.equal(fl.nodes[0].type, 'start'); assert.equal(fl.nodes.at(-1).type, 'end');
  assert.equal(fl.nodes.find((n) => n.id === 'd').pageId, null, '不存在的頁面改為 null');
  assert.equal(fl.edges.length, 7, '重複、自我、指向不存在節點的連線移除');
  assert.deepEqual(fl.edges.filter((e) => e.kind === 'branch').map((e) => e.label), ['未登入', '已登入']);
  assert.equal(fl.edges.find((e) => e.kind === 'back').target, 'b');
  assert.deepEqual(fl.steps, ['首頁搜尋', '行程列表', '是否登入', '登入', '填寫預約', '完成']);
  assert.deepEqual(fl.evidence.sort(), ['book', 'home', 'list']);
  assert.ok(fl.frictions.includes('登入：登入欄位多'));
  // 沒有連線：依順序串接
  const lin = normalizeFlow({ name: 'x', nodes: [{ id: '1', type: 'step', label: 'A', pageId: 'home' }, { id: '2', type: 'step', label: 'B', pageId: null }], edges: [], frictions: [], evidence: [] }, known);
  assert.deepEqual(lin.edges.map((e) => [e.source, e.target]), [['1', '2']]);
  assert.deepEqual(lin.nodes.map((n) => n.type), ['start', 'end']);
  assert.equal(normalizeFlow({ name: 'x', nodes: [{ id: '1', type: 'step', label: 'A' }], edges: [] }, known), null);
});

test('市場研究模式：刪除含「我方」的句子，建議標題被刪空就移除', async () => {
  const { marketClean, dropOwnSentences } = await import('../src/agents/common.js');
  assert.equal(dropOwnSentences('差異集中在篩選。我方應優先強化預訂。並控管浮層。'), '差異集中在篩選。並控管浮層。');
  const m = marketClean('master', { summary: '我方應優先強化預訂', keyPoints: ['我方弱', 'B 強'] });
  assert.equal(m.summary, ''); assert.deepEqual(m.keyPoints, ['B 強']);
  const o = marketClean('optimize', { items: [{ title: '強化我方入口', problem: '我方缺少入口。' }, { title: '補齊篩選', problem: '列表缺排序。' }] });
  assert.deepEqual(o.items.map((x) => x.title), ['補齊篩選']);
  const c = marketClean('compare', { perSite: { a: { strengths: [{ text: '我方較弱', evidence: [] }, { text: 'B 篩選完整', evidence: [] }] } } });
  assert.deepEqual(c.perSite.a.strengths.map((x) => x.text), ['B 篩選完整']);
});

test('手動上傳截圖：功能分析附上截圖與說明；不當成首頁；擷取時不計入', async () => {
  const { buildFunctionSpec } = await import('../src/agents/function.js');
  const { isHome } = await import('../src/agents/context.js');
  const img = await sharp({ create: { width: 1280, height: 2000, channels: 3, background: '#eee' } }).png().toBuffer();
  const pg = (id, extra) => ({ id, site_id: 's1', url: `https://a.example/${id}`, path: `/${id}`, title: id, depth: 1, category: 'other', status: 'done', source: 'link', shots: { desktop: `${id}.jpg` }, meta: {}, ...extra });
  const pages = [pg('home', { depth: 0, category: 'home' }), pg('list', { category: 'listing' }),
    pg('m1', { url: 'manual://m1', path: '/tour/9', title: '商品詳情（需登入）', category: 'detail', source: 'manual', shots: { mobile: 'p1/manual/s1/m1.png' }, meta: { manual: true, note: '商品詳情（需登入）', forUrl: 'https://a.example/tour/9', textLength: 0 } })];
  const store = memoryStore({ project: { id: 'p1', settings: {} }, sites: [{ id: 's1' }] });
  store.db.blobs = { 'p1/manual/s1/m1.png': img };
  const spec = await buildFunctionSpec({ site: { id: 's1', name: 'A', origin: 'https://a.example' }, pages, devices: ['desktop'], store, model: 'gpt-5-mini' });
  const content = spec.input[0].content;
  assert.match(content[0].text, /來源: 使用者手動上傳的截圖（沒有原始碼與文字，只能依截圖判斷；原始網址 https:\/\/a.example\/tour\/9；說明：商品詳情（需登入））/);
  assert.equal(content.filter((c) => c.type === 'input_image').length, 1);
  assert.match(content[1].text, /\[手動上傳截圖\] pageId=m1 device=mobile/);
  assert.equal(spec.meta.tiles, 1);
  assert.match(spec.instructions, /依手動截圖/);
  assert.equal(spec.maxOutputTokens, 8000);
  // 依據含手動截圖的功能：程式加註（手搖飲料官網實測：模型寫「菜單頁與手動截圖均顯示」但沒有照格式標示）
  const out = spec.postProcess({ summary: 's', flows: [], formIssues: [], dataGaps: [], features: [{ name: '價格資訊', value: 'yes', detail: '截圖顯示各尺寸價格', evidence: [{ pageId: 'm1' }] }, { name: '站內搜尋', value: 'yes', detail: '首頁有搜尋', evidence: [{ pageId: 'home' }] }] });
  assert.equal(out.features.find((f) => f.name === '價格資訊').detail, '截圖顯示各尺寸價格（依手動截圖）');
  assert.equal(out.features.find((f) => f.name === '站內搜尋').detail, '首頁有搜尋');
  assert.ok(!isHome({ depth: 0, source: 'manual', category: 'detail' }));
  assert.ok(!isHome({ depth: 0, source: 'key', category: 'detail' }));
  assert.ok(isHome({ depth: 0, source: 'start', category: 'other' }));
});

test('方案 3：文字很少、以圖片為主的頁面附上頁面截圖，依據加註「（依頁面截圖）」', async () => {
  const { buildFunctionSpec, isImagePage } = await import('../src/agents/function.js');
  const img = await sharp({ create: { width: 1280, height: 2000, channels: 3, background: '#eee' } }).jpeg().toBuffer();
  const pg = (id, extra) => ({ id, site_id: 's1', url: `https://a.example/${id}`, path: `/${id}`, title: id, depth: 1, category: 'other', status: 'done', source: 'link', shots: { mobile: `${id}-m.jpg`, desktop: `${id}.jpg` }, meta: {}, text_excerpt: '', ...extra });
  const pages = [pg('home', { depth: 0, category: 'home', text_excerpt: 'x'.repeat(800), meta: { media: 5, textLength: 800 } }),
    pg('menu', { category: 'listing', text_excerpt: '飲品菜單', meta: { media: 3, textLength: 4 } }),
    pg('blank', { meta: { media: 0, textLength: 0 } }),
    pg('fail', { status: 'failed', meta: { media: 3, textLength: 0 } })];
  assert.deepEqual(pages.filter(isImagePage).map((p) => p.id), ['menu']);
  const store = memoryStore({ project: { id: 'p1', settings: {} }, sites: [{ id: 's1' }] });
  store.db.blobs = { 'menu.jpg': img };
  const spec = await buildFunctionSpec({ site: { id: 's1', name: 'A', origin: 'https://a.example' }, pages, devices: ['desktop'], store, model: 'gpt-5-mini' });
  const content = spec.input[0].content;
  assert.equal(content.filter((c) => c.type === 'input_image').length, 1);
  assert.match(content[1].text, /\[頁面截圖\] pageId=menu \/menu/);
  assert.deepEqual(spec.meta.imagePages, ['menu']);
  assert.match(spec.instructions, /依頁面截圖/);
  const out = spec.postProcess({ summary: 's', flows: [], formIssues: [], dataGaps: [], features: [{ name: '價格資訊', value: 'yes', detail: '菜單圖片列出各尺寸價格', evidence: [{ pageId: 'menu' }] }, { name: '站內搜尋', value: 'yes', detail: '首頁有搜尋', evidence: [{ pageId: 'home' }] }] });
  assert.equal(out.features.find((f) => f.name === '價格資訊').detail, '菜單圖片列出各尺寸價格（依頁面截圖）');
  assert.equal(out.features.find((f) => f.name === '站內搜尋').detail, '首頁有搜尋');
});

test('功能判定：其他頁面也附截圖（每種頁面類型先取 1 張，每站最多 8 張），找不到的功能標 not_found（畫面顯示「無」）', async () => {
  const { buildFunctionSpec } = await import('../src/agents/function.js');
  const img = await sharp({ create: { width: 1280, height: 1600, channels: 3, background: '#eee' } }).jpeg().toBuffer();
  const cats = ['home', 'listing', 'listing', 'listing', 'detail', 'detail', 'form', 'contact', 'other', 'article', 'about'];
  const pages = cats.map((c, i) => ({ id: `p${i}`, site_id: 's1', url: `https://a.example/p${i}`, path: `/p${i}`, title: `p${i}`, depth: c === 'home' ? 0 : 1, category: c, status: 'done', source: 'link', shots: { desktop: `p${i}.jpg` }, meta: { media: 2, textLength: 900 }, text_excerpt: 'x'.repeat(900) }));
  const store = memoryStore({ project: { id: 'p1', settings: {} }, sites: [{ id: 's1' }] });
  store.db.blobs = Object.fromEntries(pages.map((p) => [`${p.id}.jpg`, img]));
  const spec = await buildFunctionSpec({ site: { id: 's1', name: 'A', origin: 'https://a.example' }, pages, devices: ['desktop'], store, model: 'gpt-5-mini' });
  const labels = spec.input[0].content.filter((c) => c.type === 'input_text' && c.text.startsWith('[頁面截圖]')).map((c) => c.text.split(' ')[1].replace('pageId=', ''));
  assert.equal(labels.length, 8);
  const catOf = Object.fromEntries(pages.map((p) => [p.id, p.category]));
  assert.deepEqual([...new Set(labels.map((id) => catOf[id]))].sort(), ['about', 'article', 'contact', 'detail', 'form', 'home', 'listing', 'other'].sort(), '每種頁面類型先取 1 張');
  assert.match(spec.instructions, /看完所有頁面文字與截圖仍找不到 → not_found（畫面顯示為「無」）/);
  // 一般頁面截圖的依據不加註「依頁面截圖」（只有圖片為主的頁面加註）
  const out = spec.postProcess({ summary: 's', flows: [], formIssues: [], dataGaps: [], features: [{ name: '站內搜尋', value: 'yes', detail: '首頁有搜尋框', evidence: [{ pageId: 'p0' }] }] });
  assert.equal(out.features.find((f) => f.name === '站內搜尋').detail, '首頁有搜尋框');
  assert.equal(out.features.find((f) => f.name === '線上付款').value, 'not_found');
});

test('共用重試規則：暫時錯誤重試、格式被截斷時加大輸出上限、Key 無效不重試且訊息不含金鑰', async () => {
  const { callWithRetry } = await import('../src/agents/runtime.js');
  let n = 0; const seen = [];
  const flaky = async (req) => { seen.push(req.maxOutputTokens); n++; if (n === 1) throw Object.assign(new Error('x'), { status: 503 }); if (n === 2) throw Object.assign(new Error('Unterminated string in JSON'), { name: 'ModelBehaviorError' }); return { output: 'ok', usage: {} }; };
  const r = await callWithRetry(flaky, { name: 't', maxOutputTokens: 1000 }, { sleepFn: async () => {} });
  assert.equal(r.output, 'ok'); assert.deepEqual(seen, [1000, 1000, 1600]);
  let m = 0;
  await assert.rejects(callWithRetry(async () => { m++; throw Object.assign(new Error('bad key sk-abcdefghijk12345'), { status: 401 }); }, { name: 't' }, { sleepFn: async () => {} }), (e) => /API Key 無效/.test(e.message) && !e.message.includes('sk-abc'));
  assert.equal(m, 1);
});
