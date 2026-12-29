// 像素保真合成的前端入口：讀取原圖與各層像素（PNG 精確解碼），交給 Web Worker 計算，回傳 blob 網址
// 頁面按需載入（dynamic import），不影響其他頁面；瀏覽器不支援 Worker 時改在主執行緒計算
import ComposeWorker from './compose.worker.js?worker';
import { fitPixels, loadLayer } from './layerExport';

const MAX_SIDE = 2048; // 工作尺寸上限：原圖長邊超過時等比縮小後再合成

let worker = null; let seq = 0; const waiting = new Map();
function getWorker() {
  if (worker || typeof Worker === 'undefined') return worker;
  try {
    worker = new ComposeWorker();
    worker.onmessage = (e) => { const w = waiting.get(e.data.id); if (w) { waiting.delete(e.data.id); w(e.data); } };
    worker.onerror = () => { for (const [, w] of waiting) w({ ok: false, error: '背景合成失敗' }); waiting.clear(); worker = null; };
  } catch { worker = null; }
  return worker;
}

async function run(original, layers) {
  const w = getWorker();
  if (!w) {
    const [{ faithfulLayers }, { encodePng, aiOverlay }] = await Promise.all([import('./faithful'), import('./png')]);
    const r = faithfulLayers(original, layers);
    return { ok: true, pngs: r.layers.map(encodePng), overlays: r.ai.map((m) => { const o = aiOverlay(m, original.width, original.height); return o ? encodePng(o) : null; }), stats: r.stats };
  }
  const id = ++seq;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    w.postMessage({ id, original, layers }, [original.data.buffer, ...layers.map((l) => l.data.buffer)]);
  });
}

// originalUrl：原圖；layerUrls：依層序（由下到上，第 0 層背景）
export async function composeFaithful(originalUrl, layerUrls) {
  let original;
  try { original = await fitPixels((await loadLayer(originalUrl)).pixels, MAX_SIDE); } catch { throw new Error('無法讀取原圖（可能是外部網址），先顯示 AI 原始圖層'); }
  const layers = (await Promise.all(layerUrls.map((u) => loadLayer(u)))).map((l) => l.pixels);
  // Worker 會接收（轉移）像素緩衝區：複製一份，避免與其他用途共用
  const copy = (p) => ({ data: new Uint8ClampedArray(p.data), width: p.width, height: p.height });
  const r = await run(copy(original), layers.map(copy));
  if (!r.ok) throw new Error(r.error || '合成失敗');
  const url = (b) => (b ? URL.createObjectURL(new Blob([b], { type: 'image/png' })) : null);
  return { urls: r.pngs.map(url), aiUrls: r.overlays.map(url), stats: r.stats };
}
