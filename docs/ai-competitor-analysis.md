# AI工具 › 競品分析：系統架構（Phase 1）

> 狀態：Phase 1 規格、Phase 2 後台介面、Phase 3 資料表與 RPC（`supabase/migrations/20261203090000_ai_competitor.sql`，
> 測試 `supabase/tests/ai_competitor_test.sql`）、Phase 4 擷取 Worker（`worker/`，部署見 `docs/worker-deploy.md`）
> 與喚醒 Worker 的 Edge Function `competitor-dispatch`。

## 1. 範圍

使用者建立「分析專案」，輸入 3～5 個競品網址，系統：

1. 探索網站架構（Sitemap + 內部連結）
2. 擷取頁面 HTML、文字、圖片清單、Desktop / Mobile 截圖、計算後樣式
3. 多 Agent 分析：架構、UI/UX、功能流程、Design System、RWD
4. 競品比較矩陣、改善建議（P0 / P1 / P2）
5. 報告預覽、PDF 匯出、歷史紀錄

不做：登入後頁面、繞過防爬或 CAPTCHA、違反 robots.txt 的擷取。

## 2. 元件與部署

```
前端（GitHub Pages，React + MUI）
  │  RPC：建立專案、啟動任務、讀取結果（security definer，依權限）
  │  Realtime：任務／網站／Agent 進度
  ▼
Supabase
  ├─ PostgreSQL：ca_* 資料表（見 §4），任務佇列 ca_jobs
  ├─ Storage：私有 bucket competitor-assets（截圖、HTML 快照、PDF），前端以 signed URL 讀取
  └─ Edge Function competitor-dispatch：前端建立任務後，代為啟動 Cloud Run Job
       （Google 服務帳號金鑰只存在 Supabase Secrets）
  ▼
Google Cloud Run Jobs（worker/，Node.js 22 + Playwright + @openai/agents）
  ├─ 啟動後以 SKIP LOCKED 從 ca_jobs 領取任務，處理完沒有任務就結束
  ├─ 以 Supabase secret key 寫入結果（只在 Worker 環境變數）
  └─ OPENAI_API_KEY 只在 Worker 環境變數；未設定時 AI 任務標記為「尚未啟用」
```

- Worker 是標準 Docker 容器，可改放公司主機或其他平台，不需改程式。
- Worker 每次啟動回報 heartbeat（版本、是否有 OpenAI Key、可用模型），前端設定頁只顯示狀態，不經手金鑰。

## 3. 任務流程（後台 10 步驟）

| 步驟 | 介面 | 後端 |
|---|---|---|
| 1–3 新增專案、輸入 3～5 個網址、設定範圍 | 建立精靈（3 步） | `ca_create_project` 驗證並建立專案與網站 |
| 4 啟動網站探索 | 專案頁「啟動擷取」 | 每個網站建立一個 `crawl` 任務 |
| 5 擷取進度 | 總覽：網站卡片（已發現／已擷取／失敗） | Worker 逐頁更新 `ca_pages`、`ca_sites` 計數 |
| 6 啟動 AI 分析 | 「啟動 AI 分析」（需全部網站擷取結束） | 建立 `analyze` 任務；Master 依序排程 Agent |
| 7 Agent 狀態 | 總覽：Agent 列表 | `ca_agent_runs`（狀態、tokens、費用、錯誤） |
| 8 競品比較 | 「競品比較」Tab | Comparison Agent |
| 9 完整報告 | 「報告」Tab | Master 整合 → `ca_reports`（每次分析一版） |
| 10 儲存與 PDF | 「匯出 PDF」、歷史紀錄 | Worker 以 Playwright 列印報告頁為 PDF |

失敗處理：頁面層級失敗只記錄、不中斷；網站全部失敗標記 `failed`。「重新執行失敗項目」只重跑失敗的頁面或 Agent，不重爬成功頁面。

## 4. 資料模型（Phase 3）

| 資料表 | 重點欄位 |
|---|---|
| `ca_projects` | name, description, status, settings(jsonb：maxPages, maxDepth, devices, include/exclude 路徑, focus, budgetUsd), created_by |
| `ca_sites` | project_id, url, origin, name, status, pages_found/done/failed, error, robots_allowed |
| `ca_pages` | site_id, url（正規化後唯一）, path, title, category, depth, source(sitemap/link), status, http_status, error, text_excerpt, meta(jsonb), style_tokens(jsonb), desktop_shot, mobile_shot, html_path |
| `ca_jobs` | project_id, kind(crawl/analyze/report_pdf), site_id, status(queued/running/done/failed/cancelled), attempts, locked_at, error, payload |
| `ca_agent_runs` | project_id, run_no, agent, site_id, status, model, tokens_in/out, cost_usd, started/finished_at, error |
| `ca_results` | project_id, run_no, agent, site_id, data(jsonb，依 Agent 的 zod schema) |
| `ca_reports` | project_id, run_no, summary, data(jsonb), pdf_path, created_at |
| `app_settings` | `ca_config`：預設頁數上限、每專案預算、截圖保留天數、模型；`ca_worker`：heartbeat |

權限：`ai.competitor_view`（檢視）、`ai.competitor_manage`（建立、啟動、刪除）。預設只給系統管理員。

## 5. 擷取服務（Phase 4）

- 網址正規化：小寫 host、移除 fragment、追蹤參數（utm_*、fbclid、gclid）、結尾斜線；同一正規化網址只擷取一次。
- 來源：robots.txt → Sitemap（含 sitemap index）→ 首頁內部連結 BFS；只跟同源連結，依 `maxDepth`、`maxPages`、排除路徑過濾。
- 分類：以網址樣式 + 頁面特徵（表單、價格、文章結構）判斷 home / listing / detail / article / about / contact / form / search / auth / other。
- 每頁：等待 networkidle（逾時則用 load）、擷取標題、meta、主要文字（裁切）、標題結構、連結與圖片清單、表單欄位、計算後樣式取樣；Desktop 1440 與 Mobile 390 截圖（WebP、限制最大高度）。
- 禮儀：遵守 robots.txt、同網站併發 2、請求間隔、識別用 User-Agent；遇到驗證頁或 403/429 記錄原因，不繞過。

## 6. Agent 設計（Phase 5）

流程由程式控制（不讓 LLM 自行決定呼叫次數），每個 Agent 是 `@openai/agents` 的 Agent，輸出用 zod schema。

| Agent | 範圍 | 輸入（唯讀工具） | 模型 |
|---|---|---|---|
| Website Research | 每站 | 頁面清單、分類、標題結構 | mini |
| UI/UX | 每站 | 關鍵頁截圖（Vision）＋文字摘要 | mini（Vision） |
| Function Analysis | 每站 | 表單、互動元素、連結圖 | mini |
| Design System | 每站 | 計算後樣式統計（AI 只負責命名與歸納） | mini |
| RWD | 每站 | Desktop / Mobile 截圖對照 | mini（Vision） |
| Competitor Comparison | 專案 | 各站結構化結果 | 較強模型 |
| Optimization | 專案 | 比較結果＋各站問題 | 較強模型 |
| Master | 專案 | 排程、整合報告摘要 | 較強模型 |

- **共用擷取資料**：Agent 只能透過工具讀 `ca_pages` 與 Storage，不能連網爬取。
- **結論要有依據**：每一條發現必須引用 `pageId` 或截圖；寫入前檢查引用存在，查無依據的發現剔除。
- **成本控制**：每專案預算上限（預設 US$2，超過即停止並標記）、每 Agent token 上限、Vision 只送關鍵頁（每站最多 5 頁 × 2 裝置）、重新分析不重爬、用量寫入平台費用管理。

## 7. 介面（Phase 2）

- 選單：**AI工具 › 競品分析**（`#competitor`、`#competitor-<id>`）
- 專案列表：狀態、網站、進度、更新時間；新增專案精靈（專案資訊 → 競品網址 → 分析範圍）
- 專案頁 Tab：總覽（流程進度、網站卡片、Agent 狀態）／網站與截圖／UI/UX／功能與流程／Design System／競品比較／優化建議／報告
- 設定（系統管理員）：Worker 與 OpenAI 狀態、預設範圍、預算、保留天數

預覽模式（mock）：擷取與 AI 為模擬流程，頁面上明確標示「預覽模式・模擬資料」；示範專案的分析結果同樣標示「示範資料」。正式版不會產生任何模擬結果。

## 8. RPC 一覽（Phase 3）

| 前端（authenticated） | 說明 |
|---|---|
| `ca_config` / `ca_save_config` | 設定與 Worker、AI 狀態；修改需要 `system.permissions` |
| `ca_list` / `ca_get` / `ca_pages` / `ca_results` / `ca_history` | 讀取（`ai.competitor_view`） |
| `ca_create` / `ca_update` / `ca_delete` | 建立、修改範圍、刪除（`ai.competitor_manage`）；刪除後檔案由 Worker 清除 |
| `ca_start_crawl` / `ca_cancel` / `ca_start_analysis` / `ca_request_pdf` | 建立任務；回傳 `dispatch: true` 時前端呼叫 Edge Function `competitor-dispatch` |

| Worker（service_role） | 說明 |
|---|---|
| `ca_worker_heartbeat` | 回報版本、是否有 OpenAI Key（決定前端「AI 是否啟用」） |
| `ca_worker_claim` | 領取任務（SKIP LOCKED；15 分鐘無心跳重新排隊，超過次數標記失敗） |
| `ca_worker_touch` | 任務心跳，回傳是否被要求取消 |
| `ca_worker_site_counts` / `ca_worker_finish` | 更新網站頁數、結束任務並計算網站與專案狀態 |

## 9. 設計決策（原 competitor-*-spec.md 規格整合）

原本分散在 4 份規格的已實作決策，細節以程式與 migration 為準。

### 9.1 P0 改善（原 competitor-p0-spec.md，2026/12/07，migration 20261211090000）
- **擷取覆蓋關鍵旅程**：依建立時勾選的分析任務找出需要的頁面類型（列表、詳情、表單、會員等），覆蓋不足時「提醒但可繼續」。
- **我方網站必填**，或明確選擇「市場研究模式」（沒有我方網站時改為整理值得參考的做法）。
- **「未驗證」與「缺點」分開**：看不到、無法確認的內容不列為缺點（Worker `agents/verify.js` 與前端共用判斷）。
- **改善建議規格化**：比較模式每項建議必須有我方現況、競品做法、差距、影響任務、驗證指標、影響程度、開發成本；缺欄位不輸出，優先順序由程式計算。

### 9.2 截圖分析模式（原 competitor-shots-spec.md，2026/12/07，migration 20261212090000、20261213090000）
- 第三種分析模式：輸入分析需求（最多 1,000 字）與 2–5 個比較對象（可標一個「我方」），每個對象上傳 1–6 張截圖（依順序代表步驟，單張 10 MB）。
- AI（強模型、看圖）一次讀取全部截圖，輸出結論摘要、3–6 個面向的比較表、各對象優缺點、改善建議與未驗證項目。
- 每個結論都必須引用截圖編號，沒有有效引用的結論由程式剔除；只依截圖判斷，不連線網站。

### 9.3 安全互動探索與看圖分析（原 competitor-interact-spec.md，Worker 0.16.0，`worker/src/interact.js`）
- 只在首頁、列表頁、搜尋頁做不會在對方系統產生資料的互動：送出搜尋／篩選表單（不輸入文字、沒有個資欄位）、展開分頁籤與區塊、點「載入更多」（最多 2 次）。
- 程式強制不做：送出含個資或聯絡、報名、預約的表單；點送出、購買、登入、註冊、刪除等按鈕；在搜尋欄輸入文字；繞過驗證碼或登入。互動取得的網址仍須符合 robots.txt 與同網域規則。
- 上限：每站最多 3 次表單送出、10 次點擊，每頁互動最多 15 秒。
- 文字少於 300 字但主要內容是大圖的頁面，功能分析附上頁面截圖（每站最多 3 張），依據標註「依頁面截圖」。

### 9.4 跨競品建議流程（原 competitor-flowplan-spec.md，Worker 0.18.0，`worker/src/agents/flowplan.js`）
- 新增跨網站 Agent「流程規劃（flowplan）」，依單站功能分析產生整合後的建議流程，取代各站流程圖；比較重跑時不重複付費。
- 程式把關：依據頁面必須存在且屬於本專案，否則改標 AI 建議；連線兩端必須存在，每條流程有起點與終點，分支至少 2 條。
- 不改資料表、不複製單一競品流程、不產生畫面設計稿。
