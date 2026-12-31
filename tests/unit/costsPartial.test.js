import { describe, it, expect } from 'vitest';
import { isLastMonthPartial } from '../../src/features/costs/constants';

describe('上月資料是否完整', () => {
  it('最早一筆晚於上個月 1 日 → 不完整（不比較）', () => {
    expect(isLastMonthPartial('2026-12-31', '2026-11-28')).toBe(true);
  });
  it('最早一筆在上個月 1 日或之前 → 完整', () => {
    expect(isLastMonthPartial('2027-01-15', '2026-11-28')).toBe(false);
    expect(isLastMonthPartial('2026-12-31', '2026-11-01')).toBe(false);
  });
  it('一月跨年：上個月是去年 12 月', () => {
    expect(isLastMonthPartial('2027-01-05', '2026-12-02')).toBe(true);
    expect(isLastMonthPartial('2027-01-05', '2026-12-01')).toBe(false);
  });
  it('沒有資料不判斷', () => { expect(isLastMonthPartial('2026-12-31', null)).toBe(false); });
});
