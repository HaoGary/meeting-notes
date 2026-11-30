// 圖片轉檔（Canvas API，在 Worker 中執行）；Safari 輸出 WEBP 時改用 libwebp（WASM）編碼
import ImageWorker from '../../workers/image.worker.js?worker';
import { FORMATS } from '../../core/formats';
import { throwIfAborted } from '../../core/text';

export async function analyzeImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    throw new Error('無法讀取這張圖片，檔案可能已損毀');
  } finally { URL.revokeObjectURL(url); }
}

export function convertImage({ file, src, target, params, onProgress, signal }) {
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const worker = new ImageWorker();
    const stop = () => { worker.terminate(); reject(new DOMException('已取消', 'AbortError')); };
    signal?.addEventListener('abort', stop, { once: true });
    const finish = (fn) => { signal?.removeEventListener('abort', stop); worker.terminate(); fn(); };
    worker.onerror = (e) => finish(() => reject(new Error(e.message || '圖片處理失敗')));
    worker.onmessage = async ({ data: m }) => {
      if (m.type === 'progress') { onProgress(m.p); return; }
      if (m.type === 'error') { finish(() => reject(new Error(m.message))); return; }
      if (m.needWebp) {
        worker.terminate();
        try {
          onProgress(0.75);
          const { default: encode } = await import('@jsquash/webp/encode');
          throwIfAborted(signal);
          const buf = await encode(new ImageData(new Uint8ClampedArray(m.data), m.width, m.height), { quality: m.quality });
          signal?.removeEventListener('abort', stop);
          resolve({ blob: new Blob([buf], { type: 'image/webp' }), meta: { width: m.width, height: m.height }, warnings: m.warnings, preview: { kind: 'image' } });
        } catch (e) { signal?.removeEventListener('abort', stop); reject(e); }
        return;
      }
      finish(() => resolve({ blob: m.blob, meta: { width: m.width, height: m.height, frames: m.frames }, warnings: m.warnings, preview: { kind: 'image' } }));
    };
    worker.postMessage({ file, mime: FORMATS[src].mime, target, params });
  });
}
