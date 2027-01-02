// AI 市場情報：共用常數與數值計算（程式計算，不經 AI；資料不足時回傳 null，由畫面標示）
export const REGIONS = [['TW', '台灣'], ['JP', '日本'], ['CN', '中國'], ['US', '美國'], ['KR', '韓國'], ['SEA', '東南亞'], ['EU', '歐洲'], ['GLOBAL', '國際']];
export const REGION_LABEL = Object.fromEntries(REGIONS);
export const SOURCES = [['news', '新聞（Tavily）'], ['web', 'Google 搜尋補充（Serper）'], ['gov', '政府開放資料'], ['finance', '金融數據（證交所、中央銀行等公開資料）']];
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
// 資料來源（點的 extra.src 標記）：同一指標只顯示目前來源的點
//   customs：關務署每旬報關匯率（美元以外的匯率）；eia：美國能源資訊署原油現貨價（經 FRED）；wb：世界銀行黃金月平均價；cbc：中央銀行美元收盤匯率
export const CUSTOMS_SOURCE = '關務署 每旬報關匯率';
export const OIL_SOURCE = '美國能源資訊署 EIA（經 FRED）';
export const GOLD_SOURCE = '世界銀行 商品價格（Pink Sheet）';
export const CBC_SOURCE = '中央銀行 銀行間收盤匯率';
const SRC = { customs: CUSTOMS_SOURCE, eia: OIL_SOURCE, wb: GOLD_SOURCE, cbc: CBC_SOURCE };
export const licensedSeries = (list) => (list || []).map((s) => {
  const src = s?.points?.map((p) => p?.[2]?.src).find((x) => SRC[x]);
  if (src) return { ...s, source: SRC[src], points: s.points.filter((p) => p?.[2]?.src === src) };
  return s;
});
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

// ── 第 2 階段：新聞情報 ──
export const CATEGORIES = [['competitor', '競爭動態'], ['product', '產品與服務'], ['price', '價格'], ['demand', '需求與消費'], ['policy', '法規政策'], ['supply', '供應鏈'], ['macro', '總體經濟'], ['tech', '技術']];
export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES);
export const LEVELS = [['high', '高'], ['medium', '中'], ['low', '低']];
export const LEVEL_LABEL = Object.fromEntries(LEVELS);
export const ITEM_DAYS = [[7, '7 天'], [30, '30 天'], [90, '90 天']];
const RANK = { high: 0, medium: 1, low: 2 };

// 情報總覽核心結論：重要性高→中、最近的優先，最多 3 則；低重要性不列入
export const topItems = (items, limit = 3) => (items || []).filter((i) => i.importance !== 'low')
  .sort((a, b) => RANK[a.importance] - RANK[b.importance] || String(b.lastSeen || '').localeCompare(String(a.lastSeen || ''))).slice(0, limit);

// 產業趨勢（程式計算）：近 4 週情報數與基準（之前最多 12 週、換算為每 4 週）比較
// 收集歷史少於 8 週時不判斷方向（資料不足）；熱度是整理後的情報則數，不等於市場需求
export const TREND_MIN_WEEKS = 8;
const WEEK = 7 * DAY;
const mondayOf = (t) => { const d = new Date(t); const w = (d.getUTCDay() + 6) % 7; return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - w); };
export function trendRows({ weeks = [], from, firstRunAt }, now = Date.now()) {
  const end = mondayOf(now); const start = from ? Date.parse(`${from}T00:00:00Z`) : end - 25 * WEEK;
  const list = []; for (let t = start; t <= end; t += WEEK) list.push(isoDay(t));
  const history = firstRunAt ? Math.max(0, Math.floor((end - mondayOf(firstRunAt)) / WEEK) + 1) : 0;
  const enough = history >= TREND_MIN_WEEKS;
  const cats = [...new Set(weeks.map((w) => w.category))];
  const rows = cats.map((c) => {
    const counts = list.map((w) => weeks.filter((x) => x.week === w && x.category === c).reduce((n, x) => n + x.items, 0));
    const current = counts.slice(-4).reduce((a, b) => a + b, 0);
    const baseWeeks = Math.min(12, Math.max(0, history - 4));
    const base = counts.slice(-4 - baseWeeks, -4);
    const baseline = baseWeeks ? (base.reduce((a, b) => a + b, 0) / baseWeeks) * 4 : null;
    let direction = null;
    if (enough) {
      if (baseline === 0 && current >= 2) direction = 'new';
      else if (current >= Math.max(3, baseline * 1.5)) direction = 'up';
      else if (baseline >= 2 && current <= baseline * 0.5) direction = 'down';
      else direction = 'flat';
    }
    return { category: c, counts, current, baseline: baseline == null ? null : Math.round(baseline * 10) / 10, direction, high: weeks.filter((x) => x.category === c && list.slice(-4).includes(x.week)).reduce((n, x) => n + x.high, 0) };
  }).sort((a, b) => b.current - a.current || (b.baseline || 0) - (a.baseline || 0));
  return { weeks: list, rows, history, enough };
}
export const DIRECTION_LABEL = { up: '升溫', down: '降溫', new: '新出現', flat: '持平' };

// ── 第 3 階段：機會與風險（程式計算，沿用已分析的情報，不再呼叫 AI） ──
// 影響：AI 判斷的影響程度（aiImpact）；舊版資料庫沒有回傳時，由重要性推回（未確認的情報重要性會降一級）
export const impactOf = (i) => {
  if (i.aiImpact) return i.aiImpact;
  if (i.confirmed) return i.importance;
  return i.importance === 'medium' ? 'high' : 'low';
};
// 可信度：政府網站或 3 個以上媒體＝高、2 個媒體＝中、單一來源＝低
export const evidenceOf = (i) => (i.official || i.domains >= 3 ? 'high' : i.domains >= 2 ? 'medium' : 'low');
export const MATRIX_MIN = 5; // 少於這個數量不畫矩陣
const ORDER = ['high', 'medium', 'low'];
// 3×3 矩陣：rows＝影響 高→低、cols＝可信度 低→高；kind＝opportunity／risk（有該段文字的情報）
export function matrixOf(items, kind) {
  const list = (items || []).filter((i) => String(i[kind] || '').trim());
  const cells = ORDER.map((impact) => ['low', 'medium', 'high'].map((evidence) => ({ impact, evidence, items: list.filter((i) => impactOf(i) === impact && evidenceOf(i) === evidence) })));
  return { list, cells, enough: list.length >= MATRIX_MIN };
}
// 優先行動（最多 3 則）：影響高、可信度高的優先
const SCORE = { high: 3, medium: 2, low: 1 };
export const priorityOf = (i) => SCORE[impactOf(i)] * 10 + SCORE[evidenceOf(i)];
// 同一標題（同一事件的後續報導）只取一則
export function topActions(items, kind, limit = 3) {
  const seen = new Set();
  return (items || []).filter((i) => String(i[kind] || '').trim() && i.action)
    .sort((a, b) => priorityOf(b) - priorityOf(a) || String(b.lastSeen || '').localeCompare(String(a.lastSeen || '')))
    .filter((i) => !seen.has(i.title) && seen.add(i.title)).slice(0, limit);
}

// 同步警示：只有「失敗、未補齊、無法連線」才算警示；其他是資料來源說明（舊版 Worker 會把說明放在警示裡）
export function syncNotes(warning) {
  const parts = String(warning || '').split('；').map((x) => x.trim()).filter(Boolean);
  const problems = parts.filter((x) => /失敗|未補齊|無法/.test(x));
  return { warn: problems.length > 0, lines: problems.length ? problems : parts };
}

// 月營收比較（去年同月、上月、本月）：官方公布的上月、去年同月營收；舊資料沒有時依官方增減率推算並標示
export function revenueCompare(point) {
  const [date, cur, x = {}] = point || [];
  if (cur == null) return null;
  const back = (pct) => (pct == null || pct <= -100 ? null : Math.round(cur / (1 + pct / 100)));
  const prev = x.prev ?? back(x.mom); const ly = x.ly ?? back(x.yoy);
  const estimated = (x.prev == null && prev != null) || (x.ly == null && ly != null);
  const y = Number(date.slice(0, 4)); const m = Number(date.slice(5, 7));
  const pm = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  return { estimated, bars: [[`${y - 1}-${String(m).padStart(2, '0')}（去年同月）`, ly], [`${pm}（上月）`, prev], [`${date.slice(0, 7)}（本月）`, cur]] };
}

// 市場快照（情報總覽最上方，程式計算、不呼叫 AI）：30 秒掌握「發生什麼、機會／風險、指標變化、接下來關注什麼」
// items：近 30 天情報（mi_items_list）；series：主題指標近 1 個月（licensedSeries 之後）；indicators：指標目錄（名稱）
export function marketSnapshot(items = [], series = [], indicators = [], now = Date.now()) {
  const d7 = isoDay(now - 7 * DAY); const d14 = isoDay(now - 14 * DAY);
  const list = items || [];
  const week = list.filter((i) => (i.firstSeen || '') >= d7).length;
  const prevWeek = list.filter((i) => (i.firstSeen || '') >= d14 && (i.firstSeen || '') < d7).length;
  const opp = list.filter((i) => i.stance === 'opportunity' || i.stance === 'mixed').length;
  const risk = list.filter((i) => i.stance === 'risk' || i.stance === 'mixed').length;
  const confirmed = list.filter((i) => i.confirmed).length;
  // 本週最多的類別（至少 2 則才算「集中」）
  const byCat = {}; for (const i of list) if ((i.firstSeen || '') >= d7) byCat[i.category] = (byCat[i.category] || 0) + 1;
  const [hotCat, hotN] = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0] || [];
  // 指標：期間內至少 2 點才比較，取變化幅度最大的 2 個
  const moves = topMoves(series, indicators, 2).filter((m) => Math.abs(m.pct) >= 0.1);
  // 接下來關注：重點情報的建議行動（去重），再補指標
  const key = topItems(list, 3);
  const watch = [...new Set(key.map((i) => (i.action || '').trim()).filter(Boolean))].slice(0, 3);
  return { total: list.length, week, prevWeek, opp, risk, confirmed, hot: hotN >= 2 ? { category: hotCat, n: hotN } : null, moves, key, watch };
}
