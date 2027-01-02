import { describe, it, expect } from 'vitest';
import { marketSnapshot, syncNotes, revenueCompare, change, previousRange, rangeOf, suggestIndicators, topMoves, fmtPct, fmtRevenue, average, topItems, trendRows, impactOf, evidenceOf, matrixOf, topActions, licensedSeries } from '../../src/features/market-intel/intel';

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

describe('市場情報：新聞情報（程式計算）', () => {
  it('核心結論：只取中高重要性，高優先、日期新的優先，最多 3 則', () => {
    const l = [{ id: 1, importance: 'low', lastSeen: '2026-12-31' }, { id: 2, importance: 'medium', lastSeen: '2026-12-30' }, { id: 3, importance: 'high', lastSeen: '2026-12-01' },
      { id: 4, importance: 'medium', lastSeen: '2026-12-31' }, { id: 5, importance: 'high', lastSeen: '2026-12-20' }];
    expect(topItems(l).map((x) => x.id)).toEqual([5, 3, 4]);
  });
  it('趨勢：收集不滿 8 週不判斷方向；之後近 4 週與基準期（每 4 週）比較', () => {
    const now = Date.parse('2027-01-01T00:00:00Z'); // 週五；本週一 2026-12-28
    const wk = (n) => new Date(Date.parse('2026-12-28T00:00:00Z') - n * 7 * 864e5).toISOString().slice(0, 10);
    const weeks = [
      ...[0, 1, 2, 3].map((n) => ({ week: wk(n), category: 'price', items: 2, high: n === 0 ? 1 : 0 })), // 近 4 週 8 則
      ...[4, 5, 6, 7, 8, 9, 10, 11].map((n) => ({ week: wk(n), category: 'price', items: 1, high: 0 })), // 基準每週 1 則 → 每 4 週 4 則
      ...[4, 5, 6, 7].map((n) => ({ week: wk(n), category: 'policy', items: 1, high: 0 })), // 近 4 週 0 則、基準 4/8 週 → 每 4 週 2 則
      { week: wk(1), category: 'tech', items: 2, high: 0 },
    ];
    const short = trendRows({ weeks, from: wk(25), firstRunAt: Date.parse(wk(5)) }, now);
    expect(short.enough).toBe(false); expect(short.history).toBe(6);
    expect(short.rows.every((r) => r.direction === null)).toBe(true);
    const t = trendRows({ weeks, from: wk(25), firstRunAt: Date.parse(wk(11)) }, now);
    expect(t.enough).toBe(true); expect(t.weeks).toHaveLength(26);
    const by = Object.fromEntries(t.rows.map((r) => [r.category, r]));
    expect(by.price).toMatchObject({ current: 8, baseline: 4, direction: 'up', high: 1 });
    expect(by.policy).toMatchObject({ current: 0, baseline: 2, direction: 'down' });
    expect(by.tech).toMatchObject({ current: 2, baseline: 0, direction: 'new' });
    expect(t.rows[0].category).toBe('price');
  });
});

describe('市場情報：機會與風險（程式計算）', () => {
  const it0 = (o) => ({ id: Math.random(), title: String(Math.random()), importance: 'low', confirmed: false, domains: 1, opportunity: '', risk: '', action: '做某事', lastSeen: '2026-12-01', ...o });
  it('影響沿用 AI 判斷；舊資料由重要性推回；可信度依來源數與政府網站', () => {
    expect(impactOf(it0({ aiImpact: 'high', importance: 'medium' }))).toBe('high');
    expect(impactOf(it0({ confirmed: true, importance: 'medium' }))).toBe('medium');
    expect(impactOf(it0({ importance: 'medium' }))).toBe('high'); // 未確認的高影響重要性降為中
    expect(evidenceOf(it0({ domains: 3 }))).toBe('high');
    expect(evidenceOf(it0({ domains: 2 }))).toBe('medium');
    expect(evidenceOf(it0({ domains: 1, official: true }))).toBe('high');
  });
  it('矩陣只算有該段文字的情報；少於 5 則不畫；優先行動依影響、可信度排序', () => {
    const l = [it0({ risk: 'r', aiImpact: 'high', domains: 3, action: 'A' }), it0({ risk: 'r', aiImpact: 'low', action: 'B' }), it0({ opportunity: 'o', aiImpact: 'medium', domains: 2, action: 'C' }), it0({ risk: 'r', aiImpact: 'high', action: 'D' })];
    const m = matrixOf(l, 'risk');
    expect(m.list).toHaveLength(3); expect(m.enough).toBe(false);
    expect(m.cells[0][2].items).toHaveLength(1); // 影響高、可信度高
    expect(m.cells[0][0].items).toHaveLength(1); // 影響高、可信度低
    expect(topActions(l, 'risk').map((x) => x.action)).toEqual(['A', 'D', 'B']);
    expect(matrixOf([...l, ...l], 'risk').enough).toBe(true);
    expect(topActions([...l, { ...l[0], id: 'dup' }], 'risk').map((x) => x.action)).toEqual(['A', 'D', 'B']); // 同標題只取一則
  });
});

describe('licensedSeries：同一指標只顯示目前來源的點', () => {
  it('關務署每旬報關匯率：只保留報關匯率的點（不混入同指標的舊資料），來源改為關務署', () => {
    const c = (period) => ({ src: 'customs', buy: 0.2, sell: 0.21, period });
    const [jpy, usd] = licensedSeries([
      { key: 'fx:JPY', source: '舊來源', points: [['2026-12-29', 0.22], ['2026-12-11', 0.21, c('2026-12中旬')], ['2026-12-21', 0.211, c('2026-12下旬')]] },
      { key: 'fx:USD', source: '中央銀行 銀行間收盤匯率', points: [['2026-12-30', 32.5]] },
    ]);
    expect([jpy.source, jpy.paused, jpy.points.map((p) => p[0])]).toEqual(['關務署 每旬報關匯率', undefined, ['2026-12-11', '2026-12-21']]);
    expect(usd.points.length).toBe(1);
  });
  it('原油改用 EIA：只保留 EIA 的點，來源改為 EIA', () => {
    const [oil] = licensedSeries([{ key: 'oil:Brent', source: '舊來源', points: [['2026-12-28', 70], ['2026-12-30', 62.5, { src: 'eia' }]] }]);
    expect([oil.source, oil.paused, oil.points.length]).toEqual(['美國能源資訊署 EIA（經 FRED）', undefined, 1]);
    const [gold] = licensedSeries([{ key: 'gold', source: '舊來源', points: [['2026-12-30', 4300], ['2026-11-01', 4087.5, { src: 'wb', period: '2026-11' }]] }]);
    expect([gold.source, gold.points.map((p) => p[0])]).toEqual(['世界銀行 商品價格（Pink Sheet）', ['2026-11-01']]);
  });

});

describe('市場數據：同步警示與月營收比較', () => {
  it('syncNotes：只有失敗才算警示；說明文字不觸發警示', () => {
    expect(syncNotes('美元使用中央銀行每日收盤匯率；原油使用 EIA')).toEqual({ warn: false, lines: ['美元使用中央銀行每日收盤匯率', '原油使用 EIA'] });
    expect(syncNotes('美元使用中央銀行；原油同步失敗：無法連線 FRED')).toEqual({ warn: true, lines: ['原油同步失敗：無法連線 FRED'] });
    expect(syncNotes(null)).toEqual({ warn: false, lines: [] });
  });
  it('revenueCompare：有官方上月、去年同月就直接用；沒有時依增減率推算並標示', () => {
    const a = revenueCompare(['2026-11-01', 3000000, { prev: 2500000, ly: 2000000, mom: 20, yoy: 50 }]);
    expect(a.estimated).toBe(false);
    expect(a.bars).toEqual([['2025-11（去年同月）', 2000000], ['2026-10（上月）', 2500000], ['2026-11（本月）', 3000000]]);
    const b = revenueCompare(['2026-01-01', 3000000, { mom: 20, yoy: 50 }]);
    expect(b.estimated).toBe(true);
    expect(b.bars.map((x) => x[1])).toEqual([2000000, 2500000, 3000000]);
    expect(b.bars[1][0]).toBe('2025-12（上月）');
    expect(revenueCompare(['2026-11-01', 100, {}]).bars.map((x) => x[1])).toEqual([null, null, 100]);
  });
  it('美元中央銀行資料帶 cbc 標記時，排除同指標的舊點', () => {
    const [usd] = licensedSeries([{ key: 'fx:USD', source: '中央銀行 銀行間收盤匯率', points: [['2026-10-23', 32.9], ['2026-10-24', 32.5, { src: 'cbc' }]] }]);
    expect(usd.points.map((p) => p[0])).toEqual(['2026-10-24']);
  });
});

describe('marketSnapshot：市場快照（程式計算）', () => {
  const now = Date.parse('2027-01-10T04:00:00Z');
  const it_ = (o) => ({ id: o.id, title: o.id, category: 'competitor', importance: 'low', stance: 'neutral', confirmed: false, firstSeen: '2027-01-08', lastSeen: '2027-01-08', action: '', ...o });
  it('本週／上週新情報、機會風險（並存兩邊都算）、多來源、熱門類別、接下來關注去重', () => {
    const items = [
      it_({ id: 'a', importance: 'medium', stance: 'opportunity', confirmed: true, action: '盤點產品' }),
      it_({ id: 'b', importance: 'medium', stance: 'mixed', action: '盤點產品' }),
      it_({ id: 'c', stance: 'risk', firstSeen: '2027-01-01', category: 'policy' }),
      it_({ id: 'd', importance: 'high', firstSeen: '2026-12-20', action: '追蹤政策' }),
    ];
    const series = [{ key: 'fx:JPY', points: [['2026-12-11', 0.21], ['2027-01-01', 0.2]] }, { key: 'fx:USD', points: [['2026-12-11', 32], ['2027-01-09', 32.1]] }];
    const s = marketSnapshot(items, series, [{ key: 'fx:JPY', name: '日圓' }, { key: 'fx:USD', name: '美元' }], now);
    expect([s.total, s.week, s.prevWeek, s.opp, s.risk, s.confirmed]).toEqual([4, 2, 1, 2, 2, 1]);
    expect(s.hot).toEqual({ category: 'competitor', n: 2 });
    expect(s.key.map((i) => i.id)).toEqual(['d', 'a', 'b']);
    expect(s.watch).toEqual(['追蹤政策', '盤點產品']);
    expect(s.moves.map((m) => m.key)).toEqual(['fx:JPY', 'fx:USD']);
  });
  it('沒有情報：total 0（畫面不顯示快照）', () => {
    expect(marketSnapshot([], [], [], now).total).toBe(0);
  });
});
