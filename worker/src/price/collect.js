// 價格來源（Serper.dev Google Search）：官網價格不足時才搜尋，搜尋結果只當作「來源網址」
// - 價格一律由 Worker 讀取來源網頁後以程式解析（schema.org 結構化資料優先，其次頁面金額）；搜尋摘要中的價格不採用
// - 只採用官網與官方線上點餐平台；外送平台、部落格、比價站不採用
// - 讀不到或被網站擋下的來源標示「待確認」，不記錄金額；不經 AI，不推測
// - 成本控制：每次分析最多 4 個品牌 × 3 次；同一組關鍵字 7 天內沿用；每月上限（預設 500 次）
import { createHash } from 'node:crypto';
import { offersFromJsonLd, priceCandidates, priceStats } from '../agents/prices.js';

export const PRICING = {
  minOfficial: 5, maxBrands: 4, maxSources: 3, cacheDays: 7, changePct: 10, maxGroups: 3, blockedDays: 30,
  monthlyMax: Number(process.env.CA_SERPER_MONTHLY_MAX) || 500,
  gl: 'tw', hl: 'zh-tw',
  // 官方線上點餐／購物平台（分店頁面會再檢查品牌名稱）；外送平台不採用
  domains: (process.env.CA_PRICE_DOMAINS || 'nidin.shop').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
};

const bare = (h) => String(h || '').toLowerCase().replace(/^www\./, '');
const hostOf = (u) => { try { return bare(new URL(u).hostname); } catch { return ''; } };
// 不會有價格的頁面（需登入或交易流程）
const NO_PRICE_PATH = /\/(order|orders|orderlist|member|members|account|accounts|my-?account|mypage|login|signin|sign-in|signup|register|cart|checkout|wishlist)(\/|$)/i;
const pathOf = (u) => { try { return new URL(u).pathname; } catch { return ''; } };
const BLOCKED = /防機器人驗證/;
const squash = (s) => String(s || '').toLowerCase().replace(/[\s.．·・\-_]/g, '');

/** 搜尋關鍵字（程式產生）：品牌＋價目表、品牌＋線上點餐 價格；零售業加 Google Shopping */
export function buildPriceQueries({ sites, need = [], shopping = false, gl = PRICING.gl, hl = PRICING.hl }) {
  const out = [];
  for (const s of sites.filter((x) => need.includes(x.id)).slice(0, PRICING.maxBrands)) {
    out.push({ siteId: s.id, kind: 'web', q: `${s.name} 價目表`, gl, hl }, { siteId: s.id, kind: 'web', q: `${s.name} 線上點餐 價格`, gl, hl });
    if (shopping) out.push({ siteId: s.id, kind: 'shopping', q: s.name, gl, hl });
  }
  return out;
}
export const queriesKey = (qs) => createHash('sha1').update(qs.map((q) => `${q.kind}|${q.q}|${q.gl}|${q.hl}`).join('\n')).digest('hex').slice(0, 16);

/** 來源篩選：官網（同網域）→ official；官方點餐平台 → official_order；同一網址（不含查詢參數）只留一個 */
export function pickSources(links, site, { domains = PRICING.domains, max = PRICING.maxSources } = {}) {
  const own = hostOf(site.url || site.origin); const out = []; const seen = new Set();
  for (const l of links || []) {
    const url = l.link || l.url; const h = hostOf(url); if (!h) continue;
    const channel = h === own || h.endsWith(`.${own}`) ? 'official' : domains.some((d) => h === d || h.endsWith(`.${d}`)) ? 'official_order' : null;
    if (!channel) continue;
    if (NO_PRICE_PATH.test(pathOf(url))) continue; // 訂單、會員、登入、購物車：不會有價格
    let key = url; try { const u = new URL(url); key = `${bare(u.hostname)}${u.pathname.replace(/\/$/, '')}`; } catch { /* 原樣 */ }
    if (seen.has(key)) continue; seen.add(key);
    out.push({ url, title: String(l.title || '').slice(0, 120), channel });
    if (out.length >= max) break;
  }
  return out;
}

// 規格：杯型、容量、重量、數量、天數（行程）
const SPEC = [
  [/\d+(?:\.\d+)?\s*(?:ml|mL|ML|cc|c\.c\.|公升)/, (m) => m[0].replace(/\s/g, '').toLowerCase().replace('c.c.', 'cc')],
  [/\d+(?:\.\d+)?\s*(?:kg|公斤|g|公克)(?![a-z])/i, (m) => m[0].replace(/\s/g, '').toLowerCase()],
  [/\d+\s*(?:入|片|顆|包|盒|罐)(?:裝)?/, (m) => m[0].replace(/\s/g, '')],
  [/([一二三四五六七八九十\d]+)\s*日(?:遊)?/, (m) => `${zh(m[1])}日`],
  [/([一二三四五六七八九十\d]+)\s*天(?:\d+\s*夜)?/, (m) => `${zh(m[1])}日`],
  [/(?:^|[｜|\s(（/])(特大杯|大杯|中杯|小杯|XL|L|M|S)(?=$|[｜|\s)）/])/, (m) => m[1]],
];
const ZH = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const zh = (s) => (/^\d+$/.test(s) ? Number(s) : s.length === 1 ? ZH[s] : s === '十' ? 10 : s.startsWith('十') ? 10 + (ZH[s[1]] || 0) : (ZH[s[0]] || 0) * 10 + (ZH[s[2]] || 0));
export function specOf(name) {
  const t = String(name || '');
  for (const [re, f] of SPEC) { const m = t.match(re); if (m) return f(m); }
  return null;
}
/** 比較用名稱：去掉【】括號內容、規格、空白與符號 */
export function normName(name) {
  let t = String(name || '').replace(/【[^】]*】|\[[^\]]*\]/g, '');
  const sp = specOf(t); if (sp) t = t.replace(/(?:^|[｜|\s(（/])(特大杯|大杯|中杯|小杯|XL|L|M|S)(?=$|[｜|\s)）/])/, '').replace(/\d+(?:\.\d+)?\s*(?:ml|mL|ML|cc|c\.c\.|公升|kg|公斤|g|公克)/i, '');
  return t.replace(/[\s｜|・．.,，、:：\-_()（）]/g, '').toLowerCase();
}

/** 來源頁 → 價格項目（只有頁面屬於該品牌時才採用） */
export function itemsFromPage(page, { site, source, now = new Date().toISOString() }) {
  if (!page?.ok) return [];
  const brand = squash(site.name); const hay = squash(`${page.title || ''} ${String(page.text || '').slice(0, 3000)}`);
  if (!brand || !hay.includes(brand)) return [];
  // 分店名稱（「品牌-桃園復興店-菜單」）寫入適用條件
  const store = (String(page.title || '').match(/[-－–]\s*([^-－–｜|]{2,20}?(?:店|門市))\s*[-－–｜|]/) || [])[1] || null;
  const base = { siteId: site.id, channel: source.channel, originalPrice: null, unit: null, conditions: store, currency: 'TWD', sourceUrl: source.url, sourceType: source.sourceType || 'serper', status: 'verified', capturedAt: now };
  const offers = offersFromJsonLd(page.jsonLd || []);
  if (offers.length) return offers.map((o) => ({ ...base, product: o.name, spec: specOf(o.name), price: o.low, promoPrice: null, currency: o.currency || 'TWD' }));
  // 沒有結構化資料：只記錄頁面金額（沒有商品名稱，不參與比較，只用於價格區間）
  return priceCandidates(page.text).map((c) => ({ ...base, product: null, spec: null, price: c.value, promoPrice: c.promo ? c.value : null }));
}

const chClass = (c) => (c === 'shopping' ? 'shopping' : 'official'); // 官網、官方點餐平台、手動輸入（官網頁面截圖）都視為官方定價
const usableItem = (i) => (i.status === 'verified' || i.status === 'manual') && Number.isFinite(i.price);
const keyOf = (x) => `${normName(x.product)}|${x.spec || ''}|${chClass(x.channel)}`;

/** 同名稱、同規格、同通路且至少 2 個品牌才比較；同品牌取最低價 */
export function compareGroups(items, { max = PRICING.maxGroups } = {}) {
  const by = new Map();
  for (const x of items.filter((i) => usableItem(i) && i.product)) {
    const k = keyOf(x); const g = by.get(k) || { product: x.product.replace(/【[^】]*】/g, '').trim(), spec: x.spec || null, channel: chClass(x.channel), per: new Map() };
    const cur = g.per.get(x.siteId);
    if (!cur || x.price < cur.price) g.per.set(x.siteId, { siteId: x.siteId, price: x.price, sourceUrl: x.sourceUrl, conditions: x.conditions || null, ...(x.status === 'manual' ? { manual: true, pageId: x.pageId || null } : {}) });
    by.set(k, g);
  }
  return [...by.values()].filter((g) => g.per.size >= 2)
    .map(({ per, ...g }) => ({ ...g, prices: [...per.values()].sort((a, b) => a.price - b.price) }))
    .sort((a, b) => b.prices.length - a.prices.length || (b.prices.at(-1).price - b.prices[0].price) / b.prices[0].price - (a.prices.at(-1).price - a.prices[0].price) / a.prices[0].price)
    .slice(0, max);
}

/** 調價：與上次同商品、同規格、同通路的價格比較，變動 ≥ 10% 才列出 */
export function priceChanges(prev = [], curr = [], pct = PRICING.changePct) {
  const was = new Map();
  for (const x of prev.filter((i) => usableItem(i) && i.product)) { const k = `${x.siteId}|${keyOf(x)}`; if (!was.has(k) || x.price < was.get(k).price) was.set(k, x); }
  const out = []; const seen = new Set();
  for (const x of curr.filter((i) => usableItem(i) && i.product)) {
    const k = `${x.siteId}|${keyOf(x)}`; const p = was.get(k); if (!p || seen.has(k)) continue; seen.add(k);
    const d = Math.round(((x.price - p.price) / p.price) * 1000) / 10;
    if (Math.abs(d) >= pct) out.push({ siteId: x.siteId, product: x.product, spec: x.spec || null, from: p.price, to: x.price, pct: d, sourceUrl: x.sourceUrl, ...(x.status === 'manual' || p.status === 'manual' ? { manual: true } : {}) });
  }
  return out.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
}

/** 手動輸入的價格（手動上傳頁面的 meta.prices）：標示 manual，附截圖頁與原始網址 */
export function manualItems(pages, siteId, now = new Date().toISOString()) {
  return pages.filter((p) => p.site_id === siteId && p.source === 'manual' && p.status === 'done' && Array.isArray(p.meta?.prices))
    .flatMap((p) => p.meta.prices.filter((x) => x?.product && Number.isFinite(Number(x.price))).map((x) => ({
      siteId, product: String(x.product), spec: x.spec || specOf(x.product), channel: 'manual', price: Number(x.price), maxPrice: Number(x.maxPrice) > Number(x.price) ? Number(x.maxPrice) : null, originalPrice: Number.isFinite(Number(x.originalPrice)) && x.originalPrice != null ? Number(x.originalPrice) : null,
      promoPrice: null, unit: null, conditions: null, currency: 'TWD', sourceUrl: p.meta.forUrl || null, sourceType: 'manual', status: 'manual', pageId: p.id, capturedAt: now })));
}

/** 已驗證的外部價格 → 虛擬頁面（只提供價格統計，不當成依據頁面） */
export function pricingPages(pricing) {
  return Object.entries(pricing?.sites || {}).map(([siteId, s]) => {
    const offers = (s.items || []).filter(usableItem).map((i) => ({ name: i.product || `${i.price}`, low: i.price, high: i.price }));
    return offers.length ? { id: `pricing:${siteId}`, site_id: siteId, status: 'done', source: 'pricing', virtual: true, text_excerpt: null, meta: { offers } } : null;
  }).filter(Boolean);
}

/**
 * 價格蒐集（每次完整分析執行一次）
 * deps: search(query) → [{ link, title }]；verify(url) → { ok, title, text, jsonLd, finalUrl, error }
 * previous：上次分析的 pricing 結果（快取與調價比較）；monthUsed：本月已用的搜尋次數（所有專案）
 */
export async function collectPricing({ project, sites, pages = [], apiKey, search, verify, now = new Date(), monthUsed = 0, previous = null, monthlyMax = PRICING.monthlyMax, log = () => {} }) {
  const at = now.toISOString(); const limitations = [];
  const real = sites.filter((s) => !/^shots:/.test(s.url || s.origin || ''));
  const sitePages = (id) => pages.filter((p) => p.site_id === id);
  const official = Object.fromEntries(real.map((s) => [s.id, priceStats(sitePages(s.id))]));
  // 不浪費搜尋：官網擷取被防機器人驗證擋下，或上次搜到的來源頁都被擋（30 天內）→ 搜到也讀不到，不搜尋
  const skipped = {};
  for (const s of real) {
    const prev = previous?.sites?.[s.id];
    const prevSrc = prev?.sources || [];
    if (s.status === 'failed' && BLOCKED.test(s.error || '')) skipped[s.id] = { reason: '官網擷取被防機器人驗證擋下，搜到的官網頁面也無法讀取，未搜尋', at: at };
    else if (prev?.blockedAt && now - new Date(prev.blockedAt) < PRICING.blockedDays * 864e5) skipped[s.id] = { reason: prev.skipped || '上次搜到的來源頁都被防機器人驗證擋下，未搜尋', at: prev.blockedAt };
    else if (prevSrc.length && prevSrc.every((x) => x.status === 'unverified' && BLOCKED.test(x.error || ''))) skipped[s.id] = { reason: '上次搜到的來源頁都被防機器人驗證擋下，未搜尋', at: at };
  }
  const manual = Object.fromEntries(real.map((s) => [s.id, manualItems(pages, s.id, at)]));
  const enough = (id) => official[id].count + manual[id].length >= PRICING.minOfficial; // 手動輸入的價格也算
  const need = real.filter((s) => !enough(s.id) && !skipped[s.id]).map((s) => s.id);
  const shopping = project?.settings?.priceShopping === true || (project?.industries?.codes || []).some((c) => /^47/.test(String(c)));
  const qs = apiKey ? buildPriceQueries({ sites: real, need, shopping }) : [];
  const key = queriesKey(qs);
  const serper = { enabled: !!apiKey, searches: 0, cached: false, queries: qs.length, shopping };

  // 搜尋：7 天內同一組關鍵字沿用；每月上限
  let results = [];
  const cache = previous?.searchCache;
  if (qs.length && cache?.queryKey === key && cache.fetchedAt && now - new Date(cache.fetchedAt) < PRICING.cacheDays * 864e5) {
    results = cache.results; serper.cached = true; log('[pricing] 沿用 7 天內的搜尋結果');
  } else if (qs.length) {
    for (const q of qs) {
      if (monthUsed + serper.searches >= monthlyMax) { limitations.push(`價格搜尋已達每月搜尋上限（${monthlyMax} 次），部分品牌未搜尋`); break; }
      try { const links = await search(q); serper.searches++; results.push({ siteId: q.siteId, kind: q.kind, q: q.q, links: (links || []).slice(0, 10).map((l) => ({ link: l.link, title: l.title || '' })) }); }
      catch (e) { serper.searches++; results.push({ siteId: q.siteId, kind: q.kind, q: q.q, links: [], error: String(e?.message || e).slice(0, 120) }); log('[pricing] 搜尋失敗', e.message); }
    }
  }

  // 回頭驗證：每品牌最多 3 個來源
  const out = {};
  for (const s of real) {
    const links = results.filter((r) => r.siteId === s.id).flatMap((r) => r.links.map((l) => ({ ...l, kind: r.kind })));
    const sources = []; const items = [...manual[s.id]];
    for (const src of pickSources(links, s)) {
      let page = null;
      try { page = await verify(src.url); } catch (e) { page = { ok: false, error: String(e?.message || e).slice(0, 120) }; }
      const got = itemsFromPage(page, { site: s, source: { url: page?.finalUrl || src.url, channel: src.channel, sourceType: 'serper' }, now: at });
      items.push(...got);
      sources.push({ url: src.url, title: src.title, channel: src.channel, status: !page?.ok ? 'unverified' : got.length ? 'verified' : 'no_price', ...(page?.ok ? {} : { error: page?.error || '無法讀取來源頁' }), items: got.length });
    }
    const stats = priceStats([...sitePages(s.id), ...pricingPages({ sites: { [s.id]: { items } } })]);
    out[s.id] = { official: { count: official[s.id].count, structured: official[s.id].structured }, manual: manual[s.id].length, searched: need.includes(s.id) && qs.some((q) => q.siteId === s.id), sources, items, stats,
      ...(skipped[s.id] && !enough(s.id) ? { skipped: skipped[s.id].reason, blockedAt: skipped[s.id].at } : {}) };
  }
  const allItems = Object.values(out).flatMap((x) => x.items);
  const prevItems = Object.values(previous?.sites || {}).flatMap((x) => x.items || []);
  return {
    v: 1, fetchedAt: at, serper, limitations,
    searchCache: qs.length ? { queryKey: key, fetchedAt: serper.cached ? cache.fetchedAt : at, results } : null,
    sites: out, groups: compareGroups(allItems), changes: priceChanges(prevItems, allItems),
  };
}
