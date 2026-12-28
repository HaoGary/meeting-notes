// AI 圖像工作室：模型設定（Kling 系列模式、Recraft 僅文字生圖、參考圖限制）
import { describe, expect, it } from 'vitest';
import { MODELS, modelById, modelsFor, maxCountOf, planRequests, refProblem } from '../../src/features/image-studio/models';

describe('image studio models', () => {
  it('Recraft 只出現在文字生圖', () => {
    expect(modelsFor('text').map((m) => m.id)).toEqual(expect.arrayContaining(['recraft-4.1', 'recraft-4.1-pro', 'kling-image-4.0']));
    expect(modelsFor('character').map((m) => m.id)).not.toContain('recraft-4.1');
    expect(modelsFor('character').map((m) => m.id)).toContain('kling-image-4.0');
  });
  it('Kling 2 張以上改用系列 endpoint、一次請求', () => {
    const k = modelById('kling-image-4.0');
    expect(maxCountOf(k)).toBe(10);
    expect(planRequests(k, 'text', 1)).toMatchObject({ endpoint: 'kling-image/v4.0/text-to-image', requests: 1, series: false });
    expect(planRequests(k, 'text', 4)).toMatchObject({ endpoint: 'kling-image/v4.0/text-to-image/series', requests: 1, perRequest: 4, series: true });
    expect(planRequests(k, 'character', 10)).toMatchObject({ endpoint: 'kling-image/v4.0/edit/series', perRequest: 10 });
  });
  it('其他模型每張一個請求、最多 4 張', () => {
    const m = modelById('muse-image-2.0');
    expect(maxCountOf(m)).toBe(4);
    expect(planRequests(m, 'text', 3)).toMatchObject({ requests: 3, perRequest: 1, series: false });
  });
  it('Kling 參考圖：邊長至少 300 px、長寬比 2:5–5:2', () => {
    const k = modelById('kling-image-4.0');
    expect(refProblem(k, { width: 299, height: 800 })).toMatch(/300/);
    expect(refProblem(k, { width: 1000, height: 300 })).toMatch(/長寬比/);
    expect(refProblem(k, { width: 1000, height: 400 })).toBe('');
    expect(refProblem(modelById('muse-image-2.0'), { width: 100, height: 100 })).toBe('');
  });
  it('每個參數都有預設值且在選項內', () => {
    for (const m of MODELS) for (const p of Object.values(m.params)) expect(p.options.map(([v]) => v)).toContain(p.default);
  });
});
