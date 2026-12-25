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

describe('健檢修正：色彩合併效能（結果需與原版逐一比較的寫法相同）', () => {
  // 原版 merge_similar 的直接寫法（穩定排序）：每個顏色與所有保留色逐一比較
  const reference = (rgb, t) => {
    const n = rgb.length / 3; const counts = new Map();
    for (let i = 0; i < n; i++) { const k = (rgb[i * 3] << 16) | (rgb[i * 3 + 1] << 8) | rgb[i * 3 + 2]; counts.set(k, (counts.get(k) || 0) + 1); }
    const colors = [...counts.keys()].sort((a, b) => a - b);
    const order = colors.map((k, i) => [i, counts.get(k)]).sort((a, b) => b[1] - a[1] || a[0] - b[0]).map((x) => x[0]);
    const map = new Map(); const kept = [];
    for (const id of order) {
      const k = colors[id]; let best = -1; let bd = Infinity;
      kept.forEach((q, j) => { const d = Math.max(Math.abs((q >> 16) - (k >> 16)), Math.abs(((q >> 8) & 255) - ((k >> 8) & 255)), Math.abs((q & 255) - (k & 255))); if (d < bd) { bd = d; best = j; } });
      if (best >= 0 && bd <= t) map.set(k, kept[best]); else { map.set(k, k); kept.push(k); }
    }
    const out = new Uint8Array(rgb.length);
    for (let i = 0; i < n; i++) { const m = map.get((rgb[i * 3] << 16) | (rgb[i * 3 + 1] << 8) | rgb[i * 3 + 2]); out[i * 3] = m >> 16; out[i * 3 + 1] = (m >> 8) & 255; out[i * 3 + 2] = m & 255; }
    return out;
  };
  // mulberry32：顏色幾乎都不重複（模擬雜訊多的 AI 圖）
  const random = (n, seed, spread = 256) => {
    let s = seed >>> 0; const a = new Uint8Array(n * 3);
    const next = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    for (let i = 0; i < a.length; i++) a[i] = Math.floor(next() * spread);
    return a;
  };
  for (const [n, t, spread] of [[3000, 3, 256], [3000, 8, 40], [5000, 32, 256], [4000, 0, 256], [2000, 255, 256]]) {
    it(`${n} 色、門檻 ${t}：與逐一比較的結果相同`, () => {
      const a = random(n, n + t, spread);
      expect(Array.from(mergeSimilar(a, t))).toEqual(Array.from(reference(a, t)));
    });
  }
  it('131072 個隨機色、門檻 3 在 3 秒內完成（大圖、小區塊時的格子數）', () => {
    const a = random(131072, 7);
    const t0 = performance.now(); mergeSimilar(a, 3);
    expect(performance.now() - t0).toBeLessThan(3000);
  }, 120_000);
});

describe('延伸偵測（原版不支援）：非整數倍網格、原生 1 px 像素圖', () => {
  const diffCells = (a, b) => { let n = 0; let max = 0; for (let i = 0; i < b.length; i += 4) { const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])); if (d) n++; if (d > max) max = d; } return { n, max }; };
  it('原版偵測得到的圖不受影響（延伸偵測只在原版失敗時才執行）', () => {
    expect(expected.extDetected.synth_clean_x8).toBe(true);
    const img = loadPng('synth_clean_x8.png');
    const d = detectBlockSize(img.data, img.width, img.height);
    expect([d.kind, d.blockSize, d.offsetX, d.offsetY, d.detected]).toEqual(['grid', 8, 0, 0, true]);
  });
  it('7.5 倍最近鄰縮放：偵測為非整數網格，還原後與原始小圖完全相同', () => {
    expect(expected.extDetected.synth_frac_7_5).toBe(false); // 原版判定失敗
    const img = loadPng('synth_frac_7_5.png'); const src = loadPng('synth_frac_7_5_src.png');
    const d = detectBlockSize(img.data, img.width, img.height);
    expect(d.kind).toBe('fractional');
    expect(d.detected).toBe(true);
    expect(Math.abs(d.blockSize - 7.5)).toBeLessThan(0.05);
    const r = snap(img.data, img.width, img.height, { s: d.blockSize, ox: d.offsetX, oy: d.offsetY, reduce: 'mode' });
    expect([r.nx, r.ny]).toEqual([src.width, src.height]);
    expect(diffCells(r.data, src.data).n).toBe(0);
  });
  it('約 6.4 倍縮放＋模糊＋雜訊：偵測為非整數網格，95% 以上的格子顏色正確', () => {
    expect(expected.extDetected.synth_frac_6_4_noisy).toBe(false);
    const img = loadPng('synth_frac_6_4_noisy.png'); const src = loadPng('synth_frac_6_4_noisy_src.png');
    const d = detectBlockSize(img.data, img.width, img.height);
    expect(d.kind).toBe('fractional');
    expect(Math.abs(d.blockSize - 6.4)).toBeLessThan(0.1);
    const r = snap(img.data, img.width, img.height, { s: d.blockSize, ox: d.offsetX, oy: d.offsetY, reduce: 'mode', merge: 3 });
    expect([r.nx, r.ny]).toEqual([src.width, src.height]);
    let ok = 0; for (let i = 0; i < src.data.length; i += 4) if (Math.max(Math.abs(r.data[i] - src.data[i]), Math.abs(r.data[i + 1] - src.data[i + 1]), Math.abs(r.data[i + 2] - src.data[i + 2])) <= 10) ok++;
    expect(ok / (src.data.length / 4)).toBeGreaterThanOrEqual(0.95);
  });
  it('原生 1 px 像素圖：辨識為原生像素圖（區塊 1 px），處理後與原圖相同', () => {
    expect(expected.extDetected.synth_native_1x).toBe(false);
    const img = loadPng('synth_native_1x.png');
    const d = detectBlockSize(img.data, img.width, img.height);
    expect([d.kind, d.blockSize, d.offsetX, d.offsetY, d.detected]).toEqual(['native', 1, 0, 0, true]);
    const r = snap(img.data, img.width, img.height, { s: 1, reduce: 'mode' });
    expect(diffCells(r.data, img.data).n).toBe(0);
  });
  for (const f of ['synth_noise.png', 'solid.png', 'photo_nogrid.png', 'synth_alpha_s8.png']) {
    it(`${f}：沒有網格的圖不會被延伸偵測誤判`, () => {
      const img = loadPng(f);
      const d = detectBlockSize(img.data, img.width, img.height);
      expect(d.detected).toBe(false);
      expect(d.kind).toBe('none');
    });
  }
  it('非整數區塊大小：格子邊界取四捨五入，邊緣以邊緣像素補齊', () => {
    // 10 px 寬、區塊 2.5：邊界 0, 3(2.5→3), 5, 8(7.5→8), 10 → 4 格，寬度 3/2/3/2
    const d = new Uint8ClampedArray(10 * 1 * 4);
    const cols = [[10, 0, 0], [10, 0, 0], [10, 0, 0], [20, 0, 0], [20, 0, 0], [30, 0, 0], [30, 0, 0], [30, 0, 0], [40, 0, 0], [40, 0, 0]];
    cols.forEach((c, i) => d.set([...c, 255], i * 4));
    const r = snap(d, 10, 1, { s: 2.5, ox: 0, oy: 0, reduce: 'mode' });
    expect([r.nx, r.ny]).toEqual([4, 1]);
    expect([r.data[0], r.data[4], r.data[8], r.data[12]]).toEqual([10, 20, 30, 40]);
  });
});
