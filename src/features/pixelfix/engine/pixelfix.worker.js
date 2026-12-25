// 像素圖修復 Web Worker：網格偵測與取色都在這裡執行，主執行緒不會被阻塞；圖片不會上傳到任何伺服器。
//
// 訊息格式
//   主執行緒 → worker：
//     { type: 'load', id, image: { data: ArrayBuffer, width, height } }   圖片像素以「轉移」傳入（不複製）
//     { type: 'run', id, params, detect }                                 detect：主執行緒快取的偵測結果（有就不重算）
//   worker → 主執行緒：
//     { type: 'loaded', id, colors } | { type: 'progress', id, stage, pct }
//     { type: 'done', id, detect, used, small: { data: ArrayBuffer, nx, ny, hasAlpha } | null, colors, timings }
//     { type: 'error', id, code, message }
import { countColors, detectBlockSize, phaseFor, snap } from './truePixel.js';

let img = null;
const post = (msg, transfer) => self.postMessage(msg, transfer || []);

self.onmessage = (e) => {
  const msg = e.data;
  try {
    if (msg?.type === 'load') {
      img = { data: new Uint8ClampedArray(msg.image.data), width: msg.image.width, height: msg.image.height };
      post({ type: 'loaded', id: msg.id, colors: countColors(img.data) });
      return;
    }
    if (msg?.type !== 'run') return;
    if (!img) throw Object.assign(new Error('圖片尚未載入'), { code: 'NO_IMAGE' });
    const { id, params } = msg;
    const { data, width, height } = img;
    const t0 = performance.now();
    const timings = {};
    let detect = msg.detect || null;
    let s; let ox; let oy;
    if (!params.blockSize) {
      if (!detect) {
        post({ type: 'progress', id, stage: 'detect', pct: 0 });
        detect = detectBlockSize(data, width, height, { minS: params.minS, maxS: params.maxS, onProgress: (p) => post({ type: 'progress', id, stage: 'detect', pct: Math.round(p * 85) }) });
        timings.detect = performance.now() - t0;
      }
      // 可信度不足：不產出結果，交給使用者手動設定（不強制產生錯誤的像素圖）
      if (!detect.detected) { post({ type: 'done', id, detect, used: null, small: null, colors: 0, timings: { ...timings, total: performance.now() - t0 } }); return; }
      s = detect.blockSize; ox = detect.offsetX; oy = detect.offsetY;
    } else {
      s = params.blockSize;
      if (s > Math.min(width, height)) throw Object.assign(new Error(`區塊大小 ${s} px 大於圖片的短邊（${Math.min(width, height)} px）`), { code: 'PARAMS' });
      const auto = params.offsetX < 0 || params.offsetY < 0 ? phaseFor(data, width, height, s) : null;
      ox = params.offsetX < 0 ? auto.offsetX : params.offsetX % s;
      oy = params.offsetY < 0 ? auto.offsetY : params.offsetY % s;
    }
    post({ type: 'progress', id, stage: 'snap', pct: 88 });
    const t1 = performance.now();
    const r = snap(data, width, height, { s, ox, oy, reduce: params.reduce, merge: params.merge, palette: params.palette });
    timings.snap = performance.now() - t1;
    timings.total = performance.now() - t0;
    post({
      type: 'done', id, detect, used: { s, ox, oy, auto: !params.blockSize, kind: params.blockSize ? 'manual' : detect.kind },
      small: { data: r.data.buffer, nx: r.nx, ny: r.ny, hasAlpha: r.hasAlpha }, colors: countColors(r.data), timings,
    }, [r.data.buffer]);
  } catch (err) {
    const oom = err instanceof RangeError || /memory|allocation/i.test(err?.message || '');
    post({
      type: 'error', id: msg?.id, code: oom ? 'MEMORY' : err?.code || 'FAILED',
      message: oom ? '記憶體不足，請先把圖片縮小後再試' : err?.message || '處理失敗',
    });
  }
};
