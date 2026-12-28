# Supabase 後端

專案：`meeting-notes`（ref `lvfpljcpyajhkdpzxcde`，東京 ap-northeast-1）

## 內容

| 位置 | 說明 |
|---|---|
| `migrations/` | 資料表、RLS、RPC、觸發器、預設資料的 SQL |
| `functions/accounts/` | Edge Function：管理員帳號操作與個人登入裝置（需要 secret key，只在伺服器執行） |
| `templates/` | 中文信件範本（邀請、重設密碼、Email 變更、註冊驗證），貼到 Authentication → Emails |

## Migration

`migrations/` 已與遠端資料庫同步（2026-11-26），依版本號排序即為完整的建置順序：

| 版本 | 內容 | 套用方式 |
|---|---|---|
| 20261126035823_schema | 資料表、索引、RLS 開啟、基本授權 | MCP |
| 20261126035929_access_rls | 權限判斷函式、RLS 政策、觸發器 | MCP |
| 20261126041135_meeting_rpc | 會議相關 RPC | MCP |
| 20261126041207_admin_rpc | 帳號、角色 RPC、函式執行權限 | MCP |
| 20261126041225_seed_storage_realtime | 預設權限與角色、圖片 bucket、Realtime | MCP |
| 20261126041300_functions_with_delete | 設定參與人、儲存角色權限、刪除角色 | SQL Editor 手動 |
| 20261126071217_list_accounts_session_count | 帳號列表加上登入裝置數 | MCP |
| 20261126093408_notifications | 通知表、RLS、通知觸發器 | MCP |
| 20261126093615_fix_notify_meeting_update | 修正時間地點變更通知 | MCP |
| 20261126093700_notifications_manual | 參與人差異通知、每日清除 30 天前通知 | SQL Editor 手動 |
| 20261127090000_session_check_realtime_attendees | 停用/強制登出立即失效（檢查 auth.sessions）、參與人表加入 Realtime | MCP |
| 20261127100000_meeting_guests | 會議新增外部參與人員欄位 guests（只記錄名字）、分享頁顯示 | MCP |
| 20261127110000_meeting_host_name | 外部主持人欄位 host_name；修改紀錄涵蓋外部人員；分享頁顯示 | MCP |
| 20261127120000_external_members | 外部成員統一名單（external_members），匯入既有會議用過的名字 | SQL Editor 手動 |
| 20261127130000_external_members_edit | 外部成員改名（同步更新所有會議）、從名單移除 | SQL Editor 手動 |
| 20261128090000_ai_vectorize | AI 圖片向量化：權限 tools.vectorize_ai、每日上限 app_settings、使用紀錄 ai_vectorize_usage | SQL Editor 手動 |
| 20261128120000_perf_list_meetings_rls | 效能：list_meetings 整批計算權限；profiles、audit_logs 的 RLS 函式每次查詢只算一次 | SQL Editor 手動 |
| 20261201090000_platform_costs | 平台費用管理：cost_services／cost_records／exchange_rates／cost_sync_runs，僅系統管理員（RLS + RPC 驗證）；Recraft 依使用紀錄自動估算 | SQL Editor 手動 |
| 20261202090000_forms_center | 表單中心：頁籤、表單、版本、屬性、表單資料、列表檢視；權限 forms.design／forms.data_view／forms.data_edit；所有讀寫經 RPC（權限檢查＋後端驗證）；私有 bucket form-files | SQL Editor 手動 |
| 20261202100000_forms_center_lock_helpers | 表單中心：收回內部輔助函式對 authenticated 的執行權限，只保留前端使用的 RPC | SQL Editor 手動 |
| 20261209090000_notion_sync | Notion 文件同步：ns_connections／ns_auth_states／ns_tasks／ns_runs（RLS、僅 RPC）、Token 存 Vault、權限 tools.notion_sync、pg_cron 每 5 分鐘排程 | SQL Editor 手動 |
| 20261210090000_notion_sync_hardening | Notion 文件同步強化：執行中斷時把殘留「同步中」紀錄改為失敗並計入連續失敗（3 次停止排程）；刪除連結時一併刪除 Vault 憑證、清除遺留憑證 | SQL Editor 手動 |
| 20261211090000_ai_competitor_p0 | 競品分析 P0 階段 A：設定加 mode（比較我方／市場研究）、tasks（分析任務）、scopePath；ca_sites.key_pages；ca_pages.source 允許 key；ca_create 我方規則與關鍵頁面；ca_add_key_pages；ca_get 回傳 keyPages 與各頁面類型頁數；既有專案補值 | SQL Editor 手動 |
| 20261212090000_ai_competitor_manual_shots | 競品分析手動上傳截圖：ca_pages.source 允許 manual；全部重新擷取保留手動頁面、擷取數不含手動頁面；Storage 上傳／刪除權限（只限 <專案>/manual/<網站>/<uuid>.png/jpg/webp，需「建立與執行競品分析」）；ca_add_manual_page、ca_remove_manual_page；ca_pages 回傳 note、forUrl | SQL Editor 手動 |
| 20261213090000_ai_competitor_shots | 競品分析截圖分析模式：設定 mode 允許 shots、brief（分析需求）；ca_create_shots；ca_add_manual_page 截圖分析每個對象最多 6 張、原始網址不限網域；ca_start_analysis 截圖分析不需擷取；ca_create／ca_start_crawl／ca_add_key_pages／ca_update 防呆 | SQL Editor 手動 |
| 20261214090000_ai_competitor_interact | 競品分析安全互動探索：ca_pages 回傳 via（search／expand／more，頁面由互動取得）；只改函式，不改資料表 | SQL Editor 手動 |
| 20261215090000_ai_competitor_finish_run | 競品分析：分析任務結束時只有 run_no 等於專案目前的 run_no 才更新專案狀態（修正取消後立即重新分析時，舊任務晚結束把狀態改成「分析完成」）；只改函式 ca_worker_finish | SQL Editor 手動 |

標示「SQL Editor 手動」的兩筆含 delete 語句，是在後台手動執行的，遠端沒有它們的版本紀錄。第一次用 CLI 連結專案時，請先補記錄，避免 `db push` 重複套用：

```bash
npx supabase login
npx supabase link --project-ref lvfpljcpyajhkdpzxcde
npx supabase migration repair --status applied 20261126041300 20261126093700
npx supabase migration list      # 本機與遠端應完全一致
```

之後新的資料庫變更請新增 migration 檔，再用 `npx supabase db push` 套用。

## 部署 Edge Function

**建議：GitHub Actions 自動部署**（`.github/workflows/supabase-functions.yml`）

- 推送到 `main` 時，只部署這次 `supabase/functions/<名稱>/` 有變動的函式；`_shared/` 有變動時一併部署 notion-sync 三個函式。
- 部署前先跑 `deno check` 與該函式資料夾內的 `*.test.ts`，失敗就不部署（線上維持原版本）。
- 手動部署：GitHub → Actions →「Deploy Supabase Edge Functions」→ Run workflow，輸入函式名稱（可多個，以空白分隔）。
- 首次設定：Supabase Dashboard → 頭像 → Account preferences → Access Tokens 產生 token，存到 GitHub repo 的 Secret `SUPABASE_ACCESS_TOKEN`。

本機手動部署（備用）：

```bash
npx supabase functions deploy accounts --project-ref lvfpljcpyajhkdpzxcde --use-api --no-verify-jwt
```

本機測試 image-studio（不連線外部服務）：

```bash
deno test -A --node-modules-dir=none supabase/functions/image-studio/
```

`--no-verify-jwt`：函式內部會自行向 Auth 驗證登入者（新版 API key 不是 JWT，平台的 JWT 檢查不適用）。

## 後台設定（Dashboard）

- Authentication → Sign In / Providers：已關閉「Allow new users to sign up」（只由管理員建立帳號）
- Authentication → SMTP：使用 Gmail（smtp.gmail.com:465，應用程式密碼）
- Authentication → Emails：套用 `templates/` 的中文範本
- Authentication → URL Configuration：Site URL 與 Redirect URLs 需填入前台網址（例如 GitHub Pages 網址），邀請信與重設密碼信才會導回網站
- Edge Functions → Secrets：可選 `APP_URL`（信件連結導回的網址；未設定時用 Site URL）

## Edge Function：vectorize-ai（AI 圖片向量化）

- 代為呼叫 Recraft Vectorize API（標準版，US$0.01／次），開啟零資料保留，結果以 b64_json 直接回傳。
- 需要在 **Project Settings → Edge Functions → Secrets** 新增 `RECRAFT_API_TOKEN`（Recraft 的 API 金鑰）。沒有設定時會回覆「AI 向量化尚未設定」，不會扣次數。
- 部署時 `verify_jwt = false`（函式內自行以 `auth.getUser` 驗證登入）。
- 權限：`tools.vectorize_ai`（預設只有系統管理員，其他角色到「權限管理」勾選）。
- 每日上限：`app_settings.ai_vectorize_daily_limit`（預設 20），有「權限管理」權限者可在工具頁調整，也可用 SQL：
  `select public.set_ai_vectorize_limit(30);`（需以管理員登入）或直接 `update public.app_settings set value = '30' where key = 'ai_vectorize_daily_limit';`
- 使用紀錄：`select * from public.ai_vectorize_usage order by created_at desc;`（失敗的紀錄不計入額度）
