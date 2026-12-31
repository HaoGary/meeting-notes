// AI 市場情報中心：共用常數與數值計算（程式計算，不經 AI；資料不足時回傳 null，由畫面標示）
export const REGIONS = [['TW', '台灣'], ['JP', '日本'], ['CN', '中國'], ['US', '美國'], ['KR', '韓國'], ['SEA', '東南亞'], ['EU', '歐洲'], ['GLOBAL', '國際']];
export const REGION_LABEL = Object.fromEntries(REGIONS);
export const SOURCES = [['news', '新聞（Tavily）'], ['web', 'Google 搜尋補充（Serper）'], ['gov', '政府開放資料'], ['finance', '金融數據（FinMind、TWSE）']];
export const FREQUENCIES = [['daily', '每天'], ['weekly', '每週'], ['manual', '手動']];
export const IMPORTANCE = [['', '不通知'], ['high', '重大事件'], ['medium', '中度以上']];
export const PERIODS = [['1m', '1 個月', 30], ['3m', '3 個月', 91], ['6m', '6 個月', 182], ['1y', '1 年', 365], ['3y', '3 年', 1095]];
export const TABS = [['overview', '情報總覽'], ['trends', '產業趨勢'], ['data', '市場數據'], ['opportunity', '機會與風險'], ['research', 'AI 深度研究']];
export const MIN_POINTS = 5; // 少於這個點數不畫折線圖

const DAY = 864e5;
export const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
export const rangeOf = (key, now = Date.now()) => { const d = PERIODS.find((p) => p[0] === key)?.[2] ?? 365; return { from: isoDay(now - d * DAY), to: isoDay(now), days: d }; };
// 前一期間（同長度、緊接在前）
export const previousRange = ({ from, days }) => ({ from: isoDay(Date.parse(from) - days * DAY), to: isoDay(Date.parse(from) - DAY), days });

// 期間變化：第一筆與最後一筆；少於 2 筆回傳 null
export function change(points) {
  const p = (points || []).filter((x) => Number.isFinite(Number(x[1])));
  if (p.length < 2) return null;
  const first = Number(p[0][1]); const last = Number(p[p.length - 1][1]);
  return { first, last, firstDate: p[0][0], lastDate: p[p.length - 1][0], pct: first ? ((last - first) / first) * 100 : null, n: p.length };
}
export const average = (points) => { const v = (points || []).map((x) => Number(x[1])).filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };

// 核心結論（最多 3 點）：期間變化幅度最大的指標；只用實際數值，不做預測
export function topMoves(series, indicators, limit = 3) {
  const name = Object.fromEntries((indicators || []).map((i) => [i.key, i]));
  return (series || []).map((s) => ({ key: s.key, c: change(s.points) })).filter((x) => x.c && x.c.pct != null && name[x.key])
    .sort((a, b) => Math.abs(b.c.pct) - Math.abs(a.c.pct)).slice(0, limit)
    .map(({ key, c }) => ({ key, name: name[key].name, unit: name[key].unit, ...c }));
}

export const fmtNum = (v, d = 2) => (v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d }));
export const fmtPct = (v, d = 1) => (v == null || !Number.isFinite(Number(v)) ? '—' : `${v > 0 ? '+' : ''}${Number(v).toFixed(d)}%`);
// 月營收（千元）→ 億元
export const fmtRevenue = (k) => (k == null ? '—' : `${(Number(k) / 1e5).toLocaleString('zh-TW', { maximumFractionDigits: 2 })} 億`);
// 數值小數位：小於 1 的匯率（日圓、韓元）多顯示幾位
export const digitsOf = (v) => (Math.abs(v) < 0.1 ? 4 : Math.abs(v) < 10 ? 3 : 2);

// 依產業建議指標（使用者可改）：旅遊、航空看日圓美元與原油；製造業看美元人民幣與原油；金飾看黃金
export function suggestIndicators(industries = [], regions = []) {
  const s = new Set(['fx:USD']);
  const codes = industries.map(String);
  if (regions.includes('JP')) s.add('fx:JPY');
  if (regions.includes('CN')) s.add('fx:CNY');
  if (regions.includes('KR')) s.add('fx:KRW');
  if (regions.includes('EU')) s.add('fx:EUR');
  if (codes.some((c) => /^(49|50|51|52|79|55)/.test(c))) { s.add('oil:Brent'); s.add('fx:JPY'); }
  if (codes.some((c) => /^(0|1|2|3)/.test(c))) { s.add('oil:Brent'); s.add('fx:CNY'); }
  if (codes.some((c) => /^47/.test(c))) s.add('gold');
  return [...s];
}
export const emptyTopic = () => ({ name: '', shared: false, industries: [], regions: ['TW'], brands: [], products: [], keywords: [], excludes: [],
  sources: ['news', 'gov', 'finance'], frequency: 'daily', alerts: { minImportance: 'high', indicatorPct: 5 }, indicators: [], companies: [], active: true });
