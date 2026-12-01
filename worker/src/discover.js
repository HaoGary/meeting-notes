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
  ['detail', /\/(products?|tours?|trips?|item|items|p|detail|destinations?|events?|packages?)\/[^/]+/i],
];
export function classify(url, features = {}) {
  const path = pathOf(url);
  if (path === '/' || /^\/(index\.(html?|php))?(\?.*)?$/i.test(path) || /^\/[a-z]{2}(-[a-z]{2})?\/?$/i.test(path)) return 'home';
  for (const [cat, re] of RULES) if (re.test(path)) return cat;
  if (features.passwordInput) return 'auth';
  if (features.searchInput && features.mainText < 600) return 'search';
  if (features.formFields >= 4) return 'form';
  if (features.article) return 'article';
  if (features.priceLike && features.cards < 4) return 'detail';
  if (features.cards >= 6) return 'listing';
  return 'other';
}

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
