// 品牌與產品定位（前端）：矩陣同一格錯開、網站顏色（我方主色、競品依序）、金額格式
import { describe, expect, it } from 'vitest';
import { layoutPoints, siteTone, fmtNT } from '../../src/features/competitor/PositioningSection.jsx';
import { TONE } from '../../src/features/competitor/tones.js';

describe('品牌與產品定位', () => {
  it('同一格的網站左右錯開；沒有位置的網站不放入矩陣', () => {
    const pts = layoutPoints([
      { siteId: 'a', position: { x: 0, y: 0 } }, { siteId: 'b', position: { x: 0, y: 0 } }, { siteId: 'c', position: { x: 1, y: 1 } }, { siteId: 'd', position: null },
    ]);
    expect(pts.map((p) => p.siteId)).toEqual(['a', 'b', 'c']);
    expect(pts[0].dx).toBeLessThan(0); expect(pts[1].dx).toBeGreaterThan(0); expect(pts[2].dx).toBe(0);
  });
  it('我方用主色，競品依序用正面、注意色（與主色區隔明顯）', () => {
    const t = siteTone([{ siteId: 'b' }, { siteId: 'a', isOwn: true }, { siteId: 'c' }]);
    expect(t.a).toBe(TONE.brand); expect(t.b).toBe(TONE.positive); expect(t.c).toBe(TONE.caution);
  });
  it('金額格式', () => { expect(fmtNT(39900)).toBe('NT$39,900'); expect(fmtNT(null)).toBe('—'); });
});

// 價格來源：價格區間至少 2 個品牌有資料才顯示；來源說明計算已驗證與待確認
import { rangeRows, sourceSummary, missingSites } from '../../src/features/competitor/PricingBlocks.jsx';
describe('價格來源（畫面）', () => {
  const sites = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  const st = { sufficient: true, min: 1, p25: 2, median: 3, p75: 4, max: 5 };
  it('至少 2 個品牌有足夠價格才畫區間圖', () => {
    expect(rangeRows({ sites: { a: { stats: st }, b: { stats: { sufficient: false } } } }, sites)).toEqual([]);
    expect(rangeRows({ sites: { a: { stats: st }, b: { stats: st } } }, sites).map((r) => r.site.id)).toEqual(['a', 'b']);
    expect(rangeRows(null, sites)).toEqual([]);
  });
  it('來源說明：已驗證筆數與待確認來源數', () => {
    expect(sourceSummary({ sites: { b: { items: [{ status: 'manual' }] } } }).manual).toBe(1);
    expect(sourceSummary({ sites: { a: { items: [{}, {}], sources: [{ status: 'verified' }, { status: 'unverified' }, { status: 'no_price' }] } } })).toEqual({ verified: 2, manual: 0, pending: 1 });
  });
  it('未取得價格的品牌與原因', () => {
    const p = { sites: { a: { stats: { sufficient: true } }, b: { stats: { sufficient: false }, skipped: '官網擷取被防機器人驗證擋下' }, c: { stats: { sufficient: false }, sources: [{ status: 'unverified' }] } } };
    expect(missingSites(p, [...sites, { id: 'c', name: 'C' }])).toEqual([{ name: 'B', reason: '官網擋自動讀取' }, { name: 'C', reason: '來源頁無法讀取' }]);
  });
});
