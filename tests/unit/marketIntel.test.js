import { describe, it, expect } from 'vitest';
import { change, previousRange, rangeOf, suggestIndicators, topMoves, fmtPct, fmtRevenue, average } from '../../src/features/market-intel/intel';

describe('市場情報：數值計算', () => {
  it('期間變化：第一筆與最後一筆；資料不足回傳 null', () => {
    expect(change([['2026-01-01', 100], ['2026-02-01', 110]]).pct).toBeCloseTo(10);
    expect(change([['2026-01-01', 100]])).toBeNull();
    expect(change([])).toBeNull();
    expect(average([['a', 1], ['b', 3]])).toBe(2);
  });
  it('期間與前一期間：長度相同、緊接在前', () => {
    const r = rangeOf('3m', Date.parse('2026-12-31T00:00:00Z'));
    expect(r).toEqual({ from: '2026-10-01', to: '2026-12-31', days: 91 });
    expect(previousRange(r)).toEqual({ from: '2026-07-02', to: '2026-09-30', days: 91 });
  });
  it('核心結論：依變化幅度排序，最多 3 點，略過資料不足的指標', () => {
    const ind = [{ key: 'a', name: 'A' }, { key: 'b', name: 'B' }, { key: 'c', name: 'C' }, { key: 'd', name: 'D' }, { key: 'e', name: 'E' }];
    const s = [['a', 1, 1.01], ['b', 1, 0.8], ['c', 1, 1.1], ['d', 1, 1.3]].map(([key, x, y]) => ({ key, points: [['d1', x], ['d2', y]] }));
    s.push({ key: 'e', points: [['d1', 1]] });
    expect(topMoves(s, ind).map((m) => m.key)).toEqual(['d', 'b', 'c']);
  });
  it('依產業與地區建議指標', () => {
    expect(suggestIndicators(['79'], ['TW', 'JP'])).toEqual(expect.arrayContaining(['fx:USD', 'fx:JPY', 'oil:Brent']));
    expect(suggestIndicators([], ['TW'])).toEqual(['fx:USD']);
  });
  it('格式：增減率帶正負號、月營收千元轉億元', () => {
    expect(fmtPct(3.21)).toBe('+3.2%'); expect(fmtPct(-1)).toBe('-1.0%'); expect(fmtPct(null)).toBe('—');
    expect(fmtRevenue(3000000)).toBe('30 億');
  });
});
