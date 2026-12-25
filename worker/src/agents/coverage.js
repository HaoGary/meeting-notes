// 資料完整度：依分析任務檢查各網站是否擷取到關鍵頁面類型，自動產生資料限制
import { keyOf } from '../discover.js';
import { DEFAULT_TASKS } from './verify.js';

const NEED = { find: { cats: ['search'], label: '搜尋結果頁', alt: ['listing'] }, detail: { cats: ['detail'], label: '商品詳情頁' }, convert: { cats: ['form', 'contact'], label: '表單或聯絡頁' }, member: { cats: ['auth'], label: '會員頁' } };

/**
 * sites：納入分析的網站；pages：各站頁面（含 category、source、status、url）；tasks：專案勾選的分析任務
 * 回傳一句一條的資料限制
 */
export function coverageLimits({ sites, pages, tasks = DEFAULT_TASKS, keyword = '' }) {
  const out = [];
  for (const s of sites) {
    const done = pages.filter((p) => p.site_id === s.id && p.status === 'done');
    if (!done.length) continue; // 沒有頁面的網站另有「資料不足」說明
    const parts = []; const missing = []; const manual = [];
    for (const t of tasks) {
      const need = NEED[t]; if (!need) continue;
      const hit = done.filter((p) => need.cats.includes(p.category));
      if (!hit.length) missing.push(`${need.label}${need.alt && done.some((p) => need.alt.includes(p.category)) ? '（只有分類列表頁）' : ''}`);
      else if (hit.every((p) => p.source === 'manual' && p.meta?.capture !== 'browser')) manual.push(`${need.label} ${hit.length} 張`); // 瀏覽器擷取有頁面文字，不算「只有手動截圖」
    }
    if (missing.length) parts.push(`未擷取到${missing.join('、')}`);
    if (manual.length) parts.push(`只有手動截圖（${manual.join('、')}）`);
    // 只差追蹤參數的重複頁面
    const keys = done.filter((p) => p.source !== 'manual').map((p) => keyOf(p.url));
    const dup = keys.length - new Set(keys).size;
    if (dup > 0) parts.push(`${keys.length} 個擷取頁面中有 ${dup} 頁重複`);
    // 走查只在新版擷取（有技術檢測數據）後才判斷；還沒重新擷取的網站不列
    if (keyword && done.some((p) => p.meta?.perf) && !done.some((p) => p.meta?.walk)) parts.push(`無法自動完成搜尋走查（關鍵字「${keyword}」）`);
    if (parts.length) out.push(`${s.name}：${parts.join('；')}`);
  }
  return out;
}
