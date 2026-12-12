// 產業辨識測試（不連網）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findBans, lookupBans, pickPages, recognizeRegistry, suggestIndustries, validBan } from '../src/industry.js';
import { buildMasterSpec } from '../src/agents/master.js';

const lines = (arr) => (async function* () { yield* arr; })();
const CSV = ['營業地址,統一編號,總機構統一編號,營業人名稱,資本額,設立日期,組織別名稱,使用統一發票,行業代號,名稱,行業代號1,名稱1,行業代號2,名稱2,行業代號3,名稱3',
  ',,,,,,,,,,,,,,,', // 第 2 行為資料日期的哨兵列
  '臺北市中正區,22099131,,甲旅行社,1,1,股份有限公司,Y,791111,旅行社,551011,旅館,,,,',
  '臺北市中正區,04595257,,乙餐飲,1,1,股份有限公司,Y,561111,餐館,,,,,,'];
const CANDIDATES = [{ code: '79', name: '旅行及相關服務業' }, { code: '56', name: '餐飲業' }, { code: '55', name: '住宿業' }, { code: '47-48', name: '零售業' }];

test('統一編號：檢查碼與標籤', () => {
  assert.ok(validBan('22099131'));
  assert.ok(!validBan('22099132'));
  assert.ok(!validBan('00000000'));
  assert.ok(!validBan('1234567'));
  const html = '<footer><p>客服 0800-123-456 訂單 12345678</p><p>公司統編：<b>22099131</b>｜統一編號 22099132（錯誤）</p><script>var x="統一編號 04595257"</script></footer>';
  assert.deepEqual(findBans(html), ['22099131']);
  assert.deepEqual(findBans('統一編號(04595257) 營利事業統一編號:22099131'), ['04595257', '22099131']);
  assert.deepEqual(findBans('電話 22099131'), []); // 沒有統編字樣不採用
});

test('挑選頁面：首頁、關於、聯絡優先，最多 4 頁', () => {
  const pages = [
    { site_id: 's', path: '/tours', html_path: 'a', status: 'done', depth: 1 }, { site_id: 's', path: '/contact', html_path: 'b', status: 'done', depth: 1 },
    { site_id: 's', path: '/', html_path: 'c', status: 'done', depth: 0 }, { site_id: 's', path: '/about-us', html_path: 'd', status: 'done', depth: 1 },
    { site_id: 's', path: '/x', html_path: null, status: 'done' }, { site_id: 't', path: '/', html_path: 'e', status: 'done' },
    { site_id: 's', path: '/privacy', html_path: 'f', status: 'failed' }, { site_id: 's', path: '/blog', html_path: 'g', status: 'done', depth: 2 },
  ];
  assert.deepEqual(pickPages(pages, 's').map((p) => p.path), ['/', '/about-us', '/contact', '/tours']);
});

test('稅籍查詢：只解析命中的統編、主行業在前、略過哨兵列', async () => {
  const found = await lookupBans(['22099131', '11111111'], lines(CSV));
  assert.deepEqual(found.get('22099131').codes, [{ code: '791111', name: '旅行社' }, { code: '551011', name: '旅館' }]);
  assert.equal(found.get('22099131').name, '甲旅行社');
  assert.ok(!found.has('11111111'));
  await assert.rejects(lookupBans(['22099131'], lines(['a,b,c'])), /統一編號/);
});

test('辨識流程：讀網站 HTML → 稅籍 → 建議（登記優先，其次 AI 推薦）', async () => {
  const html = { h1: '<p>統一編號：22099131</p>', h2: '<p>沒有統編</p>', h3: '<p>統編 04595257</p>' };
  const store = { download: async (p) => { if (!html[p]) throw new Error('missing'); return Buffer.from(html[p]); } };
  const sites = [{ id: 'a', is_own: true }, { id: 'b' }, { id: 'c' }];
  const pages = [{ site_id: 'a', path: '/', html_path: 'h1', status: 'done' }, { site_id: 'b', path: '/', html_path: 'h2', status: 'done' }, { site_id: 'c', path: '/', html_path: 'gone', status: 'done' }, { site_id: 'c', path: '/about', html_path: 'h3', status: 'done' }];
  let downloads = 0;
  const reg = await recognizeRegistry({ store, sites, pages, lines: () => { downloads++; return lines(CSV); }, log: () => {} });
  assert.equal(downloads, 1);
  assert.deepEqual(reg.map((r) => [r.siteId, r.ban, r.codes.length]), [['a', '22099131', 2], ['b', null, 0], ['c', '04595257', 1]]);
  // 我方有登記 → 只看我方；主行業權重較高；551011 → 住宿業
  assert.deepEqual(suggestIndustries({ sites, registry: reg, candidates: CANDIDATES }), [
    { code: '79', name: '旅行及相關服務業', source: 'registry' }, { code: '55', name: '住宿業', source: 'registry' }]);
  // 市場研究（沒有我方）→ 所有網站
  const market = sites.map((s) => ({ ...s, is_own: false }));
  assert.deepEqual(suggestIndustries({ sites: market, registry: reg, candidates: CANDIDATES }).map((x) => x.code).sort(), ['55', '56', '79']);
  // 我方沒有登記 → AI 推薦（只接受候選清單內、不重複、最多 3 個）
  const none = [{ siteId: 'a', ban: null, codes: [] }];
  assert.deepEqual(suggestIndustries({ sites, registry: none, candidates: CANDIDATES, aiPicks: [{ code: '79', reason: '販售團體旅遊' }, { code: '99', reason: '自創' }, { code: '79', reason: '重複' }] }),
    [{ code: '79', name: '旅行及相關服務業', source: 'ai', reason: '販售團體旅遊' }]);
  // 稅籍下載失敗：保留統編、沒有行業，不中止
  const failed = await recognizeRegistry({ store, sites: [sites[0]], pages, lines: () => (async function* () { throw new Error('HTTP 503'); })(), log: () => {} });
  assert.deepEqual(failed, [{ siteId: 'a', ban: '22099131', codes: [] }]);
});

test('Master：只有需要時才附產業候選清單；推薦代碼交給程式驗證', () => {
  const args = { project: { name: 'p', description: '' }, sites: [{ name: 'A', is_own: true }], pages: [], compare: { summary: 's', highlights: [] }, optimize: { items: [] }, limitations: [], pagesById: new Map(), model: 'm' };
  const plain = buildMasterSpec(args);
  assert.ok(!plain.input[0].content[0].text.includes('產業候選清單'));
  assert.equal(plain.postProcess({ summary: 'x', keyPoints: [], industries: [{ code: '79', reason: 'r' }] }).industryPicks, undefined);
  const withList = buildMasterSpec({ ...args, industryCandidates: CANDIDATES });
  assert.ok(withList.input[0].content[0].text.includes('79 旅行及相關服務業'));
  assert.deepEqual(withList.postProcess({ summary: 'x', keyPoints: [], industries: [{ code: '79', reason: 'r' }] }).industryPicks, [{ code: '79', reason: 'r' }]);
});
