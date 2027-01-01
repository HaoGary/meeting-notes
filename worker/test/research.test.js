// AI 市場情報 第 4 階段：Gemini Deep Research（Interactions API）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GEMINI_API, RESEARCH_AGENT, buildPrompt, costOfUsage, extractReport, extractSources, runMarketResearch } from '../src/research.js';

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const topic = { name: '旅遊業', regions: ['TW', 'JP'], brands: ['雄獅'], industries: [], keywords: ['自由行'], products: [] };

test('提示詞：繁體中文、主題資訊、報告結構與引用來源要求', () => {
  const p = buildPrompt('日本自由行 2027 年價格趨勢', topic);
  assert.match(p, /繁體中文/); assert.match(p, /日本自由行 2027 年價格趨勢/); assert.match(p, /雄獅/); assert.match(p, /台灣、日本/);
  for (const h of ['摘要', '主要發現', '機會與風險', '建議行動', '資料限制']) assert.ok(p.includes(h), h);
});

test('報告與來源：取最後一個 model_output 的文字；來源取 Markdown 連結並去重', () => {
  const it = { steps: [{ type: 'thought', content: [{ type: 'text', text: 'x' }] }, { type: 'model_output', content: [{ type: 'text', text: '# 報告\n見 [觀光署](https://admin.taiwan.net.tw/a) 與 [觀光署](https://admin.taiwan.net.tw/a)、https://www.jnto.go.jp/b。' }, { type: 'image', data: 'x' }] }] };
  const r = extractReport(it);
  assert.match(r, /^# 報告/);
  assert.deepEqual(extractSources(r), [{ title: '觀光署', url: 'https://admin.taiwan.net.tw/a' }, { title: 'www.jnto.go.jp', url: 'https://www.jnto.go.jp/b' }]);
  assert.equal(extractReport({ outputs: [{ type: 'text', text: 'A' }] }), 'A');
});

test('費用估算：未快取輸入、快取輸入、輸出（含思考）分別計價', () => {
  const c = costOfUsage({ total_input_tokens: 250_000, total_cached_tokens: 150_000, total_output_tokens: 50_000, total_thought_tokens: 10_000 });
  // 100k × 2 + 150k × 0.2 + 60k × 12（每百萬 token 美元）= 0.2 + 0.03 + 0.72
  assert.equal(c, 0.95);
  assert.equal(costOfUsage(null), 0);
});

function memDb(job) {
  const s = { job, patches: [], costs: [], cancel: false };
  return Object.assign(s, {
    claim: async () => { const j = s.job; s.job = null; return j; },
    update: async (id, patch) => { s.patches.push(patch); },
    cancelRequested: async () => s.cancel,
    recordCost: async (id) => { if (s.costFails) throw new Error('自動計算的費用只能由系統同步產生'); s.costs.push(id); },
  });
}

test('執行：建立背景研究 → 輪詢到完成 → 寫回報告、來源、用量與費用，並記錄平台費用', async () => {
  const db = memDb({ id: 'r1', question: '日本自由行價格趨勢研究', topic, interaction_id: null, started_at: new Date().toISOString() });
  const calls = []; let polls = 0;
  const fetchImpl = async (url, opts = {}) => {
    calls.push([opts.method || 'GET', url, opts.headers?.['x-goog-api-key'], opts.body ? JSON.parse(opts.body) : null]);
    if (opts.method === 'POST') return json({ id: 'int_1', status: 'in_progress' });
    polls++;
    return polls < 2 ? json({ id: 'int_1', status: 'in_progress' }) : json({ id: 'int_1', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '## 摘要\n[來源](https://example.gov.tw/x)' }] }], usage: { total_input_tokens: 1_000_000, total_cached_tokens: 0, total_output_tokens: 0 } });
  };
  const n = await runMarketResearch({ db, apiKey: 'AIza-test', deadline: Date.now() + 60_000, workerId: 'w', fetchImpl, sleep: async () => {}, log: () => {} });
  assert.equal(n, 1);
  const [m, url, key, body] = calls[0];
  assert.equal(m, 'POST'); assert.equal(url, `${GEMINI_API}/interactions`); assert.equal(key, 'AIza-test');
  assert.equal(body.agent, RESEARCH_AGENT); assert.equal(body.background, true); assert.equal(body.agent_config.type, 'deep-research');
  assert.deepEqual(db.patches[0], { interaction_id: 'int_1' });
  const done = db.patches.at(-1);
  assert.equal(done.status, 'done'); assert.match(done.report, /摘要/); assert.equal(done.sources.length, 1); assert.equal(done.cost_usd, 2);
  assert.deepEqual(db.costs, ['r1']);
});

test('接手：已有 interaction_id 時不重新建立，直接輪詢；失敗寫回原因', async () => {
  const db = memDb({ id: 'r2', question: 'q'.repeat(12), topic, interaction_id: 'int_9', started_at: new Date().toISOString() });
  const calls = [];
  const fetchImpl = async (url, opts = {}) => { calls.push(opts.method || 'GET'); return json({ id: 'int_9', status: 'failed', error: { message: 'quota exceeded' } }); };
  await runMarketResearch({ db, apiKey: 'k', deadline: Date.now() + 60_000, workerId: 'w', fetchImpl, sleep: async () => {}, log: () => {} });
  assert.deepEqual(calls, ['GET']);
  assert.equal(db.patches.at(-1).status, 'failed'); assert.match(db.patches.at(-1).error, /quota exceeded/);
});

test('取消：使用者要求取消時呼叫 Google 取消並標記已取消', async () => {
  const db = memDb({ id: 'r3', question: 'q'.repeat(12), topic, interaction_id: 'int_3', started_at: new Date().toISOString() });
  db.cancel = true;
  const calls = [];
  const fetchImpl = async (url, opts = {}) => { calls.push([opts.method || 'GET', url]); return json({ id: 'int_3', status: 'in_progress' }); };
  await runMarketResearch({ db, apiKey: 'k', deadline: Date.now() + 60_000, workerId: 'w', fetchImpl, sleep: async () => {}, log: () => {} });
  assert.ok(calls.some(([m, u]) => m === 'POST' && u === `${GEMINI_API}/interactions/int_3/cancel`));
  assert.equal(db.patches.at(-1).status, 'cancelled');
});

test('沒有 GEMINI_API_KEY：研究標記失敗並說明，不連線', async () => {
  const db = memDb({ id: 'r4', question: 'q'.repeat(12), topic, interaction_id: null, started_at: new Date().toISOString() });
  await runMarketResearch({ db, apiKey: '', deadline: Date.now() + 60_000, workerId: 'w', fetchImpl: async () => { throw new Error('不應連線'); }, sleep: async () => {}, log: () => {} });
  assert.equal(db.patches.at(-1).status, 'failed'); assert.match(db.patches.at(-1).error, /GEMINI_API_KEY/);
  assert.deepEqual(db.costs, ['r4']); // 失敗也要結算（資料庫全額退回預扣的 AI 點數）
});

test('逾時：超過 60 分鐘取消並標記失敗；Worker 時間用完時留給下一次接手', async () => {
  const db = memDb({ id: 'r5', question: 'q'.repeat(12), topic, interaction_id: 'int_5', started_at: new Date(Date.now() - 61 * 60_000).toISOString() });
  const fetchImpl = async () => json({ id: 'int_5', status: 'in_progress' });
  await runMarketResearch({ db, apiKey: 'k', deadline: Date.now() + 60_000, workerId: 'w', fetchImpl, sleep: async () => {}, log: () => {} });
  assert.equal(db.patches.at(-1).status, 'failed'); assert.match(db.patches.at(-1).error, /逾時/);
  const db2 = memDb({ id: 'r6', question: 'q'.repeat(12), topic, interaction_id: 'int_6', started_at: new Date().toISOString() });
  await runMarketResearch({ db: db2, apiKey: 'k', deadline: Date.now() - 1, workerId: 'w', fetchImpl, sleep: async () => {}, log: () => {} });
  assert.ok(!db2.patches.some((p) => p.status));
});

test('平台費用寫入失敗：研究結果照常寫回（先存結果、再記費用）', async () => {
  const db = memDb({ id: 'r7', question: 'q'.repeat(12), topic, interaction_id: 'int_7', started_at: new Date().toISOString() });
  db.costFails = true; const logs = [];
  const fetchImpl = async () => json({ id: 'int_7', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '## 摘要\n內容' }] }], usage: { total_input_tokens: 1_000_000 } });
  await runMarketResearch({ db, apiKey: 'k', deadline: Date.now() + 60_000, workerId: 'w', fetchImpl, sleep: async () => {}, log: (...a) => logs.push(a.join(' ')) });
  assert.equal(db.patches.at(-1).status, 'done'); assert.equal(db.patches.at(-1).cost_usd, 2);
  assert.ok(logs.some((l) => /平台費用／點數結算失敗/.test(l)));
});

// ── 優化（Worker 0.57.0）：依 2027-01-01 正式環境第一份研究的實際用量調整 ──
import { cleanReport, researchMetrics, PROMPT_VERSION } from '../src/research.js';

test('報告清理：移除 Agent 自動附的參考資料清單（vertexaisearch 轉址）、[cite: n] 標記與多餘反引號；內文原始連結保留', () => {
  const raw = '## 摘要\n- 出國 1,894 萬人次 `[交通部觀光署](https://www.taiwan.net.tw/a)[cite: 1, 2]。\n\n## 資料限制\n- 部分為推估\n\n**Sources:**\n1. [udn.com](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AAA)\n2. [storm.mg](https://vertexaisearch.cloud.google.com/grounding-api-redirect/BBB)\n';
  const r = cleanReport(raw);
  assert.match(r, /\[交通部觀光署\]\(https:\/\/www\.taiwan\.net\.tw\/a\)。/);
  assert.doesNotMatch(r, /cite:|vertexaisearch|`|Sources/);
  assert.match(r, /## 資料限制\n- 部分為推估$/);
  // 內文的轉址連結改為純文字網域，不列為來源
  const r2 = cleanReport('見 [udn.com](https://vertexaisearch.cloud.google.com/grounding-api-redirect/X) 報導');
  assert.equal(r2, '見 udn.com 報導');
  assert.deepEqual(extractSources(r2), []);
});

test('提示詞 v2：字數與結構上限、不要另列參考清單、足夠證據即停止；帶入已收集的情報避免重複查證', () => {
  const p = buildPrompt('日本自由行價格趨勢', topic, [{ title: '日本住宿稅調漲', date: '2026-12-20', url: 'https://a.com/x', domain: 'a.com' }]);
  assert.match(p, /1,200–2,500 字/); assert.match(p, /不要在文末另列參考資料/); assert.match(p, /證據足夠就停止搜尋/);
  assert.match(p, /已掌握的情報/); assert.match(p, /日本住宿稅調漲（2026-12-20，a\.com）/);
  assert.ok(p.length < 1200, `提示詞 ${p.length} 字`);
  assert.doesNotMatch(buildPrompt('q'.repeat(12), topic, []), /已掌握的情報/);
  assert.equal(PROMPT_VERSION, 2);
});

test('費用：工具讀取的 token（total_tool_use_tokens）以輸入單價計入；搜尋次數與快取率、執行時間另外記錄', () => {
  const u = { total_input_tokens: 269_511, total_cached_tokens: 23_064, total_output_tokens: 21_705, total_thought_tokens: 28_742, total_tool_use_tokens: 92_809, grounding_tool_count: [{ type: 'google_search', count: 28 }] };
  // (269,511 + 92,809 − 23,064) × 2 + 23,064 × 0.2 + (21,705 + 28,742) × 12（每百萬 token 美元）＝ 0.6785 + 0.0046 + 0.6054
  assert.equal(costOfUsage(u), 1.2885);
  const m = researchMetrics(u, '2027-01-01T09:19:03Z', '2027-01-01T09:38:14Z');
  assert.deepEqual(m, { searches: 28, cacheRate: 8.6, durationSec: 1151, promptVersion: 2 });
});

test('建立研究：只開 Google 搜尋與讀取網頁（不開程式執行）；提示詞帶入已收集的情報', async () => {
  const db = memDb({ id: 'r8', question: '日本自由行價格趨勢研究', topic, topic_id: 't1', interaction_id: null, started_at: new Date().toISOString() });
  db.knownItems = async () => [{ title: '日本住宿稅調漲', date: '2026-12-20', url: 'https://a.com/x', domain: 'a.com' }];
  let body;
  const fetchImpl = async (url, opts = {}) => { if (opts.method === 'POST') { body = JSON.parse(opts.body); return json({ id: 'int_8', status: 'in_progress' }); } return json({ id: 'int_8', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '## 摘要\n內容' }] }], usage: { total_input_tokens: 10 } }); };
  await runMarketResearch({ db, apiKey: 'k', deadline: Date.now() + 60_000, workerId: 'w', fetchImpl, sleep: async () => {}, log: () => {} });
  assert.deepEqual(body.tools, [{ type: 'google_search' }, { type: 'url_context' }]);
  assert.match(body.input, /日本住宿稅調漲/);
  const done = db.patches.at(-1);
  assert.equal(done.usage.metrics.promptVersion, 2); assert.equal(typeof done.usage.metrics.durationSec, 'number');
});
