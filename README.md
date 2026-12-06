# 會議紀錄系統

以 **React 18 + MUI 6 + Tiptap 2 + Supabase** 製作的會議紀錄系統，包含會議紀錄編輯、分享、帳號與權限管理。

有兩種後端模式，頁面程式完全相同：

| 模式 | 資料存放 | 用途 |
|---|---|---|
| **supabase**（預設） | Supabase PostgreSQL（RLS 權限控管） | 正式使用、GitHub Pages |
| **mock** | 瀏覽器 localStorage 模擬後端 | 離線展示、單檔預覽、E2E 測試 |

後端設定與資料庫說明見 [`supabase/README.md`](supabase/README.md)。

## 功能

- 登入／忘記密碼／重設密碼／受邀設定密碼／強制變更密碼（註冊與信箱驗證僅 mock 模式）
- 會議列表（搜尋、狀態分頁、封存、分頁器）、新增會議
- 會議紀錄編輯器：格式工具列、表格、圖片、待辦清單、自動儲存、版本衝突處理、修改紀錄
- 一鍵整理格式（可復原）、語音輸入（zh-TW）、AI 文案潤飾（複製到自己的 AI 再貼回；可依內容分類到各區塊）
- 唯讀分享頁（顯示日期、參與人等資訊）
- 後台：帳號管理、權限（角色）管理、個人帳號設定（變更密碼、登出全裝置）
- 文件工具：圖片向量化（PNG／JPG／WEBP → SVG）、多媒體轉檔（文件、圖片、影片、音訊，瀏覽器內轉換）、Notion 文件同步（Notion → Google 文件，排程自動更新）
- 表單中心：頁籤、表單管理、可重複使用的屬性、三欄式表單設計器、表單預覽、版本發布、資料列表頁與表單頁
- 平台費用管理（僅系統管理員）：各服務與 API 費用總覽、趨勢圖、明細，支援多幣別換算
- 響應式版面（手機、平板、桌機）
- 右下角「預覽控制台」（僅 mock 模式）：快速切換使用者、模擬信箱、模擬網路異常等

## 示範帳號（僅 mock 模式）

密碼皆為 `Demo1234`。Supabase 模式請使用系統管理員建立的真實帳號（以 Email 登入）

| 帳號 | 名稱 | 角色 |
|---|---|---|
| gary | Gary Chen | 系統管理員 |
| yijun | 林怡君 | 會議管理者 |
| daming | 王大明 | 一般成員 |
| xiaohua | 陳小華 | 唯讀成員 |

## 開發

需要 Node.js 20.19 以上（建議 22）。

```bash
npm install        # 安裝依賴
npm run dev        # 開發模式 http://localhost:5173，連線 Supabase（設定在 .env.development）
npm run dev:mock   # 開發模式，使用瀏覽器內的模擬後端
npm run build      # 正式建置（Supabase），輸出到 dist/
npm run preview    # 在本機預覽正式建置結果 http://localhost:4173
```

### 在電腦上直接雙擊預覽（不需安裝）

開啟 `preview/index.html` 即可（用 Chrome 或 Edge 雙擊）。這是單一檔案版本，所有程式都內嵌在檔案裡，使用模擬後端。

修改程式後重新產生：

```bash
npm run build:local   # 輸出 preview/index.html
```

> `dist/index.html` 是給網站部署用的，直接雙擊會是空白頁（瀏覽器不允許 `file://` 載入外部 JS 模組），請改用 `preview/index.html` 或 `npm run preview`。
> 本機檔案版的資料存在瀏覽器中，與網站版、`npm run dev` 的資料互相獨立。

### E2E 測試

```bash
npm run test:e2e:install   # 第一次使用：下載測試用 Chromium
npm run test:e2e           # 以模擬後端建置並執行冒煙測試（不會動到正式資料）
```

## 專案結構

```
├─ .github/workflows/deploy.yml   GitHub Pages 自動部署
├─ public/                        靜態檔（原樣複製到 dist，如 favicon）
├─ tests/e2e/                     Playwright 冒煙測試
├─ index.html                     Vite 入口
├─ vite.config.js
└─ src/
   ├─ main.jsx                    掛載 React、主題與全域 Provider
   ├─ App.jsx                     登入狀態、頁面切換與資料載入
   ├─ router/                     hash 路由（#meetings、#meeting-<id>…）
   ├─ pages/                      頁面（一個網址對應一個頁面）
   │  ├─ auth/                    登入、註冊、驗證、忘記／重設密碼
   │  ├─ meetings/                會議列表、會議編輯、分享頁
   │  ├─ admin/                   帳號管理、權限管理
   │  └─ account/                 個人帳號設定
   ├─ components/                 跨頁面共用元件
   │  ├─ common/                  對話框、Toast、頭像、分頁器、日期時間選擇器…
   │  ├─ layout/                  後台外框（左側選單、上方列）
   │  ├─ auth/                    登入相關頁面的版面與欄位
   │  └─ meetings/                會議資訊、新增會議、分享設定、修改紀錄
   ├─ features/                   獨立功能模組
   │  ├─ editor/                  Tiptap 編輯器、工具列、唯讀顯示、整理外掛
   │  ├─ speech/                  語音輸入
   │  └─ ai-polish/               AI 文案潤飾
   ├─ services/                   資料層：api.js 依模式選 supabaseApi.js 或 mockServer.js
   ├─ hooks/                      useForm、useAutosave
   ├─ utils/                      表單驗證規則、裝置名稱
   ├─ styles/                     MUI 主題與編輯器內文樣式
   ├─ assets/                     圖片、圖示
   └─ dev/                        預覽控制台（Demo 專用）
```

### 開發慣例

- **新增頁面**：在 `src/pages/` 新增元件 → 在 `src/router/hashRoutes.js` 加入網址 → 在 `App.jsx` 的頁面切換加上該頁。
- **共用元件**：兩個以上頁面會用到的放 `components/`；只有單一頁面使用的，跟頁面放在一起。
  - 常用：`ConfirmDialog`（刪除、停用等需要確認的操作）、`StatusSwitch`（列表的啟用／停用開關）、`loadErrorMessage`（讀取失敗訊息）在 `components/common/ui.jsx`；`PageError`（整頁讀取失敗）、`Field`（欄位標籤＋提示）、`tableStyles.js`（列表表頭樣式）也在 `components/common/`。
- **資料存取**：頁面只透過 `createApi()`（`src/services/api.js`）取得資料；`supabaseApi.js` 與 `mockServer.js` 提供相同的方法與回傳格式。新增功能時兩邊都要實作。
- **樣式**：顏色、字級、圓角統一在 `src/styles/theme.js`，元件內使用 MUI 的 `sx`。

## AI 文案潤飾

- **一般網站（GitHub Pages）**：手動模式，不需要 API 金鑰、也沒有後端費用。按「AI 潤飾」→ 複製整理指令（已含會議內容）→ 貼到自己的 Claude、ChatGPT、Gemini 等 → 把回覆貼回來 → 預覽前後對照 → 套用（可復原）。系統本身不會把內容傳給任何 AI 服務。
- **依內容分類到各區塊**（預設開啟）：適合語音逐字稿。AI 會把重點移到「討論事項」「決議事項」「待辦事項」等區塊，缺少的標準區塊會新增在最後；表格與圖片留在原位。關閉時維持原本「只在同一區塊內整理」的方式。預覽時若原文的數字在結果中找不到，會提醒確認。
- **在 Claude 中開啟頁面時**：自動模式，直接用使用者自己的 Claude 帳號與額度逐段整理。
- 程式：`src/features/ai-polish/`（`ManualPolishDialog.jsx` 手動模式、`AiPolishDialog.jsx` 自動模式、`polishService.js` 指令與解析、`docBlocks.js` 內容拆解與重組）。

## RWD（響應式版面）

斷點統一定義在 `src/styles/breakpoints.js`，同時套用到 MUI theme，元件內一律用 `sx={{ xs, sm, md, lg }}` 或 `useDevice()`，不另寫數字。

| 裝置 | 寬度 | MUI 斷點 | 版面 |
|---|---|---|---|
| 手機 | ≤ 767px | `xs` | 漢堡選單＋抽屜式選單、列表改卡片、篩選條件可收合、主要按鈕滿版、彈窗貼齊螢幕邊距 |
| 平板 | 768–1199px | `sm`（直向）、`md`（橫向） | 側邊選單預設收合為圖示列、可展開；表格完整欄位，空間不足時左右捲動 |
| 桌面 | ≥ 1200px | `lg`、`xl` | 完整側邊選單（可手動收合）、表格完整顯示、多欄排版 |

- 樣式採 Mobile First：先寫手機版，再用較大的斷點覆寫。
- 列表上方的搜尋／篩選／新增按鈕統一用 `components/common/FilterBar.jsx`。
- 手機版卡片與桌面表格顯示相同欄位，不以隱藏欄位處理窄螢幕。
- 權限矩陣在窄螢幕保留所有角色欄，第一欄固定、其餘左右捲動。
- 手機版按鈕與可點擊元素高度至少 40px，輸入框字級 16px（避免 iOS 自動放大）。
- `tests/e2e/rwd.spec.js` 會在 375×667 與 768×1024 檢查無水平捲動、選單與篩選可操作。

## 即時同步與帳號安全

- **即時同步**：他人儲存內容後，自動載入最新版本；若你有未儲存的修改，改為顯示提示，讓你自行「載入最新版本」。標題列顯示正在檢視的人。參與人或權限變更會立即生效；會議被刪除時會提示。
- **外部人員**：主持人和參與人員的選單可搜尋，也可輸入名字新增沒有系統帳號的人；新增過的人會存進「外部成員」統一名單，之後所有會議都能直接選。名單中的人可以改名（會同步更新所有會議中的名字）或從名單移除（已記錄在會議中的名字會保留）（樣式與系統成員相同，名字後標示「外部」）。外部人員只記錄名字，沒有任何存取權限；外部主持人不影響原本建立者的權限。
- **會議列表**：新增、修改、刪除會議時自動更新。
- **停用 / 強制登出**：資料庫 RLS 會檢查登入工作階段（auth.sessions），停用或強制登出後立即無法存取資料。前端每 60 秒及切回分頁時也會檢查，並自動登出。
- **變更 Email**：在「帳號設定 → 變更 Email」輸入新 Email 和目前密碼，系統會寄出確認信，點擊信中連結後才會生效。若 Supabase 開啟了 Secure email change，新舊兩個信箱都必須確認。

## 文件工具 › 圖片向量化

左側選單「文件工具 › 圖片向量化」（`#vectorize`）：把 PNG、JPG、WEBP 轉成真正由向量路徑組成的 SVG，類似 Illustrator 的「影像描圖」。圖片只在瀏覽器內處理，不會上傳到任何伺服器。

**功能**
- 彩色、灰階、黑白三種模式；可設定顏色數量（2–64 或自動）、灰階層數、黑白閾值（可自動判斷）
- 細節程度、輪廓平滑、雜訊去除三個滑桿；保留透明背景、忽略白色
- 快速預設：標誌與圖示、插畫、照片、灰階、黑白線稿
- 拖曳或貼上圖片、左右分割比較（同步縮放與拖曳、滾輪或雙指縮放、雙擊符合視窗）、填色／外框檢視
- 進度與各階段處理時間、可取消、下載 SVG 或複製程式碼

**AI 引擎（Recraft，選用）**
- 有「AI 圖片向量化」權限（`tools.vectorize_ai`）的人，參數面板上方會出現「轉換引擎：本機（免費）／AI（Recraft）」。
- 圖片會上傳到 Recraft（零資料保留），每次使用 1 次額度；每人每日上限預設 20 次，失敗不計次，同一張圖轉換後不重複計費。
- 呼叫流程：前端 → Supabase Edge Function `vectorize-ai`（驗證登入、預扣額度、以 Secrets 裡的 `RECRAFT_API_TOKEN` 呼叫 Recraft）→ 回傳 SVG → 前端以 SVGO 最佳化。金鑰不會出現在前端。
- 預覽（mock）模式不會呼叫 Recraft，只模擬額度與一張示意結果。

**架構**（`src/features/vectorize/`，引擎與 UI 分離）

| 檔案 | 用途 |
|---|---|
| `engine/params.js` | 介面參數 → 前處理設定與 VTracer 選項、預設集 |
| `engine/image.js` | 檔案驗證、解碼、Canvas 等比例縮放（主執行緒） |
| `engine/preprocess.js` | 透明度整理、去雜訊、k-means 顏色量化、灰階、Otsu 黑白（Worker） |
| `engine/vectorize.worker.js` | Web Worker：前處理 → VTracer（WebAssembly）→ SVGO |
| `engine/svg.js` | 補 viewBox、還原原圖尺寸、SVGO 最佳化路徑、統計 |
| `engine/VectorizerClient.js` | Worker 管理、進度、取消、結果快取（相同圖片與參數不重算） |
| `engine/aiClient.js` | AI 引擎：依 Recraft 限制縮放圖片、呼叫後端、整理結果 |
| `components/` | 參數面板、比較預覽 |
| `pages/tools/VectorizePage.jsx` | 頁面（延後載入，不影響其他頁面的載入速度） |

- 向量化引擎：[`@visioncortex/vtracer`](https://github.com/visioncortex/vtracer)（MIT / Apache-2.0）。官方套件只提供 Node.js 版，`vite/vtracerWeb.js` 在建置時把它轉成瀏覽器 ES 模組（`virtual:vtracer`），演算法本體使用官方 wasm 不做修改。
- SVG 最佳化：[SVGO](https://github.com/svg/svgo) 瀏覽器版。
- 大圖會先等比例縮小到「最大處理尺寸」（預設 2000 px）再描圖，輸出的 SVG 仍保留原圖寬高與比例（`width`/`height` 為原圖尺寸，`viewBox` 為處理尺寸）。
- 取消：VTracer 是同步運算，取消時直接終止 Worker，下次轉換再重新建立。
- 輸出只含 `<path>`（關閉透明背景的黑白模式另有一個白色 `<rect>` 背景），不含內嵌點陣圖，可用 Illustrator、Figma 開啟編輯。

## 文件工具 › 多媒體轉檔

左側選單「文件工具 › 多媒體轉檔」（`#convert`）：文件、圖片、影片、音訊四大類格式轉換，**全部在瀏覽器內完成，檔案不會上傳**，不需要後端或付費服務。所有登入的使用者都可以使用。

流程：選擇類別 → 上傳（拖曳或點擊）→ 自動辨識格式（看檔案內容，不只看副檔名）→ 選擇輸出格式 → 設定參數 → 轉檔（顯示進度、可取消）→ 預覽 → 下載。轉檔前會先檢查格式與檔案大小，失敗時會說明原因。

| 類別 | 支援的轉換 | 使用技術 | 單檔上限 |
|---|---|---|---|
| 文件 | DOCX → PDF／TXT、XLSX → CSV／PDF／TXT、CSV → XLSX／PDF、TXT → PDF／DOCX、PDF → TXT | mammoth、ExcelJS、PapaParse、pdf-lib（嵌入中文字型）、PDF.js、fflate | 50 MB |
| 圖片 | JPG、PNG、WEBP、GIF 互轉（尺寸、品質、壓縮、透明背景） | Canvas（Web Worker）、gifenc、UPNG；Safari 輸出 WEBP 改用 @jsquash/webp | 50 MB |
| 影片 | MP4、MOV、AVI、WEBM 互轉（解析度、品質、位元率、保留／移除聲音） | Mediabunny + WebCodecs（硬體加速）；AVI 或瀏覽器不支援的編碼改用 FFmpeg.wasm | 500 MB |
| 音訊 | MP3、WAV、AAC、M4A、OGG 互轉（品質、位元率、取樣率、聲道） | 轉 WAV 用 Web Audio API；其他用 FFmpeg.wasm | 200 MB |

- **GIF 拆影格**（「GIF 拆影格」分頁）：把 GIF 動畫依播放順序拆成一張張 PNG／JPG／WebP（命名 `frame_001` 起），可預覽縮圖、放大檢視、單張／勾選／全部打包 ZIP 下載，ZIP 可附 `frames.json`、`frames.csv` 記錄每格播放時間。使用 gifuct-js（MIT）解析，依 GIF 的處置方式逐格合成完整畫面（只存差異區域的影格也能正確還原）；上限 50 MB、2,000 格、4096×4096。
- **DOCX → PDF 是簡易排版**：保留標題、段落、粗體、清單、表格與圖片，頁首頁尾、分欄、文字方塊等複雜版面無法重現（要完全一致需要後端 LibreOffice，目前未採用）。
- **PDF → TXT** 擷取 PDF 的文字層，掃描檔沒有文字可擷取。
- **CSV** 自動判斷 UTF-8／Big5；輸出 CSV 預設加 BOM，Excel 開啟中文不會亂碼。
- **FFmpeg.wasm** 核心約 31 MB，只有轉 AVI 或音訊時才下載（畫面會顯示下載進度），之後由瀏覽器快取。GitHub Pages 無法開啟多執行緒，因此使用單執行緒核心，速度比原生 FFmpeg 慢很多；MP4／MOV／WEBM 之間優先使用 WebCodecs，速度快很多。
- **中文字型**：產生 PDF 時用的 `public/fonts/noto-sans-tc-subset.ttf`（Noto Sans CJK TC，OFL 授權，約 5 MB，收錄 Big5／GB2312 約 18,000 字），用到時才下載，PDF 只嵌入實際用到的字。

| 檔案 | 說明 |
|---|---|
| `features/convert/core/formats.js` | 格式、類別、可轉換組合、檔案上限（UI 與轉檔模組共用） |
| `features/convert/core/detect.js` | 依檔頭辨識實際格式（PDF、Office、圖片、影音容器…） |
| `features/convert/core/useConvertJob.js` | 轉檔狀態（尚未上傳／已上傳／準備轉檔／轉檔中／成功／失敗／已取消）、取消、Blob URL 釋放 |
| `features/convert/converters/document/` | 文件轉檔；`pdfWriter.js` 為簡易 PDF 排版器（換行、分頁、表格、圖片） |
| `features/convert/converters/image/`、`workers/image.worker.js` | 圖片轉檔（Worker 內解碼、縮放、編碼） |
| `features/convert/converters/media/` | 影片、音訊轉檔；`ffmpeg.js` 管理 FFmpeg 載入、掛載檔案、取消 |
| `features/convert/components/` | 參數面板、結果預覽；`GifFramesTool.jsx` 為 GIF 拆影格 |
| `features/convert/converters/gifFrames.js`、`workers/gifFrames.worker.js` | GIF 解析、逐格合成與編碼、ZIP 打包 |
| `components/common/FileDropzone.jsx` | 共用拖曳上傳元件 |
| `pages/tools/ConvertPage.jsx` | 頁面（延後載入） |
| `vite/ffmpegCore.js` | 建置時把 FFmpeg 核心與 PDF.js 字元表從 node_modules 複製到輸出目錄（不進原始碼庫） |

授權：FFmpeg.wasm 外層 MIT、核心 GPL-2.0-or-later（內部系統使用沒問題；若要對外公開，依 GPL 需提供原始碼來源連結）；Mediabunny MPL-2.0；其餘套件為 MIT／Apache-2.0／BSD。試算表改用 ExcelJS（SheetJS 最新版只能從官方 CDN 安裝，npm 上的舊版有已知弱點）。

## 文件工具 › Notion 文件同步

左側選單「文件工具 › Notion 文件同步」（`#notion-sync`）：貼上 Notion 頁面網址與 Google Drive 資料夾網址，系統會在資料夾建立 Google 文件，之後 Notion 有變更時更新同一份文件（網址不變）。

- 單向同步（Notion → Google 文件），以 Notion 為準覆蓋；內容沒變就略過。
- 頻率：每 15 分鐘～12 小時、每天、每週指定時間；也可「立即同步」。
- 任務可新增、編輯、暫停、刪除（預設保留文件）；顯示狀態、最後同步時間與執行紀錄。
- 權限 `tools.notion_sync`（預設只有系統管理員）。OAuth Token 存在 Supabase Vault，前端只透過 RPC。
- 設定與部署步驟：`docs/notion-sync.md`。
- 公開隱私權政策（Google OAuth 正式發布用，不需登入）：`public/privacy.html` → https://haogary.github.io/meeting-notes/privacy.html；後台入口：側欄「系統設定 › 隱私權政策」、登入頁底部連結；資料處理方式有改動時要同步更新此頁與日期。

## 表單中心（動態表單設計器）

參考 Ragic 的設計邏輯，分為：頁籤 → 表單 → 屬性 → 表單設計（版面）→ 表單資料。正式環境需先在 Supabase SQL Editor 執行 `supabase/migrations/20261202090000_forms_center.sql`。

| 輪次 | 內容 | 狀態 |
|---|---|---|
| 1 | 資料模型、表單管理（頁籤）、屬性管理 | 完成 |
| 2 | 表單設計器（三欄式、拖拉、寬高、區塊、設定面板、發布版本、預覽） | 完成 |
| 3 | 資料列表頁與表單頁（動態產生、驗證、顯示條件、子表格） | 完成 |
| 4 | Supabase 資料表、RLS、後端驗證 | 完成 |

- **表單管理**（`#forms`）：左側頁籤可新增、改名、拖拉排序（滑鼠、觸控、鍵盤皆可）、刪除（頁籤內還有表單時不可刪）。表單可新增、編輯資訊（含移到其他頁籤）、複製（複製目前版面成為新草稿，不複製資料）、啟用／停用（需先發布過版本）、查看版本紀錄、刪除（已有資料的表單不可刪除，改用停用）。
- **屬性管理**（`#attributes`）：屬性是共用欄位定義（名稱、代碼、類型、提示文字、預設值、預設必填、選項、驗證規則、子表格欄位）。同一屬性可放進多張表單，修改會同步套用，編輯面板會顯示影響範圍。
  - 選項以「選項值」儲存（opt1、opt2…），改名稱不影響資料；選項可拖拉排序、批次新增、停用。已有資料使用的選項不能刪除，只能停用。
  - 已有資料的屬性不能變更類型。
  - 被表單引用、被子表格使用、或已有資料的屬性不能刪除，會列出使用的表單，並提供「改為停用」。
- **表單設計器**（`#form-design-<id>`，從表單管理點表單名稱或選單「設計表單」進入；需寬度 1200 以上，手機與平板只能預覽）：
  - 左側工具箱：13 種欄位類型（新欄位會同時建立屬性），以及屬性庫（重複使用既有屬性；同一張表單每個屬性只能出現一次）。可拖拉到畫布指定位置，或點一下加到選取位置之後。
  - 中間畫布：顯示實際表單樣式。欄位可拖拉排序、跨區塊移動、左右並排（12 欄格線），拖拉右緣調整寬度、下緣調整高度；區塊可新增、拖拉排序、刪除（含欄位時需確認）。插入線標示放下的位置。鍵盤也能操作（空白鍵拿起、方向鍵移動）。
  - 右側設定面板：「此表單」可覆寫欄位名稱、必填、提示文字、預設值，設定寬度、高度、從新的一列開始、顯示條件（全部／任一符合，等於、不等於、包含、大於、小於、有填寫、未填寫）；「共用屬性」可修改欄位代碼、類型、選項、驗證規則等，按「儲存屬性」後立即套用到所有使用的表單。
  - 複製欄位會同時複製屬性；移除欄位只從版面移除，屬性與既有資料保留，並自動清掉參照它的顯示條件。
  - 自動儲存草稿（0.8 秒）、復原／重做（Ctrl+Z、Ctrl+Shift+Z）、Ctrl+D 複製、Delete 移除；多人同時編輯同一份草稿時會提示衝突。
  - 發布：檢查表單至少有 1 個欄位、子表格已設定欄位、顯示條件已填比較值；顯示與上一版相比新增、移除的欄位。第一次發布後表單自動啟用。可以「捨棄草稿」回到已發布版本，或在版本紀錄中「還原為草稿」。
- **表單預覽**：設計器與表單管理都可預覽，使用實際的動態表單元件（`src/features/forms/FormRenderer.jsx`），可切換桌機／手機寬度、草稿／已發布版本，按「測試送出」檢查必填、格式、範圍、顯示條件等驗證規則（不會儲存資料）。
- **表單資料**（`#data`，需 `forms.data_view`；新增、修改、刪除需 `forms.data_edit`）：參考 Ragic 的「列表頁＋表單頁」。
  - 列表頁（`#data-<formId>`）：表格呈現多筆資料（手機為卡片）；搜尋所有欄位（含子表格、選項名稱、檔名）；篩選條件（包含、等於、大於、是其中之一、有填寫…，多個條件需全部符合）；點欄位標題排序；「顯示欄位」可勾選欄位與拖拉調整順序，包含系統欄位（建立時間、建立者、最後更新、更新者、填寫版本）與已從版面移除但仍有資料的欄位。檢視設定可「儲存為我的檢視」，有表單設計權限可「設為所有人的預設」。
  - 表單頁（`#data-<formId>-new`、`#data-<formId>-<recordId>`）：依已發布版面動態產生；新增、檢視、編輯、刪除；儲存前檢查必填與驗證規則並捲到第一個錯誤，後端會用同樣規則再驗證；被條件隱藏的欄位不保存內容；有未儲存的內容時，離開頁面或取消會先確認；「儲存並新增下一筆」可連續輸入。多人同時修改同一筆資料時會提示衝突。
  - 修改版面不破壞既有資料：資料以屬性 ID 儲存；已從版面移除的欄位顯示在「已從表單移除的欄位」，編輯時不會被清掉；以舊版本填寫的資料會標示填寫版本。
  - 停用的表單不能新增資料，既有資料仍可檢視與修改。
  - 檔案與圖片：預覽模式存在瀏覽器（每筆合計 1.5 MB 以內）；正式版上傳到 Supabase Storage 私有 bucket `form-files`（路徑 `{formId}/{uuid}-{檔名}`，單檔上限 20 MB），以 1 小時有效的簽章網址顯示；修改或刪除資料時會一併刪除不再使用的檔案。
- **資料庫（Supabase）**：
  - 資料表：`form_tabs`、`form_attributes`、`forms`、`form_versions`（版面 JSON）、`form_version_fields`（版本引用的屬性，資料庫層阻止刪除使用中的屬性）、`form_records`（`data` jsonb 以屬性 ID 為鍵，GIN 索引）、`form_list_prefs`（個人列表檢視）。
  - 資料表開啟 RLS 且不開放直接存取；所有讀寫都經過 security definer RPC（`forms_*`、`form_attr*`、`form_record*`），每支 RPC 檢查權限並驗證資料：版面結構、發布條件、屬性規則（類型鎖定、使用中的選項、安全刪除）、資料驗證（必填、格式、範圍、選項、檔案、子表格、顯示條件）與資料整理，規則與前端相同。
  - 搜尋、篩選、排序、分頁在資料庫執行（`form_records_list`）。
  - 草稿與資料都有衝突偵測（以毫秒時間戳比對）。
  - 錯誤的 `detail` 帶 JSON（`fieldErrors`、`usage`、`options`），前端會合併到錯誤資料。
- **權限**：`forms.design`（表單設計）、`forms.data_view`（檢視表單資料）、`forms.data_edit`（新增與編輯表單資料）。
- **資料結構**（`src/services/mockForms.js`、`src/features/forms/schema.js`）：
  - 屬性 `attributes`：`{ id, code, name, type, config: { placeholder, default, required, options, validation, columns }, status }`
  - 表單 `forms` 與版本 `form_versions`：版面 JSON 只記錄屬性 ID 與排版（`{ format: 'form-layout@1', sections: [{ title, items: [{ kind: 'field', attributeId, span, rows, overrides, visibleIf }] }] }`）。發布後的版本不再變動，設計器只改草稿。
  - 資料 `form_records`：`data` 以屬性 ID 為鍵並記錄填寫時的版本，調整版面、移除欄位不會改動既有資料。
- 拖拉排序使用 [@dnd-kit](https://dndkit.com/)（MIT）。

## 系統設定 › 平台費用管理

左側選單「系統設定 › 平台費用管理」（`#costs`），**只有系統管理員（role = admin）看得到**。其他角色看不到選單；直接輸入網址會顯示「沒有存取權限」，資料表 RLS 與所有 RPC（`require_system_admin()`）也會拒絕，拿不到任何資料。

- **版面**：資料來源與更新時間 → 費用總覽（本月累計、今日、上月、預估本月總花費、累計總花費）→ 篩選（期間、服務類型、AI 模型、狀態）→ 圖表（每日趨勢、每月趨勢、各服務占比、各 AI 模型比較）→ 費用明細。
- **實際／估算**：每筆費用標示「實際」（帳單或服務回報）或「估算」（依使用量推算）。圖表中估算用斜線紋路，總覽卡片列出其中估算的金額；「預估本月總花費」一律標示估算，不會當成帳單金額。
- **資料來源**：
  - 自動：Recraft AI 向量化依 `ai_vectorize_usage` 成功次數 × 服務單價，按台北日期彙總成估算費用（`sync_platform_costs()`，進入頁面或按「重新同步」時執行；重跑不會重複計算）。自動紀錄不能手動修改，要調整請改服務單價後重新同步。
  - 手動：「新增費用」或「匯入 CSV」（可下載範本）登錄帳單，例如 Supabase、主機、其他 API 的月費。
- **幣別**：統一換算為新台幣。匯率由管理員在「匯率設定」維護，依使用日期採用當天或之前最近一筆匯率；找不到匯率的費用會提示，不計入台幣金額。
- **歷史**：每筆費用依使用日期保存，換月不會覆蓋；每筆記錄更新時間與來源，總覽顯示各來源最後更新時間。
- **服務設定**：維護服務名稱、分類、計費方式（按量／月費）、幣別與單價。
- mock 模式附約 5 個月示範資料，名稱標示「（示範）」的服務只是示意。

## 部署到 GitHub Pages

1. 在 GitHub 建立 repository，把專案推送到 `main` 分支。
2. 到 repo 的 **Settings → Pages → Build and deployment → Source** 選擇 **GitHub Actions**。
3. 每次推送到 `main`，`.github/workflows/deploy.yml` 會自動建置並部署；進度可在 **Actions** 分頁查看。
4. 完成後網址為 `https://<帳號>.github.io/<repo 名稱>/`。
5. 到 Supabase → Authentication → URL Configuration，把這個網址填進 **Site URL**，並加入 **Redirect URLs**，邀請信與重設密碼信才會導回網站。

`vite.config.js` 設定 `base: './'`，路由使用 hash（`#meetings`），因此部署在任何子路徑都不需要額外設定，重新整理或直接開啟分享連結也不會出現 404。

## 注意事項

- **金鑰**：`.env.production` 內的 publishable key 本來就會出現在前端，可以放進版控；資料安全由 RLS 與 Edge Function 把關。secret key 只存在 Supabase，絕不可放進專案。
- **帳號**：不開放自行註冊，由系統管理員在「帳號管理」建立（臨時密碼或寄邀請信）。只用 Email 登入。
- **寄信**：目前用 Supabase 內建寄信服務，每小時寄送數量很少，正式上線前請設定 SMTP。
- **AI 潤飾**：一般網站為手動模式（複製指令到自己的 AI、再貼回結果）；在 Claude 中開啟時改為自動模式。
- **語音輸入**需要 https 與麥克風權限，且瀏覽器需支援 Web Speech API（Chrome、Edge）。
