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

// ── 使用中的 API：餘額／額度狀態（資料來自 cost_api_status，migration 20270119090000） ──
// 餘額：管理員登錄的預付餘額 − 登錄後的費用紀錄（系統估算）；低於提醒門檻（未設定時為登錄餘額的 20%）建議加值
// 額度：官方回報（Tavily）或系統紀錄的已用量；達 80% 建議加值
export const QUOTA_WARN = 0.8;
export function apiStatusOf(s) {
  if (s?.balance != null) {
    const remaining = Math.round((Number(s.balance) - Number(s.spentSince || 0)) * 10000) / 10000;
    const alert = s.balanceAlert != null ? Number(s.balanceAlert) : Number(s.balance) * 0.2;
    const tone = remaining <= 0 ? 'error' : remaining <= alert ? 'warn' : 'ok';
    return { kind: 'balance', remaining, alert, tone, label: tone === 'error' ? '可能已用完' : tone === 'warn' ? '建議加值' : '正常' };
  }
  if (s?.quotaLimit != null && Number(s.quotaLimit) > 0) {
    const used = Number(s.quotaUsed || 0); const limit = Number(s.quotaLimit);
    const pct = Math.round((used / limit) * 1000) / 10;
    const tone = used >= limit ? 'error' : used / limit >= QUOTA_WARN ? 'warn' : 'ok';
    return { kind: 'quota', used, limit, pct, official: !!s.quotaAt, tone, label: tone === 'error' ? '額度已用完' : tone === 'warn' ? '建議加值' : '正常' };
  }
  return { kind: 'none', tone: 'default', label: '未登錄餘額' };
}
const API_UNIT = { tavily: '額度', serper: '次搜尋', recraft: '次', higgsfield: '張', 'google-gemini': '次' };
export function usageText(s) {
  if (Number(s?.monthTokens) > 0) { const t = Number(s.monthTokens); return t >= 1e6 ? `${(t / 1e6).toFixed(2)}M tokens` : `${(t / 1e3).toFixed(1)}K tokens`; }
  if (!Number(s?.monthCount)) return '本月未使用';
  return `${Number(s.monthCount).toLocaleString('zh-TW')} ${s.unitLabel || API_UNIT[s.id] || '次'}`;
}
