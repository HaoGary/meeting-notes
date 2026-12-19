// P0 階段 B：區分「未驗證」與「缺點」、建議文字檢查
// - 未驗證：擷取範圍內看不到、無法確認的內容，不能當成缺點或改善建議的依據，改列在各網站的「未驗證項目」
// - 假設語氣：建議中出現「若、如果、可能…」代表沒有實際觀察到，該項建議剔除

export const UNVERIFIED = /(未確認|無法確認|未能確認|無法驗證|無法核實|未驗證|無法判斷|證據不足|資料不足|無從得知|無法得知|看不到|未擷取|未能擷取|未被擷取|擷取未發現|擷取中未|未在擷取|擷取資料中未|擷取內容中未|資料缺口|未觀察到|不確定|unverified)/i;
// 模型偶爾把類型標記寫進文字（「unverified:」「（observed）」）：移除
export const stripTypeTags = (t) => String(t || '').replace(/[（(]\s*(unverified|observed)\s*[)）]/gi, '').replace(/\b(unverified|observed)\s*[:：]\s*/gi, '').replace(/\s{2,}/g, ' ').replace(/\s+([，。、；])/g, '$1').trim();
export const HYPOTHETICAL = /(若|如果|假如|假設|可能|或許|也許|恐怕|建議確認|需確認|有待確認)/;

export const isUnverified = (t) => UNVERIFIED.test(String(t || ''));
// 系統擷取問題（不是網站本身的優缺點）：寫進資料限制
export const SYSTEM_ISSUE = /(擷取|截圖|爬取|抓取|樣本|判讀|手動上傳)/;
export const isSystemIssue = (t) => SYSTEM_ISSUE.test(String(t || ''));
// 未驗證項目文字：去掉標記、過長截斷
export const unverifiedText = (t, n = 80) => { const s = stripTypeTags(t); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
export const isHypothetical = (t) => HYPOTHETICAL.test(String(t || ''));

// 分析任務（與前端 constants.js 的 TASKS 一致）
export const TASK_LABEL = { find: '找到商品或內容', detail: '查看詳情', convert: '轉換', member: '會員' };
export const DEFAULT_TASKS = ['find', 'detail', 'convert'];

// 各網站的未驗證項目：去重、每站最多 8 條
export function mergeUnverified(...maps) {
  const out = {};
  for (const m of maps) for (const [siteId, list] of Object.entries(m || {})) {
    const cur = out[siteId] || (out[siteId] = []);
    for (const t of list || []) { const s = String(t || '').trim(); if (s && !cur.includes(s) && cur.length < 8) cur.push(s); }
  }
  return out;
}
export const addUnverified = (map, siteId, text) => { if (!siteId || !text) return; (map[siteId] ||= []).push(String(text).trim()); };

// 優先順序（程式計算）：影響程度 × 可信度；成本只用於同級內排序
const COST_ORDER = { 低: 0, 中: 1, 高: 2 };
export function confidenceOf(ownShots, compShots) {
  if (ownShots > 0 && compShots > 0) return '高';
  if (ownShots > 0 || compShots > 0) return '中';
  return '低';
}
export function rankItems(items, { maxP0 = 3 } = {}) {
  // 延續既有優勢（keep）不是缺口：最高 P2
  const base = (x) => (x.keep ? 'P2' : x.impact === '高' && x.confidence !== '低' ? 'P0' : x.impact === '中' || x.impact === '高' ? 'P1' : 'P2');
  const sorted = items.map((x) => ({ ...x, priority: base(x) }))
    .sort((a, b) => a.priority.localeCompare(b.priority) || (COST_ORDER[a.cost] ?? 1) - (COST_ORDER[b.cost] ?? 1));
  let p0 = 0;
  for (const x of sorted) if (x.priority === 'P0' && ++p0 > maxP0) x.priority = 'P1';
  return sorted.sort((a, b) => a.priority.localeCompare(b.priority) || (COST_ORDER[a.cost] ?? 1) - (COST_ORDER[b.cost] ?? 1));
}
export const basisText = (x) => `影響${x.impact}・可信度${x.confidence}（我方 ${x.ownShots} 張、競品 ${x.compShots} 張截圖）・成本${x.cost}`;
