// GIF 拆影格 Worker：用 gifuct-js 解析 GIF，依「處置方式（disposal）」逐格合成完整畫面，再編碼成 PNG／JPG／WebP
// GIF 很多影格只存「與上一格不同的區域」，直接取原始資料會得到破碎的圖片，必須在畫布上依序疊合。
// 逐格解壓（不一次解開全部影格），長動畫也不會佔用大量記憶體。
import { parseGIF, decompressFrame } from 'gifuct-js';

const post = (m) => self.postMessage(m);

function parse(buffer) {
  let gif;
  try { gif = parseGIF(buffer); } catch { throw new Error('無法解析此 GIF，檔案可能已損毀'); }
  const frames = gif.frames.filter((f) => f.image);
  if (!frames.length || !gif.lsd?.width || !gif.lsd?.height) throw new Error('無法解析此 GIF，檔案中沒有可用的影格');
  return { gif, frames };
}

function info(buffer) {
  const { gif, frames } = parse(buffer);
  const delays = frames.map((f) => ((f.gce?.delay || 10) * 10));
  const hasAlpha = frames.some((f) => f.gce?.extras?.transparentColorGiven);
  // GIF 以 0x3B 結尾；沒有結尾代表檔案被截斷（下載不完整等），最後幾格可能缺損
  const bytes = new Uint8Array(buffer);
  let end = bytes.length - 1; while (end > 0 && bytes[end] === 0) end -= 1;
  const complete = bytes[end] === 0x3b;
  return { width: gif.lsd.width, height: gif.lsd.height, frameCount: frames.length, delays, duration: delays.reduce((a, b) => a + b, 0), hasAlpha, complete };
}

async function extract({ buffer, format, quality, background, keepTransparent }) {
  const { gif, frames } = parse(buffer);
  const W = gif.lsd.width; const H = gif.lsd.height;
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const flatten = format === 'jpg' || !keepTransparent;
  const out = flatten ? new OffscreenCanvas(W, H) : null;
  const octx = out?.getContext('2d');
  const type = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[format];
  const q = Math.min(1, Math.max(0.1, (+quality || 90) / 100));
  let prev = null; let saved = null;

  for (let i = 0; i < frames.length; i += 1) {
    let f;
    try { f = decompressFrame(frames[i], gif.gct, true); } catch { throw new Error(`第 ${i + 1} 格資料損毀，無法解析此 GIF`); }
    // 上一格的處置方式：2 = 清除該區域、3 = 還原到繪製前的畫面
    if (prev?.disposalType === 2) ctx.clearRect(prev.dims.left, prev.dims.top, prev.dims.width, prev.dims.height);
    else if (prev?.disposalType === 3 && saved) ctx.putImageData(saved, 0, 0);
    saved = f.disposalType === 3 ? ctx.getImageData(0, 0, W, H) : null;

    const { width, height, left, top } = f.dims;
    if (width > 0 && height > 0) {
      const patch = new OffscreenCanvas(width, height);
      patch.getContext('2d').putImageData(new ImageData(f.patch, width, height), 0, 0);
      ctx.drawImage(patch, left, top);
    }
    let blob;
    if (flatten) {
      octx.fillStyle = background || '#ffffff'; octx.fillRect(0, 0, W, H); octx.drawImage(canvas, 0, 0);
      blob = await out.convertToBlob({ type, quality: q });
    } else {
      blob = await canvas.convertToBlob({ type, quality: q });
    }
    post({ type: 'frame', index: i, blob, delay: f.delay ?? 100 });
    prev = f;
  }
  post({ type: 'done', width: W, height: H });
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'info') post({ type: 'info', ...info(data.buffer) });
    else if (data.type === 'extract') await extract(data);
  } catch (e) {
    post({ type: 'error', message: e?.message || String(e) });
  }
};
