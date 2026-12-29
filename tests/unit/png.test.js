import { describe, it, expect } from 'vitest';
import UPNG from 'upng-js';
import { encodePng, aiOverlay } from '../../src/features/image-studio/png';

describe('encodePng', () => {
  it('無損 RGBA PNG：解回來像素完全相同（含半透明）', () => {
    const w = 37; const h = 11; const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < data.length; i++) data[i] = (i * 31 + (i >> 3)) % 256;
    const png = encodePng({ data, width: w, height: h });
    expect(Array.from(png.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const img = UPNG.decode(png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength));
    expect([img.width, img.height, img.ctype, img.depth]).toEqual([w, h, 6, 8]);
    expect(Array.from(new Uint8Array(UPNG.toRGBA8(img)[0]))).toEqual(Array.from(data));
  });
});

describe('aiOverlay', () => {
  it('只在 AI 補全的像素畫斜線（其餘透明）；沒有 AI 像素時回傳 null', () => {
    const mask = new Uint8Array(16 * 16); for (let y = 4; y < 12; y++) for (let x = 4; x < 12; x++) mask[y * 16 + x] = 1;
    const o = aiOverlay(mask, 16, 16);
    const alpha = (x, y) => o.data[(y * 16 + x) * 4 + 3];
    expect(alpha(1, 1)).toBe(0);
    const inside = []; for (let y = 4; y < 12; y++) for (let x = 4; x < 12; x++) inside.push(alpha(x, y));
    expect(inside.some((a) => a > 0)).toBe(true); // 有斜線
    expect(inside.some((a) => a === 0) || inside.every((a) => a > 0 && a < 255)).toBe(true); // 半透明或間隔，看得到下面
    expect(aiOverlay(new Uint8Array(4), 2, 2)).toBeNull();
  });
});
