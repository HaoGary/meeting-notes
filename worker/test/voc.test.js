import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVocQueries, collectVoc, aggregateVoc, VOC } from '../src/voc.js';
import { vocInsights } from '../src/agents/market.js';
import { buildReportSpec } from '../src/agents/report.js';

const sites = [{ id: 'a', name: '我方鞋店', is_own: true, origin: 'https://www.myshoe.example' }, { id: 'b', name: '競品鞋（官方）', is_own: false, origin: 'https://b.example' }];

test('市場口碑：關鍵字依品牌與產業組合（不限產業）；論壇查詢限定網域', () => {
  const qs = buildVocQueries({ sites, industries: [{ code: '47', name: '鞋類零售業' }] });
  assert.deepEqual(qs.map((q) => q.query), [
    '"我方鞋店" 評價 OR 心得 OR 推薦', '"我方鞋店" 缺點 OR 抱怨 OR 客訴', '"我方鞋店"',
    '"競品鞋" 評價 OR 心得 OR 推薦', '"競品鞋" 缺點 OR 抱怨 OR 客訴', '"競品鞋"',
    '"我方鞋店" "競品鞋" 比較', '鞋類零售業 消費者 抱怨 OR 痛點', '鞋類零售業 比較 推薦 評測']);
  assert.deepEqual(qs[2].includeDomains, ['ptt.cc', 'dcard.tw', 'mobile01.com']);
  assert.ok(!qs.some((q) => /旅遊|行程/.test(q.query)));
});

const rows = [
  { title: '我方鞋店 客服回覆很慢', url: 'https://www.ptt.cc/a1', content: '買了兩雙，我方鞋店客服回覆很慢，等了三天才有人回。', published_date: '2026-10-01' },
  { title: '競品鞋 退貨心得', url: 'https://www.dcard.tw/b1', content: '競品鞋退貨流程很順，客服當天就處理。', published_date: '2026-09-01' },
  { title: '我方鞋店官網：新品上市', url: 'https://www.myshoe.example/news', content: '我方鞋店推出新品，歡迎選購。' },
  { title: '鞋子推薦 優惠碼整理', url: 'https://blog.example/ad', content: '整理各品牌優惠碼，點連結購買。' },
  { title: '我方鞋店 客服回覆很慢', url: 'https://other.example/dup', content: '重複標題' },
  { title: '鞋店客服比較', url: 'https://forum.example/c1', content: '很多鞋店客服都很慢，' + '我方鞋店也是。'.repeat(3) },
];
const model = (spec) => {
  const text = spec.input[0].content[0].text;
  const codeOf = Object.fromEntries([...text.matchAll(/(R\d+)｜[^\n]*\n標題：([^\n]*)/g)].map((m) => [m[2], m[1]]));
  const pick = (title) => codeOf[title] || 'R99';
  return { items: [
    { id: pick('我方鞋店 客服回覆很慢'), relevant: true, brand: 'S1', sourceType: 'consumer', sentiment: 'negative', topics: ['客服與售後'], point: '客服回覆慢', quote: '客服回覆很慢，等了三天才有人回' },
    { id: pick('競品鞋 退貨心得'), relevant: true, brand: 'S2', sourceType: 'consumer', sentiment: 'positive', topics: ['客服與售後'], point: '退貨流程順', quote: '這句原文裡沒有' },
    { id: pick('我方鞋店官網：新品上市'), relevant: true, brand: 'S1', sourceType: 'consumer', sentiment: 'positive', topics: ['產品與體驗'], point: '新品', quote: '' },
    { id: pick('鞋子推薦 優惠碼整理'), relevant: true, brand: 'industry', sourceType: 'ad', sentiment: 'neutral', topics: ['價格'], point: '優惠碼', quote: '' },
    { id: pick('鞋店客服比較'), relevant: true, brand: 'S1', sourceType: 'consumer', sentiment: 'negative', topics: ['客服與售後'], point: '客服都很慢', quote: '很多鞋店客服都很慢' },
  ] };
};
const rt = () => { const calls = []; return { calls, runAgent: async (spec) => { calls.push(spec.agent); return { status: 'done', data: spec.postProcess(model(spec)) }; } }; };

test('市場口碑：去重、品牌網域標為宣傳、補內文、摘錄必須是原文、來源數與樣本不足；7 天內沿用快取', async () => {
  const searched = []; const extracted = [];
  const search = async (q, o) => { searched.push([q, o.topic, o.timeRange, o.includeDomains]); return q.includes('評價') && q.includes('我方') ? rows : []; };
  const extract = async (urls) => { extracted.push(...urls); return []; };
  const r1 = rt(); const now = new Date('2026-12-20T00:00:00Z'); let r1Text = '';
  const r1run = r1.runAgent; r1.runAgent = async (spec) => { r1Text += spec.input[0].content[0].text; return r1run(spec); };
  const v = await collectVoc({ sites, industries: [], apiKey: 'k', rt: r1, model: 'm', search, extract, now });
  assert.equal(v.searches, 7); assert.deepEqual(searched[0].slice(1), ['general', 'year', null]); assert.deepEqual(searched[2][3], ['ptt.cc', 'dcard.tw', 'mobile01.com']);
  assert.equal(v.found, 5, '同標題去重'); assert.deepEqual(r1.calls, ['voc']);
  assert.ok(extracted.length <= VOC.extractMax && !extracted.includes('https://www.myshoe.example/news'), '品牌官網不補內文');
  const by = Object.fromEntries(v.items.map((x) => [x.url, x]));
  assert.equal(by['https://www.myshoe.example/news'].sourceType, 'brand', '品牌自己的網域是品牌宣傳');
  assert.equal(by['https://www.dcard.tw/b1'].quote, '', '原文中找不到的摘錄不採用');
  assert.equal(by['https://www.ptt.cc/a1'].quote, '客服回覆很慢，等了三天才有人回');
  const t = v.themes.find((x) => x.topic === '客服與售後');
  assert.deepEqual([t.id, t.sources, t.negative, t.positive, t.domains, t.multi], ['V1', 3, 2, 1, 3, true]);
  assert.ok(!v.themes.some((x) => x.topic === '價格'), '廣告不納入');
  assert.ok(!v.themes.some((x) => x.topic === '產品與體驗'), '品牌宣傳不納入口碑統計');
  const a = v.brands.find((b) => b.siteId === 'a');
  assert.deepEqual([a.consumer, a.negative, a.sufficient], [2, 2, false], '樣本不足：不顯示比例');
  assert.deepEqual(v.counts, { sources: 5, usable: 4, consumer: 3, views: 0, brand: 1, ad: 1 }, '優惠碼文章由程式排除，計入廣告');
  assert.ok(!r1Text.includes('優惠碼整理'), '導購文不交給 AI');
  // 快取：同一組關鍵字、7 天內不再搜尋
  const r2 = rt(); searched.length = 0;
  const c = await collectVoc({ sites, industries: [], apiKey: 'k', rt: r2, model: 'm', search, extract, now: new Date('2026-12-25T00:00:00Z'), cache: v });
  assert.equal(c.cached, true); assert.equal(searched.length, 0); assert.equal(r2.calls.length, 0);
  const d = await collectVoc({ sites, industries: [], apiKey: 'k', rt: rt(), model: 'm', search, extract, now: new Date('2026-12-28T00:00:00Z'), cache: v });
  assert.equal(d.cached, false, '超過 7 天重新蒐集');
  const e = await collectVoc({ sites, industries: [], apiKey: 'k', rt: rt(), model: 'm', search, extract, now: new Date('2026-12-21T00:00:00Z'), cache: { ...v, error: '模型輸出不符合格式', items: [] } });
  assert.equal(e.cached, false, '上次完全失敗（沒有分類結果）不沿用');
  // 沒有 API Key：不搜尋
  assert.equal((await collectVoc({ sites, industries: [], apiKey: '', rt: rt(), model: 'm', search })).enabled, false);
});

test('口碑結論：引用的主題必須存在、不可有數字、只引用單一來源主題時標示；報告以來源連結為依據', () => {
  const voc = { themes: [{ id: 'V1', topic: '客服與售後', sources: 3, negative: 2, positive: 1, neutral: 0, domains: 3, multi: true, brands: [{ siteId: 'a', name: '我方鞋店', sources: 2, negative: 2 }], samples: ['R1'] }, { id: 'V2', topic: '價格', sources: 1, negative: 1, positive: 0, neutral: 0, domains: 1, multi: false, brands: [], samples: ['R2'] }],
    items: [{ code: 'R1', point: '客服回覆慢', url: 'https://www.ptt.cc/a1', title: '客服慢', domain: 'ptt.cc' }, { code: 'R2', point: '價格偏高', url: 'https://x.example/p', title: '價格', domain: 'x.example' }] };
  const out = vocInsights([
    { kind: '產業共通痛點', text: '客服回覆速度是共通痛點（V1）', refs: ['V1'] },
    { kind: '品牌口碑', text: '價格偏高', refs: ['v2'] },
    { kind: '改善機會', text: '三成消費者抱怨', refs: ['V1'] },
    { kind: '改善機會', text: '沒有依據', refs: ['V9'] },
  ], voc);
  assert.deepEqual(out, [{ kind: '產業共通痛點', text: '客服回覆速度是共通痛點', refs: ['V1'], weak: false }, { kind: '品牌口碑', text: '價格偏高', refs: ['V2'], weak: true }]);
  const s = buildReportSpec({ project: { name: 'P' }, sites, results: { optimize: { items: [{ id: 'o1', title: '加快客服回覆', priority: 'P1', impact: '中', cost: '低', current: 'c' }] }, market: { metrics: [], opportunities: [], voc } }, threats: [], events: [], pagesById: new Map(), model: 'm' });
  const text = s.input[0].content[0].text;
  assert.match(text, /V1｜消費者口碑｜客服與售後｜消費者心得 3（負面 2、正面 1）｜業界觀點 0｜品牌：我方鞋店 2｜觀點：客服回覆慢/);
  assert.match(text, /V2｜消費者口碑（單一來源）｜價格/);
  const r = s.postProcess({ findings: [{ kind: '風險', title: '客服回覆慢是共通痛點', detail: '影響回購意願。', basis: 'fact', refs: ['V1'] }, { kind: '影響', title: '價格偏高', detail: '讓顧客猶豫。', basis: 'inference', refs: ['V2'] }] });
  assert.deepEqual([r.findings[0].basis, r.findings[0].sources], ['inference', [{ type: 'link', url: 'https://www.ptt.cc/a1', title: '客服慢', domain: 'ptt.cc' }]], '口碑彙整是推論，依據為來源連結');
  assert.equal(r.findings.length, 1, '只有單一來源口碑支持：沒有事實支持，不列入核心結論');
  assert.ok(aggregateVoc([], sites).themes.length === 0);
});

test('市場口碑：分批分類（每批 20 筆）；某一批失敗時拆成兩半重試，仍失敗才略過該批', async () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ title: `我方鞋店 心得 ${i}`, url: `https://f.example/${i}`, content: `第 ${i} 篇：我方鞋店客服回覆很慢，等很久。` }));
  const search = async (q) => (q.includes('評價') && q.includes('我方') ? many : []);
  const ok = (spec) => { const codes = spec.input[0].content[0].text.match(/^R\d+/gm); return { status: 'done', data: spec.postProcess({ items: codes.map((id) => ({ id, relevant: true, brand: 'S1', sourceType: 'consumer', sentiment: 'negative', topics: ['客服與售後'], point: '客服慢', quote: '' })) }) }; };
  const sizes = [];
  let n = 0;
  const rt2 = { runAgent: async (spec) => { n++; sizes.push(spec.input[0].content[0].text.match(/^R\d+/gm).length); return n === 2 ? { status: 'failed', note: '模型輸出不符合格式' } : ok(spec); } };
  const v = await collectVoc({ sites, industries: [], apiKey: 'k', rt: rt2, model: 'm', search, extract: async () => [], now: new Date() });
  assert.deepEqual(sizes, [20, 20, 10, 10, 20], '第 2 批失敗：拆成 10＋10 重試');
  assert.equal(v.items.length, 60); assert.equal(v.error, null);
  // 拆半後仍失敗：只略過失敗的那一半
  let m = 0;
  const rt3 = { runAgent: async (spec) => { m++; return m === 2 || m === 3 ? { status: 'failed', note: '模型輸出不符合格式' } : ok(spec); } };
  const v3 = await collectVoc({ sites, industries: [], apiKey: 'k', rt: rt3, model: 'm', search, extract: async () => [], now: new Date() });
  assert.equal(v3.items.length, 50); assert.equal(v3.error, '1 批分類失敗，已略過');
  assert.equal(v3.themes[0].sources, 50);
});

test('市場口碑快取：部分批次失敗但有分類結果時也沿用（7 天內不重搜、不重新分類）；完全失敗不沿用', async () => {
  const qs = buildVocQueries({ sites });
  const { queriesKey } = await import('../src/voc.js');
  const cache = { enabled: true, queryKey: queriesKey(qs), fetchedAt: new Date().toISOString(), error: '1 批分類失敗，已略過', items: [{ code: 'R1' }], themes: [], brands: [] };
  let searched = 0;
  const v = await collectVoc({ sites, industries: [], apiKey: 'k', rt: {}, model: 'm', search: async () => { searched++; return []; }, extract: async () => [], now: new Date(), cache });
  assert.equal(v.cached, true); assert.equal(searched, 0);
  const v2 = await collectVoc({ sites, industries: [], apiKey: 'k', rt: {}, model: 'm', search: async () => { searched++; return []; }, extract: async () => [], now: new Date(), cache: { ...cache, items: [], error: 'Tavily 額度不足' } });
  assert.equal(v2.cached, false); assert.ok(searched > 0, '完全失敗：重新搜尋');
});

test('市場口碑：媒體與評測另計業界觀點；只有業界觀點的主題不可寫成痛點；品牌別名取自首頁標題', async () => {
  const { aggregateVoc: agg, brandAlias } = await import('../src/voc.js');
  const it = (code, sourceType, sentiment, topics, siteId = 'a', domain = `${code}.example`) => ({ code, sourceType, sentiment, topics, siteId, scope: 'brand', domain, quote: '', point: code });
  const a = agg([it('R1', 'media', 'negative', ['資訊透明']), it('R2', 'expert', 'negative', ['資訊透明']), it('R3', 'consumer', 'negative', ['客服與售後'])], sites);
  const info = a.themes.find((t) => t.topic === '資訊透明');
  assert.deepEqual([info.sources, info.views, info.negative, info.multi], [0, 2, 0, false], '業界觀點不計入消費者痛點');
  assert.equal(a.themes[0].topic, '客服與售後', '消費者負面優先');
  const voc = { themes: a.themes };
  const out = vocInsights([{ kind: '產業共通痛點', text: '費用資訊不清楚', refs: [info.id] }, { kind: '改善機會', text: '前置費用明細', refs: [info.id] }], voc);
  assert.deepEqual(out.map((x) => [x.kind, x.weak]), [['改善機會', true]], '只有業界觀點：不可當痛點，改善機會標示單一來源');
  const pages = [{ site_id: 'a', category: 'home', status: 'done', source: 'start', title: '我方鞋店旗艦館｜官方網站' }, { site_id: 'b', category: 'home', status: 'done', source: 'manual', title: '首頁' }];
  assert.equal(brandAlias(sites[0], pages), '我方鞋店旗艦館');
  assert.equal(brandAlias(sites[1], pages), null);
  assert.match(buildVocQueries({ sites: [{ ...sites[0], alias: '我方鞋店旗艦館' }, sites[1]] })[0].query, /^"我方鞋店旗艦館" 評價/);
});

test('市場口碑：同一網站的行動版網域（m.）不重複計算網站數', () => {
  const it = (code, domain) => ({ code, siteId: 'b', scope: 'brand', sourceType: 'consumer', sentiment: 'negative', topics: ['價格'], domain });
  const { themes } = aggregateVoc([it('R1', 'mobile01.com'), it('R2', 'm.mobile01.com'), it('R3', 'mobile01.com')], sites);
  assert.equal(themes[0].sources, 3);
  assert.equal(themes[0].domains, 1);
  assert.equal(themes[0].multi, false); // 3 筆都來自同一個網站，不算多來源
});
