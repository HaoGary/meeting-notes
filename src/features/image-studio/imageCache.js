// 圖片本機快取（AI 圖像工作室）：以紀錄／圖層 ID 為 key 存進瀏覽器 Cache Storage
// 原因：生成紀錄每次載入都重新簽名，網址不同 → 瀏覽器 HTTP 快取用不上，每張 1–3 MB 每次都重下載
// - 作品牆用縮圖（第一次由原圖縮成 WebP 存起來），之後進頁面直接從本機讀取
// - 只快取 https 網址（已保存的簽名網址）；data:／blob:（上傳、預覽模式）原樣使用
// - 下載失敗回傳原網址，交給瀏覽器直接載入；最多保留 MAX_ENTRIES 筆，超過刪最舊的
const CACHE = 'image-studio-v1';
export const MAX_ENTRIES = 240;
const mem = new Map(); // key → blob URL（同一次瀏覽直接取用，畫面不閃）
const inflight = new Map();

export const cacheable = (url) => typeof url === 'string' && url.startsWith('https://') && typeof caches !== 'undefined';
const keyOf = (id, thumb) => (thumb ? `${id}@${thumb}` : String(id));
const reqOf = (k) => new Request(`${globalThis.location?.origin || 'http://localhost'}/__image-studio-cache/${encodeURIComponent(k)}`);

export const peek = (id, thumb = 0) => mem.get(keyOf(id, thumb)) || null;

async function open() { return caches.open(CACHE); }

async function prune(cache) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) await cache.delete(k);
}

// 原圖 blob：先找本機，沒有才下載並存起來
async function fullBlob(cache, id, url) {
  const req = reqOf(keyOf(id));
  const hit = await cache.match(req);
  if (hit) return hit.blob();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  await cache.put(req, new Response(blob, { headers: { 'content-type': blob.type || 'image/png' } }));
  return blob;
}

// 縮圖（最長邊 max）：不支援縮圖的環境回傳 null（改用原圖）
async function makeThumb(blob, max) {
  try {
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null;
    const bmp = await createImageBitmap(blob);
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (s >= 1) { bmp.close?.(); return blob; }
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
    return await new Promise((r) => c.toBlob((b) => r(b), 'image/webp', 0.85));
  } catch { return null; }
}

// 取得可顯示的網址（blob:）；thumb＝縮圖最長邊（0＝原圖）
export function cachedUrl(id, url, { thumb = 0 } = {}) {
  const k = keyOf(id, thumb);
  if (mem.has(k)) return Promise.resolve(mem.get(k));
  if (!id || !cacheable(url)) return Promise.resolve(url);
  if (inflight.has(k)) return inflight.get(k);
  const p = (async () => {
    try {
      const cache = await open();
      let blob;
      const hit = await cache.match(reqOf(k));
      if (hit) blob = await hit.blob();
      else {
        const full = await fullBlob(cache, id, url);
        if (thumb) {
          blob = (await makeThumb(full, thumb)) || full;
          await cache.put(reqOf(k), new Response(blob, { headers: { 'content-type': blob.type || 'image/png' } }));
        } else blob = full;
        prune(cache).catch(() => {});
      }
      const u = URL.createObjectURL(blob);
      mem.set(k, u);
      return u;
    } catch { return url; } finally { inflight.delete(k); }
  })();
  inflight.set(k, p);
  return p;
}

// 刪除圖片時清掉它（含縮圖）的快取
export async function evict(ids, thumbs = [480]) {
  const keys = ids.flatMap((id) => [keyOf(id), ...thumbs.map((t) => keyOf(id, t))]);
  keys.forEach((k) => { const u = mem.get(k); if (u) URL.revokeObjectURL(u); mem.delete(k); });
  if (typeof caches === 'undefined') return;
  try { const cache = await open(); await Promise.all(keys.map((k) => cache.delete(reqOf(k)))); } catch { /* 清不掉也不影響使用 */ }
}

// 釋放記憶體（不刪本機 Cache Storage）：原圖與圖層的 blob 網址每張 1–5 MB，看過就一直留在記憶體會越用越多
// - release(ids)：釋放指定紀錄／圖層的原圖（作品牆縮圖保留，回到作品牆不閃）
// - releaseFull()：離開 AI 圖像工作室時釋放全部原圖與圖層小縮圖；再進來時從本機快取讀取，不重新下載
export function release(ids) {
  for (const id of ids) { const k = keyOf(id); const u = mem.get(k); if (u) { URL.revokeObjectURL(u); mem.delete(k); } }
}
export function releaseFull() {
  for (const [k, u] of mem) if (!k.includes('@')) { URL.revokeObjectURL(u); mem.delete(k); }
  for (const [k, p] of smalls) { smalls.delete(k); p.then((u) => { if (u?.startsWith('blob:')) URL.revokeObjectURL(u); }); }
}
export const memStats = () => ({ full: [...mem.keys()].filter((k) => !k.includes('@')).length, thumbs: [...mem.keys()].filter((k) => k.includes('@')).length, smalls: smalls.size });

// 小縮圖（圖層列表用）：大圖（2K）縮成最長邊 size 的 WebP，避免捲動時重繪、重新解碼大圖；依網址記住結果
const smalls = new Map();
export function smallThumb(url, size = 96) {
  if (!url) return Promise.resolve(url);
  const k = `${size}|${url}`;
  if (!smalls.has(k)) {
    smalls.set(k, (async () => {
      try {
        if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return url;
        const blob = await (await fetch(url)).blob();
        const t = await makeThumb(blob, size);
        return t && t !== blob ? URL.createObjectURL(t) : url;
      } catch { return url; }
    })());
  }
  return smalls.get(k);
}
