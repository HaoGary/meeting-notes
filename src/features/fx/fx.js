// 匯率資訊：臺灣銀行牌告匯率的方向、換算與漲跌（全部程式計算，不呼叫 AI）
// - 銀行買入：你把外幣賣給銀行（外幣換台幣）；銀行賣出：你向銀行買外幣（台幣換外幣）
// - 漲跌與走勢以「銀行賣出」價計算；沒有報價（null）不補值
export const BOT_NAMES = {
  USD: '美金', HKD: '港幣', GBP: '英鎊', AUD: '澳幣', CAD: '加拿大幣', SGD: '新加坡幣', CHF: '瑞士法郎', JPY: '日圓', ZAR: '南非幣',
  SEK: '瑞典幣', NZD: '紐元', THB: '泰幣', PHP: '菲國比索', IDR: '印尼幣', EUR: '歐元', KRW: '韓元', VND: '越南盾', MYR: '馬來幣', CNY: '人民幣',
};
export const DEFAULT_CODES = ['USD', 'JPY', 'EUR', 'CNY', 'HKD'];
export const PERIODS = [[7, '7 日'], [30, '30 日'], [90, '90 日'], [365, '1 年']];
export const SOURCE_URL = 'https://rate.bot.com.tw/xrt?Lang=zh-TW';
const n = (v) => (v == null || !Number.isFinite(Number(v)) || Number(v) <= 0 ? null : Number(v));
const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;

export const quoteOf = (r, mode) => (mode === 'cash' ? { buy: n(r?.cb), sell: n(r?.cs) } : { buy: n(r?.sb), sell: n(r?.ss) });

// direction：twd2fx 台幣換外幣（÷ 銀行賣出）；fx2twd 外幣換台幣（× 銀行買入）
export function convert(amount, direction, r, mode) {
  const q = quoteOf(r, mode); const a = Number(amount);
  const side = direction === 'twd2fx' ? 'sell' : 'buy'; const rate = q[side];
  if (!(a > 0) || rate == null) return { value: null, rate, side };
  return { value: direction === 'twd2fx' ? round(a / rate, 2) : round(a * rate, 2), rate, side };
}

export function changeOf(r, prev, mode) {
  const a = quoteOf(r, mode).sell; const b = quoteOf(prev, mode).sell;
  if (a == null || b == null) return null;
  return { diff: round(a - b, 6), pct: round(((a - b) / b) * 100, 2) };
}

export const seriesOf = (points, mode) => (points || []).map(([d, r]) => [d, quoteOf(r, mode).sell]).filter((p) => p[1] != null);

export const digitsOf = (v) => (v == null ? 2 : v < 0.1 ? 5 : v < 1 ? 4 : v < 10 ? 3 : 2);
// 牌告匯率照臺灣銀行公布的位數顯示（最多 5 位小數），不四捨五入成較少位數
export const fmtRate = (v) => (v == null ? '—' : Number(v).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 5 }));
