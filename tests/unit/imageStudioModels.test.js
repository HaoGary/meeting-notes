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

describe('Nano Banana 3 價格不寫死', () => {
  it('前端與 Edge Function 都沒有寫死的單價；預設單價只在 migration 的資源設定，與預覽模式相同', async () => {
    const fs = await import('node:fs');
    const front = fs.readFileSync('src/features/image-studio/models.js', 'utf8');
    const edge = fs.readFileSync('supabase/functions/image-studio/providers/gemini.ts', 'utf8');
    for (const src of [front, edge]) expect(src).not.toMatch(/0\.0336|0\.0504|0\.113|US\$0\.0/);
    const sql = fs.readFileSync('supabase/migrations/20270108090000_image_studio_limits.sql', 'utf8');
    expect(sql).toMatch(/'google', jsonb_build_object\('1K', 0\.0336, '2K', 0\.0504, '4K', 0\.113\)/);
    const mock = fs.readFileSync('src/services/mockServer.js', 'utf8');
    expect(mock).toMatch(/google: \{ '1K': 0\.0336, '2K': 0\.0504, '4K': 0\.113 \}/);
    expect(modelById('nano-banana-3').params.image_size.options.map(([v]) => v)).toEqual(['1K', '2K', '4K']);
  });
});

describe('延伸設計：比例與參考圖標示', () => {
  it('支援參考圖的模型都有「自動（同參考圖）」比例，延伸設計預設自動、文字生圖預設 1:1', async () => {
    const { defaultOf, modelsFor: mf } = await import('../../src/features/image-studio/models');
    for (const m of mf('character')) {
      const ar = m.params.aspect_ratio;
      expect(ar.options.map(([v]) => v)).toContain('auto');
      expect(defaultOf(ar, 'character')).toBe('auto');
      expect(defaultOf(ar, 'text')).toBe('1:1');
    }
  });
  it('送出參數：Nano Banana 3 選自動時不送比例（官方預設跟參考圖同比例），其他模型送 auto', async () => {
    const { buildParams } = await import('../../src/features/image-studio/models');
    expect(buildParams(modelById('nano-banana-3'), { aspect_ratio: 'auto', image_size: '1K' })).toEqual({ image_size: '1K' });
    expect(buildParams(modelById('kling-image-4.0'), { aspect_ratio: 'auto' })).toEqual({ aspect_ratio: 'auto' });
  });
  it('提示詞逐張說明角色圖與姿勢圖；Kling 使用官方 @image_n 寫法', async () => {
    const { characterPrompt } = await import('../../src/features/image-studio/models');
    const p = characterPrompt({ refCount: 2, hasPose: true });
    expect(p).toContain('Images 1-2 show the character');
    expect(p).toContain('Image 3 is only a pose reference');
    const k = characterPrompt({ refCount: 2, hasPose: true, refSyntax: 'at' });
    expect(k).toContain('@image_1 and @image_2 show the character');
    expect(k).toContain('@image_3 is only a pose reference');
    expect(characterPrompt({ refCount: 1, refSyntax: 'at' })).toContain('@image_1 shows the character');
  });
});

describe('圖層拆分', () => {
  it('比例取最接近原圖的 Nano Banana 3 比例；預估費用為層數 × 單價（自動為 3–6 層區間）', async () => {
    const { nearestRatio, layerCost } = await import('../../src/features/image-studio/models');
    const P = { '1K': 0.0336, '2K': 0.0504 };
    expect(nearestRatio(750, 1000)).toBe('3:4');
    expect(nearestRatio(600, 1000)).toBe('9:16'); // 0.6 最接近 9:16（0.5625）
    expect(nearestRatio(1920, 1080)).toBe('16:9');
    expect(nearestRatio(1000, 1000)).toBe('1:1');
    expect(nearestRatio(2560, 1080)).toBe('21:9');
    expect(nearestRatio(0, 0)).toBe('1:1');
    expect(layerCost('4', '2K', P)).toEqual([P['2K'] * 4, P['2K'] * 4]);
    expect(layerCost('auto', '1K', P)).toEqual([P['1K'] * 3, P['1K'] * 6]);
    expect(layerCost('auto', '1K', null)).toBe(null); // 沒有設定單價：不顯示猜測的金額
  });
});

describe('圖層拆分紀錄與排序', () => {
  it('同一張原圖拆多次時依「次」分組，最新的在前；每組依層序，預設全部顯示', async () => {
    const { groupLayerRuns } = await import('../../src/features/image-studio/models');
    const runs = groupLayerRuns([
      { id: 'b1', index: 1, run: 'B', createdAt: '2026-12-28T15:10:00Z' },
      { id: 'a0', index: 0, run: 'A', createdAt: '2026-12-28T15:00:00Z' },
      { id: 'b0', index: 0, run: 'B', createdAt: '2026-12-28T15:10:00Z' },
      { id: 'a1', index: 1, run: 'A', createdAt: '2026-12-28T15:00:00Z' },
      { id: 'a2', index: 2, run: 'A', createdAt: '2026-12-28T15:00:00Z' },
    ]);
    expect(runs.map((r) => [r.run, r.items.map((l) => l.id)])).toEqual([['B', ['b0', 'b1']], ['A', ['a0', 'a1', 'a2']]]);
    expect(runs[0].items.every((l) => l.visible)).toBe(true);
    expect(groupLayerRuns([])).toEqual([]);
    // 舊資料沒有 run：視為同一次
    expect(groupLayerRuns([{ id: 'x', index: 0 }, { id: 'y', index: 1 }]).length).toBe(1);
  });
});

describe('圖層拆分元素數', () => {
  it('前端與 Edge Function 規則相同：層數扣背景（角色拆件再扣本體）', async () => {
    const { maxLayerElements, splitElements } = await import('../../src/features/image-studio/models');
    expect(maxLayerElements('scene', '3')).toBe(2);
    expect(maxLayerElements('character', '3')).toBe(1);
    expect(maxLayerElements('character', 'auto')).toBe(4);
    expect(splitElements('外套、法杖，特效\n')).toEqual(['外套', '法杖', '特效']);
  });
});

describe('智慧拆圖層建議設定', () => {
  it('與 Edge Function 規則相同：有主角 → 角色拆件；不含背景與主角；最多可分離數量', async () => {
    const { suggestSplit } = await import('../../src/features/image-studio/models');
    expect(suggestSplit({ elements: [{ name: '海浪', category: '背景' }, { name: '魔導師', category: '人物', main_character: true }, { name: '長袍', category: '裝飾' }, { name: '法杖', category: '商品' }] }))
      .toEqual({ split: 'character', layers: 'auto', elements: '長袍、法杖' });
    const many = ['桌子', '杯子', '盤子', '叉子', '刀子', '餐巾', '花瓶'].map((name) => ({ name, category: '商品' }));
    expect(suggestSplit({ elements: many })).toEqual({ split: 'scene', layers: 'auto', elements: '桌子、杯子、盤子、叉子、刀子' });
    expect(suggestSplit({})).toEqual({ split: 'scene', layers: 'auto', elements: '' });
  });
});
