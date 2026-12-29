// 無損 PNG 編碼（8-bit RGBA，不經 canvas，半透明像素不因預乘失真）與「AI 補全」斜線標示圖
import { zlibSync } from 'fflate';

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
function chunk(type, data) {
  const t = new TextEncoder().encode(type); const body = new Uint8Array(t.length + data.length); body.set(t); body.set(data, t.length);
  const out = new Uint8Array(12 + data.length); out.set(u32(data.length)); out.set(body, 4); out.set(u32(crc32(body)), 8 + data.length);
  return out;
}

export function encodePng({ data, width, height }) {
  const stride = width * 4; const raw = new Uint8Array((stride + 1) * height);
  // 每列用 Sub 濾波（對透明區、漸層壓縮較好）
  for (let y = 0; y < height; y++) {
    const o = y * (stride + 1); raw[o] = 1; const s = y * stride;
    for (let i = 0; i < stride; i++) raw[o + 1 + i] = (data[s + i] - (i >= 4 ? data[s + i - 4] : 0)) & 255;
  }
  const ihdr = new Uint8Array([...u32(width), ...u32(height), 8, 6, 0, 0, 0]);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlibSync(raw, { level: 6 })), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

// AI 補全標示：在遮罩為 1 的像素畫 45° 斜線（洋紅、半透明），其餘透明；沒有 AI 像素時回傳 null
export function aiOverlay(mask, width, height) {
  let any = false; const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x; if (!mask[p]) continue; any = true;
    const o = p * 4; const stripe = ((x + y) & 7) < 3;
    data[o] = 236; data[o + 1] = 64; data[o + 2] = 122; data[o + 3] = stripe ? 200 : 46;
  }
  return any ? { data, width, height } : null;
}
