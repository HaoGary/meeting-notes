// 圖層匯出：ZIP（fflate，專案既有）與 Photoshop PSD（ag-psd），全部在瀏覽器完成
// - 圖層順序一律「由下到上」（第 1 層在最底）；名稱、顯示狀態照畫面上的設定
// - ZIP：每層原始 PNG 位元組不重新編碼（不損失半透明像素）＋ layers.json（名稱、順序、顯示、內容範圍）
// - PSD：每層裁成實際內容範圍並寫入原始座標（left／top），隱藏的圖層保留但設為隱藏，另附合成圖
// - 套件以動態載入，只有按下匯出才下載，不影響其他頁面
import UPNG from 'upng-js';

const BAD_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;

// 不透明像素（alpha > 0）的範圍；全透明回傳 null
export function alphaBounds({ data, width, height }) {
  let x0 = width; let y0 = height; let x1 = -1; let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] === 0) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

export function cropPixels({ data, width }, b) {
  const out = new Uint8ClampedArray(b.width * b.height * 4);
  for (let y = 0; y < b.height; y++) out.set(data.subarray(((b.top + y) * width + b.left) * 4, ((b.top + y) * width + b.left + b.width) * 4), y * b.width * 4);
  return { data: out, width: b.width, height: b.height };
}

// 由下到上 alpha 疊合（straight alpha），略過隱藏圖層；尺寸不同的圖層以左上角對齊
export function compositeOver(layers, width, height) {
  const out = new Float32Array(width * height * 4);
  for (const l of layers) {
    if (!l.visible || !l.pixels) continue;
    const { data, width: w, height: h } = l.pixels;
    for (let y = 0; y < Math.min(h, height); y++) {
      for (let x = 0; x < Math.min(w, width); x++) {
        const s = (y * w + x) * 4; const d = (y * width + x) * 4;
        const a = data[s + 3] / 255; if (!a) continue;
        const da = out[d + 3]; const oa = a + da * (1 - a);
        for (let c = 0; c < 3; c++) out[d + c] = (data[s + c] * a + out[d + c] * da * (1 - a)) / oa;
        out[d + 3] = oa;
      }
    }
  }
  const res = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < out.length; i += 4) { res[i] = out[i]; res[i + 1] = out[i + 1]; res[i + 2] = out[i + 2]; res[i + 3] = Math.round(out[i + 3] * 255); }
  return { data: res, width, height };
}

// 檔名：01_背景.png…（由下到上）；去掉檔名不能用的字元；同名加 (2)、(3)
export function layerFileNames(names) {
  const seen = new Map();
  return names.map((n, i) => {
    const base = String(n || `圖層 ${i}`).replace(BAD_CHARS, '_').trim() || `圖層 ${i}`;
    const k = seen.get(base) || 0; seen.set(base, k + 1);
    return `${String(i + 1).padStart(2, '0')}_${k ? `${base} (${k + 1})` : base}.png`;
  });
}

export const exportFileName = (ext, d = new Date()) => `layers-${d.toISOString().slice(0, 19).replace(/[-:T]/g, '')}.${ext}`;

// layers：[{ name, png: Uint8Array, visible, bounds, aiRatio?, children? }]（由下到上）；pixelFaithful：是否已換回原圖像素
// children：再次拆解的子圖層 → 放在以父圖層命名的資料夾，資料夾內 00 為父圖層本身（未拆），其後為子圖層
export async function buildZip({ width, height, layers, pixelFaithful }) {
  const { zipSync, strToU8 } = await import('fflate');
  const files = {};
  const info = (l, file, order) => ({ order, file, name: l.name, visible: !!l.visible, left: l.bounds?.left ?? 0, top: l.bounds?.top ?? 0, width: l.bounds?.width ?? 0, height: l.bounds?.height ?? 0, ...(l.aiRatio != null ? { ai_filled_ratio: Math.round(l.aiRatio * 1000) / 1000 } : {}) });
  const names = layerFileNames(layers.map((l) => l.name));
  const entries = layers.map((l, i) => {
    if (!l.children?.length) { files[names[i]] = [l.png, { level: 0 }]; return info(l, names[i], i + 1); }
    const dir = names[i].replace(/\.png$/, '');
    const self = `${dir}/00_${String(l.name || '').replace(BAD_CHARS, '_')}（未拆）.png`;
    files[self] = [l.png, { level: 0 }];
    const childNames = layerFileNames(l.children.map((c) => c.name)).map((n) => `${dir}/${n}`);
    l.children.forEach((c, k) => { files[childNames[k]] = [c.png, { level: 0 }]; });
    return { ...info(l, self, i + 1), children: l.children.map((c, k) => info(c, childNames[k], k + 1)) };
  });
  const meta = { width, height, order: 'bottom-to-top', ...(pixelFaithful !== undefined ? { pixel_faithful: !!pixelFaithful } : {}), layers: entries };
  files['layers.json'] = strToU8(JSON.stringify(meta, null, 2));
  return zipSync(files);
}

// layers：[{ name, pixels: { data, width, height }, visible, children? }]（由下到上）
// children：群組資料夾（父圖層名稱），內含父圖層本身「（未拆）」與子圖層；合成圖只疊顯示中的圖層
export async function buildPsd({ width, height, layers }) {
  const { writePsdUint8Array } = await import('ag-psd');
  const pixelLayer = (l, name = l.name) => {
    const b = l.pixels ? alphaBounds(l.pixels) : null;
    const base = { name: String(name || '圖層'), hidden: !l.visible, opacity: 1 };
    if (!b) return base; // 全透明：保留空圖層（名稱與順序不變）
    return { ...base, left: b.left, top: b.top, right: b.left + b.width, bottom: b.top + b.height, imageData: cropPixels(l.pixels, b) };
  };
  const children = layers.map((l) => (l.children?.length
    ? { name: String(l.name || '群組'), opened: true, children: [pixelLayer(l, `${l.name}（未拆）`), ...l.children.map((c) => pixelLayer(c))] }
    : pixelLayer(l)));
  const flat = layers.flatMap((l) => [l, ...(l.children || [])]);
  return writePsdUint8Array({ width, height, children, imageData: compositeOver(flat, width, height) }, { noBackground: true });
}

// 讀取一層：PNG 保留原始位元組並用 UPNG 解出精確像素（不經 canvas 預乘，半透明不失真）；其他格式經 canvas 轉成 PNG
export async function loadLayer(url, size) {
  const blob = await (await fetch(url)).blob();
  const buf = new Uint8Array(await blob.arrayBuffer());
  const isPng = buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71;
  if (isPng) {
    const img = UPNG.decode(buf.buffer);
    const pixels = { data: new Uint8ClampedArray(UPNG.toRGBA8(img)[0]), width: img.width, height: img.height };
    return { png: buf, pixels: size && (img.width !== size.width || img.height !== size.height) ? await resize(pixels, size) : pixels };
  }
  const obj = URL.createObjectURL(blob);
  const img = new Image(); img.src = obj;
  try { await img.decode(); } finally { URL.revokeObjectURL(obj); }
  const w = size?.width || img.naturalWidth; const h = size?.height || img.naturalHeight;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0, w, h);
  const id = g.getImageData(0, 0, w, h);
  const png = new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer());
  return { png, pixels: { data: id.data, width: w, height: h } };
}

// 長邊超過 maxSide 時等比縮小（像素保真合成的工作尺寸上限，避免超大圖占用過多記憶體）
export async function fitPixels(pixels, maxSide) {
  const k = maxSide / Math.max(pixels.width, pixels.height);
  if (k >= 1) return pixels;
  return resize(pixels, { width: Math.round(pixels.width * k), height: Math.round(pixels.height * k) });
}

// 尺寸與文件不同的圖層（少見）：縮放到文件尺寸
async function resize(pixels, size) {
  const src = document.createElement('canvas'); src.width = pixels.width; src.height = pixels.height;
  src.getContext('2d').putImageData(new ImageData(pixels.data, pixels.width, pixels.height), 0, 0);
  const c = document.createElement('canvas'); c.width = size.width; c.height = size.height;
  const g = c.getContext('2d'); g.drawImage(src, 0, 0, size.width, size.height);
  const id = g.getImageData(0, 0, size.width, size.height);
  return { data: id.data, width: size.width, height: size.height };
}

// 匯出目前畫面上的圖層（順序、名稱、顯示狀態照畫面）；kind：zip | psd
// items：[{ url, name, visible, aiRatio?, children?: [同上] }]
export async function exportLayers(kind, items, { pixelFaithful } = {}) {
  const first = await loadLayer(items[0].url);
  const size = { width: first.pixels.width, height: first.pixels.height };
  const load = async (l, i) => { const d = i === 0 && l === items[0] ? first : await loadLayer(l.url, size); return { name: l.name, visible: l.visible, png: d.png, pixels: d.pixels, bounds: alphaBounds(d.pixels), aiRatio: l.aiRatio }; };
  const layers = await Promise.all(items.map(async (l, i) => ({ ...(await load(l, i)), ...(l.children?.length ? { children: await Promise.all(l.children.map((c) => load(c, -1))) } : {}) })));
  const bytes = kind === 'psd' ? await buildPsd({ ...size, layers }) : await buildZip({ ...size, layers, pixelFaithful });
  return new Blob([bytes], { type: kind === 'psd' ? 'image/vnd.adobe.photoshop' : 'application/zip' });
}
