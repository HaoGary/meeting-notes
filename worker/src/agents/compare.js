// Competitor Comparison Agent：跨網站比較
// - 分數表、功能矩陣由程式從單站結果彙整（不經 AI）
// - AI 只撰寫比較摘要、關鍵差異、各站優勢／弱點，且每一點都要引用事實編號；沒有有效引用的內容會被剔除
import { z } from 'zod';
import { cleanText, dedupeGaps } from './common.js';
import { estimateTextTokens } from './context.js';
import { factsText, resolveFacts, stripFactIds } from './facts.js';

const Point = z.object({ text: z.string().describe('一句話，寫網站名稱，不寫編號'), facts: z.array(z.string()).describe('支持這一點的事實編號，例如 ["F3","F12"]，至少 1 個') });

export function compareSchema(siteKeys) {
  return z.object({
    summary: z.string().describe('跨網站比較摘要，3–5 句；直接寫網站名稱'),
    highlights: z.array(z.object({ title: z.string(), detail: z.string(), facts: z.array(z.string()).describe('至少 2 個，且來自不同網站') })).describe('網站之間最關鍵的差異，2–6 條'),
    perSite: z.array(z.object({ site: z.enum(siteKeys), strengths: z.array(Point).describe('1–4 條'), weaknesses: z.array(Point).describe('1–4 條') })).describe('每個網站一筆'),
    dataGaps: z.array(z.string()),
  });
}

const INSTRUCTIONS = `你是競品分析顧問，根據各網站的分析事實進行跨網站比較。
共通規則（必須遵守）：
- 只能使用輸入的「事實清單」「分數表」「功能矩陣」，不可依據你對品牌的既有印象，也不可推測看不到的內容（流量、轉換率、營收、載入速度）。
- 每一個優勢、弱點、關鍵差異都必須在 facts 引用事實編號；沒有事實支持的內容不要寫。
- 文字中直接寫網站名稱，不要寫事實編號或網站代號（S1、F3 之類）。
- 分數是 AI 依截圖判讀的結果，差距 5 分以內視為相近，不要誇大。
- 功能矩陣的 not_found 代表「擷取頁面中未發現」，不可寫成「沒有」。
- 標示為我方的網站，比較時以「我方」稱呼並放在比較的核心。
- 無法比較的項目（例如某站資料不足）寫進 dataGaps，最多 5 條。
- 一律使用繁體中文。`;

export function buildCompareSpec({ project, sites, facts: F, pagesById, model, maxOutputTokens = 8000, statuses = [] }) {
  const base = { agent: 'compare', siteId: null, model, maxOutputTokens, instructions: INSTRUCTIONS, evidenceFields: [], pagesById, reasoningEffort: 'low' };
  const analyzed = sites.filter((s) => F.facts.some((f) => f.siteId === s.id));
  if (analyzed.length < 2) return { ...base, schema: compareSchema(['S1']), insufficient: '有分析結果的網站少於 2 個，無法比較' };
  const keys = sites.map((s) => F.siteKeys[s.id]);
  const name = (id) => sites.find((s) => s.id === id)?.name;
  const fmtVal = { yes: '有', partial: '部分', not_found: '未發現' };
  const text = [
    `專案：${project.name}`,
    `網站：${sites.map((s) => `${F.siteKeys[s.id]}＝${s.name}${s.is_own ? '（我方）' : ''}`).join('、')}`,
    statuses.length ? `資料不足或未完成的分析：${statuses.join('；')}` : null,
    `分數表（0–100，空白＝無資料）：\n${F.scores.map((d) => `${d.label}：${sites.map((s) => `${s.name} ${d.scores[s.id] ?? '—'}`).join('｜')}`).join('\n') || '無'}`,
    `功能矩陣：\n${F.matrix.map((m) => `${m.feature}：${sites.map((s) => `${s.name} ${fmtVal[m.values[s.id]] || '—'}`).join('｜')}`).join('\n') || '無'}`,
    `事實清單（編號｜網站｜面向｜類型｜內容）：\n${factsText(F.facts, sites)}`,
  ].filter(Boolean).join('\n\n');
  const clean = (t) => stripFactIds(cleanText(t, pagesById));
  return {
    ...base, schema: compareSchema(keys), input: [{ role: 'user', content: [{ type: 'input_text', text }] }],
    estInputTokens: estimateTextTokens(INSTRUCTIONS + text) + 200, meta: { facts: F.facts.length, tiles: 0, pages: [] },
    postProcess: (o) => {
      let dropped = 0;
      const point = (p) => { const r = resolveFacts(p.facts, F.factById); if (!r.valid.length) { dropped++; return null; } return { text: clean(p.text), evidence: r.evidence }; };
      const keyToId = Object.fromEntries(Object.entries(F.siteKeys).map(([id, k]) => [k, id]));
      const perSite = {};
      for (const ps of o.perSite || []) {
        const id = keyToId[ps.site]; if (!id) continue;
        // 優勢／弱點只能引用該網站自己的事實（功能差距 M 編號除外）
        const own = (p) => { const r = point(p); if (!r) return null; if (!r.evidence.some((e) => e.siteId === id)) { dropped++; return null; } return r; };
        perSite[id] = { strengths: (ps.strengths || []).map(own).filter(Boolean), weaknesses: (ps.weaknesses || []).map(own).filter(Boolean) };
      }
      const highlights = (o.highlights || []).map((h) => { const r = resolveFacts(h.facts, F.factById); if (!r.valid.length) { dropped++; return null; } return { title: clean(h.title), detail: clean(h.detail), evidence: r.evidence, sites: r.siteIds.map(name) }; }).filter(Boolean);
      return {
        summary: clean(o.summary), highlights, perSite,
        dimensions: F.scores, matrix: F.matrix,
        dataGaps: dedupeGaps((o.dataGaps || []).map(clean)), _dropped: dropped,
      };
    },
  };
}
