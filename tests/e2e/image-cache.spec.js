import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

// 在真實瀏覽器（Cache Storage、createImageBitmap、canvas）驗證圖片本機快取：
// 簽名網址每次不同也只下載一次；重新整理後直接讀本機；縮圖為 WebP 且比原圖小
const src = readFileSync(new URL('../../src/features/image-studio/imageCache.js', import.meta.url), 'utf8');
const crc = (buf) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const b of buf) x = t[(x ^ b) & 0xff] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const png = (w, h) => { // 雜訊圖（壓不小），模擬 1–3 MB 的生成圖
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (let i = 1; i <= w * 4; i++) { raw[y * (w * 4 + 1) + i] = (i % 4 === 0) ? 255 : (Math.random() * 256) | 0; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};

test('圖片本機快取（真實瀏覽器）：換簽名網址、重新整理都不重下載；作品牆縮圖為較小的 WebP', async ({ page }) => {
  const big = png(1200, 900); let hits = 0;
  await page.route('https://img.test/**', (r) => { hits++; r.fulfill({ status: 200, contentType: 'image/png', body: big, headers: { 'access-control-allow-origin': '*' } }); });
  await page.route('https://app.test/imageCache.js', (r) => r.fulfill({ contentType: 'text/javascript', body: src }));
  await page.route('https://app.test/', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>t</title>' }));
  await page.goto('https://app.test/');
  const run = (fn) => page.evaluate(async (code) => { const m = await import('https://app.test/imageCache.js'); return (0, eval)(code)(m); }, fn);
  const r1 = await run(`async (m) => { const u = await m.cachedUrl('img-1', 'https://img.test/a.png?token=1', { thumb: 480 }); const b = await (await fetch(u)).blob(); const bmp = await createImageBitmap(b); return { type: b.type, size: b.size, w: bmp.width, h: bmp.height }; }`);
  expect(r1.type).toBe('image/webp');
  expect(Math.max(r1.w, r1.h)).toBe(480);
  expect(r1.size).toBeLessThan(big.length / 4);
  expect(hits).toBe(1);
  // 原圖已在做縮圖時存起來；網址的 token 不同也不重下載
  const r2 = await run(`async (m) => { const u = await m.cachedUrl('img-1', 'https://img.test/a.png?token=2'); const b = await (await fetch(u)).blob(); return b.size; }`);
  expect(r2).toBe(big.length);
  expect(hits).toBe(1);
  // 重新整理頁面：直接從 Cache Storage 讀取
  await page.reload();
  await run(`async (m) => { await m.cachedUrl('img-1', 'https://img.test/a.png?token=3', { thumb: 480 }); await m.cachedUrl('img-1', 'https://img.test/a.png?token=3'); }`);
  expect(hits).toBe(1);
  // 刪除後清掉快取，再要求會重新下載
  await run(`async (m) => { await m.evict(['img-1']); await m.cachedUrl('img-1', 'https://img.test/a.png?token=4'); }`);
  expect(hits).toBe(2);
});
