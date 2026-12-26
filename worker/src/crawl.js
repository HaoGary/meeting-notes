// 網站探索與擷取（一個 crawl 任務 = 一個網站）
// 流程：robots.txt → Sitemap → 首頁與內部連結（廣度優先）→ 每頁擷取文字／結構／樣式 → Desktop／Mobile 截圖 → 寫入 ca_pages
import { randomUUID } from 'node:crypto';
import { CONVERT_URL, TASK_CATS, bareHost, keyOf, classify, crawlable, depthOf, diversify, inScope, isStoreCandidate, looksEmpty, normalizeUrl, parseExclude, parseRobots, parseSitemap, pageBaseOf, pathOf, patternOf, scopePrefixOf, shouldScope, urlPriority } from './discover.js';
import { interactPage } from './interact.js';
import { extractInPage, looksLikeChallenge } from './extract.js';
import { offersFromJsonLd } from './agents/prices.js';

export const USER_AGENT_TOKEN = 'BesttourCompetitorBot';
export const UA = (mobile) => mobile
  ? `Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1 ${USER_AGENT_TOKEN}/1.0`
  : `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 ${USER_AGENT_TOKEN}/1.0`;
const VIEWPORT = { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } };
const MAX_SHOT_HEIGHT = { desktop: 5000, mobile: 7000 };
const NAV_TIMEOUT = 30_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 去重用的鍵：主機去掉 www（www 與非 www 視為同一頁）
export { keyOf } from './discover.js';

// 起始網址重新導向後實際使用的主機（例如 colatour.com.tw → www.colatour.com.tw）
async function liveHostOf(url, guard) {
  if (!(await guard.allowedUrl(url))) return null;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15_000);
  try {
    const res = await fetch(url, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': UA(false) } });
    res.body?.cancel?.().catch?.(() => {});
    return new URL(res.url).host;
  } catch { return null; } finally { clearTimeout(t); }
}

export async function fetchText(url, guard, { timeout = 10_000, maxBytes = 5_000_000 } = {}) {
  if (!(await guard.allowedUrl(url))) return null;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': UA(false), Accept: 'text/plain, application/xml, text/xml, */*' } });
    if (!res.ok) return null;
    if (!(await guard.allowedUrl(res.url))) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) return null;
    // .xml.gz：Node 內建 zlib 解壓
    if (/\.gz$/i.test(new URL(res.url).pathname) || buf[0] === 0x1f) { const { gunzipSync } = await import('node:zlib'); try { return gunzipSync(buf).toString('utf8'); } catch { return null; } }
    return buf.toString('utf8');
  } catch { return null; } finally { clearTimeout(t); }
}

async function readSitemaps(origin, robots, guard, ctx, limit) {
  const queue = [...new Set([...robots.sitemaps, `${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`])];
  const seen = new Set(); const urls = [];
  while (queue.length && seen.size < 8 && urls.length < limit * 20) {
    const sm = queue.shift(); if (seen.has(sm)) continue; seen.add(sm);
    const xml = await fetchText(sm, guard);
    if (!xml) continue;
    const { isIndex, locs } = parseSitemap(xml);
    if (isIndex) queue.push(...locs.slice(0, 20));
    else for (const l of locs) { const n = normalizeUrl(l); if (n && crawlable(n, ctx) && robots.allowed(n)) urls.push(n); }
  }
  return { urls: [...new Set(urls)], found: seen.size > 0 && urls.length > 0 };
}

// 開啟頁面並等待穩定（networkidle 逾時不視為失敗）
async function openPage(context, url) {
  const page = await context.newPage();
  page.setDefaultTimeout(NAV_TIMEOUT);
  // 技術檢測：JavaScript 錯誤（未處理的例外與主控台錯誤）
  const jsErrors = []; page.on('pageerror', (e) => jsErrors.push(String(e?.message || e).slice(0, 160))); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/i.test(m.text())) jsErrors.push(m.text().slice(0, 160)); }); // 資源載入失敗（含擷取時刻意略過的影片）不算 JavaScript 錯誤
  page.jsErrors = jsErrors;
  let res = null; let error = null;
  try {
    res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    // 技術檢測要在捲動載入（settle）之前量：捲動會觸發延遲載入的圖片，讓 LCP、CLS 被高估
    page.perf = await page.evaluate(PERF_SCRIPT).catch(() => null);
    await settle(page);
  } catch (e) { error = e; }
  return { page, res, error };
}

// 技術檢測（實驗室數據：從 Worker 所在機房以無頭瀏覽器測得，不是實際使用者數據）
// 首位元組時間、DOM 完成、完整載入、最大內容繪製（LCP）、版面位移（CLS）、傳輸量與請求數
export const PERF_SCRIPT = () => new Promise((resolve) => {
  const nav = performance.getEntriesByType('navigation')[0];
  const res = performance.getEntriesByType('resource');
  let lcp = null; let cls = 0;
  try { new PerformanceObserver((l) => { const e = l.getEntries().at(-1); if (e) lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch { /* 不支援 */ }
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch { /* 不支援 */ }
  setTimeout(() => {
    const r = (n) => (n == null || !Number.isFinite(n) ? null : Math.round(n));
    const bytes = (nav?.transferSize || 0) + res.reduce((n, x) => n + (x.transferSize || 0), 0);
    resolve({ ttfb: r(nav?.responseStart), dcl: r(nav?.domContentLoadedEventEnd), load: r(nav?.loadEventEnd || null), lcp: r(lcp), cls: Math.round(cls * 1000) / 1000, bytes, requests: res.length + 1 });
  }, 150);
});

// 等內容載入完成再擷取（方案 1）：
// 1. 由程式產生內容的頁面：等主要文字長度穩定（最多 4 秒）
// 2. 捲動才載入的內容：慢慢捲到底（每次 600px、停 200ms，最多 15,000px），捲完再等網路閒置與圖片載入，最後回到頂端
export async function settle(page, { maxWaitMs = 4000, maxScroll = 15000 } = {}) {
  await page.evaluate(async (max) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const len = () => (document.body?.innerText || '').length;
    let prev = -1; let same = 0;
    for (let t = 0; t < max && same < 2; t += 300) { const n = len(); same = n > 0 && n === prev ? same + 1 : 0; prev = n; await sleep(300); }
  }, maxWaitMs).catch(() => {});
  await page.evaluate(async (limit) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let y = 0; y < Math.min(document.documentElement.scrollHeight, limit); y += 600) { window.scrollTo(0, y); await sleep(200); }
  }, maxScroll).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
  await page.evaluate(async () => {
    const pending = [...document.images].filter((i) => !i.complete && i.loading !== 'lazy');
    await Promise.race([Promise.all(pending.map((i) => new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); }))), new Promise((r) => setTimeout(r, 3000))]);
    window.scrollTo(0, 0);
  }).catch(() => {});
  await page.waitForTimeout(300);
}

// 連結實際是檔案下載（例如 /download/…）：不是網頁，標示略過
export const isDownload = (e) => /Download is starting|net::ERR_ABORTED.*download/i.test(String(e?.message || e || ''));

async function screenshot(page, device) {
  const height = await page.evaluate(() => document.documentElement.scrollHeight).catch(() => VIEWPORT[device].height);
  const clipH = Math.min(Math.max(height, VIEWPORT[device].height), MAX_SHOT_HEIGHT[device]);
  return page.screenshot({ type: 'jpeg', quality: 70, fullPage: true, clip: { x: 0, y: 0, width: VIEWPORT[device].width, height: clipH }, animations: 'disabled', timeout: 30_000 });
}

const errorText = (e, status) => {
  if (status === 404) return '頁面不存在（404）';
  if (status === 401 || status === 403) return `沒有存取權限（${status}）`;
  if (status === 429) return '請求太頻繁，網站拒絕存取（429）';
  if (status >= 500) return `網站錯誤（${status}）`;
  const m = String(e?.message || e || '');
  if (/timeout/i.test(m)) return '頁面載入逾時';
  if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND/i.test(m)) return '找不到網站（網域無法解析）';
  if (/ERR_CERT|SSL/i.test(m)) return '網站憑證錯誤';
  if (/blockedbyclient|ERR_BLOCKED/i.test(m)) return '網址指向非公開位址，已略過';
  if (/ERR_CONNECTION|ECONNREFUSED/i.test(m)) return '無法連線到網站';
  return m.split('\n')[0].slice(0, 200) || '擷取失敗';
};

/**
 * 擷取一個網站
 * @param {object} job ca_jobs 列（kind=crawl）
 * @param {object} deps { store, browser, guard, log, now }
 */
export async function crawlSite(job, { store, browser, guard, log = console.log, politeMs = 800 }) {
  const project = await store.getProject(job.project_id);
  const site = await store.getSite(job.site_id);
  const s = project.settings;
  const devices = s.devices?.length ? s.devices : ['desktop'];
  const ctx = { origin: site.origin, exclude: parseExclude(s.exclude) };
  const maxPages = Number(s.maxPages) || 20;
  const maxDepth = Number(s.maxDepth) || 3;
  const retry = !!job.payload?.retryFailed;
  const keyOnly = !!job.payload?.keyOnly; // 補上關鍵頁面：只擷取關鍵頁面，保留其他頁面
  const keyPages = Array.isArray(site.key_pages) ? site.key_pages : [];
  // 既有頁面以網址鍵對應；同一個鍵有多筆（舊版 www／非 www 重複）時只保留一筆
  const existing = new Map(); const dupIds = [];
  for (const p of (await store.listPages(site.id)).sort((a, b) => (a.status === 'done' ? 0 : 1) - (b.status === 'done' ? 0 : 1))) {
    const k = keyOf(p.url);
    if (existing.has(k)) dupIds.push(p.id); else existing.set(k, p);
  }
  if (dupIds.length) await store.deletePages(dupIds);
  const doneUrls = new Set([...existing.entries()].filter(([, p]) => p.status === 'done').map(([k]) => k)); // 以 keyOf 比對

  // 起始網址先確認是公開位址
  if (!(await guard.allowedUrl(site.url))) {
    await store.updateSite(site.id, { error: '網址指向非公開位址，無法擷取' });
    return { status: 'failed', error: '網址指向非公開位址，無法擷取' };
  }

  // robots.txt
  const robotsText = await fetchText(`${site.origin}/robots.txt`, guard);
  const robots = parseRobots(robotsText || '', USER_AGENT_TOKEN);
  const delay = Math.max(politeMs, robots.crawlDelay * 1000);
  const startUrl = normalizeUrl(site.url);
  // 同網站的網址一律改用實際服務的主機連線（有些網站只有 www 能開內頁，另一些只有非 www）
  const liveHost = (await liveHostOf(startUrl, guard)) || new URL(startUrl).host;
  const toLive = (url) => { try { const u = new URL(url); if (u.host !== liveHost && bareHost(u.hostname) === bareHost(liveHost.split(':')[0])) u.host = liveHost; return normalizeUrl(u.toString()); } catch { return url; } };
  if (!keyOnly && !robots.allowed(startUrl)) {
    const msg = '網站的 robots.txt 不允許擷取，依規則略過';
    await store.updateSite(site.id, { robots: { found: !!robotsText, disallowedStart: true }, error: msg });
    return { status: 'failed', error: msg };
  }
  const sm = keyOnly ? { urls: [] } : await readSitemaps(site.origin, robots, guard, ctx, maxPages);
  await store.updateSite(site.id, { robots: { found: !!robotsText, sitemaps: robots.sitemaps.length, sitemapUrls: sm.urls.length, crawlDelay: robots.crawlDelay } });
  log(`[crawl] ${site.origin} robots=${!!robotsText} sitemapUrls=${sm.urls.length}`);

  // 探索佇列：首頁 → Sitemap（依區塊輪流）→ 連結；重新擷取時略過已成功的頁面
  // 去重用的鍵：主機去掉 www（www 與非 www 視為同一頁），但實際請求仍用原本的網址
  // （有些網站只有 www 主機能開內頁，改寫主機會變成 404）
  // 擷取順序（P0）：關鍵頁面 → 起始頁 → 依頁面類型價值挑選（詳情、搜尋、表單優先）；
  // Sitemap 網址與同一種頁面類型各最多佔頁數的 40%，避免頁數被同層的區塊首頁用完
  const seen = new Set(); const queue = []; const variants = new Map(); const captured = new Set();
  const push = (raw, depth, source, extra = {}) => {
    const url = toLive(normalizeUrl(raw));
    if (!url || !crawlable(url, ctx) || !robots.allowed(url)) return;
    if (source !== 'key' && depth > maxDepth) return;
    const k = keyOf(url);
    if (seen.has(k)) { const q = queue.find((x) => keyOf(x.url) === k); if (q && !q.done) { if (extra.walk) q.walk = extra.walk; if (extra.walkDetail) q.walkDetail = true; if (extra.hinted) q.hinted = true; if (extra.convert) q.convert = true; if (extra.store) q.store = true; } return; }
    // 同一路徑的查詢參數變化（搜尋、篩選）最多 2 個，避免佔滿頁數
    const u = new URL(url);
    if (source !== 'key' && u.search && !extra.walk) { const vk = bareHost(u.hostname) + u.pathname; const n = variants.get(vk) || 0; if (n >= 2) return; variants.set(vk, n + 1); }
    seen.add(k); queue.push({ url, depth, source, ...extra });
  };
  for (const kp of keyPages) push(kp, 0, 'key');
  if (!keyOnly) {
    push(startUrl, 0, 'start');
    for (const u of diversify(sm.urls)) push(u, Math.min(depthOf(u), maxDepth), 'sitemap');
  }
  const keyCount = queue.filter((q) => q.source === 'key').length;
  const budget = keyOnly ? keyCount : retry ? Math.max(0, maxPages - doneUrls.size) : Math.max(maxPages, keyCount);
  // 起始路徑範圍：設定允許且起始頁的連結多半在路徑內時才限制（處理完起始頁後決定）
  const prefix = s.scopePath === false ? null : scopePrefixOf(startUrl);
  let scope = null;
  const startPath = pathOf(startUrl).split('?')[0];
  const cap = Math.ceil(budget * 0.4); const catCount = {}; let sitemapCount = 0;
  // 覆蓋率：分析任務需要的頁面類型還沒擷取到時，可能是該類型的頁面優先；同一種網址樣式最多 2 頁（避免新聞、出發日佔滿頁數）
  const tasks = (Array.isArray(s.tasks) && s.tasks.length ? s.tasks : ['find', 'detail', 'convert']).filter((k) => TASK_CATS[k]);
  const interactLeft = { forms: 3, clicks: 10 }; // 方案 2：每個網站的互動上限
  let walked = false; // 任務走查（設定測試關鍵字時）：起始頁搜尋一次
  const gotCat = {}; const patCount = {}; const childCount = {}; const capturedPaths = new Set(); let gotStore = false; // 已擷取門市據點頁
  const homePath = startPath.replace(/\/$/, '') || '/';
  // 分頁的列表本頁或其上層已擷取（/list/all/all/all/2 → /list/all 已擷取）；首頁與根目錄不算
  const capturedUnder = (base) => { for (let p = base; p && p !== '/' && p !== homePath; p = p.replace(/\/[^/]*$/, '')) if (capturedPaths.has(p)) return true; return false; };
  const parentOf = (url) => pathOf(url).split('?')[0].replace(/\/[^/]*\/?$/, '') || '/';
  for (const p of existing.values()) if (p.status === 'done' && p.category) gotCat[p.category] = (gotCat[p.category] || 0) + 1;
  const neededCats = () => new Set(tasks.filter((k) => !TASK_CATS[k].some((c) => gotCat[c] > 0)).flatMap((k) => TASK_CATS[k])); const detailTitles = new Map();
  const pickNext = () => {
    let best = -1; let bestV = -Infinity; const need = neededCats();
    for (let i = 0; i < queue.length; i++) {
      const q = queue[i];
      if (q.done) continue;
      if (scope && q.source !== 'key' && !inScope(q.url, scope)) { q.done = true; continue; }
      let v = urlPriority(q);
      if (q.walk) v += 1000; else if (q.walkDetail) v += 900; // 任務走查的結果頁與第一筆詳情優先擷取
      if (retry && existing.get(keyOf(q.url))?.status === 'failed') v += 500; // 重新擷取：先處理之前失敗的頁面
      if (q.source === 'sitemap' && sitemapCount >= cap) v -= 100;
      const t = classify(q.url);
      if (q.source !== 'key' && q.source !== 'start' && (catCount[t] || 0) >= cap) v -= 100;
      if (need.size && q.source !== 'key' && (need.has(t) || ((need.has('form') || need.has('contact')) && (q.convert || CONVERT_URL.test(pathOf(q.url)))) || (need.has('detail') && ['listing', 'search'].includes(q.parentCat)))) v += 120;
      if (q.source !== 'key' && /(^|\/)(download|downloads|dl|file|files|attachment|attachments)(\/|$)/i.test(pathOf(q.url))) v -= 200; // 多半是檔案下載
      // 門市據點頁：還沒擷取到時優先（實體店家的門市資訊常在列表額度用完後才排到）
      if (!gotStore && q.source !== 'key' && isStoreCandidate(pathOf(q.url).split('?')[0], q.store)) v += 110;
      // 已擷取列表的分頁或重複網址（/news/2、/index.php/news）排到最後，不佔用額度
      const base = q.source !== 'key' ? pageBaseOf(q.url) : null;
      if (base && capturedUnder(base) && (t === 'listing' || /\/page\/\d+\/?$|[?&](page|p|pg|paged|offset|start)=/i.test(q.url))) v -= 200; // 只限列表；/tours/123 這類詳情頁不受影響
      if (q.source !== 'key' && (patCount[patternOf(q.url)] || 0) >= 2) v -= 150;
      // 同一個已擷取頁面底下的子頁面（例如 /menu 底下的 /menu/A-menu、/menu/B-menu）最多 2 頁
      else if (q.source !== 'key' && (childCount[parentOf(q.url)] || 0) >= 2 && capturedPaths.has(parentOf(q.url)) && parentOf(q.url) !== homePath && parentOf(q.url) !== '/') v -= 250;
      if (v > bestV) { bestV = v; best = i; }
    }
    return best;
  };
  await store.updateSite(site.id, { pages_found: Math.min(Math.max(maxPages, keyCount), (retry || keyOnly ? doneUrls.size : 0) + queue.filter((q) => !doneUrls.has(keyOf(q.url))).length) });

  const contexts = {};
  for (const d of devices) {
    contexts[d] = await browser.newContext({ viewport: VIEWPORT[d], userAgent: UA(d === 'mobile'), isMobile: d === 'mobile', hasTouch: d === 'mobile', deviceScaleFactor: 1, locale: 'zh-TW', ignoreHTTPSErrors: false, serviceWorkers: 'block' });
    await guard.attach(contexts[d]);
    await contexts[d].route(/\.(mp4|webm|mov|m3u8|mp3)(\?|$)/i, (r) => r.abort());
  }

  let processed = 0; let ok = 0; let blocked = null; let refused = 0; // 連續被拒絕（403／429）次數
  try {
    let attempts = 0;
    for (let i = pickNext(); i >= 0 && processed < budget && attempts < budget * 3; i = pickNext()) {
      if (await store.touch(job.id)) { log('[crawl] 已取消'); return { status: 'cancelled' }; }
      const item = queue[i]; item.done = true;
      if ((retry || keyOnly) && doneUrls.has(keyOf(item.url)) && item.source !== 'key') continue;
      processed++; attempts++;
      if (item.source === 'sitemap') sitemapCount++;
      const pageId = existing.get(keyOf(item.url))?.id || randomUUID();
      const row = { id: pageId, site_id: site.id, project_id: project.id, url: item.url, path: pathOf(item.url), depth: item.depth, source: item.source, crawled_at: new Date().toISOString() };
      const primary = devices.includes('desktop') ? 'desktop' : devices[0];
      const { page, res, error } = await openPage(contexts[primary], item.url);
      try {
        const status = res?.status() ?? null;
        const finalUrl = normalizeUrl(page.url());
        let data = null;
        if (!error) data = await page.evaluate(extractInPage, { maxText: 8000 }).catch(() => null);
        if (data && looksLikeChallenge({ status, title: data.title, text: data.text })) {
          blocked = '網站啟用防機器人驗證，已停止擷取（不嘗試繞過）';
          await store.upsertPage({ ...row, status: 'failed', http_status: status, error: blocked, category: 'other', meta: {}, shots: {} });
          break;
        }
        if (error && isDownload(error)) {
          await store.upsertPage({ ...row, status: 'skipped', http_status: null, error: '連結是檔案下載，不是網頁，已略過', category: 'other', meta: {}, shots: {} });
          processed--;
        } else if (error || !data || (status && status >= 400)) {
          await store.upsertPage({ ...row, status: 'failed', http_status: status, error: errorText(error, status), category: 'other', meta: {}, shots: {} });
          refused = [401, 403, 429].includes(status) ? refused + 1 : 0;
          if (refused >= 3) { blocked = `網站連續拒絕存取（${status}），已停止擷取（不嘗試繞過）`; await store.siteCounts(site.id); break; }
        } else if (finalUrl && keyOf(finalUrl) !== keyOf(item.url) && captured.has(keyOf(finalUrl))) {
          await store.upsertPage({ ...row, status: 'skipped', http_status: status, error: '重新導向到已擷取的頁面，已略過', category: 'other', meta: { redirectTo: finalUrl }, shots: {} });
          processed--;
        } else if (finalUrl && finalUrl !== item.url && !crawlable(finalUrl, ctx)) {
          await store.upsertPage({ ...row, status: 'skipped', http_status: status, error: '重新導向到其他網站，已略過', category: 'other', meta: { redirectTo: finalUrl }, shots: {} });
          processed--;
        } else if (item.source !== 'start' && item.source !== 'key' && looksEmpty({ title: data.title, text: data.text, media: data.media })) {
          await store.upsertPage({ ...row, status: 'skipped', http_status: status, error: '頁面沒有內容（例如商品已下架），已略過', category: 'other', meta: {}, shots: {} });
          processed--;
        } else if (item.source !== 'start' && item.source !== 'key' && data.title && classify(item.url, data.features, { startPath }) === 'detail' && detailTitles.has(data.title)) {
          await store.upsertPage({ ...row, status: 'skipped', http_status: status, title: data.title, error: '與已擷取的詳情頁標題相同（例如同商品不同日期），已略過', category: 'detail', meta: { sameAs: detailTitles.get(data.title) }, shots: {} });
          processed--;
        } else {
          // 截圖：主要裝置用同一個頁面；其他裝置另開
          const shots = {};
          const base = `${project.id}/pages/${site.id}/${pageId}`;
          // 截圖上傳失敗（重試後仍失敗）只影響這一頁的截圖，不中止整站擷取
          let shotError = null;
          try { shots[primary] = await store.upload(`${base}-${primary}.jpg`, await screenshot(page, primary), 'image/jpeg'); } catch (e) { shotError = e.message; log(`[crawl] 截圖失敗 ${item.url}: ${e.message}`); }
          for (const d of devices.filter((x) => x !== primary)) {
            const o = await openPage(contexts[d], item.url);
            try { if (!o.error) shots[d] = await store.upload(`${base}-${d}.jpg`, await screenshot(o.page, d), 'image/jpeg'); } catch (e) { log(`[crawl] ${d} 截圖失敗 ${item.url}: ${e.message}`); } finally { await o.page.close().catch(() => {}); }
          }
          const html = await page.content().catch(() => null);
          const htmlPath = html && html.length < 3_000_000 ? await store.upload(`${base}.html`, Buffer.from(html, 'utf8'), 'text/html').catch((e) => { log(`[crawl] HTML 上傳失敗 ${item.url}: ${e.message}`); return null; }) : null;
          const sameLinks = [...new Set(data.links.map((l) => normalizeUrl(l)).filter((l) => l && crawlable(l, ctx)))];
          const perf = page.perf || null;
          if (perf) perf.jsErrors = (page.jsErrors || []).length;
          // 任務走查：搜尋結果頁記錄關鍵字、行程（詳情）連結數，並把第一筆詳情排入擷取
          let walk;
          if (item.walk) {
            const details = [...new Set(data.links.map((l) => normalizeUrl(l)).filter((l) => l && crawlable(l, ctx) && classify(l, undefined, { startPath }) === 'detail'))];
            walk = { ...item.walk, resultLinks: details.length, detailUrl: details[0] || null };
            if (details[0]) push(details[0], item.depth + 1, 'link', { hinted: true, parentCat: 'search', walkDetail: true });
          }
          const meta = { description: data.description, lang: data.lang, headings: data.headings, nav: data.nav, forms: data.forms.length, formsDetail: data.forms, ctas: data.ctas,
            links: data.links.length, internalLinks: sameLinks.length, images: data.images, imagesNoAlt: data.imagesNoAlt, textLength: data.text.length, media: data.media,
            viewportMeta: data.viewportMeta, scrollHeight: data.scrollHeight, perf: perf || undefined, offers: (() => { const o = offersFromJsonLd(data.jsonLd || []); return o.length ? o : undefined; })(), walk, finalUrl: finalUrl !== item.url ? finalUrl : undefined, via: item.via || undefined, shotError: shotError ? '截圖上傳失敗' : undefined };
          await store.upsertPage({
            ...row, status: 'done', http_status: status, error: null, title: data.title || null,
            category: classify(item.url, data.features, { startPath }),
            text_excerpt: data.text, meta, style: data.style, shots, html_path: htmlPath,
          });
          ok++; refused = 0; captured.add(keyOf(item.url)); if (finalUrl) { captured.add(keyOf(finalUrl)); seen.add(keyOf(finalUrl)); }
          const cat = classify(item.url, data.features, { startPath });
          if (cat === 'detail' && data.title && !detailTitles.has(data.title)) detailTitles.set(data.title, item.url);
          if (item.source !== 'key' && item.source !== 'start') catCount[cat] = (catCount[cat] || 0) + 1;
          gotCat[cat] = (gotCat[cat] || 0) + 1; patCount[patternOf(item.url)] = (patCount[patternOf(item.url)] || 0) + 1;
          if (isStoreCandidate(pathOf(item.url).split('?')[0], item.store)) gotStore = true;
          capturedPaths.add(pathOf(item.url).split('?')[0].replace(/\/$/, '') || '/'); childCount[parentOf(item.url)] = (childCount[parentOf(item.url)] || 0) + 1;
          if (item.source === 'start' && prefix && !scope) {
            scope = shouldScope(prefix, sameLinks) ? prefix : null;
            log(`[crawl] 起始路徑 ${prefix}：${scope ? '只擷取此路徑下的頁面' : '連結多在路徑外，不限制'}`);
          }
          const hints = new Set((data.linkHints || []).map((l) => normalizeUrl(l)).filter(Boolean));
          const conv = new Set((data.convertHints || []).map((l) => normalizeUrl(l)).filter(Boolean));
          const stores = new Set((data.storeHints || []).map((l) => normalizeUrl(l)).filter(Boolean));
          if (!keyOnly) for (const l of sameLinks) push(l, item.depth + 1, 'link', { hinted: hints.has(l), convert: conv.has(l), store: stores.has(l), parentCat: cat });
          // 方案 2：首頁、列表頁、搜尋頁做安全互動（截圖與 HTML 已存，互動不影響這一頁的截圖）
          if (!keyOnly && ['home', 'listing', 'search'].includes(cat) && (interactLeft.forms > 0 || interactLeft.clicks > 0)) {
            const allowed = (u) => { const n = normalizeUrl(u); return !!n && crawlable(n, ctx) && robots.allowed(n) && !seen.has(keyOf(n)); };
            const keyword = !walked && item.source === 'start' ? String(s.testKeyword || '').trim().slice(0, 30) : '';
            const r = await interactPage(page, { allow: interactLeft, isAllowedUrl: allowed, log, keyword }).catch((e) => { log(`[interact] ${item.url} 失敗：${e.message}`); return null; });
            if (r) {
              interactLeft.forms -= r.used.forms; interactLeft.clicks -= r.used.clicks;
              for (const x of r.urls) push(normalizeUrl(x.url), item.depth + 1, 'link', { hinted: true, parentCat: x.via === 'search' ? 'search' : cat, via: x.via });
              if (r.walk) { walked = true; push(normalizeUrl(r.walk.url), item.depth + 1, 'link', { hinted: true, parentCat: 'search', via: 'search', walk: { keyword: r.walk.keyword, method: r.walk.method, from: item.url } }); log(`[walk] 搜尋「${r.walk.keyword}」→ ${r.walk.url}`); }
              if (r.text) await store.upsertPage({ ...row, status: 'done', text_excerpt: `${data.text}\n[互動後出現的內容]\n${r.text}`.slice(0, 10_000), meta: { ...meta, interacted: { text: r.text.length, urls: r.urls.length } } });
              if (r.urls.length || r.text) log(`[interact] ${item.url}：新網址 ${r.urls.length}、新內容 ${r.text.length} 字`);
            }
          }
          const found = Math.min(Math.max(maxPages, keyCount), (retry || keyOnly ? doneUrls.size : 0) + queue.filter((q) => !doneUrls.has(keyOf(q.url))).length);
          await store.updateSite(site.id, { pages_found: found });
        }
      } finally { await page.close().catch(() => {}); }
      await store.siteCounts(site.id);
      log(`[crawl] ${processed}/${budget} ${item.url}`);
      await sleep(delay);
    }
  } finally {
    for (const c of Object.values(contexts)) await c.close().catch(() => {});
  }
  await store.siteCounts(site.id);
  if (blocked) return { status: ok ? 'done' : 'failed', error: blocked };
  if (!ok && !doneUrls.size) return { status: 'failed', error: '無法擷取任何頁面' };
  return { status: 'done' };
}
