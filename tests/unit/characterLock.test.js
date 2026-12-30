import { describe, it, expect } from 'vitest';
import { characterPrompt, lockConflicts, LOCK_ITEMS, DEFAULT_LOCKS, lockedCount } from '../../src/features/image-studio/models';
import { dominantColors } from '../../src/features/image-studio/palette';

const blue = {
  name: '小藍', prompt: '永遠戴紅色圍巾',
  features: { face: '圓臉、大眼', hair: '藍色短毛', proportions: '二頭身', silhouette: '圓潤', palette: '藍色身體、白色肚子', colors: ['#1e88e5', '#ffffff'], outfit: '紅色圍巾', accessories: '', materials: '絨毛', style: '扁平插畫' },
};

describe('角色特徵鎖定：提示詞', () => {
  it('鎖定的特徵寫成「必須保持」（含色碼）；未鎖定的列為「允許變更」；角色圖數量說明在前、姿勢圖在後', () => {
    const p = characterPrompt({ character: blue, locks: DEFAULT_LOCKS, charRefs: 2, refCount: 1, hasPose: true, action: 'waving hand' });
    expect(p).toMatch(/Images 1-2 show the character "小藍"; image 1 is the master reference/);
    expect(p).toMatch(/Keep exactly the same \(locked\):[\s\S]*face and facial features, hairstyle: 圓臉、大眼；藍色短毛/);
    expect(p).toMatch(/main color palette: 藍色身體、白色肚子 \(colors #1e88e5, #ffffff\)/);
    expect(p).toMatch(/materials, rendering and art style: 絨毛；扁平插畫/);
    expect(p).toMatch(/May change when requested: outfit \(currently 紅色圍巾\), accessories, pose, expression, camera angle, background, scene/);
    expect(p).toMatch(/Image 4 is only a pose reference/); // 2 張角色圖＋1 張使用者參考圖之後
    expect(p).toMatch(/pose: waving hand/);
    expect(p).toMatch(/Character notes: 永遠戴紅色圍巾/);
    expect(p).toMatch(/If an instruction conflicts with a locked item, keep the locked item/);
  });

  it('解除鎖定（這次解除或角色設定）後改列「允許變更」；沒有角色時維持原本的延伸設計提示詞', () => {
    const p = characterPrompt({ character: blue, locks: { ...DEFAULT_LOCKS, palette: false }, charRefs: 1 });
    expect(p).not.toMatch(/main color palette: 藍色身體/);
    expect(p).toMatch(/May change when requested: main color palette/);
    expect(p).toMatch(/Image 1 shows the character "小藍"/);
    expect(characterPrompt({ refCount: 1 })).toContain('Image 1 shows the character.');
  });

  it('沒填內容的鎖定特徵不寫進提示詞（只寫「保持參考圖的樣子」）', () => {
    const p = characterPrompt({ character: { name: 'X', features: {} }, locks: DEFAULT_LOCKS, charRefs: 1 });
    expect(p).toMatch(/Keep exactly the same \(locked\): face and facial features, hairstyle; body and head proportions; overall silhouette and outline; main color palette; materials, rendering and art style — as in the reference images/);
  });

  it('鎖定數量、項目定義', () => {
    expect(LOCK_ITEMS.map(([k]) => k)).toEqual(['face', 'proportions', 'silhouette', 'palette', 'style', 'outfit', 'accessories']);
    expect(lockedCount(DEFAULT_LOCKS)).toBe(5);
  });
});

describe('角色特徵鎖定：修改要求碰到鎖定項目時提示', () => {
  it('依關鍵字找出衝突的鎖定項目；未鎖定的不算', () => {
    expect(lockConflicts('把髮色改成金色、換成水彩畫風', DEFAULT_LOCKS)).toEqual(['face', 'palette', 'style']);
    expect(lockConflicts('改成 Q 版比例', DEFAULT_LOCKS)).toEqual(['proportions']);
    expect(lockConflicts('換一套西裝、戴帽子', DEFAULT_LOCKS)).toEqual([]); // 服裝、配件預設可變
    expect(lockConflicts('換一套西裝', { ...DEFAULT_LOCKS, outfit: true })).toEqual(['outfit']);
    expect(lockConflicts('坐在沙灘上揮手', DEFAULT_LOCKS)).toEqual([]);
    expect(lockConflicts('', DEFAULT_LOCKS)).toEqual([]);
  });
});

describe('主要顏色（色碼由像素計算，不花 AI 費用）', () => {
  const image = (blocks, w = 40, h = 40) => { // blocks: [[r,g,b,a, 佔比]]
    const data = new Uint8ClampedArray(w * h * 4); let i = 0;
    for (const [r, g, b, a, share] of blocks) for (let n = 0; n < Math.round(w * h * share); n++, i += 4) data.set([r, g, b, a], i);
    return { data, width: w, height: h };
  };
  it('依面積排序；忽略透明與接近白色的背景；相近顏色合併', () => {
    const out = dominantColors(image([[30, 136, 229, 255, 0.5], [32, 138, 231, 255, 0.1], [229, 57, 53, 255, 0.2], [255, 255, 255, 255, 0.1], [0, 0, 0, 0, 0.1]]));
    expect(out.slice(0, 2)).toEqual(['#1e88e5', '#e53935']);
    expect(out).not.toContain('#ffffff');
    expect(out.length).toBeLessThanOrEqual(6);
  });
  it('白色是角色主色時仍保留（佔非透明像素多數）', () => {
    expect(dominantColors(image([[250, 250, 250, 255, 0.8], [20, 20, 20, 255, 0.2]]), { ignoreWhite: false })[0]).toBe('#fafafa');
  });
});
