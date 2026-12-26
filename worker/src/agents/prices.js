// 價格與促銷擷取（程式，不經 AI）：從已擷取頁面的內文與 schema.org 結構化資料取得金額
// - 不限產業：接受「$49」「45 元」「TWD 43,900 起」；排除加價、折價、滿額、折抵這類條件金額
// - 離群值依各網站自己的價格水準排除（旅遊的折價券、飲料的 1 元活動），不設固定下限
// - 促銷只記錄類型與原文片段，不推測折扣幅度

const AMOUNT = /(NT\$|NTD|TWD|＄|\$)\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\s*元)?(\s*起)?|(\d{1,3}(?:,\d{3})+|\d+)\s*元(\s*起)?/g;
// 金額前面緊接這些字 → 條件金額（加價、折價、滿額、折抵、贈送…），不是售價
const COND_BEFORE = /(滿|折|折價|現折|再折|最高折|抵|折抵|省|減|加|加價|加購|送|贈|回饋|上限|領)\s*$/;
// 金額後面緊接這些字 → 折扣或優惠券
const COND_AFTER = /^\s*(折|%|％|元?\s*(優惠券|折價券|抵用券))/;
const PROMO_BEFORE = /(嘗鮮價|優惠價|特價|促銷價|限定價|活動價|早鳥價|會員價|折後價?|下殺)\s*[:：]?\s*$/;
export const PRICE_RANGE = [10, 2_000_000];
export const MIN_PRICES = 5; // 少於 5 筆不統計（樣本太少）
export const OUTLIER = [0.1, 20]; // 低於中位數 1/10（帶「起」與結構化價格除外，例如 TWD 699 起的一日遊）或高於 20 倍視為離群值

const num = (s) => Number(String(s).replace(/,/g, ''));

/** 內文中的候選金額：[{ value, promo, from }]（from：帶「起」）（依出現順序；同一金額只留一次，任一次為優惠價即標 promo） */
export function priceCandidates(text) {
  const t = String(text || ''); const out = new Map();
  for (const m of t.matchAll(AMOUNT)) {
    const v = num(m[2] || m[4]);
    if (!Number.isFinite(v) || v < PRICE_RANGE[0] || v > PRICE_RANGE[1]) continue;
    const before = t.slice(Math.max(0, m.index - 8), m.index);
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 8);
    if (COND_BEFORE.test(before) || COND_AFTER.test(after)) continue;
    const promo = PROMO_BEFORE.test(before); const from = !!(m[3] || m[5]);
    const prev = out.get(v);
    out.set(v, { value: v, promo: promo || !!prev?.promo, from: from || !!prev?.from });
  }
  return [...out.values()];
}

/** schema.org Product／Offer（JSON-LD 字串陣列）→ [{ name, low, high, currency }]，最多 150 筆 */
export function offersFromJsonLd(scripts = [], max = 150) {
  const out = []; const seen = new Set();
  const priceOf = (o) => {
    const xs = (Array.isArray(o) ? o : [o]).filter(Boolean);
    const vals = xs.flatMap((x) => [x.price, x.lowPrice, x.highPrice].map(num)).filter((v) => Number.isFinite(v) && v > 0);
    if (!vals.length) return null;
    const cur = xs.find((x) => x.priceCurrency)?.priceCurrency || null;
    return { low: Math.min(...vals), high: Math.max(...vals), currency: cur };
  };
  const walk = (n, depth = 0) => {
    if (!n || typeof n !== 'object' || depth > 6 || out.length >= max) return;
    if (Array.isArray(n)) { n.forEach((x) => walk(x, depth + 1)); return; }
    const types = [].concat(n['@type'] || []);
    if (types.includes('Product') && n.offers) {
      const p = priceOf(n.offers); const name = String(n.name || '').trim().slice(0, 80);
      if (p && name && !seen.has(name)) { seen.add(name); out.push({ name, ...p }); }
    }
    for (const k of ['@graph', 'itemListElement', 'item', 'hasVariant', 'isRelatedTo']) if (n[k]) walk(n[k], depth + 1);
  };
  for (const s of scripts) { try { walk(JSON.parse(s)); } catch { /* 格式錯誤的 JSON-LD 略過 */ } }
  return out;
}

const quantile = (xs, q) => { const s = [...xs].sort((a, b) => a - b); const i = (s.length - 1) * q; const lo = Math.floor(i); return Math.round(s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo)); };

/** 網站的價格統計：內文金額＋結構化價格；每頁同一金額只算一次；排除離群值 */
export function priceStats(sitePages) {
  const rows = []; // { pageId, value, promo, structured }
  for (const p of sitePages.filter((x) => x.status === 'done')) {
    const seen = new Set();
    // 結構化價格每個商品一筆（不同商品同價也分開算）；內文金額與其重複時不再計入
    for (const o of p.meta?.offers || []) { if (Number.isFinite(o.low) && o.low >= PRICE_RANGE[0]) { seen.add(o.low); rows.push({ pageId: p.id, value: o.low, promo: false, structured: true }); } }
    for (const c of priceCandidates(p.text_excerpt)) if (!seen.has(c.value)) { seen.add(c.value); rows.push({ pageId: p.id, ...c, structured: false }); }
  }
  let kept = rows;
  if (rows.length) { const m = quantile(rows.map((r) => r.value), 0.5); kept = rows.filter((r) => (r.from || r.structured || r.value >= m * OUTLIER[0]) && r.value <= m * OUTLIER[1]); }
  const virtual = new Set(sitePages.filter((x) => x.virtual).map((x) => x.id)); // 外部來源的虛擬頁面不當成依據頁面
  const pages = [...new Set(kept.map((r) => r.pageId))].filter((id) => !virtual.has(id));
  const xs = kept.map((r) => r.value);
  const base = { count: xs.length, pages, promo: kept.filter((r) => r.promo).length, structured: kept.filter((r) => r.structured).length };
  if (xs.length < MIN_PRICES) return { ...base, sufficient: false };
  return { ...base, sufficient: true, min: Math.min(...xs), p25: quantile(xs, 0.25), median: quantile(xs, 0.5), p75: quantile(xs, 0.75), max: Math.max(...xs) };
}

const fmt = (n) => `NT$${Number(n).toLocaleString('en-US')}`;
export const priceText = (s) => (s?.sufficient
  ? `擷取頁面中的價格 ${s.count} 筆（${s.pages.length} 頁${s.structured ? `，其中結構化資料 ${s.structured} 筆` : ''}${s.promo ? `，優惠價 ${s.promo} 筆` : ''}）：中位數 ${fmt(s.median)}，中間一半落在 ${fmt(s.p25)}～${fmt(s.p75)}，最低 ${fmt(s.min)}、最高 ${fmt(s.max)}`
  : null);

// ── 促銷 ──
export const PROMO_TYPES = { second: '第二件優惠', bogo: '買送', coupon: '優惠券／折扣碼', early: '早鳥', limited: '限時／限定', discount: '折扣金額' };
const PROMO_RULES = [
  ['second', /第二(?:杯|件|人|份|位)(?![^\s，。！!]{0,4}加價)[^\s，。！!]{0,8}/g],
  ['bogo', /買\s*(?:一|二|\d+)\s*送\s*(?:一|二|\d+)/g],
  ['coupon', /(?<!(?:不得|不可|恕不)[^\s。]{0,10})(?:(?:折\s*\d+\s*元\s*)?(?:優惠券|折價券|抵用券)|折扣碼)/g],
  ['early', /早鳥(?:優惠|價|折[^\s，。！!]{0,6})?/g],
  ['limited', /限時[^\s，。！!]{0,6}|限定(?:嘗鮮)?(?:優惠|價)/g],
  ['discount', /(?:現折|最高折|折|省)\s*\$?\s*\d[\d,]*\s*(?:千|萬|元)?/g],
];
/** 內文中的促銷：[{ type, text }]；先比對的類型優先，同一段文字不重複歸類 */
export function promosIn(text) {
  const t = String(text || ''); const used = []; const out = [];
  for (const [type, re] of PROMO_RULES) {
    for (const m of t.matchAll(re)) {
      const a = m.index; const b = a + m[0].length;
      if (used.some(([x, y]) => a < y && b > x)) continue;
      used.push([a, b]);
      const lead = (t.slice(Math.max(0, a - 8), a).match(/[^\s｜|]*$/) || [''])[0];
      out.push({ type, text: (lead + m[0]).trim().slice(0, 30) });
    }
  }
  return out;
}
/** 網站的促銷統計：每頁同一類型只算一次；每類保留第一個原文片段 */
export function promoStats(sitePages) {
  const counts = {}; const examples = {}; const pages = [];
  for (const p of sitePages.filter((x) => x.status === 'done' && x.text_excerpt)) {
    const types = new Set();
    for (const x of promosIn(p.text_excerpt)) { types.add(x.type); if (!examples[x.type]) examples[x.type] = { text: x.text, pageId: p.id }; }
    for (const ty of types) counts[ty] = (counts[ty] || 0) + 1;
    if (types.size) pages.push(p.id);
  }
  return { counts, examples, pages, total: Object.values(counts).reduce((n, c) => n + c, 0) };
}
export const promoText = (s) => (s?.total
  ? Object.entries(s.counts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${PROMO_TYPES[k]} ${n} 頁（例：「${s.examples[k].text}」）`).join('；')
  : null);
