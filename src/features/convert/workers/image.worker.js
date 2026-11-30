// 圖片轉檔 Worker：解碼 → 縮放 → 背景處理 → 編碼，全部在背景執行，不卡住畫面
// - JPG / PNG / WEBP：瀏覽器內建編碼（OffscreenCanvas.convertToBlob）
// - PNG 壓縮：UPNG 減色（256 / 64 色）
// - GIF：gifenc（瀏覽器不支援輸出 GIF）；來源是動畫時以 ImageDecoder 逐格處理，保留動畫
// - Safari 不支援輸出 WEBP：回傳像素資料，由主執行緒改用 WebP 編碼器（libwebp WASM）
import './workerShim';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import UPNG from 'upng-js';

const MAX_SIDE = 16384;
const MAX_PIXELS = 40e6;
const MAX_FRAMES = 300;

const post = (m, t) => self.postMessage(m, t || []);
const progress = (p, stage) => post({ type: 'progress', p, stage });

function targetSize(w, h, params) {
  let tw = +params.width || 0; let th = +params.height || 0;
  if (params.scale && +params.scale !== 100) { tw = Math.round(w * params.scale / 100); th = 0; }
  if (tw && !th) th = Math.round(h * tw / w);
  else if (th && !tw) tw = Math.round(w * th / h);
  else if (!tw && !th) { tw = w; th = h; } else if (params.keepRatio !== false) {
    // 寬高都有指定且鎖定比例：縮放到框內
    const s = Math.min(tw / w, th / h); tw = Math.round(w * s); th = Math.round(h * s);
  }
  let warn = null;
  const s = Math.min(1, MAX_SIDE / Math.max(tw, th), Math.sqrt(MAX_PIXELS / (tw * th)));
  if (s < 1) { tw = Math.floor(tw * s); th = Math.floor(th * s); warn = `尺寸過大，已自動縮小為 ${tw}×${th}。`; }
  return { tw: Math.max(1, tw), th: Math.max(1, th), warn };
}

// 大幅縮小時分段減半，畫質比一次縮小好
function drawScaled(src, sw, sh, tw, th, bg) {
  let cur = src; let cw = sw; let ch = sh;
  while (cw / 2 >= tw && ch / 2 >= th) {
    const c = new OffscreenCanvas(Math.round(cw / 2), Math.round(ch / 2));
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(cur, 0, 0, c.width, c.height);
    cur = c; cw = c.width; ch = c.height;
  }
  const out = new OffscreenCanvas(tw, th);
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, tw, th); }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cur, 0, 0, tw, th);
  return { canvas: out, ctx };
}

function gifFrame(enc, rgba, w, h, params, delay) {
  const colors = { none: 256, normal: 128, strong: 32 }[params.compress] || 256;
  const keepAlpha = params.transparent !== false;
  const palette = quantize(rgba, colors, { format: keepAlpha ? 'rgba4444' : 'rgb565', oneBitAlpha: keepAlpha });
  const index = applyPalette(rgba, palette, keepAlpha ? 'rgba4444' : 'rgb565');
  const ti = keepAlpha ? palette.findIndex((c) => c[3] === 0) : -1;
  enc.writeFrame(index, w, h, { palette, delay, transparent: ti >= 0, transparentIndex: Math.max(0, ti), repeat: 0 });
}

async function convert({ file, mime, target, params }) {
  const warnings = [];
  const bg = target === 'jpg' || params.transparent === false ? (params.background || '#ffffff') : null;
  progress(0.05, 'decode');

  // 動畫：目標為 GIF 且瀏覽器支援 ImageDecoder 時保留每一格
  let decoder = null; let frameCount = 1;
  if (typeof ImageDecoder !== 'undefined' && /gif|webp/.test(mime || '')) {
    try {
      decoder = new ImageDecoder({ data: file.stream(), type: mime });
      await decoder.tracks.ready;
      frameCount = decoder.tracks.selectedTrack?.frameCount || 1;
    } catch { decoder = null; }
  }
  if (frameCount > 1 && target === 'gif' && decoder) {
    await decoder.completed.catch(() => {});
    frameCount = decoder.tracks.selectedTrack?.frameCount || frameCount;
    const n = Math.min(frameCount, MAX_FRAMES);
    if (frameCount > MAX_FRAMES) warnings.push(`動畫共 ${frameCount} 格，只保留前 ${MAX_FRAMES} 格。`);
    const enc = GIFEncoder();
    let size = null;
    for (let i = 0; i < n; i += 1) {
      const { image } = await decoder.decode({ frameIndex: i });
      if (!size) { size = targetSize(image.displayWidth, image.displayHeight, params); if (size.warn) warnings.push(size.warn); }
      const { ctx } = drawScaled(image, image.displayWidth, image.displayHeight, size.tw, size.th, bg);
      const delay = Math.round((image.duration || 100000) / 1000);
      image.close();
      gifFrame(enc, ctx.getImageData(0, 0, size.tw, size.th).data, size.tw, size.th, params, delay);
      progress(0.1 + (i + 1) / n * 0.85, 'encode');
    }
    decoder.close();
    enc.finish();
    return { blob: new Blob([enc.bytes()], { type: 'image/gif' }), width: size.tw, height: size.th, frames: n, warnings };
  }
  if (decoder) decoder.close();
  if (frameCount > 1) warnings.push('來源是動畫，只會保留第一格畫面（輸出 GIF 時可保留動畫）。');

  let bitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {
    throw new Error('無法讀取這張圖片，檔案可能已損毀或格式不支援');
  }
  const { tw, th, warn } = targetSize(bitmap.width, bitmap.height, params);
  if (warn) warnings.push(warn);
  progress(0.35, 'resize');
  const { canvas, ctx } = drawScaled(bitmap, bitmap.width, bitmap.height, tw, th, bg);
  bitmap.close();
  progress(0.6, 'encode');

  const quality = Math.min(1, Math.max(0.1, (+params.quality || 85) / 100));
  let blob;
  if (target === 'jpg') blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  else if (target === 'webp') {
    blob = await canvas.convertToBlob({ type: 'image/webp', quality });
    if (blob.type !== 'image/webp') {
      // 瀏覽器不支援輸出 WEBP（Safari）：交給主執行緒的 WebP 編碼器
      const img = ctx.getImageData(0, 0, tw, th);
      return { needWebp: true, data: img.data.buffer, width: tw, height: th, quality: Math.round(quality * 100), warnings, transfer: [img.data.buffer] };
    }
  } else if (target === 'png') {
    if (!params.compress || params.compress === 'none') blob = await canvas.convertToBlob({ type: 'image/png' });
    else {
      const img = ctx.getImageData(0, 0, tw, th);
      const out = UPNG.encode([img.data.buffer], tw, th, params.compress === 'strong' ? 64 : 256);
      blob = new Blob([out], { type: 'image/png' });
    }
  } else if (target === 'gif') {
    const enc = GIFEncoder();
    gifFrame(enc, ctx.getImageData(0, 0, tw, th).data, tw, th, params, 0);
    enc.finish();
    blob = new Blob([enc.bytes()], { type: 'image/gif' });
  }
  return { blob, width: tw, height: th, frames: 1, warnings };
}

self.onmessage = async (e) => {
  try {
    const r = await convert(e.data);
    const { transfer, ...rest } = r;
    post({ type: 'done', ...rest }, transfer);
  } catch (err) {
    post({ type: 'error', message: err?.message || String(err) });
  }
};
