# 會議紀錄系統

以 **React 18 + MUI 6 + Tiptap 2 + Supabase** 製作的後台系統：會議紀錄、表單中心、文件工具（向量化、多媒體轉檔、像素圖修復、Notion 同步）、AI 工具（圖像工作室、競品分析、AI 使用歷程）、AI 市場情報、帳號權限、平台費用與 AI 點數、維修公告。

**各功能的操作與設計說明以「建置手冊」為準**：`docs/build-manual/index.html`（同步發布為 Artifact），含功能說明、變更紀錄與上線步驟。本文件只放開發與部署需要的資訊。

## 後端模式

頁面程式完全相同，依 `VITE_BACKEND` 切換：

| 模式 | 資料存放 | 用途 |
|---|---|---|
| **supabase**（預設） | Supabase PostgreSQL（RLS）＋ Edge Functions | 正式環境（GitHub Pages） |
| **mock** | 瀏覽器 localStorage 模擬後端 | 預覽、單檔展示、E2E 測試 |

mock 模式示範帳號（密碼皆為 `Demo1234`）：`gary` 系統管理員、`yijun` 會議管理者、`daming` 一般成員、`xiaohua` 唯讀成員。右下角「預覽控制台」可切換使用者、模擬網路異常等。

## 開發

需要 Node.js 20.19 以上（建議 22）。

```bash
npm install
npm run dev          # http://localhost:5173，連線 Supabase（.env.development）
npm run dev:mock     # 使用模擬後端
npm run build        # 正式建置 → dist/
npm run build:local  # 單一檔案預覽 → preview/index.html（可直接雙擊開啟，mock 模式）
npm run lint
npm run test:unit                                  # Vitest（tests/unit）
npm run test:e2e:install && npm run test:e2e       # Playwright（mock 模式，不會動到正式資料）
deno test -A --node-modules-dir=none supabase/functions/<函式>/   # Edge Function 測試
```

## 部署

| 項目 | 方式 |
|---|---|
| 前端 | 推送到 `main` → `.github/workflows/deploy.yml` 建置並部署到 GitHub Pages |
| Edge Functions | 推送到 `main` 且 `supabase/functions/` 有變動 → `.github/workflows/supabase-functions.yml` 型別檢查、測試後部署（需要 GitHub Secret `SUPABASE_ACCESS_TOKEN`）；修改 `_shared/` 只會重新部署 Notion 同步的 3 個函式 |
| 資料庫 | 由系統管理者在 Supabase SQL Editor 依序執行 `supabase/migrations/` 的新檔案（可重複執行）；已執行的 migration 不修改 |
| 競品分析 Worker | Google Cloud Run Job，步驟見 `docs/worker-deploy.md` |

首次部署 GitHub Pages：Settings → Pages → Source 選 GitHub Actions；再到 Supabase → Authentication → URL Configuration 填入網站網址（Site URL 與 Redirect URLs）。`base: './'` 加上 hash 路由，任何子路徑都不需要額外設定。

## 環境變數

前端（`.env.*`，可放進版控；publishable key 本來就會出現在前端，安全性由 RLS 與 Edge Function 把關）：

| 變數 | 說明 |
|---|---|
| `VITE_BACKEND` | `supabase` 或 `mock` |
| `VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase 專案網址與 publishable key |

Edge Function 金鑰（只存在 Supabase → Edge Functions → Secrets，**不可寫入程式或前端**）：

| 函式 | Secrets |
|---|---|
| `accounts` | `APP_URL` |
| `vectorize-ai` | `RECRAFT_API_TOKEN` |
| `image-studio` | `GEMINI_API_KEY`、`RECRAFT_API_TOKEN`、`HF_API_KEY_SECRET` |
| `competitor-dispatch` | `CA_TRIGGER_URL`、`CA_TRIGGER_SECRET`、`CA_JOB_NAME`、`GCP_PROJECT_ID`、`GCP_REGION`、`GCP_SA_KEY` |
| `notion-sync-*` | `NOTION_CLIENT_ID`、`NOTION_CLIENT_SECRET`、`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`GOOGLE_PICKER_API_KEY`、`GOOGLE_PROJECT_NUMBER`、`NS_ALLOWED_ORIGINS` |

`SUPABASE_URL`、`SUPABASE_SECRET_KEYS` 由 Supabase 自動提供。

競品分析與市場情報的 Worker 金鑰（Cloud Run Secret）：`OPENAI_API_KEY`、`TAVILY_API_KEY`、`SERPER_API_KEY`、`FINMIND_TOKEN`（選填，市場情報的匯率、原油、黃金），設定方式見 `docs/worker-deploy.md`（市場情報新聞收集見第 8 節）。

## 專案結構

```
├─ .github/workflows/   GitHub Pages 與 Edge Functions 自動部署
├─ docs/                建置手冊與各子系統文件（見下方文件索引）
├─ public/              直接複製的靜態檔（隱私權政策、PDF 中文字型）
├─ scripts/             一次性工具（像素圖演算法比對）
├─ src/
│  ├─ App.jsx           登入狀態、權限、頁面切換
│  ├─ router/           hash 路由
│  ├─ pages/            頁面（account、admin、ai、auth、forms、meetings、tools）
│  ├─ components/       跨頁面共用元件（common、layout、auth、meetings）
│  ├─ features/         功能模組（每個功能的元件、演算法、Worker 放一起）
│  ├─ services/         資料層：api.js 依模式載入 supabaseApi.js 或 mockServer.js（mock*.js 為各功能的模擬後端）
│  ├─ hooks/ utils/ styles/ assets/
│  └─ dev/              預覽控制台（mock 模式）
├─ supabase/            migrations、Edge Functions、信件範本、資料庫測試
├─ tests/               unit（Vitest）、e2e（Playwright）、fixtures
├─ vite/                Vite 外掛（vtracer WASM、ffmpeg／pdf.js 靜態檔）
└─ worker/              競品分析 Worker（Node，Cloud Run）
```

## 開發慣例

- **資料存取**：頁面只透過 `createApi()` 取得資料；`supabaseApi.js` 與 mock 後端提供相同方法與回傳格式，新增功能時兩邊都要實作。
- **新增頁面**：`src/pages/` 新增元件 → `src/router/hashRoutes.js` 加網址 → `App.jsx` 頁面切換與權限 → `AppShell.jsx` 選單。
- **共用元件**：兩個以上頁面使用才放 `components/`，否則放在功能資料夾；對話框、Toast、確認框在 `components/common/ui.jsx`，台北時間格式在 `utils/format.js`。
- **樣式**：顏色、字級、斷點在 `src/styles/`（theme.js、breakpoints.js），元件內用 MUI `sx`，Mobile First。
- **大型套件**：只在用到的頁面動態載入，`vite.config.js` 的 `manualChunks` 控制哪些套件不放進每頁都載入的 vendor。
- **資料庫變更**：先提出變更說明、確認後才提供 SQL；新 migration 必須可重複執行。

## 文件索引
- [docs/fx-rates.md](docs/fx-rates.md)：匯率資訊（臺灣銀行牌告匯率，同步、資料、部署）

| 文件 | 內容 |
|---|---|
| `docs/build-manual/index.html` | 建置手冊：功能說明、變更紀錄、上線步驟 |
| `supabase/README.md` | 資料庫、migration、Edge Functions 說明 |
| `supabase/templates/README.md` | 中文信件範本 |
| `docs/worker-deploy.md` | 競品分析 Worker 部署與維護 |
| `docs/features.md` | 會議紀錄、RWD、即時同步、文件工具、表單中心、費用管理的設計細節 |
| `docs/ai-competitor-analysis.md` | 競品分析架構與設計決策 |
| `docs/notion-sync.md` | Notion 文件同步 |
| `docs/performance-2026-11.md` | 效能量測紀錄 |
| `scripts/pixelfix-compare/README.md` | 像素圖修復演算法比對工具 |

## 注意事項

- 不開放自行註冊，由系統管理員在「帳號管理」建立帳號，只用 Email 登入。
- 正式上線前請設定 SMTP（Supabase 內建寄信每小時數量很少）。
- 語音輸入需要 https、麥克風權限與支援 Web Speech API 的瀏覽器（Chrome、Edge）。
