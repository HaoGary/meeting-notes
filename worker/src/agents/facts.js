// 跨網站分析的「事實清單」
// - 從各網站單站 Agent 的結果整理出有依據（真實頁面／截圖）的事實，每條給編號 F1、F2…
// - 功能差距（我方未發現、競品有）另外整理成 M1、M2…，依據為競品頁面
// - Comparison / Optimization / Master Agent 只能引用這些編號；程式再把編號換回頁面依據，
//   因此跨網站結論一定對應到真實擷取的頁面，模型無法自行產生依據
import { FEATURES } from './function.js';
import { SCORE_KEYS } from './uiux.js';
import { isUnverified } from './verify.js';

const cut = (t, n) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };
const SEV_ORDER = { high: 0, medium: 1, low: 2 };

export const DIMENSIONS = [
  ...Object.keys(SCORE_KEYS).map((key) => ({ key, label: { firstImpression: '第一印象', navigation: '導覽', readability: '可讀性', cta: '行動呼籲', trust: '信任感', accessibility: '無障礙' }[key], agent: 'uiux' })),
  { key: 'rwd', label: '響應式', agent: 'rwd' },
];

// 單站結果是否可用（資料不足的結果不納入）
export const usable = (d) => !!d && !d.insufficient;

// 依據：統一成 { siteId, pageId, device }，只保留真實存在、已擷取成功（且有該裝置截圖）的頁面
export function normEvidence(list, pagesById, siteId) {
  const out = []; const seen = new Set();
  for (const e of list || []) {
    const pageId = typeof e === 'string' ? e : e?.pageId;
    const device = typeof e === 'object' ? (e.device || null) : null;
    const p = pagesById.get(pageId);
    if (!p || p.status !== 'done' || (siteId && p.site_id !== siteId)) continue;
    if (device && !p.shots?.[device]) continue;
    const k = `${pageId}|${device}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push({ siteId: p.site_id, pageId, device });
  }
  return out;
}

// 技術檢測門檻（Google 核心網頁指標：良好／需要改善／不佳）；實驗室數據，不是實際使用者數據
export const TECH = { lcp: [2500, 4000], cls: [0.1, 0.25], ttfb: [800, 1800], bytes: 5_000_000 };
const median = (xs) => { const a = xs.filter((x) => x != null).sort((x, y) => x - y); return a.length ? a[Math.floor((a.length - 1) / 2)] : null; };
const sec = (ms) => `${(ms / 1000).toFixed(1)} 秒`;
const sitePages = (s, pagesById) => [...(pagesById?.values?.() || [])].filter((p) => p.site_id === s.id);
// 技術檢測：只列超過門檻的項目（問題），依據為數值最差的頁面
export function techFacts(s, pagesById) {
  const pages = sitePages(s, pagesById).filter((p) => p.status === 'done' && p.meta?.perf);
  if (!pages.length) return [];
  const out = []; const worst = (k) => pages.slice().sort((a, b) => (b.meta.perf[k] ?? -1) - (a.meta.perf[k] ?? -1)).slice(0, 2).map((p) => p.id);
  const n = pages.length; const lab = `（${n} 頁，實驗室數據）`;
  const lcp = median(pages.map((p) => p.meta.perf.lcp));
  if (lcp != null && lcp > TECH.lcp[0]) out.push({ src: 'tech:lcp', area: '效能', kind: 'issue', severity: lcp > TECH.lcp[1] ? 'medium' : 'low', text: `主要內容載入偏慢：最大內容繪製（LCP）中位數 ${sec(lcp)}，超過建議的 2.5 秒${lab}`, evidence: worst('lcp') });
  const cls = Math.max(...pages.map((p) => p.meta.perf.cls ?? 0));
  if (cls > TECH.cls[0]) out.push({ src: 'tech:cls', area: '效能', kind: 'issue', severity: cls > TECH.cls[1] ? 'medium' : 'low', text: `版面載入時會跳動：版面位移（CLS）最高 ${cls}，超過建議的 0.1${lab}`, evidence: worst('cls') });
  const ttfb = median(pages.map((p) => p.meta.perf.ttfb));
  if (ttfb != null && ttfb > TECH.ttfb[1]) out.push({ src: 'tech:ttfb', area: '效能', kind: 'issue', severity: 'low', text: `伺服器回應偏慢：首位元組時間中位數 ${sec(ttfb)}${lab}`, evidence: worst('ttfb') });
  const heavy = pages.filter((p) => (p.meta.perf.bytes || 0) > TECH.bytes);
  if (heavy.length) out.push({ src: 'tech:bytes', area: '效能', kind: 'issue', severity: 'low', text: `頁面檔案偏大：${heavy.length} 頁傳輸量超過 5 MB${lab}`, evidence: heavy.slice(0, 2).map((p) => p.id) });
  const errs = pages.filter((p) => (p.meta.perf.jsErrors || 0) > 0);
  if (errs.length) out.push({ src: 'tech:js', area: '效能', kind: 'issue', severity: 'low', text: `${errs.length} 頁有 JavaScript 錯誤（瀏覽器主控台）${lab}`, evidence: errs.slice(0, 2).map((p) => p.id) });
  return out;
}
// 任務走查：搜尋 → 結果頁 → 第一筆詳情（擷取時設定測試關鍵字才會有）
const PRICE = /NT\$|＄|\$\s?\d|\d[\d,]*\s*元|起價|售價|團費/; const DATE = /\d{1,2}\/\d{1,2}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|出發日|出團/; const CTA = /報名|立即訂|預訂|訂購|購買|加入購物車|我要訂/;
export function walkFacts(s, pagesById) {
  const all = sitePages(s, pagesById);
  const res = all.find((p) => p.status === 'done' && p.meta?.walk); if (!res) return [];
  const w = res.meta.walk; const norm = (u) => String(u || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
  const detail = w.detailUrl ? all.find((p) => p.status === 'done' && norm(p.url) === norm(w.detailUrl)) : null;
  const t = res.text_excerpt || ''; const d = detail?.text_excerpt || '';
  const has = (re, x) => (re.test(x) ? '有' : '未見');
  const parts = [`首頁搜尋「${w.keyword}」`, `結果頁（${w.resultLinks ? `${w.resultLinks} 個商品連結` : '未偵測到商品連結'}；價格${has(PRICE, t)}、日期${has(DATE, t)}）`];
  if (detail) parts.push(`第一筆詳情（價格${has(PRICE, d)}、報名或預訂按鈕${has(CTA, d)}）`);
  else if (w.detailUrl) parts.push('第一筆詳情不在這次的頁面中');
  return [{ src: 'walk:search', area: '功能', kind: 'finding', text: `任務走查：${parts.join(' → ')}，共 ${parts.length} 步`, evidence: [res.id, ...(detail ? [detail.id] : [])] }];
}

// 技術檢測摘要（畫面表格用）：各站頁數、LCP 中位數、CLS 最高、首位元組中位數、傳輸量中位數、有 JavaScript 錯誤的頁數
export function techSummary(sites, pagesById) {
  const out = {};
  for (const s of sites) {
    const pages = sitePages(s, pagesById).filter((p) => p.status === 'done' && p.meta?.perf);
    if (!pages.length) continue;
    const v = (k) => pages.map((p) => p.meta.perf[k]);
    out[s.id] = { pages: pages.length, lcp: median(v('lcp')), cls: Math.max(...v('cls').map((x) => x ?? 0)), ttfb: median(v('ttfb')), bytes: median(v('bytes')), jsErrorPages: pages.filter((p) => (p.meta.perf.jsErrors || 0) > 0).length };
  }
  return Object.keys(out).length ? out : null;
}

/**
 * sites: [{ id, name, is_own }]
 * results: { [agent]: { [siteId]: data } }（單站 Agent 結果）
 * 回傳 { facts, factById, scores, matrix, siteKeys }
 */
export function buildFacts({ sites, results, pagesById, perSiteLimit = 36 }) {
  const facts = [];
  const unverified = {}; // 各網站的未驗證項目（不進事實清單，不能支持優缺點與建議）
  const siteKeys = Object.fromEntries(sites.map((s, i) => [s.id, `S${i + 1}`]));
  for (const s of sites) {
    const list = [];
    const unv = (unverified[s.id] = []);
    const push = (f) => {
      if (f.kind !== 'feature' && isUnverified(f.text)) { unv.push(f.text.replace(/^流程「[^」]+」卡關點：/, '')); return; }
      const evidence = normEvidence(f.evidence, pagesById, s.id); if (evidence.length) list.push({ ...f, siteId: s.id, evidence });
    };
    const ux = results.uiux?.[s.id]; const rwd = results.rwd?.[s.id]; const fn = results.function?.[s.id]; const rs = results.research?.[s.id];
    if (usable(ux)) {
      (ux.issues || []).forEach((x, i) => push({ src: `uiux:issue:${i}`, area: 'UI/UX', kind: 'issue', severity: x.severity, heuristic: x.heuristic || null, text: cut(`${x.title}：${x.detail || ''}`, 170), evidence: x.evidence }));
      (ux.strengths || []).forEach((x, i) => push({ src: `uiux:strength:${i}`, area: 'UI/UX', kind: 'strength', text: cut(x.text ?? x, 140), evidence: x.evidence }));
    }
    if (usable(rwd)) {
      (rwd.issues || []).forEach((x, i) => push({ src: `rwd:issue:${i}`, area: '響應式', kind: 'issue', severity: x.severity, text: cut(`${x.title}：${x.detail || ''}`, 170), evidence: x.evidence }));
      (rwd.strengths || []).forEach((x, i) => push({ src: `rwd:strength:${i}`, area: '響應式', kind: 'strength', text: cut(x.text ?? x, 140), evidence: x.evidence }));
    }
    if (usable(fn)) {
      (fn.flows || []).forEach((fl) => (fl.unverified || []).forEach((t) => unv.push(`${fl.name}：${t}`)));
      (fn.unverified || []).forEach((t) => unv.push(t));
      (fn.flows || []).forEach((fl, a) => (fl.frictions || []).forEach((fr, b) => push({ src: `function:friction:${a}:${b}`, area: '功能', kind: 'issue', severity: 'medium', text: cut(`流程「${fl.name}」卡關點：${fr}`, 170), evidence: fl.evidence })));
      (fn.forms || []).forEach((f, a) => (f.issues || []).forEach((i, b) => push({ src: `function:form:${a}:${b}`, area: '功能', kind: 'issue', severity: 'low', text: cut(`表單「${f.name}」（${f.fields} 欄、必填 ${f.required}）：${i}`, 170), evidence: [f.pageId] })));
      for (const f of fn.features || []) if (f.value !== 'not_found') push({ src: `function:feature:${f.name}`, area: '功能', kind: 'feature', text: cut(`${f.name}（${f.value === 'yes' ? '有' : '部分'}）：${f.detail || ''}`, 120), evidence: f.evidence, feature: f.name });
    }
    if (usable(rs)) (rs.findings || []).forEach((x, i) => push({ src: `research:finding:${i}`, area: '架構', kind: 'finding', text: cut(`${x.title}：${x.detail || ''}`, 170), evidence: x.evidence }));
    // 技術檢測與任務走查（擷取時記錄在頁面資料，程式整理，不經 AI）
    for (const f of [...techFacts(s, pagesById), ...walkFacts(s, pagesById)]) push(f);
    // 每站上限：問題（依嚴重度）→ 優點 → 發現 → 功能
    const rank = (f) => (f.kind === 'issue' ? SEV_ORDER[f.severity] ?? 2 : f.kind === 'strength' ? 3 : f.kind === 'finding' ? 4 : 5);
    facts.push(...list.sort((a, b) => rank(a) - rank(b)).slice(0, perSiteLimit));
  }
  facts.forEach((f, i) => { f.id = `F${i + 1}`; });

  // 分數表（程式彙整，不經 AI）
  const scores = DIMENSIONS.map((d) => ({
    key: d.key, label: d.label,
    scores: Object.fromEntries(sites.map((s) => {
      const r = results[d.agent]?.[s.id];
      const v = !usable(r) ? null : d.agent === 'rwd' ? r.score : r.scores?.[d.key];
      return [s.id, Number.isInteger(v) ? v : null];
    })),
  })).filter((d) => Object.values(d.scores).some((v) => v !== null));

  // 功能矩陣（程式彙整）：yes / partial / not_found；沒有分析結果填 null
  const matrix = FEATURES.map(([feature, group]) => ({
    group, feature,
    values: Object.fromEntries(sites.map((s) => {
      const r = results.function?.[s.id];
      return [s.id, usable(r) ? (r.features?.find((f) => f.name === feature)?.value || null) : null];
    })),
  })).filter((m) => Object.values(m.values).some((v) => v !== null));

  // 功能差距：我方未發現、競品有（依據為競品頁面）
  const own = sites.find((s) => s.is_own);
  if (own) {
    let n = 0;
    for (const m of matrix) {
      if (m.values[own.id] !== 'not_found') continue;
      const holders = facts.filter((f) => f.kind === 'feature' && f.feature === m.feature && f.siteId !== own.id && m.values[f.siteId] === 'yes');
      if (!holders.length) continue;
      facts.push({ id: `M${++n}`, area: '功能', kind: 'gap', siteId: own.id, feature: m.feature,
        text: `我方擷取頁面中未發現「${m.feature}」，${holders.map((h) => sites.find((s) => s.id === h.siteId)?.name).join('、')} 有提供`,
        evidence: holders.flatMap((h) => h.evidence).slice(0, 3) });
    }
  }
  for (const k of Object.keys(unverified)) unverified[k] = [...new Set(unverified[k])].slice(0, 8);
  return { facts, factById: new Map(facts.map((f) => [f.id, f])), scores, matrix, siteKeys, own, unverified, tech: techSummary(sites, pagesById) };
}

// 判斷方法（由事實來源決定）：啟發式評估、任務流程、功能完整性、競品差距、響應式檢查、網站架構
export function methodOf(f) {
  if (f.kind === 'gap') return '競品差距';
  const src = String(f.src || '');
  if (src.startsWith('uiux:')) return f.heuristic ? `啟發式評估（${f.heuristic}）` : '啟發式評估';
  if (src.startsWith('rwd:')) return '響應式檢查';
  if (src.startsWith('function:friction')) return '任務流程';
  if (src.startsWith('function:form')) return '功能完整性（表單）';
  if (src.startsWith('function:feature')) return '功能完整性';
  if (src.startsWith('research:')) return '網站架構';
  if (src.startsWith('tech:')) return '技術檢測（實驗室數據）';
  if (src.startsWith('walk:')) return '任務走查';
  return '網站內容';
}

// 事實清單文字（給模型）
export function factsText(facts, sites, { kinds } = {}) {
  const name = (id) => sites.find((s) => s.id === id)?.name || '';
  const sevText = { high: '高', medium: '中', low: '低' };
  return facts.filter((f) => !kinds || kinds.includes(f.kind))
    .map((f) => `${f.id}｜${name(f.siteId)}｜${f.area}｜${{ issue: `問題（${sevText[f.severity] || '低'}）`, strength: '優點', finding: '觀察', feature: '功能', gap: '功能差距' }[f.kind]}｜${f.text}`).join('\n');
}

// 模型引用的編號 → 依據；回傳 { evidence, valid, sites }
export function resolveFacts(ids, factById) {
  const valid = [...new Set((ids || []).map((x) => String(x).trim().toUpperCase()))].filter((id) => factById.has(id));
  const evidence = []; const seen = new Set();
  for (const id of valid) for (const e of factById.get(id).evidence) { const k = `${e.pageId}|${e.device}`; if (!seen.has(k)) { seen.add(k); evidence.push(e); } }
  return { evidence: evidence.slice(0, 6), valid, siteIds: [...new Set(valid.map((id) => factById.get(id).siteId))] };
}

// 文字中殘留的事實編號（F12、M3、S2）移除
export const stripFactIds = (t) => String(t || '')
  .replace(/[（(]\s*(?:見|參見|依據|事實)?\s*[FMS]\d{1,3}(?:\s*[、,，/／及和與]\s*[FMS]\d{1,3})*\s*[)）]/g, '')
  .replace(/(?<![A-Za-z0-9])[FM]\d{1,3}(?![A-Za-z0-9])/g, '').replace(/\s{2,}/g, ' ').replace(/\s+([，。、；：])/g, '$1').trim();
