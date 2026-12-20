// UI/UX Agent：依擷取的截圖（Vision）與頁面結構評估版面與使用者體驗
// 只根據提供的截圖與資料判斷；每一條優點與問題都必須引用 pageId（與截圖裝置）
import { z } from 'zod';
import { estimateImageTokens, estimateTextTokens, isHome, pageBrief, pickKeyPages, screenshotTiles } from './context.js';
import { evidenceOk } from './evidence.js';
import { sampleGaps, sufficiency } from './evidence.js';
import { cleanText, stripSeverity, Evidence, SCALE_NOTE, suspiciousScores } from './common.js';
export { cleanText };

export const SCORE_KEYS = {
  firstImpression: '第一印象（首屏資訊與視覺焦點）',
  navigation: '導覽與資訊架構',
  readability: '可讀性（字級、對比、段落、留白）',
  cta: '行動呼籲（主要按鈕是否明確、位置與文字）',
  trust: '信任感（品牌、保障、聯絡資訊、評價）',
  accessibility: '無障礙（對比、替代文字、可點擊區域、表單標籤）',
};

const Score = z.object({
  score: z.number().int().min(0).max(100).nullable().describe('0–100 分（不是 10 分制）；資料不足以判斷時填 null'),
  confidence: z.enum(['high', 'medium', 'low']),
  reason: z.string().describe('評分理由，1–2 句，寫出在哪一頁看到什麼'),
  evidence: z.array(Evidence).describe('評分依據的頁面與截圖，1–3 個；score 為 null 時可為空陣列'),
});
// UX 啟發式原則（Nielsen 10 條）：每個問題標示違反哪一條
export const HEURISTICS = ['系統狀態可見', '符合使用者的語言與習慣', '使用者掌控與自由', '一致性與標準', '預防錯誤', '辨識優於記憶', '彈性與效率', '簡潔的設計', '協助辨識與修正錯誤', '說明與文件'];
export const UiuxSchema = z.object({
  summary: z.string().describe('整體評估，3–5 句'),
  scores: z.object(Object.fromEntries(Object.keys(SCORE_KEYS).map((k) => [k, Score]))),
  strengths: z.array(z.object({ text: z.string(), evidence: z.array(Evidence) })).describe('做得好的地方，2–5 條'),
  issues: z.array(z.object({
    title: z.string(),
    severity: z.enum(['high', 'medium', 'low']),
    heuristic: z.enum(HEURISTICS).describe('違反的 UX 啟發式原則（選最主要的 1 條）'),
    detail: z.string().describe('觀察到的具體現象（位置、元素、文字）'),
    recommendation: z.string().describe('具體改善建議'),
    evidence: z.array(Evidence),
  })).describe('使用者體驗問題，依嚴重度排序，3–8 條'),
  dataGaps: z.array(z.string()).describe('因資料不足而無法判斷的項目'),
});

export const UIUX_INSTRUCTIONS = `你是資深 UX 研究員，正在評估一個旅遊／電商網站的使用者介面與體驗。
規則（必須遵守）：
1. 只能根據輸入提供的截圖與頁面資料判斷，不可依據你對該品牌的既有印象，也不可推測看不到的內容（例如載入速度、後台流程、轉換率、登入後頁面）。
2. 每一條優點與問題都要在 evidence 引用 pageId；引用截圖時 device 必須是該頁實際提供截圖的裝置；只依據文字資料時 device 填 null。不可編造 pageId。
3. 每個評分都要在 evidence 引用 1–3 個實際看過的頁面截圖；firstImpression 必須依首頁（分類標示為「首頁」的頁面）判斷並引用首頁。分數為 0–100 分。無法從資料判斷的評分項目，score 填 null、confidence 填 low，並在 dataGaps 說明原因。不要為了填滿而猜測分數。
4. 例如只有 Desktop 截圖時，不可評論手機版體驗，應在 dataGaps 註明。
5. severity：high＝明顯阻礙主要任務（找行程、預訂、聯絡）；medium＝造成困擾或降低信任；low＝細節改善。
6. 描述要具體（哪一頁、哪個區塊、什麼元素、什麼文字），建議要可執行。提到頁面時用頁面標題或路徑（例如「首頁」「/search 搜尋頁」），不要在文字中寫 pageId。
7. 問題必須是在截圖或資料中「實際觀察到」的現象；看不到、無法驗證的事情（例如鍵盤操作、ARIA、載入速度）不可列為問題，只能寫進 dataGaps。
8. 每個問題標示違反的 UX 啟發式原則（heuristic），選最主要的 1 條；不符合任何一條的不是 UX 問題。
9. 依圖片缺 alt 等統計數據推論的無障礙問題，severity 最高為 medium。
10. 輸入中「已知資料缺口」已由系統記錄，dataGaps 不要重複這些內容。
11. 一律使用繁體中文。
評分項目：
${Object.entries(SCORE_KEYS).map(([k, v]) => `- ${k}：${v}`).join('\n')}`;

/**
 * 建立一個網站的 UI/UX Agent 規格
 * deps: { store, model, maxPages, devices }
 */
export async function buildUiuxSpec({ site, pages, devices, store, model, maxPages = 5, maxTiles = 10, maxOutputTokens = 6000 }) {
  const sitePages = pages.filter((p) => p.site_id === site.id);
  const base = { agent: 'uiux', siteId: site.id, model, maxOutputTokens, schema: UiuxSchema, instructions: UIUX_INSTRUCTIONS,
    evidenceFields: ['strengths', 'issues'], evidenceScope: { siteIds: [site.id] }, pagesById: new Map(sitePages.map((p) => [p.id, p])) };
  const insufficient = sufficiency('uiux', sitePages, { devices });
  if (insufficient) return { ...base, insufficient };

  const key = pickKeyPages(sitePages, { max: maxPages });
  const gaps = sampleGaps(sitePages);
  const hasMobile = key.some((p) => p.shots?.mobile);
  if (!hasMobile) gaps.push('沒有 Mobile 截圖，未評估手機版體驗');

  // 截圖：每頁 Desktop 1 段＋Mobile 1 段，首頁 Desktop 多 1 段；總數不超過 maxTiles
  const content = [{ type: 'input_text', text: `網站：${site.name}（${site.origin}）\n以下是 ${key.length} 個關鍵頁面的資料與截圖。截圖已縮放，Desktop 寬 1024、Mobile 寬 390，每段為頁面由上往下的一段。\n已知資料缺口（系統已記錄，不用重複）：${gaps.length ? gaps.join('；') : '無'}` }];
  let tiles = 0; let est = estimateTextTokens(UIUX_INSTRUCTIONS) + 200;
  for (const p of key) {
    const brief = pageBrief(p);
    content.push({ type: 'input_text', text: `\n── 頁面 ──\n${brief}` });
    est += estimateTextTokens(brief);
    for (const device of ['desktop', 'mobile']) {
      if (!p.shots?.[device] || tiles >= maxTiles) continue;
      let buf;
      try { buf = await store.download(p.shots[device]); } catch { gaps.push(`${p.path} 的 ${device} 截圖無法讀取`); continue; }
      const n = device === 'desktop' && isHome(p) ? 2 : 1;
      const list = (await screenshotTiles(buf, device, { maxTiles: n })).slice(0, maxTiles - tiles);
      list.forEach((t, i) => {
        content.push({ type: 'input_text', text: `[截圖] pageId=${p.id} device=${device} 第 ${i + 1} 段（縮放後 y=${t.offsetY}–${t.offsetY + t.height}px）` });
        content.push({ type: 'input_image', image: t.dataUrl, detail: 'high' });
        est += estimateImageTokens(t);
      });
      tiles += list.length;
    }
  }
  if (!tiles) return { ...base, insufficient: '關鍵頁面的截圖都無法讀取' };
  return { ...base, input: [{ role: 'user', content }], estInputTokens: est, gaps, meta: { pages: key.map((p) => p.id), tiles },
    postProcess: (out) => normalizeUiux(out, { pagesById: base.pagesById, knownGaps: gaps }) };
}

// 輸出整理成前端使用的格式：scores 為數字（或 null），詳細理由放在 scoreDetails
// 文字中若出現 pageId（UUID）改成頁面路徑；與系統已知缺口重複的 dataGaps 移除
export function normalizeUiux(out, { pagesById, knownGaps = [] } = {}) {
  const clean = (t) => cleanText(t, pagesById);
  const scores = {}; const scoreDetails = {};
  let droppedScores = 0;
  const home = [...(pagesById?.values() || [])].find(isHome);
  for (const k of Object.keys(SCORE_KEYS)) {
    const s = out.scores?.[k];
    // 依據：只保留真實存在、該裝置有截圖的頁面；分數沒有有效依據就不採用
    const evidence = (s?.evidence || []).filter((e) => evidenceOk(e, pagesById || new Map())).slice(0, 3);
    let score = Number.isInteger(s?.score) ? s.score : null; let note = null;
    if (score != null && !evidence.length) { score = null; note = '沒有有效的依據頁面，不評分'; droppedScores++; }
    else if (score != null && k === 'firstImpression' && home && !evidence.some((e) => e.pageId === home.id)) { score = null; note = '第一印象需依首頁判斷，但評分沒有引用首頁，不評分'; droppedScores++; }
    scores[k] = score;
    scoreDetails[k] = { confidence: s?.confidence || 'low', reason: clean(s?.reason || ''), evidence, ...(note ? { note } : {}) };
  }
  const bad = suspiciousScores(Object.keys(SCORE_KEYS).map((k) => out.scores?.[k]?.score));
  if (bad) for (const k of Object.keys(scores)) scores[k] = null;
  const order = { high: 0, medium: 1, low: 2 };
  const issues = (out.issues || []).slice().sort((a, b) => order[a.severity] - order[b.severity])
    .map((x, i) => ({ id: `u${i + 1}`, ...x, title: stripSeverity(clean(x.title)), detail: clean(x.detail), recommendation: clean(x.recommendation) }));
  const mobileKnown = knownGaps.some((g) => /Mobile/.test(g));
  const gaps = [...new Set([...(bad ? [SCALE_NOTE] : []), ...(out.dataGaps || [])].map(clean).filter((g) => g && !(mobileKnown && /mobile|手機|行動/i.test(g))))].slice(0, 5);
  return { summary: clean(out.summary), scores, scoreDetails, strengths: (out.strengths || []).map((x) => ({ ...x, text: clean(x.text) })), issues, dataGaps: gaps, ...(droppedScores ? { _dropped: droppedScores } : {}) };
}
