// 價格來源（Serper）：關鍵字、來源篩選、回頭驗證、規格分組、調價偵測、快取與每月上限
// 測試資料取自實際頁面：TEATOP 第一味 nidin 桃園復興店（JSON-LD 商品價格）、KKday 北海道一日遊（爬蟲 403）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPriceQueries, pickSources, specOf, normName, itemsFromPage, compareGroups, priceChanges, collectPricing, PRICING, pricingPages } from '../src/price/collect.js';

const sites = [
  { id: 'tt', name: 'TeaTop第一味', url: 'https://www.teatop.com.tw/', origin: 'https://www.teatop.com.tw', is_own: false },
  { id: 'cs', name: '清心福全', url: 'https://www.chingshin.tw/', origin: 'https://www.chingshin.tw', is_own: false },
  { id: 'mw', name: '希望好茶', url: 'https://www.mr-wish.com/', origin: 'https://www.mr-wish.com', is_own: false },
];
const ld = (items) => items.map(([name, p]) => JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name, brand: { '@type': 'Brand', name: 'TEATOP第一味' }, offers: { '@type': 'AggregateOffer', lowPrice: p, highPrice: p, priceCurrency: 'TWD' } }));
const ttPage = { ok: true, status: 200, finalUrl: 'https://order.nidin.shop/menu/15073', title: 'TEATOP第一味-桃園復興店-菜單 ｜ 你訂', text: 'TEATOP第一味 桃園復興店 聖誕節限定-阿華田可可同品項第二杯八折 活動時間：2026-12-25 ~ 2026-12-27',
  jsonLd: ld([['招牌高山青', 40], ['珍珠紅茶', 50], ['青茶3Q', 55], ['阿華田可可', 70], ['巧莓阿華田', 75], ['珍珠奶茶｜L', 60]]) };

test('關鍵字：只為官網價格不足的品牌產生；台灣繁體中文；零售業才加 Google Shopping；每品牌最多 3 次', () => {
  const qs = buildPriceQueries({ sites, need: ['tt', 'cs'], shopping: false });
  assert.deepEqual(qs.map((q) => q.q), ['TeaTop第一味 價目表', 'TeaTop第一味 線上點餐 價格', '清心福全 價目表', '清心福全 線上點餐 價格']);
  assert.ok(qs.every((q) => q.kind === 'web' && q.gl === 'tw' && q.hl === 'zh-tw'));
  const shop = buildPriceQueries({ sites, need: ['tt'], shopping: true });
  assert.deepEqual(shop.map((q) => q.kind), ['web', 'web', 'shopping']);
  assert.equal(buildPriceQueries({ sites: [...sites, { id: 'x5', name: '五' }, { id: 'x6', name: '六' }], need: ['tt', 'cs', 'mw', 'x5', 'x6'] }).filter((q) => q.siteId === 'x6').length, 0, `最多 ${PRICING.maxBrands} 個品牌`);
});

test('來源篩選：只採官網與官方線上點餐平台；外送平台、部落格、比價站不採用；每品牌最多 3 個', () => {
  const links = [
    { link: 'https://www.teatop.com.tw/menu/north-menu/', title: '北部菜單-TEA TOP第一味' },
    { link: 'https://order.nidin.shop/menu/15073', title: 'TEATOP第一味-桃園復興店-菜單' },
    { link: 'https://www.foodpanda.com.tw/chain/ck2zf/teatop', title: 'TEATOP 第一味(板橋中山店)' },
    { link: 'https://www.ubereats.com/tw/store/teatop', title: 'TEATOP 第一味台中忠孝店' },
    { link: 'https://sekainomys.com/teatop/', title: '菜單價格整理' },
    { link: 'https://order.nidin.shop/menu/15073?x=1', title: '重複' },
  ];
  const picked = pickSources(links, sites[0], { domains: ['nidin.shop'] });
  assert.deepEqual(picked.map((p) => [p.url, p.channel]), [['https://www.teatop.com.tw/menu/north-menu/', 'official'], ['https://order.nidin.shop/menu/15073', 'official_order']]);
});

test('規格與名稱：杯型、容量、天數另外記錄；比較時以去掉規格與括號的名稱分組', () => {
  assert.equal(specOf('珍珠奶茶｜L'), 'L');
  assert.equal(specOf('黃枝香荔枝 大杯'), '大杯');
  assert.equal(specOf('冷泡茶 700ml'), '700ml');
  assert.equal(specOf('北海道富良野・美瑛一日遊'), '1日');
  assert.equal(specOf('九州5日｜一心行大櫻'), '5日');
  assert.equal(specOf('招牌高山青'), null);
  assert.equal(normName('【新品】珍珠奶茶｜L'), normName('珍珠奶茶 L'));
});

test('回頭驗證：讀到來源頁且頁面屬於該品牌才採用價格；結構化價格逐項記錄，分店名稱寫入適用條件', () => {
  const items = itemsFromPage(ttPage, { site: sites[0], source: { url: ttPage.finalUrl, channel: 'official_order', sourceType: 'serper' }, now: '2026-12-26T00:00:00Z' });
  assert.equal(items.length, 6);
  assert.deepEqual(items[0], { siteId: 'tt', product: '招牌高山青', spec: null, channel: 'official_order', price: 40, originalPrice: null, promoPrice: null, unit: null, conditions: '桃園復興店', currency: 'TWD', sourceUrl: 'https://order.nidin.shop/menu/15073', sourceType: 'serper', status: 'verified', capturedAt: '2026-12-26T00:00:00Z' });
  assert.equal(items.find((x) => x.product === '珍珠奶茶｜L').spec, 'L');
  assert.deepEqual(itemsFromPage({ ...ttPage, title: '五十嵐-菜單', text: '五十嵐' }, { site: sites[0], source: { url: 'u', channel: 'official_order' } }), [], '別的品牌的頁面不採用');
  const textOnly = itemsFromPage({ ok: true, title: 'Mr.WISH 希望好茶 嘗鮮優惠', text: '希望好茶 金選烏瓦奶茶 $49 金選烏瓦鮮奶茶 $59 加價 $10', jsonLd: [] }, { site: sites[2], source: { url: 'https://www.mr-wish.com/x', channel: 'official' } });
  assert.deepEqual(textOnly.map((x) => [x.product, x.price]), [[null, 49], [null, 59]], '沒有結構化資料時只記金額（不比較）');
});

test('比較分組：同名稱、同規格、同通路且至少 2 個品牌才比較；規格不同不比', () => {
  const it = (siteId, product, price, channel = 'official_order') => ({ siteId, product, spec: specOf(product), channel, price, status: 'verified', sourceUrl: `https://x/${siteId}`, conditions: null });
  const groups = compareGroups([it('tt', '珍珠紅茶', 50), it('mw', '珍珠紅茶', 45), it('cs', '珍珠奶茶｜L', 55), it('tt', '珍珠奶茶｜M', 50), it('mw', '招牌高山青', 40), it('tt', '珍珠紅茶', 52), { ...it('cs', '珍珠紅茶', 30), status: 'unverified' }]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].prices.map((p) => [p.siteId, p.price]), [['mw', 45], ['tt', 50]], '同品牌取最低價、依價格排序、不含待確認');
  assert.equal(groups[0].spec, null);
});

test('調價偵測：同商品、同規格、同通路變動 10% 以上才算；新品或下架不算調價', () => {
  const it = (siteId, product, price) => ({ siteId, product, spec: null, channel: 'official_order', price, status: 'verified', sourceUrl: 'u' });
  const changes = priceChanges([it('tt', '珍珠紅茶', 50), it('tt', '招牌高山青', 40), it('tt', '舊品', 30)], [it('tt', '珍珠紅茶', 55), it('tt', '招牌高山青', 42), it('tt', '新品', 60)]);
  assert.deepEqual(changes.map((c) => [c.product, c.from, c.to, c.pct]), [['珍珠紅茶', 50, 55, 10]]);
});

const fakeSearch = (map) => { const calls = []; const fn = async (q) => { calls.push(q); return map[q.q] || []; }; fn.calls = calls; return fn; };

test('整體流程：官網價格足夠的品牌不搜尋；搜尋結果回頭驗證；讀不到的來源標示待確認（不顯示金額）；統計與比較只用已驗證的價格', async () => {
  const pages = [{ id: 'p1', site_id: 'mw', status: 'done', source: 'crawl', text_excerpt: '嘗鮮價 $49 起 金選烏瓦奶茶 $49 鮮奶茶 $59 椪糖奶蓋 $69 黃枝香荔枝｜L $79 隨手罐 $40 保冷袋 $29' }];
  const search = fakeSearch({
    'TeaTop第一味 價目表': [{ link: 'https://www.teatop.com.tw/menu/north-menu/', title: '北部菜單' }, { link: 'https://order.nidin.shop/menu/15073', title: 'TEATOP第一味-桃園復興店' }],
    '清心福全 價目表': [{ link: 'https://www.chingshin.tw/product.php', title: '清心福全菜單' }],
  });
  const verify = async (url) => (url.includes('nidin') ? ttPage : url.includes('chingshin') ? { ok: false, error: '網站啟用防機器人驗證' } : { ok: true, title: '北部菜單-TEA TOP第一味', text: 'TEA TOP第一味 北部菜單', jsonLd: [] });
  const out = await collectPricing({ project: { id: 'p', settings: {} }, sites, pages, apiKey: 'k', search, verify, now: new Date('2026-12-26T00:00:00Z'), monthUsed: 0 });
  assert.deepEqual(search.calls.map((q) => q.q), ['TeaTop第一味 價目表', 'TeaTop第一味 線上點餐 價格', '清心福全 價目表', '清心福全 線上點餐 價格'], '希望好茶官網已有 7 筆價格，不搜尋');
  assert.equal(out.serper.searches, 4);
  assert.equal(out.sites.tt.items.length, 6);
  assert.equal(out.sites.tt.stats.sufficient, true);
  assert.equal(out.sites.cs.items.length, 0);
  assert.deepEqual(out.sites.cs.sources.map((s) => [s.status, s.error]), [['unverified', '網站啟用防機器人驗證']]);
  assert.equal(out.sites.mw.searched, false); assert.equal(out.sites.mw.stats.sufficient, true);
  assert.ok(!JSON.stringify(out.sites.cs).includes('"price":'), '待確認的來源沒有金額');
});

test('成本控制：沒有 API Key 不搜尋；7 天內同一組關鍵字沿用上次結果；超過每月上限停止搜尋', async () => {
  const base = { project: { id: 'p', settings: {} }, sites, pages: [], verify: async () => ({ ok: false, error: 'x' }), now: new Date('2026-12-26T00:00:00Z') };
  const s1 = fakeSearch({});
  const off = await collectPricing({ ...base, apiKey: '', search: s1, monthUsed: 0 });
  assert.equal(s1.calls.length, 0); assert.equal(off.serper.enabled, false);
  const first = await collectPricing({ ...base, apiKey: 'k', search: s1, monthUsed: 0 });
  assert.equal(s1.calls.length, 6);
  const s2 = fakeSearch({});
  const again = await collectPricing({ ...base, apiKey: 'k', search: s2, monthUsed: 6, previous: first });
  assert.equal(s2.calls.length, 0); assert.equal(again.serper.cached, true); assert.equal(again.serper.searches, 0);
  const stale = await collectPricing({ ...base, apiKey: 'k', search: s2, monthUsed: 6, previous: { ...first, searchCache: { ...first.searchCache, fetchedAt: '2026-12-01T00:00:00Z' } } });
  assert.equal(s2.calls.length, 6, '超過 7 天重新搜尋'); assert.equal(stale.serper.cached, false);
  const s3 = fakeSearch({});
  const capped = await collectPricing({ ...base, apiKey: 'k', search: s3, monthUsed: PRICING.monthlyMax - 2 });
  assert.equal(s3.calls.length, 2); assert.match(capped.limitations.join(), /每月搜尋上限/);
});

test('提供給品牌定位的價格：已驗證的外部價格轉成虛擬頁面（不當成依據頁面）', () => {
  const vp = pricingPages({ sites: { tt: { items: [{ product: '珍珠紅茶', price: 50, status: 'verified' }, { product: 'x', price: 70, status: 'unverified' }] } } });
  assert.equal(vp.length, 1); assert.equal(vp[0].site_id, 'tt'); assert.equal(vp[0].virtual, true);
  assert.deepEqual(vp[0].meta.offers, [{ name: '珍珠紅茶', low: 50, high: 50 }]);
});

test('Serper 呼叫：金鑰只放在標頭；Google Search 取自然結果、Shopping 取商品連結；錯誤訊息不含金鑰', async () => {
  const { serperSearch } = await import('../src/price/serper.js');
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: true, json: async () => (url.endsWith('/shopping') ? { shopping: [{ title: '冷泡茶 700ml', link: 'https://shop.example/p/1', source: 'Shop', price: 'NT$120' }] } : { organic: [{ title: 'TEATOP第一味-桃園復興店', link: 'https://order.nidin.shop/menu/15073', snippet: '招牌高山青 40' }] }) }; };
  const web = await serperSearch({ q: 'TeaTop第一味 價目表', kind: 'web', gl: 'tw', hl: 'zh-tw' }, { apiKey: 'SECRET', fetchImpl });
  assert.deepEqual(web, [{ link: 'https://order.nidin.shop/menu/15073', title: 'TEATOP第一味-桃園復興店' }], '摘要不保留');
  assert.equal(calls[0].url, 'https://google.serper.dev/search');
  assert.equal(calls[0].init.headers['X-API-KEY'], 'SECRET');
  assert.deepEqual(JSON.parse(calls[0].init.body), { q: 'TeaTop第一味 價目表', gl: 'tw', hl: 'zh-tw', num: 10 });
  const shop = await serperSearch({ q: '冷泡茶', kind: 'shopping', gl: 'tw', hl: 'zh-tw' }, { apiKey: 'SECRET', fetchImpl });
  assert.equal(calls[1].url, 'https://google.serper.dev/shopping'); assert.deepEqual(shop, [{ link: 'https://shop.example/p/1', title: '冷泡茶 700ml' }]);
  const bad = async () => ({ ok: false, status: 403, text: async () => 'Unauthorized SECRET' });
  await assert.rejects(serperSearch({ q: 'x', kind: 'web' }, { apiKey: 'SECRET', fetchImpl: bad }), (e) => /Serper 403/.test(e.message) && !e.message.includes('SECRET'));
});

test('來源頁驗證（真的瀏覽器）：讀取 JSON-LD 與內文；robots.txt 不允許、防機器人驗證、非公開位址都不讀取', async () => {
  const http = await import('node:http');
  const { chromium } = await import('playwright');
  const { createVerifier } = await import('../src/price/verify.js');
  const server = http.createServer((req, res) => {
    const send = (code, body, type = 'text/html; charset=utf-8') => { res.writeHead(code, { 'Content-Type': type }); res.end(body); };
    if (req.url === '/robots.txt') return send(200, 'User-agent: *\nDisallow: /private\n', 'text/plain');
    if (req.url === '/menu') return send(200, `<html><head><title>TEATOP第一味-桃園復興店-菜單</title><script type="application/ld+json">${ld([['招牌高山青', 40]])[0]}</script></head><body><main>TEATOP第一味 菜單 ${'茶'.repeat(50)}</main></body></html>`);
    if (req.url === '/blocked') return send(403, '<html><title>Just a moment...</title><body>Verify you are human.</body></html>');
    return send(200, '<html><title>private</title><body>x</body></html>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    const open = { allowedUrl: async () => true, attach: async () => {} };
    const verify = createVerifier({ browser, guard: open });
    const ok = await verify(`${base}/menu`);
    assert.equal(ok.ok, true); assert.equal(ok.title, 'TEATOP第一味-桃園復興店-菜單');
    assert.deepEqual(itemsFromPage(ok, { site: sites[0], source: { url: ok.finalUrl, channel: 'official_order' } }).map((x) => [x.product, x.price, x.conditions]), [['招牌高山青', 40, '桃園復興店']]);
    assert.match((await verify(`${base}/private/x`)).error, /robots\.txt/);
    assert.match((await verify(`${base}/blocked`)).error, /防機器人驗證/);
    const closed = createVerifier({ browser, guard: { allowedUrl: async () => false, attach: async () => {} } });
    assert.match((await closed(`${base}/menu`)).error, /非公開位址/);
  } finally { await browser.close(); server.close(); }
});

test('品牌定位：只有手動截圖的網站加上外部價格後，仍標示只有手動截圖（網站內容依據不變），但可統計價格', async () => {
  const { buildSources } = await import('../src/agents/positioning.js');
  const s2 = [{ id: 'kk', name: 'KKday', is_own: false }, { id: 'lion', name: '雄獅', is_own: false }];
  const pages = [{ id: 'k1', site_id: 'kk', status: 'done', source: 'manual', text_excerpt: null }];
  const vp = pricingPages({ sites: { kk: { items: [40, 50, 55, 60, 70].map((price) => ({ product: `p${price}`, price, status: 'verified' })) } } });
  const src = buildSources({ project: {}, sites: s2, research: { kk: { summary: 'KKday 的擷取頁面包含首頁與搜尋頁', audience: '旅客', sections: [] } }, voc: null, pages: [...pages, ...vp] });
  assert.ok(src.lines.some((l) => /KKday（只有手動上傳截圖，內容有限）｜網站摘要/.test(l)));
  const pr = [...src.codes].find(([k, c]) => k.startsWith('PR') && c.siteId === 'kk');
  assert.ok(pr, '外部價格可統計'); assert.deepEqual(pr[1].evidence, [{ type: 'price', siteId: 'kk' }], '虛擬頁面不當成依據頁面');
});

test('來源篩選：訂單、會員、登入、購物車這類不會有價格的網址不採用（實測 KKday 搜到「我的訂單」頁）', () => {
  const kk = { id: 'kk', name: 'KKday', url: 'https://www.kkday.com/zh-tw' };
  const picked = pickSources([
    { link: 'https://www.kkday.com/zh-tw/order/orderlist?srsltid=x', title: '我的訂單' },
    { link: 'https://www.kkday.com/zh-tw/member/login', title: '登入' },
    { link: 'https://www.kkday.com/zh-tw/cart', title: '購物車' },
    { link: 'https://www.kkday.com/zh-tw/product/561661', title: '北海道富良野一日遊' },
  ], kk);
  assert.deepEqual(picked.map((p) => p.url), ['https://www.kkday.com/zh-tw/product/561661']);
});

test('不浪費搜尋：官網擷取被防機器人驗證擋下、或上次來源頁被擋的網站不搜尋（搜到也讀不到），並說明原因', async () => {
  const kk = { id: 'kk', name: 'KKday', url: 'https://www.kkday.com/zh-tw', status: 'failed', error: '網站啟用防機器人驗證，已停止擷取（不嘗試繞過）' };
  const s = fakeSearch({});
  const out = await collectPricing({ project: { id: 'p', settings: {} }, sites: [kk, sites[0]], pages: [], apiKey: 'k', search: s, verify: async () => ({ ok: false }), now: new Date('2026-12-27T00:00:00Z') });
  assert.deepEqual([...new Set(s.calls.map((q) => q.siteId))], ['tt']);
  assert.equal(out.sites.kk.searched, false); assert.match(out.sites.kk.skipped, /防機器人驗證/);
  // 上次搜到的官網來源頁都被擋（爬蟲本身沒被擋）：這次不再搜尋
  const prev = { sites: { tt: { sources: [{ url: 'https://www.teatop.com.tw/menu', channel: 'official', status: 'unverified', error: '網站啟用防機器人驗證，未讀取（不嘗試繞過）' }] } } };
  const s2 = fakeSearch({});
  const out2 = await collectPricing({ project: { id: 'p', settings: {} }, sites: [sites[0]], pages: [], apiKey: 'k', search: s2, verify: async () => ({ ok: false }), now: new Date('2026-12-27T00:00:00Z'), previous: prev });
  assert.equal(s2.calls.length, 0); assert.match(out2.sites.tt.skipped, /上次/);
});

test('手動輸入價格：來自手動上傳頁面，標示「手動輸入」並附截圖頁；計入價格區間、比價與調價，足夠時不搜尋', async () => {
  const kk = { id: 'kk', name: 'KKday', url: 'https://www.kkday.com/zh-tw', status: 'failed', error: '網站啟用防機器人驗證，已停止擷取（不嘗試繞過）' };
  const lion = { id: 'lion', name: '雄獅', url: 'https://www.liontravel.com/' };
  const mp = (id, site, prices) => ({ id, site_id: site, status: 'done', source: 'manual', text_excerpt: null, meta: { manual: true, forUrl: 'https://www.kkday.com/zh-tw/product/561661', prices } });
  const pages = [
    mp('m1', 'kk', [{ product: '北海道富良野・美瑛一日遊', spec: '1日', price: 1560, maxPrice: 1980, originalPrice: 1800 }, { product: '旭山動物園一日遊', spec: '1日', price: 1566 }, { product: '小樽運河一日遊', price: 1493 }]),
    mp('m2', 'kk', [{ product: '登別地獄谷一日遊', price: 2070 }, { product: '洞爺湖一日遊', price: 1990 }]),
    mp('m3', 'lion', [{ product: '北海道富良野・美瑛一日遊', spec: '1日', price: 1999 }]),
  ];
  const s = fakeSearch({});
  const out = await collectPricing({ project: { id: 'p', settings: {} }, sites: [kk, lion], pages, apiKey: 'k', search: s, verify: async () => ({ ok: false }), now: new Date('2026-12-27T00:00:00Z') });
  const items = out.sites.kk.items;
  assert.equal(items.length, 5);
  assert.deepEqual(items[0], { siteId: 'kk', product: '北海道富良野・美瑛一日遊', spec: '1日', channel: 'manual', price: 1560, maxPrice: 1980, originalPrice: 1800, promoPrice: null, unit: null, conditions: null, currency: 'TWD', sourceUrl: 'https://www.kkday.com/zh-tw/product/561661', sourceType: 'manual', status: 'manual', pageId: 'm1', capturedAt: '2026-12-27T00:00:00.000Z' });
  assert.equal(out.sites.kk.stats.sufficient, true, '手動價格計入價格區間');
  assert.equal(out.sites.kk.manual, 5);
  assert.deepEqual(out.groups.map((g) => [g.product, g.prices.map((p) => [p.siteId, p.price, p.manual])]), [['北海道富良野・美瑛一日遊', [['kk', 1560, true], ['lion', 1999, true]]]]);
  assert.ok(!s.calls.some((q) => q.siteId === 'kk'), 'KKday 有 5 筆手動價格，不搜尋');
  const vp = pricingPages(out);
  assert.equal(vp.find((p) => p.site_id === 'kk').meta.offers.length, 5, '手動價格提供給品牌定位');
  // 調價：手動價格與上次相比同樣適用
  const next = await collectPricing({ project: { id: 'p', settings: {} }, sites: [kk, lion], pages: [mp('m1', 'kk', [{ product: '旭山動物園一日遊', spec: '1日', price: 1366 }])], apiKey: '', search: s, verify: async () => ({ ok: false }), now: new Date('2026-12-28T00:00:00Z'), previous: out });
  assert.deepEqual(next.changes.map((c) => [c.product, c.from, c.to, c.manual]), [['旭山動物園一日遊', 1566, 1366, true]]);
});

test('來源頁驗證：店家公告彈窗鎖住捲動、分類捲到才載入（實測 TeaTop nidin 點餐頁少抓「找鮮奶」8 筆）→ 只按彈窗內的關閉鈕後捲到頁尾；不點連結、不送表單', { timeout: 60_000 }, async () => {
  const http = await import('node:http');
  const { chromium } = await import('playwright');
  const { createVerifier } = await import('../src/price/verify.js');
  const hits = [];
  const lazy = (name, items) => `<section data-cat="${name}" style="min-height:900px"><h3>${name}</h3><div class="items"></div></section><script>
    new IntersectionObserver((es, o) => es.forEach((e) => { if (e.isIntersecting) { e.target.querySelector('.items').innerHTML = ${JSON.stringify(items.map(([n, p]) => `<div>${n}</div><div>${p}</div>`).join(''))}; o.unobserve(e.target); } })).observe(document.querySelector('[data-cat="${name}"]'));</script>`;
  const page = (dialog) => `<html><head><title>TEATOP第一味-中壢中美店-菜單</title></head><body style="${dialog ? 'position:fixed;top:0;left:0;right:0;overflow:hidden' : ''}"><main>
    <h3>找好茶</h3><div>招牌高山青</div><div>40</div><div>炭焙鐵觀音</div><div>40</div><div style="height:1200px"></div>
    ${lazy('找鮮奶', [['黑糖珍珠鮮奶', 85], ['紅茶鮮奶茶', 70]])}${lazy('找特調', [['雙Q鮮奶茶', 80]])}</main>
    ${dialog ? `<div role="dialog" id="d" style="position:fixed;inset:0;background:#fff8"><div>公告：自備杯不適用外送</div><a href="/leave">關閉</a><form action="/submit" method="post"><button type="submit">確定</button></form><button onclick="document.getElementById('d').remove();document.body.style.cssText=''">關閉視窗</button></div>` : ''}</body></html>`;
  const server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    const send = (code, body, type = 'text/html; charset=utf-8') => { res.writeHead(code, { 'Content-Type': type }); res.end(body); };
    if (req.url === '/robots.txt') return send(200, 'User-agent: *\nAllow: /\n', 'text/plain');
    if (req.url === '/menu-dialog') return send(200, page(true));
    if (req.url === '/menu') return send(200, page(false));
    return send(200, '<html><title>other</title><body>other</body></html>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    const verify = createVerifier({ browser, guard: { allowedUrl: async () => true, attach: async () => {} } });
    for (const path of ['/menu-dialog', '/menu']) {
      const r = await verify(`${base}${path}`);
      assert.equal(r.ok, true, path);
      assert.match(r.text, /黑糖珍珠鮮奶/, `${path}：捲到才載入的分類也讀到`);
      assert.match(r.text, /雙Q鮮奶茶/, `${path}：最後一個分類也讀到`);
      assert.equal(r.finalUrl, `${base}${path}`, '沒有離開頁面');
    }
    assert.ok(!hits.some((h) => /\/leave|\/submit/.test(h)), `不點連結、不送表單：${hits.join(', ')}`);
  } finally { await browser.close(); server.close(); }
});
