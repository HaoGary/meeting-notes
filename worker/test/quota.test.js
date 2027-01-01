// 平台費用 › 使用中的 API：Tavily 官方 GET /usage 額度同步
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tavilyUsage } from '../src/search.js';
import { syncTavilyQuota } from '../src/quota.js';

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

test('tavilyUsage：GET /usage、Key 只放標頭；取方案額度（沒有方案上限時改用 Key 額度）', async () => {
  let seen;
  const fetchImpl = async (url, opts) => { seen = { url, opts }; return json({ key: { usage: 150, limit: 1000 }, account: { current_plan: 'Researcher', plan_usage: 320, plan_limit: 1000, paygo_usage: 0, paygo_limit: null } }); };
  const u = await tavilyUsage({ apiKey: 'tvly-x', fetchImpl });
  assert.equal(seen.url, 'https://api.tavily.com/usage');
  assert.equal(seen.opts.method, 'GET'); assert.equal(seen.opts.headers.Authorization, 'Bearer tvly-x');
  assert.deepEqual(u, { plan: 'Researcher', used: 320, limit: 1000 });
  const u2 = await tavilyUsage({ apiKey: 'k', fetchImpl: async () => json({ key: { usage: 5, limit: 100 }, account: { current_plan: 'Custom', plan_usage: 5, plan_limit: null } }) });
  assert.deepEqual(u2, { plan: 'Custom', used: 5, limit: 100 });
});

test('tavilyUsage：錯誤訊息不含金鑰', async () => {
  await assert.rejects(tavilyUsage({ apiKey: 'tvly-secret', fetchImpl: async () => json({}, 401) }), (e) => /Tavily API Key 無效/.test(e.message) && !e.message.includes('tvly-secret'));
});

test('syncTavilyQuota：1 小時內已同步就略過；寫入方案、已用、上限與時間；失敗不中斷', async () => {
  const writes = []; let at = null; let calls = 0;
  const db = { quotaAt: async () => at, setQuota: async (id, row) => { writes.push([id, row]); } };
  const fetchImpl = async () => { calls++; return json({ key: { usage: 1, limit: null }, account: { current_plan: 'Researcher', plan_usage: 40, plan_limit: 1000 } }); };
  const now = new Date('2027-01-01T08:00:00Z');
  assert.equal(await syncTavilyQuota({ db, apiKey: 'k', fetchImpl, now }), true);
  assert.deepEqual(writes[0], ['tavily', { quota_plan: 'Researcher', quota_used: 40, quota_limit: 1000, quota_at: now.toISOString() }]);
  at = new Date(now.getTime() - 30 * 60_000).toISOString();
  assert.equal(await syncTavilyQuota({ db, apiKey: 'k', fetchImpl, now }), false); assert.equal(calls, 1);
  assert.equal(await syncTavilyQuota({ db, apiKey: '', fetchImpl, now }), false);
  const logs = [];
  at = null;
  assert.equal(await syncTavilyQuota({ db, apiKey: 'k', fetchImpl: async () => json({}, 500), now, log: (...a) => logs.push(a.join(' ')) }), false);
  assert.match(logs[0], /Tavily/);
});
