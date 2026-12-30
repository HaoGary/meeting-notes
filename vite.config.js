import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vtracerWeb from './vite/vtracerWeb.js';
import ffmpegCore from './vite/ffmpegCore.js';

// 兩種建置方式：
// - npm run build        → dist/，部署到 GitHub Pages 等網站用（JS 分成多個檔案，利於快取）
// - npm run build:local  → preview/index.html，單一檔案，可直接在電腦上雙擊開啟預覽
//
// base: './' 使用相對路徑，部署在 GitHub Pages 的子路徑（https://<帳號>.github.io/<repo>/）
// 或任何靜態主機都不需要另外設定。路由使用 hash（#meetings），不需要 404 轉址。

// 把 JS、CSS 直接寫進 index.html。瀏覽器以 file:// 開啟時不允許載入外部的 JS 模組檔，
// 內嵌在 HTML 裡就沒有這個限制。
function inlineIntoHtml() {
  return {
    name: 'inline-into-html',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml(html) {
      const svg = readFileSync(new URL('./public/favicon.svg', import.meta.url), 'utf8');
      return html.replace('href="./favicon.svg"', `href="data:image/svg+xml,${encodeURIComponent(svg)}"`);
    },
    generateBundle(_, bundle) {
      const html = Object.values(bundle).find((f) => f.fileName.endsWith('.html'));
      if (!html) return;
      let src = html.source;
      for (const [name, file] of Object.entries(bundle)) {
        if (file.type === 'chunk' && name.endsWith('.js')) {
          // 單一檔案沒有需要預載的分割檔：清掉 Vite 預載清單的佔位符
          const code = file.code.replace(/__VITE_PRELOAD__/g, 'void 0').replace(/<\/script/gi, '<\\/script');
          src = src.replace(new RegExp(`<script[^>]*src="[^"]*${escape(name)}"[^>]*></script>`), () => `<script type="module">${code}</script>`);
          delete bundle[name];
        } else if (name.endsWith('.css')) {
          src = src.replace(new RegExp(`<link[^>]*href="[^"]*${escape(name)}"[^>]*>`), () => `<style>${file.source}</style>`);
          delete bundle[name];
        }
      }
      html.source = src;
    },
  };
}
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export default defineConfig(({ mode }) => {
  const local = mode === 'standalone';
  // 後端模式（與 src/services/config.js 相同規則）：只打包用得到的後端實作
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const backend = env.VITE_BACKEND || (env.VITE_SUPABASE_URL ? 'supabase' : 'mock');
  return {
    base: './',
    resolve: {
      alias: { '@backend': fileURLToPath(new URL(`./src/services/backend.${backend === 'supabase' ? 'supabase' : 'mock'}.js`, import.meta.url)) },
    },
    plugins: [react(), vtracerWeb(), !local && ffmpegCore(), local && inlineIntoHtml()],
    // 圖片向量化的 Web Worker 也需要 vtracer 轉換外掛
    worker: { format: 'iife', plugins: () => [vtracerWeb()] },
    // FFmpeg.wasm 會自行建立 Worker 並動態載入核心檔，不能被預先打包
    // 轉檔中心延後載入的套件先預先打包，避免開發時第一次使用才重新整理頁面；WebP 編碼器的 WASM 路徑不能被打包
    optimizeDeps: {
      exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util', '@jsquash/webp'],
      include: ['exceljs', 'papaparse', 'mammoth/mammoth.browser.js', 'pdf-lib', '@pdf-lib/fontkit', 'pdfjs-dist', 'mediabunny', 'fflate', 'gifenc', 'upng-js'],
    },
    server: { port: 5173, open: true },
    preview: { port: 4173 },
    build: local
      ? {
        outDir: 'preview',
        emptyOutDir: true,
        copyPublicDir: false, // favicon 改為內嵌，避免多出檔案
        assetsInlineLimit: Number.MAX_SAFE_INTEGER,
        cssCodeSplit: false,
        chunkSizeWarningLimit: 4000,
        // 單一檔案：動態載入的頁面也一併內嵌
        rollupOptions: { output: { codeSplitting: false } },
      }
      : {
        outDir: 'dist',
        chunkSizeWarningLimit: 800,
        rollupOptions: {
          output: {
            // 把大型第三方套件拆成獨立檔案，改版時使用者只需重新下載有變動的部分
            manualChunks(id) {
              if (!id.includes('node_modules')) return undefined;
              // 圖片向量化專用套件跟著延後載入的頁面，不放進每頁都會載入的 vendor
              if (/[\\/](svgo|@visioncortex|react-speech-recognition)[\\/]/.test(id)) return undefined;
              // 流程圖（@xyflow、dagre、d3-*）與拖曳排序（@dnd-kit）只有功能流程、表單設計等延後載入的頁面用到，不放進每頁都會載入的 vendor
              if (/[\\/](@xyflow|@dagrejs|@dnd-kit|d3-[^\\/]+|classcat|zustand)[\\/]/.test(id)) return undefined;
              // 圖層匯出 PSD（ag-psd）：AI 圖像工作室按下匯出時才載入
              if (/[\\/](ag-psd|react-photo-view)[\\/]/.test(id)) return undefined; // 只在需要的頁面載入
              // 多媒體轉檔中心的套件：各轉檔類別用到時才載入
              if (/[\\/](pdf-lib|@pdf-lib|pdfjs-dist|mammoth|exceljs|papaparse|fflate|gifenc|upng-js|pako|@jsquash|mediabunny|@ffmpeg|jszip|lop|dingbat-to-unicode|bluebird|underscore|xmlbuilder|@xmldom|base64-js|argparse|sax|readable-stream|tslib)[\\/]/.test(id)) return undefined;
              // 日期選擇器只有會議頁、新增會議用到，跟著那些頁面延後載入
              if (/[\\/](@mui[\\/]x-date-pickers|dayjs)[\\/]/.test(id)) return 'vendor-pickers';
              if (/[\\/](@tiptap|prosemirror-[^\\/]+|linkifyjs|orderedmap|rope-sequence|w3c-keyname)[\\/]/.test(id)) return 'vendor-editor';
              if (/[\\/](@mui|@emotion|@popperjs|dayjs)[\\/]/.test(id)) return 'vendor-mui';
              return 'vendor';
            },
          },
        },
      },
  };
});
