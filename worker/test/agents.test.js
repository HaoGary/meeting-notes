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
  assert.equal(sufficiency('design', pages), '沒有可用的樣式數據');
  assert.equal(sufficiency('function', [page('a')]), '成功擷取的頁面少於 2 頁，無法分析操作流程');
  assert.deepEqual(sampleGaps([page('a'), page('b', { status: 'failed' })]), ['只有 1 頁成功擷取，樣本較少，結論僅供參考', '有 1 頁擷取失敗，未納入分析']);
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
    scores: { firstImpression: { score: 72, confidence: 'medium', reason: '首屏有搜尋' }, navigation: { score: 60, confidence: 'medium', reason: 'x' }, readability: { score: 70, confidence: 'high', reason: 'x' },
      cta: { score: 55, confidence: 'medium', reason: 'x' }, trust: { score: null, confidence: 'low', reason: '看不到評價區' }, accessibility: { score: 50, confidence: 'low', reason: 'x' } },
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
  assert.deepEqual(r.issues.map((x) => x.title), ['高', '低']);
  assert.deepEqual(r.strengths.map((x) => x.text), ['首屏搜尋明顯']);
  assert.ok(r.dataGaps.includes('沒有 Mobile 截圖，未評估手機版體驗') && r.dataGaps.includes('無法判斷手機版'));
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
