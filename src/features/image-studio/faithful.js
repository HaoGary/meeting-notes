// 智慧拆圖層・像素保真合成（純函式；在 Web Worker 執行，也可在 Node 測試）
// 目的：AI（Nano Banana 3）拆出的每一層都是重新生成的像素，顏色、細節與原圖會有些微差異。
// 這裡把「看得到的部分」換回原圖像素，只有被其他圖層遮住、需要補畫的地方保留 AI 內容並標示出來，
// 讓所有圖層疊回去後與原圖一致。
//
// 步驟
// 1. 對位：AI 輸出的尺寸／比例可能與原圖不同，也可能整體位移。依「拉伸／等比含邊／等比裁切」三種對應方式
//    加上位移量搜尋，找出與原圖差異最小的對應，再把每一層換算到原圖尺寸（雙線性、預乘 alpha，邊緣不發黑）。
// 2. 清除雜訊：前景圖層 alpha < 16 的像素視為空白（官方建議門檻）。
// 3. 由下到上合成：某像素若沒有更上層的前景遮住，就用原圖像素反推這一層的顏色
//    （預乘公式 F·a = 原圖 − 下方合成 ×(1−a)，半透明邊緣同時去除色邊）；被遮住的地方保留 AI 內容並標示。
// 4. 統計：每層 AI 補全比例、可見區與原圖差異（判斷是否可能錯位）、整體對位準確度與疊回還原度。

const ALPHA_MIN = 16;
const LOW_MAX = 160; // 對位用的低解析度長邊
const WARN_DIFF = 40; // 可見區平均色差（0–255）超過此值 → 可能錯位
const FITS = ['stretch', 'contain', 'cover'];

// 雙線性取樣（像素中心座標），回傳預乘的 [r, g, b, a]（rgb 0–255、a 0–1）；超出範圍視為透明
function sample(p, sx, sy, out) {
  const { data, width: w, height: h } = p;
  const x0 = Math.floor(sx); const y0 = Math.floor(sy); const fx = sx - x0; const fy = sy - y0;
  let r = 0; let g = 0; let b = 0; let a = 0;
  for (let k = 0; k < 4; k++) {
    const xi = x0 + (k & 1); const yi = y0 + (k >> 1);
    const wt = ((k & 1) ? fx : 1 - fx) * ((k >> 1) ? fy : 1 - fy);
    if (!wt || xi < 0 || yi < 0 || xi >= w || yi >= h) continue;
    const i = (yi * w + xi) * 4; const al = (data[i + 3] / 255) * wt;
    r += data[i] * al; g += data[i + 1] * al; b += data[i + 2] * al; a += al;
  }
  out[0] = r; out[1] = g; out[2] = b; out[3] = a;
  return out;
}

// 原圖座標 → 圖層座標的對應（含位移 dx、dy，單位為原圖像素）
function mapping(fit, W, H, lw, lh) {
  if (fit === 'stretch') return { kx: lw / W, ky: lh / H, ox: 0, oy: 0 };
  const k = fit === 'contain' ? Math.min(lw / W, lh / H) : Math.max(lw / W, lh / H);
  return { kx: k, ky: k, ox: (lw - W * k) / 2, oy: (lh - H * k) / 2 };
}
const srcX = (m, x, dx) => (x + 0.5 + dx) * m.kx + m.ox - 0.5;
const srcY = (m, y, dy) => (y + 0.5 + dy) * m.ky + m.oy - 0.5;

// 疊在白底上的顏色（比較差異用，原圖或圖層有透明時也能比較）
const onWhite = (s, c) => s[c] + (1 - s[3]) * 255;

// 以低解析度比較：AI 圖層疊合結果在某種對應＋位移下，與原圖的平均色差
function lowResDiff(orig, comp, m, dx, dy, grid) {
  const so = [0, 0, 0, 0]; const sc = [0, 0, 0, 0];
  let sum = 0;
  for (const [x, y] of grid) {
    sample(orig, x, y, so); sample(comp, srcX(m, x, dx), srcY(m, y, dy), sc);
    sum += Math.abs(onWhite(so, 0) - onWhite(sc, 0)) + Math.abs(onWhite(so, 1) - onWhite(sc, 1)) + Math.abs(onWhite(so, 2) - onWhite(sc, 2));
  }
  return sum / (grid.length * 3);
}

// 由下到上的直通 alpha 疊合（尺寸相同）
function stack(layers, w, h) {
  const out = new Float32Array(w * h * 4);
  for (const l of layers) {
    const d = l.data;
    for (let i = 0; i < w * h; i++) {
      const a = d[i * 4 + 3] / 255; if (!a) continue;
      const o = i * 4; const da = out[o + 3]; const oa = a + da * (1 - a);
      for (let c = 0; c < 3; c++) out[o + c] = (d[o + c] * a + out[o + c] * da * (1 - a)) / oa;
      out[o + 3] = oa;
    }
  }
  const res = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < out.length; i += 4) { res[i] = out[i]; res[i + 1] = out[i + 1]; res[i + 2] = out[i + 2]; res[i + 3] = Math.round(out[i + 3] * 255); }
  return { data: res, width: w, height: h };
}

// 找出 AI 圖層與原圖的對應方式與位移量
export function registerLayers(orig, layers) {
  const W = orig.width; const H = orig.height; const lw = layers[0].width; const lh = layers[0].height;
  const comp = stack(layers.map((l) => (l.width === lw && l.height === lh ? l : resizeNearest(l, lw, lh))), lw, lh);
  const f = Math.min(1, LOW_MAX / Math.max(W, H));
  const gw = Math.max(1, Math.round(W * f)); const gh = Math.max(1, Math.round(H * f));
  const grid = [];
  for (let v = 0; v < gh; v++) for (let u = 0; u < gw; u++) grid.push([(u + 0.5) / f - 0.5, (v + 0.5) / f - 0.5]);
  const sameAspect = Math.abs(lw / lh - W / H) < 1e-3;
  const fits = sameAspect ? ['stretch'] : FITS;
  const R = Math.max(2, Math.round(0.06 * Math.max(gw, gh)));
  let best = { fit: 'stretch', dx: 0, dy: 0, diff: Infinity };
  const tryAt = (fit, du, dv) => {
    const m = mapping(fit, W, H, lw, lh); const dx = du / f; const dy = dv / f;
    // 位移越小越優先（同分時選不位移、拉伸）
    const d = lowResDiff(orig, comp, m, dx, dy, grid) + 0.01 * (Math.abs(du) + Math.abs(dv)) + (fit === 'stretch' ? 0 : 0.005);
    if (d < best.diff) best = { fit, dx, dy, diff: d, du, dv };
  };
  // 逐一像素搜尋（紋理細的圖如頭髮、布料，跳格搜尋會錯過正確位置）
  for (const fit of fits) for (let dv = -R; dv <= R; dv++) for (let du = -R; du <= R; du++) tryAt(fit, du, dv);
  const m = mapping(best.fit, W, H, lw, lh);
  const raw = lowResDiff(orig, comp, m, best.dx, best.dy, grid);
  return { fit: best.fit, dx: Math.round(best.dx * 100) / 100, dy: Math.round(best.dy * 100) / 100, accuracy: Math.round((1 - raw / 255) * 1000) / 10 };
}

// 尺寸不同的圖層（少見）先以最近鄰縮放到第一層的尺寸
function resizeNearest(l, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(l.width - 1, Math.floor((x * l.width) / w)); const sy = Math.min(l.height - 1, Math.floor((y * l.height) / h));
    out.set(l.data.subarray((sy * l.width + sx) * 4, (sy * l.width + sx) * 4 + 4), (y * w + x) * 4);
  }
  return { data: out, width: w, height: h };
}

// 依對應方式把圖層換算到原圖尺寸（預乘雙線性，再還原成直通 alpha）
function warp(l, W, H, reg) {
  const m = mapping(reg.fit, W, H, l.width, l.height);
  if (l.width === W && l.height === H && m.kx === 1 && m.ky === 1 && !reg.dx && !reg.dy) return { data: new Uint8ClampedArray(l.data), width: W, height: H };
  const out = new Uint8ClampedArray(W * H * 4); const s = [0, 0, 0, 0];
  for (let y = 0; y < H; y++) {
    const sy = srcY(m, y, reg.dy);
    for (let x = 0; x < W; x++) {
      sample(l, srcX(m, x, reg.dx), sy, s);
      if (s[3] <= 0) continue;
      const o = (y * W + x) * 4;
      out[o] = Math.round(s[0] / s[3]); out[o + 1] = Math.round(s[1] / s[3]); out[o + 2] = Math.round(s[2] / s[3]); out[o + 3] = Math.round(s[3] * 255);
    }
  }
  return { data: out, width: W, height: H };
}

// 主函式：original 與 layers 為 { data: RGBA, width, height }；layers 依由下到上（第 0 層為背景）
// 回傳 { layers（原圖尺寸）, ai（每層 AI 補全遮罩，1 = AI 內容）, stats }
export function faithfulLayers(original, layers) {
  const W = original.width; const H = original.height; const N = W * H; const O = original.data;
  const reg = registerLayers(original, layers);
  const warped = layers.map((l) => warp(l, W, H, reg));
  // 前景雜訊：alpha < 16 視為空白
  for (let i = 1; i < warped.length; i++) { const d = warped[i].data; for (let p = 0; p < N; p++) if (d[p * 4 + 3] < ALPHA_MIN) { d[p * 4] = 0; d[p * 4 + 1] = 0; d[p * 4 + 2] = 0; d[p * 4 + 3] = 0; } }
  // 每層「上方是否沒有任何前景」：由上往下累積
  const clear = warped.map(() => new Uint8Array(N));
  const covered = new Uint8Array(N);
  for (let i = warped.length - 1; i >= 0; i--) {
    const d = warped[i].data;
    for (let p = 0; p < N; p++) { clear[i][p] = covered[p] ? 0 : 1; if (i > 0 && d[p * 4 + 3]) covered[p] = 1; }
  }
  const outLayers = []; const ai = []; const layerStats = [];
  const Bp = new Float32Array(N * 4); // 下方已完成圖層的預乘合成
  warped.forEach((wl, i) => {
    const d = wl.data; const out = new Uint8ClampedArray(N * 4); const mask = new Uint8Array(N);
    let opaque = 0; let aiCount = 0; let diffSum = 0; let diffN = 0;
    for (let p = 0; p < N; p++) {
      const o = p * 4; const a8 = d[o + 3];
      if (i === 0 && clear[0][p]) {
        // 背景、上方沒有前景：直接用原圖
        out[o] = O[o]; out[o + 1] = O[o + 1]; out[o + 2] = O[o + 2]; out[o + 3] = O[o + 3];
      } else if (!a8) {
        // 空白
      } else if (clear[i][p]) {
        // 可見：依原圖反推顏色（預乘），alpha 沿用 AI 圖層
        const a = a8 / 255; const oa = O[o + 3] / 255;
        for (let c = 0; c < 3; c++) {
          const fp = Math.min(255 * a, Math.max(0, O[o + c] * oa - Bp[o + c] * (1 - a)));
          out[o + c] = Math.round(fp / a);
        }
        out[o + 3] = a8;
        if (a8 >= 250) { diffSum += (Math.abs(d[o] - O[o]) + Math.abs(d[o + 1] - O[o + 1]) + Math.abs(d[o + 2] - O[o + 2])) / 3; diffN++; }
      } else {
        // 被上層遮住：保留 AI 補畫的內容
        out[o] = d[o]; out[o + 1] = d[o + 1]; out[o + 2] = d[o + 2]; out[o + 3] = a8; mask[p] = 1; aiCount++;
      }
      const oa8 = out[o + 3];
      if (oa8) opaque++;
      // 更新下方合成（預乘）
      const a = oa8 / 255;
      for (let c = 0; c < 3; c++) Bp[o + c] = out[o + c] * a + Bp[o + c] * (1 - a);
      Bp[o + 3] = a + Bp[o + 3] * (1 - a);
    }
    const meanDiff = diffN ? diffSum / diffN : 0;
    outLayers.push({ data: out, width: W, height: H }); ai.push(mask);
    layerStats.push({ aiCount, opaque, aiRatio: opaque ? aiCount / opaque : 0, visibleDiff: Math.round(meanDiff * 10) / 10, warn: i > 0 && diffN > 0 && meanDiff > WARN_DIFF });
  });
  // 疊回還原度：最終合成與原圖的差異
  let sum = 0;
  for (let p = 0; p < N; p++) {
    const o = p * 4; const a = Bp[o + 3]; const oa = O[o + 3] / 255;
    for (let c = 0; c < 3; c++) sum += Math.abs((Bp[o + c] + (1 - a) * 255) - (O[o + c] * oa + (1 - oa) * 255));
  }
  const restore = Math.round((1 - sum / (N * 3) / 255) * 1000) / 10;
  const totalOpaque = layerStats.reduce((n, l) => n + l.opaque, 0);
  const aiRatio = totalOpaque ? layerStats.reduce((n, l) => n + l.aiCount, 0) / totalOpaque : 0;
  return { layers: outLayers, ai, stats: { offset: { fit: reg.fit, dx: reg.dx, dy: reg.dy }, accuracy: reg.accuracy, restore, aiRatio, layers: layerStats } };
}
