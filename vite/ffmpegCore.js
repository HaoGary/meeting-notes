// 轉檔中心用到的大型靜態檔：不進原始碼庫，建置時從 node_modules 複製到輸出目錄，開發時由 dev server 直接提供。
// - ffmpeg/        FFmpeg.wasm 核心（約 31 MB），影片 AVI 與音訊轉檔用到時才下載
// - pdfjs/cmaps/   PDF.js 的字元對照表，讀取中日韓文 PDF 的文字需要
// - pdfjs/standard_fonts/  PDF.js 預覽沒有內嵌字型的 PDF 時使用
import { createReadStream, readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const nm = (p) => fileURLToPath(new URL(`../node_modules/${p}`, import.meta.url));
const MOUNTS = [
  { url: 'ffmpeg/', dir: nm('@ffmpeg/core/dist/esm/'), only: ['ffmpeg-core.js', 'ffmpeg-core.wasm'] },
  { url: 'pdfjs/cmaps/', dir: nm('pdfjs-dist/cmaps/') },
  { url: 'pdfjs/standard_fonts/', dir: nm('pdfjs-dist/standard_fonts/') },
];
const TYPES = { js: 'text/javascript', wasm: 'application/wasm', bcmap: 'application/octet-stream', pfb: 'application/octet-stream', ttf: 'font/ttf' };
const files = (m) => (m.only || readdirSync(m.dir)).filter((f) => existsSync(m.dir + f) && statSync(m.dir + f).isFile());

export default function converterAssets() {
  return {
    name: 'converter-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url || '').split('?')[0];
        for (const m of MOUNTS) {
          const i = path.indexOf(`/${m.url}`);
          if (i < 0) continue;
          const name = decodeURIComponent(path.slice(i + m.url.length + 1));
          if (!files(m).includes(name)) break;
          res.setHeader('Content-Type', TYPES[name.split('.').pop()] || 'application/octet-stream');
          createReadStream(m.dir + name).pipe(res);
          return;
        }
        next();
      });
    },
    generateBundle() {
      for (const m of MOUNTS) for (const f of files(m)) this.emitFile({ type: 'asset', fileName: m.url + f, source: readFileSync(m.dir + f) });
    },
  };
}
