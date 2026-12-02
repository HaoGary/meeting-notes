// RWD Agent：同一頁 Desktop／Mobile 截圖對照，評估響應式設計
// 需要分析範圍同時包含 Desktop 與 Mobile；沒有成對截圖時標記資料不足、不呼叫模型
import { z } from 'zod';
import { COMMON_RULES, Evidence, SCALE_NOTE, cleanDeep, stripSeverity, suspiciousScores, dedupeGaps, knownGapsText } from './common.js';
import { estimateImageTokens, estimateTextTokens, pickKeyPages, screenshotTiles } from './context.js';
import { evidenceOk, sampleGaps, sufficiency } from './evidence.js';

export const RwdSchema = z.object({
  score: z.number().int().min(0).max(100).nullable().describe('響應式整體分數，0–100 分（不是 10 分制，例如 72）；無法判斷填 null'),
  confidence: z.enum(['high', 'medium', 'low']),
  scoreReason: z.string().describe('評分理由，1–2 句，寫出在哪一頁看到什麼'),
  scoreEvidence: z.array(Evidence).describe('評分依據，1–3 個，至少 1 個是 Mobile 截圖；score 為 null 時可為空陣列'),
  summary: z.string(),
  strengths: z.array(z.object({ text: z.string(), evidence: z.array(Evidence) })),
  issues: z.array(z.object({
    title: z.string(), severity: z.enum(['high', 'medium', 'low']), detail: z.string(), recommendation: z.string(), evidence: z.array(Evidence),
  })).describe('手機版問題，依嚴重度排序，2–6 條'),
  dataGaps: z.array(z.string()),
});

const INSTRUCTIONS = `你是行動版體驗專家，比較同一頁面的 Desktop（縮放為寬 1024）與 Mobile（寬 390）截圖，評估響應式設計。
${COMMON_RULES}
- 重點：版面是否改為單欄、文字是否過小、按鈕與連結是否夠大易點、主要功能（搜尋、預訂、聯絡）在手機首屏是否可見、是否需要橫向捲動、浮動元件是否遮擋內容、圖片是否變形。
- 每條問題的 evidence 要引用 Mobile 截圖（device=mobile），需要對照時再加上 Desktop。
- 截圖只是頁面的一部分（由上往下的前段），看不到的區塊不可評論。`;

export async function buildRwdSpec({ site, pages, devices, store, model, maxPages = 4, maxOutputTokens = 4000 }) {
  const sitePages = pages.filter((p) => p.site_id === site.id);
  const pagesById = new Map(sitePages.map((p) => [p.id, p]));
  const base = { agent: 'rwd', siteId: site.id, model, maxOutputTokens, schema: RwdSchema, instructions: INSTRUCTIONS,
    evidenceFields: ['strengths', 'issues'], evidenceScope: { siteIds: [site.id] }, pagesById };
  const insufficient = sufficiency('rwd', sitePages, { devices });
  if (insufficient) return { ...base, insufficient };
  const pairs = pickKeyPages(sitePages.filter((p) => p.shots?.desktop && p.shots?.mobile), { max: maxPages });
  const gaps = sampleGaps(sitePages);
  const content = [{ type: 'input_text', text: `網站：${site.name}（${site.origin}）\n${knownGapsText(gaps)}\n以下為 ${pairs.length} 個頁面的 Desktop／Mobile 截圖對照。` }];
  let est = estimateTextTokens(INSTRUCTIONS) + 200; let tiles = 0;
  for (const p of pairs) {
    content.push({ type: 'input_text', text: `\n── 頁面 ──\npageId: ${p.id}\n網址: ${p.url}\n分類: ${p.category}\nviewport 設定: ${p.meta?.viewportMeta || '未設定'}` });
    for (const device of ['desktop', 'mobile']) {
      let buf;
      try { buf = await store.download(p.shots[device]); } catch { gaps.push(`${p.path} 的 ${device} 截圖無法讀取`); continue; }
      const [t] = await screenshotTiles(buf, device, { maxTiles: 1 });
      if (!t) continue;
      content.push({ type: 'input_text', text: `[截圖] pageId=${p.id} device=${device}（頁面前段）` });
      content.push({ type: 'input_image', image: t.dataUrl, detail: 'high' });
      est += estimateImageTokens(t); tiles++;
    }
  }
  if (!tiles) return { ...base, insufficient: '截圖都無法讀取' };
  const order = { high: 0, medium: 1, low: 2 };
  return {
    ...base, input: [{ role: 'user', content }], estInputTokens: est, gaps, meta: { pages: pairs.map((p) => p.id), tiles },
    postProcess: (out) => {
      const o = cleanDeep(out, pagesById);
      const bad = suspiciousScores([o.score]);
      if (bad) o.dataGaps = [SCALE_NOTE, ...(o.dataGaps || [])];
      // 分數依據：至少要有 1 個有效的 Mobile 截圖，否則不評分
      const evidence = (o.scoreEvidence || []).filter((e) => evidenceOk(e, pagesById)).slice(0, 3);
      let score = Number.isInteger(o.score) && !bad ? o.score : null; let note = null;
      if (score != null && !evidence.some((e) => e.device === 'mobile')) { score = null; note = '沒有引用有效的 Mobile 截圖，不評分'; }
      const { scoreReason, scoreEvidence, ...rest } = o;
      return { ...rest, score, scoreDetail: { confidence: o.confidence, reason: scoreReason || '', evidence, ...(note ? { note } : {}) }, breakpoints: [], issues: o.issues.slice().sort((a, b) => order[a.severity] - order[b.severity]).map((x) => ({ ...x, title: stripSeverity(x.title) })),
        viewportMissing: pairs.filter((p) => !p.meta?.viewportMeta).map((p) => p.id), dataGaps: dedupeGaps(o.dataGaps, gaps) };
    },
  };
}
