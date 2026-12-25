// 像素圖修復（True Pixel）核心演算法：在 Web Worker 中執行，所有運算都在瀏覽器內完成。
//
// 移植自 revoltl/ruivo-true-pixel 的 core.py（https://github.com/revoltl/ruivo-true-pixel），步驟與判斷門檻逐一對照：
//   偵測：灰階 → 相鄰像素差投影 → 每個候選區塊大小求網格偏移 → 「相鄰格色差 ÷ 格內標準差」→ 突出度（與鄰近候選的中位數相比）
//   取色：依網格切格（邊緣以邊緣像素補齊）→ mode／median／mean／center → 色彩合併 → 色盤限制（Pillow median cut，見 medianCut.js）
// 與原版不同處（原版只處理 RGB）：
//   1. 透明背景：格內不透明像素過半才輸出不透明；取色只用不透明像素，透明區不混入邊緣（避免黑邊）；輸出只有全透明或全不透明
//   2. 偵測的格內標準差改以積分影像與總和計算，數學上與原版相同，速度快約 10 倍
//   3. 為了與原版輸出一致，取樣與色彩轉換模擬 numpy 的 float32 運算
//   4. 延伸偵測（只在原版判定失敗時執行，原版能偵測的圖結果不變）：原生 1 px 像素圖、非整數倍縮放的網格
//
// MIT License — Copyright (c) 2026 The True Pixel Authors。授權全文見 ../THIRD_PARTY_LICENSES.txt。

import { medianCutQuantize } from './medianCut.js';

export const REDUCE_MODES = ['mode', 'median', 'mean', 'center'];
export const DETECT_DEFAULTS = { minS: 4, maxS: 128, purityLimit: 0.5, minRatio: 0.7, minProminence: 1.6 };
const OPAQUE = 128; // alpha ≥ 128 視為不透明

const f32 = Math.fround;
// numpy：u8 / 255.0 → float32
const UNIT = Float64Array.from({ length: 256 }, (_, u) => f32(u / 255));
// reduce_mode 的分桶：np.clip(b * 255.0, 0, 255).astype(int32) >> 3（float32 乘法後截斷）
const MODE_Q = Int32Array.from({ length: 256 }, (_, u) => Math.floor(f32(UNIT[u] * 255)) >> 3);
const W299 = f32(0.299), W587 = f32(0.587), W114 = f32(0.114);
// 灰階（Rec.601，float32）；半透明以 alpha 與中性灰（0.5）混合，透明區在偵測時視為一種顏色
const lumaAt = (d, i) => {
  const y = f32(f32(f32(UNIT[d[i]] * W299) + f32(UNIT[d[i + 1]] * W587)) + f32(UNIT[d[i + 2]] * W114));
  const a = d[i + 3];
  return a === 255 ? y : y * (a / 255) + 0.5 * (1 - a / 255);
};
// 浮點（0–1，float32）轉 0–255：四捨五入（merge 的輸入與最終輸出）／截斷（色盤限制的輸入）
const toU8Round = (m) => Math.min(255, Math.max(0, Math.floor(f32(f32(m * 255) + 0.5))));
const toU8Trunc = (m) => Math.min(255, Math.max(0, Math.floor(f32(m * 255))));

// ── 偵測 ───────────────────────────────────────────────

/** 邊緣強度投影：gx[i] = 第 i、i+1 欄之間的差異總和（豎直邊界），gy 同理 */
function projections(rgba, w, h) {
  const gx = new Float64Array(Math.max(0, w - 1));
  const gy = new Float64Array(Math.max(0, h - 1));
  let prev = new Float64Array(w); let cur = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) cur[x] = lumaAt(rgba, (y * w + x) * 4);
    for (let x = 0; x < w - 1; x++) gx[x] += Math.abs(cur[x + 1] - cur[x]);
    if (y) { let s = 0; for (let x = 0; x < w; x++) s += Math.abs(cur[x] - prev[x]); gy[y - 1] = s; }
    [prev, cur] = [cur, prev];
  }
  return { gx, gy };
}

/** 在投影曲線上依 s 折疊，峰值所在的餘數 +1 就是格子起點 */
function phaseFromProjection(proj, s) {
  const usable = Math.floor(proj.length / s) * s;
  if (usable < s * 2) return 0;
  const folded = new Float64Array(s);
  for (let i = 0; i < usable; i++) folded[i % s] += proj[i];
  let best = 0;
  for (let i = 1; i < s; i++) if (folded[i] > folded[best]) best = i;
  return (best + 1) % s;
}

/** 非整數區塊：邊界位置對 p 取餘數的加權圓周平均，回傳 (−p/2, p/2] 的實數偏移 */
function fracPhase(proj, p) {
  let c = 0; let sn = 0;
  for (let i = 0; i < proj.length; i++) { const a = (2 * Math.PI * (i + 1)) / p; c += proj[i] * Math.cos(a); sn += proj[i] * Math.sin(a); }
  return Math.round(((Math.atan2(sn, c) * p) / (2 * Math.PI)) * 100) / 100;
}
const isInt = (s) => Math.abs(s - Math.round(s)) < 1e-9;

/** 已知區塊大小，求網格偏移（非整數區塊回傳實數偏移） */
export function phaseFor(rgba, w, h, s) {
  const { gx, gy } = projections(rgba, w, h);
  if (!isInt(s)) return { offsetX: fracPhase(gx, s), offsetY: fracPhase(gy, s) };
  return { offsetX: phaseFromProjection(gx, s), offsetY: phaseFromProjection(gy, s) };
}

/** 格子邊界：第 k 條 = round(偏移 + k × 區塊)，整數區塊時就是 偏移 + k × 區塊（與原版相同） */
export function gridEdges(size, s, o) {
  const edges = [];
  for (let k = 0; ; k++) {
    const e = Math.max(0, Math.round(o + k * s));
    if (k && e <= edges[edges.length - 1]) continue;
    if (e >= size && k) { edges.push(e); break; }
    edges.push(e);
    if (e >= size) break;
  }
  return Int32Array.from(edges);
}

// 原生 1 px 像素圖：顏色少（≤ 256）、幾乎沒有半透明，而且有不少「左右鄰居都不同色」的單獨像素
// （整數倍放大的圖每個像素至少有一個同色鄰居，模糊或照片顏色多，都不符合）
function looksNative(rgba, w, h) {
  if (w < 8 || h < 8) return false;
  const seen = new Set(); let semi = 0; let isolated = 0; let counted = 0;
  const key = (i) => ((rgba[i] << 24) | (rgba[i + 1] << 16) | (rgba[i + 2] << 8) | rgba[i + 3]) >>> 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4; const a = rgba[i + 3];
      if (a && a !== 255) semi++;
      if (seen.size <= 256) seen.add(key(i));
      if (x > 0 && x < w - 1) { counted++; const k = key(i); if (k !== key(i - 4) && k !== key(i + 4)) isolated++; }
    }
  }
  return seen.size <= 256 && semi <= w * h * 0.01 && isolated >= counted * 0.02;
}

const median = (arr) => {
  const b = arr.slice().sort((x, y) => x - y); const m = b.length >> 1;
  return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
};

/**
 * 自動偵測像素區塊大小、網格偏移與可信度（突出度）。
 * @returns {{ blockSize, offsetX, offsetY, confidence, purity, detected, top: Array<{s, ox, oy, ratio, prominence, purity}> }}
 */
export function detectBlockSize(rgba, w, h, opts = {}) {
  const { minS, maxS, purityLimit, minRatio, minProminence } = { ...DETECT_DEFAULTS, ...opts };
  const onProgress = opts.onProgress || (() => {});
  const W1 = w + 1;
  // 積分影像（灰階總和）＋每列的平方總和與左右邊緣的平方前綴（格子外的邊只會小於一個區塊）
  const S = new Float64Array(W1 * (h + 1));
  const M = Math.min(w, maxS);
  const rowSq = new Float64Array(h);
  const leftSq = new Float64Array(h * (M + 1));
  const rightSq = new Float64Array(h * (M + 1));
  const gx = new Float64Array(Math.max(0, w - 1));
  const gy = new Float64Array(Math.max(0, h - 1));
  let prev = new Float64Array(w); let cur = new Float64Array(w);
  let total = 0; let totalSq = 0;
  for (let y = 0; y < h; y++) {
    let run = 0; let sq = 0;
    for (let x = 0; x < w; x++) {
      const v = lumaAt(rgba, (y * w + x) * 4); cur[x] = v;
      run += v; sq += v * v;
      S[(y + 1) * W1 + x + 1] = S[y * W1 + x + 1] + run;
      if (x < M) leftSq[y * (M + 1) + x + 1] = leftSq[y * (M + 1) + x] + v * v;
    }
    for (let k = 1; k <= M; k++) { const v = cur[w - k]; rightSq[y * (M + 1) + k] = rightSq[y * (M + 1) + k - 1] + v * v; }
    rowSq[y] = sq; total += run; totalSq += sq;
    for (let x = 0; x < w - 1; x++) gx[x] += Math.abs(cur[x + 1] - cur[x]);
    if (y) { let s = 0; for (let x = 0; x < w; x++) s += Math.abs(cur[x] - prev[x]); gy[y - 1] = s; }
    [prev, cur] = [cur, prev];
  }
  const N = w * h;
  const gstd = Math.sqrt(Math.max(0, totalSq / N - (total / N) ** 2)) + 1e-6;
  const box = (x0, y0, x1, y1) => S[y1 * W1 + x1] - S[y0 * W1 + x1] - S[y1 * W1 + x0] + S[y0 * W1 + x0];

  const records = [];
  const first = Math.max(2, minS);
  const count = Math.max(1, maxS - first + 1);
  for (let s = first; s <= maxS; s++) {
    if (s * 4 > Math.min(w, h)) break;
    const ox = phaseFromProjection(gx, s); const oy = phaseFromProjection(gy, s);
    const ny = Math.floor((h - oy) / s); const nx = Math.floor((w - ox) / s);
    if (ny >= 4 && nx >= 4) {
      const n = s * s; const means = new Float64Array(nx * ny);
      let m2 = 0;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x0 = ox + i * s; const y0 = oy + j * s;
        const m = box(x0, y0, x0 + s, y0 + s) / n; means[j * nx + i] = m; m2 += m * m;
      }
      // 格內變異數的平均 = 格子區域的平方平均 − 各格平均的平方平均（所有格子大小相同）
      const x1 = ox + nx * s; const y1 = oy + ny * s;
      let rectSq = 0;
      for (let y = oy; y < y1; y++) rectSq += rowSq[y] - leftSq[y * (M + 1) + ox] - rightSq[y * (M + 1) + (w - x1)];
      const intra = Math.sqrt(Math.max(0, rectSq / (nx * ny * n) - m2 / (nx * ny)));
      let dh = 0; let dv = 0;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx - 1; i++) dh += Math.abs(means[j * nx + i + 1] - means[j * nx + i]);
      for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx; i++) dv += Math.abs(means[(j + 1) * nx + i] - means[j * nx + i]);
      dh = nx > 1 ? dh / (ny * (nx - 1)) : 0; dv = ny > 1 ? dv / ((ny - 1) * nx) : 0;
      const boundary = (dh + dv) / 2;
      records.push({ s, ox, oy, ratio: boundary / (intra + 1e-3), boundary, intra, purity: intra / gstd });
    }
    onProgress((s - first + 1) / count);
  }
  // 突出度：與鄰近周期（±max(2, s/3)）比值的中位數相比，真正的周期是孤立的尖峰
  for (const r of records) {
    const span = Math.max(2, Math.floor(r.s / 3));
    const nb = records.filter((q) => q !== r && Math.abs(q.s - r.s) <= span).map((q) => q.ratio);
    r.prominence = r.ratio / ((nb.length ? median(nb) : 0) + 1e-6);
  }
  onProgress(1);
  let pool = records.filter((r) => r.purity <= purityLimit && r.ratio >= minRatio);
  if (!pool.length) pool = records.filter((r) => r.ratio >= minRatio);
  if (!pool.length) pool = records;
  const byProm = (list) => list.map((r, i) => [r, i]).sort((a, b) => b[0].prominence - a[0].prominence || a[1] - b[1]).map((x) => x[0]);
  const best = byProm(pool)[0];
  const top = byProm(records).slice(0, 6).map(({ s, ox, oy, ratio, prominence, purity }) => ({ s, ox, oy, ratio, prominence, purity }));
  const base = best
    ? { blockSize: best.s, offsetX: best.ox, offsetY: best.oy, confidence: best.prominence, purity: best.purity, detected: best.prominence >= minProminence, top }
    : { blockSize: 0, offsetX: 0, offsetY: 0, confidence: 0, purity: 0, detected: false, top: [] };
  if (base.detected) return { ...base, kind: 'grid' };
  if (opts.extended === false) return { ...base, kind: 'none' };
  // ── 延伸偵測：原版判定失敗才執行 ──
  if (looksNative(rgba, w, h)) return { ...base, blockSize: 1, offsetX: 0, offsetY: 0, detected: true, kind: 'native' };
  const frac = fractionalSearch({ w, h, gx, gy, box, rowSq, leftSq, rightSq, M, gstd, records, minS: first, maxS, purityLimit, minRatio, minProminence });
  if (frac) return { ...base, blockSize: frac.p, offsetX: frac.ox, offsetY: frac.oy, confidence: frac.prominence, purity: frac.purity, detected: true, kind: 'fractional' };
  return { ...base, kind: 'none' };
}

// 非整數倍縮放（例如 7.5 倍）：格寬在 7、8 之間交替。以 0.05 px 為間隔搜尋區塊大小，偏移取邊界位置的圓周平均；
// 比值計算與原版相同（格內標準差以像素加權），突出度與鄰近「整數」候選的中位數相比，且必須明顯優於最接近的整數區塊。
function fractionalSearch({ w, h, gx, gy, box, rowSq, leftSq, rightSq, M, gstd, records, minS, maxS, purityLimit, minRatio, minProminence }) {
  const top = Math.min(maxS, Math.floor(Math.min(w, h) / 4));
  let best = null;
  for (let p100 = Math.max(250, minS * 100 - 95); p100 <= top * 100; p100 += 5) {
    const p = p100 / 100;
    if (Math.abs(p - Math.round(p)) < 0.1) continue;
    const ox = fracPhase(gx, p); const oy = fracPhase(gy, p);
    const ex = gridEdges(w, p, ox); const ey = gridEdges(h, p, oy);
    // 只用完整落在圖內的格子（與原版相同）
    const xs = []; for (let i = 0; i + 1 < ex.length && ex[i + 1] <= w; i++) if (ex[i] < ex[i + 1]) xs.push(i);
    const ys = []; for (let j = 0; j + 1 < ey.length && ey[j + 1] <= h; j++) if (ey[j] < ey[j + 1]) ys.push(j);
    const nx = xs.length; const ny = ys.length;
    if (nx < 4 || ny < 4) continue;
    const x0 = ex[xs[0]]; const x1 = ex[xs[nx - 1] + 1]; const y0 = ey[ys[0]]; const y1 = ey[ys[ny - 1] + 1];
    if (x0 > M || w - x1 > M) continue;
    const means = new Float64Array(nx * ny); let wm2 = 0; let area = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a0 = ex[xs[i]]; const a1 = ex[xs[i] + 1]; const b0 = ey[ys[j]]; const b1 = ey[ys[j] + 1];
      const a = (a1 - a0) * (b1 - b0); const m = box(a0, b0, a1, b1) / a;
      means[j * nx + i] = m; wm2 += a * m * m; area += a;
    }
    let rectSq = 0;
    for (let y = y0; y < y1; y++) rectSq += rowSq[y] - leftSq[y * (M + 1) + x0] - rightSq[y * (M + 1) + (w - x1)];
    const intra = Math.sqrt(Math.max(0, rectSq / area - wm2 / area));
    let dh = 0; let dv = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx - 1; i++) dh += Math.abs(means[j * nx + i + 1] - means[j * nx + i]);
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx; i++) dv += Math.abs(means[(j + 1) * nx + i] - means[j * nx + i]);
    const ratio = ((dh / (ny * (nx - 1)) + dv / ((ny - 1) * nx)) / 2) / (intra + 1e-3);
    const purity = intra / gstd;
    if (purity > purityLimit || ratio < minRatio) continue;
    const span = Math.max(2, Math.floor(p / 3));
    const nb = records.filter((q) => Math.abs(q.s - p) <= span).map((q) => q.ratio);
    const near = records.filter((q) => Math.abs(q.s - p) < 1).map((q) => q.ratio);
    if (!nb.length) continue;
    const prominence = ratio / (median(nb) + 1e-6);
    if (prominence < minProminence || ratio < 1.15 * Math.max(0, ...near)) continue;
    if (!best || ratio > best.ratio) best = { p, ox, oy, ratio, prominence, purity };
  }
  return best;
}

// ── 取色 ───────────────────────────────────────────────

/** np.median（float32）：奇數取中間值；偶數取中間兩值的平均 */
function medianFromHist(hist, n) {
  const pick = (k) => { let c = 0; for (let u = 0; u < 256; u++) { c += hist[u]; if (c > k) return u; } return 255; };
  if (n % 2) return UNIT[pick(n >> 1)];
  return f32(f32(UNIT[pick((n >> 1) - 1)] + UNIT[pick(n >> 1)]) / 2);
}

/**
 * 依網格取色，回傳小圖（每格一個像素）。
 * @param {Uint8ClampedArray} rgba 原圖像素
 * @param {{ s: number, ox: number, oy: number, reduce: 'mode'|'median'|'mean'|'center', merge?: number, palette?: number }} p
 * @returns {{ data: Uint8ClampedArray, nx: number, ny: number, hasAlpha: boolean }}
 */
export function snap(rgba, w, h, { s, ox = 0, oy = 0, reduce = 'mode', merge = 0, palette = 0 }) {
  if (!(s >= 1)) throw new Error('區塊大小必須大於或等於 1');
  if (!REDUCE_MODES.includes(reduce)) throw new Error(`未知的取樣方式：${reduce}`);
  // 格子邊界：整數區塊為 偏移 + k × 區塊（與原版相同），非整數區塊四捨五入；超出圖片的部分以邊緣像素補齊
  const ex = gridEdges(w, s, ox); const ey = gridEdges(h, s, oy);
  const nx = ex.length - 1; const ny = ey.length - 1;
  if (ny < 1 || nx < 1 || ex[0] >= w || ey[0] >= h) throw new Error('區塊大小大於圖片尺寸');
  let hasAlpha = false;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) { hasAlpha = true; break; }

  const cells = nx * ny;
  const unit = new Float64Array(cells * 3); // 每格顏色（0–1，float32 數值）
  const opaque = new Uint8Array(cells).fill(1);
  const maxSide = Math.max(...Array.from({ length: nx }, (_, i) => ex[i + 1] - ex[i]), ...Array.from({ length: ny }, (_, j) => ey[j + 1] - ey[j]));
  const xs = new Int32Array(maxSide); const ys = new Int32Array(maxSide);
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  const modeCount = new Uint32Array(32768); const modeTouched = [];
  const idx = new Int32Array(maxSide * maxSide);

  for (let j = 0; j < ny; j++) {
    const ch = ey[j + 1] - ey[j];
    for (let k = 0; k < ch; k++) ys[k] = Math.min(ey[j] + k, h - 1);
    const loY = Math.floor(ch / 4); const hiY = ch - loY;
    for (let i = 0; i < nx; i++) {
      const cw = ex[i + 1] - ex[i];
      for (let k = 0; k < cw; k++) xs[k] = Math.min(ex[i] + k, w - 1);
      const loX = Math.floor(cw / 4); const hiX = cw - loX;
      const n = cw * ch;
      // 格內像素（不足一格以邊緣像素補齊）；有透明時只留不透明像素
      let m = 0; let opq = 0;
      for (let yy = 0; yy < ch; yy++) for (let xx = 0; xx < cw; xx++) {
        const p = (ys[yy] * w + xs[xx]) * 4;
        if (!hasAlpha || rgba[p + 3] >= OPAQUE) { idx[m++] = p; opq++; }
      }
      const c = j * nx + i;
      if (hasAlpha && opq * 2 < n) { opaque[c] = 0; continue; }
      let list = idx; let len = m;
      const centerOk = hiX > loX && hiY > loY;
      if (reduce === 'center' && centerOk) {
        // 只取中央一半見方
        const core = [];
        for (let yy = loY; yy < hiY; yy++) for (let xx = loX; xx < hiX; xx++) {
          const p = (ys[yy] * w + xs[xx]) * 4;
          if (!hasAlpha || rgba[p + 3] >= OPAQUE) core.push(p);
        }
        if (core.length) { list = core; len = core.length; }
      }
      const o = c * 3;
      if (reduce === 'mean' || (reduce === 'center' && !centerOk)) {
        // numpy 沿這個軸逐一以 float32 累加，再除以個數
        let r = 0; let g = 0; let b = 0;
        for (let q = 0; q < len; q++) { const p = list[q]; r = f32(r + UNIT[rgba[p]]); g = f32(g + UNIT[rgba[p + 1]]); b = f32(b + UNIT[rgba[p + 2]]); }
        unit[o] = f32(r / len); unit[o + 1] = f32(g / len); unit[o + 2] = f32(b / len);
      } else if (reduce === 'median' || reduce === 'center') {
        hist[0].fill(0); hist[1].fill(0); hist[2].fill(0);
        for (let q = 0; q < len; q++) { const p = list[q]; hist[0][rgba[p]]++; hist[1][rgba[p + 1]]++; hist[2][rgba[p + 2]]++; }
        for (let ch = 0; ch < 3; ch++) unit[o + ch] = medianFromHist(hist[ch], len);
      } else {
        // mode：每通道 5 位元分桶，取像素最多的桶（同數取編號小者），再取桶內原始像素的平均
        let best = -1; let bestCount = 0;
        for (let q = 0; q < len; q++) {
          const p = list[q];
          const key = (MODE_Q[rgba[p]] * 32 + MODE_Q[rgba[p + 1]]) * 32 + MODE_Q[rgba[p + 2]];
          if (!modeCount[key]) modeTouched.push(key);
          modeCount[key]++;
        }
        for (const key of modeTouched) if (modeCount[key] > bestCount || (modeCount[key] === bestCount && key < best)) { best = key; bestCount = modeCount[key]; }
        let r = 0; let g = 0; let b = 0;
        for (let q = 0; q < len; q++) {
          const p = list[q];
          if ((MODE_Q[rgba[p]] * 32 + MODE_Q[rgba[p + 1]]) * 32 + MODE_Q[rgba[p + 2]] === best) { r = f32(r + UNIT[rgba[p]]); g = f32(g + UNIT[rgba[p + 1]]); b = f32(b + UNIT[rgba[p + 2]]); }
        }
        unit[o] = f32(r / bestCount); unit[o + 1] = f32(g / bestCount); unit[o + 2] = f32(b / bestCount);
        for (const key of modeTouched) modeCount[key] = 0;
        modeTouched.length = 0;
      }
    }
  }

  // 色彩合併與色盤限制只看不透明的格子
  const live = []; for (let c = 0; c < cells; c++) if (opaque[c]) live.push(c);
  const gather = (fn) => { const a = new Uint8Array(live.length * 3); live.forEach((c, k) => { for (let ch = 0; ch < 3; ch++) a[k * 3 + ch] = fn(unit[c * 3 + ch]); }); return a; };
  let rgb = null; // 0–255 的整數顏色（經過合併或色盤限制後）
  if (merge > 0) rgb = mergeSimilar(gather(toU8Round), merge);
  if (palette > 0) {
    const input = rgb ? rgb.map((k) => toU8Trunc(UNIT[k])) : gather(toU8Trunc);
    rgb = limitPalette(input, palette);
  }
  const out = new Uint8ClampedArray(cells * 4);
  live.forEach((c, k) => {
    for (let ch = 0; ch < 3; ch++) out[c * 4 + ch] = rgb ? toU8Round(UNIT[rgb[k * 3 + ch]]) : toU8Round(unit[c * 3 + ch]);
    out[c * 4 + 3] = 255;
  });
  return { data: out, nx, ny, hasAlpha };
}

/**
 * 色彩合併：依出現次數由多到少，色差（各通道最大差）不超過 threshold 就併入最近的保留色。
 * @param {Uint8Array} rgb 每 3 bytes 一個顏色
 */
export function mergeSimilar(rgb, threshold) {
  if (threshold <= 0 || !rgb.length) return new Uint8Array(rgb);
  const n = rgb.length / 3;
  // np.unique(axis=0)：依 (r, g, b) 排序的唯一色與次數
  const counts = new Map();
  for (let i = 0; i < n; i++) { const k = (rgb[i * 3] << 16) | (rgb[i * 3 + 1] << 8) | rgb[i * 3 + 2]; counts.set(k, (counts.get(k) || 0) + 1); }
  const colors = [...counts.keys()].sort((a, b) => a - b);
  const order = colors.map((k, i) => [i, counts.get(k)]).sort((a, b) => b[1] - a[1] || a[0] - b[0]).map((x) => x[0]);
  const mapping = new Int32Array(colors.length);
  // 保留色依 (threshold + 1) 的立方格分桶：色差 ≤ threshold 的保留色一定在相鄰的 27 格內。
  // 只在這些格子找最近者（同距離取先保留者），結果與原版逐一比較所有保留色相同，但不必每次掃過全部保留色。
  const B = threshold + 1; const K = Math.ceil(256 / B);
  const buckets = new Map(); let keptCount = 0;
  for (const id of order) {
    const k = colors[id]; const r = k >> 16; const g = (k >> 8) & 255; const b = k & 255;
    const br = Math.floor(r / B); const bg = Math.floor(g / B); const bb = Math.floor(b / B);
    let bestJ = -1; let bestD = Infinity; let bestId = -1;
    for (let x = Math.max(0, br - 1); x <= Math.min(K - 1, br + 1); x++) {
      for (let y = Math.max(0, bg - 1); y <= Math.min(K - 1, bg + 1); y++) {
        for (let z = Math.max(0, bb - 1); z <= Math.min(K - 1, bb + 1); z++) {
          const list = buckets.get((x * K + y) * K + z);
          if (!list) continue;
          for (let q = 0; q < list.length; q += 5) {
            const d = Math.max(Math.abs(list[q + 2] - r), Math.abs(list[q + 3] - g), Math.abs(list[q + 4] - b));
            if (d < bestD || (d === bestD && list[q] < bestJ)) { bestD = d; bestJ = list[q]; bestId = list[q + 1]; }
          }
        }
      }
    }
    if (bestJ >= 0 && bestD <= threshold) { mapping[id] = bestId; continue; }
    mapping[id] = id;
    const key = (br * K + bg) * K + bb;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(keptCount++, id, r, g, b);
  }
  const index = new Map(colors.map((k, i) => [k, i]));
  const out = new Uint8Array(rgb.length);
  for (let i = 0; i < n; i++) {
    const k = colors[mapping[index.get((rgb[i * 3] << 16) | (rgb[i * 3 + 1] << 8) | rgb[i * 3 + 2])]];
    out[i * 3] = k >> 16; out[i * 3 + 1] = (k >> 8) & 255; out[i * 3 + 2] = k & 255;
  }
  return out;
}

/** 色盤限制（median cut，不抖色）；colors ≤ 0 表示不限制 */
export const limitPalette = (rgb, colors) => (colors > 0 ? medianCutQuantize(rgb, colors) : new Uint8Array(rgb));

// ── 輸出 ───────────────────────────────────────────────

/** 最近鄰放大 k 倍 */
export function upscaleNearest(small, nx, ny, k) {
  const width = nx * k; const height = ny * k;
  const data = new Uint8ClampedArray(width * height * 4);
  const src = new Uint32Array(small.buffer, small.byteOffset, nx * ny);
  const dst = new Uint32Array(data.buffer);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / k) * nx;
    for (let x = 0; x < width; x++) dst[y * width + x] = src[row + Math.floor(x / k)];
  }
  return { data, width, height };
}

/** 色彩數（只計不透明像素）；以 2 MB 的位元表記錄出現過的顏色，大圖也不會占用大量記憶體 */
export function countColors(rgba) {
  const seen = new Uint8Array(1 << 21);
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (!rgba[i + 3]) continue;
    const k = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2];
    const bit = 1 << (k & 7);
    if (!(seen[k >> 3] & bit)) { seen[k >> 3] |= bit; n++; }
  }
  return n;
}
