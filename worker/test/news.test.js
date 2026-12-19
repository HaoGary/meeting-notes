// 威脅預警：新聞事件（Tavily 搜尋，假 API 與假模型，不連外）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore } from './fixtures.js';
import { buildNewsQueries, buildNewsSpec, newsEvents, tavilySearch, collectNews } from '../src/threat/news.js';
import { scoreThreat } from '../src/threat/score.js';
import { processAnalyzeJob } from '../src/analyze.js';

const sites = [{ id: 'a', name: '喜鴻', is_own: true, pages_done: 1, status: 'done' }, { id: 'b', name: '雄獅（主站）', is_own: false, pages_done: 1, status: 'done' }];
const models = { fast: 'gpt-5-mini', strong: 'gpt-5.5' };

test('搜尋關鍵字由程式組合：只搜競品（去括號說明）與確認的產業；最多 6 組', () => {
  const qs = buildNewsQueries({ sites, industries: [{ code: '79', name: '旅行業' }] });
  assert.deepEqual(qs.map((q) => q.target), ['site:b', 'industry:79']);
  assert.match(qs[0].query, /^"雄獅" 促銷 OR/);
  assert.equal(buildNewsQueries({ sites: Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, name: `站${i}` })) }).length, 6);
});

test('Tavily 呼叫：新聞、台灣、近一個月；Key 放在標頭；暫時錯誤重試一次、Key 無效不重試', async () => {
  const calls = [];
  const ok = async (url, init) => { calls.push({ url, init }); return { ok: true, json: async () => ({ results: [{ title: 't', url: 'https://news.example/a' }] }) }; };
  const rows = await tavilySearch('q', { apiKey: 'tvly-test', fetchImpl: ok });
  assert.equal(rows.length, 1);
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual([body.topic, body.time_range, body.country, body.search_depth, body.max_results], ['news', 'month', 'taiwan', 'basic', 10]);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tvly-test'); assert.ok(!calls[0].init.body.includes('tvly-test'));
  let n = 0; const flaky = async () => (++n === 1 ? { ok: false, status: 503 } : { ok: true, json: async () => ({ results: [] }) });
  assert.deepEqual(await tavilySearch('q', { apiKey: 'k', fetchImpl: flaky, sleep: async () => {} }), []); assert.equal(n, 2);
  let m = 0; await assert.rejects(tavilySearch('q', { apiKey: 'k', fetchImpl: async () => { m++; return { ok: false, status: 401 }; }, sleep: async () => {} }), /Key 無效/); assert.equal(m, 1);
});

test('News Agent 後處理：只留相關、編號有效、http(s) 網址；只保存 200 字摘要', () => {
  const q = { target: 'site:b', label: '雄獅' };
  const results = [{ q, r: { title: '雄獅早鳥優惠', url: 'https://a.example/1', content: '內容'.repeat(200), published_date: '2026-12-10' } },
    { q, r: { title: '股價', url: 'https://b.example/2', content: 'x' } }, { q, r: { title: 'x', url: 'javascript:alert(1)', content: 'x' } }];
  const spec = buildNewsSpec({ results, model: 'm' });
  assert.match(spec.input[0].content[0].text, /N1｜搜尋對象：雄獅｜a\.example｜2026-12-10/);
  const out = spec.postProcess({ items: [{ id: 'n1', relevant: true, type: 'promotion', title: '雄獅推出早鳥優惠', cluster: '早鳥' }, { id: 'N2', relevant: false, type: 'other', title: 'x', cluster: 'x' },
    { id: 'N3', relevant: true, type: 'product', title: '惡意', cluster: 'x' }, { id: 'N9', relevant: true, type: 'other', title: '編造', cluster: 'x' }] });
  assert.deepEqual(out.items.map((x) => x.code), ['N1']);
  assert.equal(out.items[0].snippet.length, 200);
  assert.ok(buildNewsSpec({ results: [], model: 'm' }).insufficient);
});

test('新聞事件：潛在、等級 3；2 家媒體報導同一事件時可信度 +1', () => {
  const it = (url, cluster = '早鳥') => ({ target: 'site:b', label: '雄獅', type: 'promotion', title: '雄獅推出早鳥優惠', cluster, url, sourceTitle: 's', snippet: 'x', publishedAt: '2026-12-10T08:00:00Z' });
  const one = newsEvents({ items: [it('https://a.example/1')], sites });
  assert.deepEqual([one[0].kind, one[0].status, one[0].source_key, one[0].site_id, one[0].occurred_at, one[0].subject], ['promotion', 'potential', 'tavily_news', 'b', '2026-12-10', 'news:b:promotion']);
  assert.equal(one[0].evidence[0].tier, 3); assert.match(one[0].fingerprint, /^news:[0-9a-f]{16}$/);
  const tiers = { tavily_news: 3 };
  let s = scoreThreat(one, { tiers });
  assert.deepEqual([s.likelihood, s.credibility, s.needsVerification], [2, 3, true]);
  const two = newsEvents({ items: [it('https://a.example/1'), it('https://c.example/9')], sites });
  assert.deepEqual(two[0].detail.domains, ['a.example', 'c.example']);
  s = scoreThreat(two, { tiers });
  assert.deepEqual([s.likelihood, s.credibility], [3, 4]);
});

test('沒有設定 API Key：不搜尋，標示未啟用', async () => {
  const out = await collectNews({ sites, industries: [], apiKey: '', rt: null, model: 'm' });
  assert.deepEqual([out.enabled, out.queries, out.events.length], [false, 0, 0]);
});

test('完整流程：新聞搜尋與篩選費用計入、事件成為威脅；搜尋失敗不影響其他事件', async () => {
  const store = memoryStore({ project: { id: 'p1', name: 'P', settings: { budgetUsd: 2 } }, sites });
  store.db.results.push({ project_id: 'p1', run_no: 1, agent: 'function', site_id: 'b', data: { method: 1, features: [] }, created_at: '2026-12-01T00:00:00Z' });
  const searched = [];
  const search = async (q) => { searched.push(q); return [{ title: '雄獅早鳥優惠開跑', url: 'https://news.example/1', content: '雄獅旅遊推出明年早鳥優惠', published_date: '2026-12-10' }]; };
  const call = async (args) => {
    call.calls.push(args.name);
    if (args.name === 'news') return { output: { items: [{ id: 'N1', relevant: true, type: 'promotion', title: '雄獅推出早鳥優惠', cluster: '早鳥' }] }, usage: { input: 500, cached: 0, output: 100 } };
    const code = args.input[0].content[0].text.match(/(E\d+)｜雄獅推出早鳥優惠/)[1];
    assert.match(args.input[0].content[0].text, /新聞：news\.example（單一媒體）/);
    return { output: { summary: 's', threats: [{ name: '雄獅早鳥促銷', category: 'pricing', force: 'rivalry', eventIds: [code], actionId: '', impact: '若屬實，客人提前被鎖定', strategy: '評估早鳥方案', features: [], validation: '觀察早鳥報名' }] }, usage: { input: 1000, cached: 0, output: 200 } };
  };
  call.calls = [];
  const r = await processAnalyzeJob({ id: 'n1', project_id: 'p1', run_no: 1, payload: { agents: ['threat'] } }, { store, models, callModel: call, log: () => {}, touchMs: 10_000, threatOpts: { newsApiKey: 'tvly-test', newsSearch: search } });
  assert.equal(r.status, 'done');
  assert.deepEqual(call.calls, ['news', 'threat']); assert.equal(searched.length, 1);
  const ti = store.db.ti;
  assert.equal(ti.events[0].source_key, 'tavily_news');
  const v = ti.versions[0];
  assert.deepEqual([v.likelihood, v.credibility, v.needs_verification], [2, 3, true]);
  assert.equal(ti.runs[0].news_queries, 1); assert.ok(ti.runs[0].cost_usd > 0);
  const c = store.db.results.find((x) => x.agent === 'threat').data.checks.news;
  assert.deepEqual([c.enabled, c.queries, c.found, c.used, c.error], [true, 1, 1, 1, null]);
  assert.equal(store.db.agentRuns.filter((x) => x.agent === 'news').length, 1);
  // 搜尋失敗：記錄錯誤、不呼叫 AI、威脅分析仍完成
  const r2 = await processAnalyzeJob({ id: 'n2', project_id: 'p1', run_no: 1, payload: { agents: ['threat'] } }, { store, models, callModel: call, log: () => {}, touchMs: 10_000, threatOpts: { newsApiKey: 'tvly-test', newsSearch: async () => { throw new Error('Tavily 額度已用完'); } } });
  assert.equal(r2.status, 'done');
  assert.equal(store.db.results.find((x) => x.agent === 'threat').data.checks.news.error, 'Tavily 額度已用完');
});

test('News Agent 後處理：產業新聞的展覽、獎項類不列為事件（競品本身的旅展促銷仍保留）', () => {
  const ind = { target: 'industry:7911', label: '旅行業' }; const site = { target: 'site:b', label: '雄獅' };
  const results = [{ q: ind, r: { title: '國際金旅獎揭曉102條優質行程', url: 'https://a.example/1', content: 'x' } },
    { q: ind, r: { title: '新旅行社品牌進軍台灣', url: 'https://a.example/2', content: 'x' } },
    { q: site, r: { title: '雄獅旅展優惠', url: 'https://a.example/3', content: 'x' } }];
  const out = buildNewsSpec({ results, model: 'm' }).postProcess({ items: ['N1', 'N2', 'N3'].map((id) => ({ id, relevant: true, type: 'other', title: id, cluster: id })) });
  assert.deepEqual(out.items.map((x) => x.code), ['N2', 'N3']);
});

test('擷取比對鍵：忽略站內追蹤參數（fr、adid、ud1；有 adid 時的 cid），一般 cid 保留', async () => {
  const { keyOf } = await import('../src/crawl.js');
  assert.equal(keyOf('https://travel.liontravel.com/category/x?fr=cg350'), keyOf('https://travel.liontravel.com/category/x'));
  assert.equal(keyOf('https://www.kkday.com/zh-tw?adid=1&cid=7725&ud1=E'), 'kkday.com/zh-tw');
  assert.equal(keyOf('https://x.com/a?cid=3&page=2'), 'x.com/a?cid=3&page=2');
});
