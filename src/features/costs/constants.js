// 平台費用管理：分類、狀態、來源與格式化
// 分類顏色依固定順序取自已驗證的類別色盤（scripts/validate_palette.js：7 色全數通過；對比不足的顏色一律搭配文字標籤與表格）
export const CATEGORIES = [
  { key: 'ai_model', label: 'AI 模型 API', color: '#257de0' },
  { key: 'agents', label: 'Agents 執行', color: '#f47230' },
  { key: 'crawler', label: '網頁爬蟲／網站分析', color: '#00b894' },
  { key: 'database', label: '資料庫', color: '#f2a600' },
  { key: 'hosting', label: '雲端主機及儲存', color: '#ee7fac' },
  { key: 'third_party', label: '第三方 API', color: '#008a17' },
  { key: 'other', label: '其他服務', color: '#6a4ce2' },
];
export const CATEGORY = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));
export const STATUS = { actual: { label: '實際', hint: '依帳單或服務回報的實際金額' }, estimated: { label: '估算', hint: '依使用量估算，不是帳單金額' } };
export const SOURCE = { auto: '自動計算', manual: '手動登錄', import: 'CSV 匯入' };
export const SYNC_SOURCE = { recraft_vectorize: 'Recraft（AI 向量化使用紀錄）' };
export const CURRENCIES = ['TWD', 'USD', 'EUR', 'JPY', 'CNY', 'HKD'];
export const ACTUAL_COLOR = '#257de0';

export const twd = (n, { decimals } = {}) => {
  if (n == null || Number.isNaN(n)) return '—';
  const d = decimals ?? (n === 0 || Math.abs(n) >= 10 ? 0 : 2);
  return `NT$${Number(n).toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
};
export const money = (n, cur) => {
  if (n == null) return '—';
  const d = Math.abs(n) < 1 && n !== 0 ? 4 : 2;
  return `${Number(n).toLocaleString('en-US', { minimumFractionDigits: cur === 'TWD' || cur === 'JPY' ? 0 : 2, maximumFractionDigits: d })}`;
};
export const num = (n) => (n == null ? '—' : Number(n).toLocaleString('zh-TW'));
export const isoDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return isoDate(new Date(y, m - 1, d + n)); };
export const fmtTime = (ms) => (ms ? new Date(ms).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '—');

// 上個月資料是否不完整：最早一筆費用晚於上個月 1 日（系統中途才開始記錄）→ 不和上月比較
export function isLastMonthPartial(asOf, firstDate) {
  if (!asOf || !firstDate) return false;
  const [y, m] = String(asOf).split('-').map(Number);
  const start = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`;
  return String(firstDate).slice(0, 10) > start;
}
