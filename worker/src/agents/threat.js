// Competitive Threat Agent：把程式偵測到的事件（E 編號）歸納成威脅，撰寫影響、因應策略、建議功能與驗證方式
// - 不評分：可能性、影響、可信度、等級由程式（src/threat/score.js）計算
// - 每個威脅必須引用至少 1 個事件編號；沒有有效引用的威脅剔除
// - 文字中不可自己寫數字（事件中的數字由系統顯示）；不可加入事件以外的市場資訊
import { z } from 'zod';
import { briefText, dropOwnSentences } from './common.js';
import { estimateTextTokens } from './context.js';

export const CATEGORIES = { new_feature: '新功能', new_entrant: '新進入者', pricing: '價格策略', exposure: '曝光與流量', user_needs: '使用者需求', industry_trend: '產業趨勢', technology: '技術', regulation: '法規', expansion: '市場擴張', supply_chain: '供應鏈' };
export const FORCES = { rivalry: '現有競爭者', new_entrants: '新進入者', substitutes: '替代品', supplier: '供應商議價', buyer: '顧客議價', environment: '總體環境' };

export const ThreatSchema = z.object({
  summary: z.string().describe('1 句、50 字以內：最需要注意的威脅；不寫數字'),
  threats: z.array(z.object({
    name: z.string().describe('威脅名稱，16 字內，寫清楚誰做了什麼或什麼在變化'),
    category: z.enum(Object.keys(CATEGORIES)),
    force: z.enum(Object.keys(FORCES)).describe('五力分析中的歸屬'),
    eventIds: z.array(z.string()).describe('依據的事件編號（E 開頭），至少 1 個'),
    actionId: z.string().describe('對應的既有改善建議編號（A 開頭）：因應這個威脅的做法已在清單中就填，沒有填空字串'),
    impact: z.string().describe('對我方（沒有我方網站時寫對市場參與者）的可能影響，一句話 30 字以內；最關鍵的 1 個詞用 **粗體** 標示'),
    strategy: z.string().describe('只在 actionId 為空時填寫：因應建議，動詞開頭、一句話 30 字以內，最關鍵的 1 個詞用 **粗體** 標示；有對應項目時填空字串'),
    features: z.array(z.string()).describe('只在 actionId 為空時填寫：可做的功能，每項 12 字內，最多 3 項；有對應項目時填空陣列'),
    validation: z.string().describe('如何驗證，一句話 25 字以內，寫要看的指標或要確認的頁面'),
  })).describe('0–8 個威脅；同一功能或同一產業的事件歸成同一個威脅'),
});

const INSTRUCTIONS = `你是競爭情報分析師，要把系統偵測到的競品與市場事件歸納成威脅，並提出因應建議。
資料說明：
- 事件（E 編號）由系統偵測：競品功能變化來自比對同一專案前後兩次網站分析；市場變化來自政府公開統計；新聞事件來自新聞搜尋（單一媒體報導可信度較低，影響與策略要寫成「若屬實」的條件語氣）。
- 「已確認」表示連續兩次分析都看到或來自官方統計；「潛在」表示只在最新一次分析看到，可能是擷取範圍不同。
規則（必須遵守）：
- 只能依輸入的事件判斷；不可加入輸入以外的新聞、市場資訊、對品牌的既有印象，不可推測市占率或營收。
- 每個威脅至少引用 1 個事件編號；同一功能、同一產業的事件歸為同一個威脅，不要拆開；沒有事件依據的威脅不要寫。
- 不評分、不寫高中低等級（系統依規則計算）；文字中不可寫任何數字、百分比或金額。
- 潛在事件的威脅，影響與策略要寫成「若確認」的條件語氣，驗證方式寫如何確認。
- 有我方網站時以我方角度撰寫；沒有標示我方網站（市場研究）時，不可出現「我方」。
- 已有改善建議清單（A 編號）時：因應做法已在清單中的威脅填 actionId，strategy 與 features 留空（不要重寫那項建議）；清單沒有的才寫 strategy 與 features。
- 文字要精簡：結論先寫、不重複威脅名稱已說明的內容、不寫「可能會」「建議可以考慮」等贅詞；每段只標示 1 個最關鍵的詞為 **粗體**。
- 文字中直接寫網站或產業名稱，不要寫事件編號。一律使用繁體中文。`;

const NUM = /\d[\d,.]*\s*(%|％|億|萬|元|家|張|倍|成)/;

/**
 * events: 已寫入資料庫的事件（含 id）；ctx: { own, sites, ownFeatures: Map(name → value), keyFeatures: Set }
 */
export function buildThreatSpec({ project, sites, events, ownFeatures = new Map(), keyFeatures = new Set(), actions = [], model, maxOutputTokens = 5000 }) {
  const base = { agent: 'threat', siteId: null, model, maxOutputTokens, schema: ThreatSchema, instructions: INSTRUCTIONS, evidenceFields: [], reasoningEffort: 'low' };
  if (!events.length) return { ...base, insufficient: '沒有偵測到競品或市場變化事件' };
  const own = sites.find((s) => s.is_own) || null;
  const codes = events.map((e, i) => ({ code: `E${i + 1}`, e }));
  const lines = codes.map(({ code, e }) => {
    const f = e.detail?.feature;
    const extra = [
      e.status === 'confirmed' ? '已確認' : '潛在',
      e.source_key === 'tavily_news' ? `新聞：${e.detail?.domain || '媒體'}${e.detail?.domains?.length >= 2 ? `等 ${e.detail.domains.length} 家媒體` : '（單一媒體）'}` : null,
      e.date_estimated ? `推估發生於 ${e.occurred_from || '?'}～${e.occurred_at || '?'}` : e.occurred_at ? `資料期間至 ${e.occurred_at}` : null,
      f && keyFeatures.has(f) ? '產業重要功能' : null,
      f && own ? `我方現況：${({ yes: '有', partial: '部分', not_found: '未發現' })[ownFeatures.get(f)] || '無資料'}` : null,
    ].filter(Boolean).join('｜');
    return `${code}｜${e.title}${e.before_value ? `（${e.before_value} → ${e.after_value}）` : e.after_value ? `（${e.after_value}）` : ''}｜${extra}`;
  });
  const text = [
    `專案：${project.name}`, briefText(project),
    `網站：${sites.map((s) => `${s.name}${s.is_own ? '（我方）' : ''}`).join('、')}`,
    `事件：\n${lines.join('\n')}`,
    actions.length ? `既有改善建議（A 編號，已由競品分析產生）：\n${actions.map((a, i) => `A${i + 1}｜${a.priority || '—'}｜${a.title}`).join('\n')}` : '既有改善建議：無（actionId 一律填空字串）',
  ].filter(Boolean).join('\n\n');
  const actionByCode = new Map(actions.map((a, i) => [`A${i + 1}`, a]));
  const byCode = new Map(codes.map((x) => [x.code, x.e]));
  const clean = (t) => {
    let s = String(t || '').replace(/\*\*\s*\*\*/g, '').replace(/(?<![A-Za-z0-9])E\d{1,3}(?:\s*(?:[、,，/／]|及|和|與|跟)\s*E\d{1,3})*(?![A-Za-z0-9])/g, '').replace(/[（(]\s*[)）]/g, '').replace(/\s{2,}/g, ' ').trim();
    if (!own) s = dropOwnSentences(s);
    if ((s.match(/\*\*/g) || []).length % 2) s = s.replace(/\*\*/g, ''); // 粗體標記不成對：全部移除
    return s;
  };
  return {
    ...base, input: [{ role: 'user', content: [{ type: 'input_text', text }] }],
    estInputTokens: estimateTextTokens(INSTRUCTIONS + text) + 300, meta: { events: events.length, tiles: 0, pages: [] },
    postProcess: (o) => {
      let dropped = 0;
      const threats = [];
      for (const t of o.threats || []) {
        const ids = [...new Set((t.eventIds || []).map((x) => String(x).trim().toUpperCase()))].filter((c) => byCode.has(c));
        if (!ids.length) { dropped++; continue; }
        const action = actionByCode.get(String(t.actionId || '').trim().toUpperCase()) || null; // 程式驗證編號
        const x = { name: clean(t.name).replace(/\*\*/g, '').slice(0, 120), impact: clean(t.impact), strategy: action ? '' : clean(t.strategy), validation: clean(t.validation),
          features: action ? [] : (t.features || []).map((f) => clean(f).replace(/\*\*/g, '')).filter(Boolean).slice(0, 3), actionId: action?.id || null, actionTitle: action?.title || null };
        if (!x.name || [x.name, x.impact, x.strategy, x.validation, ...x.features].some((s) => NUM.test(s))) { dropped++; continue; }
        threats.push({ ...x, category: t.category, force: t.force, eventIds: ids.map((c) => byCode.get(c).id) });
      }
      const summary = clean(o.summary);
      return { summary: NUM.test(summary) ? '' : summary, threats, generatedAt: new Date().toISOString(), _dropped: dropped };
    },
  };
}
