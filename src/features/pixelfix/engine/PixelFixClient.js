// 像素圖修復的主執行緒介面：管理 Web Worker、圖片載入、進度、取消與結果快取。UI 只需要呼叫 run() / cancel()。
import PixelFixWorker from './pixelfix.worker.js?worker&inline';
import { readPixels } from './image';

export const STAGES = { load: '讀取圖片', detect: '偵測像素網格', snap: '依網格取色' };

export class CancelledError extends Error {
  constructor() { super('已取消處理'); this.code = 'CANCELLED'; }
}

export const paramsKey = (p) => JSON.stringify([p.blockSize || 0, p.blockSize ? p.offsetX : -1, p.blockSize ? p.offsetY : -1, p.reduce, p.merge, p.palette, p.minS, p.maxS]);

export class PixelFixClient {
  constructor({ cacheSize = 6 } = {}) {
    this.worker = null;
    this.loadedKey = null; // Worker 內目前的圖片
    this.pending = null;
    this.seq = 0;
    this.cache = new Map(); // 取色結果（LRU）
    this.detects = new Map(); // 偵測結果：只跟圖片與偵測範圍有關
    this.cacheSize = cacheSize;
  }

  ensureWorker() {
    if (!this.worker) {
      this.worker = new PixelFixWorker();
      this.worker.onmessage = (e) => this.onMessage(e.data);
      this.worker.onerror = (e) => {
        e.preventDefault?.();
        this.fail({ code: 'WORKER', message: `背景處理程序發生錯誤：${e.message || '未知錯誤'}` });
        this.reset();
      };
    }
    return this.worker;
  }

  cached(image, params) {
    return this.cache.get(`${image.key}|${paramsKey(params)}`) || null;
  }

  /** 送出一個請求，等待 Worker 回覆 done／loaded（中途的 progress 交給 onProgress） */
  request(message, onProgress, transfer) {
    const id = ++this.seq;
    const worker = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pending = { id, resolve, reject, onProgress };
      worker.postMessage({ ...message, id }, transfer || []);
    });
  }

  /**
   * 執行偵測與取色；若已有進行中的工作會先取消。
   * @returns {Promise<{ detect, used, small, colors, timings, originalColors, cached }>}
   */
  async run(image, params, { onProgress } = {}) {
    const key = `${image.key}|${paramsKey(params)}`;
    const hit = this.cache.get(key);
    if (hit) { this.cache.delete(key); this.cache.set(key, hit); return { ...hit, cached: true }; }
    if (this.pending) this.cancel();
    if (this.loadedKey !== image.key) {
      onProgress?.('load', 0);
      const data = readPixels(image);
      const r = await this.request({ type: 'load', image: { data: data.buffer, width: image.width, height: image.height } }, null, [data.buffer]);
      this.loadedKey = image.key;
      image.colors = r.colors;
    }
    const dKey = `${image.key}|${params.minS}|${params.maxS}`;
    const r = await this.request({ type: 'run', params, detect: params.blockSize ? null : this.detects.get(dKey) || null }, onProgress);
    if (r.detect) this.detects.set(dKey, r.detect);
    const result = {
      detect: r.detect, used: r.used, colors: r.colors, timings: r.timings, originalColors: image.colors,
      small: r.small && { data: new Uint8ClampedArray(r.small.data), nx: r.small.nx, ny: r.small.ny, hasAlpha: r.small.hasAlpha },
    };
    this.cache.set(key, result);
    while (this.cache.size > this.cacheSize) this.cache.delete(this.cache.keys().next().value);
    return { ...result, cached: false };
  }

  onMessage(msg) {
    const p = this.pending;
    if (!p || msg.id !== p.id) return; // 已取消的舊工作
    if (msg.type === 'progress') { p.onProgress?.(msg.stage, msg.pct); return; }
    this.pending = null;
    if (msg.type === 'error') p.reject(Object.assign(new Error(msg.message), { code: msg.code }));
    else p.resolve(msg);
  }

  fail(err) {
    const p = this.pending;
    this.pending = null;
    p?.reject(Object.assign(new Error(err.message), { code: err.code }));
  }

  /** 取消：偵測與取色是同步運算，直接終止 Worker 才能立即停止（圖片需重新載入，偵測快取保留） */
  cancel() {
    if (!this.pending) return false;
    const p = this.pending;
    this.pending = null;
    this.reset();
    p.reject(new CancelledError());
    return true;
  }

  reset() {
    this.worker?.terminate();
    this.worker = null;
    this.loadedKey = null;
  }

  /** 換圖時清掉舊圖的快取 */
  forget(image) {
    if (!image) return;
    for (const k of [...this.cache.keys()]) if (k.startsWith(`${image.key}|`)) this.cache.delete(k);
    for (const k of [...this.detects.keys()]) if (k.startsWith(`${image.key}|`)) this.detects.delete(k);
  }

  dispose() {
    this.cancel();
    this.reset();
    this.cache.clear();
    this.detects.clear();
  }
}
