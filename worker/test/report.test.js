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
  assert.match(s.instructions, /同一件事只寫一次/);
  assert.ok(!/比較摘要/.test(text), '比較摘要與 C／H／G 重複，不再傳入');
  zodTextFormat(ReportSchema, 'r'); // 結構化輸出可轉換
  assert.equal(buildReportSpec({ project: {}, sites, results: {}, pagesById, model: 'm' }).insufficient, '比較與改善建議都沒有完成，無法產生報告');
});

test('報告 Agent（0.45.0）：只留 3–5 項核心結論；來源驗證、沒有事實支持的推論剔除、數字檢查、重述剔除、粗體整理、重要性排序', () => {
  const s = spec();
  assert.match(s.instructions, /30 秒內掌握重點/);
  assert.match(s.instructions, /不要照抄來源的句子/);
  const out = s.postProcess({ findings: [
    { kind: '風險', text: '競品旺季**加碼促銷**，比價顧客可能流失（T1）。', basis: 'fact', refs: ['T1', 'E1'] },
    { kind: '差異', text: '**表單被遮擋**讓諮詢在最後一步中斷，是最直接的轉換損失。', basis: 'fact', refs: ['c2', 'O1'] },
    { kind: '影響', text: '沒有來源', basis: 'fact', refs: ['Z9'] },
    { kind: '影響', text: '轉換率可能下降 **20%**。', basis: 'inference', refs: ['C2'] }, // 來源沒有的數字
    { kind: '差異', text: '競品會員入口較完整，會員回訪較有利。', basis: 'fact', refs: ['H1'] }, // 只引用主題以外的來源
    { kind: '差異', text: '擷取頁面未見付款，想立即成交的顧客可能流向競品。', basis: 'fact', refs: ['G1'] }, // 只有「未發現」類來源：沒有事實支持
    { kind: '機會', text: '旺季前加入檔期入口可承接需求。', basis: 'inference', refs: ['P1'] }, // AI 市場推論：沒有事實支持
    { kind: '機會', text: '**3 月、12 月**是旺季，旺季前加開**主題入口**能承接檢索高峰。', basis: 'inference', refs: ['D1', 'P1'] },
    { kind: '差異', text: '篩選完整。', basis: 'fact', refs: ['C1'] }, // 照抄來源：其他分頁已呈現
  ] });
  assert.equal(out.v, 3);
  assert.deepEqual(out.findings.map((x) => [x.kind, x.basis]), [['風險', 'fact'], ['差異', 'fact'], ['機會', 'inference']], '依重要性排序（高風險威脅最前）');
  assert.equal(out.findings[0].text, '競品旺季**加碼促銷**，比價顧客可能流失。', '移除來源編號、保留粗體');
  assert.deepEqual(out.findings[0].sources.map((x) => x.type), ['threat', 'news']);
  assert.equal(out.findings[0].urgency, 'high');
  assert.deepEqual(out.findings[1].sources, [{ type: 'page', pageId: 'p1', siteId: 'a', device: null }]);
  assert.ok(!('score' in out.findings[0]), '內部排序分數不寫入結果');
  assert.equal(out._dropped, 6);
  assert.deepEqual(out.limitations, ['KKday 資料不足']); assert.deepEqual(out.target, { siteId: 'a', name: '我方站' });
  for (const k of ['conclusion', 'insights', 'opportunities', 'risks', 'actions']) assert.ok(!(k in out), `不再產生 ${k}`);
});

test('報告 Agent：粗體只保留成對且最多 3 處；最多 2 句；最多 5 項；同一件事只留一項；已確認的高風險威脅未被引用時由程式補上', async () => {
  const { boldClean, shorten } = await import('../src/agents/report.js');
  assert.equal(boldClean('**甲**、**乙**、**丙**、**丁**'), '**甲**、**乙**、**丙**、丁');
  assert.equal(boldClean('**未成對 與 文字'), '未成對 與 文字');
  assert.equal(boldClean('**這一段粗體實在太長了超過十六個字的內容**結尾'), '這一段粗體實在太長了超過十六個字的內容結尾');
  assert.equal(shorten('一。二。三。'), '一。二。');
  const s = spec();
  const out = s.postProcess({ findings: [
    { kind: '差異', text: '**表單遮擋**讓諮詢在送出前中斷，直接損失詢問。', basis: 'fact', refs: ['C2', 'O1'] },
    { kind: '影響', text: '表單遮擋導致諮詢流失，影響業務接單。', basis: 'inference', refs: ['O1', 'C2'] }, // 同一件事
    ...['甲', '乙', '丙', '丁', '戊'].map((x) => ({ kind: '機會', text: `**3 月、12 月**旺季前推出${x}方案可提早卡位需求。`, basis: 'inference', refs: ['D1'] })),
  ] });
  assert.ok(out.findings.length <= 5);
  assert.equal(out.findings.filter((x) => /表單/.test(x.text)).length, 1);
  const auto = out.findings.find((x) => x.auto);
  assert.equal(auto.text, '**競品加碼促銷**（高風險）：顧客比價流失。'); assert.equal(auto.kind, '風險'); assert.equal(out.findings[0], auto, '高風險威脅排最前');
});

test('報告 Agent：功能差距附競品頁面依據；主題以外與只有「未發現」來源的結論不採用；未發現搭配事實來源時保留「擷取頁面未見」前提', () => {
  const gaps = [{ feature: '線上付款', text: '我方擷取頁面中未發現「線上付款」，競品B 有提供', evidence: [{ pageId: 'p2', siteId: 'b' }] }, { feature: '會員登入', text: '我方擷取頁面中未發現「會員登入」，競品B 有提供', evidence: [{ pageId: 'p2', siteId: 'b' }] }];
  const s = buildReportSpec({ project: { name: 'P', description: '分析首頁搜尋與篩選' }, sites, results, threats: [], events: [], gaps, pagesById, model: 'm' });
  const text = s.input[0].content[0].text;
  assert.match(text, /G1｜功能差距：我方擷取頁面中未發現「線上付款」/); assert.match(text, /G2｜功能差距（其他）：我方擷取頁面中未發現「會員登入」/);
  const out = s.postProcess({ findings: [
    { kind: '差異', text: '會員入口落後。', basis: 'inference', refs: ['G2', 'H1'] },
    { kind: '差異', text: '缺少付款會讓想立即成交的顧客離開。', basis: 'fact', refs: ['G1'] },
    { kind: '風險', text: '缺少付款，加上表單被遮擋，成交前兩個關卡都可能流失顧客。', basis: 'fact', refs: ['G1', 'C2'] },
  ] });
  assert.deepEqual(out.findings.map((x) => [x.text, x.basis]), [['擷取頁面未見付款，加上表單被遮擋，成交前兩個關卡都可能流失顧客。', 'fact']]);
  assert.deepEqual(out.findings[0].sources, [{ type: 'page', pageId: 'p2', siteId: 'b', device: null }, { type: 'page', pageId: 'p1', siteId: 'a', device: null }]);
});

test('報告 Agent：品牌定位的差異化機會可作為依據（B 編號，有頁面或評價依據才算有力依據）', () => {
  const positioning = { opportunities: [
    { kind: 'mismatch', text: '我方設定中高價團旅，但外部訊息常見折扣促銷印象', evidence: [{ type: 'setting', key: 'positioning' }, { type: 'voc', url: 'https://r.example/1', domain: 'r.example', sourceType: 'expert', point: '走經濟實惠路線' }] },
    { kind: 'gap', text: '只有廣告支持的機會', evidence: [{ type: 'voc', url: 'https://ad.example/1', domain: 'ad.example', sourceType: 'ad', point: 'x' }] },
  ] };
  const s = buildReportSpec({ project: { name: 'P' }, sites, results: { ...results, positioning }, threats: [], events: [], pagesById, model: 'm' });
  assert.match(s.input[0].content[0].text, /B1｜品牌定位（AI 推論）｜定位落差｜我方設定中高價團旅/);
  const out = s.postProcess({ findings: [
    { kind: '風險', text: '**價格定位**與外部印象不一致，促銷訊息可能稀釋中高價團旅的品牌。', basis: 'fact', refs: ['B1'] },
    { kind: '機會', text: '只有廣告支持的方向。', basis: 'inference', refs: ['B2'] },
  ] });
  assert.deepEqual(out.findings.map((x) => [x.kind, x.basis]), [['風險', 'inference']], 'B 不是事實類來源：fact 降為 inference；只有廣告依據的剔除');
  assert.equal(out.findings[0].sources[0].url, 'https://r.example/1');
});

test('改善建議排序：延續既有優勢（keep）最高 P2', async () => {
  const { rankItems } = await import('../src/agents/verify.js');
  const out = rankItems([{ title: 'a', impact: '高', confidence: '高', cost: '低', keep: true }, { title: 'b', impact: '高', confidence: '高', cost: '低' }]);
  assert.deepEqual(out.map((x) => [x.title, x.priority]), [['b', 'P0'], ['a', 'P2']]);
});

test('報告 Agent：「未發現」類來源保留「擷取頁面未見」前提', async () => {
  const { keepNotFound } = await import('../src/agents/report.js');
  assert.equal(keepNotFound('缺少評價／口碑資訊。'), '擷取頁面未見評價／口碑資訊。');
  assert.equal(keepNotFound('擷取頁面未發現 App'), '擷取頁面未發現 App');
  assert.equal(keepNotFound('KKday 搜尋結果信任訊號最明顯'), 'KKday 搜尋結果信任訊號最明顯', '不是「我方缺少」的寫法不改寫');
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
  const out = s.postProcess({ findings: [{ kind: '機會', text: '最新月年增率 **+28.0%**，可加強承接。', basis: 'fact', refs: ['D1'] }] });
  assert.deepEqual(out.findings.filter((x) => !x.auto), []);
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

test('報告：口碑結論中的改善機會作為輸入（AI 推論，依據換成報告的 V 編號）；只有單一來源口碑支持的結論不採用', () => {
  const voc = { themes: [{ id: 'V1', topic: '資訊透明', sources: 3, views: 1, negative: 2, positive: 0, neutral: 1, domains: 3, multi: true, brands: [], samples: ['R1'] }, { id: 'V2', topic: '客服', sources: 1, views: 0, negative: 1, positive: 0, neutral: 0, domains: 1, multi: false, brands: [], samples: ['R1'] }],
    items: [{ code: 'R1', point: '費用明細不清楚', url: 'https://f.example/1', title: 't', domain: 'f.example' }],
    insights: [{ kind: '改善機會', text: '搜尋結果前置費用明細', refs: ['V1'], weak: false }, { kind: '產業共通痛點', text: '費用不透明', refs: ['V1'], weak: false }] };
  const s = buildReportSpec({ project: { name: 'P' }, sites, results: { ...results, market: { metrics: [], opportunities: [], voc } }, threats: [], events: [], pagesById, model: 'm' });
  const text = s.input[0].content[0].text;
  assert.match(text, /口碑結論（AI 推論）｜改善機會｜搜尋結果前置費用明細｜依據 V1/);
  assert.ok(!/費用不透明｜依據/.test(text), '只帶入改善機會與未被滿足的需求');
  const out = s.postProcess({ findings: [
    { kind: '機會', text: '搜尋結果前置**費用明細**，可回應多來源反映的價格疑慮。', basis: 'inference', refs: ['V1'] },
    { kind: '風險', text: '客服回覆慢可能讓顧客轉向競品。', basis: 'fact', refs: ['V2'] }, // 單一來源口碑：沒有事實支持
  ] });
  assert.deepEqual(out.findings.map((x) => [x.kind, x.basis]), [['機會', 'inference']]);
  assert.equal(out.findings[0].sources[0].url, 'https://f.example/1');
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
