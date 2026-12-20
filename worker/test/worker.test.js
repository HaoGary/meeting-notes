// Worker 測試：node --test test/（需要 Playwright Chromium）
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { classify, crawlable, normalizeUrl, parseRobots, parseSitemap } from '../src/discover.js';
import { createNetGuard, isPrivateIp } from '../src/netguard.js';
import { runWorker } from '../src/index.js';
import { runCleanup } from '../src/cleanup.js';
import { memoryStore, startSite } from './fixtures.js';

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

test('網址正規化與可擷取判斷', () => {
  assert.equal(normalizeUrl('https://WWW.Example.com/a/?utm_source=x&b=2#top'), 'https://www.example.com/a/?b=2');
  assert.equal(normalizeUrl('https://example.com/a/'), 'https://example.com/a');
  assert.equal(normalizeUrl('https://example.com/zh-tw?gad_source=1&gbraid=x&lang=tw'), 'https://example.com/zh-tw?lang=tw');
  assert.equal(normalizeUrl('/x', 'https://example.com/y'), 'https://example.com/x');
  assert.equal(normalizeUrl('mailto:a@b.c'), null);
  const ctx = { origin: 'https://www.example.com', exclude: ['/blog'] };
  assert.ok(crawlable('https://example.com/tours', ctx));
  assert.ok(!crawlable('https://other.com/', ctx));
  assert.ok(!crawlable('https://example.com/blog/a', ctx));
  assert.ok(!crawlable('https://example.com/file.pdf', ctx));
  assert.ok(crawlable('https://example.com/blogger', ctx));
});

test('robots.txt：最長規則優先、Allow 例外、指定 user-agent', () => {
  const r = parseRobots('User-agent: *\nDisallow: /private\nAllow: /private/ok\nDisallow: /*.json$\nCrawl-delay: 2\nSitemap: https://e.com/s.xml', 'BesttourCompetitorBot');
  assert.ok(r.allowed('https://e.com/'));
  assert.ok(!r.allowed('https://e.com/private/x'));
  assert.ok(r.allowed('https://e.com/private/ok/1'));
  assert.ok(!r.allowed('https://e.com/data.json'));
  assert.ok(r.allowed('https://e.com/data.json?x=1'));
  assert.equal(r.crawlDelay, 2);
  assert.deepEqual(r.sitemaps, ['https://e.com/s.xml']);
  const mine = parseRobots('User-agent: *\nDisallow:\n\nUser-agent: besttourcompetitorbot\nDisallow: /', 'BesttourCompetitorBot');
  assert.ok(!mine.allowed('https://e.com/'));
  assert.ok(parseRobots('User-agent: *\nDisallow:', 'X').allowed('https://e.com/a'));
});

test('Sitemap 與分類', () => {
  assert.deepEqual(parseSitemap('<urlset><url><loc> https://a.com/x?a=1&amp;b=2 </loc></url></urlset>').locs, ['https://a.com/x?a=1&b=2']);
  assert.ok(parseSitemap('<sitemapindex><sitemap><loc>https://a.com/s1.xml</loc></sitemap></sitemapindex>').isIndex);
  assert.equal(classify('https://a.com/'), 'home');
  assert.equal(classify('https://a.com/zh-tw/'), 'home');
  assert.equal(classify('https://a.com/contact'), 'contact');
  assert.equal(classify('https://a.com/tours'), 'listing');
  assert.equal(classify('https://a.com/tours/japan-5d'), 'detail');
  assert.equal(classify('https://a.com/blog/how-to'), 'article');
  assert.equal(classify('https://a.com/x', { passwordInput: true }), 'auth');
  // 搜尋欄不算表單；有個資欄位才算（鳳凰區域頁誤判為表單的修正）
  assert.equal(classify('https://a.com/HALL/Index/EU', { formFields: 7, convFields: 0, searchForm: true, mainText: 4000, pager: true }), 'listing');
  assert.equal(classify('https://a.com/Home/indexG', { formFields: 7, convFields: 0, searchForm: true, mainText: 857 }), 'search');
  assert.equal(classify('https://a.com/THSR', { formFields: 27, convFields: 27, mainText: 1600 }), 'form');
  assert.equal(classify('https://a.com/TOU/TOU0010/26GUM', { formFields: 1, convFields: 0, bookCta: 7, mainText: 800 }), 'detail');
  assert.equal(classify('https://a.com/old', { formFields: 5, mainText: 900 }), 'form', '舊資料沒有 convFields 時沿用 formFields');
});

test('網路防護：擋下內部位址', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.1.1', '172.20.0.1', '::1', 'fd00::1', '::ffff:10.0.0.1']) assert.ok(isPrivateIp(ip), ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) assert.ok(!isPrivateIp(ip), ip);
  const g = createNetGuard({ allowPrivate: false });
  assert.equal(await g.allowedUrl('http://169.254.169.254/computeMetadata/v1/'), false);
  assert.equal(await g.allowedUrl('http://metadata.google.internal/'), false);
  assert.equal(await g.allowedUrl('http://localhost:3000/'), false);
  assert.equal(await g.allowedUrl('file:///etc/passwd'), false);
});

const setup = (origin, settings = {}, extraSites = []) => {
  const project = { id: 'p1', status: 'crawling', settings: { maxPages: 10, maxDepth: 3, devices: ['desktop', 'mobile'], exclude: '', focus: ['uiux'], budgetUsd: 2, ...settings } };
  const sites = [{ id: 's1', project_id: 'p1', url: `${origin}/`, origin, name: 'A' }, ...extraSites];
  const store = memoryStore({ project, sites });
  store.db.jobs = sites.map((s, i) => ({ id: `j${i + 1}`, project_id: 'p1', site_id: s.id, kind: 'crawl', status: 'queued', payload: {} }));
  return store;
};
const run = (store, opts = {}) => runWorker({ store, browser, guard: createNetGuard({ allowPrivate: true }), concurrency: 2, deadline: Date.now() + 120_000, workerId: 't', log: () => {}, ...opts });

test('擷取網站：Sitemap、robots、去重、失敗頁、截圖與樣式', { timeout: 180_000 }, async () => {
  const site = await startSite();
  try {
    const store = setup(site.origin, { maxPages: 12 });
    // 測試時不需要等待間隔
    const n = await runWorker({ store, browser, guard: createNetGuard({ allowPrivate: true }), concurrency: 1, deadline: Date.now() + 170_000, workerId: 't', log: () => {} });
    assert.equal(n, 1);
    assert.deepEqual(store.db.finished, [{ id: 'j1', status: 'done', error: null }]);
    const pages = store.db.pages;
    const paths = pages.map((p) => p.path).sort();
    // robots 禁止的 /private、檔案下載、外部網站都不會擷取；追蹤參數去除後與連結合併為同一頁
    assert.ok(!paths.some((p) => p.startsWith('/private')), paths.join(','));
    assert.ok(!paths.some((p) => p.endsWith('.pdf')));
    assert.equal(new Set(pages.map((p) => p.url)).size, pages.length);
    assert.ok(!paths.some((p) => p.includes('utm_')), '追蹤參數去除');
    // P0：頁數優先用在詳情、搜尋、表單；同一種頁面類型不超過 40%（4.8 → 5 頁）
    const done = pages.filter((p) => p.status === 'done');
    if (process.env.DBG) console.log(pages.map((p) => [p.path, p.category, p.status, p.source]));
    assert.ok(done.some((p) => p.category === 'detail'), '應擷取到詳情頁');
    assert.ok(done.some((p) => p.category === 'form'), '應擷取到表單頁');
    const byCat = done.reduce((m, p) => ({ ...m, [p.category]: (m[p.category] || 0) + 1 }), {});
    assert.ok(Object.values(byCat).every((n) => n <= 5), JSON.stringify(byCat));
    assert.ok(!site.hits.includes('/private/secret'), '不應請求被 robots 禁止的頁面');
    assert.ok(pages.filter((p) => p.status !== 'skipped').length <= 12, '略過的頁面（同標題、已下架）不計入頁數');
    assert.ok(pages.filter((p) => p.path.startsWith('/search?')).length <= 2, '同一路徑的查詢參數最多 2 個');
    const old = pages.find((p) => p.path === '/old-page');
    assert.equal(old.status, 'failed'); assert.equal(old.http_status, 404); assert.equal(old.error, '頁面不存在（404）');
    const home = pages.find((p) => p.path === '/');
    assert.equal(home.status, 'done'); assert.equal(home.category, 'home'); assert.equal(home.source, 'start');
    assert.ok(home.shots.desktop && home.shots.mobile);
    assert.ok(store.db.files[home.shots.desktop].size > 5000, 'desktop screenshot');
    assert.equal(store.db.files[home.shots.mobile].type, 'image/jpeg');
    assert.ok(home.html_path.endsWith('.html'));
    assert.ok(home.text_excerpt.includes('精選旅遊行程'));
    assert.deepEqual(home.meta.nav.slice(0, 4), ['首頁', '行程', '關於', '聯絡']);
    assert.ok(home.style.colors.length > 0 && home.style.fonts[0].value === 'Arial');
    assert.ok(home.style.buttons.some((b) => b.bg === '#f59e0b' && b.radius === 6), JSON.stringify(home.style.buttons));
    const contact = pages.find((p) => p.path === '/contact');
    assert.equal(contact.category, 'contact'); assert.equal(contact.meta.formsDetail[0].fields, 3); assert.equal(contact.meta.formsDetail[0].required, 2);
    assert.equal(store.db.sites.s1.pages_failed, 1);
    assert.equal(store.db.sites.s1.pages_done, pages.filter((p) => p.status === 'done').length);
    assert.ok(store.db.sites.s1.robots.found);

    // 重新擷取失敗頁：成功的頁面不重抓
    const before = site.hits.length; const doneBefore = store.db.sites.s1.pages_done;
    store.db.jobs.push({ id: 'j9', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: { retryFailed: true } });
    await run(store, { concurrency: 1 });
    const again = site.hits.slice(before).filter((h) => !/robots|sitemap/.test(h));
    assert.ok(again.includes('/old-page'));
    assert.ok(!again.includes('/about'), again.join(','));
    assert.ok(store.db.sites.s1.pages_done >= doneBefore);
  } finally { await site.close(); }
});

test('防機器人驗證：停止擷取、不重試繞過', { timeout: 60_000 }, async () => {
  const site = await startSite({ blocked: true });
  try {
    const store = setup(site.origin);
    await run(store);
    assert.equal(store.db.finished[0].status, 'failed');
    assert.match(store.db.finished[0].error, /防機器人驗證/);
    assert.equal(store.db.pages.length, 1);
    assert.ok(site.hits.filter((h) => h === '/').length <= 2, '只嘗試一次（另有 1 次確認主機的請求）');
  } finally { await site.close(); }
});

test('連續被拒絕 3 次：停止該網站', { timeout: 60_000 }, async () => {
  const site = await startSite({ refuseAfterHome: true });
  try {
    const store = setup(site.origin, { devices: ['desktop'] });
    await run(store);
    assert.equal(store.db.pages.filter((p) => p.status === 'done').length, 1);
    assert.equal(store.db.pages.filter((p) => p.status === 'failed').length, 3);
    assert.match(store.db.finished[0].error, /連續拒絕存取/);
  } finally { await site.close(); }
});

test('重新擷取失敗頁：舊資料中 www／非 www 重複的頁面合併為一筆', { timeout: 60_000 }, async () => {
  const site = await startSite();
  try {
    const store = setup(site.origin, { devices: ['desktop'], maxPages: 3 });
    const { keyOf } = await import('../src/crawl.js');
    assert.equal(keyOf('https://www.a.com/x?b=1'), keyOf('https://a.com/x?b=1'));
    store.db.pages = [
      { id: 'old1', site_id: 's1', url: `${site.origin}/about`, status: 'failed' },
      { id: 'old2', site_id: 's1', url: `${site.origin}/about`, status: 'done' },
    ];
    store.db.jobs = [{ id: 'jr', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: { retryFailed: true } }];
    await run(store, { concurrency: 1 });
    assert.equal(store.db.pages.filter((p) => p.url.endsWith('/about')).length, 1);
    assert.equal(store.db.pages.find((p) => p.url.endsWith('/about')).id, 'old2');
  } finally { await site.close(); }
});

test('取消：下一頁開始前停止', { timeout: 60_000 }, async () => {
  const site = await startSite();
  try {
    const store = setup(site.origin, { devices: ['desktop'] });
    store.db.cancelAt = 3;
    await run(store);
    assert.equal(store.db.finished[0].status, 'cancelled');
    assert.equal(store.db.pages.length, 2);
  } finally { await site.close(); }
});

test('排除路徑與深度', { timeout: 90_000 }, async () => {
  const site = await startSite();
  try {
    const store = setup(site.origin, { exclude: '/tours\n/blog', maxDepth: 1, devices: ['desktop'] });
    await run(store);
    const paths = store.db.pages.map((p) => p.path);
    assert.ok(!paths.some((p) => p.startsWith('/tours') || p.startsWith('/blog')), paths.join(','));
    assert.ok(store.db.pages.every((p) => p.depth <= 1));
  } finally { await site.close(); }
});

test('清理：刪除專案的檔案，保留仍在使用的截圖', async () => {
  const store = memoryStore({ project: { id: 'p1', status: 'crawled', settings: {} }, sites: [] });
  store.db.files = { 'p1/pages/s1/a-desktop.jpg': {}, 'p1/pages/s1/old-desktop.jpg': {}, 'p2/pages/x.jpg': {} };
  store.db.pages = [{ id: 'a', site_id: 's1', shots: { desktop: 'p1/pages/s1/a-desktop.jpg' } }];
  store.db.cleanup = ['p1/pages/', 'p2/'];
  await runCleanup({ store, log: () => {} });
  assert.deepEqual(Object.keys(store.db.files), ['p1/pages/s1/a-desktop.jpg']);
  assert.deepEqual(store.db.cleanup, []);
});

test('P0：起始路徑限制、已下架頁不計入、關鍵頁面', { timeout: 120_000 }, async () => {
  const { scopePrefixOf, shouldScope, looksEmpty, urlPriority } = await import('../src/discover.js');
  assert.equal(scopePrefixOf('https://www.residentevil.com/re4/zh-hant/'), '/re4/zh-hant');
  assert.equal(scopePrefixOf('https://diablo4.blizzard.com/zh-tw/'), null);
  assert.equal(scopePrefixOf('https://x.com/'), null);
  // /e_web/ 其實是首頁：連結多在根目錄 → 不限制
  assert.equal(shouldScope('/e_web', ['https://b.com/search', 'https://b.com/itinerary/1', 'https://b.com/e_web/165']), false);
  assert.equal(shouldScope('/re4/zh-hant', ['https://r.com/re4/zh-hant/a', 'https://r.com/re4/zh-hant/b', 'https://r.com/5']), true);
  assert.ok(looksEmpty({ title: '無團號資料｜AOJ05BR260512N｜喜鴻假期' }));
  assert.ok(!looksEmpty({ title: '日本行程', text: 'NT$ 30,000 起' }));
  assert.ok(urlPriority({ url: 'https://x/tours/t1', depth: 2, parentCat: 'listing' }) > urlPriority({ url: 'https://x/about', depth: 1 }));

  const site = await startSite();
  try {
    // 起始網址 /sec：只擷取 /sec 底下；/sec/gone 標示略過不計入
    const store = memoryStore({ project: { id: 'p1', status: 'crawling', settings: { maxPages: 10, maxDepth: 3, devices: ['desktop'], exclude: '', focus: ['function'], budgetUsd: 2 } },
      sites: [{ id: 's1', project_id: 'p1', url: `${site.origin}/sec`, origin: site.origin, name: 'A', key_pages: [] }] });
    store.db.jobs = [{ id: 'j1', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: {} }];
    await run(store, { concurrency: 1 });
    const paths = store.db.pages.filter((p) => p.status === 'done').map((p) => p.path);
    assert.ok(paths.includes('/sec/a'), paths.join(','));
    assert.ok(!paths.some((p) => p === '/outside' || p === '/tours' || p === '/about'), paths.join(','));
    const gone = store.db.pages.find((p) => p.path === '/sec/gone');
    assert.equal(gone.status, 'skipped'); assert.match(gone.error, /沒有內容/);
    assert.equal(store.db.pages.find((p) => p.path === '/sec').category, 'home');

    // 關鍵頁面：只擷取關鍵頁面（keyOnly），不重抓其他頁面，來源標示 key
    store.db.sites.s1.key_pages = [`${site.origin}/outside`];
    const before = site.hits.length;
    store.db.jobs.push({ id: 'j2', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: { keyOnly: true } });
    await run(store, { concurrency: 1 });
    const again = site.hits.slice(before).filter((h) => !/robots|sitemap/.test(h) && h !== '/sec');
    assert.deepEqual([...new Set(again)], ['/outside']);
    const key = store.db.pages.find((p) => p.path === '/outside');
    assert.equal(key.status, 'done'); assert.equal(key.source, 'key');
    assert.ok(store.db.pages.find((p) => p.path === '/sec/a'), '其他頁面保留');
  } finally { await site.close(); }
});

test('分類修正：搜尋欄不算表單、報名按鈕為詳情、同標題詳情頁與 0 字頁略過', { timeout: 120_000 }, async () => {
  const site = await startSite();
  try {
    const store = memoryStore({ project: { id: 'p1', status: 'crawling', settings: { maxPages: 6, maxDepth: 2, devices: ['desktop'], exclude: '/tours\n/about\n/blog\n/contact\n/search\n/booking', focus: ['function'], budgetUsd: 2, scopePath: false } },
      sites: [{ id: 's1', project_id: 'p1', url: `${site.origin}/hall`, origin: site.origin, name: 'A', key_pages: [] }] });
    store.db.jobs = [{ id: 'j1', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: {} }];
    await run(store, { concurrency: 1 });
    const by = (p) => store.db.pages.find((x) => x.path === p);
    if (process.env.DBG) console.log(store.db.pages.map((p) => [p.path, p.status, p.category, p.source]));
    const hall = by('/hall');
    assert.equal(hall.category, 'home', '起始頁');
    assert.equal(hall.meta.formsDetail[0].kind, 'search');
    const deps = ['/dep/A1', '/dep/A2'].map(by);
    assert.equal(deps.filter((d) => d.status === 'done').length, 1, '同標題只保留 1 頁');
    assert.equal(deps.find((d) => d.status === 'done').category, 'detail');
    assert.match(deps.find((d) => d.status === 'skipped').error, /標題相同/);
    assert.equal(by('/blank').status, 'skipped');
  } finally { await site.close(); }
});

test('手動上傳截圖：重新擷取失敗頁時不計入頁數、不被刪除或覆蓋', { timeout: 120_000 }, async () => {
  const site = await startSite();
  try {
    const store = memoryStore({ project: { id: 'p1', status: 'crawling', settings: { maxPages: 3, maxDepth: 1, devices: ['desktop'], exclude: '', focus: ['function'], budgetUsd: 2 } },
      sites: [{ id: 's1', project_id: 'p1', url: `${site.origin}/`, origin: site.origin, name: 'A', key_pages: [] }] });
    const manual = { id: 'm1', site_id: 's1', project_id: 'p1', url: 'manual://m1', path: '/tour/9', category: 'detail', status: 'done', source: 'manual', depth: 1, shots: { mobile: 'p1/manual/s1/m1.png' }, meta: { manual: true } };
    store.db.pages = [{ ...manual }, { id: 'f1', site_id: 's1', project_id: 'p1', url: `${site.origin}/about`, path: '/about', status: 'failed', source: 'link', depth: 1, shots: {}, meta: {} }];
    store.db.jobs = [{ id: 'j1', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: { retryFailed: true } }];
    await run(store, { concurrency: 1 });
    assert.deepEqual(store.db.pages.find((p) => p.id === 'm1'), manual, '手動頁面不變');
    // 重新擷取的頁數上限只扣除擷取到的頁面（3 頁），手動頁面不佔名額
    assert.equal(store.db.pages.filter((p) => p.source !== 'manual' && p.status === 'done').length, 3);
    assert.equal(store.db.sites.s1.pages_done, 3);
  } finally { await site.close(); }
});

test('覆蓋率優先：缺少轉換頁時加盟／聯絡連結優先；同一種網址樣式最多 2 頁（希望好茶實測：10 頁有 9 頁是新聞）', { timeout: 120_000 }, async () => {
  const site = await startSite();
  try {
    const store = memoryStore({ project: { id: 'p1', status: 'crawling', settings: { maxPages: 6, maxDepth: 2, devices: ['desktop'], exclude: '', focus: ['function'], budgetUsd: 2, scopePath: false, tasks: ['find', 'detail', 'convert'] } },
      sites: [{ id: 's1', project_id: 'p1', url: `${site.origin}/drink`, origin: site.origin, name: 'A', key_pages: [] }] });
    store.db.jobs = [{ id: 'j1', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: {} }];
    await run(store, { concurrency: 1 });
    const done = store.db.pages.filter((p) => p.status === 'done' && !/robots|sitemap/.test(p.path));
    const paths = done.map((p) => p.path);
    if (process.env.DBG) console.log(done.map((p) => [p.path, p.category, p.source]));
    assert.ok(paths.includes('/load_page/get_has_navi_page/2/11'), `加盟表單應優先擷取：${paths.join(',')}`);
    assert.equal(done.find((p) => p.path === '/load_page/get_has_navi_page/2/11').category, 'form');
    assert.ok(paths.includes('/load_page/get_menu_page'), '菜單（列表）');
    assert.ok(paths.filter((p) => p.startsWith('/load_page/get_news_content/')).length <= 2, paths.join(','));
    assert.ok(paths.filter((p) => p.startsWith('/load_page/get_news_list/')).length <= 2, paths.join(','));
  } finally { await site.close(); }
});

test('子頁面上限與只有圖片的頁面（TeaTop 菜單佔 5 頁、清心福全檢驗報告被當成空頁）', { timeout: 120_000 }, async () => {
  const site = await startSite();
  try {
    const store = memoryStore({ project: { id: 'p1', status: 'crawling', settings: { maxPages: 7, maxDepth: 2, devices: ['desktop'], exclude: '/tours\n/about\n/blog\n/contact\n/search\n/booking\n/old-page\n/sitemap', focus: ['function'], budgetUsd: 2, scopePath: false } },
      sites: [{ id: 's1', project_id: 'p1', url: `${site.origin}/m`, origin: site.origin, name: 'A', key_pages: [] }] });
    store.db.jobs = [{ id: 'j1', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: {} }];
    await run(store, { concurrency: 1 });
    const by = (p) => store.db.pages.find((x) => x.path === p);
    if (process.env.DBG) console.log(store.db.pages.map((p) => [p.path, p.category, p.status]));
    assert.equal(by('/m/report').status, 'done', '只有圖片的頁面不是空頁');
    assert.equal(by('/m/contact-us').status, 'done');
    assert.ok(store.db.pages.filter((p) => p.path.startsWith('/m/menu/') && p.status === 'done').length <= 2);
  } finally { await site.close(); }
});

test('方案 1：等程式產生的內容與捲動載入的內容；檔案下載連結標示略過', { timeout: 120_000 }, async () => {
  const site = await startSite();
  try {
    const store = memoryStore({ project: { id: 'p1', status: 'crawling', settings: { maxPages: 4, maxDepth: 1, devices: ['desktop'], exclude: '/tours\n/about\n/blog\n/contact\n/old-page\n/booking\n/search', focus: ['function'], budgetUsd: 2, scopePath: false } },
      sites: [{ id: 's1', project_id: 'p1', url: `${site.origin}/lazy`, origin: site.origin, name: 'A', key_pages: [] }] });
    store.db.jobs = [{ id: 'j1', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: {} }];
    await run(store, { concurrency: 1 });
    const by = (p) => store.db.pages.find((x) => x.path === p);
    const lazy = by('/lazy');
    assert.equal(lazy.status, 'done');
    assert.match(lazy.text_excerpt, /由程式產生的內容/, '等程式產生的內容');
    assert.match(lazy.text_excerpt, /捲動後才載入的推薦行程/, '捲動才載入的內容');
    const dl = by('/files/report');
    assert.ok(dl, '下載連結有嘗試（排在最後）'); assert.equal(dl.status, 'skipped'); assert.match(dl.error, /檔案下載/);
    assert.equal(by('/lazy2')?.status, 'done', '下載不佔頁數，下一頁仍會擷取');
    assert.equal(store.db.sites.s1.pages_failed, 0);
  } finally { await site.close(); }
});

test('方案 2：安全互動只送出 GET 搜尋表單、展開分頁籤與 details、載入更多；不送出聯絡表單與 POST、不點購買', { timeout: 120_000 }, async () => {
  const site = await startSite();
  try {
    const store = memoryStore({ project: { id: 'p1', status: 'crawling', settings: { maxPages: 4, maxDepth: 2, devices: ['desktop'], exclude: '/tours\n/about\n/blog\n/contact\n/old-page\n/booking\n/search', focus: ['function'], budgetUsd: 2, scopePath: false } },
      sites: [{ id: 's1', project_id: 'p1', url: `${site.origin}/i`, origin: site.origin, name: 'A', key_pages: [] }] });
    store.db.jobs = [{ id: 'j1', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: {} }];
    await run(store, { concurrency: 1 });
    const by = (p) => store.db.pages.find((x) => x.path === p || x.path.startsWith(`${p}?`));
    const home = by('/i');
    assert.match(home.text_excerpt, /\[互動後出現的內容\]/);
    assert.match(home.text_excerpt, /分頁籤裡的優惠內容/); assert.match(home.text_excerpt, /展開後的退費說明/);
    const stores = by('/i/stores');
    assert.ok(stores, `搜尋結果頁應被擷取：${store.db.pages.map((p) => p.path).join(',')}`);
    assert.equal(stores.meta.via, 'search'); assert.match(stores.path, /city=tpe/, '下拉選單用第一個有值的選項');
    assert.ok(by('/i/more-item'), '載入更多出現的連結');
    assert.ok(!site.hits.some((h) => h.startsWith('POST')), `不應送出任何 POST：${site.hits.join(',')}`);
    assert.ok(!site.hits.some((h) => h.startsWith('/i/contact') || h.startsWith('/i/buy')), '不送出聯絡表單、不點購買');
  } finally { await site.close(); }
});

test('擷取順序：門市據點頁優先；已擷取列表的分頁與 /index.php 重複網址不佔額度', { timeout: 120_000 }, async () => {
  const site = await startSite();
  try {
    const store = memoryStore({ project: { id: 'p1', status: 'crawling', settings: { maxPages: 8, maxDepth: 3, devices: ['desktop'], exclude: '', focus: ['function'], budgetUsd: 2, scopePath: false } },
      sites: [{ id: 's1', project_id: 'p1', url: `${site.origin}/w`, origin: site.origin, name: 'W', key_pages: [] }] });
    store.db.jobs = [{ id: 'j1', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: {} }];
    await run(store, { concurrency: 1 });
    const done = store.db.pages.filter((p) => p.status === 'done').map((p) => p.path);
    assert.ok(done.includes('/w/load_page/get_address_list/all'), `門市據點應被擷取：${done.join(',')}`);
    assert.ok(!done.some((p) => /get_news_list\/\d/.test(p)), `消息列表的分頁不應佔額度：${done.join(',')}`);
    assert.ok(!done.includes('/w/shops-near'), '已擷取門市頁後，其他門市連結不再加分');
    assert.ok(!done.some((p) => /get_address_list\/all\/all/.test(p)), `門市列表的分頁不應佔額度：${done.join(',')}`);
    const iNews = done.indexOf('/w/news_catalogs/store');
    assert.ok(iNews === -1 || iNews > done.indexOf('/w/load_page/get_address_list/all'), `「門市資訊」連到消息分類，不算門市頁，不應排在門市據點前：${done.join(',')}`);
  } finally { await site.close(); }
});


test('Storage 暫時性錯誤：上傳重試；仍失敗只影響該頁截圖；擷取中止時網站狀態不顯示完成', { timeout: 120_000 }, async () => {
  const { withRetry } = await import('../src/store.js');
  // 1. 重試：5xx（或沒有狀態碼）重試 2 次；4xx 不重試
  const seq = (codes) => { let i = 0; return { calls: () => i, fn: async () => { const c = codes[Math.min(i++, codes.length - 1)]; return c ? { error: { statusCode: c, message: '' } } : { data: {} }; } }; };
  const noWait = { sleep: async () => {} };
  let s = seq([520, 520, 0]); assert.ok(!(await withRetry(s.fn, noWait)).error); assert.equal(s.calls(), 3);
  s = seq([404]); assert.ok((await withRetry(s.fn, noWait)).error); assert.equal(s.calls(), 1);
  s = seq([520]); assert.equal((await withRetry(s.fn, noWait)).error.statusCode, 520); assert.equal(s.calls(), 3);
  s = { n: 0 }; const thrown = await withRetry(async () => { s.n++; throw new Error('fetch failed'); }, noWait); assert.ok(thrown.error); assert.equal(s.n, 3);
  // Supabase 查詢物件只有 then、沒有 catch（市場數據 upsert 直接傳入查詢）
  const thenable = { then: (ok) => ok({ data: [1] }) };
  assert.deepEqual((await withRetry(() => thenable, noWait)).data, [1]);

  const site = await startSite();
  try {
    // 2. 第 2 頁的截圖上傳一直失敗：該頁仍完成（沒有截圖），其他頁照常擷取
    const mk = () => memoryStore({ project: { id: 'p1', status: 'crawling', settings: { maxPages: 4, maxDepth: 2, devices: ['desktop'], exclude: '', focus: ['function'], budgetUsd: 2 } },
      sites: [{ id: 's1', project_id: 'p1', url: `${site.origin}/`, origin: site.origin, name: 'A', key_pages: [] }] });
    let store = mk();
    store.db.jobs = [{ id: 'j1', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: {} }];
    let n = 0; const up = store.upload;
    store.upload = async (path, ...a) => { if (path.endsWith('.jpg') && ++n === 2) throw new Error(`upload ${path}：<none>`); return up(path, ...a); };
    await run(store, { concurrency: 1 });
    assert.equal(store.db.finished[0].status, 'done');
    const noShot = store.db.pages.find((p) => p.meta?.shotError);
    assert.ok(noShot && noShot.status === 'done' && !Object.keys(noShot.shots).length, '截圖失敗的頁面仍算完成、沒有截圖');
    assert.ok(store.db.pages.filter((p) => p.status === 'done').length >= 3, '其他頁照常擷取');
    // 3. 擷取中途發生其他錯誤而中止：網站狀態為 partial 並記錄原因
    store = mk();
    store.db.jobs = [{ id: 'j2', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: {} }];
    store.db.sites.s1.status = 'done'; let m = 0; const ups = store.upsertPage;
    store.upsertPage = async (row) => { if (++m === 2) throw new Error('page upsert：連線中斷'); return ups(row); };
    await run(store, { concurrency: 1 });
    assert.equal(store.db.finished[0].status, 'failed');
    assert.equal(store.db.sites.s1.status, 'partial');
    assert.match(store.db.sites.s1.error, /擷取中途中止：.*連線中斷/);
  } finally { await site.close(); }
});

test('P1：任務走查（搜尋欄輸入測試關鍵字 → 結果頁 → 第一筆詳情）與技術檢測數據', { timeout: 120_000 }, async () => {
  const site = await startSite();
  try {
    const store = memoryStore({ project: { id: 'p1', status: 'crawling', settings: { maxPages: 4, maxDepth: 3, devices: ['desktop'], focus: ['function'], budgetUsd: 2, scopePath: true, testKeyword: '日本' } },
      sites: [{ id: 's1', project_id: 'p1', url: `${site.origin}/walk`, origin: site.origin, name: 'A', key_pages: [] }] });
    store.db.jobs = [{ id: 'j1', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: {} }];
    await run(store, { concurrency: 1 });
    const res = store.db.pages.find((p) => p.path.startsWith('/walk/search'));
    assert.ok(res, `結果頁應被擷取：${store.db.pages.map((p) => p.path).join(',')}`);
    assert.match(decodeURIComponent(res.url), /q=日本/);
    assert.deepEqual([res.meta.walk.keyword, res.meta.walk.method, res.meta.walk.resultLinks], ['日本', 'form', 2]);
    assert.ok(store.db.pages.some((p) => p.path === '/walk/tours/1' && p.status === 'done'), '第一筆詳情優先擷取');
    const home = store.db.pages.find((p) => p.path === '/walk');
    assert.ok(home.meta.perf && home.meta.perf.ttfb != null && home.meta.perf.bytes > 0 && home.meta.perf.requests >= 1, '技術檢測數據');
    assert.ok(!site.hits.some((h) => h.startsWith('POST')));
    // 事實清單：任務走查與技術檢測
    const { walkFacts } = await import('../src/agents/facts.js');
    const byId = new Map(store.db.pages.map((p) => [p.id, p]));
    const [w] = walkFacts({ id: 's1' }, byId);
    assert.equal(w.text, '任務走查：首頁搜尋「日本」 → 結果頁（2 個商品連結；價格有、日期有） → 第一筆詳情（價格有、報名或預訂按鈕有），共 3 步');
  } finally { await site.close(); }
});

test('P1：任務走查 — 沒有 form 的搜尋元件：Enter 沒反應時點同一區塊的「搜 尋」按鈕，結果在同一頁開啟', { timeout: 120_000 }, async () => {
  const site = await startSite();
  try {
    const store = memoryStore({ project: { id: 'p1', status: 'crawling', settings: { maxPages: 3, maxDepth: 3, devices: ['desktop'], focus: ['function'], budgetUsd: 2, scopePath: true, testKeyword: '日本' } },
      sites: [{ id: 's1', project_id: 'p1', url: `${site.origin}/walk2`, origin: site.origin, name: 'A', key_pages: [] }] });
    store.db.jobs = [{ id: 'j1', project_id: 'p1', site_id: 's1', kind: 'crawl', status: 'queued', payload: {} }];
    await run(store, { concurrency: 1 });
    const res = store.db.pages.find((p) => p.path.startsWith('/walk2/search'));
    assert.ok(res, `結果頁應被擷取：${store.db.pages.map((p) => p.path).join(',')}`);
    assert.deepEqual([res.meta.walk.keyword, res.meta.walk.method, res.meta.walk.resultLinks], ['日本', 'button', 1]);
    assert.ok(!site.hits.some((h) => h.startsWith('POST')));
  } finally { await site.close(); }
});
