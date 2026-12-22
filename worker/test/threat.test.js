// 競品威脅分析：事件偵測、評分、Threat Agent 後處理與完整流程（假模型，不呼叫 OpenAI）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore } from './fixtures.js';
import { detectEntrantEvents, detectFeatureEvents, detectMarketEvents } from '../src/threat/detect.js';
import { scoreThreat, changeOf, levelOf } from '../src/threat/score.js';
import { buildThreatSpec, ThreatSchema } from '../src/agents/threat.js';
import { threatKey } from '../src/threat/index.js';
import { processAnalyzeJob } from '../src/analyze.js';

const sites = [{ id: 'a', name: '我方', is_own: true, pages_done: 2, status: 'done' }, { id: 'b', name: '競品B', is_own: false, pages_done: 2, status: 'done' }, { id: 'c', name: '競品C', is_own: false, pages_done: 2, status: 'done' }];
const f = (name, value, ev = value === 'not_found' ? [] : [{ pageId: 'b1' }]) => ({ name, category: 'x', value, detail: `${name} 說明`, evidence: ev });
const row = (run, site, features, day) => ({ project_id: 'p1', run_no: run, agent: 'function', site_id: site, data: { method: 1, inputPages: ['b1', 'c1'], features }, created_at: `2026-12-${day}T00:00:00Z` });
const models = { fast: 'gpt-5-mini', strong: 'gpt-5.5' };

test('功能事件：只計競品的穩定升級；之後維持為已確認、只在最新一次為潛在、退回不列', () => {
  const history = [
    row(1, 'a', [f('線上付款', 'not_found')], '01'), row(2, 'a', [f('線上付款', 'yes', [{ pageId: 'a1' }])], '08'), // 我方不算
    row(1, 'b', [f('線上付款', 'not_found'), f('站內搜尋', 'partial'), f('常見問題', 'not_found')], '01'),
    row(2, 'b', [f('線上付款', 'yes'), f('站內搜尋', 'yes'), f('常見問題', 'partial')], '08'),
    row(3, 'b', [f('線上付款', 'yes'), f('站內搜尋', 'yes'), f('常見問題', 'not_found')], '15'), // 常見問題退回
    row(2, 'c', [f('會員登入／註冊', 'not_found')], '08'), row(3, 'c', [f('會員登入／註冊', 'partial', [{ pageId: 'c1' }])], '15'),
  ];
  const pagesById = new Map([['b1', { id: 'b1', url: 'https://b.example/pay', path: '/pay', title: '付款' }]]);
  const ev = detectFeatureEvents({ history, sites, pagesById });
  assert.deepEqual(ev.map((e) => `${e.site_id}:${e.detail.feature}:${e.kind}:${e.status}`).sort(),
    ['b:站內搜尋:feature_upgraded:confirmed', 'b:線上付款:feature_added:confirmed', 'c:會員登入／註冊:feature_added:potential']);
  const pay = ev.find((e) => e.detail.feature === '線上付款');
  assert.equal(pay.occurred_from, '2026-12-01'); assert.equal(pay.occurred_at, '2026-12-08'); assert.ok(pay.date_estimated);
  assert.equal(pay.detail.magnitude, 'full'); assert.equal(pay.evidence[0].url, 'https://b.example/pay');
  assert.equal(pay.fingerprint, 'feat:b:線上付款:yes');
  assert.equal(pay.subject, 'feature:線上付款');
  // 沒有判定方式標記（舊分析）或版本不同：不比較
  assert.equal(detectFeatureEvents({ history: history.map((r) => ({ ...r, data: { features: r.data.features } })), sites }).length, 0);
  assert.equal(detectFeatureEvents({ history: [row(1, 'b', [f('線上付款', 'not_found')], '01'), { ...row(2, 'b', [f('線上付款', 'yes')], '08'), data: { method: 2, features: [f('線上付款', 'yes')] } }], sites }).length, 0);
  // 資料不足的分析不比較
  assert.equal(detectFeatureEvents({ history: [row(1, 'b', [f('線上付款', 'not_found')], '01'), { ...row(2, 'b', [], '08'), data: { insufficient: true } }], sites }).length, 0);
});

test('功能事件：AI 判定起伏（實際資料的型態）不列為事件；同一變化只產生 1 個事件', () => {
  const series = (vals) => vals.map((v, i) => row(i + 1, 'b', [f('X', v)], String(i + 1).padStart(2, '0')));
  const one = (vals) => detectFeatureEvents({ history: series(vals), sites }).map((e) => `${e.before_value}→${e.after_value}@${e.detail.toRun}:${e.status}`);
  assert.deepEqual(one(['partial', 'partial', 'partial', 'not_found', 'not_found', 'partial', 'partial', 'not_found', 'partial', 'partial']), []); // 第一次就有
  assert.deepEqual(one(['not_found', 'not_found', 'partial', 'partial', 'not_found', 'not_found', 'yes', 'partial', 'not_found', 'partial', 'partial']), []); // 曾達到又退回
  assert.deepEqual(one(['not_found', 'not_found', 'yes', 'yes', 'yes', 'partial', 'partial', 'yes', 'partial']), ['未發現→部分提供@3:confirmed']); // 有不穩定，只認部分
  assert.deepEqual(one(['partial', 'partial', 'not_found', 'partial', 'yes', 'yes', 'yes']), ['部分提供→有@5:confirmed']);
  assert.deepEqual(one(['not_found', 'partial', 'partial', 'yes', 'yes']), ['部分提供→有@4:confirmed', '未發現→部分提供@2:confirmed']);
  assert.deepEqual(one(['not_found', 'not_found', 'yes']), ['未發現→有@3:potential']);
});

test('市場事件：年增率低於門檻才列；官方統計為已確認', () => {
  const ind = (code, o) => ({ code, name: `產業${code}`, overview: { hasData: true, latestMonth: '2026-10', period: { from: '2025-11', to: '2026-10' }, ...o } });
  const ev = detectMarketEvents({ industries: [ind('56', { yoyPeriod: -0.12, yoyMonth: -0.05 }), ind('79', { yoyPeriod: 0.1, yoyMonth: -0.25 }), ind('47', { yoyPeriod: -0.05, yoyMonth: -0.1 })] });
  assert.deepEqual(ev.map((e) => e.detail.industry), ['56', '79']);
  assert.equal(ev[0].status, 'confirmed'); assert.equal(ev[0].occurred_at, '2026-10-31'); assert.equal(ev[0].detail.magnitude, 'partial');
  assert.equal(ev[1].detail.magnitude, 'full'); assert.equal(ev[1].source_key, 'einvoice');
});

test('新進入者事件：相對指數與最少家數門檻；官方資料為已確認；資料不足不列', () => {
  const ent = (code, o) => ({ code, hasData: true, statDate: '2026-12-12', recent: 60, previous: 30, ratio: 2, baseline: { recent: 240, previous: 200, ratio: 1.2 }, index: 1.6667,
    period: { recentFrom: '2025-12', recentTo: '2026-11', previousFrom: '2024-12', previousTo: '2025-11' }, topCities: [{ city: '新竹縣', recent: 30 }], ...o });
  const ev = detectEntrantEvents({ entrants: [ent('56'), ent('55', { index: 1.1 }), ent('79', { recent: 12 }), { code: '47-48', hasData: false }], names: { 56: '餐飲業' } });
  assert.equal(ev.length, 1);
  const e = ev[0];
  assert.deepEqual([e.kind, e.status, e.source_key, e.subject, e.occurred_at, e.fingerprint], ['new_registrations', 'confirmed', 'tax_registry', 'market:56:entrants', '2026-11-30', 'ent:56:2026-11']);
  assert.equal(e.title, '餐飲業 新設立家數增加得比整體快');
  assert.equal(e.after_value, '近 12 個月 60 家（相對整體 1.67 倍）');
  assert.equal(e.detail.magnitude, 'full'); assert.match(e.detail.note, /只含營業中店家.*新竹縣 30 家/);
  assert.equal(detectEntrantEvents({ entrants: [ent('56', { index: 1.2 })] })[0].detail.magnitude, 'partial');
});

test('評分：規則計算可能性、影響、可信度與等級；變化判斷', () => {
  const tiers = { run_diff: 5, einvoice: 5, low: 2 };
  const confirmed = { status: 'confirmed', source_key: 'run_diff', site_id: 'b', detail: { magnitude: 'full' } };
  let s = scoreThreat([confirmed], { tiers, keyFeature: true, ownLacks: true });
  assert.deepEqual([s.likelihood, s.impact, s.credibility, s.score, s.level, s.needsVerification], [5, 4, 5, 20, 'high', false]);
  s = scoreThreat([{ ...confirmed, status: 'potential', detail: {} }], { tiers });
  assert.deepEqual([s.likelihood, s.impact, s.score, s.level, s.needsVerification], [3, 1, 3, 'low', true]);
  // 可信度 ≤ 2：最高只能列為中
  s = scoreThreat([{ status: 'confirmed', source_key: 'low', site_id: 'b', detail: { magnitude: 'full' } }, { status: 'confirmed', source_key: 'low', site_id: 'c', detail: {} }], { tiers, keyFeature: true, ownLacks: true });
  assert.equal(s.score, 25); assert.equal(s.level, 'medium'); assert.ok(s.needsVerification);
  // 沒有事件：最高只能列為低
  assert.equal(scoreThreat([], { tiers }).level, 'low');
  assert.equal(levelOf(15), 'high'); assert.equal(levelOf(14), 'medium'); assert.equal(levelOf(7), 'low');
  assert.equal(changeOf({ score: 9, level: 'medium' }, null), 'new');
  assert.equal(changeOf({ score: 15, level: 'high' }, { score: 12, level: 'medium' }), 'upgraded');
  assert.equal(changeOf({ score: 12, level: 'medium' }, { score: 9, level: 'medium' }), 'upgraded');
  assert.equal(changeOf({ score: 10, level: 'medium' }, { score: 9, level: 'medium' }), 'unchanged');
  assert.equal(changeOf({ score: 6, level: 'low' }, { score: 8, level: 'medium' }), 'downgraded');
  assert.equal(threatKey([{ subject: 'feature:b' }, { subject: 'feature:a' }, { subject: 'feature:a' }]), 'feature:a|feature:b');
});

test('Threat Agent：沒有事件不呼叫；引用無效或寫數字的威脅剔除；市場研究模式移除「我方」', () => {
  const events = [{ id: 'u1', title: '競品B 新增「線上付款」', before_value: '未發現', after_value: '有', status: 'confirmed', date_estimated: true, occurred_from: '2026-12-01', occurred_at: '2026-12-08', detail: { feature: '線上付款' } }];
  assert.ok(buildThreatSpec({ project: { name: 'P' }, sites, events: [], model: 'm' }).insufficient);
  const spec = buildThreatSpec({ project: { name: 'P' }, sites, events, ownFeatures: new Map([['線上付款', 'not_found']]), keyFeatures: new Set(['線上付款']), model: 'm' });
  const text = spec.input[0].content[0].text;
  assert.match(text, /E1｜競品B 新增「線上付款」（未發現 → 有）｜已確認｜推估發生於 2026-12-01～2026-12-08｜產業重要功能｜我方現況：未發現/);
  const t = (x) => ({ name: '競品推出線上付款', relevant: true, category: 'new_feature', force: 'rivalry', eventIds: ['E1'], change: '競品B 新增線上付款', why: '我方未發現線上付款', impact: '我方轉換可能流失（E1）', strategy: '補上付款', purpose: '讓顧客直接付款', owner: '產品', gap: '', features: ['線上付款'], validation: '追蹤', ...x });
  const out = spec.postProcess({ summary: '摘要', threats: [t(), t({ eventIds: ['E9'] }), t({ impact: '流失 30%' })] });
  assert.equal(out.threats.length, 1); assert.equal(out._dropped, 2);
  assert.deepEqual(out.threats[0].eventIds, ['u1']); assert.equal(out.threats[0].impact, '我方轉換可能流失');
  const market = buildThreatSpec({ project: { name: 'P' }, sites: sites.filter((s) => !s.is_own), events, model: 'm' });
  assert.equal(market.postProcess({ summary: 's', threats: [t({ impact: '我方會受影響。競品吸引顧客。' })] }).threats[0].impact, '競品吸引顧客。');
  assert.ok(ThreatSchema.safeParse({ summary: 's', threats: [t({ actionId: '' })] }).success);
  // 與專案無直接關係的動態不列為威脅
  const rel = spec.postProcess({ summary: 's', threats: [t({ name: '機場餐飲選擇增加', relevant: false }), t()] });
  assert.deepEqual([rel.threats.map((x) => x.name), rel.offTopic], [['競品推出線上付款'], 1]);
  // 既有改善建議：對應時不保留建議與可做的功能；無效編號視為沒有對應
  const aspec = buildThreatSpec({ project: { name: 'P' }, sites, events, actions: [{ id: 'o3', priority: 'P1', title: '加入線上付款' }], model: 'm' });
  assert.match(aspec.input[0].content[0].text, /A1｜P1｜加入線上付款/);
  const [a, b] = aspec.postProcess({ summary: 's', threats: [t({ actionId: 'A1' }), t({ name: '另一個威脅', actionId: 'A7' })] }).threats;
  assert.deepEqual([a.actionId, a.actionTitle, a.strategy, a.features], ['o3', '加入線上付款', '', []]);
  assert.deepEqual([b.actionId, b.strategy], [null, '補上付款']);
  // 勉強的對應不採用：促銷類（pricing）、或名稱與建議標題沒有共同關鍵詞；保留 AI 的因應建議
  const weak = aspec.postProcess({ summary: 's', threats: [t({ name: '競品加碼促銷', category: 'pricing', actionId: 'A1', strategy: '評估早鳥方案' }), t({ name: 'KKday擴新玩法', category: 'new_feature', actionId: 'A1', strategy: '豐富行程主題', features: [] })] });
  assert.equal(weak.weakLinks, 2);
  assert.deepEqual(weak.threats.map((x) => [x.actionId, x.strategy]), [[null, '評估早鳥方案'], [null, '豐富行程主題']]);
});

const threatCall = ({ fail = false } = {}) => {
  const fn = async (args) => {
    fn.calls.push(args);
    if (fail) throw Object.assign(new Error('boom'), { status: 400 });
    const codes = [...args.input[0].content[0].text.matchAll(/(E\d+)｜([^｜]+)｜/g)].map((m) => [m[1], m[2]]);
    const pick = (kw) => codes.filter(([, t]) => t.includes(kw)).map(([c]) => c);
    const threats = [
      { name: '競品陸續推出線上付款', category: 'new_feature', force: 'rivalry', eventIds: pick('線上付款'), impact: '顧客可能轉往可線上付款的網站', strategy: '優先補上線上付款', features: ['線上付款'], validation: '追蹤詢問轉換' },
      { name: '重複的付款威脅', category: 'new_feature', force: 'rivalry', eventIds: pick('線上付款'), impact: 'x', strategy: 'x', features: [], validation: 'x' },
      { name: '餐飲消費下滑', category: 'industry_trend', force: 'environment', eventIds: pick('下滑'), impact: '需求轉弱', strategy: '加強回購', features: [], validation: '看下月資料' },
    ].filter((x) => x.eventIds.length);
    return { output: { summary: '整體摘要', threats }, usage: { input: 2000, cached: 0, output: 500 } };
  };
  fn.calls = []; return fn;
};

test('完整流程：事件寫入、AI 歸納、程式評分；第二期比較升級與解除；失敗時記錄', async () => {
  const store = memoryStore({ project: { id: 'p1', name: 'P', settings: { budgetUsd: 2 }, industries: { codes: ['56'] } }, sites });
  store.db.pages = [{ id: 'b1', site_id: 'b', url: 'https://b.example/pay', path: '/pay', title: '付款', status: 'done', crawled_at: '2026-12-05T00:00:00Z' }, { id: 'c1', site_id: 'c', url: 'https://c.example/pay', path: '/pay', title: '付款', status: 'done', crawled_at: '2026-12-10T00:00:00Z' }];
  store.db.results.push(
    row(1, 'a', [f('線上付款', 'not_found')], '01'), row(1, 'b', [f('線上付款', 'not_found')], '01'), row(1, 'c', [f('線上付款', 'partial')], '01'),
    row(2, 'a', [f('線上付款', 'not_found')], '08'), row(2, 'b', [f('線上付款', 'yes')], '08'), row(2, 'c', [f('線上付款', 'partial')], '08'),
    { project_id: 'p1', run_no: 2, agent: 'compare', site_id: null, data: { keyFeatures: { items: [{ feature: '線上付款' }] } } },
    { project_id: 'p1', run_no: 2, agent: 'optimize', site_id: null, data: { items: [{ id: 'o1', priority: 'P0', title: '加入線上付款' }] } },
  );
  let decline = -0.12;
  store.marketMetrics = async () => [{ code: '56', name: '餐飲業', overview: { hasData: true, latestMonth: '2026-10', yoyPeriod: decline, yoyMonth: -0.05 } }];
  store.marketNewEntrants = async () => { throw new Error('function mk_new_entrants does not exist'); }; // SQL 尚未執行：略過，不影響其他事件
  const now = Date.now();
  const job = (id) => ({ id, project_id: 'p1', run_no: 2, payload: { budgetUsd: 2, agents: ['threat'] } });
  let call = threatCall();
  let r = await processAnalyzeJob(job('t1'), { store, models, callModel: call, log: () => {}, touchMs: 10_000 });
  assert.equal(r.status, 'done');
  const ti = store.db.ti;
  assert.equal(ti.events.length, 2);
  assert.equal(ti.threats.length, 2, '同一主體的重複威脅合併');
  const pay = ti.threats.find((t) => t.key === 'feature:線上付款');
  const v1 = ti.versions.find((v) => v.threat_id === pay.id);
  // 潛在（只在最新一次）：L3；影響 1＋重要功能＋我方缺少＋完整新增 = 4 → 12 中
  assert.deepEqual([pay.status, v1.likelihood, v1.impact, v1.score, v1.level, v1.change, v1.needs_verification], ['potential', 3, 4, 12, 'medium', 'new', true]);
  assert.deepEqual(pay.site_ids, ['b']);
  const mk = ti.threats.find((t) => t.key === 'market:56:decline');
  assert.equal(mk.status, 'confirmed'); assert.deepEqual(mk.markets, [{ country: 'TW', industry: '56', name: '餐飲業' }]);
  assert.equal(ti.runs[0].status, 'done'); assert.equal(ti.runs[0].threat_count, 2); assert.equal(ti.runs[0].new_count, 2);
  assert.deepEqual(store.db.results.find((x) => x.agent === 'threat' && x.run_no === 2).data.checks.errors, ['entrants'], '新進入者讀取失敗時記錄，不影響其他事件');
  assert.ok(ti.runs[0].cost_usd > 0);
  assert.equal(store.db.agentRuns.filter((x) => x.agent === 'threat').length, 1);
  assert.match(call.calls[0].input[0].content[0].text, /A1｜P0｜加入線上付款/, '既有改善建議交給 Threat Agent');
  assert.ok(new Date(store.db.results.find((x) => x.agent === 'threat').data.generatedAt).getTime() >= now - 1000);

  // 第 3 次分析：競品B 維持（已確認）、競品C 也新增 → 升級；市場回升 → 解除
  store.db.results.push(row(3, 'a', [f('線上付款', 'not_found')], '15'), row(3, 'b', [f('線上付款', 'yes')], '15'), row(3, 'c', [f('線上付款', 'yes', [{ pageId: 'c1' }])], '15'),
    { project_id: 'p1', run_no: 3, agent: 'compare', site_id: null, data: { keyFeatures: { items: [{ feature: '線上付款' }] } } });
  decline = 0.02;
  call = threatCall();
  r = await processAnalyzeJob({ ...job('t2'), run_no: 3 }, { store, models, callModel: call, log: () => {}, touchMs: 10_000 });
  assert.equal(r.status, 'done');
  const run2 = ti.runs[1];
  const v2 = ti.versions.find((v) => v.threat_id === pay.id && v.run_id === run2.id);
  assert.deepEqual([pay.status, v2.likelihood, v2.score, v2.level, v2.change], ['confirmed', 5, 25, 'high', 'upgraded']);
  assert.deepEqual(pay.site_ids.sort(), ['b', 'c']);
  assert.ok(mk.resolved_at, '本期沒有的威脅標示解除');
  assert.equal(run2.upgraded_count, 1);
  // 市場事件歷史保留，功能事件 fingerprint 不重複
  assert.equal(ti.events.filter((e) => e.source_key === 'einvoice').length, 1);
  assert.equal(ti.events.filter((e) => e.fingerprint === 'feat:b:線上付款:yes').length, 1);
  assert.equal(ti.events.find((e) => e.fingerprint === 'feat:b:線上付款:yes').status, 'confirmed');

  // AI 失敗：執行紀錄為失敗，任務失敗，既有威脅保留
  r = await processAnalyzeJob({ ...job('t3'), run_no: 3 }, { store, models, callModel: threatCall({ fail: true }), log: () => {}, touchMs: 10_000 });
  assert.equal(r.status, 'failed'); assert.equal(ti.runs[2].status, 'failed'); assert.ok(ti.runs[2].error);
  assert.equal(ti.threats.length, 2);
});

test('沒有事件：不呼叫 AI，執行完成且威脅為 0', async () => {
  const store = memoryStore({ project: { id: 'p1', name: 'P', settings: { budgetUsd: 2 } }, sites });
  store.db.results.push(row(1, 'b', [f('線上付款', 'yes')], '01'));
  const call = threatCall();
  const r = await processAnalyzeJob({ id: 'x', project_id: 'p1', run_no: 1, payload: { agents: ['threat'] } }, { store, models, callModel: call, log: () => {}, touchMs: 10_000 });
  assert.equal(r.status, 'done'); assert.equal(call.calls.length, 0);
  assert.equal(store.db.ti.runs[0].threat_count, 0);
  // 沒有事件也記錄已檢查項目：功能變化可比對 1 次（需要 2 次）；未確認產業
  const c = store.db.results.find((x) => x.agent === 'threat').data.checks;
  assert.deepEqual([c.tiRunNo, c.feature.comparableRuns, c.feature.required, c.industriesConfirmed, c.market.length, c.entrants.length], [1, 1, 2, false, 0, 0]);
});

test('完整流程：新進入者事件交給 AI、歸為威脅並以產業層級評分', async () => {
  const store = memoryStore({ project: { id: 'p1', name: 'P', settings: { budgetUsd: 2 }, industries: { codes: ['56'] } }, sites });
  store.db.results.push(row(1, 'b', [f('線上付款', 'yes')], '01'));
  store.marketMetrics = async () => [{ code: '56', name: '餐飲業', overview: { hasData: true, latestMonth: '2026-10', yoyPeriod: 0.1, yoyMonth: 0.05 } }];
  store.marketNewEntrants = async () => [{ code: '56', hasData: true, recent: 80, previous: 40, ratio: 2, baseline: { ratio: 1.2 }, index: 1.67, period: { recentFrom: '2025-12', recentTo: '2026-11' }, topCities: [] }];
  const call = async (args) => {
    call.calls.push(args);
    const code = args.input[0].content[0].text.match(/(E\d+)｜餐飲業 新設立家數增加得比整體快/)[1];
    return { output: { summary: 's', threats: [{ name: '餐飲新店家增加', category: 'new_entrant', force: 'new_entrants', eventIds: [code], actionId: '', impact: '競爭變多', strategy: '強化差異', features: [], validation: '看下季家數' }] }, usage: { input: 1000, cached: 0, output: 200 } };
  };
  call.calls = [];
  const r = await processAnalyzeJob({ id: 'e1', project_id: 'p1', run_no: 1, payload: { agents: ['threat'] } }, { store, models, callModel: call, log: () => {}, touchMs: 10_000 });
  assert.equal(r.status, 'done');
  const t = store.db.ti.threats[0]; const v = store.db.ti.versions[0];
  assert.deepEqual([t.key, t.force, t.status], ['market:56:entrants', 'new_entrants', 'confirmed']);
  // 已確認 5；影響 1＋產業層級＋變化幅度大 = 3 → 15 高
  assert.deepEqual([v.likelihood, v.impact, v.score, v.level], [5, 3, 15, 'high']);
  assert.ok(v.basis.rules.includes('影響 +1：產業層級變化'));
  assert.deepEqual(v.basis.explain, { likelihood: '政府統計資料', impact: '產業整體的變化；變化幅度大', credibility: '實際擷取的網站頁面或政府統計' });
  const c = store.db.results.find((x) => x.agent === 'threat' && x.run_no === 1).data;
  assert.equal(c.threats.length, 1, 'AI 結果保留');
  assert.deepEqual(c.checks.market.map((m) => [m.code, m.yoyPeriod, m.triggered]), [['56', 0.1, false]]);
  assert.deepEqual(c.checks.entrants.map((m) => [m.code, m.name, m.index, m.threshold, m.triggered]), [['56', '餐飲業', 1.67, 1.15, true]]);
});

test('先前存下的產業新聞也套用篩選：展覽、獎項類不交給 AI', async () => {
  const store = memoryStore({ project: { id: 'p1', name: 'P', settings: { budgetUsd: 2 } }, sites });
  store.db.results.push(row(1, 'b', [f('線上付款', 'yes')], '01'));
  store.db.ti.events.push({ id: 'n1', project_id: 'p1', fingerprint: 'n1', source_key: 'tavily_news', site_id: null, kind: 'news', title: '國際金旅獎揭曉優質行程', occurred_at: new Date().toISOString().slice(0, 10), status: 'potential', detail: { industry: '79' } });
  const call = threatCall();
  const r = await processAnalyzeJob({ id: 'x', project_id: 'p1', run_no: 1, payload: { agents: ['threat'] } }, { store, models, callModel: call, log: () => {}, touchMs: 10_000 });
  assert.equal(r.status, 'done'); assert.equal(call.calls.length, 0, '只剩雜訊事件：不呼叫 AI');
  assert.ok(store.db.ti.events.some((e) => e.id === 'n1'), '事件仍保留在時間軸');
});

test('功能事件：新補的截圖或同一份截圖的判定起伏，不列為競品事件', () => {
  const s2 = [{ id: 'b', name: '競品B', is_own: false }];
  const h = (run, day, pages, value, pageId) => ({ run_no: run, site_id: 'b', created_at: `2026-12-${day}T00:00:00Z`, data: { method: 1, inputPages: pages, features: [{ name: '保障', value, evidence: [{ pageId }] }] } });
  // 新上傳的截圖 m1（前一次分析沒有看到）
  const newShot = [h(1, '01', ['b1'], 'partial', 'b1'), h(2, '08', ['b1', 'm1'], 'yes', 'm1')];
  assert.equal(detectFeatureEvents({ history: newShot, sites: s2, pageTimes: new Map([['b1', '2026-11-30T00:00:00Z'], ['m1', '2026-12-05T00:00:00Z']]) }).length, 0);
  // 同一份截圖沒有重新擷取，只是判定改變
  const sameShot = [h(1, '01', ['b1'], 'partial', 'b1'), h(2, '08', ['b1'], 'yes', 'b1')];
  assert.equal(detectFeatureEvents({ history: sameShot, sites: s2, pageTimes: new Map([['b1', '2026-11-30T00:00:00Z']]) }).length, 0);
  // 同一頁面在兩次分析之間重新擷取後才看到：列為事件
  assert.equal(detectFeatureEvents({ history: sameShot, sites: s2, pageTimes: new Map([['b1', '2026-12-05T00:00:00Z']]) }).length, 1);
});

test('威脅分析完成後：這次分析已有綜合報告時，依最新威脅重新產生', async () => {
  const store = memoryStore({ project: { id: 'p1', name: 'P', settings: { budgetUsd: 2 } }, sites });
  store.db.results.push(row(1, 'b', [f('線上付款', 'yes')], '01'), { project_id: 'p1', run_no: 1, agent: 'report', site_id: null, data: { headline: '舊報告' } });
  const agents = [];
  const call = async (args) => { agents.push(args.agent || args.schemaName || 'x'); throw Object.assign(new Error('stop'), { status: 400 }); };
  const r = await processAnalyzeJob({ id: 'x', project_id: 'p1', run_no: 1, payload: { agents: ['threat'] } }, { store, models, callModel: call, log: () => {}, touchMs: 10_000 });
  assert.equal(r.status, 'done', '報告更新失敗不影響威脅分析');
  assert.ok(store.db.agentRuns.some((x) => x.agent === 'report'), '有嘗試重新產生報告');
});

test('已移除的功能事件不交給 AI；說明不用條件句與粗體；結構化內容存進評分依據', async () => {
  const store = memoryStore({ project: { id: 'p1', name: 'P', settings: { budgetUsd: 2 } }, sites });
  store.db.results.push(row(1, 'b', [f('線上付款', 'yes')], '01'));
  const today = new Date().toISOString().slice(0, 10);
  store.db.ti.events.push(
    { id: 'old', project_id: 'p1', fingerprint: 'feat:b:保障:yes', source_key: 'run_diff', site_id: 'b', kind: 'feature_upgraded', title: '競品B 的「保障」由部分提供變為完整提供', occurred_at: today, status: 'confirmed', detail: { feature: '保障' } },
    { id: 'n1', project_id: 'p1', fingerprint: 'n1', source_key: 'tavily_news', site_id: 'b', kind: 'promotion', title: '競品B 推機票買一送一', occurred_at: today, status: 'potential', detail: { domains: ['udn.com', 'ctee.com.tw'] } },
  );
  const call = async (args) => {
    call.calls.push(args);
    const text = args.input[0].content[0].text;
    const code = text.match(/(E\d+)｜競品B 推機票買一送一/)[1];
    return { output: { summary: 's', threats: [{ name: '競品B 推機票買一送一', relevant: true, category: 'pricing', force: 'rivalry', eventIds: [code], actionId: '', change: '競品B 推出機票買一送一', why: '我方搜尋結果未見優惠標籤', impact: '若確認，比價旅客先被**機票優惠**吸引', strategy: '若確認，搜尋結果加入優惠標籤', purpose: '讓比價旅客看到我方優惠', owner: '產品', features: [], validation: '看優惠標籤點擊', gap: '競品B 官網活動頁是否上線' }] }, usage: { input: 1000, cached: 0, output: 200 } };
  };
  call.calls = [];
  const r = await processAnalyzeJob({ id: 'x', project_id: 'p1', run_no: 1, payload: { agents: ['threat'] } }, { store, models, callModel: call, log: () => {}, touchMs: 10_000 });
  assert.equal(r.status, 'done');
  assert.ok(!/保障/.test(call.calls[0].input[0].content[0].text), '已移除的功能事件不交給 AI');
  const v = store.db.ti.versions[0];
  assert.equal(v.impact_text, '比價旅客先被機票優惠吸引'); assert.equal(v.strategy, '搜尋結果加入優惠標籤');
  assert.deepEqual(v.basis.detail, { change: '競品B 推出機票買一送一', why: '我方搜尋結果未見優惠標籤', purpose: '讓比價旅客看到我方優惠', owner: '產品', gap: '競品B 官網活動頁是否上線' });
  assert.deepEqual(v.basis.explain, { likelihood: '2 家媒體報導，尚未核對競品官網', impact: '只有 1 個競品', credibility: '新聞媒體，多個來源互相印證' });
});

test('與前端一致：新進業者門檻、電子發票低估產業（只部署 Worker 時略過）', async (t) => {
  const { existsSync } = await import('node:fs');
  const url = new URL('../../src/features/competitor/marketConstants.js', import.meta.url);
  if (!existsSync(url)) return t.skip('沒有前端程式（只部署 Worker 時）');
  const front = await import(url.href);
  const { ENTRANTS } = await import('../src/threat/detect.js');
  const { UNDERCOUNT } = await import('../src/agents/market.js');
  assert.equal(front.ENTRANT_INDEX, ENTRANTS.index);
  assert.deepEqual(Object.keys(front.UNDERCOUNT).sort(), Object.keys(UNDERCOUNT).sort());
});
