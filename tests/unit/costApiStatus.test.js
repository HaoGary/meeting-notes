import { describe, it, expect } from 'vitest';
import { apiStatusOf, usageText } from '../../src/features/costs/constants';

describe('使用中的 API：餘額與額度判斷', () => {
  it('登錄餘額：扣掉登錄後的費用；低於提醒門檻建議加值，用完顯示可能已用完', () => {
    expect(apiStatusOf({ balance: 20, spentSince: 2.5, balanceAlert: 5 })).toMatchObject({ kind: 'balance', remaining: 17.5, tone: 'ok', label: '正常' });
    expect(apiStatusOf({ balance: 20, spentSince: 16, balanceAlert: 5 })).toMatchObject({ remaining: 4, tone: 'warn', label: '建議加值' });
    expect(apiStatusOf({ balance: 20, spentSince: 21, balanceAlert: 5 })).toMatchObject({ remaining: -1, tone: 'error', label: '可能已用完' });
    // 沒設門檻：剩不到登錄餘額的 20% 提示
    expect(apiStatusOf({ balance: 10, spentSince: 8.5 })).toMatchObject({ tone: 'warn' });
  });
  it('額度：80% 以上建議加值、用完顯示已用完；官方同步的標示來源', () => {
    expect(apiStatusOf({ quotaLimit: 1000, quotaUsed: 321, quotaAt: 1 })).toMatchObject({ kind: 'quota', pct: 32.1, tone: 'ok', official: true });
    expect(apiStatusOf({ quotaLimit: 2500, quotaUsed: 2100 })).toMatchObject({ tone: 'warn', label: '建議加值', official: false });
    expect(apiStatusOf({ quotaLimit: 1000, quotaUsed: 1000 })).toMatchObject({ tone: 'error', label: '額度已用完' });
  });
  it('沒有登錄餘額也沒有額度：未登錄', () => {
    expect(apiStatusOf({ balance: null, quotaLimit: null })).toMatchObject({ kind: 'none', tone: 'default', label: '未登錄餘額' });
  });
  it('用量文字：有 token 顯示 tokens，其他用服務單位', () => {
    expect(usageText({ id: 'openai', monthTokens: 1_234_000, monthCount: 40 })).toBe('1.23M tokens');
    expect(usageText({ id: 'tavily', monthCount: 35 })).toBe('35 額度');
    expect(usageText({ id: 'higgsfield', unitLabel: '張', monthCount: 7 })).toBe('7 張');
    expect(usageText({ id: 'x', monthCount: 0 })).toBe('本月未使用');
  });
});
