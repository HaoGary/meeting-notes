// 網址整理、robots.txt、Sitemap、頁面分類（不依賴瀏覽器，方便單元測試）

const TRACKING = /^(utm_|mtm_|pk_|gad_|fbclid$|gclid$|gbraid$|wbraid$|dclid$|mc_|_ga$|_gl$|yclid$|msclkid$|ttclid$|twclid$|igshid$|srsltid$|li_fat_id$)/i;
const SKIP_EXT = /\.(pdf|zip|rar|7z|gz|jpe?g|png|gif|webp|svg|ico|mp4|mov|avi|mp3|wav|docx?|xlsx?|pptx?|csv|xml|json|js|css|woff2?|ttf|exe|dmg|apk)$/i;

// 與前端 normalizeUrl 相同：小寫主機、去 fragment、去追蹤參數、去結尾斜線（根目錄除外）
export function normalizeUrl(input, base) {
  let u;
  try { u = base ? new URL(input, base) : new URL(input); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol)) return null;
  u.hash = '';
  u.hostname = u.hostname.toLowerCase();
  if ((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80')) u.port = '';
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  let out = u.toString();
  if (u.pathname !== '/' && out.endsWith('/') && !u.search) out = out.slice(0, -1);
  return out;
}

export const bareHost = (h) => h.toLowerCase().replace(/^www\./, '');
export function sameSite(url, origin) {
  try { return bareHost(new URL(url).hostname) === bareHost(new URL(origin).hostname); } catch { return false; }
}
export const pathOf = (url) => { try { const u = new URL(url); return u.pathname + (u.search || ''); } catch { return '/'; } };
export const depthOf = (url) => { try { return new URL(url).pathname.split('/').filter(Boolean).length; } catch { return 0; } };

// 可以擷取的網址：同站、非檔案下載、不在排除路徑
export function crawlable(url, { origin, exclude = [] }) {
  if (!url || !sameSite(url, origin)) return false;
  const u = new URL(url);
  if (SKIP_EXT.test(u.pathname)) return false;
  if (/\/(wp-admin|wp-login|cart|checkout|logout|signout)(\/|$)/i.test(u.pathname)) return false;
  return !exclude.some((e) => u.pathname === e || u.pathname.startsWith(e.endsWith('/') ? e : `${e}/`));
}

export const parseExclude = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);

// ── robots.txt ──
// 依 RFC 9309：選擇最符合的 user-agent 群組；最長的符合規則優先，同長度 Allow 優先；支援 * 與 $
export function parseRobots(text, agent = 'BesttourCompetitorBot') {
  const groups = []; let cur = null; let lastWasAgent = false; const sitemaps = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase(); const val = m[2].trim();
    if (key === 'sitemap') { if (val) sitemaps.push(val); continue; }
    if (key === 'user-agent') {
      if (!lastWasAgent || !cur) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase()); lastWasAgent = true; continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (key === 'allow' || key === 'disallow') cur.rules.push({ allow: key === 'allow', path: val });
    if (key === 'crawl-delay') cur.delay = Number(val) || undefined;
  }
  const a = agent.toLowerCase();
  const mine = groups.filter((g) => g.agents.some((x) => x !== '*' && a.includes(x)));
  const group = mine.length ? { rules: mine.flatMap((g) => g.rules), delay: mine.find((g) => g.delay)?.delay } : groups.find((g) => g.agents.includes('*')) || { rules: [] };
  const rules = group.rules.filter((r) => r.path !== ''); // 空白 Disallow 代表全部允許
  const toRe = (p) => new RegExp(`^${p.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}`);
  const compiled = rules.map((r) => ({ ...r, re: toRe(r.path), len: r.path.length }));
  return {
    sitemaps,
    crawlDelay: group.delay ? Math.min(group.delay, 10) : 0,
    allowed(url) {
      let p; try { const u = new URL(url); p = u.pathname + u.search; } catch { return false; }
      let best = null;
      for (const r of compiled) if (r.re.test(p) && (!best || r.len > best.len || (r.len === best.len && r.allow))) best = r;
      return !best || best.allow;
    },
  };
}

// ── Sitemap ──
export function parseSitemap(xml) {
  const locs = [...String(xml || '').matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
  const isIndex = /<sitemapindex[\s>]/i.test(xml);
  return { isIndex, locs };
}

// ── 頁面分類（網址樣式 + 頁面特徵）──
const RULES = [
  ['auth', /\/(login|signin|sign-in|register|signup|sign-up|member|members|account|my)(\/|$|\?)/i],
  ['search', /\/(search|find)(\/|$|\?)|[?&](q|query|keyword|s)=/i],
  ['contact', /\/(contact|contact-us|support|service|help|customer|聯絡)(\/|$)/i],
  ['about', /\/(about|about-us|company|team|careers?|jobs|story|brand|關於)(\/|$)/i],
  ['form', /\/(apply|booking|book|reserve|reservation|order|quote|inquiry|enquiry|form)(\/|$)/i],
  ['article', /\/(blog|news|article|articles|post|posts|story|stories|magazine|guide|faq|press|insights?)\/[^/]+/i],
  ['listing', /\/(blog|news|products?|tours?|trips?|category|categories|collections?|list|shop|destinations?|events?)\/?(\?.*)?$/i],
  ['detail', /\/(products?|tours?|trips?|item|items|p|detail|destinations?|events?|packages?|itinerar(y|ies)|goods|prod)\/[^/]+/i],
  // 路徑片段中以 _ 或 - 連接的關鍵字（例如 /load_page/get_menu_page、/get_news_list、/about_navi_page）
  ['about', /(^|[/_-])(about|aboutus)([/_-]|$)/i],
  ['contact', /(^|[/_-])(contact|contactus)([/_-]|$)/i],
  ['listing', /(^|[/_-])(menu|menus|list|catalog|address|stores?|shops?|locations?)([/_-]|$)/i],
];
export function classify(url, features = {}, { startPath = null } = {}) {
  const path = pathOf(url);
  if (path === '/' || /^\/(index\.(html?|php))?(\?.*)?$/i.test(path) || /^\/[a-z]{2}(-[a-z]{2})?\/?$/i.test(path)) return 'home';
  if (startPath && startPath !== '/' && path.replace(/\/$/, '') === startPath.replace(/\/$/, '')) return 'home'; // 起始網址（例如 /e_web/）視為首頁
  for (const [cat, re] of RULES) if (re.test(path)) return cat;
  if (features.passwordInput) return 'auth';
  if ((features.searchInput || features.searchForm) && features.mainText < 600) return 'search';
  // 只計算轉換表單的欄位（搜尋欄不算）；舊資料沒有 convFields 時沿用 formFields
  if ((features.convFields ?? features.formFields) >= 4) return 'form';
  if (features.article) return 'article';
  if (features.priceLike && features.cards < 4) return 'detail';
  if (features.bookCta >= 1 && !(features.cards >= 6)) return 'detail'; // 有「報名／立即訂購」按鈕：商品或出發日頁
  if (features.cards >= 6 || features.pager) return 'listing';
  if (features.searchForm && features.mainText < 1500) return 'search';
  return 'other';
}

// 分析任務需要的頁面類型（與前端 constants.js 的 TASKS 一致）
export const TASK_CATS = { find: ['search', 'listing'], detail: ['detail'], convert: ['form', 'contact'], member: ['auth'] };
export const CONVERT_URL = /(^|[/_-])(contact|join|franchise|inquiry|enquiry|apply|booking|reserve|order|quote|form|service|support)([/_-]|\.|$)/i;
// 門市據點頁（實體店家的重要資訊）：網址或連結文字
export const STORE_URL = /(^|[/_-])(stores?|store-?locator|address|locations?|branch(es)?|門市|据点|據點)([/_.-]|$)/i;
// 「門市消息」「store 新聞分類」這類消息頁不算門市據點頁（清心福全實測：/news_catalogs/store）
const NOT_STORE = /(news|blog|article|posts?|events?|catalogs?|消息|新聞|活動)/i;
export const isStorePath = (path) => STORE_URL.test(path) && !NOT_STORE.test(path);
// 門市據點頁候選：網址像門市頁，或連結文字是門市（但網址是消息分類的不算，例如清心福全「門市資訊」→ /news_catalogs/store）
export const isStoreCandidate = (path, hinted = false) => !NOT_STORE.test(path) && (hinted || STORE_URL.test(path));
export const STORE_TEXT = /(門市|據點|店鋪|分店|找店|門店|store locator|find a store|our stores|locations)/i;
// 列表的分頁或重複網址（/list/2、/list/1/2、/index.php/list、?page=2）→ 對應的列表本頁路徑；不是分頁時回傳 null
const PAGE_PARAM = /^(page|p|pg|paged|offset|start)$/i;
export function pageBaseOf(url) {
  try {
    const u = new URL(url);
    let path = u.pathname.replace(/^\/index\.php(?=\/|$)/i, '').replace(/\/$/, '');
    path = path.replace(/\/page\/\d+$/i, '').replace(/(\/\d+)+$/, '') || '/';
    const params = [...u.searchParams.keys()];
    const pageParam = params.some((k) => PAGE_PARAM.test(k));
    const orig = u.pathname.replace(/\/$/, '') || '/';
    if (path === orig && !pageParam) return null;
    return path;
  } catch { return null; }
}

// 同一種網址樣式（例如 /news-detail/123、/get_news_content/1/453）：含數字的路徑片段視為同一種
export const patternOf = (url) => { try { return new URL(url).pathname.split('/').map((s) => (/\d/.test(s) ? ':id' : s)).join('/'); } catch { return url; } };

// 探索順序：首頁 → Sitemap 依第一層路徑輪流挑選（涵蓋不同區塊）→ 頁面中的連結（廣度優先）
export function diversify(urls) {
  const buckets = new Map();
  for (const u of urls) {
    const seg = pathOf(u).split('/').filter(Boolean)[0] || '';
    if (!buckets.has(seg)) buckets.set(seg, []);
    buckets.get(seg).push(u);
  }
  for (const list of buckets.values()) list.sort((a, b) => depthOf(a) - depthOf(b) || a.length - b.length);
  const out = []; const lists = [...buckets.values()];
  for (let i = 0; out.length < urls.length; i++) for (const l of lists) if (l[i]) out.push(l[i]);
  return out;
}

// ── 擷取優先順序（P0：讓有限的頁數優先用在搜尋、詳情、預訂等關鍵頁面）──
// 價值：只看網址可預估的頁面類型；連結文字提示（報名、詳情…）與從列表／搜尋頁點進去的頁面加分
const TYPE_VALUE = { detail: 80, search: 70, form: 70, listing: 50, auth: 30, contact: 30, home: 20, about: 10, article: 10, other: 35 };
export function urlPriority({ url, depth = 0, source = 'link', hinted = false, parentCat = null }) {
  if (source === 'key') return 1000;
  if (source === 'start') return 900;
  const type = classify(url);
  let v = TYPE_VALUE[type] ?? 35;
  if (hinted) v += 40;
  if (parentCat === 'listing' || parentCat === 'search') v += 20;
  if (source === 'sitemap') v -= 5;
  return v - depth * 5;
}

// 起始網址的路徑範圍（例如 /re4/zh-hant）；首頁或只有語系代碼時不限制
export function scopePrefixOf(startUrl) {
  const p = (() => { try { return new URL(startUrl).pathname.replace(/\/+$/, ''); } catch { return ''; } })();
  if (!p || /^\/[a-z]{2}(-[a-z]{2,4})?$/i.test(p) || /^\/(index\.(html?|php))$/i.test(p)) return null;
  return p;
}
export const inScope = (url, prefix) => { if (!prefix) return true; const p = pathOf(url).split('?')[0].replace(/\/+$/, ''); return p === prefix || p.startsWith(`${prefix}/`); };
// 起始頁的同站連結有 40% 以上在路徑內，才視為「區塊」並限制範圍
// （例如喜鴻 /e_web/ 其實是首頁，連結多在根目錄的 /itinerary、/search，只有約 8% 在 /e_web 內，就不限制）
export function shouldScope(prefix, links = []) {
  const list = [...new Set(links)];
  if (!prefix || !list.length) return false;
  return list.filter((l) => inScope(l, prefix)).length / list.length >= 0.4;
}

// 沒有內容的頁面（商品下架、查無資料、軟性 404）：不計入頁數
// 只依明確字樣判斷（避免把內容少的正常頁面誤判）
const EMPTY_TEXT = /(無團號資料|查無(此|資料|相關|商品|行程)|找不到(頁面|網頁|您要的)|頁面不存在|已下架|已結束販售|page not found)/i;
const EMPTY_TITLE = /(無團號資料|查無|找不到|頁面不存在|已下架|not found|^404|\b404\b)/i;
export function looksEmpty({ title = '', text = '', media = 0 }) {
  return (!String(text).trim() && !media) || EMPTY_TITLE.test(title) || EMPTY_TEXT.test(String(text).slice(0, 300));
}


// 比對同一頁用：再去掉站內追蹤參數（例如雄獅的 fr=、廣告的 adid／ud1…；cid 只在有 adid 時視為廣告參數）；保存的網址不變
const SOFT_TRACK = /^(fr|ref|adid|ud\d+)$/i;
export const keyOf = (url) => {
  try {
    const u = new URL(url); const ad = u.searchParams.has('adid');
    for (const k of [...u.searchParams.keys()]) if (SOFT_TRACK.test(k) || (ad && k === 'cid')) u.searchParams.delete(k);
    return bareHost(u.hostname) + u.pathname + u.search;
  } catch { return url; }
};
