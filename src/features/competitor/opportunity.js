// 競品差異與改善機會（程式計算，不呼叫 AI）
// - 改善主題：依建議文字的關鍵字分組（改善建議、其他發現、市場、威脅），合併後保留每一項原本的優先級、成本與來源
// - 功能矩陣：差異／共同；我方優勢＝我方有、至少一家競品未觀察到

export const THEMES = [
  ['order', '改善訂購與表單體驗', /表單|必填|欄位|訂購|預約|預訂|付款|結帳|下單|浮窗|遮擋|版面位移|轉換/],
  ['trust', '強化評價與信任資訊', /評價|口碑|信任|保障|認證|安心|合法/],
  ['service', '強化客服與聯繫', /客服|聯絡|電話|詢問|聊天/],
  ['search', '強化搜尋與篩選', /搜尋|篩選|排序|快篩/],
  ['mobile', '改善行動版與載入', /行動版|手機|載入|速度|效能/],
  ['content', '優化行程與內容資訊', /行程|內容|資訊|旺季|活動|價格|優惠|促銷|公告/],
];
const OTHER = ['other', '其他建議'];
const KEEP = ['keep', '延續既有優勢'];
const PRI = ['P0', 'P1', 'P2'];
const COST = ['低', '中', '高'];

export const themeOfText = (text) => (THEMES.find(([, , re]) => re.test(text || '')) || OTHER).slice(0, 2);
// 先看標題，標題對不到再看說明（避免「在搜尋旁放優惠」這類說明把促銷歸到搜尋）
const themeOf = (e) => { const t = themeOfText(e.title); return t[0] !== 'other' ? t : themeOfText(e.text); };

// 每一項來源統一成 { key, kind, source, title, priority, cost, text, it }
function entries(plan) {
  const out = [];
  for (const it of plan.items || []) {
    out.push({ key: `i-${it.id}`, kind: 'item', source: it.offTopic ? '其他發現' : '改善建議', title: it.title, priority: it.priority, cost: it.cost, keep: it.defectType === '延續優勢',
      text: [it.title, it.solution, it.gap, it.problem].filter(Boolean).join(' '), it });
  }
  for (const x of plan.others?.market || []) out.push({ key: `m-${x.feature}`, kind: 'market', source: '市場', title: x.feature, priority: x.priority, cost: null, text: [x.feature, x.reason, x.marketFinding].filter(Boolean).join(' '), it: x });
  for (const t of plan.others?.threats || []) out.push({ key: `t-${t.id}`, kind: 'threat', source: '威脅', title: t.name, priority: null, cost: null, text: [t.name, t.strategy].filter(Boolean).join(' '), it: t });
  return out;
}

const range = (vals, order) => {
  const v = [...new Set(vals.filter((x) => order.includes(x)))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return !v.length ? null : v.length === 1 ? v[0] : `${v[0]}${order === COST ? '～' : '／'}${v[v.length - 1]}`;
};

// 依主題分組；主題依最高優先級、項目數排序，「其他」「延續優勢」排最後
export function groupThemes(plan) {
  const map = new Map();
  for (const e of entries(plan)) {
    const [id, name] = e.keep ? KEEP : themeOf(e);
    if (!map.has(id)) map.set(id, { id, name, entries: [] });
    map.get(id).entries.push(e);
  }
  const pi = (p) => (PRI.includes(p) ? PRI.indexOf(p) : 9);
  const best = (g) => Math.min(...g.entries.map((e) => pi(e.priority)));
  const tail = (g) => (g.id === 'keep' ? 2 : g.id === 'other' ? 1 : 0);
  return [...map.values()].map((g) => {
    g.entries.sort((a, b) => pi(a.priority) - pi(b.priority));
    const items = g.entries.filter((e) => e.kind === 'item');
    const sources = [...new Set(g.entries.flatMap((e) => [e.source, ...(e.it?.refs?.market?.length ? ['市場'] : []), ...(e.it?.refs?.threats?.length ? ['威脅'] : [])]))];
    return {
      ...g,
      priority: range(g.entries.map((e) => e.priority), PRI),
      cost: range(items.map((e) => e.cost), COST) || '待評估',
      sources,
      summary: g.entries.slice(0, 3).map((e) => e.title).join('、') + (g.entries.length > 3 ? ` 等 ${g.entries.length} 項` : ''),
    };
  }).sort((a, b) => tail(a) - tail(b) || best(a) - best(b) || b.entries.length - a.entries.length);
}

const ABSENT = ['not_found', 'no'];
const differs = (m, sites) => new Set(sites.map((s) => m.values?.[s.id] ?? 'no')).size > 1;
export function featureSplit(matrix = [], sites = []) {
  const own = sites.find((s) => s.isOwn);
  return {
    diff: matrix.filter((m) => differs(m, sites)),
    same: matrix.filter((m) => !differs(m, sites)),
    ownLead: own ? matrix.filter((m) => m.values?.[own.id] === 'yes' && sites.some((s) => !s.isOwn && ABSENT.includes(m.values?.[s.id] ?? 'no'))) : [],
    allHave: matrix.filter((m) => sites.every((s) => m.values?.[s.id] === 'yes')),
  };
}

// 功能列與改善主題的關聯（同一組關鍵字）
export const themeIdOfFeature = (name) => themeOfText(name)[0];

// ── 分析結果（決策優先）──
// 優先行動：改善建議依 P0→P1→P2 排序（同級維持原順序）取前 n 項；其他發現、延續優勢不列入
const PRI_ORDER = ['P0', 'P1', 'P2'];
export const topActions = (plan, n = 3) => (plan?.items || [])
  .filter((it) => !it.offTopic && it.defectType !== '延續優勢')
  .map((it, i) => ({ it, i, p: PRI_ORDER.includes(it.priority) ? PRI_ORDER.indexOf(it.priority) : 9 }))
  .sort((a, b) => a.p - b.p || a.i - b.i).slice(0, n).map((x) => x.it);

// 結論的數量標籤 [文字, 語意色]：沒有功能矩陣（截圖分析）不顯示功能差異；威脅、市場機會有才顯示
export function conclusionCounts({ matrixCount, diff, themes = [], hasOptimize, market, threats, opportunities }) {
  const high = (threats || []).filter((t) => t.level === 'high').length;
  return [
    ...(matrixCount ? [[`功能差異 ${diff} 項`, 'neutral']] : []),
    ...(hasOptimize ? [[`${market ? '參考做法' : '改善主題'} ${themes.filter((t) => t.id !== 'keep').length} 類`, 'neutral']] : []),
    ...(high ? [[`高風險威脅 ${high}`, 'negative']] : []),
    ...(opportunities ? [[`市場機會 ${opportunities}`, 'info']] : []),
  ];
}
