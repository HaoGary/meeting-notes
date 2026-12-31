// 台北時間格式（瀏覽器時區不同也顯示台北時間）
const TPE = { timeZone: 'Asia/Taipei', hour12: false };
const DATE_TIME = { ...TPE, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' };
const SHORT = { ...TPE, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' };

// 2026/12/31 12:11
export const fmtTpe = (t) => (t ? new Date(t).toLocaleString('zh-TW', DATE_TIME) : '—');
// 12/31 12:11
export const fmtTpeShort = (t) => (t ? new Date(t).toLocaleString('zh-TW', SHORT) : '—');
// 2026/12/31 12:11:05（含秒）
export const fmtTpeFull = (t) => (t ? new Date(t).toLocaleString('zh-TW', TPE) : '—');
