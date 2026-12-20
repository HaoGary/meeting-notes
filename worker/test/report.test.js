import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReportSpec, ReportSchema } from '../src/agents/report.js';
import { zodTextFormat } from 'openai/helpers/zod';

const sites = [{ id: 'a', name: '我方站', is_own: true }, { id: 'b', name: '競品B', is_own: false }];
const pagesById = new Map([['p1', { id: 'p1', site_id: 'a', path: '/', title: '首頁' }], ['p2', { id: 'p2', site_id: 'b', path: '/pay', title: '付款' }]]);
const results = {
  compare: {
    summary: '我方搜尋較完整', perSite: { a: { strengths: [{ text: '篩選完整', evidence: [{ pageId: 'p1', siteId: 'a' }] }], weaknesses: [{ text: '表單被遮擋', evidence: [{ pageId: 'p1', siteId: 'a' }] }] } },
    highlights: [{ title: '會員入口', detail: '競品B 較完整', evidence: [{ pageId: 'p2', siteId: 'b' }] }],
    matrix: [{ feature: '線上付款', values: { a: 'not_found', b: 'yes' } }, { feature: '站內搜尋', values: { a: 'yes', b: 'yes' } }],
  },
  optimize: { items: [
    { id: 'o1', title: '解除表單遮擋', priority: 'P1', impact: '高', cost: '低', current: '表單被遮擋', offTopic: false, ownEvidence: [{ pageId: 'p1', siteId: 'a' }] },
    { id: 'o2', title: '補上 App 下載', priority: 'P0', impact: '高', cost: '低', current: '未發現 App', offTopic: true },
    { id: 'o3', title: '加入線上付款', priority: 'P2', impact: '中', cost: '高', current: '未發現付款', offTopic: false },
  ] },
  market: { metrics: [{ id: 'D1', industry: '旅行業', label: '旺季月份', text: '3 月、12 月', source: '財政部電子發票開放資料' }], opportunities: [{ title: '季節入口', detail: '旺季導流', metrics: [{ id: 'D1', label: '旅行業・旺季月份', text: '3 月、12 月' }] }] },
};
const threats = [{ id: 't1', name: '競品加碼促銷', level: 'high', score: 16, status: 'confirmed', impactText: '顧客比價流失', eventIds: ['e1'] }, { id: 't2', name: '法規變動', level: 'low', score: 2, status: 'potential', eventIds: [] }];
const events = [{ id: 'e1', source_key: 'tavily_news', title: '競品B 早鳥優惠', occurred_at: '2026-12-04', evidence: [{ type: 'news', url: 'https://news.example/1', domain: 'news.example' }] }];
const spec = () => buildReportSpec({ project: { name: 'P', description: '分析首頁搜尋與篩選' }, sites, results, threats, events, limitations: ['KKday 資料不足'], pagesById, model: 'm' });

test('報告 Agent：輸入有來源編號（比較、功能差距、改善建議、市場、威脅、事件）', () => {
  const s = spec();
  const text = s.input[0].content[0].text;
  for (const re of [/C1｜我方優點：篩選完整/, /C2｜我方缺點：表單被遮擋/, /H1｜關鍵差異（其他）：會員入口/, /G1｜功能差距：線上付款（競品B有/, /O2｜改善建議（其他）｜P0/, /D1｜市場指標｜旅行業・旺季月份｜3 月、12 月/, /P1｜市場機會（AI 推論）/,
    /T1｜威脅｜高風險 16｜已確認｜競品加碼促銷.*相關事件：E1/, /E1｜事件｜2026-12-04｜新聞（news.example）｜競品B 早鳥優惠/, /資料限制：KKday 資料不足/, /使用者的分析說明/]) assert.match(text, re);
  assert.ok(!/站內搜尋/.test(text.split('來源清單')[1].split('O1')[0].replace(/G\d.*\n/g, '')), '雙方都有的功能不列為差距');
  assert.match(s.instructions, /合併重複與相似的內容/);
  zodTextFormat(ReportSchema, 'r'); // 結構化輸出可轉換
  assert.equal(buildReportSpec({ project: {}, sites, results: {}, pagesById, model: 'm' }).insufficient, '比較與改善建議都沒有完成，無法產生報告');
});

test('報告 Agent：來源驗證、事實降級、數字檢查、優先順序與急迫性由程式計算', () => {
  const s = spec();
  const out = s.postProcess({
    headline: '我方搜尋領先，但付款與促銷落後（C1、O3）',
    findings: [
      { text: '表單被 Cookie 提示遮擋', type: 'fact', refs: ['c2'] },
      { text: '旺季在 3 月、12 月', type: 'fact', refs: ['D1'] },
      { text: '促銷威脅升高', type: 'fact', refs: ['T1'] }, // 威脅是推論來源 → 改為推論
      { text: '沒有來源', type: 'fact', refs: ['Z9'] },
      { text: '轉換率下降 20%', type: 'inference', refs: ['C2'] }, // 來源沒有的數字
      { text: '競品會員入口較完整', type: 'fact', refs: ['H1'] }, // 只引用主題以外的來源：不列入核心發現
    ],
    insights: [{ title: '旺季促銷放大影響', finding: '競品加碼促銷', why: '旺季比價', impact: '我方缺少入口', refs: ['T1', 'D1', 'E1'] }],
    strengths: [{ text: '篩選完整', refs: ['C1'] }], weaknesses: [{ text: '表單被遮擋', refs: ['C2', 'O1'] }],
    market: [{ kind: 'opportunity', text: '旺季導流', refs: ['P1'] }, { kind: 'opportunity', text: '促銷應對', refs: ['T1'] }, { kind: 'threat', text: '法規', refs: ['T2'] }],
    recommendations: [
      { title: '補上 App 下載', solves: '缺入口', refs: ['O2'] }, // 主題以外：P0 降為 P1
      { title: '解除表單遮擋', solves: '表單填寫受阻', refs: ['O1', 'T1'] }, // P1＋高風險威脅 → P0
      { title: '加入線上付款', solves: '付款缺口', refs: ['O3'] }, // P2
      { title: '強化旺季入口', solves: '旺季導流', refs: ['P1'] }, // 沒有對應改善建議：P2
      { title: '沒有依據', solves: 'x', refs: [] },
    ],
    conclusion: { situation: '搜尋領先、付款落後', nextSteps: ['解除表單遮擋', '評估線上付款', '追蹤競品促銷'] },
  });
  assert.equal(out.headline, '我方搜尋領先，但付款與促銷落後', '移除來源編號');
  assert.deepEqual(out.findings.map((x) => [x.text, x.type]), [['表單被 Cookie 提示遮擋', 'fact'], ['旺季在 3 月、12 月', 'fact'], ['促銷威脅升高', 'inference']]);
  assert.deepEqual(out.findings[0].sources, [{ type: 'page', pageId: 'p1', siteId: 'a', device: null }]);
  assert.deepEqual(out.findings[1].sources, [{ type: 'metric', label: '旅行業・旺季月份', text: '3 月、12 月', source: '財政部電子發票開放資料' }]);
  assert.equal(out._dropped, 4);
  assert.deepEqual(out.insights[0].sources.map((x) => x.type), ['threat', 'metric', 'news']);
  assert.equal(out.insights[0].sources[2].url, 'https://news.example/1');
  // 市場章節由程式帶入原文（市場機會、威脅），不由 AI 重寫
  assert.deepEqual(out.market.map((x) => [x.text, x.kind, x.urgency]), [['競品加碼促銷：顧客比價流失', 'threat', 'high'], ['季節入口：旺季導流', 'opportunity', 'medium'], ['法規變動', 'threat', 'low']]);
  assert.deepEqual(out.recommendations.map((x) => [x.title, x.priority, x.raised, x.cost]), [['解除表單遮擋', 'P0', true, '低'], ['補上 App 下載', 'P1', false, '低'], ['強化旺季入口', 'P2', false, null], ['加入線上付款', 'P2', false, '高']]);
  assert.deepEqual(out.recommendations[0].actionIds, ['o1']); assert.equal(out.recommendations[1].offTopic, true);
  assert.deepEqual(out.conclusion.nextSteps, ['解除表單遮擋', '評估線上付款', '追蹤競品促銷']);
  assert.deepEqual(out.limitations, ['KKday 資料不足']); assert.deepEqual(out.target, { siteId: 'a', name: '我方站' });
});

test('報告 Agent：P0 最多 3 項（與改善建議一致）；沒有改善建議對應的不列 P0', () => {
  const many = { ...results, optimize: { items: [1, 2, 3, 4].map((i) => ({ id: `o${i}`, title: `建議${i}`, priority: 'P0', impact: '高', cost: '低', current: 'c' })) } };
  const s = buildReportSpec({ project: { name: 'P' }, sites, results: many, threats, events, pagesById, model: 'm' });
  const out = s.postProcess({ headline: 'h', findings: [], insights: [], strengths: [], weaknesses: [], market: [], conclusion: { situation: 's', nextSteps: [] },
    recommendations: [...[1, 2, 3, 4].map((i) => ({ title: `建議${i}`, solves: 's', refs: [`O${i}`] })), { title: '只有威脅', solves: 's', refs: ['T1'] }] });
  assert.deepEqual(out.recommendations.map((x) => x.priority), ['P0', 'P0', 'P0', 'P1', 'P1']);
  assert.equal(out.recommendations.find((x) => x.title === '只有威脅').priority, 'P1', '高風險威脅提高一級，但沒有改善建議對應最高 P1');
});

test('報告 Agent：功能差距附競品頁面依據；主題以外的洞察不採用', () => {
  const gaps = [{ feature: '線上付款', text: '我方擷取頁面中未發現「線上付款」，競品B 有提供', evidence: [{ pageId: 'p2', siteId: 'b' }] }, { feature: '會員登入', text: '我方擷取頁面中未發現「會員登入」，競品B 有提供', evidence: [{ pageId: 'p2', siteId: 'b' }] }];
  const s = buildReportSpec({ project: { name: 'P', description: '分析首頁搜尋與篩選' }, sites, results, threats, events, gaps, pagesById, model: 'm' });
  const text = s.input[0].content[0].text;
  assert.match(text, /G1｜功能差距：我方擷取頁面中未發現「線上付款」/); assert.match(text, /G2｜功能差距（其他）：我方擷取頁面中未發現「會員登入」/);
  const out = s.postProcess({ headline: 'h', findings: [], strengths: [], market: [], recommendations: [], conclusion: { situation: 's', nextSteps: [] },
    weaknesses: [{ text: '未發現線上付款', refs: ['G1'] }],
    insights: [{ title: '會員', finding: '會員入口', why: 'w', impact: 'i', refs: ['G2', 'H1'] }, { title: '付款', finding: '付款', why: 'w', impact: 'i', refs: ['G1'] }] });
  assert.deepEqual(out.weaknesses[0].sources, [{ type: 'page', pageId: 'p2', siteId: 'b', device: null }]);
  assert.deepEqual(out.insights.map((x) => x.title), ['付款']);
});

test('改善建議排序：延續既有優勢（keep）最高 P2', async () => {
  const { rankItems } = await import('../src/agents/verify.js');
  const out = rankItems([{ title: 'a', impact: '高', confidence: '高', cost: '低', keep: true }, { title: 'b', impact: '高', confidence: '高', cost: '低' }]);
  assert.deepEqual(out.map((x) => [x.title, x.priority]), [['b', 'P0'], ['a', 'P2']]);
});

test('報告 Agent：延續優勢不列為建議；沒有引用威脅的「威脅」不採用', () => {
  const r2 = { ...results, optimize: { items: [{ id: 'o1', title: '保留篩選', priority: 'P2', impact: '中', cost: '低', current: '篩選完整', keep: true }, { id: 'o2', title: '補上評價', priority: 'P0', impact: '高', cost: '中', current: '未見評價' }] } };
  const s = buildReportSpec({ project: { name: 'P', description: '分析首頁搜尋' }, sites, results: r2, threats, events, pagesById, model: 'm' });
  assert.match(s.input[0].content[0].text, /O1｜改善建議（延續優勢）｜P2/);
  const out = s.postProcess({ headline: 'h', findings: [], insights: [], strengths: [], weaknesses: [], conclusion: { situation: 's', nextSteps: [] },
    market: [{ kind: 'threat', text: '資料低估市場', refs: ['D1'] }, { kind: 'threat', text: '競品促銷', refs: ['T1'] }],
    recommendations: [{ title: '保留篩選', solves: 's', refs: ['O1'] }, { title: '補上評價', solves: 's', refs: ['O2'] }] });
  assert.deepEqual(out.recommendations.map((x) => x.title), ['補上評價']);
  assert.ok(!out.market.some((x) => x.text === '資料低估市場'), 'AI 寫的市場項目不採用（市場章節由程式帶入）');
});

test('報告 Agent：「未發現」類來源的劣勢保留「擷取頁面未見」前提', async () => {
  const { keepNotFound } = await import('../src/agents/report.js');
  assert.equal(keepNotFound('缺少評價／口碑資訊。'), '擷取頁面未見評價／口碑資訊。');
  assert.equal(keepNotFound('擷取頁面未發現 App'), '擷取頁面未發現 App');
  assert.equal(keepNotFound('KKday 搜尋結果信任訊號最明顯'), 'KKday 搜尋結果信任訊號最明顯', '不是「我方缺少」的寫法不改寫');
  const gaps = [{ feature: '評價', text: '我方擷取頁面中未發現「評價」，競品B 有提供', evidence: [{ pageId: 'p2', siteId: 'b' }] }];
  const s = buildReportSpec({ project: { name: 'P' }, sites, results, threats, events, gaps, pagesById, model: 'm' });
  const out = s.postProcess({ headline: 'h', findings: [{ text: '缺少評價', type: 'fact', refs: ['G1'] }], insights: [], strengths: [], market: [], recommendations: [], conclusion: { situation: 's', nextSteps: [] },
    weaknesses: [{ text: '缺少評價', refs: ['G1'] }, { text: '表單被遮擋', refs: ['C2'] }] });
  assert.deepEqual(out.weaknesses.map((x) => x.text), ['擷取頁面未見評價', '表單被遮擋']);
  assert.equal(out.findings[0].text, '擷取頁面未見評價');
});

test('資料完整度：缺少關鍵頁面類型、只有手動截圖、重複頁面自動列為資料限制', async () => {
  const { coverageLimits } = await import('../src/agents/coverage.js');
  const pages = [
    { site_id: 'a', status: 'done', category: 'search', source: 'link', url: 'https://a.com/search' }, { site_id: 'a', status: 'done', category: 'detail', source: 'link', url: 'https://a.com/d/1' }, { site_id: 'a', status: 'done', category: 'form', source: 'link', url: 'https://a.com/form' },
    { site_id: 'b', status: 'done', category: 'listing', source: 'link', url: 'https://b.com/c/hk?fr=1' }, { site_id: 'b', status: 'done', category: 'listing', source: 'link', url: 'https://b.com/c/hk?fr=2' },
    { site_id: 'b', status: 'done', category: 'detail', source: 'manual', url: 'manual://1' }, { site_id: 'b', status: 'failed', category: 'form', source: 'link', url: 'https://b.com/form' },
  ];
  assert.deepEqual(coverageLimits({ sites, pages }), ['競品B：未擷取到搜尋結果頁（只有分類列表頁）、表單或聯絡頁；只有手動截圖（商品詳情頁 1 張）；2 個擷取頁面中有 1 頁重複']);
});

test('市場指標：單月年增率沒有搭配近 12 個月年增率時不能作為依據', async () => {
  const { monthWithTrend } = await import('../src/agents/market.js');
  const m = { D4: { key: 'yoyPeriod', code: '79' }, D5: { key: 'yoyMonth', code: '79' }, D8: { key: 'peakMonths', code: '79' } };
  const get = (id) => m[id];
  assert.deepEqual(monthWithTrend(['D5'], get), []);
  assert.deepEqual(monthWithTrend(['D5', 'D8'], get), ['D8']);
  assert.deepEqual(monthWithTrend(['D4', 'D5'], get), ['D4', 'D5']);
  // 報告：只引用單月年增率的市場項目不採用
  const r2 = { ...results, market: { metrics: [{ id: 'D1', industry: '旅行業', key: 'yoyMonth', code: '79', label: '最新月年增率', text: '+28.0%' }], opportunities: [] } };
  const s = buildReportSpec({ project: { name: 'P' }, sites, results: r2, threats, events, pagesById, model: 'm' });
  const out = s.postProcess({ headline: 'h', insights: [], strengths: [], weaknesses: [], recommendations: [], conclusion: { situation: 's', nextSteps: [] },
    market: [], findings: [{ text: '最新月年增率 +28.0%，可加強承接', type: 'fact', refs: ['D1'] }] });
  assert.deepEqual(out.findings, []);
});

test('技術檢測：超過門檻才列為問題（實驗室數據）；摘要；走查失敗列入資料限制；產品定位提供給 Agent', async () => {
  const { techFacts, techSummary, methodOf } = await import('../src/agents/facts.js');
  const { coverageLimits } = await import('../src/agents/coverage.js');
  const { profileText } = await import('../src/agents/common.js');
  const pg = (id, perf) => ({ id, site_id: 'a', status: 'done', url: `https://a.com/${id}`, category: 'home', source: 'start', meta: { perf } });
  const byId = new Map([pg('x1', { lcp: 5200, cls: 0.3, ttfb: 400, bytes: 6e6, jsErrors: 2 }), pg('x2', { lcp: 4800, cls: 0.02, ttfb: 300, bytes: 1e6, jsErrors: 0 }), pg('x3', { lcp: 1200, cls: 0, ttfb: 200, bytes: 1e6, jsErrors: 0 })].map((p) => [p.id, p]));
  const f = techFacts({ id: 'a' }, byId);
  assert.deepEqual(f.map((x) => [x.src, x.severity]), [['tech:lcp', 'medium'], ['tech:cls', 'medium'], ['tech:bytes', 'low'], ['tech:js', 'low']]);
  assert.equal(f[0].text, '主要內容載入偏慢：最大內容繪製（LCP）中位數 4.8 秒，超過建議的 2.5 秒（3 頁，實驗室數據）');
  assert.deepEqual(f[0].evidence, ['x1', 'x2']); assert.equal(methodOf(f[0]), '技術檢測（實驗室數據）');
  assert.deepEqual(techSummary([{ id: 'a' }, { id: 'b' }], byId), { a: { pages: 3, lcp: 4800, cls: 0.3, ttfb: 300, bytes: 1e6, jsErrorPages: 1 } });
  assert.deepEqual(coverageLimits({ sites: [{ id: 'a', name: 'A' }], pages: [...byId.values()].map((p) => ({ ...p, category: 'search' })), tasks: ['find'], keyword: '日本' }), ['A：無法自動完成搜尋走查（關鍵字「日本」）']);
  assert.deepEqual(coverageLimits({ sites: [{ id: 'a', name: 'A' }], pages: [...byId.values()].map((p) => ({ ...p, category: 'search', meta: {} })), tasks: ['find'], keyword: '日本' }), [], '還沒以新版重新擷取：不判斷走查');
  assert.equal(profileText({ settings: { positioning: '中高價位團體旅遊', audience: '45 歲以上家庭客' } }), '我方產品定位：中高價位團體旅遊；目標客群：45 歲以上家庭客（與定位、客群不符的競品功能是策略差異，不是我方缺點）');
  assert.equal(profileText({ settings: {} }), null);
});

test('低估產業（旅行業）的縣市指標：不交給 AI，任何主張都視為誤用', async () => {
  const { aiHidden, misusedMetric } = await import('../src/agents/market.js');
  const city = { key: 'topCities', code: '79', text: '臺北市 87.7%' };
  assert.equal(aiHidden(city), true); assert.equal(misusedMetric(city, '強化北部服務提示'), true);
  assert.equal(aiHidden({ ...city, code: '56' }), false); assert.equal(misusedMetric({ ...city, code: '56' }, '強化北部門市'), false);
});

test('報告：口碑結論中的改善機會帶入市場章節（V 編號換成報告的編號）', () => {
  const voc = { themes: [{ id: 'V1', topic: '資訊透明', sources: 3, views: 1, negative: 2, positive: 0, neutral: 1, domains: 3, multi: true, brands: [], samples: ['R1'] }],
    items: [{ code: 'R1', point: '費用明細不清楚', url: 'https://f.example/1', title: 't', domain: 'f.example' }],
    insights: [{ kind: '改善機會', text: '搜尋結果前置費用明細', refs: ['V1'], weak: false }, { kind: '產業共通痛點', text: '費用不透明', refs: ['V1'], weak: false }] };
  const s = buildReportSpec({ project: { name: 'P' }, sites, results: { ...results, market: { metrics: [], opportunities: [], voc } }, threats: [], events: [], pagesById, model: 'm' });
  const out = s.postProcess({ headline: 'h', findings: [], insights: [], strengths: [], weaknesses: [], recommendations: [], conclusion: { situation: 's', nextSteps: [] } });
  assert.deepEqual(out.market.map((x) => [x.kind, x.text, x.refs]), [['opportunity', '搜尋結果前置費用明細', ['V1']]]);
  assert.equal(out.market[0].sources[0].url, 'https://f.example/1');
});

test('跨網站 Agent 快取：輸入相同時沿用上次的結果（費用 0），輸入不同或版本不同時重新分析', async () => {
  const { createRuntime, projectFingerprint } = await import('../src/agents/runtime.js');
  const { loadPricing } = await import('../src/agents/pricing.js'); const pricing = loadPricing({});
  const { memoryStore } = await import('./fixtures.js');
  const store = memoryStore({ project: { id: 'p1', name: 'P', settings: {} }, sites: [] });
  const { z } = await import('zod');
  let calls = 0;
  const callModel = async () => { calls++; return { output: { a: 'x' }, usage: { input: 100, cached: 0, output: 10 } }; };
  const spec = (text) => ({ agent: 'compare', siteId: null, model: 'gpt-5.5', schema: z.object({ a: z.string() }), instructions: 'i', input: [{ role: 'user', content: [{ type: 'input_text', text }] }], maxOutputTokens: 100, estInputTokens: 100, reuse: true });
  const rt1 = createRuntime({ store, projectId: 'p1', runNo: 1, budgetUsd: 2, pricing, callModel });
  await rt1.runAgent(spec('same'));
  const rt2 = createRuntime({ store, projectId: 'p1', runNo: 2, budgetUsd: 2, pricing, callModel });
  const r = await rt2.runAgent(spec('same'));
  assert.deepEqual([calls, r.cached, r.costUsd], [1, true, 0]);
  assert.match(store.db.agentRuns.at(-1).note, /沿用第 1 次分析的結果/);
  await createRuntime({ store, projectId: 'p1', runNo: 3, budgetUsd: 2, pricing, callModel }).runAgent(spec('changed'));
  assert.equal(calls, 2, '輸入不同：重新分析');
  const fp = projectFingerprint(spec('same')); process.env.CA_WORKER_VERSION = 'new'; assert.notEqual(projectFingerprint(spec('same')), fp, '版本不同：比對碼不同'); delete process.env.CA_WORKER_VERSION;
});
