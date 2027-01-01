// 市場情報中心：新聞收集、去重、AI 分析後處理、用量上限；以假的搜尋、模型與記憶體資料庫測試
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normUrl, contentHash, buildQueries, toCandidates, scrubFact, scrubInference, importanceOf, buildAnalyzeSpec, applyAnalysis, collectTopic, termsHash, MI } from '../src/intel/news.js';
import { DEFAULT_PRICING } from '../src/agents/pricing.js';

const topic = (o = {}) => ({ id: 't1', name: '日本旅遊', active: true, industries: ['79'], regions: ['TW'], brands: ['雄獅'], products: [], keywords: ['日本旅遊'], excludes: ['徵才'], sources: ['news'], query_terms: {}, ...o });

test('網址正規化：去追蹤參數、#、結尾斜線；轉載標題（媒體名稱後綴不同）內容雜湊相同', () => {
  assert.equal(normUrl('https://WWW.News.com/a/1/?utm_source=fb&id=3#top'), 'https://www.news.com/a/1?id=3');
  assert.equal(normUrl('javascript:alert(1)'), null);
  assert.equal(contentHash('日圓貶值 赴日旅客創新高 - 中央社'), contentHash('日圓貶值，赴日旅客創新高｜聯合新聞網'));
  assert.notEqual(contentHash('日圓貶值 赴日旅客創新高'), contentHash('日圓升值 赴日旅客減少'));
});

test('搜尋關鍵字：台灣優先、各地區輪流、用翻譯詞與語言；兩種來源時最後幾次用 Serper', () => {
  const t = topic({ regions: ['JP', 'TW'], sources: ['news', 'web'] });
  const q = buildQueries({ topic: t, terms: ['雄獅', '日本旅遊'], translated: { ja: ['ライオン', '日本旅行'] }, limit: 6 });
  assert.deepEqual(q.map((x) => [x.region, x.query, x.lang]), [['TW', '雄獅 台灣', null], ['JP', 'ライオン', 'ja'], ['TW', '日本旅遊 台灣', null], ['JP', '日本旅行', 'ja']]);
  assert.deepEqual(q.map((x) => x.engine), ['tavily', 'tavily', 'tavily', 'serper']);
  assert.equal(buildQueries({ topic: topic({ regions: ['JP'] }), terms: ['雄獅'], translated: {} }).length, 0, '沒有翻譯就不搜尋該地區');
  assert.equal(buildQueries({ topic: topic(), terms: Array.from({ length: 20 }, (_, i) => `k${i}`), limit: 3 }).length, 3, '受每日上限限制');
});

test('候選文章：網址去重、排除關鍵字過濾、摘要截斷', () => {
  const q = { region: 'TW', lang: null, engine: 'tavily' };
  const { list, excluded } = toCandidates([{ q, results: [
    { url: 'https://a.com/1?utm_source=x', title: '雄獅推日本團', snippet: 'x'.repeat(500), published: '2026-12-30T08:00:00Z' },
    { url: 'https://a.com/1', title: '重複', snippet: '' },
    { url: 'https://b.com/2', title: '雄獅徵才', snippet: '' },
    { url: 'https://c.com/3', title: '', snippet: '沒有標題' },
  ] }], { excludes: ['徵才'] });
  assert.equal(list.length, 1); assert.equal(excluded, 1);
  assert.equal(list[0].snippet.length, MI.snippet); assert.equal(list[0].published_at, '2026-12-30'); assert.equal(list[0].lang, 'zh-tw');
});

test('數字檢查：推論不可有數字；事實的數字必須出現在來源', () => {
  assert.equal(scrubInference('旅客可能增加。預估成長 20%。'), '旅客可能增加。');
  const f = scrubFact('赴日旅客 11 月達 52 萬人次。年增 30%。', '11月赴日旅客達52萬人次');
  assert.equal(f.text, '赴日旅客 11 月達 52 萬人次。'); assert.equal(f.removed, true);
  assert.equal(scrubFact('達 1,200 億元。', '營收1200億元').removed, false);
});

test('重要性由程式計算：高影響需 2 個媒體或政府網站，單一來源最多中', () => {
  assert.equal(importanceOf('high', { domains: 2 }), 'high');
  assert.equal(importanceOf('high', { domains: 1 }), 'medium');
  assert.equal(importanceOf('high', { domains: 1, official: true }), 'high');
  assert.equal(importanceOf('medium', { domains: 1 }), 'low');
});

const art = (id, o = {}) => ({ id, url: `https://${id}.com/x`, domain: `${id}.com`, title: `標題${id} 52萬`, snippet: '摘要', lang: 'zh-tw', published_at: '2026-12-30', ...o });

test('AI 輸出後處理：新情報、歸到既有情報、無效編號剔除、未引用的文章為不相關', () => {
  const existing = [{ id: 'x1', title: '日圓貶值', category: 'macro', region: 'JP', ai_impact: 'high', article_ids: ['old'], articles: [{ id: 'old', domain: 'old.com', published_at: '2026-12-01' }], last_seen: '2026-12-01' }];
  const articles = [art('a'), art('b'), art('c'), art('d')];
  const spec = buildAnalyzeSpec({ topic: topic(), industryNames: ['旅行業'], articles, existing, model: 'm' });
  assert.match(spec.input[0].content[0].text, /X1｜日圓貶值/);
  const out = {
    attach: [{ existing: 'X1', articles: ['N1'] }, { existing: 'X9', articles: ['N2'] }],
    groups: [
      { articles: ['N2', 'N3', 'N1', 'N99'], title: '雄獅推出日本團', category: 'product', region: 'JP', fact: '雄獅推日本團，52萬人次。成長 40%。', why: '影響 3 成旅客。', impact: '比價旅客增加', opportunity: '', risk: '價格競爭', action: '檢視日本團價格', gap: '', impactLevel: 'high', stance: 'risk' },
      { articles: ['N4'], title: '', category: 'price', region: 'TW', fact: 'x', why: '', impact: '', opportunity: '', risk: '', action: '', gap: '', impactLevel: 'low', stance: 'neutral' },
    ],
  };
  const r = applyAnalysis(out, spec, { topic: topic({ regions: ['TW', 'JP'] }), model: 'm' });
  assert.equal(r.updates.length, 1);
  assert.deepEqual(r.updates[0].patch.article_ids, ['old', 'a']); assert.equal(r.updates[0].patch.domains, 2); assert.equal(r.updates[0].patch.importance, 'high'); assert.equal(r.updates[0].patch.last_seen, '2026-12-30');
  assert.equal(r.newItems.length, 1);
  const it = r.newItems[0].row;
  assert.deepEqual(r.newItems[0].articleIds, ['b', 'c'], 'N1 已歸到既有情報、N99 不存在');
  assert.equal(it.fact, '雄獅推日本團，52萬人次。'); assert.equal(it.why, ''); assert.match(it.gap, /數字未能在來源中確認/);
  assert.equal(it.importance, 'high'); assert.equal(it.domains, 2); assert.equal(it.region, 'JP');
  assert.deepEqual(r.irrelevant, ['d'], '沒有標題的情報剔除，其文章算不相關');
});

function fakeDb({ usage = {}, fresh = [], last = null, t = topic() } = {}) {
  const calls = { finish: [], saved: [], terms: null, touched: 0 };
  return {
    calls,
    topic: async () => t,
    usage: async () => ({ searchesToday: 0, dailySearchCap: 40, costMonth: 0, monthlyCostCap: 15, ...usage }),
    industryNames: async () => ['旅行業'],
    saveQueryTerms: async (id, v) => { calls.terms = v; },
    lastDoneAt: async () => last,
    touch: async () => { calls.touched++; },
    upsertArticles: async (id, list) => { calls.list = list; return { fresh: fresh.length ? fresh : list.map((a, i) => ({ ...a, id: `n${i}` })), added: list.length, duplicates: 0 }; },
    recentItems: async () => [],
    saveAnalysis: async (id, r) => { calls.saved.push(r); },
  };
}
const usage = { input: 3000, cached: 0, output: 1000 };
const keys = { tavily: 'tv', serper: '', openai: 'sk' };
const search = (results) => ({ tavily: async (q) => { search.calls.push(q); return { results, credits: 1 }; }, serper: async () => { throw new Error('不應呼叫'); } });

test('收集：搜尋、寫入、AI 分析；記錄搜尋次數、額度與費用；增量從上次完成日前 1 天', async () => {
  search.calls = [];
  const db = fakeDb({ last: '2026-12-30T02:00:00Z' });
  const models = [];
  const callModel = async (spec) => { models.push(spec.name); return { output: { attach: [], groups: [{ articles: ['N1'], title: '雄獅推日本團', category: 'product', region: 'TW', fact: '雄獅推日本團', why: '', impact: '', opportunity: '', risk: '', action: '', gap: '', impactLevel: 'medium', stance: 'neutral' }] }, usage }; };
  const r = await collectTopic({ db, run: { id: 'r1', topic_id: 't1' }, keys, model: 'gpt-6.1-terra', pricing: DEFAULT_PRICING, callModel, search: search([{ url: 'https://a.com/1', title: '雄獅推日本團', snippet: '', published: '2026-12-31' }]), now: new Date('2027-01-01T00:00:00Z') });
  assert.equal(r.status, 'done'); assert.equal(r.searches, 2); assert.equal(r.searchCredits, 2);
  assert.equal(search.calls[0].startDate, '2026-12-29'); assert.equal(search.calls[0].query, '雄獅 台灣');
  assert.deepEqual(models, ['mi_analyze'], '只有台灣：不需要翻譯');
  assert.equal(r.itemsNew, 1); assert.equal(r.analyzed, 1);
  assert.equal(r.searchUsd, 0.016); assert.equal(r.aiUsd, 0.008, 'gpt-6.1-terra：3000×$1 + 1000×$5 /1M');
});

test('收集：翻譯只在關鍵字或地區變動時呼叫，結果存回主題', async () => {
  search.calls = [];
  const t = topic({ regions: ['TW', 'JP'] });
  const db = fakeDb({ t });
  const models = [];
  const callModel = async (spec) => { models.push(spec.name); return spec.name === 'mi_translate' ? { output: { langs: [{ lang: 'ja', terms: ['ライオン', '日本旅行'] }] }, usage } : { output: { attach: [], groups: [] }, usage }; };
  await collectTopic({ db, run: { id: 'r1', topic_id: 't1' }, keys, model: 'gpt-6.1-terra', pricing: DEFAULT_PRICING, callModel, search: search([]), now: new Date('2027-01-01T00:00:00Z') });
  assert.deepEqual(models, ['mi_translate']);
  assert.deepEqual(db.calls.terms.terms, { ja: ['ライオン', '日本旅行'] });
  assert.ok(search.calls.some((q) => q.lang === 'ja' && q.query === 'ライオン'));
  assert.equal(search.calls[0].startDate, '2026-12-02', '第一次抓近 30 天');
  // 第二次：關鍵字沒變 → 不翻譯
  models.length = 0;
  const t2 = { ...t, query_terms: { hash: termsHash(['雄獅', '日本旅遊'], ['TW', 'JP']), terms: { ja: ['ライオン'] } } };
  await collectTopic({ db: fakeDb({ t: t2 }), run: { id: 'r2', topic_id: 't1' }, keys, model: 'gpt-6.1-terra', pricing: DEFAULT_PRICING, callModel, search: search([]) });
  assert.deepEqual(models, []);
});

test('上限：已達每日搜尋上限或每月費用上限時不執行；搜尋次數不超過剩餘額度', async () => {
  const run = { id: 'r', topic_id: 't1' }; const callModel = async () => { throw new Error('不應呼叫'); };
  const a = await collectTopic({ db: fakeDb({ usage: { searchesToday: 40 } }), run, keys, model: 'gpt-6.1-terra', pricing: DEFAULT_PRICING, callModel, search: search([]) });
  assert.equal(a.status, 'skipped'); assert.match(a.note, /每日搜尋上限/);
  const b = await collectTopic({ db: fakeDb({ usage: { costMonth: 15 } }), run, keys, model: 'gpt-6.1-terra', pricing: DEFAULT_PRICING, callModel, search: search([]) });
  assert.match(b.note, /每月費用上限/);
  search.calls = [];
  const c = await collectTopic({ db: fakeDb({ usage: { searchesToday: 39 } }), run, keys, model: 'gpt-6.1-terra', pricing: DEFAULT_PRICING, callModel, search: search([]) });
  assert.equal(search.calls.length, 1); assert.equal(c.status, 'done'); assert.match(c.note, /沒有新文章/);
  // AI 預估會超過上限：不呼叫，文章留到下次
  const d = await collectTopic({ db: fakeDb({ usage: { costMonth: 14.99 } }), run, keys, model: 'gpt-6.1-terra', pricing: DEFAULT_PRICING, callModel, search: search([{ url: 'https://a.com/1', title: '雄獅推日本團' }]) });
  assert.equal(d.analyzed, 0); assert.match(d.note, /已達每月費用上限/);
});

test('收集：沒有搜尋金鑰、主題沒有關鍵字或停用時略過並說明原因', async () => {
  const run = { id: 'r', topic_id: 't1' }; const callModel = async () => ({ output: {}, usage });
  assert.match((await collectTopic({ db: fakeDb(), run, keys: { openai: 'sk' }, model: 'gpt-6.1-terra', pricing: DEFAULT_PRICING, callModel })).note, /API Key/);
  assert.match((await collectTopic({ db: fakeDb({ t: topic({ active: false }) }), run, keys, model: 'gpt-6.1-terra', pricing: DEFAULT_PRICING, callModel })).note, /停用/);
  const db = fakeDb({ t: topic({ brands: [], keywords: [], industries: [] }) }); db.industryNames = async () => [];
  assert.match((await collectTopic({ db, run, keys, model: 'gpt-6.1-terra', pricing: DEFAULT_PRICING, callModel })).note, /無法搜尋/);
});

test('收集：分別記錄 Tavily 額度、Serper 次數與使用的模型（供平台費用同步）', async () => {
  const t = topic({ sources: ['news', 'web'], keywords: ['日本旅遊', '機票', '訂房'] });
  const s = { tavily: async () => ({ results: [], credits: 2 }), serper: async () => ({ results: [], credits: 1 }) };
  const r = await collectTopic({ db: fakeDb({ t }), run: { id: 'r', topic_id: 't1' }, keys: { tavily: 'tv', serper: 'sp', openai: 'sk' }, model: 'gpt-6.1-terra', pricing: DEFAULT_PRICING, callModel: async () => ({ output: {}, usage }), search: s });
  assert.equal(r.tavilyCredits + r.serperSearches, r.searchCredits);
  assert.ok(r.serperSearches >= 1 && r.tavilyCredits >= 2);
  assert.equal(r.model, null, '沒有呼叫 AI 就不記模型');
});
