// 智慧拆圖層・像素保真合成（在背景執行緒，不卡住畫面）
// 收到：原圖與各層像素（由下到上）；回傳：保真後各層 PNG、AI 補全標示 PNG、統計
import { faithfulLayers } from './faithful';
import { encodePng, aiOverlay } from './png';

self.onmessage = (e) => {
  const { id, original, layers } = e.data;
  try {
    const r = faithfulLayers(original, layers);
    const pngs = r.layers.map((l) => encodePng(l));
    const overlays = r.ai.map((m) => { const o = aiOverlay(m, original.width, original.height); return o ? encodePng(o) : null; });
    self.postMessage({ id, ok: true, pngs, overlays, stats: r.stats }, [...pngs.map((b) => b.buffer), ...overlays.filter(Boolean).map((b) => b.buffer)]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
