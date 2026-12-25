// 像素圖修復（True Pixel）演算法：與原專案 Python 版（revoltl/ruivo-true-pixel core.py）比對
// 預期結果由 scripts/pixelfix-compare/make_fixtures.py 以原始 Python 程式計算（測試圖為合成圖）
// 原版色彩合併對「出現次數相同」的顏色用不穩定排序（結果因 CPU 而異），前端採穩定排序，比對對象為 *Stable 結果；
// 與原版（不穩定排序）的差異另由 scripts/pixelfix-compare 的比較報告量化
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import {
  detectBlockSize, snap, mergeSimilar, limitPalette, upscaleNearest, countColors, REDUCE_MODES,
} from '../../src/features/pixelfix/engine/truePixel.js';

const require = createRequire(import.meta.url);
const UPNG = require('upng-js');
const DIR = new URL('../fixtures/pixelfix/', import.meta.url);
const expected = JSON.parse(fs.readFileSync(new URL('python-expected.json', DIR), 'utf8'));
const loadPng = (name) => {
  const png = UPNG.decode(fs.readFileSync(new URL(name, DIR)));
  return { data: new Uint8ClampedArray(UPNG.toRGBA8(png)[0]), width: png.width, height: png.height };
};
const fromB64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
const rgbOf = (rgba) => { const out = new Uint8Array((rgba.length / 4) * 3); for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) { out[j] = rgba[i]; out[j + 1] = rgba[i + 1]; out[j + 2] = rgba[i + 2]; } return out; };
const rgbaOf = (rgb) => { const out = new Uint8ClampedArray((rgb.length / 3) * 4); for (let i = 0, j = 0; j < rgb.length; i += 4, j += 3) { out[i] = rgb[j]; out[i + 1] = rgb[j + 1]; out[i + 2] = rgb[j + 2]; out[i + 3] = 255; } return out; };

describe('像素網格偵測（與 Python 原版一致）', () => {
  for (const c of expected.cases) {
    it(`${c.image}：區塊大小、偏移、可信度、是否成功`, () => {
      const img = loadPng(c.image);
      const d = detectBlockSize(img.data, img.width, img.height);
      expect([d.blockSize, d.offsetX, d.offsetY, d.detected]).toEqual([c.detect.block_size, c.detect.offset_x, c.detect.offset_y, c.detect.detected]);
      expect(d.confidence).toBeCloseTo(c.detect.confidence, 3);
    });
  }
  it('偵測結果附前幾名候選與說明；可信度不足時 detected 為 false', () => {
    const img = loadPng('synth_noise.png');
    const d = detectBlockSize(img.data, img.width, img.height);
    expect(d.detected).toBe(false);
    expect(d.confidence).toBeLessThan(1.6);
    expect(d.top.length).toBeGreaterThan(0);
  });
  it('回報進度（0～1，最後為 1）', () => {
    const img = loadPng('synth_grid_s7.png');
    const seen = [];
    detectBlockSize(img.data, img.width, img.height, { onProgress: (p) => seen.push(p) });
    expect(seen.length).toBeGreaterThan(3);
    expect(seen.at(-1)).toBe(1);
    expect(seen.every((p, i) => p >= 0 && p <= 1 && (i === 0 || p >= seen[i - 1]))).toBe(true);
  });
});

describe('取樣、色彩合併、色盤限制（與 Python 原版比對）', () => {
  expect(REDUCE_MODES).toEqual(['mode', 'median', 'mean', 'center']);
  for (const c of expected.cases.filter((x) => x.snaps.length)) {
    for (const sn of c.snaps) {
      it(`${c.image} ${sn.reduce} 合併 ${sn.merge} 色盤 ${sn.palette}：與 Python 每個像素相同`, () => {
        const img = loadPng(c.image);
        const r = snap(img.data, img.width, img.height, { s: c.detect.block_size, ox: c.detect.offset_x, oy: c.detect.offset_y, reduce: sn.reduce, merge: sn.merge, palette: sn.palette });
        expect([r.nx, r.ny]).toEqual([sn.nx, sn.ny]);
        expect(Array.from(rgbOf(r.data))).toEqual(Array.from(fromB64(sn.rgbStable))); // 每個像素完全相同
      });
    }
  }
  for (const c of expected.merge) {
    it(`色彩合併 ${c.w}×${c.h} 門檻 ${c.threshold}：與 Python（穩定排序）完全相同`, () => {
      expect(Array.from(mergeSimilar(fromB64(c.input), c.threshold))).toEqual(Array.from(fromB64(c.outputStable)));
    });
  }
  for (const c of expected.palette) {
    it(`色盤限制 ${c.w}×${c.h} → ${c.colors} 色：與 Pillow median cut 完全相同`, () => {
      expect(Array.from(limitPalette(fromB64(c.input), c.colors))).toEqual(Array.from(fromB64(c.output)));
    });
  }
});

describe('取樣方式細節', () => {
  // 一個 4×4 的格子：12 個像素 (10,20,30)、4 個像素 (201,201,201)
  const cell = () => {
    const d = new Uint8ClampedArray(4 * 4 * 4);
    for (let i = 0; i < 16; i++) { const v = i % 4 === 3 ? [201, 201, 201] : [10, 20, 30]; d.set([...v, 255], i * 4); }
    return d;
  };
  it('mode 取出現最多的顏色；median 取中位數；mean 取平均', () => {
    const px = (mode) => Array.from(snap(cell(), 4, 4, { s: 4, ox: 0, oy: 0, reduce: mode }).data);
    expect(px('mode')).toEqual([10, 20, 30, 255]);
    expect(px('median')).toEqual([10, 20, 30, 255]);
    expect(px('mean')).toEqual([58, 65, 73, 255]); // (10×12+201×4)/16 = 57.75 → 58（避開 .5 的進位差異）
  });
  it('center 只取格子中央一半見方（邊緣抗鋸齒不影響）', () => {
    const d = new Uint8ClampedArray(4 * 4 * 4);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const inner = x >= 1 && x <= 2 && y >= 1 && y <= 2; d.set(inner ? [90, 90, 90, 255] : [0, 0, 0, 255], (y * 4 + x) * 4); }
    expect(Array.from(snap(d, 4, 4, { s: 4, ox: 0, oy: 0, reduce: 'center' }).data)).toEqual([90, 90, 90, 255]);
  });
  it('不足一格的邊緣以邊緣像素延伸補齊，不會變暗', () => {
    const d = new Uint8ClampedArray(5 * 5 * 4).fill(255); // 5×5 白，區塊 4 → 2×2 格
    const r = snap(d, 5, 5, { s: 4, ox: 0, oy: 0, reduce: 'mean' });
    expect([r.nx, r.ny]).toEqual([2, 2]);
    expect(Array.from(r.data)).toEqual(new Array(16).fill(255));
  });
});

describe('透明背景', () => {
  // 8×4、區塊 4：左格 = 透明像素占多數（12/16），右格 = 紅色不透明，但含 4 個透明像素（rgb 為 0）
  const img = () => {
    const d = new Uint8ClampedArray(8 * 4 * 4);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) {
      const i = (y * 8 + x) * 4;
      if (x < 4) d.set(x === 0 ? [255, 0, 0, 255] : [0, 0, 0, 0], i);
      else d.set(x === 7 ? [0, 0, 0, 0] : [220, 30, 40, 255], i);
    }
    return d;
  };
  for (const mode of ['mode', 'median', 'mean', 'center']) {
    it(`${mode}：透明占多數的格子輸出全透明；不透明格子只用不透明像素取色（沒有黑邊）`, () => {
      const r = snap(img(), 8, 4, { s: 4, ox: 0, oy: 0, reduce: mode, merge: 3 });
      expect(r.data[3]).toBe(0);
      expect(Array.from(r.data.slice(4))).toEqual([220, 30, 40, 255]);
      expect(r.hasAlpha).toBe(true);
    });
  }
  it('全不透明的圖 hasAlpha 為 false，輸出 alpha 全為 255', () => {
    const d = new Uint8ClampedArray(4 * 4 * 4).fill(128);
    for (let i = 3; i < d.length; i += 4) d[i] = 255;
    const r = snap(d, 4, 4, { s: 2, ox: 0, oy: 0, reduce: 'mode' });
    expect(r.hasAlpha).toBe(false);
    expect([...r.data].filter((_, i) => i % 4 === 3).every((a) => a === 255)).toBe(true);
  });
  it('色盤限制與色彩合併不把透明格算進顏色', () => {
    const r = snap(img(), 8, 4, { s: 4, ox: 0, oy: 0, reduce: 'mode', palette: 2 });
    expect(r.data[3]).toBe(0);
    expect(Array.from(r.data.slice(4))).toEqual([220, 30, 40, 255]);
  });
});

describe('輸出', () => {
  it('最近鄰放大：每個像素變成 k×k 的同色方塊', () => {
    const small = new Uint8ClampedArray([1, 2, 3, 255, 9, 8, 7, 0]); // 2×1
    const big = upscaleNearest(small, 2, 1, 3);
    expect([big.width, big.height]).toEqual([6, 3]);
    expect(Array.from(big.data.slice(0, 4))).toEqual([1, 2, 3, 255]);
    expect(Array.from(big.data.slice(8, 12))).toEqual([1, 2, 3, 255]);
    expect(Array.from(big.data.slice(12, 16))).toEqual([9, 8, 7, 0]);
    expect(Array.from(big.data.slice((2 * 6 + 5) * 4, (2 * 6 + 5) * 4 + 4))).toEqual([9, 8, 7, 0]);
  });
  it('色彩數只計不透明像素', () => {
    expect(countColors(new Uint8ClampedArray([1, 1, 1, 255, 1, 1, 1, 255, 2, 2, 2, 255, 9, 9, 9, 0]))).toBe(2);
  });
  it('參數錯誤時拋出可讀的錯誤', () => {
    const d = new Uint8ClampedArray(4 * 4 * 4);
    expect(() => snap(d, 4, 4, { s: 0, ox: 0, oy: 0, reduce: 'mode' })).toThrow(/區塊大小/);
    expect(() => snap(d, 4, 4, { s: 2, ox: 0, oy: 0, reduce: 'xx' })).toThrow(/取樣方式/);
  });
  it('以合成輸入驗證 rgbaOf／rgbOf 測試工具', () => {
    expect(Array.from(rgbOf(rgbaOf(new Uint8Array([1, 2, 3]))))).toEqual([1, 2, 3]);
  });
});
