// 色盤限制：Pillow「median cut」量化（Image.quantize(colors, method=MEDIANCUT, dither=NONE)）的 JavaScript 移植。
// 依 Pillow src/libImaging/Quant.c、QuantHeap.c 的步驟逐一對照：顏色雜湊計數 → 三軸排序 → 依像素數最多的盒子切分 →
// 盒內平均成為色盤 → 每個像素對應到最近的色盤色（從所屬盒子開始搜尋）。不做抖色。
//
// 原始程式授權（MIT-CMU）：
//   The Python Imaging Library (PIL) is Copyright © 1997-2011 by Secret Labs AB, Copyright © 1995-2011 by Fredrik Lundh and contributors.
//   Pillow is the friendly PIL fork. It is Copyright © 2010 by Jeffrey 'Alex' Clark and contributors.
//   Quant.c written by Toby J Sargeant. 授權全文見 ../THIRD_PARTY_LICENSES.txt。

const MAX_HASH_ENTRIES = 65536;

/** Quant.c 的 PIXEL_HASH（32 位元無號整數運算） */
const pixelHash = (r, g, b) => ((r * 463) ^ Math.imul(g << 8, 10069) ^ Math.imul(b << 16, 64997)) >>> 0;
const distSq = (a, ai, b, bi) => { const dr = a[ai] - b[bi]; const dg = a[ai + 1] - b[bi + 1]; const db = a[ai + 2] - b[bi + 2]; return dr * dr + dg * dg + db * db; };

/** QuantHeap.c：以 1 為起點的最大堆積，比較盒子內的像素數 */
class BoxHeap {
  constructor() { this.h = [null]; }
  static cmp(a, b) { return a.pixelCount - b.pixelCount; }
  add(v) {
    let k = this.h.length; this.h.push(null);
    while (k !== 1) { if (BoxHeap.cmp(v, this.h[k >> 1]) <= 0) break; this.h[k] = this.h[k >> 1]; k >>= 1; }
    this.h[k] = v;
  }
  remove() {
    const n = this.h.length - 1;
    if (!n) return null;
    const r = this.h[1]; const v = this.h[n]; this.h.length = n; const count = n - 1;
    let k = 1;
    for (let l; k * 2 <= count; k = l) {
      l = k * 2;
      if (l < count && BoxHeap.cmp(this.h[l], this.h[l + 1]) < 0) l++;
      if (BoxHeap.cmp(v, this.h[l]) > 0) break;
      this.h[k] = this.h[l];
    }
    if (count) this.h[k] = v;
    return r;
  }
}

/**
 * 1. 顏色雜湊計數（依雜湊值比較；顏色種類超過 65536 時逐步降低精度，與 Pillow 相同）
 * @returns {{ entries: {r,g,b,count,ur,ug,ub}[], keyOf: (r,g,b)=>number }}
 */
function hashColors(rgb) {
  let scale = 0;
  let map = new Map();
  const keyOf = (r, g, b) => pixelHash(r >> scale, g >> scale, b >> scale);
  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
    const k = keyOf(r, g, b);
    const e = map.get(k);
    if (e) e.count++; else map.set(k, { r, g, b, count: 1 });
    while (map.size > MAX_HASH_ENTRIES) {
      scale++;
      const next = new Map();
      for (const v of map.values()) { const nk = keyOf(v.r, v.g, v.b); const ex = next.get(nk); if (ex) ex.count += v.count; else next.set(nk, v); }
      map = next;
    }
  }
  return { entries: [...map.values()].map((e) => ({ r: e.r >> scale, g: e.g >> scale, b: e.b >> scale, count: e.count, ur: e.r, ug: e.g, ub: e.b })), keyOf };
}

const val = (e, axis) => (axis === 0 ? e.r : axis === 1 ? e.g : e.b);

/** 2.～3. 切分盒子：lists[i] 為依第 i 軸由大到小排序的項目 */
function split(node) {
  const L = node.lists;
  const f = [0, 1, 2].map((i) => (val(L[i][0], i) - val(L[i][L[i].length - 1], i)) * [77, 150, 29][i]);
  let axis = 0; let best = f[0];
  for (let i = 1; i < 3; i++) if (best < f[i]) { best = f[i]; axis = i; }
  const list = L[axis];
  const right = new Set();
  const counts = [0, 0];
  let left = 0; let c = 0;
  for (; c < list.length;) {
    left += list[c].count; counts[0] += list[c].count; c++;
    if (left * 2 > node.pixelCount) break;
  }
  if (c < list.length) {
    const v = val(list[c - 1], axis);
    for (; c < list.length && val(list[c], axis) === v; c++) counts[0] += list[c].count;
  }
  for (; c < list.length; c++) { right.add(list[c]); counts[1] += list[c].count; }
  if (!right.size) {
    const v = val(list[list.length - 1], axis);
    for (let k = list.length - 1; k >= 0 && val(list[k], axis) === v; k--) { right.add(list[k]); counts[0] -= list[k].count; counts[1] += list[k].count; }
  }
  const mk = (pred, pixelCount) => ({ lists: L.map((l) => l.filter(pred)), pixelCount, l: null, r: null, volume: -1 });
  node.l = mk((e) => !right.has(e), counts[0]);
  node.r = mk((e) => right.has(e), counts[1]);
  node.lists = null;
}

function volume(node) {
  if (node.volume >= 0) return node.volume;
  const L = node.lists;
  if (!L[0].length) { node.volume = 0; return 0; }
  node.volume = [0, 1, 2].reduce((v, i) => v * (val(L[i][0], i) - val(L[i][L[i].length - 1], i) + 1), 1);
  return node.volume;
}

/**
 * 把 RGB 像素（Uint8Array，每 3 bytes 一個像素）限制為最多 colors 色，回傳新的 RGB 陣列。
 * 結果與 Pillow 的 Image.quantize(colors, Image.MEDIANCUT, dither=Image.NONE).convert('RGB') 相同。
 */
export function medianCutQuantize(rgb, colors) {
  const nPixels = rgb.length / 3;
  if (!nPixels || colors <= 0) return new Uint8Array(rgb);
  const { entries, keyOf } = hashColors(rgb);
  const sorted = [0, 1, 2].map((i) => entries.slice().sort((a, b) => val(b, i) - val(a, i)));
  const root = { lists: sorted, pixelCount: nPixels, l: null, r: null, volume: -1 };
  const heap = new BoxHeap(); heap.add(root);
  outer: for (let n = colors; --n;) {
    let node;
    do { node = heap.remove(); if (!node) break outer; } while (volume(node) === 1);
    split(node); heap.add(node.l); heap.add(node.r);
  }
  // 4. 葉節點依左→右編號（與 annotate_hash_table 相同），每個雜湊鍵對應到所屬盒子
  const boxOf = new Map();
  let nBox = 0;
  const walk = (node) => {
    if (node.l && node.r) { walk(node.l); walk(node.r); return; }
    const list = node.lists[0];
    for (const e of list) boxOf.set(keyOf(e.ur, e.ug, e.ub), nBox);
    if (list.length) nBox++;
  };
  walk(root);
  // 5.～6. 盒內所有像素的平均值成為色盤（四捨五入）
  const sum = new Float64Array(nBox * 3); const cnt = new Float64Array(nBox);
  const pixBox = new Int32Array(nPixels);
  for (let p = 0, i = 0; p < nPixels; p++, i += 3) {
    const b = boxOf.get(keyOf(rgb[i], rgb[i + 1], rgb[i + 2]));
    pixBox[p] = b; sum[b * 3] += rgb[i]; sum[b * 3 + 1] += rgb[i + 1]; sum[b * 3 + 2] += rgb[i + 2]; cnt[b]++;
  }
  const pal = new Uint8Array(nBox * 3);
  for (let b = 0; b < nBox; b++) for (let k = 0; k < 3; k++) pal[b * 3 + k] = Math.trunc(0.5 + sum[b * 3 + k] / cnt[b]);
  // 7. 色盤距離表（依距離、再依編號排序），每個像素從所屬盒子開始找最近的色盤色
  const dist = new Uint32Array(nBox * nBox);
  for (let i = 0; i < nBox; i++) for (let j = 0; j < i; j++) dist[i * nBox + j] = dist[j * nBox + i] = distSq(pal, i * 3, pal, j * 3);
  const order = [];
  for (let i = 0; i < nBox; i++) {
    const idx = Array.from({ length: nBox }, (_, j) => j);
    idx.sort((a, b) => dist[i * nBox + a] - dist[i * nBox + b] || a - b);
    order.push(idx);
  }
  const out = new Uint8Array(rgb.length);
  const memo = new Map();
  for (let p = 0, i = 0; p < nPixels; p++, i += 3) {
    const exact = (rgb[i] << 16) | (rgb[i + 1] << 8) | rgb[i + 2];
    let best = memo.get(exact);
    if (best === undefined) {
      const box = pixBox[p];
      let bestDist = distSq(pal, box * 3, rgb, i); best = box;
      const limit = bestDist * 4;
      const row = order[box];
      for (let j = 0; j < nBox; j++) {
        const idx = row[j];
        if (dist[box * nBox + idx] > limit) break;
        const d = distSq(pal, idx * 3, rgb, i);
        if (d < bestDist) { bestDist = d; best = idx; }
      }
      memo.set(exact, best);
    }
    out[i] = pal[best * 3]; out[i + 1] = pal[best * 3 + 1]; out[i + 2] = pal[best * 3 + 2];
  }
  return out;
}
