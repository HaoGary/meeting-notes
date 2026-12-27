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

const it = (title, detail, refs, extra = {}) => ({ title, detail, basis: 'fact', refs, ...extra });
const noTabs = { results: [], market: [], positioning: [], threats: [], function: [] };

test('報告 Agent（0.46.0）：核心結論 3–5 項「標題：說明」；來源驗證、沒有事實支持的剔除、數字檢查、分類式標題剔除、重述剔除、重要性排序', () => {
  const s = spec();
  assert.match(s.instructions, /不必進入各分頁就能掌握關鍵發現/);
  assert.match(s.instructions, /不可用「市場機會」「競品差異」「風險」等分類名稱/);
  const out = s.postProcess({ tabs: noTabs, findings: [
    it('競品旺季加碼促銷', '比價顧客可能流失（T1），需在旺季前因應。', ['T1', 'E1'], { kind: '風險' }),
    it('諮詢表單被遮擋', '表單被提示遮住，諮詢在最後一步中斷，是最直接的轉換損失。', ['c2', 'O1'], { kind: '差異' }),
    it('沒有來源', 'x', ['Z9'], { kind: '影響' }),
    it('轉換率下降', '轉換率可能下降 20%。', ['C2'], { kind: '影響', basis: 'inference' }), // 來源沒有的數字
    it('會員入口落後', '競品會員入口較完整，會員回訪較有利。', ['H1'], { kind: '差異' }), // 只引用主題以外的來源
    it('付款缺口', '擷取頁面未見付款，想立即成交的顧客可能流向競品。', ['G1'], { kind: '差異' }), // 只有「未發現」類來源
    it('旺季檔期', '旺季前加入檔期入口可承接需求。', ['P1'], { kind: '機會', basis: 'inference' }), // AI 市場推論
    it('市場機會', '3 月、12 月是旺季，可加開主題入口。', ['D1'], { kind: '機會' }), // 分類式標題
    it('旺季集中在 3 月、12 月', '旺季前加開主題入口，能承接檢索高峰。', ['D1', 'P1'], { kind: '機會', basis: 'inference' }),
    it('篩選完整', '篩選完整。', ['C1'], { kind: '差異' }), // 照抄來源
  ] });
  assert.equal(out.v, 4);
  assert.deepEqual(out.findings.map((x) => [x.kind, x.title, x.basis]), [['風險', '競品旺季加碼促銷', 'fact'], ['差異', '諮詢表單被遮擋', 'fact'], ['機會', '旺季集中在 3 月、12 月', 'inference']]);
  assert.equal(out.findings[0].detail, '比價顧客可能流失，需在旺季前因應。', '移除來源編號');
  assert.deepEqual(out.findings[0].sources.map((x) => x.type), ['threat', 'news']);
  assert.deepEqual(out.findings[1].sources, [{ type: 'page', pageId: 'p1', siteId: 'a', device: null }]);
  assert.ok(!('score' in out.findings[0]));
  assert.equal(out._dropped, 7);
  assert.deepEqual(out.limitations, ['KKday 資料不足']); assert.deepEqual(out.target, { siteId: 'a', name: '我方站' });
});

test('報告 Agent：說明最多 150 字（在句號截斷）；最多 5 項；同一件事只留一項；已確認的高風險威脅未被引用時由程式補上', async () => {
  const { cutDetail } = await import('../src/agents/report.js');
  assert.equal(cutDetail(`${'甲'.repeat(100)}。${'乙'.repeat(100)}。`), `${'甲'.repeat(100)}。`);
  assert.equal(cutDetail('丙'.repeat(200)).length, 150);
  const s = spec();
  const out = s.postProcess({ tabs: noTabs, findings: [
    it('諮詢表單被遮擋', '表單被遮住讓諮詢在送出前中斷。', ['C2', 'O1'], { kind: '差異' }),
    it('表單遮擋導致諮詢流失', '影響業務接單。', ['O1', 'C2'], { kind: '影響' }),
    ...['甲', '乙', '丙', '丁', '戊'].map((x) => it(`${x}方案可卡位旺季`, `3 月、12 月旺季前推出${x}方案可提早卡位需求。`, ['D1'], { kind: '機會' })),
  ] });
  assert.ok(out.findings.length <= 5);
  assert.equal(out.findings.filter((x) => /表單/.test(x.title)).length, 1);
  const auto = out.findings.find((x) => x.auto);
  assert.deepEqual([auto.title, auto.detail, auto.kind], ['競品加碼促銷', '顧客比價流失', '風險']); assert.equal(out.findings[0], auto, '高風險威脅排最前');
});

test('報告 Agent：各分頁重點只能引用該分頁的來源、最多 3 項、與核心結論重複的不列；功能流程只有 AI 規劃的不算依據', () => {
  const plan = { kind: 'flowplan', summary: 's', features: [
    { key: 'F1', group: '下單', name: '線上付款', desc: '預約後直接付款', level: '必要', source: 'observed', sites: ['競品B'], evidence: [{ pageId: 'p2', siteId: 'b' }] },
    { key: 'F2', group: '下單', name: '訂單追蹤', desc: '付款後可查詢', level: '輔助', source: 'ai', evidence: [] },
  ] };
  const s = buildReportSpec({ project: { name: 'P', description: '分析首頁搜尋與篩選' }, sites, results: { ...results, function: plan }, threats, events, limitations: [], pagesById, model: 'm' });
  const text = s.input[0].content[0].text;
  assert.match(text, /L1｜功能流程｜下單｜線上付款：預約後直接付款｜必要｜競品觀察：競品B/);
  assert.match(text, /L2｜功能流程｜下單｜訂單追蹤.*AI 規劃建議/);
  const out = s.postProcess({
    findings: [it('諮詢表單被遮擋', '表單被遮住讓諮詢在送出前中斷，業務少了詢問。', ['C2', 'O1'], { kind: '差異' })],
    tabs: {
      results: [it('表單遮擋讓諮詢中斷', '同一件事。', ['C2', 'O1']), it('篩選條件比競品完整', '我方篩選條件較多，是比價時的優勢。', ['C1', 'O1']), it('引用別的分頁', '旺季在 3 月、12 月。', ['D1'])],
      market: [it('旺季集中在 3 月、12 月', '兩個月份消費最高，主題行程宜提前上線。', ['D1'])],
      positioning: [],
      threats: [it('競品旺季加碼促銷', '已確認的高風險威脅，比價顧客可能流失。', ['T1', 'E1']), it('法規變動影響有限', '法規調整目前只有零星報導，系統評為低風險，暫不需調整流程。', ['T2'])],
      function: [it('競品已提供預約後付款', '競品B 預約後可直接付款，可作為流程參考。', ['L1']), it('訂單追蹤', '付款後查詢訂單。', ['L2'])],
    } });
  assert.deepEqual(out.tabs.results.map((x) => x.title), ['篩選條件比競品完整'], '與核心結論重複、引用別的分頁來源的不列');
  assert.deepEqual(out.tabs.market.map((x) => x.title), ['旺季集中在 3 月、12 月']);
  assert.deepEqual(out.tabs.threats.map((x) => x.title), ['法規變動影響有限'], '高風險威脅已由程式補進核心結論，威脅分頁不重複');
  assert.deepEqual(out.tabs.function.map((x) => x.title), ['競品已提供預約後付款'], '只有 AI 規劃的功能不算依據');
  assert.deepEqual(out.tabs.function[0].sources, [{ type: 'page', pageId: 'p2', siteId: 'b', device: null }]);
  assert.deepEqual(out.tabs.positioning, []);
  assert.deepEqual(out.findings.map((x) => x.title), ['競品加碼促銷', '諮詢表單被遮擋'], '核心結論沒寫到已確認的高風險威脅：程式補上');
});

test('報告 Agent：功能差距附競品頁面依據；主題以外與只有「未發現」來源的結論不採用；未發現搭配事實來源時保留「擷取頁面未見」前提', () => {
  const gaps = [{ feature: '線上付款', text: '我方擷取頁面中未發現「線上付款」，競品B 有提供', evidence: [{ pageId: 'p2', siteId: 'b' }] }, { feature: '會員登入', text: '我方擷取頁面中未發現「會員登入」，競品B 有提供', evidence: [{ pageId: 'p2', siteId: 'b' }] }];
  const s = buildReportSpec({ project: { name: 'P', description: '分析首頁搜尋與篩選' }, sites, results, threats: [], events: [], gaps, pagesById, model: 'm' });
  const text = s.input[0].content[0].text;
  assert.match(text, /G1｜功能差距：我方擷取頁面中未發現「線上付款」/); assert.match(text, /G2｜功能差距（其他）：我方擷取頁面中未發現「會員登入」/);
  const out = s.postProcess({ tabs: noTabs, findings: [
    it('會員入口落後', '會員入口落後競品。', ['G2', 'H1'], { kind: '差異', basis: 'inference' }),
    it('缺少線上付款', '想立即成交的顧客會離開。', ['G1'], { kind: '差異' }),
    it('成交前兩關都可能流失', '缺少付款，加上表單被遮擋，成交前兩個關卡都可能流失顧客。', ['G1', 'C2'], { kind: '風險' }),
  ] });
  assert.deepEqual(out.findings.map((x) => [x.title, x.detail, x.basis]), [['成交前兩關都可能流失', '擷取頁面未見付款，加上表單被遮擋，成交前兩個關卡都可能流失顧客。', 'fact']]);
  assert.deepEqual(out.findings[0].sources, [{ type: 'page', pageId: 'p2', siteId: 'b', device: null }, { type: 'page', pageId: 'p1', siteId: 'a', device: null }]);
});

test('報告 Agent：品牌定位（B）的差異化機會與各網站欄位可作為依據；只有廣告或專案設定支持的不算有力依據', () => {
  const positioning = {
    opportunities: [
      { kind: 'mismatch', text: '我方設定中高價團旅，但外部訊息常見折扣促銷印象', evidence: [{ type: 'setting', key: 'positioning' }, { type: 'voc', url: 'https://r.example/1', domain: 'r.example', sourceType: 'expert', point: '走經濟實惠路線' }] },
      { kind: 'gap', text: '只有廣告支持的機會', evidence: [{ type: 'voc', url: 'https://ad.example/1', domain: 'ad.example', sourceType: 'ad', point: 'x' }] },
    ],
    sites: [{ siteId: 'a', name: '我方站', isOwn: true, fields: { price: { text: '中高價位', basis: 'fact', declared: true, evidence: [{ type: 'setting', key: 'positioning' }] }, audience: { text: '跟團旅客', basis: 'fact', evidence: [{ type: 'page', pageId: 'p1' }] } } }],
  };
  const s = buildReportSpec({ project: { name: 'P' }, sites, results: { ...results, positioning }, threats: [], events: [], pagesById, model: 'm' });
  const text = s.input[0].content[0].text;
  assert.match(text, /B1｜品牌定位（AI 推論）｜定位落差｜我方設定中高價團旅/);
  assert.match(text, /B3｜品牌定位｜我方站（我方）｜目標客群：跟團旅客｜事實/);
  assert.match(text, /B4｜品牌定位｜我方站（我方）｜價格定位：中高價位｜我方設定/);
  const out = s.postProcess({ findings: [it('價格定位與外部印象不一致', '促銷訊息可能稀釋中高價團旅的品牌。', ['B1'], { kind: '風險' })],
    tabs: { ...noTabs, positioning: [it('只靠廣告', 'x 方向。', ['B2']), it('我方主打中高價團旅', '設定為中高價位。', ['B4']), it('我方客群以跟團旅客為主', '首頁與行程頁以團體行程為主。', ['B3'])] } });
  assert.deepEqual(out.findings.map((x) => [x.kind, x.basis]), [['風險', 'inference']], 'B 的差異化機會是推論');
  assert.equal(out.findings[0].sources[0].url, 'https://r.example/1');
  assert.deepEqual(out.tabs.positioning.map((x) => [x.title, x.basis]), [['我方客群以跟團旅客為主', 'fact']], '只有廣告或專案設定支持的不列');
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
  const out = s.postProcess({ tabs: { results: [], market: [{ title: '最新月年增率 +28.0%', detail: '可加強承接。', basis: 'fact', refs: ['D1'] }], positioning: [], threats: [], function: [] }, findings: [{ kind: '機會', title: '最新月成長 +28.0%', detail: '可加強承接。', basis: 'fact', refs: ['D1'] }] });
  assert.deepEqual(out.findings.filter((x) => !x.auto), []);
  assert.deepEqual(out.tabs.market, []);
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
  const out = s.postProcess({ tabs: noTabs, findings: [
    { kind: '機會', title: '費用不透明是反覆疑慮', detail: '多來源都提到費用明細不清楚，搜尋結果前置費用可降低比價疑慮。', basis: 'inference', refs: ['V1'] },
    { kind: '風險', title: '客服回覆慢', detail: '可能讓顧客轉向競品。', basis: 'fact', refs: ['V2'] }, // 單一來源口碑：沒有事實支持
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
  // 部署新版 Worker（版本號不同）不再讓快取失效；Agent 的快取版本或後處理程式改變才失效
  const { PROJECT_CACHE_VERSION } = await import('../src/agents/runtime.js');
  const fp = projectFingerprint(spec('same')); process.env.CA_WORKER_VERSION = 'new'; assert.equal(projectFingerprint(spec('same')), fp, 'Worker 版本不同：比對碼相同'); delete process.env.CA_WORKER_VERSION;
  PROJECT_CACHE_VERSION.compare = 99; assert.notEqual(projectFingerprint(spec('same')), fp, 'Agent 快取版本不同：比對碼不同'); delete PROJECT_CACHE_VERSION.compare;
  assert.notEqual(projectFingerprint({ ...spec('same'), postProcess: (o) => ({ ...o, b: 1 }) }), projectFingerprint({ ...spec('same'), postProcess: (o) => o }), '後處理程式不同：比對碼不同');
  // refresh：存檔前（含沿用快取）更新程式統計的欄位；不影響比對碼
  assert.equal(projectFingerprint({ ...spec('same'), refresh: (d) => ({ ...d, n: 1 }) }), fp, 'refresh 不列入比對碼');
  const r4 = await createRuntime({ store, projectId: 'p1', runNo: 4, budgetUsd: 2, pricing, callModel }).runAgent({ ...spec('changed'), refresh: (d, o) => ({ ...d, n: 4, cached: o.cached }) });
  assert.deepEqual([calls, r4.data.n, r4.data.cached], [2, 4, true], '沿用快取時套用 refresh');
  assert.equal(store.db.results.at(-1).data.n, 4, '存檔的是 refresh 後的結果');
  const r5 = await createRuntime({ store, projectId: 'p1', runNo: 5, budgetUsd: 2, pricing, callModel }).runAgent({ ...spec('new'), refresh: (d, o) => ({ ...d, n: 5, cached: o.cached }) });
  assert.deepEqual([calls, r5.data.n, r5.data.cached], [3, 5, false], '重新分析時也套用 refresh');
});
