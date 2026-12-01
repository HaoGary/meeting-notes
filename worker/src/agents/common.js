// Agent 共用：依據格式、文字整理、共通規則
import { z } from 'zod';

export const Evidence = z.object({
  pageId: z.string().describe('必須是輸入資料中列出的 pageId'),
  device: z.enum(['desktop', 'mobile']).nullable().describe('依據來自哪個裝置的截圖；只依據文字資料時填 null'),
});
export const PageRef = z.object({ pageId: z.string().describe('必須是輸入資料中列出的 pageId') });

export const COMMON_RULES = `共通規則（必須遵守）：
- 只能根據輸入提供的資料（與截圖）判斷，不可依據你對品牌的既有印象，也不可推測看不到的內容（載入速度、後台流程、轉換率、登入後頁面）。
- 引用依據時只能使用輸入中列出的 pageId，不可編造。
- 提到頁面時用頁面標題或路徑，不要在文字中寫 pageId。
- 無法從資料判斷的項目寫進 dataGaps，不要猜測；輸入中「已知資料缺口」已由系統記錄，不要重複。
- 一律使用繁體中文。`;

const UUID = /(?:pageId\s*[:=：]?\s*)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{8}(?:-[0-9a-f]{1,4})?\.\.\.)(?:\s*(?:device\s*[:=：]?\s*)?(?:desktop|mobile))?/gi;
export function cleanText(text, pagesById) {
  if (!text) return text;
  const byPrefix = (id) => [...(pagesById?.values() || [])].find((p) => p.id === id || p.id.startsWith(id.replace(/\.\.\.$/, '')));
  return String(text).replace(UUID, (m, id) => { const p = byPrefix(id); return p ? `「${p.title?.split(/[｜|]/)[0]?.trim() || p.path}」` : '該頁'; })
    .replace(/[（(]\s*(?:見|參見|例如)?\s*((?:「[^」]+」[、,，\s]*)+)\s*[)）]/g, '$1').replace(/[（(]\s*(見|參見|例如)?\s*[、,，]?\s*[)）]/g, '').replace(/\s{2,}/g, ' ').trim();
}

// 遞迴整理所有文字欄位（pageId、device、hex 等代碼欄位不動）
const KEEP = new Set(['pageId', 'device', 'hex', 'severity', 'confidence', 'value', 'priority', 'cost', 'id', 'token']);
export function cleanDeep(v, pagesById, key) {
  if (typeof v === 'string') return KEEP.has(key) ? v : cleanText(v, pagesById);
  if (Array.isArray(v)) return v.map((x) => cleanDeep(x, pagesById, key));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleanDeep(x, pagesById, k)]));
  return v;
}

// 已知缺口 → 去掉模型重複描述的缺口（以關鍵字比對）
export function dedupeGaps(modelGaps = [], knownGaps = []) {
  const mobileKnown = knownGaps.some((g) => /Mobile/.test(g));
  return [...new Set(modelGaps.filter((g) => g && !(mobileKnown && /mobile|手機|行動/i.test(g))))];
}

// 已知缺口文字（放在輸入開頭）
export const knownGapsText = (gaps) => `已知資料缺口（系統已記錄，不用重複）：${gaps.length ? gaps.join('；') : '無'}`;
