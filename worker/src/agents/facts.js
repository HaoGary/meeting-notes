// 跨網站分析的「事實清單」
// - 從各網站單站 Agent 的結果整理出有依據（真實頁面／截圖）的事實，每條給編號 F1、F2…
// - 功能差距（我方未發現、競品有）另外整理成 M1、M2…，依據為競品頁面
// - Comparison / Optimization / Master Agent 只能引用這些編號；程式再把編號換回頁面依據，
//   因此跨網站結論一定對應到真實擷取的頁面，模型無法自行產生依據
import { FEATURES } from './function.js';
import { SCORE_KEYS } from './uiux.js';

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

/**
 * sites: [{ id, name, is_own }]
 * results: { [agent]: { [siteId]: data } }（單站 Agent 結果）
 * 回傳 { facts, factById, scores, matrix, siteKeys }
 */
export function buildFacts({ sites, results, pagesById, perSiteLimit = 36 }) {
  const facts = [];
  const siteKeys = Object.fromEntries(sites.map((s, i) => [s.id, `S${i + 1}`]));
  for (const s of sites) {
    const list = [];
    const push = (f) => { const evidence = normEvidence(f.evidence, pagesById, s.id); if (evidence.length) list.push({ ...f, siteId: s.id, evidence }); };
    const ux = results.uiux?.[s.id]; const rwd = results.rwd?.[s.id]; const fn = results.function?.[s.id]; const rs = results.research?.[s.id]; const ds = results.design?.[s.id];
    if (usable(ux)) {
      for (const x of ux.issues || []) push({ area: 'UI/UX', kind: 'issue', severity: x.severity, text: cut(`${x.title}：${x.detail || ''}`, 170), evidence: x.evidence });
      for (const x of ux.strengths || []) push({ area: 'UI/UX', kind: 'strength', text: cut(x.text ?? x, 140), evidence: x.evidence });
    }
    if (usable(rwd)) {
      for (const x of rwd.issues || []) push({ area: '響應式', kind: 'issue', severity: x.severity, text: cut(`${x.title}：${x.detail || ''}`, 170), evidence: x.evidence });
      for (const x of rwd.strengths || []) push({ area: '響應式', kind: 'strength', text: cut(x.text ?? x, 140), evidence: x.evidence });
    }
    if (usable(fn)) {
      for (const fl of fn.flows || []) for (const fr of fl.frictions || []) push({ area: '功能', kind: 'issue', severity: 'medium', text: cut(`流程「${fl.name}」卡關點：${fr}`, 170), evidence: fl.evidence });
      for (const f of fn.forms || []) for (const i of f.issues || []) push({ area: '功能', kind: 'issue', severity: 'low', text: cut(`表單「${f.name}」（${f.fields} 欄、必填 ${f.required}）：${i}`, 170), evidence: [f.pageId] });
      for (const f of fn.features || []) if (f.value !== 'not_found') push({ area: '功能', kind: 'feature', text: cut(`${f.name}（${f.value === 'yes' ? '有' : '部分'}）：${f.detail || ''}`, 120), evidence: f.evidence, feature: f.name });
    }
    if (usable(rs)) for (const x of rs.findings || []) push({ area: '架構', kind: 'finding', text: cut(`${x.title}：${x.detail || ''}`, 170), evidence: x.evidence });
    if (usable(ds)) {
      const samplePages = [...(ds.components?.buttons || []), ...(ds.components?.inputs || []), ...(ds.components?.cards || [])].map((x) => x.pageId).filter(Boolean).slice(0, 2);
      for (const o of ds.observations || []) push({ area: 'Design System', kind: 'finding', text: cut(`設計量測：${o}`, 160), evidence: samplePages });
    }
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
  return { facts, factById: new Map(facts.map((f) => [f.id, f])), scores, matrix, siteKeys, own };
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
