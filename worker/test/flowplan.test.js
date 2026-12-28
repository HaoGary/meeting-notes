// 流程規劃（跨網站）：截圖減量（Token 優化第 2 階段 #7；折衷為最多 18 張）
// 實測：旅遊第 24 次、手搖飲第 24 次流程規劃各附 24 張截圖，輸入 3.5–4.2 萬 tokens；功能分析實際引用的頁面每站 3–8 頁
import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { buildFlowplanSpec, citedPageIds } from '../src/agents/flowplan.js';

const png = await sharp({ create: { width: 1280, height: 900, channels: 3, background: '#eee' } }).png().toBuffer();
const store = { download: async () => png };
const sites = [{ id: 'a', name: '喜鴻', origin: 'https://a.tw', is_own: true }, { id: 'b', name: '雄獅', origin: 'https://b.tw' }, { id: 'c', name: 'KKday', origin: 'https://c.tw' }];
const cats = ['home', 'search', 'listing', 'detail', 'form', 'contact', 'other', 'article', 'about', 'listing'];
const pages = sites.flatMap((s) => cats.map((category, i) => ({ id: `${s.id}${i}`, site_id: s.id, status: 'done', category, depth: i ? 1 : 0, path: `/${category}${i}`, title: `${s.name}${category}${i}`, shots: { desktop: `${s.id}${i}d`, mobile: `${s.id}${i}m` } })));
const fn = (ids) => ({ features: [{ name: '搜尋', value: 'yes', detail: '首頁搜尋', evidence: ids.slice(0, 1).map((pageId) => ({ pageId })) }], flows: [{ name: '找行程', nodes: ids.map((pageId, i) => ({ label: `步驟${i}`, evidence: [{ pageId }] })) }] });
const refs = (spec) => spec.input[0].content.filter((c) => c.type === 'input_text' && /^\n\[截圖 I\d+\]/.test(c.text)).map((c) => c.text);
const imgs = (spec) => spec.input[0].content.filter((c) => c.type === 'input_image').length;

test('功能分析引用的頁面：從結果中找出所有 pageId（去重）', () => {
  assert.deepEqual([...citedPageIds(fn(['a3', 'a1', 'a3']))].sort(), ['a1', 'a3']);
  assert.equal(citedPageIds(null).size, 0);
  assert.equal(citedPageIds({ insufficient: true }).size, 0);
});

test('截圖減量（折衷）：先附功能分析引用的頁面，配額有剩再補其他頁面；總數最多 18 張、每站平均分配、Desktop 優先', async () => {
  const fnResults = { a: fn(['a3', 'a1', 'a5']), b: fn(['b2', 'b0']), c: fn(['c4']) };
  const spec = await buildFlowplanSpec({ project: { name: 'P', settings: {} }, sites, pages, fnResults, store, model: 'gpt-5.5' });
  const r = refs(spec);
  assert.ok(imgs(spec) <= 18, `最多 18 張，實際 ${imgs(spec)}`);
  assert.equal(spec.meta.tiles, imgs(spec));
  const pagesUsed = new Set(spec.meta.pages);
  for (const id of ['a1', 'a3', 'a5', 'b0', 'b2', 'c4']) assert.ok(pagesUsed.has(id), `引用的頁面 ${id} 要附上`);
  const a = r.filter((t) => t.includes('喜鴻'));
  assert.equal(a.length, 6, '每站最多 6 張（18 ÷ 3）');
  assert.deepEqual(a.slice(0, 3).map((t) => t.match(/（(\/\w+)，/)[1]), ['/search1', '/detail3', '/contact5'], '引用的頁面排在最前面（依頁面類型順序）');
  assert.ok(a.slice(0, 3).every((t) => /Desktop/.test(t)), 'Desktop 優先');
  assert.ok(a.slice(3).every((t) => /Desktop/.test(t)), '配額有剩先補其他頁面的 Desktop，不先補 Mobile');
});

test('功能分析沒有結果的網站：沿用原本的挑選方式（每種頁面類型先取 1 頁），但仍受每站配額限制', async () => {
  const fnResults = { a: fn(['a3']), b: null, c: { insufficient: true } };
  const spec = await buildFlowplanSpec({ project: { name: 'P', settings: {} }, sites, pages, fnResults, store, model: 'gpt-5.5' });
  assert.ok(imgs(spec) <= 18);
  const b = refs(spec).filter((t) => t.includes('雄獅'));
  assert.equal(b.length, 6, '雄獅沒有功能分析結果：照原方式補滿配額');
  assert.match(b[0], /\/home0/, '首頁優先');
});
