// GIF 拆影格：解析與拆解在 Worker 執行；打包 ZIP 在主執行緒（fflate，圖片已壓縮，ZIP 只做儲存不再壓縮）
import GifWorker from '../workers/gifFrames.worker.js?worker';

const MAX_SIDE_PIXELS = 4096 * 4096;
export const MAX_FRAMES = 2000;
export const MANY_FRAMES = 300;
export const MAX_GIF_SIZE = 50 * 1024 * 1024;

function call(message, transfer, handlers = {}, signal) {
  return new Promise((resolve, reject) => {
    const w = new GifWorker();
    const done = (fn) => { signal?.removeEventListener('abort', stop); w.terminate(); fn(); };
    const stop = () => done(() => reject(new DOMException('已取消', 'AbortError')));
    signal?.addEventListener('abort', stop, { once: true });
    w.onerror = (e) => done(() => reject(new Error(e.message || '處理失敗')));
    w.onmessage = ({ data }) => {
      if (data.type === 'error') done(() => reject(new Error(data.message)));
      else if (data.type === 'frame') handlers.onFrame?.(data);
      else done(() => resolve(data));
    };
    w.postMessage(message, transfer);
  });
}

export async function readGifInfo(file) {
  const buffer = await file.arrayBuffer();
  const info = await call({ type: 'info', buffer }, [buffer]);
  if (info.width * info.height > MAX_SIDE_PIXELS) throw new Error(`GIF 尺寸 ${info.width}×${info.height} 過大，最大支援 4096×4096`);
  if (info.frameCount > MAX_FRAMES) throw new Error(`影格數 ${info.frameCount.toLocaleString()} 超過上限 ${MAX_FRAMES.toLocaleString()} 格`);
  return info;
}

export async function extractFrames(file, opts, { onFrame, signal }) {
  const buffer = await file.arrayBuffer();
  return call({ type: 'extract', buffer, ...opts }, [buffer], { onFrame }, signal);
}

// 檔名：frame_001.png（影格超過 999 格時自動加位數）
export const frameName = (i, total, ext) => `frame_${String(i + 1).padStart(Math.max(3, String(total).length), '0')}.${ext}`;

// 瀏覽器是否能輸出 WebP（Safari 不支援，會改輸出 PNG）
let webpOk = null;
export function canEncodeWebp() {
  if (webpOk === null) {
    try { const c = document.createElement('canvas'); c.width = c.height = 1; webpOk = c.toDataURL('image/webp').startsWith('data:image/webp'); } catch { webpOk = false; }
  }
  return webpOk;
}

export async function zipFrames(frames, { includeTiming, sourceName }) {
  const { zipSync, strToU8 } = await import('fflate');
  const files = {};
  for (const f of frames) files[f.name] = [new Uint8Array(await f.blob.arrayBuffer()), { level: 0 }];
  if (includeTiming) {
    const list = frames.map((f) => ({ frame: f.index + 1, file: f.name, delay_ms: f.delay, start_ms: f.start }));
    files['frames.json'] = strToU8(JSON.stringify({ source: sourceName, frames: list }, null, 2));
    files['frames.csv'] = strToU8(`﻿frame,file,delay_ms,start_ms\r\n${list.map((r) => `${r.frame},${r.file},${r.delay_ms},${r.start_ms}`).join('\r\n')}\r\n`);
  }
  return new Blob([zipSync(files)], { type: 'application/zip' });
}
