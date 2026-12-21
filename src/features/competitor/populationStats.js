// 潛在客群分布的程式計算（不經 AI）：排序、年增率、重點整理
// - 人口數 target：目標年齡層戶籍人口；share：占該縣市總人口；ofNation：占全國目標年齡層人口
// - 重點只看目標人口達門檻的縣市，避免小基數讓占比或成長率失真

export const MIN_TARGET = 1e5; // 10 萬人

export const growth = (cur, prev) => (cur != null && prev > 0 ? (cur - prev) / prev : null);

// 依指標排序（大到小）；沒有數值的排最後
export function rankCounties(counties = [], key = 'target') {
  return [...counties].sort((a, b) => {
    const x = a[key]; const y = b[key];
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return y - x || a.county.localeCompare(b.county);
  });
}

// 自動整理：人口最多、占縣市人口比例最高、成長最快（皆限目標人口 ≥ 門檻）
// wholeAge：全部年齡時占比都是 100%，不列占比
export function popHighlights(counties = [], { min = MIN_TARGET, wholeAge = false } = {}) {
  const big = counties.filter((c) => (c.target || 0) >= min);
  const top = (key) => rankCounties(big.filter((c) => c[key] != null), key)[0] || null;
  const out = [];
  const largest = top('target');
  if (largest) out.push({ kind: 'largest', county: largest.county, value: largest.target, ofNation: largest.ofNation });
  if (!wholeAge) { const s = top('share'); if (s) out.push({ kind: 'share', county: s.county, value: s.share }); }
  const f = top('yoy');
  if (f && f.yoy > 0) out.push({ kind: 'growth', county: f.county, value: f.yoy });
  return out;
}
