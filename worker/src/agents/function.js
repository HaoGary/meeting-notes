// Function Analysis Agent：功能清單、操作流程、表單與互動
// - 功能清單使用固定檢核表（各網站相同項目，方便競品比較）
// - 「有／部分」必須引用頁面；擷取頁面中找不到的功能標為「未發現」，不判定為「沒有」
// - 表單欄位數、必填數由程式從擷取資料計算；AI 只描述問題
import { z } from 'zod';
import { COMMON_RULES, PageRef, cleanDeep, dedupeGaps, knownGapsText } from './common.js';
import { estimateTextTokens, pageBrief } from './context.js';
import { sampleGaps, sufficiency } from './evidence.js';

export const FEATURES = [
  ['行程搜尋', '搜尋'], ['篩選與排序', '搜尋'], ['線上預訂', '轉換'], ['線上付款', '轉換'], ['優惠／促銷專區', '轉換'],
  ['會員登入／註冊', '會員'], ['訂單查詢', '會員'], ['收藏／比較行程', '會員'],
  ['即時客服／聊天', '服務'], ['客服電話／門市資訊', '服務'], ['常見問題', '服務'],
  ['旅客評價', '信任'], ['保障／認證資訊', '信任'],
  ['電子報／LINE 訂閱', '行銷'], ['App 下載', '行銷'], ['多語系', '行銷'],
];

const Feature = z.object({
  name: z.enum(FEATURES.map(([n]) => n)),
  value: z.enum(['yes', 'partial', 'not_found']).describe('yes＝有；partial＝有但不完整；not_found＝擷取的頁面中未發現'),
  detail: z.string().describe('觀察到的內容，或未發現的說明'),
  evidence: z.array(PageRef).describe('yes 與 partial 必須至少引用 1 頁；not_found 填空陣列'),
});
export const FunctionSchema = z.object({
  summary: z.string().describe('功能面摘要，2–4 句'),
  features: z.array(Feature).describe(`逐一判斷全部 ${FEATURES.length} 個項目`),
  flows: z.array(z.object({
    name: z.string().describe('流程名稱，例如「搜尋並預訂行程」'),
    steps: z.array(z.object({ label: z.string(), pageId: z.string().nullable().describe('此步驟對應的頁面；擷取資料中沒有對應頁面時填 null') })),
    frictions: z.array(z.string()).describe('觀察到的卡關點'),
    evidence: z.array(PageRef),
  })).describe('主要操作流程，1–3 條；只描述能從擷取頁面推得的步驟'),
  formIssues: z.array(z.object({ pageId: z.string(), issues: z.array(z.string()) })).describe('各表單的問題（依欄位標籤、必填、送出按鈕判斷）'),
  dataGaps: z.array(z.string()),
});

const INSTRUCTIONS = `你是產品分析師，根據擷取的頁面資料判斷競品網站提供的功能與操作流程。
${COMMON_RULES}
- 功能清單必須逐一判斷全部項目。只有在頁面資料中看到明確證據（按鈕、連結、表單、文字）才能判定 yes 或 partial，並引用該頁。
- 擷取頁數有限，找不到的功能一律標 not_found（擷取頁面中未發現），不可判定網站沒有。
- 流程步驟只能使用擷取到的頁面；中間無法確認的步驟 pageId 填 null 並在 frictions 或 dataGaps 說明。
- 表單問題只能依提供的欄位資料（欄位數、必填數、標籤、送出文字）判斷。搜尋／篩選類表單本來就常不設必填，不要把「必填 0」列為問題。
- summary 描述觀察到的功能；擷取頁面中未發現的功能寫「未發現」，不要寫「缺少」「沒有」。
- dataGaps 最多 5 條，每條一句。`;

export async function buildFunctionSpec({ site, pages, devices, model, maxOutputTokens = 5000 }) {
  const sitePages = pages.filter((p) => p.site_id === site.id);
  const pagesById = new Map(sitePages.map((p) => [p.id, p]));
  const base = { agent: 'function', siteId: site.id, model, maxOutputTokens, schema: FunctionSchema, instructions: INSTRUCTIONS,
    evidenceFields: [], evidenceScope: { siteIds: [site.id] }, pagesById };
  const insufficient = sufficiency('function', sitePages, { devices });
  if (insufficient) return { ...base, insufficient };
  const gaps = sampleGaps(sitePages);
  const done = sitePages.filter((p) => p.status === 'done').sort((a, b) => a.depth - b.depth);
  // 表單：去掉 0 欄位的表單；同樣欄位＋送出文字的表單（例如每頁都有的登入框）只保留第一次出現
  const formSeen = new Set();
  const forms = done.flatMap((p) => (p.meta?.formsDetail || []).map((f) => ({ pageId: p.id, path: p.path, title: p.title, ...f })))
    .filter((f) => { if (!(f.fields > 0)) return false; const k = `${(f.labels || []).join('|')}#${f.submit || ''}#${f.fields}`; if (formSeen.has(k)) return false; formSeen.add(k); return true; });
  const text = [`網站：${site.name}（${site.origin}）`, knownGapsText(gaps),
    `功能檢核表：${FEATURES.map(([n, c]) => `${n}（${c}）`).join('、')}`,
    ...done.slice(0, 30).map((p) => `\n── 頁面 ──\n${pageBrief(p, { textChars: 500, headings: 10 })}`)].join('\n');
  const known = new Set(done.map((p) => p.id));
  return {
    ...base, input: [{ role: 'user', content: [{ type: 'input_text', text }] }], estInputTokens: estimateTextTokens(INSTRUCTIONS + text) + 100, gaps,
    meta: { pages: done.map((p) => p.id), tiles: 0 },
    postProcess: (out) => {
      const o = cleanDeep(out, pagesById);
      let dropped = 0;
      // 功能：引用無效的 yes／partial 改為 not_found（不可沒有依據就說「有」）
      const byName = new Map(o.features.map((f) => [f.name, f]));
      const features = FEATURES.map(([name, category]) => {
        const f = byName.get(name);
        if (!f) return { name, category, value: 'not_found', detail: '模型未回報', evidence: [] };
        const ev = (f.evidence || []).filter((e) => known.has(e.pageId));
        if (f.value !== 'not_found' && !ev.length) { dropped++; return { name, category, value: 'not_found', detail: `${f.detail}（沒有有效依據，改為未發現）`, evidence: [] }; }
        return { name, category, value: f.value, detail: f.detail, evidence: f.value === 'not_found' ? [] : ev };
      });
      // 流程：步驟的 pageId 必須存在；整條流程至少要有 1 個有效頁面
      const flows = o.flows.map((fl) => {
        const steps = fl.steps.map((s) => ({ label: s.label, pageId: s.pageId && known.has(s.pageId) ? s.pageId : null }));
        const evidence = [...new Set([...(fl.evidence || []).map((e) => e.pageId), ...steps.map((s) => s.pageId)])].filter((id) => id && known.has(id));
        return { name: fl.name, steps: steps.map((s) => s.label), stepPages: steps.map((s) => s.pageId), frictions: fl.frictions, evidence };
      }).filter((fl) => { if (fl.evidence.length) return true; dropped++; return false; });
      // 表單：數字由程式提供
      // 表單問題：「必填 0」是程式提供的數字不算問題；「無法判斷」屬於資料缺口，不列為問題
      const realIssue = (t) => t && !/必填(數)?\s*(為|標示)?\s*0|非必填|沒有必填|無必填|無法判斷|無法確認/.test(t);
      const issuesOf = new Map(o.formIssues.filter((x) => known.has(x.pageId)).map((x) => [x.pageId, x.issues.filter(realIssue)]));
      const formsOut = forms.slice(0, 10).map((f) => ({ name: f.title?.split(/[｜|：:–—]| - /)[0]?.trim() || f.path, pageId: f.pageId, fields: f.fields, required: f.required, submit: f.submit || null, issues: issuesOf.get(f.pageId) || [] }));
      return { summary: o.summary.replace(/缺少/g, '未發現'), features, flows, forms: formsOut, dataGaps: dedupeGaps(o.dataGaps, gaps), _dropped: dropped };
    },
  };
}
