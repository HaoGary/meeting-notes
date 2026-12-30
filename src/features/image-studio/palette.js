// 角色主要顏色：從圖片像素計算色碼（不花 AI 費用、結果固定）
// 量化成 4 bit／通道的色格 → 依面積排序 → 相近顏色（距離 < 40）合併 → 取前 k 個的平均色
// 預設忽略透明像素與接近白色的背景（白色是主色時可關閉 ignoreWhite）
const hex = (n) => Math.round(n).toString(16).padStart(2, '0');

export function dominantColors({ data, width, height }, { k = 6, ignoreWhite = true } = {}) {
  const bins = new Map();
  for (let i = 0; i < width * height * 4; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
    if (a < 128 || (ignoreWhite && r >= 245 && g >= 245 && b >= 245)) continue;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bin = bins.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    bin.n++; bin.r += r; bin.g += g; bin.b += b; bins.set(key, bin);
  }
  const clusters = [];
  for (const bin of [...bins.values()].sort((x, y) => y.n - x.n)) {
    const c = { r: bin.r / bin.n, g: bin.g / bin.n, b: bin.b / bin.n };
    const near = clusters.find((x) => Math.hypot(x.r / x.n - c.r, x.g / x.n - c.g, x.b / x.n - c.b) < 40);
    if (near) { near.n += bin.n; near.r += bin.r; near.g += bin.g; near.b += bin.b; } else clusters.push({ ...bin });
  }
  return clusters.sort((x, y) => y.n - x.n).slice(0, k).map((c) => `#${hex(c.r / c.n)}${hex(c.g / c.n)}${hex(c.b / c.n)}`);
}

// 從圖片網址取得主要顏色（縮到 96 px 計算）；讀不到時回傳空陣列
export async function colorsFromUrl(url, opts) {
  try {
    const img = new Image(); img.crossOrigin = 'anonymous'; img.src = url; await img.decode();
    const s = Math.min(1, 96 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * s)); c.height = Math.max(1, Math.round(img.naturalHeight * s));
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, c.width, c.height);
    return dominantColors(g.getImageData(0, 0, c.width, c.height), opts);
  } catch { return []; }
}
