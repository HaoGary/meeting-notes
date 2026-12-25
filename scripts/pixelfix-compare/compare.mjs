// 比較前端移植版與原始 Python 版：相同圖片與參數下的偵測結果、像素差異、執行時間與記憶體。
// 用法：node --expose-gc compare.mjs <run_python.py 的輸出 JSON> <圖片資料夾> <報告 .md>
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { detectBlockSize, snap } from '../../src/features/pixelfix/engine/truePixel.js';

const require = createRequire(import.meta.url);
const UPNG = require('upng-js');
const [, , pyJson, imgDir, reportPath] = process.argv;
const py = JSON.parse(fs.readFileSync(pyJson, 'utf8'));
const mem = () => { global.gc?.(); const m = process.memoryUsage(); return m.heapUsed + m.arrayBuffers; };
// 以取樣估計峰值：運算期間每 2 ms 讀一次（同步運算時取樣不到，改以執行前後與已知配置估計）
const timeIt = (fn, reps = 3) => { const ts = []; let r; for (let i = 0; i < reps; i++) { const t = performance.now(); r = fn(); ts.push(performance.now() - t); } ts.sort((a, b) => a - b); return { r, ms: ts[Math.floor(ts.length / 2)] }; };

const rows = []; const detRows = [];
for (const e of py.results) {
  const png = UPNG.decode(fs.readFileSync(path.join(imgDir, e.image)));
  const data = new Uint8ClampedArray(UPNG.toRGBA8(png)[0]);
  const before = mem();
  const { r: d, ms: dms } = timeIt(() => detectBlockSize(data, png.width, png.height));
  // 偵測的主要暫存：積分影像（8 bytes／像素）＋投影與邊緣前綴；以配置大小計算
  const detMB = ((png.width + 1) * (png.height + 1) * 8 + png.height * 8 * (2 * Math.min(png.width, 128) + 3) + (png.width + png.height) * 24) / 1e6;
  void before;
  detRows.push({ image: e.image, size: `${e.width}×${e.height}`, py: e.detect, js: d, pyMs: e.detectMs, jsMs: dms, pyMB: e.detectPeakMB, jsMB: detMB, inputMB: data.byteLength / 1e6 });
  for (const sn of e.snaps) {
    const { r, ms } = timeIt(() => snap(data, png.width, png.height, { s: e.detect.block_size, ox: e.detect.offset_x, oy: e.detect.offset_y, reduce: sn.reduce, merge: sn.merge, palette: sn.palette }));
    const cmp = (b64) => {
      const want = Buffer.from(b64, 'base64'); let same = 0; let maxDiff = 0; const n = want.length / 3;
      for (let p = 0; p < n; p++) {
        const dd = Math.max(Math.abs(want[p * 3] - r.data[p * 4]), Math.abs(want[p * 3 + 1] - r.data[p * 4 + 1]), Math.abs(want[p * 3 + 2] - r.data[p * 4 + 2]));
        if (!dd) same++; if (dd > maxDiff) maxDiff = dd;
      }
      return { same: same / n, maxDiff };
    };
    const a = cmp(sn.rgb); const b = cmp(sn.rgbStable);
    rows.push({ image: e.image, reduce: sn.reduce, merge: sn.merge, palette: sn.palette, cells: `${r.nx}×${r.ny}`, same: a.same, maxDiff: a.maxDiff, sameStable: b.same, maxDiffStable: b.maxDiff, pyMs: sn.ms, jsMs: ms, pyMB: sn.peakMB });
  }
}
const f = (x, d = 0) => x.toFixed(d);
let md = `# 像素圖修復：前端移植版與原始 Python 版比較\n\n`;
md += `- 執行環境：Node ${process.version}（V8，與 Chrome 相同引擎）／Python ${py.python}、numpy ${py.numpy}；同一台機器、單執行緒\n`;
md += `- 時間取 3 次的中位數；Python 記憶體為 tracemalloc 峰值，前端為主要暫存陣列的配置大小（另有輸入 RGBA 4 bytes／像素）\n`;
md += `- 原版色彩合併對出現次數相同的顏色使用不穩定排序（numpy 在支援 AVX 的 CPU 上用 SIMD 排序），順序因 CPU 而異；下表「與原版相同」是和原版直接輸出比較\n\n`;
md += `## 網格偵測\n\n| 圖片 | 尺寸 | 原版 區塊／偏移／可信度 | 移植版 | Python 時間 | 移植版時間 | Python 記憶體峰值 | 移植版暫存 |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n`;
for (const x of detRows) md += `| ${x.image} | ${x.size} | ${x.py.block_size} / (${x.py.offset_x}, ${x.py.offset_y}) / ${x.py.confidence.toFixed(3)}${x.py.detected ? '' : '（失敗）'} | ${x.js.blockSize} / (${x.js.offsetX}, ${x.js.offsetY}) / ${x.js.confidence.toFixed(3)}${x.js.detected ? '' : '（失敗）'} | ${f(x.pyMs)} ms | ${f(x.jsMs)} ms | ${f(x.pyMB, 1)} MB | ${f(x.jsMB, 1)} MB |\n`;
md += `\n## 取色（使用原版偵測到的網格）\n\n「穩定排序」欄：原版程式不改，只把 merge_similar 內 np.argsort 改為穩定排序後的輸出。\n\n| 圖片 | 取樣 | 合併 | 色盤 | 格數 | 與原版相同 | 最大差異 | 與原版（穩定排序）相同 | 最大差異 | Python 時間 | 移植版時間 |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n`;
for (const x of rows) md += `| ${x.image} | ${x.reduce} | ${x.merge} | ${x.palette || '不限'} | ${x.cells} | ${(x.same * 100).toFixed(2)}% | ${x.maxDiff} | ${(x.sameStable * 100).toFixed(2)}% | ${x.maxDiffStable} | ${f(x.pyMs, 1)} ms | ${f(x.jsMs, 1)} ms |\n`;
fs.writeFileSync(reportPath, md);
fs.writeFileSync(reportPath.replace(/\.md$/, '.json'), JSON.stringify({ detect: detRows, snap: rows }, null, 1));
console.log(md);
