// UI/UX Agent：依擷取的截圖（Vision）與頁面結構評估版面與使用者體驗
// 只根據提供的截圖與資料判斷；每一條優點與問題都必須引用 pageId（與截圖裝置）
import { z } from 'zod';
import { estimateImageTokens, estimateTextTokens, pageBrief, pickKeyPages, screenshotTiles } from './context.js';
import { sampleGaps, sufficiency } from './evidence.js';

export const SCORE_KEYS = {
  firstImpression: '第一印象（首屏資訊與視覺焦點）',
  navigation: '導覽與資訊架構',
  readability: '可讀性（字級、對比、段落、留白）',
  cta: '行動呼籲（主要按鈕是否明確、位置與文字）',
  trust: '信任感（品牌、保障、聯絡資訊、評價）',
  accessibility: '無障礙（對比、替代文字、可點擊區域、表單標籤）',
};

const Evidence = z.object({
  pageId: z.string().describe('必須是輸入資料中列出的 pageId'),
  device: z.enum(['desktop', 'mobile']).nullable().describe('依據來自哪個裝置的截圖；只依據文字資料時填 null'),
});
const Score = z.object({
  score: z.number().int().min(0).max(100).nullable().describe('0–100；資料不足以判斷時填 null'),
  confidence: z.enum(['high', 'medium', 'low']),
  reason: z.string().describe('評分理由，1–2 句'),
});
export const UiuxSchema = z.object({
  summary: z.string().describe('整體評估，3–5 句'),
  scores: z.object(Object.fromEntries(Object.keys(SCORE_KEYS).map((k) => [k, Score]))),
  strengths: z.array(z.object({ text: z.string(), evidence: z.array(Evidence) })).describe('做得好的地方，2–5 條'),
  issues: z.array(z.object({
    title: z.string(),
    severity: z.enum(['high', 'medium', 'low']),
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
3. 無法從資料判斷的評分項目，score 填 null、confidence 填 low，並在 dataGaps 說明原因。不要為了填滿而猜測分數。
4. 例如只有 Desktop 截圖時，不可評論手機版體驗，應在 dataGaps 註明。
5. severity：high＝明顯阻礙主要任務（找行程、預訂、聯絡）；medium＝造成困擾或降低信任；low＝細節改善。
6. 描述要具體（哪一頁、哪個區塊、什麼元素、什麼文字），建議要可執行。
7. 一律使用繁體中文。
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
  const content = [{ type: 'input_text', text: `網站：${site.name}（${site.origin}）\n以下是 ${key.length} 個關鍵頁面的資料與截圖。截圖已縮放，Desktop 寬 1024、Mobile 寬 390，每段為頁面由上往下的一段。` }];
  let tiles = 0; let est = estimateTextTokens(UIUX_INSTRUCTIONS) + 200;
  for (const p of key) {
    const brief = pageBrief(p);
    content.push({ type: 'input_text', text: `\n── 頁面 ──\n${brief}` });
    est += estimateTextTokens(brief);
    for (const device of ['desktop', 'mobile']) {
      if (!p.shots?.[device] || tiles >= maxTiles) continue;
      let buf;
      try { buf = await store.download(p.shots[device]); } catch { gaps.push(`${p.path} 的 ${device} 截圖無法讀取`); continue; }
      const n = device === 'desktop' && p.category === 'home' ? 2 : 1;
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
  return { ...base, input: [{ role: 'user', content }], estInputTokens: est, gaps, meta: { pages: key.map((p) => p.id), tiles } };
}

// 輸出整理成前端使用的格式：scores 為數字（或 null），詳細理由放在 scoreDetails
export function normalizeUiux(out) {
  const scores = {}; const scoreDetails = {};
  for (const k of Object.keys(SCORE_KEYS)) {
    const s = out.scores?.[k];
    scores[k] = Number.isInteger(s?.score) ? s.score : null;
    scoreDetails[k] = { confidence: s?.confidence || 'low', reason: s?.reason || '' };
  }
  const order = { high: 0, medium: 1, low: 2 };
  const issues = (out.issues || []).slice().sort((a, b) => order[a.severity] - order[b.severity]).map((x, i) => ({ id: `u${i + 1}`, ...x }));
  return { summary: out.summary, scores, scoreDetails, strengths: out.strengths || [], issues, dataGaps: out.dataGaps || [] };
}
