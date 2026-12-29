// 智慧拆圖層・像素保真合成（純函式，不需瀏覽器）
import { describe, it, expect } from 'vitest';
import { faithfulLayers, registerLayers } from '../../src/features/image-studio/faithful';
import { compositeOver } from '../../src/features/image-studio/layerExport';

const px = (w, h, fill) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(fill(x, y), (y * w + x) * 4); return { data, width: w, height: h }; };
const at = (p, x, y) => Array.from(p.data.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 4));
const maxDiff = (a, b) => { let m = 0; for (let i = 0; i < a.data.length; i++) m = Math.max(m, Math.abs(a.data[i] - b.data[i])); return m; };
// 原圖：漸層背景＋中間一個有紋理的方塊（x 20–39、y 16–31）
const W = 64; const H = 48;
const inSq = (x, y) => x >= 20 && x < 40 && y >= 16 && y < 32;
const noise = (x, y) => Math.floor((Math.abs(Math.sin(x * 12.9898 + y * 78.233)) * 43758.5453) % 64); // 不重複的紋理
const bgColor = (x, y) => [100 + x, 150 - y, 150 + noise(x, y), 255]; // 漸層＋紋理（位移時差異明顯）
const sqColor = (x, y) => [230, 40 + ((x * 7 + y * 3) % 50), 30, 255];
const original = px(W, H, (x, y) => (inSq(x, y) ? sqColor(x, y) : bgColor(x, y)));
// 模擬 AI 拆出的圖層：顏色略有偏差（重新生成），背景在方塊下方補畫成平均色
const shift = (c, d) => [Math.min(255, c[0] + d), Math.max(0, c[1] - d), c[2], c[3]];
const aiBg = (dx = 0, dy = 0) => px(W, H, (x, y) => (inSq(x - dx, y - dy) ? [140, 130, 200, 255] : shift(bgColor(x - dx, y - dy), 6)));
const aiSq = (dx = 0, dy = 0) => px(W, H, (x, y) => (inSq(x - dx, y - dy) ? shift(sqColor(x - dx, y - dy), 9) : [0, 0, 0, 3])); // 外圍有 alpha 3 的雜訊

describe('faithfulLayers', () => {
  it('看得到的像素換回原圖：疊回與原圖完全一致；被遮住的背景保留 AI 補畫並標示；alpha < 16 的雜訊清除', () => {
    const r = faithfulLayers(original, [aiBg(), aiSq()]);
    const [bg, sq] = r.layers;
    expect(maxDiff(compositeOver([{ pixels: bg, visible: true }, { pixels: sq, visible: true }], W, H), original)).toBeLessThanOrEqual(1);
    expect(at(sq, 25, 20)).toEqual(sqColor(25, 20)); // 方塊可見區＝原圖
    expect(at(bg, 5, 5)).toEqual(bgColor(5, 5)); // 背景可見區＝原圖
    expect(at(bg, 25, 20)).toEqual([140, 130, 200, 255]); // 方塊下方：AI 補畫
    expect(at(sq, 2, 2)[3]).toBe(0); // 雜訊 alpha 清掉
    expect(r.ai[0][20 * W + 25]).toBe(1); // 背景被遮處標示 AI
    expect(r.ai[0][5 * W + 5]).toBe(0);
    expect(r.ai[1][20 * W + 25]).toBe(0); // 方塊全部可見，不是 AI
    expect(r.stats.layers[0].aiRatio).toBeCloseTo((20 * 16) / (W * H), 3);
    expect(r.stats.layers[1].aiRatio).toBe(0);
    expect(r.stats.aiRatio).toBeCloseTo(320 / (W * H + 320), 3); // 全部圖層：AI 像素／不透明像素
    expect(r.stats.restore).toBeGreaterThan(99.5);
    expect(r.stats.offset).toEqual({ fit: 'stretch', dx: 0, dy: 0 });
    expect(r.stats.layers.every((l) => !l.warn)).toBe(true);
  });

  it('半透明邊緣：依合成公式反推顏色（去色邊），疊回仍等於原圖', () => {
    // 原圖的邊緣（x = 20）是前景與背景各半的混色；AI 圖層給的是帶紅色偏差的半透明邊
    const a = 128 / 255; const under = [140, 130, 200];
    const orig = px(W, H, (x, y) => (inSq(x, y) && x === 20 ? sqColor(x, y).slice(0, 3).map((c, k) => Math.round(c * a + under[k] * (1 - a))).concat(255) : inSq(x, y) ? sqColor(x, y) : bgColor(x, y)));
    const soft = px(W, H, (x, y) => (inSq(x, y) ? (x === 20 ? [255, 0, 0, 128] : sqColor(x, y)) : [0, 0, 0, 0]));
    const r = faithfulLayers(orig, [aiBg(), soft]);
    const out = compositeOver(r.layers.map((p) => ({ pixels: p, visible: true })), W, H);
    expect(maxDiff(out, orig)).toBeLessThanOrEqual(2);
    expect(at(r.layers[1], 20, 20).slice(0, 3).map((c, k) => Math.abs(c - sqColor(20, 20)[k]) <= 2)).toEqual([true, true, true]); // 去色邊：還原出前景本色
    expect(at(r.layers[1], 20, 20)[3]).toBe(128); // alpha 保留
  });

  it('兩個重疊的前景：下層被上層遮住的部分保留 AI 內容並標示；上層全部用原圖', () => {
    const lower = px(W, H, (x, y) => (x >= 10 && x < 30 && y >= 10 && y < 30 ? [10, 200, 10, 255] : [0, 0, 0, 0]));
    const upper = px(W, H, (x, y) => (inSq(x, y) ? sqColor(x, y) : [0, 0, 0, 0]));
    const orig = px(W, H, (x, y) => (inSq(x, y) ? sqColor(x, y) : x >= 10 && x < 30 && y >= 10 && y < 30 ? [12, 198, 12, 255] : bgColor(x, y)));
    const r = faithfulLayers(orig, [aiBg(), lower, upper]);
    expect(at(r.layers[1], 12, 12)).toEqual([12, 198, 12, 255]); // 下層可見處＝原圖
    expect(at(r.layers[1], 25, 20)).toEqual([10, 200, 10, 255]); // 下層被遮處＝AI
    expect(r.ai[1][20 * W + 25]).toBe(1);
    expect(r.ai[2][20 * W + 25]).toBe(0);
    expect(maxDiff(compositeOver(r.layers.map((p) => ({ pixels: p, visible: true })), W, H), orig)).toBeLessThanOrEqual(1);
  });

  it('AI 圖層整體位移時自動對位（找出位移量）後仍與原圖一致', () => {
    const r = faithfulLayers(original, [aiBg(3, 2), aiSq(3, 2)]);
    expect(r.stats.offset.dx).toBeCloseTo(3, 0);
    expect(r.stats.offset.dy).toBeCloseTo(2, 0);
    expect(at(r.layers[1], 25, 20)).toEqual(sqColor(25, 20));
    expect(r.stats.restore).toBeGreaterThan(99);
  });

  it('AI 輸出比例或尺寸與原圖不同（例如 2 倍大且左右各加邊）時，找出對應方式', () => {
    // 圖層 128×128：原圖等比縮放 2 倍置中（上下各 16px 透明邊）
    const big = (src) => px(128, 128, (x, y) => { const sx = Math.floor(x / 2); const sy = Math.floor((y - 16) / 2); return sy >= 0 && sy < H ? at(src, sx, sy) : [0, 0, 0, 0]; });
    const r = registerLayers(original, [big(aiBg()), big(aiSq())]);
    expect(r.fit).toBe('contain');
    const f = faithfulLayers(original, [big(aiBg()), big(aiSq())]);
    expect([f.layers[0].width, f.layers[0].height]).toEqual([W, H]);
    expect(at(f.layers[1], 25, 20)).toEqual(sqColor(25, 20));
  });

  it('某一層內容與原圖對不上時標示可能錯位；整體對位準確度降低', () => {
    const wrong = px(W, H, (x, y) => (inSq(x, y) ? [0, 255, 255, 255] : [0, 0, 0, 0]));
    const r = faithfulLayers(original, [aiBg(), wrong]);
    expect(r.stats.layers[1].warn).toBe(true);
    expect(r.stats.accuracy).toBeLessThan(97);
  });
});
