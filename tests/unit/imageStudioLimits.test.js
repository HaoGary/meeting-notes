// AI 圖像工作室・生成資源與成本控制（前端規則，與 Edge Function lib/limits.ts 相同）
import { describe, expect, it } from 'vitest';
import { budgetStatus, countOptions, defaultResolution, modelById, tierOf, tierOptions } from '../../src/features/image-studio/models';

const cfg = { defaults: { count: 1, tier: 'draft', refs: 1 }, counts: [1, 2, 4], maxPerRequest: 4, tiers: ['draft', 'standard', 'high', 'ultra'], warnRatio: 0.8 };

describe('解析度等級', () => {
  it('依模型實際支援的值對應：1K 草稿、1.5K／2K 標準、4K 高畫質、8K 超高畫質', () => {
    expect(['1K', '1k', '1.5k', '2K', '4k', '8k', 'x'].map(tierOf)).toEqual(['draft', 'draft', 'standard', 'standard', 'high', 'ultra', null]);
    expect(tierOptions(modelById('nano-banana-3')).map(([, l]) => l)).toEqual(['草稿 1K', '標準 2K', '高畫質 4K']);
    expect(tierOptions(modelById('kling-image-4.0')).map(([, l]) => l)).toEqual(['標準 2K', '高畫質 4K', '超高畫質 8K']);
    expect(tierOptions(modelById('recraft-4.1'))).toEqual([]); // 沒有解析度參數
  });
  it('只列管理員開放的等級；預設草稿，模型沒有草稿時用最低開放等級（不會自動提高）', () => {
    expect(tierOptions(modelById('kling-image-4.0'), ['draft', 'standard']).map(([v]) => v)).toEqual(['2k']);
    expect(defaultResolution(modelById('nano-banana-3'), cfg)).toBe('1K');
    expect(defaultResolution(modelById('muse-image-2.0'), cfg)).toBe('1k');
    expect(defaultResolution(modelById('kling-image-4.0'), cfg)).toBe('2k');
    expect(defaultResolution(modelById('nano-banana-3'), { ...cfg, tiers: ['high'] })).toBe('4K');
    expect(defaultResolution(modelById('nano-banana-3'), null)).toBe('1K');
  });
});

describe('生成張數', () => {
  it('可選 1、2、4 張；不超過模型與單次上限', () => {
    expect(countOptions(modelById('nano-banana-3'), cfg)).toEqual([1, 2, 4]);
    expect(countOptions(modelById('nano-banana-3'), { ...cfg, maxPerRequest: 2 })).toEqual([1, 2]);
    expect(countOptions(modelById('kling-image-4.0'), { ...cfg, counts: [1, 2, 4, 8], maxPerRequest: 10 })).toEqual([1, 2, 4, 8]);
    expect(countOptions(modelById('nano-banana-3'), { ...cfg, counts: [8] })).toEqual([1]);
    expect(countOptions(modelById('nano-banana-3'), null)).toEqual([1, 2, 4]);
  });
});

describe('預算狀態', () => {
  const q = (used) => ({ limits: { warnRatio: 0.8, user: { dailyUsd: 2, monthlyUsd: 20, dailyImages: null }, org: { dailyUsd: 10 } }, used });
  it('未設上限的項目不檢查；80% 提醒、100% 停止；取比例最高的一項顯示', () => {
    let s = budgetStatus(q({ user: { dailyUsd: 1 }, org: { dailyUsd: 1 } }));
    expect([s.warn, s.blocked, s.items.map((x) => x.key)]).toEqual([false, false, ['dailyUsd', 'monthlyUsd', 'dailyUsd']]);
    s = budgetStatus(q({ user: { dailyUsd: 1.6 }, org: { dailyUsd: 1 } }));
    expect([s.warn, s.blocked, s.top.label]).toEqual([true, false, '個人今日預算']);
    s = budgetStatus(q({ user: { dailyUsd: 0.5 }, org: { dailyUsd: 10 } }));
    expect([s.warn, s.blocked, s.top.label]).toEqual([true, true, '全公司今日預算']);
    expect(budgetStatus(null)).toEqual({ items: [], top: null, warn: false, blocked: false });
  });
  it('上限設為 0：視為已用完', () => {
    expect(budgetStatus({ limits: { user: { dailyImages: 0 } }, used: { user: { dailyImages: 0 } } }).blocked).toBe(true);
  });
});
