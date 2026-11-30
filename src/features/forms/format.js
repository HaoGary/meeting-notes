// 表單中心共用格式工具
export const isoToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const fmtBytes = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1).replace(/\.0$/, '')} MB`);
export const fmtNumber = (n, decimals = 0) => (n == null || n === '' ? '' : Number(n).toLocaleString('zh-TW', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }));
export const fmtDateTime = (ms) => (ms ? new Date(ms).toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '—');
// 寬度選項（12 欄格線）
export const SPANS = [[3, '1/4'], [4, '1/3'], [6, '1/2'], [8, '2/3'], [9, '3/4'], [12, '整列']];
export const spanLabel = (n) => SPANS.find(([k]) => k === n)?.[1] || `${n}/12`;
