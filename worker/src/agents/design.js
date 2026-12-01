// Design System Agent：色彩、字體、字級、間距、圓角、按鈕／卡片／輸入框
// 所有數值（色碼、px、字重、行高）都來自擷取時的「計算後樣式」統計，由程式彙整；
// AI 只負責「命名角色」（從量測清單中以編號挑選）與撰寫觀察，不能自行產生色碼或數值
import { z } from 'zod';
import { COMMON_RULES, cleanDeep, dedupeGaps, knownGapsText } from './common.js';
import { estimateTextTokens } from './context.js';
import { sampleGaps, sufficiency } from './evidence.js';

const ROLES = ['主色', '強調色', '文字', '次要文字', '背景', '區塊背景', '框線', '連結', '狀態色', '其他'];
export const DesignSchema = z.object({
  colorRoles: z.array(z.object({ index: z.number().int().describe('色彩清單的編號'), role: z.enum(ROLES) })).describe('為色彩清單中重要的顏色命名角色（6–10 個）'),
  typeScale: z.array(z.object({ index: z.number().int().describe('字級清單的編號'), token: z.enum(['Display', 'H1', 'H2', 'H3', 'H4', 'Body', 'Small', 'Caption']) })).describe('從字級清單挑選代表性的層級（4–7 個）'),
  buttonVariants: z.array(z.object({ index: z.number().int().describe('按鈕樣本編號'), variant: z.enum(['主要', '次要', '文字', '其他']) })),
  observations: z.array(z.string()).describe('對設計規範一致性的觀察，例如字級種類過多、按鈕圓角不一致，2–6 條；只能依據提供的數值'),
  notes: z.string().describe('整體風格摘要，2–3 句'),
  dataGaps: z.array(z.string()),
});

const INSTRUCTIONS = `你是設計系統分析師。輸入是程式從網站多個頁面量測到的「計算後樣式」統計（已依出現次數排序）。
${COMMON_RULES}
- 只能用編號（index）挑選清單中的項目，不可自行產生色碼、px 或字重。
- 色彩角色依使用次數與用途推斷：文字色多為深色且出現在文字；背景色出現在背景；主色常見於按鈕與標題。
- observations 只能根據提供的數值（例如：量到 9 種不同字級、按鈕圓角有 4px 與 20px 兩種）；描述時寫實際數值或色碼，不要提到清單編號（index）。
- 圓角 999 代表膠囊形（完全圓角）。`;

const add = (m, k, n) => { if (k) m.set(k, (m.get(k) || 0) + n); };
const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);

// 字型名稱：大小寫合併；系統字體堆疊標示為「系統字體」
const SYSTEM_FONT = /^(-apple-system|blinkmacsystemfont|system-ui|ui-sans-serif|segoe ui|sans-serif|serif|-webkit-body)$/i;
export const fontLabel = (name) => (SYSTEM_FONT.test(name.trim()) ? `系統字體（${name.trim()}）` : name.trim());
// 圓角 ≥ 100px 一律視為膠囊形（常見寫法 999px、9999px、50vh 換算值）
export const PILL = 999;
const radiusOf = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 100 ? PILL : n; };
// 按鈕樣本：排除沒有文字、只有符號（× › 等）、過小的元素
export const isRealButton = (b) => { const t = String(b.text || '').trim(); return t.length >= 2 && /[\p{L}\p{N}]/u.test(t) && !(Number(b.height) > 0 && Number(b.height) < 20); };
// 觀察文字不得提到清單編號
export const stripIndexRefs = (t) => String(t || '').replace(/[（(]?\s*(索引|編號|index)\s*[:：#]?\s*\d+(\s*[、,，與和]\s*\d+)*\s*[)）]?/gi, '').replace(/\s{2,}/g, ' ').trim();

// 彙整多頁樣式統計
export function aggregateStyles(pages) {
  const text = new Map(); const bg = new Map(); const border = new Map(); const fonts = new Map(); const sizes = new Map(); const radius = new Map(); const spacing = new Map();
  const buttons = []; const inputs = []; const cards = []; const fontNames = new Map();
  const seen = new Set();
  for (const p of pages) {
    const s = p.style; if (!s) continue;
    for (const c of s.colors || []) add(text, c.value, c.count);
    for (const c of s.backgrounds || []) add(bg, c.value, c.count);
    for (const c of s.borders || []) add(border, c.value, c.count);
    for (const f of s.fonts || []) { const k = String(f.value || '').trim(); if (k) { const lk = k.toLowerCase(); if (!fontNames.has(lk)) fontNames.set(lk, k); add(fonts, lk, f.count); } }
    for (const z2 of s.sizes || []) add(sizes, z2.value, z2.count);
    for (const r of s.radius || []) add(radius, radiusOf(r.value), r.count);
    for (const r of s.spacing || []) add(spacing, r.value, r.count);
    const pushUnique = (arr, list, kind) => { for (const b of list || []) { const k = `${kind}|${b.bg}|${b.color}|${b.radius}|${b.border}|${b.fontSize}`; if (!seen.has(k) && arr.length < 8) { seen.add(k); arr.push({ ...b, pageId: p.id }); } } };
    pushUnique(buttons, (s.buttons || []).filter(isRealButton).map((b) => ({ ...b, radius: radiusOf(parseFloat(b.radius)) === PILL ? PILL : b.radius })), 'b'); pushUnique(inputs, s.inputs, 'i'); pushUnique(cards, s.cards, 'c');
  }
  const colorMap = new Map();
  for (const [hex, n] of text) add(colorMap, hex, n);
  for (const [hex, n] of bg) add(colorMap, hex, n);
  for (const [hex, n] of border) add(colorMap, hex, n);
  const colors = top(colorMap, 16).map(([hex, usage]) => ({ hex, usage, asText: text.get(hex) || 0, asBackground: bg.get(hex) || 0, asBorder: border.get(hex) || 0 }));
  // 字級：依 px 分組，字重與行高取該字級最常見的組合
  const bySize = new Map();
  for (const [k, usage] of sizes) {
    const [size, weight, lh] = k.split('|'); const px = Number(size); if (!Number.isFinite(px) || px <= 0) continue;
    const g = bySize.get(px) || { size: px, usage: 0, best: null };
    g.usage += usage; if (!g.best || usage > g.best.usage) g.best = { weight: Number(weight) || 400, lineHeight: Number(lh) || null, usage };
    bySize.set(px, g);
  }
  const sizeList = [...bySize.values()].sort((a, b) => b.usage - a.usage).slice(0, 14)
    .map((g) => ({ size: g.size, weight: g.best.weight, lineHeight: g.best.lineHeight, usage: g.usage })).sort((a, b) => b.size - a.size);
  return {
    colors, sizes: sizeList,
    families: top(fonts, 5).map(([k, usage]) => ({ name: fontLabel(fontNames.get(k) || k), usage })),
    radius: top(radius, 8).map(([v]) => Number(v)).sort((a, b) => a - b),
    spacing: top(spacing, 12).map(([v]) => Number(v)).sort((a, b) => a - b),
    buttons, inputs, cards,
    distinctSizes: bySize.size, distinctCombos: sizes.size, distinctRadius: radius.size,
  };
}

export async function buildDesignSpec({ site, pages, devices, model, maxOutputTokens = 3000 }) {
  const sitePages = pages.filter((p) => p.site_id === site.id);
  const pagesById = new Map(sitePages.map((p) => [p.id, p]));
  const base = { agent: 'design', siteId: site.id, model, maxOutputTokens, schema: DesignSchema, instructions: INSTRUCTIONS, evidenceFields: [], pagesById };
  const insufficient = sufficiency('design', sitePages, { devices });
  if (insufficient) return { ...base, insufficient };
  const done = sitePages.filter((p) => p.status === 'done' && p.style);
  const agg = aggregateStyles(done);
  const gaps = sampleGaps(sitePages);
  if (!agg.buttons.length) gaps.push('沒有量測到按鈕樣式');
  const text = [`網站：${site.name}（${site.origin}），量測 ${done.length} 頁`, knownGapsText(gaps),
    `色彩清單（index：色碼｜總次數｜文字／背景／框線次數）：\n${agg.colors.map((c, i) => `${i}：${c.hex}｜${c.usage}｜${c.asText}/${c.asBackground}/${c.asBorder}`).join('\n')}`,
    `字型：${agg.families.map((f) => `${f.name}（${f.usage}）`).join('、')}`,
    `字級清單（index：px｜字重｜行高倍數｜次數）：\n${agg.sizes.map((z2, i) => `${i}：${z2.size}｜${z2.weight}｜${z2.lineHeight ?? '-'}｜${z2.usage}`).join('\n')}`,
    `不同字級（px）數：${agg.distinctSizes}（含字重／行高的組合 ${agg.distinctCombos} 種）；不同圓角數：${agg.distinctRadius}；常見圓角 px：${agg.radius.map((r) => (r === PILL ? '膠囊形' : r)).join('、')}；常見間距 px：${agg.spacing.join('、')}`,
    `按鈕樣本（index：文字｜背景｜文字色｜框線｜圓角｜高度｜內距 上下×左右｜字級）：\n${agg.buttons.map((b, i) => `${i}：${b.text || '-'}｜${b.bg || '透明'}｜${b.color}｜${b.border || '無'}｜${b.radius}｜${b.height}｜${b.paddingY}×${b.paddingX}｜${b.fontSize}`).join('\n') || '無'}`,
    `輸入框樣本：${agg.inputs.map((x) => `高 ${x.height}｜框線 ${x.border || '無'}｜圓角 ${x.radius}`).join('；') || '無'}`,
    `卡片樣本：${agg.cards.map((x) => `背景 ${x.bg || '透明'}｜框線 ${x.border || '無'}｜圓角 ${x.radius}｜陰影 ${x.shadow ? '有' : '無'}`).join('；') || '無'}`,
  ].join('\n\n');
  return {
    ...base, input: [{ role: 'user', content: [{ type: 'input_text', text }] }], estInputTokens: estimateTextTokens(INSTRUCTIONS + text) + 100, gaps,
    meta: { pages: done.map((p) => p.id), tiles: 0 },
    postProcess: (out) => {
      const o = cleanDeep(out, pagesById);
      let dropped = 0;
      const pick = (list, idx) => { if (Number.isInteger(idx) && list[idx]) return list[idx]; dropped++; return null; };
      // 色彩：依角色＋量測值輸出；沒有被命名的量測色補在後面（角色「其他」），確保不遺漏主要顏色
      const named = new Map();
      for (const r of o.colorRoles) { const c = pick(agg.colors, r.index); if (c && !named.has(c.hex)) named.set(c.hex, r.role); }
      const colors = agg.colors.slice(0, 12).map((c) => ({ hex: c.hex, role: named.get(c.hex) || '其他', usage: c.usage }))
        .sort((a, b) => (a.role === '其他') - (b.role === '其他') || b.usage - a.usage);
      const scale = o.typeScale.map((t) => { const s2 = pick(agg.sizes, t.index); return s2 && { token: t.token, size: s2.size, weight: s2.weight, lineHeight: s2.lineHeight }; }).filter(Boolean)
        .sort((a, b) => b.size - a.size);
      const variantOf = new Map(o.buttonVariants.map((b) => [b.index, b.variant]));
      const buttons = agg.buttons.slice(0, 4).map((b, i) => ({ variant: variantOf.get(i) || '其他', bg: b.bg || 'transparent', color: b.color, border: b.border, radius: b.radius, paddingY: b.paddingY, paddingX: b.paddingX, fontSize: b.fontSize, height: b.height, text: b.text, pageId: b.pageId }));
      return {
        colors, typography: { families: agg.families.map((f) => ({ name: f.name, usage: `${f.usage} 個文字元素` })), scale },
        spacing: agg.spacing, radius: agg.radius,
        components: {
          buttons, inputs: agg.inputs.slice(0, 2).map((x) => ({ height: x.height, border: x.border, radius: x.radius, bg: x.bg || '#ffffff', pageId: x.pageId })),
          cards: agg.cards.slice(0, 2).map((x) => ({ bg: x.bg || '#ffffff', border: x.border, radius: x.radius, shadow: x.shadow, padding: x.paddingY, pageId: x.pageId })),
        },
        observations: o.observations.map(stripIndexRefs).filter(Boolean), notes: `${o.notes} 色彩與尺寸數值皆取自 ${done.length} 頁的計算後樣式量測。`,
        measured: { distinctSizes: agg.distinctSizes, distinctRadius: agg.distinctRadius, pages: done.length },
        dataGaps: dedupeGaps(o.dataGaps, gaps), _dropped: dropped,
      };
    },
  };
}
