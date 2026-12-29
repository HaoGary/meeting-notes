// 圖層匯出（ZIP／PSD）：純函式測試，不需瀏覽器
import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { readPsd, initializeCanvas } from 'ag-psd';

// Node 沒有 canvas：讀回 PSD 只需要 ImageData 容器
initializeCanvas(() => { throw new Error('no canvas in test'); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }));
import { alphaBounds, cropPixels, compositeOver, layerFileNames, buildZip, buildPsd, exportFileName } from '../../src/features/image-studio/layerExport';

// w×h 的 RGBA；fill(x, y) 回傳 [r, g, b, a]
const px = (w, h, fill) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(fill(x, y), (y * w + x) * 4); return { data, width: w, height: h }; };

describe('alphaBounds／cropPixels', () => {
  it('找出不透明像素的範圍；全透明回傳 null；裁切後像素不變', () => {
    const p = px(6, 5, (x, y) => (x >= 2 && x <= 4 && y >= 1 && y <= 2 ? [10 * x, 20 * y, 99, x === 4 ? 3 : 255] : [0, 0, 0, 0]));
    expect(alphaBounds(p)).toEqual({ left: 2, top: 1, width: 3, height: 2 });
    expect(alphaBounds(px(3, 3, () => [255, 255, 255, 0]))).toBeNull();
    const c = cropPixels(p, alphaBounds(p));
    expect([c.width, c.height]).toEqual([3, 2]);
    expect(Array.from(c.data.slice(0, 4))).toEqual([20, 20, 99, 255]); // (2,1)
    expect(Array.from(c.data.slice(8, 12))).toEqual([40, 20, 99, 3]); // (4,1) 半透明也保留
  });
});

describe('compositeOver', () => {
  it('由下到上 alpha 疊合（略過隱藏圖層），結果與手算一致', () => {
    const bg = px(1, 1, () => [0, 0, 255, 255]);
    const red50 = px(1, 1, () => [255, 0, 0, 128]);
    const hidden = px(1, 1, () => [0, 255, 0, 255]);
    const out = compositeOver([{ pixels: bg, visible: true }, { pixels: red50, visible: true }, { pixels: hidden, visible: false }], 1, 1);
    const [r, g, b, a] = out.data;
    expect([Math.abs(r - 128) <= 1, g, Math.abs(b - 127) <= 1, a]).toEqual([true, 0, true, 255]);
  });
});

describe('layerFileNames', () => {
  it('依由下到上編號；去掉檔名不能用的字元；同名加序號', () => {
    expect(layerFileNames(['背景', '人物/角色', '圖層 2', '圖層 2'])).toEqual(['01_背景.png', '02_人物_角色.png', '03_圖層 2.png', '04_圖層 2 (2).png']);
  });
  it('exportFileName：依時間命名', () => {
    expect(exportFileName('psd', new Date(Date.UTC(2026, 11, 29, 3, 4, 5)))).toBe('layers-20261229030405.psd');
  });
});

describe('buildZip', () => {
  it('打包每層 PNG（原始位元組不變）與 layers.json（名稱、順序、顯示狀態、內容範圍）', async () => {
    const png = (n) => new Uint8Array([137, 80, 78, 71, n]);
    const zip = await buildZip({ width: 4, height: 3, layers: [
      { name: '背景', png: png(1), visible: true, bounds: { left: 0, top: 0, width: 4, height: 3 } },
      { name: '人物', png: png(2), visible: false, bounds: { left: 1, top: 1, width: 2, height: 1 } },
    ] });
    const files = unzipSync(zip);
    expect(Object.keys(files).sort()).toEqual(['01_背景.png', '02_人物.png', 'layers.json']);
    expect(Array.from(files['02_人物.png'])).toEqual([137, 80, 78, 71, 2]);
    const meta = JSON.parse(strFromU8(files['layers.json']));
    expect(meta).toEqual({ width: 4, height: 3, order: 'bottom-to-top', layers: [
      { order: 1, file: '01_背景.png', name: '背景', visible: true, left: 0, top: 0, width: 4, height: 3 },
      { order: 2, file: '02_人物.png', name: '人物', visible: false, left: 1, top: 1, width: 2, height: 1 },
    ] });
  });
});

describe('buildPsd', () => {
  it('多圖層 PSD：名稱、由下到上順序、隱藏狀態、裁切後的原始座標與像素；附合成圖', async () => {
    const bg = px(8, 6, () => [200, 200, 200, 255]);
    const dot = px(8, 6, (x, y) => (x >= 5 && x <= 6 && y >= 2 && y <= 4 ? [255, 0, 0, y === 4 ? 128 : 255] : [0, 0, 0, 0]));
    const empty = px(8, 6, () => [0, 0, 0, 0]);
    const buf = await buildPsd({ width: 8, height: 6, layers: [
      { name: '背景', pixels: bg, visible: true },
      { name: '紅點', pixels: dot, visible: true },
      { name: '空白', pixels: empty, visible: false },
    ] });
    const psd = readPsd(buf, { useImageData: true, skipThumbnail: true });
    expect([psd.width, psd.height]).toEqual([8, 6]);
    expect(psd.children.map((l) => [l.name, l.left ?? 0, l.top ?? 0, (l.right ?? 0) - (l.left ?? 0), (l.bottom ?? 0) - (l.top ?? 0), !!l.hidden])).toEqual([
      ['背景', 0, 0, 8, 6, false], ['紅點', 5, 2, 2, 3, false], ['空白', 0, 0, 0, 0, true],
    ]);
    const red = psd.children[1].imageData;
    expect(Array.from(red.data.slice(0, 4))).toEqual([255, 0, 0, 255]);
    expect(red.data[(2 * 2 + 0) * 4 + 3]).toBe(128); // 最下排半透明保留
    expect(Array.from(psd.imageData.data.slice((2 * 8 + 5) * 4, (2 * 8 + 5) * 4 + 4))).toEqual([255, 0, 0, 255]); // 合成圖
  });
});

describe('loadLayer（PNG）', () => {
  it('PNG 保留原始位元組，像素精確解出（半透明顏色不因預乘而偏移）', async () => {
    const { deflateSync, crc32 } = await import('node:zlib');
    const { loadLayer } = await import('../../src/features/image-studio/layerExport');
    const rgba = new Uint8Array([255, 128, 7, 3, 10, 20, 30, 255, 0, 0, 0, 0, 200, 100, 50, 77]); // 2×2，含 alpha 3 與 77
    // 標準 8-bit RGBA PNG（與 Nano Banana 3 輸出相同格式）
    const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])) >>> 0); return Buffer.concat([len, t, data, crc]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 6;
    const raw = Buffer.concat([Buffer.from([0]), Buffer.from(rgba.slice(0, 8)), Buffer.from([0]), Buffer.from(rgba.slice(8))]);
    const png = new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
    const url = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
    const r = await loadLayer(url);
    expect(Array.from(r.png)).toEqual(Array.from(png));
    expect([r.pixels.width, r.pixels.height]).toEqual([2, 2]);
    expect(Array.from(r.pixels.data)).toEqual(Array.from(rgba));
  });
});
