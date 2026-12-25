// 像素圖修復：圖片讀取、像素取得、PNG 輸出（主執行緒，Canvas API）。
import { upscaleNearest } from './truePixel.js';

export const ACCEPT = ['image/png', 'image/jpeg', 'image/webp'];
const ACCEPT_EXT = /\.(png|jpe?g|webp)$/i;
export const MAX_FILE_MB = 20;
export const MAX_SIDE = 4096; // 長寬上限（偵測需要約 12 bytes／像素的暫存）
export const MAX_OUTPUT_SIDE = 4096; // 放大輸出的長邊上限

export class ImageError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

let seq = 0;

/** 讀取並解碼圖片（不套用色彩設定檔，與原版 Python／Pillow 讀到的數值一致） */
export async function loadImageFile(file) {
  if (!file) throw new ImageError('沒有選擇檔案', 'NO_FILE');
  const typeOk = ACCEPT.includes(file.type) || (!file.type && ACCEPT_EXT.test(file.name));
  if (!typeOk) throw new ImageError(`不支援的檔案格式${file.type ? `（${file.type}）` : ''}，請使用 PNG、JPG 或 WebP`, 'TYPE');
  if (file.size > MAX_FILE_MB * 1024 * 1024) throw new ImageError(`檔案太大（${(file.size / 1048576).toFixed(1)} MB），上限為 ${MAX_FILE_MB} MB`, 'SIZE');
  let source;
  try {
    source = await createImageBitmap(file, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  } catch {
    throw new ImageError('無法讀取這張圖片，檔案可能已損毀或格式不正確', 'DECODE');
  }
  const { width, height } = source;
  if (!width || !height) { source.close?.(); throw new ImageError('圖片尺寸不正確', 'DECODE'); }
  if (width > MAX_SIDE || height > MAX_SIDE) {
    source.close?.();
    throw new ImageError(`圖片太大（${width}×${height}），長寬請在 ${MAX_SIDE} px 以內`, 'PIXELS');
  }
  return {
    key: `px${++seq}`,
    name: file.name.replace(/\.[^.]+$/, '') || 'image',
    type: file.type, size: file.size, width, height,
    url: URL.createObjectURL(file),
    source,
  };
}

/** 取得原尺寸像素（每次都是新的陣列，可直接轉移給 Worker） */
export function readPixels(entry) {
  const canvas = document.createElement('canvas');
  canvas.width = entry.width; canvas.height = entry.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(entry.source, 0, 0);
  try {
    return ctx.getImageData(0, 0, entry.width, entry.height).data;
  } catch {
    throw new ImageError('瀏覽器無法讀取圖片像素，請改用其他圖片', 'CANVAS');
  } finally {
    canvas.width = 0; canvas.height = 0; // 立即釋放畫布記憶體
  }
}

export function releaseImage(entry) {
  if (!entry) return;
  URL.revokeObjectURL(entry.url);
  entry.source?.close?.();
}

/** 把 RGBA 像素輸出成 PNG Blob */
export function toPngBlob(data, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => {
    canvas.width = 0; canvas.height = 0;
    if (b) resolve(b); else reject(new ImageError('無法產生 PNG', 'EXPORT'));
  }, 'image/png'));
}

/** 放大倍數的上限（輸出長邊不超過 MAX_OUTPUT_SIDE） */
export const maxScaleFor = (nx, ny) => Math.max(1, Math.min(64, Math.floor(MAX_OUTPUT_SIDE / Math.max(nx, ny))));

/** 最近鄰放大後的 PNG */
export function scaledPng(small, k) {
  if (k <= 1) return toPngBlob(small.data, small.nx, small.ny);
  const big = upscaleNearest(small.data, small.nx, small.ny, k);
  return toPngBlob(big.data, big.width, big.height);
}
