// Optimization Agent：改善建議與優先級（P0／P1／P2）
// - 有標示我方網站：以我方為改善對象；每條建議至少引用 1 個我方事實（或功能差距 M 編號），參考競品做法時引用競品事實
// - 沒有我方網站：整理各競品值得參考的做法
// - 依據由事實編號換算，沒有有效依據的建議會被剔除
import { z } from 'zod';
import { briefText, profileText, cleanText, dedupeGaps } from './common.js';
import { positioningText } from './positioning.js';
import { estimateTextTokens } from './context.js';
import { factsText, methodOf, resolveFacts, stripFactIds } from './facts.js';
import { DEFAULT_TASKS, KEEP_TITLE, TASK_LABEL, addUnverified, titleSupported, basisText, confidenceOf, isHypothetical, isUnverified, rankItems } from './verify.js';

export const A11Y = /無障礙|替代文字|alt 屬性|\balt\b|對比度|螢幕閱讀|讀屏|鍵盤操作|aria-/i;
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
    relevance: z.enum(['direct', 'other']).describe('與使用者分析說明的關係：direct＝直接回答分析說明要看的主題；other＝主題以外的發現（仍有依據，但不是這次要回答的問題）；沒有分析說明時一律填 direct'),
    facts: z.array(z.string()).describe('支持此建議的事實編號，至少 1 個'),
  })).describe('3–8 條，依優先級排序；相同或相似的建議合併成一條'),
  dataGaps: z.array(z.string()),
});

// 比較模式（有我方網站）：每項建議的必要欄位；優先順序由程式依影響程度與可信度計算
export function ownSchema(tasks) {
  return z.object({
    items: z.array(z.object({
      area: z.enum(AREAS),
      title: z.string().describe('建議標題，動詞開頭，18 字內'),
      current: z.string().describe('我方現況：在我方頁面或截圖中實際看到的做法或問題，一句話、40 字以內'),
      competitor: z.string().nullable().describe('競品做法：哪個網站、什麼做法，40 字以內；我方問題本身就明確、沒有競品可對照時填 null'),
      gap: z.string().describe('差距：一句話說明差在哪，30 字以內'),
      solution: z.string().describe('改善做法，40 字以內'),
      task: z.enum(tasks).describe(`影響的分析任務：${tasks.map((k) => `${k}＝${TASK_LABEL[k]}`).join('、')}`),
      metric: z.string().describe('驗證指標：上線後看什麼（例如搜尋使用率、表單完成率），定性描述，不寫數字預測'),
      impact: z.enum(['高', '中', '低']).describe('影響程度：高＝直接影響找商品、看詳情、轉換等主要任務；中＝對體驗有明顯幫助；低＝細節'),
      cost: z.enum(['低', '中', '高']).describe('開發成本'),
      userImpact: z.string().describe('使用者影響：使用者在哪個步驟會遇到什麼困難，30 字以內'),
      businessImpact: z.string().describe('潛在商業影響：可能影響的業務環節（例如諮詢轉換、比價決策），定性描述，30 字以內；不可寫數字，也不可說已經造成下降'),
      relevance: z.enum(['direct', 'other']).describe('與使用者分析說明的關係：direct＝直接回答分析說明要看的主題；other＝主題以外的發現（仍有依據，但不是這次要回答的問題）；沒有分析說明時一律填 direct'),
      kind: z.enum(['fix', 'keep']).describe('fix＝我方有問題、缺口或明顯落後競品；keep＝我方已經做得好或不輸競品，只是延續、凸顯或微調'),
      ownFacts: z.array(z.string()).describe('支持「我方現況」的我方事實編號（F 或 M），至少 1 個'),
      compFacts: z.array(z.string()).describe('支持「競品做法」的競品事實編號；competitor 為 null 時填空陣列'),
    })).describe('3–8 條；相同或相似的建議合併成一條'),
    dataGaps: z.array(z.string()),
  });
}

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
- 有使用者的分析說明時，建議要先回答說明指定的主題（例如說明是「首頁搜尋功能」，就以搜尋入口、關鍵字、篩選、排序、結果呈現等為主），盡量讓多數建議是 direct；主題以外但有依據的重要問題可以保留，relevance 填 other。
- 一律使用繁體中文。`;

export function buildOptimizeSpec({ project, sites, facts: F, compare, pagesById, model, positioning = null, maxOutputTokens = 10000 }) {
  const own = F.own;
  const base = { agent: 'optimize', siteId: null, model, maxOutputTokens, schema: OptimizeSchema, evidenceFields: [], pagesById, reasoningEffort: 'low' };
  const ownFacts = own ? F.facts.filter((f) => f.siteId === own.id && ['issue', 'gap', 'finding'].includes(f.kind)) : [];
  if (own && !ownFacts.length) return { ...base, instructions: '', insufficient: `我方網站「${own.name}」沒有可用的分析結果` };
  if (!own && !F.facts.some((f) => f.kind === 'strength' || f.kind === 'feature')) return { ...base, instructions: '', insufficient: '沒有可參考的競品優點' };
  const tasks = (project.settings?.tasks || DEFAULT_TASKS).filter((k) => TASK_LABEL[k]);
  const focus = !!briefText(project); // 有分析說明：主題以外的建議標示 offTopic（畫面列為「其他發現」）
  // 無障礙類問題：分析說明沒有提到無障礙時一律算主題以外（AI 判斷不穩定，由程式決定）
  const a11yOff = focus && !A11Y.test(briefText(project));
  const isOff = (it, text) => focus && (it.relevance === 'other' || (a11yOff && A11Y.test(text)));
  const instructions = own
    ? `你是網站優化顧問，要為「${own.name}」（我方）提出改善建議，並參考競品做得好的地方。\n${RULES}\n- 每條建議的 ownFacts 至少引用 1 個我方的事實（我方問題、觀察或功能差距 M 編號），current 必須是這些事實中實際看到的內容；參考競品做法時，compFacts 引用該競品的事實。\n- 不要寫優先級，優先級由系統依影響程度與依據計算。\n- 競品有、我方擷取頁面未發現的功能，不等於我方缺點：要考量分析說明的主題與分析任務；與主題無關的功能差距是產品策略差異，relevance 填 other。\n- userImpact 寫使用者會遇到的困難；businessImpact 寫可能影響的業務環節，只能定性，不可說已造成轉換或營收下降。\n- 我方已經做得好、不輸競品的地方不是缺口：kind 填 keep（最高列為 P2）；優先找出我方真正的問題與落後之處（kind 填 fix）。\n- 禁止假設語氣：不可使用「若、如果、假如、可能、或許、也許、建議確認、需確認」；看不到、無法確認的內容不能當成建議，寫進 dataGaps。\n- task 只能從本專案勾選的分析任務中選擇：${tasks.map((k) => TASK_LABEL[k]).join('、')}。`
    : `你是網站優化顧問。本專案沒有標示我方網站，請整理各競品值得參考的做法，作為同類網站的參考做法。\n${RULES}\n- 每條建議引用展示該做法的網站事實；problem 寫「常見的問題或缺口」，solution 寫可參考的具體做法與網站。`;
  const name = (id) => sites.find((s) => s.id === id)?.name;
  const text = [
    `專案：${project.name}`,
    briefText(project), profileText(project),
    positioningText(positioning) ? `品牌與產品定位（系統整理；建議要符合我方定位）：\n${positioningText(positioning)}` : null,
    `網站：${sites.map((s) => `${s.name}${s.is_own ? '（我方）' : ''}`).join('、')}`,
    compare ? `比較摘要：${compare.summary}` : '比較摘要：未完成',
    compare?.highlights?.length ? `關鍵差異：\n${compare.highlights.map((h) => `- ${h.title}：${h.detail}`).join('\n')}` : null,
    own ? `我方的事實（問題、觀察、功能差距）：\n${factsText(ownFacts, sites)}` : null,
    `${own ? '競品' : '各網站'}的事實（優點、功能、觀察）：\n${factsText(F.facts.filter((f) => (!own || f.siteId !== own.id) && ['strength', 'feature', 'finding'].includes(f.kind)), sites)}`,
    !own ? `各網站的問題：\n${factsText(F.facts.filter((f) => f.kind === 'issue'), sites)}` : null,
  ].filter(Boolean).join('\n\n');
  const clean = (t) => stripFactIds(cleanText(t, pagesById));
  const order = { P0: 0, P1: 1, P2: 2 };
  if (own) return buildOwn({ base: { ...base, schema: ownSchema(tasks) }, instructions, text, own, sites, F, pagesById, clean, name, tasks, focus, isOff });
  return {
    ...base, instructions, input: [{ role: 'user', content: [{ type: 'input_text', text }] }],
    estInputTokens: estimateTextTokens(instructions + text) + 200, meta: { facts: F.facts.length, tiles: 0, pages: [] },
    postProcess: (o) => {
      let dropped = 0;
      let rejected = 0;
      const items = (o.items || []).map((it) => {
        if ([it.title, it.problem, it.solution].some(isHypothetical) || [it.title, it.problem].some(isUnverified)) { rejected++; return null; }
        const r = resolveFacts(it.facts, F.factById);
        if (!r.valid.length) { dropped++; return null; }
        if (own && !r.valid.some((id) => F.factById.get(id).siteId === own.id)) { dropped++; return null; } // 我方建議必須有我方依據
        return { offTopic: isOff(it, `${it.title}${it.problem}`), priority: it.priority, area: it.area, title: clean(it.title), problem: clean(it.problem), solution: clean(it.solution),
          benefit: clean(it.benefit), cost: it.cost, evidence: r.evidence, sites: r.siteIds.map(name) };
      }).filter(Boolean).map((x) => (x.offTopic && x.priority === 'P0' ? { ...x, priority: 'P1' } : x)).sort((a, b) => (a.offTopic - b.offTopic) || order[a.priority] - order[b.priority]);
      // 標題相同的建議合併（保留優先級較高的一條，依據合併）
      const merged = [];
      for (const it of items) {
        const key = it.title.replace(/[\s，。、]/g, '');
        const prev = merged.find((m) => m.title.replace(/[\s，。、]/g, '') === key);
        if (prev) { dropped++; for (const e of it.evidence) if (!prev.evidence.some((x) => x.pageId === e.pageId && x.device === e.device)) prev.evidence.push(e); prev.sites = [...new Set([...prev.sites, ...it.sites])]; }
        else merged.push(it);
      }
      const final = merged.map((x, i) => ({ id: `o${i + 1}`, ...x }));
      return { target: own ? { siteId: own.id, name: own.name } : null, items: final, rejected, dataGaps: dedupeGaps((o.dataGaps || []).map(clean)), _dropped: dropped };
    },
  };
}

// 缺點分類（程式判定，依據類型決定）：
// - 已確認缺點：我方頁面截圖直接看到的問題（UI/UX、流程卡關、表單問題）→ 可列 P0
// - 潛在缺點：問題沒有截圖，或只依據「擷取頁面未發現」→ 最高 P1，附「先確認」
// - 改善機會：我方已有，但可參考競品做得更完整 → 最高 P1
// - 策略差異：與分析主題無關的功能差距（競品有、我方未發現）→ 最高 P2
// - 延續優勢：我方已做得好 → 最高 P2
const NOT_SEEN = /未發現|未見/;
const SEV = { high: '高', medium: '中', low: '低' };
const CAP = { 已確認缺點: 'P0', 潛在缺點: 'P1', 改善機會: 'P1', 策略差異: 'P2', 延續優勢: 'P2' };
export const OVERCLAIM = /已(經)?(造成|導致|使)|\d+\s*(%|％)|下降了|減少了/;
export function classifyDefect({ ownFs, hasComp, keep, offTopic, hasShot }) {
  const issues = ownFs.filter((f) => f.kind === 'issue');
  const notSeen = ownFs.length > 0 && ownFs.every((f) => f.kind === 'gap' || NOT_SEEN.test(f.text));
  const defectType = keep ? '延續優勢' : issues.some((f) => f.evidence.some(hasShot)) ? '已確認缺點' : issues.length ? '潛在缺點'
    : notSeen ? (offTopic ? '策略差異' : '潛在缺點') : hasComp ? '改善機會' : '改善機會';
  const sev = issues.map((f) => f.severity).sort((a, b) => ['high', 'medium', 'low'].indexOf(a) - ['high', 'medium', 'low'].indexOf(b))[0];
  const features = [...new Set(ownFs.filter((f) => f.kind === 'gap' && f.feature).map((f) => f.feature))];
  const verify = defectType !== '潛在缺點' ? '' : notSeen ? `我方是否已有${features.length ? features.map((x) => `「${x}」`).join('、') : '這項功能'}（擷取頁面中未見）` : '補截圖確認問題是否存在';
  return { defectType, cap: CAP[defectType], severity: sev ? SEV[sev] : null, verify };
}
// 「我方沒有」的反證檢查：建議說我方未顯示／沒有某項內容，但我方擷取頁面的文字出現該內容的關鍵詞（兩個以上的詞在 14 字內）→ 回傳該段文字
// 例：「強化熱門搜尋提示」＋現況「資料未顯示熱門搜尋提示」，但首頁文字有「搜尋 連假攻略 熱門關鍵字 銀山溫泉…」
const ABSENT = /未顯示|未發現|未見|未提供|沒有|缺少|缺乏|欠缺/;
const LEAD_VERB = /^(?:強化|加入|補上|補齊|補強|新增|提供|優化|增加|建立|完善|改善|調整|加強|提升|設置|設計|導入|顯示)+/;
const WEAK_GRAMS = new Set(['功能', '資訊', '內容', '頁面', '入口', '網站', '服務', '設計', '體驗', '文字', '圖片', '說明', '方式']);
export function presentInOwnText(title, texts) {
  const phrase = String(title || '').replace(/[\s「」（）()、，,。：:；;！？?／/・]+/g, '').replace(LEAD_VERB, '');
  const grams = [...new Set(Array.from({ length: Math.max(0, phrase.length - 1) }, (_, i) => phrase.slice(i, i + 2)))].filter((g) => !WEAK_GRAMS.has(g) && !/[A-Za-z0-9]/.test(g));
  if (grams.length < 2) return null;
  for (const raw of texts) {
    const t = String(raw || '').replace(/\s+/g, '');
    const hits = [];
    for (const g of grams) { let i = t.indexOf(g); while (i >= 0 && hits.length < 200) { hits.push([i, g]); i = t.indexOf(g, i + 1); } }
    hits.sort((a, b) => a[0] - b[0]);
    for (let a = 0; a < hits.length; a++) for (let b = a + 1; b < hits.length && hits[b][0] - hits[a][0] <= 14; b++) {
      if (hits[b][1] !== hits[a][1]) { const from = Math.max(0, hits[a][0] - 6); return t.slice(from, Math.min(t.length, hits[b][0] + 10)); }
    }
  }
  return null;
}
const A11Y_AREA = /無障礙|替代文字|對比|alt|技術|載入|效能|CLS|LCP/i;

const pageLabel = (p) => { if (!p) return ''; const t = String(p.title || '').split(/[｜|–—]| - /)[0].trim(); return t || (p.path === '/' ? '首頁' : p.path || ''); };

// 比較模式：必要欄位檢查、假設語氣與未驗證檢查、可信度與優先順序由程式計算
function buildOwn({ base, instructions, text, own, sites, F, pagesById, clean, name, tasks, focus, isOff }) {
  const hasShot = (e) => { const p = pagesById.get(e.pageId); return !!p && Object.keys(p.shots || {}).length > 0; };
  return {
    ...base, instructions, input: [{ role: 'user', content: [{ type: 'input_text', text }] }],
    estInputTokens: estimateTextTokens(instructions + text) + 200, meta: { facts: F.facts.length, tiles: 0, pages: [] },
    postProcess: (o) => {
      let dropped = 0; let rejected = 0; let contra = 0; const unverified = {};
      const ownTexts = [...pagesById.values()].filter((p) => p.site_id === own.id && p.status === 'done' && p.text_excerpt).map((p) => p.text_excerpt);
      const out = [];
      for (const it of o.items || []) {
        const t = { title: clean(it.title), current: clean(it.current), competitor: it.competitor ? clean(it.competitor) : null, gap: clean(it.gap), solution: clean(it.solution), metric: clean(it.metric) };
        // 看不到、無法確認的內容不是建議：移到我方的未驗證項目
        if ([t.current, t.gap].some(isUnverified)) { addUnverified(unverified, own.id, t.current); rejected++; continue; }
        if ([t.title, t.current, t.competitor, t.gap, t.solution].some(isHypothetical)) { rejected++; continue; }
        if (!t.title || !t.current || !t.gap || !t.metric || !tasks.includes(it.task) || !['高', '中', '低'].includes(it.impact)) { rejected++; continue; }
        const ownIds = resolveFacts(it.ownFacts, F.factById).valid.filter((id) => F.factById.get(id).siteId === own.id);
        if (!ownIds.length) { dropped++; continue; } // 我方現況必須有我方依據
        // 標題要有我方依據支持（例：「加入保障標示」的我方依據沒有提到保障 → 不採用）
        if (!titleSupported(t.title, [t.current, ...ownIds.map((id) => F.factById.get(id).text)])) { rejected++; continue; }
        const compIds = t.competitor ? resolveFacts(it.compFacts, F.factById).valid.filter((id) => F.factById.get(id).siteId !== own.id) : [];
        if (t.competitor && !compIds.length) t.competitor = null; // 競品做法沒有依據就不顯示
        // 依頁面所屬網站分開（功能差距 M 編號的依據是競品頁面）
        const all = resolveFacts([...ownIds, ...compIds], F.factById).evidence;
        const ownEvidence = all.filter((e) => e.siteId === own.id);
        const compEvidence = all.filter((e) => e.siteId !== own.id);
        const ownShots = new Set(ownEvidence.filter(hasShot).map((e) => e.pageId)).size;
        const compShots = new Set(compEvidence.filter(hasShot).map((e) => e.pageId)).size;
        const offTopic = isOff(it, `${it.title}${it.current}`); const keep = it.kind === 'keep' || KEEP_TITLE.test(t.title);
        const c = classifyDefect({ ownFs: ownIds.map((id) => F.factById.get(id)), hasComp: compIds.length > 0, keep, offTopic, hasShot });
        // 我方頁面文字與「我方沒有」矛盾：改為待確認（潛在缺點），影響降一級，附上頁面原文供人工確認
        let contradicted = null;
        if (!keep && ABSENT.test(t.current) && !A11Y_AREA.test(`${it.area}${t.title}${t.current}`)) {
          contradicted = presentInOwnText(t.title, ownTexts);
          if (contradicted) { c.defectType = '潛在缺點'; c.cap = CAP['潛在缺點']; c.verify = `擷取頁面文字有「${contradicted}」，請確認是否已提供`; contra++; }
        }
        const location = [...new Set(ownEvidence.map((e) => pageLabel(pagesById.get(e.pageId))).filter(Boolean))].slice(0, 3);
        out.push({ offTopic, keep, area: it.area, ...t, ...c, location: location.length ? location : c.defectType === '潛在缺點' ? ['擷取頁面中未見'] : [],
          methods: [...new Set([...ownIds.map((id) => methodOf(F.factById.get(id))), ...(compIds.length ? ['競品差距'] : [])])],
          userImpact: clean(it.userImpact || ''), businessImpact: OVERCLAIM.test(it.businessImpact || '') ? '' : clean(it.businessImpact || ''), task: it.task, taskLabel: TASK_LABEL[it.task], impact: contradicted ? ({ 高: '中', 中: '低' }[it.impact] || it.impact) : it.impact, cost: it.cost, ownShots, compShots, confidence: confidenceOf(ownShots, compShots),
          ownEvidence, compEvidence, evidence: [...ownEvidence, ...compEvidence].slice(0, 6),
          sites: [...new Set([own.id, ...compIds.map((id) => F.factById.get(id).siteId)])].map(name),
          // 相容舊畫面、結論摘要：problem／benefit
          problem: t.current, benefit: t.metric });
      }
      // 標題相同的建議合併
      const merged = [];
      for (const it of out) {
        const key = it.title.replace(/[\s，。、]/g, '');
        if (merged.some((m) => m.title.replace(/[\s，。、]/g, '') === key)) { dropped++; continue; }
        merged.push(it);
      }
      // 主題內的建議先排；主題以外（其他發現）另外排序，不列為 P0
      const other = rankItems(merged.filter((x) => x.offTopic), { maxP0: 0 });
      const items = [...rankItems(merged.filter((x) => !x.offTopic)), ...other].map((x, i) => ({ id: `o${i + 1}`, ...x, basis: basisText(x) }));
      return { target: { siteId: own.id, name: own.name }, items, rejected, contradicted: contra, unverified, dataGaps: dedupeGaps((o.dataGaps || []).map(clean)), _dropped: dropped };
    },
  };
}
