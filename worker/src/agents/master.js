// Master Agent：統籌與報告摘要
// - 任務分配與執行順序由程式控制（analyze.js），不交給模型決定，費用與流程可預期
// - 模型只根據比較結果與優化建議撰寫報告的結論摘要；分析限制（資料不足、失敗、預算停止）由程式整理後附加
import { z } from 'zod';
import { briefText, cleanText } from './common.js';
import { estimateTextTokens } from './context.js';
import { stripFactIds } from './facts.js';

export const MasterSchema = z.object({
  summary: z.string().describe('整體分析摘要，1–3 句、120 字以內：整體差異與最優先的改善方向'),
  keyPoints: z.array(z.string()).describe('最多 3 條重點，每條 30 字以內的短句；不要重複摘要內容'),
});

const INSTRUCTIONS = `你是競品分析專案負責人，根據各 Agent 的分析結果撰寫報告開頭的結論摘要。
規則（必須遵守）：
- 只能重述輸入中的比較結果與改善建議，不可加入新的發現、數字或對品牌的既有印象。
- 這是給主管看的第一段文字：先講結論，不要背景說明，不要逐站複述細節。
- 有我方網站時，以「我方」的角度撰寫；沒有標示我方網站（市場研究）時，不可出現「我方」，改寫成各網站或業界的做法。
- 輸入列出的分析限制要在摘要中簡短提到（例如某站資料不足、某分析未完成）；沒有分析限制時不要提到限制。
- 不要寫事實編號、pageId 或網站代號。一律使用繁體中文。`;

export function buildMasterSpec({ project, sites, pages, compare, optimize, limitations, pagesById, model, maxOutputTokens = 3000 }) {
  const base = { agent: 'master', siteId: null, model, maxOutputTokens, schema: MasterSchema, instructions: INSTRUCTIONS, evidenceFields: [], pagesById, reasoningEffort: 'low' };
  if (!compare && !optimize?.items?.length) return { ...base, insufficient: '比較與優化建議都沒有完成，無法撰寫結論' };
  const done = pages.filter((p) => p.status === 'done');
  const text = [
    `專案：${project.name}`,
    briefText(project),
    `範圍：${sites.length} 個網站（${sites.map((s) => `${s.name}${s.is_own ? '・我方' : ''}`).join('、')}），共擷取 ${done.length} 頁`,
    compare ? `比較摘要：${compare.summary}\n關鍵差異：\n${(compare.highlights || []).map((h) => `- ${h.title}：${h.detail}`).join('\n') || '無'}` : '比較：未完成',
    optimize?.items?.length ? `改善建議：\n${optimize.items.map((x) => `- ${x.priority}｜${x.area}｜${x.title}：${x.problem}`).join('\n')}` : '改善建議：未完成',
    `分析限制：${limitations.length ? limitations.join('；') : '無'}`,
  ].filter(Boolean).join('\n\n');
  const clean = (t) => stripFactIds(cleanText(t, pagesById));
  return {
    ...base, input: [{ role: 'user', content: [{ type: 'input_text', text }] }], estInputTokens: estimateTextTokens(INSTRUCTIONS + text) + 100, meta: { tiles: 0, pages: [] },
    postProcess: (o) => ({ summary: clean(o.summary).replace(/[；;，,]?\s*(本次)?分析限制(為|：)?\s*無[。.]?$/, '。').replace(/。。$/, '。'), keyPoints: (o.keyPoints || []).map(clean).filter(Boolean).slice(0, 3), limitations }),
  };
}
