// Positioning Agent：品牌與產品定位（跨網站）
// - 不新增擷取或搜尋：沿用網站架構分析（摘要、客群、內容區塊）、市場口碑（Tavily 分類結果）、專案設定的我方定位
// - 價格與促銷統計由程式從已擷取頁面的內文與結構化資料計算（「TWD 43,900 起」「$49」），不經 AI
// - 每個欄位標示 已知事實／AI 推論／資料不足，依據必須是輸入中的編號；沒有有效依據的一律降為資料不足
// - 定位矩陣：維度由程式依產業提供候選，AI 只能選；位置只有 5 級（-2～+2），沒有依據的網站不放入矩陣
import { z } from 'zod';
import { cleanText } from './common.js';
import { estimateTextTokens } from './context.js';
import { priceCandidates, priceStats, priceText, promoStats, promoText, PRICE_RANGE, MIN_PRICES } from './prices.js';

export const FIELDS = [
  ['audience', '目標客群'], ['value', '核心價值'], ['products', '主力產品'],
  ['price', '價格定位'], ['appeal', '品牌訴求'], ['differentiation', '差異化方向'],
];
export const BASIS = ['fact', 'inference', 'insufficient'];

// 定位維度候選（low → high）；依產業中類代碼挑選，沒有對應的產業用通用維度
export const AXES = {
  79: [
    { key: 'style', label: '旅遊型態', low: '團體旅遊', high: '自由行' },
    { key: 'service', label: '服務方式', low: '專人服務', high: '數位自助' },
    { key: 'price', label: '價格帶', low: '平價', high: '高價' },
    { key: 'scope', label: '產品範圍', low: '特定主題或地區', high: '綜合多元' },
  ],
  default: [
    { key: 'price', label: '價格帶', low: '平價', high: '高價' },
    { key: 'service', label: '服務方式', low: '專人服務', high: '數位自助' },
    { key: 'scope', label: '產品範圍', low: '專精', high: '綜合多元' },
    { key: 'segment', label: '主要客群', low: '個人消費者', high: '企業客戶' },
  ],
};
export const axesFor = (codes = []) => AXES[codes.find((c) => AXES[c])] || AXES.default;

// ── 價格與促銷統計（程式，見 prices.js） ──
export { priceStats, priceText, PRICE_RANGE, MIN_PRICES };
export const pricesIn = (text) => priceCandidates(text).map((x) => x.value);

// ── Schema ──
const Field = z.object({
  text: z.string().describe('一句話、30 字以內；資料不足時填空字串。不可寫數字、金額或百分比（價格數字由系統顯示）'),
  basis: z.enum(BASIS).describe('fact＝依據直接寫明；inference＝依據能支持的推論；insufficient＝沒有依據'),
  refs: z.array(z.string()).describe('依據編號（W／PR／PM／K／U 開頭），只能引用該網站自己的編號'),
});
export function positioningSchema(keys, axisKeys) {
  return z.object({
    summary: z.string().describe('2 句、100 字以內：各網站的市場區隔與我方位置；不寫數字'),
    sites: z.array(z.object({
      site: z.enum(keys),
      ...Object.fromEntries(FIELDS.map(([k, l]) => [k, Field.describe(l)])),
    })).describe('每個網站一筆'),
    axes: z.object({ x: z.enum(axisKeys), y: z.enum(axisKeys) }).describe('從候選維度選 2 個不同的維度：最能區分這些網站的'),
    positions: z.array(z.object({
      site: z.enum(keys),
      x: z.number().int().min(-2).max(2).nullable().describe('在 x 維度的位置：-2＝最接近低端、+2＝最接近高端；沒有依據填 null'),
      y: z.number().int().min(-2).max(2).nullable(),
      refs: z.array(z.string()).describe('支持此位置的依據編號，至少 1 個'),
    })),
    opportunities: z.array(z.object({
      kind: z.enum(['whitespace', 'mismatch', 'gap']).describe('whitespace＝矩陣上沒有競品的區隔；mismatch＝我方設定與外部印象或網站內容不一致；gap＝競品主打而我方沒有主打的方向'),
      text: z.string().describe('一句話、45 字以內；不寫數字'),
      refs: z.array(z.string()).describe('依據編號，至少 1 個'),
    })).describe('0–3 條差異化機會'),
    guide: z.object({
      fit: z.array(z.string()).describe('符合我方定位、值得強化的方向，0–4 條，每條 20 字內；沒有我方網站填空陣列'),
      avoid: z.array(z.string()).describe('不符合我方定位的方向（競品這樣做是策略差異，不是我方缺點），0–4 條，每條 20 字內'),
    }),
    dataGaps: z.array(z.string()),
  });
}

const INSTRUCTIONS = `你是品牌策略分析師，整理各網站的品牌與產品定位，比較我方與競品的市場區隔。
資料說明：
- W 編號：從網站實際擷取頁面整理的架構摘要、客群與內容區塊（已附頁面依據）。
- PR 編號：程式從擷取頁面統計的價格（數字由系統顯示；不同網站擷取到的頁面、商品與地區不同，只能作為參考，不可單獨推論「較貴／較便宜」）。
- PM 編號：程式從擷取頁面統計的促銷類型與原文片段（如早鳥、買送、第二件優惠）；可作為品牌訴求或價格策略的依據，不可推測折扣幅度。
- K 編號：公開網路上的評價、評測與報導（Tavily 搜尋），附來源類型；「廣告」「品牌宣傳」是業者自己的說法，不是消費者評價。
- U 編號：使用者在專案設定中填寫的我方定位與客群（只屬於我方）。
規則（必須遵守）：
- 只能依輸入的編號資料判斷，不可依據你對品牌的既有印象，也不可推測看不到的內容（營收、市占、會員數）。
- 每個欄位的 refs 只能引用該網站自己的編號；沒有依據時 basis 填 insufficient、text 填空字串，不要猜。
- basis：依據直接寫明的內容填 fact；由依據推得的歸納（例如核心價值、差異化方向）填 inference。
- 價格定位：只有評價（K）明確提到價格高低、或我方設定（U）寫明價位時，才能寫高價或平價；只有 PR 價格統計時寫「價格資料見統計」這類中性描述並標 inference。
- 只依廣告或品牌宣傳的 K 編號時，basis 不可填 fact。
- 文字中不可寫數字、金額、百分比或排名；不要寫編號；直接寫網站名稱。
- 定位矩陣：選最能區分這些網站的 2 個維度；位置要有依據，沒有依據填 null（不要放在中間充數）。
- 差異化機會寫市場區隔、客群、產品線或品牌訴求的差異，不要寫頁面功能或介面改善（那是改善建議的工作）；guide 也一樣寫定位方向，不寫頁面功能。
- 差異化機會與 guide 要依據我方定位與競品的實際差異；沒有我方網站（市場研究）時不可出現「我方」，guide 填空陣列。
- 一律使用繁體中文。`;

const cut = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const SRC_LABEL = { consumer: '消費者', expert: '評測', media: '媒體', brand: '品牌宣傳', ad: '廣告' };
export const PER_SITE_VOC = 15;
const usableResearch = (d) => !!d && !d.insufficient && (String(d.summary || '').length >= 20 || !!d.audience || (d.sections || []).length > 0);

/**
 * 輸入資料（程式整理）：W／PR／PM／K／U 編號，每個編號屬於一個網站
 * research: { siteId: data }；voc: collectVoc 的結果（可為 null）
 */
/** 價格水準（中位數、四分位數）差距在 10% 內、筆數差距在 30% 內 → 視為沒有實質變化
 *  筆數放寬：點餐頁每次上架的品項數不同（手搖飲實測清心福全同一頁 73、66、75 筆），價格水準卻不變 */
export const PRICE_STABLE = 0.1;
export const PRICE_COUNT_STABLE = 0.3;
export function priceNear(a, b, tol = PRICE_STABLE, countTol = PRICE_COUNT_STABLE) {
  if (!a?.sufficient || !b?.sufficient) return false;
  const near = (k, t) => Number.isFinite(a[k]) && Number.isFinite(b[k]) && Math.abs(a[k] - b[k]) <= t * Math.max(Math.abs(b[k]), 1);
  return near('count', countTol) && ['median', 'p25', 'p75'].every((k) => near(k, tol));
}

export function buildSources({ project, sites, research = {}, voc = null, pages = [], prevPrices = null }) {
  const codes = new Map(); const lines = []; let w = 0; let pr = 0; let pm = 0; let k = 0; let u = 0;
  const add = (code, siteId, line, evidence) => { codes.set(code, { siteId, kind: code.replace(/\d+$/, ''), evidence }); lines.push(line); };
  const prices = {}; const promos = {}; const inputs = {};
  const pageIds = new Set(pages.map((p) => p.id));
  for (const s of sites) {
    const d = research[s.id];
    const sp = pages.filter((p) => p.site_id === s.id && p.status === 'done' && !p.virtual); // 外部價格的虛擬頁面不算網站頁面
    const manualOnly = sp.length > 0 && sp.every((p) => p.source === 'manual' && !p.text_excerpt);
    const name = manualOnly ? `${s.name}（只有手動上傳截圖，內容有限）` : s.name;
    if (usableResearch(d)) {
      const pg = (ev) => [...new Set((ev || []).map((e) => e.pageId).filter(Boolean))];
      const pe = (ids) => (ids.length ? ids.slice(0, 3).map((pageId) => ({ type: 'page', pageId })) : [{ type: 'research', siteId: s.id }]);
      const allPages = pg((d.sections || []).flatMap((x) => x.evidence));
      if (d.summary) { const c = `W${++w}`; add(c, s.id, `${c}｜${name}｜網站摘要｜${cut(d.summary, 260)}`, pe(allPages)); }
      if (d.audience) { const c = `W${++w}`; add(c, s.id, `${c}｜${name}｜網站客群｜${cut(d.audience, 120)}`, pe(allPages)); }
      for (const x of (d.sections || []).slice(0, 8)) { const c = `W${++w}`; add(c, s.id, `${c}｜${name}｜內容區塊｜${cut(x.name, 30)}：${cut(x.description, 90)}`, pe(pg(x.evidence))); }
    }
    const st = priceStats(pages.filter((p) => p.site_id === s.id));
    prices[s.id] = st;
    // 價格小幅變動（例如分店商品上下架）：送給 AI 的價格統計沿用上次，避免定位與後續分析整串重跑；畫面仍顯示最新數字
    const prev = prevPrices?.[s.id];
    const use = priceNear(st, prev) ? { ...prev, pages: (prev.pages || []).filter((id) => pageIds.has(id)) } : st;
    inputs[s.id] = use;
    if (use.sufficient) { const c = `PR${++pr}`; add(c, s.id, `${c}｜${name}｜價格統計｜${priceText(use)}`, [{ type: 'price', siteId: s.id }, ...use.pages.slice(0, 3).map((pageId) => ({ type: 'page', pageId }))]); }
    const ps = promoStats(pages.filter((p) => p.site_id === s.id));
    promos[s.id] = ps.total ? ps : null;
    if (ps.total) { const c = `PM${++pm}`; add(c, s.id, `${c}｜${name}｜促銷類型｜${promoText(ps)}`, ps.pages.slice(0, 3).map((pageId) => ({ type: 'page', pageId }))); }
  }
  // 口碑：只用談該品牌的資料；每站最多 15 筆，消費者與評測優先，廣告與宣傳排後
  const order = { consumer: 0, expert: 1, media: 2, brand: 3, ad: 4 };
  for (const s of sites) {
    const xs = (voc?.items || []).filter((x) => x.siteId === s.id && x.scope === 'brand' && x.point).sort((a, b) => (order[a.sourceType] ?? 9) - (order[b.sourceType] ?? 9)).slice(0, PER_SITE_VOC);
    for (const x of xs) {
      const c = `K${++k}`;
      add(c, s.id, `${c}｜${s.name}｜${SRC_LABEL[x.sourceType] || x.sourceType}｜${x.domain || ''}｜${cut(x.point, 50)}${x.quote ? `｜摘錄「${cut(x.quote, 50)}」` : ''}`,
        [{ type: 'voc', url: x.url, domain: x.domain || null, title: cut(x.title, 80), sourceType: x.sourceType, point: x.point }]);
    }
  }
  const own = sites.find((s) => s.is_own);
  const st = project?.settings || {};
  if (own) for (const [key, label] of [['positioning', '我方產品定位設定'], ['audience', '我方目標客群設定']]) {
    const t = cut(st[key], 150); if (!t) continue;
    const c = `U${++u}`; add(c, own.id, `${c}｜${own.name}｜${label}｜${t}`, [{ type: 'setting', key, text: t }]);
  }
  return { codes, lines, prices, promos, inputs };
}

const NUMBER = /\d[\d,]{2,}|\d+\s*(%|％|萬|億|元|倍|成)/;
const independentDomains = (refs, codes) => new Set(refs.map((r) => codes.get(r)?.evidence?.[0]).filter((e) => e?.type === 'voc' && !['ad', 'brand'].includes(e.sourceType)).map((e) => String(e.domain || e.url).replace(/^(www|m)\./, ''))).size;
const promoOnly = (refs, codes) => refs.length > 0 && refs.every((r) => { const ev = codes.get(r)?.evidence?.[0]; return ev?.type === 'voc' && ['ad', 'brand'].includes(ev.sourceType); });

export function buildPositioningSpec({ project, sites, research, voc, pages, pagesById, industryCodes = [], model, maxOutputTokens = 4000, prevPrices = null }) {
  const axes = axesFor(industryCodes);
  const keyOf = Object.fromEntries(sites.map((s, i) => [s.id, `S${i + 1}`]));
  const keys = sites.map((s) => keyOf[s.id]);
  const base = { agent: 'positioning', siteId: null, model, maxOutputTokens, schema: positioningSchema(keys.length ? keys : ['S1'], axes.map((a) => a.key)), instructions: INSTRUCTIONS, evidenceFields: [], pagesById, reasoningEffort: 'low' };
  const src = buildSources({ project, sites, research, voc, pages, prevPrices });
  const covered = sites.filter((s) => [...src.codes.values()].some((c) => c.siteId === s.id && c.kind !== 'U'));
  if (sites.length < 2 || covered.length < 2) return { ...base, insufficient: '有定位資料（網站架構、價格或口碑）的網站少於 2 個', prices: src.prices };
  const text = [
    `專案：${project.name}`,
    `網站：${sites.map((s) => `${keyOf[s.id]}＝${s.name}${s.is_own ? '（我方）' : ''}`).join('、')}`,
    `候選定位維度（key｜名稱｜低端 → 高端）：\n${axes.map((a) => `${a.key}｜${a.label}｜${a.low} → ${a.high}`).join('\n')}`,
    `資料（編號｜網站｜類型｜內容）：\n${src.lines.join('\n')}`,
  ].filter(Boolean).join('\n\n');
  const clean = (t) => cleanText(String(t || ''), pagesById).replace(/[（(]?\s*(?<![A-Za-z])(?:[WK]|PR|PM|U)\d+(?:\s*[、,，]\s*(?:[WK]|PR|PM|U)\d+)*\s*[)）]?/g, '').replace(/\s{2,}/g, ' ').trim();
  const idOf = Object.fromEntries(Object.entries(keyOf).map(([id, k]) => [k, id]));
  const validFor = (siteId, refs) => [...new Set((refs || []).map((r) => String(r).trim().toUpperCase()))].filter((r) => src.codes.get(r)?.siteId === siteId);
  const validAny = (refs) => [...new Set((refs || []).map((r) => String(r).trim().toUpperCase()))].filter((r) => src.codes.has(r));
  // 依據去重：不同編號可能引用同一頁或同一篇來源，畫面只顯示一次
  const evidenceOf = (refs) => {
    const seen = new Set();
    return refs.flatMap((r) => src.codes.get(r).evidence.map((e) => ({ ...e, code: r }))).filter((e) => {
      const k = e.type === 'page' ? `p:${e.pageId}` : e.type === 'voc' ? `v:${e.url}` : `${e.type}:${e.key || e.siteId || ''}`;
      if (seen.has(k)) return false; seen.add(k); return true;
    });
  };
  return {
    ...base, input: [{ role: 'user', content: [{ type: 'input_text', text }] }],
    estInputTokens: estimateTextTokens(INSTRUCTIONS + text) + 200, meta: { sources: src.codes.size, tiles: 0, pages: [] },
    postProcess: (o) => {
      let downgraded = 0;
      const field = (siteId, f, kind) => {
        const refs = validFor(siteId, f?.refs);
        let t = clean(f?.text); let basis = BASIS.includes(f?.basis) ? f.basis : 'insufficient';
        if (!t || NUMBER.test(t) || !refs.length || basis === 'insufficient') { if (basis !== 'insufficient' && (t || f?.text)) downgraded++; return { text: null, basis: 'insufficient', evidence: [] }; }
        // 價格定位：沒有評價或我方設定時，不可寫成高價／平價
        if (kind === 'price' && /高價|平價|低價|便宜|昂貴|中價|偏高|偏低|較高|較低|實惠|划算|高端|奢華|親民/.test(t) && !refs.some((r) => /^(K|U)/.test(r))) { downgraded++; return { text: null, basis: 'insufficient', evidence: [] }; }
        const promo = promoOnly(refs, src.codes);
        if (promo && basis === 'fact') { basis = 'inference'; downgraded++; }
        // 只依網路評價（K）時：至少 2 個不同網站的消費者／評測／媒體來源才算事實（單一文章是個人觀點）
        if (basis === 'fact' && refs.every((r) => src.codes.get(r).kind === 'K') && independentDomains(refs, src.codes) < 2) { basis = 'inference'; downgraded++; }
        const declared = refs.every((r) => src.codes.get(r).kind === 'U'); // 只依專案設定（我方自己填寫的定位）
        return { text: t.slice(0, 40), basis, promo, declared, evidence: evidenceOf(refs) };
      };
      const bySite = new Map((o.sites || []).filter((x) => idOf[x.site]).map((x) => [idOf[x.site], x]));
      const ax = axes.find((a) => a.key === o.axes?.x) || axes[0];
      const ay = axes.find((a) => a.key === o.axes?.y && a.key !== ax.key) || axes.find((a) => a.key !== ax.key);
      const posBy = new Map((o.positions || []).filter((x) => idOf[x.site]).map((x) => [idOf[x.site], x]));
      const out = sites.map((s) => {
        const x = bySite.get(s.id) || {};
        const fields = Object.fromEntries(FIELDS.map(([k]) => [k, field(s.id, x[k], k)]));
        const p = posBy.get(s.id); const refs = validFor(s.id, p?.refs);
        const placed = p && refs.length && Number.isInteger(p.x) && Number.isInteger(p.y);
        // 價格維度的位置必須有評價、我方設定或價格統計依據
        const priceAxis = [ax.key, ay.key].includes('price');
        const priceOk = !priceAxis || refs.some((r) => /^(K|U|PR)/.test(r));
        // 依據較少：只有 1 個依據、或沒有有力依據（例如只有手動截圖網站的摘要與單一網站的評價）→ 畫面以空心點標示
        const siteManualOnly = (() => { const sp = pages.filter((pg) => pg.site_id === s.id && pg.status === 'done' && !pg.virtual); return sp.length > 0 && sp.every((pg) => pg.source === 'manual' && !pg.text_excerpt); })();
        // 有力依據：非手動截圖網站的頁面資料、價格統計、促銷統計、專案設定，或至少 2 個不同網站的評價
        const solid = refs.some((r) => { const c = src.codes.get(r); return (c.kind === 'W' && !siteManualOnly) || c.kind === 'PR' || c.kind === 'PM' || c.kind === 'U'; }) || independentDomains(refs.filter((r) => src.codes.get(r).kind === 'K'), src.codes) >= 2;
        const position = placed && priceOk ? { x: Math.max(-2, Math.min(2, p.x)), y: Math.max(-2, Math.min(2, p.y)), weak: refs.length < 2 || !solid, evidence: evidenceOf(refs) } : null;
        const hasData = [...src.codes.values()].some((c) => c.siteId === s.id && c.kind !== 'U');
        const sp = pages.filter((pg) => pg.site_id === s.id && pg.status === 'done' && !pg.virtual);
        const manualOnly = sp.length > 0 && sp.every((pg) => pg.source === 'manual' && !pg.text_excerpt);
        const reason = position ? null : `${manualOnly ? '只有手動截圖，' : ''}${hasData ? '定位依據不足' : '資料不足'}`;
        return { siteId: s.id, name: s.name, isOwn: !!s.is_own, fields, position, reason, prices: src.prices[s.id] || null, promos: src.promos[s.id] ? { counts: src.promos[s.id].counts, examples: src.promos[s.id].examples } : null };
      });
      const opportunities = (o.opportunities || []).map((x) => { const refs = validAny(x.refs); const t = clean(x.text); if (!refs.length || !t || NUMBER.test(t)) return null; return { kind: x.kind, text: t.slice(0, 60), evidence: evidenceOf(refs) }; }).filter(Boolean).slice(0, 3);
      const own = out.find((x) => x.isOwn);
      const list = (xs) => [...new Set((xs || []).map(clean).filter((t) => t && !NUMBER.test(t)).map((t) => t.slice(0, 24)))].slice(0, 4);
      const guide = own && Object.values(own.fields).some((f) => f.basis !== 'insufficient') ? { fit: list(o.guide?.fit), avoid: list(o.guide?.avoid) } : { fit: [], avoid: [] };
      return {
        summary: clean(o.summary).slice(0, 160), axes: { x: ax, y: ay }, sites: out, opportunities, guide,
        sources: { voc: voc?.fetchedAt ? { fetchedAt: voc.fetchedAt, items: (voc.items || []).length } : null, prices: Object.values(src.prices).some((p) => p.sufficient) },
        dataGaps: [...new Set((o.dataGaps || []).map(clean).filter(Boolean))].slice(0, 5), _downgraded: downgraded,
      };
    },
    // 存檔前（含沿用快取）：畫面的價格統計換成最新數字；pricesInput 記錄送給 AI 的價格統計，作為下次「是否小幅變動」的比對基準
    // （不在 postProcess 內，因此不影響快取指紋）
    refresh: (d, { cached = false } = {}) => {
      if (!d || d.insufficient || !Array.isArray(d.sites)) return d;
      const pricesInput = cached ? (d.pricesInput || Object.fromEntries(d.sites.filter((x) => x.prices).map((x) => [x.siteId, x.prices]))) : src.inputs;
      return { ...d, pricesInput, sites: d.sites.map((x) => ({ ...x, prices: src.prices[x.siteId] || null })), ...(d.sources ? { sources: { ...d.sources, prices: Object.values(src.prices).some((x) => x.sufficient) } } : {}) };
    },
  };
}

// 改善建議與綜合報告的輸入：定位結論（只取有依據的欄位）
export function positioningText(pos) {
  if (!pos || pos.insufficient) return null;
  const own = pos.sites?.find((s) => s.isOwn);
  const f = (s) => FIELDS.map(([k, l]) => (s.fields?.[k]?.text ? `${l}：${s.fields[k].text}${s.fields[k].basis === 'inference' ? '（推論）' : ''}` : null)).filter(Boolean).join('；');
  const lines = [
    pos.summary ? `定位摘要：${pos.summary}` : null,
    own && f(own) ? `我方定位（系統整理）：${f(own)}` : null,
    ...(pos.sites || []).filter((s) => !s.isOwn && f(s)).map((s) => `${s.name} 定位：${f(s)}`),
    pos.guide?.fit?.length ? `符合我方定位的方向：${pos.guide.fit.join('、')}` : null,
    pos.guide?.avoid?.length ? `不符合我方定位的方向：${pos.guide.avoid.join('、')}（競品這樣做是策略差異，不要寫成我方缺點，也不要建議我方跟進）` : null,
  ].filter(Boolean);
  return lines.length ? lines.join('\n') : null;
}
