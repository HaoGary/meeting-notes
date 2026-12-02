// Optimization Agent：改善建議與優先級（P0／P1／P2）
// - 有標示我方網站：以我方為改善對象；每條建議至少引用 1 個我方事實（或功能差距 M 編號），參考競品做法時引用競品事實
// - 沒有我方網站：整理各競品值得參考的做法
// - 依據由事實編號換算，沒有有效依據的建議會被剔除
import { z } from 'zod';
import { cleanText, dedupeGaps } from './common.js';
import { estimateTextTokens } from './context.js';
import { factsText, resolveFacts, stripFactIds } from './facts.js';

export const AREAS = ['UI/UX', '功能', '響應式', '架構', '信任', '內容'];
export const OptimizeSchema = z.object({
  items: z.array(z.object({
    priority: z.enum(['P0', 'P1', 'P2']),
    area: z.enum(AREAS),
    title: z.string().describe('建議標題，動詞開頭，18 字內'),
    problem: z.string().describe('目前的問題，一句話、40 字以內'),
    solution: z.string().describe('具體改善方案，40 字以內；參考競品時寫出是哪個網站的什麼做法'),
    benefit: z.string().describe('預期效益，一句話、30 字以內（定性描述，不可寫百分比或金額）'),
    cost: z.enum(['低', '中', '高']).describe('開發成本'),
    facts: z.array(z.string()).describe('支持此建議的事實編號，至少 1 個'),
  })).describe('3–8 條，依優先級排序；相同或相似的建議合併成一條'),
  dataGaps: z.array(z.string()),
});

const RULES = `共通規則（必須遵守）：
- 只能使用輸入的事實清單與比較結果，不可依據你對品牌的既有印象，也不可推測看不到的內容（流量、轉換率、營收、載入速度、後台）。
- 每條建議都要在 facts 引用事實編號；沒有事實支持的建議不要寫。
- 文字中直接寫網站名稱，不要寫事實編號或網站代號。
- 預期效益只能定性描述（例如「降低找不到搜尋入口的機會」），不可寫百分比、金額或具體數字預測。
- 「擷取頁面中未發現」不等於網站沒有，建議要寫成「確認並強化／補上」。
- 優先級：P0＝明顯影響搜尋、預訂、聯絡等主要轉換，或造成使用障礙（高嚴重度問題）；P1＝對體驗與競爭力有明顯幫助；P2＝細節提升或長期規劃。P0 最多 3 條。
- 開發成本：低＝文案、樣式、版面調整；中＝新增元件或調整流程；高＝新功能、後端或金流串接。
- 相同或相似的問題只提一條建議（例如多個頁面的浮動元件遮擋合併為一條），不可重複；每條建議只寫重點，不要背景說明。
- 無法判斷的項目寫進 dataGaps，最多 5 條。
- 一律使用繁體中文。`;

export function buildOptimizeSpec({ project, sites, facts: F, compare, pagesById, model, maxOutputTokens = 10000 }) {
  const own = F.own;
  const base = { agent: 'optimize', siteId: null, model, maxOutputTokens, schema: OptimizeSchema, evidenceFields: [], pagesById, reasoningEffort: 'low' };
  const ownFacts = own ? F.facts.filter((f) => f.siteId === own.id && ['issue', 'gap', 'finding'].includes(f.kind)) : [];
  if (own && !ownFacts.length) return { ...base, instructions: '', insufficient: `我方網站「${own.name}」沒有可用的分析結果` };
  if (!own && !F.facts.some((f) => f.kind === 'strength' || f.kind === 'feature')) return { ...base, instructions: '', insufficient: '沒有可參考的競品優點' };
  const instructions = own
    ? `你是網站優化顧問，要為「${own.name}」（我方）提出改善建議，並參考競品做得好的地方。\n${RULES}\n- 每條建議至少引用 1 個我方的事實（我方問題、觀察或功能差距 M 編號）；參考競品做法時，再引用該競品的事實。`
    : `你是網站優化顧問。本專案沒有標示我方網站，請整理各競品值得參考的做法，作為一般旅遊網站的改善建議。\n${RULES}\n- 每條建議引用展示該做法的網站事實；problem 寫「常見的問題或缺口」，solution 寫可參考的具體做法與網站。`;
  const name = (id) => sites.find((s) => s.id === id)?.name;
  const text = [
    `專案：${project.name}`,
    `網站：${sites.map((s) => `${s.name}${s.is_own ? '（我方）' : ''}`).join('、')}`,
    compare ? `比較摘要：${compare.summary}` : '比較摘要：未完成',
    compare?.highlights?.length ? `關鍵差異：\n${compare.highlights.map((h) => `- ${h.title}：${h.detail}`).join('\n')}` : null,
    own ? `我方的事實（問題、觀察、功能差距）：\n${factsText(ownFacts, sites)}` : null,
    `${own ? '競品' : '各網站'}的事實（優點、功能、觀察）：\n${factsText(F.facts.filter((f) => (!own || f.siteId !== own.id) && ['strength', 'feature', 'finding'].includes(f.kind)), sites)}`,
    !own ? `各網站的問題：\n${factsText(F.facts.filter((f) => f.kind === 'issue'), sites)}` : null,
  ].filter(Boolean).join('\n\n');
  const clean = (t) => stripFactIds(cleanText(t, pagesById));
  const order = { P0: 0, P1: 1, P2: 2 };
  return {
    ...base, instructions, input: [{ role: 'user', content: [{ type: 'input_text', text }] }],
    estInputTokens: estimateTextTokens(instructions + text) + 200, meta: { facts: F.facts.length, tiles: 0, pages: [] },
    postProcess: (o) => {
      let dropped = 0;
      const items = (o.items || []).map((it) => {
        const r = resolveFacts(it.facts, F.factById);
        if (!r.valid.length) { dropped++; return null; }
        if (own && !r.valid.some((id) => F.factById.get(id).siteId === own.id)) { dropped++; return null; } // 我方建議必須有我方依據
        return { priority: it.priority, area: it.area, title: clean(it.title), problem: clean(it.problem), solution: clean(it.solution),
          benefit: clean(it.benefit), cost: it.cost, evidence: r.evidence, sites: r.siteIds.map(name) };
      }).filter(Boolean).sort((a, b) => order[a.priority] - order[b.priority]);
      // 標題相同的建議合併（保留優先級較高的一條，依據合併）
      const merged = [];
      for (const it of items) {
        const key = it.title.replace(/[\s，。、]/g, '');
        const prev = merged.find((m) => m.title.replace(/[\s，。、]/g, '') === key);
        if (prev) { dropped++; for (const e of it.evidence) if (!prev.evidence.some((x) => x.pageId === e.pageId && x.device === e.device)) prev.evidence.push(e); prev.sites = [...new Set([...prev.sites, ...it.sites])]; }
        else merged.push(it);
      }
      const final = merged.map((x, i) => ({ id: `o${i + 1}`, ...x }));
      return { target: own ? { siteId: own.id, name: own.name } : null, items: final, dataGaps: dedupeGaps((o.dataGaps || []).map(clean)), _dropped: dropped };
    },
  };
}
