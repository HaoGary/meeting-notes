// 單站分析快取（RAG 第 1 階段）：同一網站內容未變時沿用單站分析結果，不重複呼叫 AI
// - 只快取網站架構（research）與功能（function）；響應式只看截圖、截圖分析專案不快取
// - 有手動截圖的網站也快取：比對碼加入手動截圖（檔案、說明、價格）與已更換截圖的檔案，任一改變就重新分析
// - 比對碼 = 送給 AI 的文字內容（pageId 換成網址路徑，跨專案可比對）＋指令＋輸出格式＋模型＋版本
//   截圖不列入（每次擷取的像素都不同）；內容、指令、輸出格式或模型任一有變就不會命中
// - 沿用時，結果引用的 pageId 依網址路徑換成新專案的頁面；新專案沒有的頁面移除該引用
import { createHash } from 'node:crypto';
import { z } from 'zod';

export const CACHE_AGENTS = ['research', 'function'];
export const CACHE_DAYS = 30;
// 單站結果的後處理（normalize、postProcess）有改動、但指令與輸出格式沒變時，調高這個數字讓舊快取失效
export const CACHE_VERSION = 1;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export function originKey(site) {
  try { return new URL(site.origin || site.url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return null; }
}

// 頁面的對應鍵：一般頁面用網址路徑（跨專案可比對）；手動頁面路徑都相同（/（手動上傳）），改用各自的 manual:// 網址
export const pageKeyOf = (p) => (p?.source === 'manual' && p.url ? p.url : p?.path);

// 截圖的比對資料（截圖像素不列入，但使用者提供的截圖要列入）：手動頁面的檔案、類型、說明、網址、價格；系統頁面已更換的截圖檔案
export function imageKeyOf(sitePages = []) {
  const rows = [];
  for (const p of sitePages) {
    if (p.source === 'manual' && p.status === 'done') rows.push(['m', p.url || p.id, p.category, p.shots || {}, p.meta?.note || null, p.meta?.forUrl || null, p.meta?.prices || null]);
    else if (p.meta?.replacedShots) rows.push(['r', p.path, Object.keys(p.meta.replacedShots).sort().map((d) => [d, p.shots?.[d] || null])]);
  }
  return rows.length ? JSON.stringify(rows.sort((a, b) => String(a[1]).localeCompare(String(b[1])))) : '';
}

export function fingerprintOf(spec, pagesById, imageKey = '') {
  const texts = (spec.input || []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((c) => c.type === 'input_text')
    .map((c) => c.text.replace(UUID, (id) => (pagesById.has(id) ? `@${pageKeyOf(pagesById.get(id))}` : id)));
  let schema = '';
  try { schema = JSON.stringify(z.toJSONSchema(spec.schema)); } catch { schema = ''; }
  return createHash('sha256').update(JSON.stringify([CACHE_VERSION, spec.model, spec.instructions, schema, texts, ...(imageKey ? [imageKey] : [])])).digest('hex');
}

// 結果中引用到的頁面：pageId → 網址路徑
export function pagePathsOf(data, pagesById) {
  const out = {};
  const walk = (v) => {
    if (typeof v === 'string') { if (pagesById.has(v)) out[v] = pageKeyOf(pagesById.get(v)); return; }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(data);
  return out;
}

const DROP = Symbol('drop');
/**
 * 把快取結果中的舊 pageId 換成新專案的頁面
 * pagePaths：舊 pageId → 路徑；pages：新專案這個網站的頁面（成功擷取的）
 * 陣列中的舊 pageId（或 pageId 指向舊頁面的物件）找不到對應頁面時移除；物件屬性則改為 null
 */
export function remapPages(data, pagePaths, pages) {
  const byPath = new Map(pages.filter((p) => p.status === 'done').map((p) => [pageKeyOf(p), p.id]));
  const map = (id) => (id in pagePaths ? (byPath.get(pagePaths[id]) ?? DROP) : id);
  let dropped = 0;
  const walk = (v) => {
    if (typeof v === 'string') return map(v);
    if (Array.isArray(v)) {
      return v.map((x) => {
        const r = walk(x);
        // 依據物件（只有 pageId、device）的頁面不存在 → 移除；流程步驟等其他物件保留，pageId 改為 null
        const evidenceOnly = r && typeof r === 'object' && !Array.isArray(r) && Object.keys(r).every((k) => ['pageId', 'device', 'siteId'].includes(k));
        if (evidenceOnly && r.pageId === null && x?.pageId != null) return DROP;
        return r;
      }).filter((x) => { if (x === DROP) { dropped++; return false; } return true; });
    }
    if (v && typeof v === 'object') {
      const o = {};
      for (const [k, x] of Object.entries(v)) { const r = walk(x); o[k] = r === DROP ? null : r; }
      return o;
    }
    return v;
  };
  return { data: walk(data), dropped };
}
