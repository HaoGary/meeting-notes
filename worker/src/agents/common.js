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
- 提到頁面時用頁面標題或路徑，不要在文字中寫 pageId 或其縮寫（例如 16c2dd8f）。
- 無法從資料判斷的項目寫進 dataGaps，不要猜測；輸入中「已知資料缺口」已由系統記錄，不要重複。
- 一律使用繁體中文。`;

const UUID = /(?:pageId\s*[:=：]?\s*)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{8}(?:-[0-9a-f]{1,4})?\.\.\.)(?:\s*(?:device\s*[:=：]?\s*)?(?:desktop|mobile))?/gi;
// 短碼：pageId 16c2dd8f、pageId:8b9687fb...、16c2dd8f-xxxx…（模型常把 UUID 截短）
const SHORT_ID = /(pageId\s*[:=：]?\s*)?(?<![#\w-])([0-9a-f]{8})(?:-[0-9a-f]{1,12})*(?:\.\.\.|…)?(?![\w-])(?:\s*(?:device\s*[:=：]?\s*)?(?:desktop|mobile)\b)?/gi;
const LIST_SEP = /(「[^」]+」)(?:\s*[、,，]\s*\1)+/g; // 同一頁連續重複
export function cleanText(text, pagesById) {
  if (!text) return text;
  const pages = [...(pagesById?.values() || [])];
  const byPrefix = (id) => pages.find((p) => p.id === id || p.id.startsWith(id.replace(/(\.\.\.|…)$/, '').toLowerCase()));
  const label = (p) => `「${p.title?.split(/[｜|]/)[0]?.trim() || p.path}」`;
  return String(text).replace(UUID, (m, id) => { const p = byPrefix(id); return p ? label(p) : '該頁'; })
    .replace(SHORT_ID, (m, prefix, id) => { if (!prefix && /^\d+$/.test(id)) return m; const p = byPrefix(id); if (p) return label(p); return prefix ? '該頁' : m; })
    .replace(/(?:多個|各)?\s*pageId\s*/gi, '頁面').replace(LIST_SEP, '$1')
    .replace(/[（(]\s*(?:見|參見|例如)?\s*((?:「[^」]+」[、,，\s]*)+)\s*[)）]/g, '$1').replace(/[（(]\s*(見|參見|例如)?\s*[、,，]?\s*[)）]/g, '').replace(/\s{2,}/g, ' ').trim();
}

// 分數檢查：0–100 分；模型偶爾誤用 10 分制（例如給 7），這種分數不採用，改為 null 並記錄
export const SCALE_NOTE = '模型給出的分數疑似使用 10 分制，未採用，請以問題清單為準';
export const suspiciousScores = (list) => { const v = list.filter((n) => Number.isInteger(n)); return v.length > 0 && v.every((n) => n > 0 && n <= 10); };

// 標題結尾的嚴重度標記，例如「（高）」「(medium)」
export const stripSeverity = (t) => String(t || '').replace(/\s*[（(]\s*(高|中|低|high|medium|low)\s*[)）]\s*$/i, '').trim();

// 遞迴整理所有文字欄位（pageId、device、hex 等代碼欄位不動）
const KEEP = new Set(['pageId', 'device', 'hex', 'severity', 'confidence', 'value', 'priority', 'cost', 'id', 'token']);
export function cleanDeep(v, pagesById, key) {
  if (typeof v === 'string') return KEEP.has(key) ? v : cleanText(v, pagesById);
  if (Array.isArray(v)) return v.map((x) => cleanDeep(x, pagesById, key));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleanDeep(x, pagesById, k)]));
  return v;
}

// 已知缺口 → 去掉模型重複描述的缺口（以關鍵字比對）
export function dedupeGaps(modelGaps = [], knownGaps = [], max = 5) {
  const mobileKnown = knownGaps.some((g) => /Mobile/.test(g));
  return [...new Set(modelGaps.filter((g) => g && !(mobileKnown && /mobile|手機|行動/i.test(g))))].slice(0, max);
}

// 已知缺口文字（放在輸入開頭）
export const knownGapsText = (gaps) => `已知資料缺口（系統已記錄，不用重複）：${gaps.length ? gaps.join('；') : '無'}`;

// 市場研究模式（沒有我方網站）：刪除含「我方」的句子；字串陣列中變成空白的項目移除
export function dropOwnSentences(text) {
  const t = String(text ?? '');
  if (!t.includes('我方')) return t;
  return (t.match(/[^。！？；!?;]+[。！？；!?;]?/g) || []).filter((x) => !x.includes('我方')).join('').trim();
}
export function stripOwnDeep(v) {
  if (typeof v === 'string') return dropOwnSentences(v);
  if (Array.isArray(v)) return v.map(stripOwnDeep).filter((x) => !(typeof x === 'string' && !x) && !(x && typeof x === 'object' && 'text' in x && !x.text));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, stripOwnDeep(x)]));
  return v;
}
export function marketClean(agent, data) {
  if (!data || typeof data !== 'object') return data;
  const out = stripOwnDeep(data);
  if (agent === 'optimize' && Array.isArray(out.items)) out.items = out.items.filter((it) => it.title && it.problem);
  return out;
}

// 專案說明（建立專案時填寫的「說明」）：作為跨網站分析的重點；只影響 AI 分析，不影響擷取哪些頁面
// 產品定位與目標客群（專案設定，選填）：判斷「競品有、我方沒有」是缺點還是產品策略差異
export function profileText(project) {
  const st = project?.settings || {}; const c = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 150);
  const lines = [c(st.positioning) && `我方產品定位：${c(st.positioning)}`, c(st.audience) && `目標客群：${c(st.audience)}`].filter(Boolean);
  return lines.length ? `${lines.join('；')}（與定位、客群不符的競品功能是策略差異，不是我方缺點）` : null;
}
export function briefText(project) {
  const d = String(project?.description || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  return d ? `使用者的分析說明（請以此作為比較、建議與規劃的重點；只能依提供的資料判斷，說明中提到但資料裡看不到的內容不可推測或當成結論）：${d}` : null;
}

