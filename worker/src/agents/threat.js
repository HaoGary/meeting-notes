// Competitive Threat Agent：把程式偵測到的事件（E 編號）歸納成威脅，撰寫影響、因應策略、建議功能與驗證方式
// - 不評分：可能性、影響、可信度、等級由程式（src/threat/score.js）計算
// - 每個威脅必須引用至少 1 個事件編號；沒有有效引用的威脅剔除
// - 文字中不可自己寫數字（事件中的數字由系統顯示）；不可加入事件以外的市場資訊
import { z } from 'zod';
import { briefText, profileText, dropOwnSentences } from './common.js';
import { estimateTextTokens } from './context.js';

export const CATEGORIES = { new_feature: '新功能', new_entrant: '新進入者', pricing: '價格策略', exposure: '曝光與流量', user_needs: '使用者需求', industry_trend: '產業趨勢', technology: '技術', regulation: '法規', expansion: '市場擴張', supply_chain: '供應鏈' };
export const OWNERS = ['產品', '行銷', '營運', '客服'];
export const FORCES = { rivalry: '現有競爭者', new_entrants: '新進入者', substitutes: '替代品', supplier: '供應商議價', buyer: '顧客議價', environment: '總體環境' };

export const ThreatSchema = z.object({
  summary: z.string().describe('1 句、50 字以內：最需要注意的威脅；不寫數字'),
  threats: z.array(z.object({
    name: z.string().describe('威脅標題，24 字內：寫出誰做了什麼（例：雄獅攜星宇推機票買一送一），不要寫抽象的分類詞'),
    relevant: z.boolean().describe('是否會影響我方（或專案網站）所在產業的商品、價格、通路、顧客或競爭：false＝周邊產業或與本專案無直接關係的動態（例如機場餐飲、地方活動）'),
    category: z.enum(Object.keys(CATEGORIES)),
    force: z.enum(Object.keys(FORCES)).describe('五力分析中的歸屬'),
    eventIds: z.array(z.string()).describe('依據的事件編號（E 開頭），至少 1 個'),
    actionId: z.string().describe('對應的既有改善建議編號（A 開頭）：只有那項建議能直接因應這個威脅（例如競品推出線上付款 → 加入線上付款）時才填；促銷、價格、法規、產業動態等威脅填空字串'),
    change: z.string().describe('競品做了什麼（事實）：只寫事件中出現的內容（誰、和誰、推出什麼），40 字以內'),
    why: z.string().describe('為什麼值得關注：連到我方現況（我方有沒有對應的功能或做法），40 字以內；沒有我方資料時寫「我方現況資料不足」'),
    impact: z.string().describe('對我方的影響（推論）：寫出因果，例如「比價旅客先看到機票優惠，因此可能不再搜尋我方行程」，45 字以內；不要用「若確認」「若屬實」開頭'),
    strategy: z.string().describe('建議做法：動詞開頭，具體到要做什麼、放在哪裡，30 字以內'),
    purpose: z.string().describe('這個做法的目的，20 字以內（例：讓比價旅客在搜尋階段看到我方優惠）'),
    owner: z.enum(OWNERS).describe('主要負責的角色'),
    features: z.array(z.string()).describe('只在 actionId 為空時填寫：可做的功能，每項 12 字內，最多 3 項；有對應項目時填空陣列'),
    validation: z.string().describe('如何驗證成效，一句話 25 字以內，寫要看的指標'),
    gap: z.string().describe('待確認：資料不足、需要人工確認的事（例：雄獅官網活動頁是否上線），25 字以內；沒有就填空字串'),
  })).describe('0–8 個威脅；同一功能或同一產業的事件歸成同一個威脅'),
});

const INSTRUCTIONS = `你是競爭情報分析師，要把系統偵測到的競品與市場事件歸納成威脅，並提出因應建議。
資料說明：
- 事件（E 編號）由系統偵測：競品功能變化來自比對同一專案前後兩次網站分析；市場變化來自政府公開統計；新聞事件來自新聞搜尋（單一媒體報導可信度較低，需要確認的事寫在 gap）。
- 「已確認」表示連續兩次分析都看到或來自官方統計；「潛在」表示只在最新一次分析看到，可能是擷取範圍不同。
規則（必須遵守）：
- 只能依輸入的事件判斷；不可加入輸入以外的新聞、市場資訊、對品牌的既有印象，不可推測市占率或營收。
- relevant：只有會影響本專案網站所在產業的商品、價格、通路、顧客或競爭時填 true；周邊產業、地方活動、與本專案無直接關係的動態填 false（不列為威脅，仍保留在事件時間軸）。
- 每個威脅至少引用 1 個事件編號；同一功能、同一產業的事件歸為同一個威脅，不要拆開；不同競品在同一期間推出同類的價格促銷，也歸為同一個威脅（標題寫出各競品，例如「雄獅、KKday 同期加碼促銷」）；沒有事件依據的威脅不要寫。
- 不評分、不寫高中低等級（系統依規則計算）；文字中不可寫任何數字、百分比或金額。
- 事實與推論分開：change 只寫事件中的事實；why、impact 是推論，要寫出因果；確定程度由系統的狀態標籤表示，不要用「若確認」「若屬實」開頭；需要確認的事寫在 gap。
- 用具體的商業語言，不要用「價格感」「同質化」「落差」這類抽象詞；建議要寫清楚做什麼、目的是什麼。
- 有我方網站時以我方角度撰寫；沒有標示我方網站（市場研究）時，不可出現「我方」。
- 已有改善建議清單（A 編號）時：只有那項建議能直接因應這個威脅（處理的是同一個功能或需求）才填 actionId，不要為了對應而勉強挑一項；促銷、價格、法規、產業動態、新進入者類的威脅不對應。strategy 一律填寫；有對應項目時 features 留空。
- 文字要精簡：結論先寫、不重複標題已說明的內容、不寫「建議可以考慮」等贅詞；不要使用 ** 粗體標記。
- 文字中直接寫網站或產業名稱，不要寫事件編號。一律使用繁體中文。`;

// 可對應到既有改善建議的威脅類別（功能、使用者需求、曝光、技術）；促銷價格、法規、產業趨勢、新進入者等不對應
export const MAPPABLE_CATEGORIES = ['new_feature', 'user_needs', 'exposure', 'technology'];
const VERBS = /^(?:優化|強化|簡化|建立|完善|補上|補齊|補強|新增|提供|加入|延伸|擴充|擴新|推出|改善|釐清|拆分|整合|增加|加強|提升|調整|避免)+/;
const GENERIC = new Set(['入口', '資訊', '內容', '功能', '頁面', '服務', '競品', '體驗', '網站']);
const grams = (t) => { const s = String(t || '').replace(/\*\*/g, '').replace(/[\s「」（）()、，,。：:；;！？?／/・A-Za-z0-9]+/g, '').replace(VERBS, ''); const out = new Set(); for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2)); return out; };
// 至少 1 個共同的非泛用雙字詞（例：「線上付款」與「加入線上付款」）
export function sharesKeyword(texts, title) {
  const b = grams(String(title).replace(VERBS, ''));
  return texts.some((t) => [...grams(t)].some((g) => b.has(g) && !GENERIC.has(g)));
}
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
    `專案：${project.name}`, briefText(project), profileText(project),
    `網站：${sites.map((s) => `${s.name}${s.is_own ? '（我方）' : ''}`).join('、')}`,
    own && ownFeatures.size ? `我方現況（最新一次功能分析；未發現＝擷取頁面中沒看到，不等於沒有）：${[...ownFeatures].map(([k, v]) => `${k}：${({ yes: '有', partial: '部分', not_found: '未發現' })[v] || v}`).join('、')}` : null,
    `事件：\n${lines.join('\n')}`,
    actions.length ? `既有改善建議（A 編號，已由競品分析產生）：\n${actions.map((a, i) => `A${i + 1}｜${a.priority || '—'}｜${a.title}`).join('\n')}` : '既有改善建議：無（actionId 一律填空字串）',
  ].filter(Boolean).join('\n\n');
  const actionByCode = new Map(actions.map((a, i) => [`A${i + 1}`, a]));
  const byCode = new Map(codes.map((x) => [x.code, x.e]));
  const clean = (t) => {
    let s = String(t || '').replace(/\*\*\s*\*\*/g, '').replace(/(?<![A-Za-z0-9])E\d{1,3}(?:\s*(?:[、,，/／]|及|和|與|跟)\s*E\d{1,3})*(?![A-Za-z0-9])/g, '').replace(/[（(]\s*[)）]/g, '').replace(/\s{2,}/g, ' ').trim();
    if (!own) s = dropOwnSentences(s);
    s = s.replace(/\*\*/g, '').replace(/^(若確認|若屬實|如果屬實|如確認)[，,、\s]*/, ''); // 不使用粗體；確定程度由狀態標籤表示
    return s;
  };
  return {
    ...base, input: [{ role: 'user', content: [{ type: 'input_text', text }] }],
    estInputTokens: estimateTextTokens(INSTRUCTIONS + text) + 300, meta: { events: events.length, tiles: 0, pages: [] },
    postProcess: (o) => {
      let dropped = 0; let weakLinks = 0; let offTopic = 0;
      const threats = [];
      for (const t of o.threats || []) {
        const ids = [...new Set((t.eventIds || []).map((x) => String(x).trim().toUpperCase()))].filter((c) => byCode.has(c));
        if (!ids.length) { dropped++; continue; }
        if (t.relevant === false) { offTopic++; continue; } // 與專案無直接關係：不列為威脅
        // 程式驗證編號；只有功能／需求類威脅可對應，且威脅名稱與建議標題要有共同關鍵詞（避免「促銷」對應到「公告入口」這類勉強的對應）
        let action = actionByCode.get(String(t.actionId || '').trim().toUpperCase()) || null;
        if (action && (!MAPPABLE_CATEGORIES.includes(t.category) || !sharesKeyword([t.name, ...(t.features || [])], action.title))) { action = null; weakLinks++; }
        const x = { name: clean(t.name).slice(0, 120), change: clean(t.change), why: clean(t.why), impact: clean(t.impact), strategy: action ? '' : clean(t.strategy), purpose: action ? '' : clean(t.purpose), owner: OWNERS.includes(t.owner) ? t.owner : '', gap: clean(t.gap), validation: clean(t.validation),
          features: action ? [] : (t.features || []).map((f) => clean(f).replace(/\*\*/g, '')).filter(Boolean).slice(0, 3), actionId: action?.id || null, actionTitle: action?.title || null };
        if (!x.name || [x.name, x.why, x.impact, x.strategy, x.purpose, x.validation, ...x.features].some((s) => NUM.test(s))) { dropped++; continue; }
        threats.push({ ...x, category: t.category, force: t.force, eventIds: ids.map((c) => byCode.get(c).id) });
      }
      const summary = clean(o.summary);
      return { summary: NUM.test(summary) ? '' : summary, threats, weakLinks, offTopic, generatedAt: new Date().toISOString(), _dropped: dropped };
    },
  };
}
