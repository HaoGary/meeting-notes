// 輸出 PNG 的 Web Worker：最近鄰放大與 PNG 編碼在背景執行，放大到數千像素也不會卡住畫面。
// 主執行緒 → worker：{ id, data: ArrayBuffer, nx, ny, k }；worker → 主執行緒：{ id, blob } | { id, error }
import { upscaleNearest } from './truePixel.js';

self.onmessage = async (e) => {
  const { id, data, nx, ny, k } = e.data;
  try {
    if (typeof OffscreenCanvas === 'undefined') throw Object.assign(new Error('瀏覽器不支援背景輸出'), { code: 'NO_OFFSCREEN' });
    const big = k > 1 ? upscaleNearest(new Uint8ClampedArray(data), nx, ny, k) : { data: new Uint8ClampedArray(data), width: nx, height: ny };
    const canvas = new OffscreenCanvas(big.width, big.height);
    canvas.getContext('2d').putImageData(new ImageData(big.data, big.width, big.height), 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    self.postMessage({ id, blob });
  } catch (err) {
    self.postMessage({ id, error: err?.message || '無法產生 PNG', code: err?.code || 'EXPORT' });
  }
};
