# 文件工具 › Notion 文件同步：設定與部署

把 Notion 頁面單向同步成 Google 文件（Notion → Google Docs，以 Notion 為準覆蓋）。第一次同步時在指定資料夾建立文件，之後都更新同一份文件，網址不變。

> 金鑰（Client Secret、Token）只放在 Supabase Secrets／Vault，**不要**寫進程式碼、GitHub 或前端。以下步驟請自行操作。

## 1. 建立 Notion 公開整合（Public integration）

1. 到 https://www.notion.so/profile/integrations → 「New integration」，類型選 **Public**。
2. Redirect URI 填：
   `https://lvfpljcpyajhkdpzxcde.supabase.co/functions/v1/notion-sync-auth`
3. Capabilities 只勾「Read content」（不需要寫入、不需要使用者 email）。
4. 記下 **OAuth client ID** 與 **OAuth client secret**。

使用者授權時，Notion 會讓他勾選要分享給本系統的頁面；沒勾的頁面在「驗證」時會顯示「找不到頁面或沒有權限」。

## 2. 建立 Google OAuth 用戶端與 Picker 金鑰

在 Google Cloud Console（可沿用既有專案）：

1. 「API 和服務 › 程式庫」啟用：**Google Drive API**、**Google Docs API**、**Google Picker API**。
2. 「OAuth 同意畫面」：
   - 公司 Google Workspace 帳號 → 類型選「內部」。
   - 否則選「外部」並維持「測試中」，把要使用的帳號加入「測試使用者」。
   - 範圍只需要 `openid`、`email`、`.../auth/drive.file`（非敏感範圍，不需要 Google 審查）。
   - 要讓所有 Google 帳號都能使用：類型選「外部」，發布狀態按「發布應用程式」改成「正式版」。
   - 「品牌」填：應用程式首頁 `https://haogary.github.io/meeting-notes/`、隱私權政策 `https://haogary.github.io/meeting-notes/privacy.html`、已授權網域 `haogary.github.io`。不上傳 Logo 可免品牌驗證。
3. 「憑證 › 建立 OAuth 用戶端 ID」，類型「網頁應用程式」：
   - 已授權的 JavaScript 來源：`https://haogary.github.io`（本機測試可加 `http://localhost:5173`）
   - 已授權的重新導向 URI：`https://lvfpljcpyajhkdpzxcde.supabase.co/functions/v1/notion-sync-auth`
   - 記下 **Client ID**、**Client secret**。
4. 「憑證 › 建立 API 金鑰」（給資料夾選擇器用）：
   - 應用程式限制：HTTP 參照網址 `https://haogary.github.io/*`
   - API 限制：只允許 Google Picker API
5. 「IAM 與管理 › 設定」記下 **專案編號**（數字）。

> `drive.file` 範圍只能存取「使用者在選擇器選過的資料夾」與「本系統建立的文件」，所以建立任務時一定要按「選擇資料夾」確認一次。

## 3. 設定 Supabase Secrets

Supabase Dashboard › Edge Functions › Secrets，新增：

| 名稱 | 內容 |
|---|---|
| NOTION_CLIENT_ID | Notion OAuth client ID |
| NOTION_CLIENT_SECRET | Notion OAuth client secret |
| GOOGLE_CLIENT_ID | Google OAuth Client ID |
| GOOGLE_CLIENT_SECRET | Google OAuth Client secret |
| GOOGLE_PICKER_API_KEY | 第 2 步的 API 金鑰 |
| GOOGLE_PROJECT_NUMBER | Google Cloud 專案編號 |

`SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY` 是平台內建的，不用另外設定。

選用：`NS_ALLOWED_ORIGINS`（逗號分隔）。授權完成後只會導回 `https://haogary.github.io` 與本機開發網址；網站改用其他網域時，把新網域（例如 `https://notes.example.com`）加在這裡。

## 4. 執行資料庫變更

在 SQL Editor 依序執行 `supabase/migrations/20261209090000_notion_sync.sql`、`20261210090000_notion_sync_hardening.sql`（只新增，不修改既有資料表）：

- 權限 `tools.notion_sync`（預設只有系統管理員）
- 資料表 `ns_connections`、`ns_auth_states`、`ns_tasks`、`ns_runs`（RLS 開啟，前端不能直接讀寫）
- 前端 RPC：`ns_status`、`ns_auth_start`、`ns_disconnect`、`ns_list`、`ns_get`、`ns_create`、`ns_update`、`ns_set_paused`、`ns_delete`、`ns_request_run`
- 後端 RPC（只給 service_role）：`ns_claim`、`ns_finish`、`ns_credentials` 等
- OAuth Token 存在 **Supabase Vault**（加密），資料表只存 secret id
- 啟用 pg_cron、pg_net；排程 `notion-sync` 每 5 分鐘檢查一次，有到期的任務才呼叫同步函式；呼叫用的密鑰自動產生並存在 Vault（`ns_cron_secret`）

檢查：
```sql
select jobname, schedule from cron.job where jobname = 'notion-sync';
select name from vault.secrets where name = 'ns_cron_secret';
```

## 5. 部署 Edge Functions

```bash
npx supabase functions deploy notion-sync-auth --no-verify-jwt --project-ref lvfpljcpyajhkdpzxcde
npx supabase functions deploy notion-sync-api  --no-verify-jwt --project-ref lvfpljcpyajhkdpzxcde
npx supabase functions deploy notion-sync-run  --no-verify-jwt --project-ref lvfpljcpyajhkdpzxcde
```

`--no-verify-jwt` 是因為 OAuth 回呼與排程呼叫沒有使用者 JWT；函式內部會自行驗證（使用者登入＋權限，或排程密鑰）。

| 函式 | 用途 |
|---|---|
| notion-sync-auth | 開始授權、OAuth 回呼（換 Token 存 Vault）、發短效 Google Token 給資料夾選擇器 |
| notion-sync-api | 驗證 Notion 頁面、驗證資料夾、刪除任務（可選擇把文件移到垃圾桶） |
| notion-sync-run | 排程同步（批次）與「立即同步」 |

## 6. 推送前端

`npm run build` 後推送 GitHub Pages。左側選單「文件工具 › Notion 文件同步」（`#notion-sync`）。

## 同步規則

- 第一次：在資料夾建立 Google 文件；之後更新同一份（Drive `files.update`），網址不變。
- 內容沒變就略過：Notion `last_edited_time` 沒變且文件還在 → 直接略過；否則比對內容雜湊。
- 支援：文字樣式、標題、清單（含巢狀、待辦）、表格、圖片、連結、引言、程式碼、分隔線、Callout、Toggle（展開顯示）。不支援的區塊會記在執行紀錄。
- 圖片：下載後嵌入（單張 5MB、總共 25MB 內），失敗時改放連結。
- 文件被刪除：下次同步會重新建立，並在執行紀錄註明。
- 防重複：同一任務同時只會有一個執行（鎖定 10 分鐘）。
- 寫入文件後若執行被中斷（逾時等），下次同步會用文件上的任務標記（appProperties.nsTaskId）找回同一份文件，不會重複建立；被中斷的執行計入失敗次數（需執行 `20261210090000_notion_sync_hardening.sql`）。
- 圖片只下載公開的 https 網址，轉址時每一站都會檢查，內部位址一律改放連結。
- 失敗重試：5 → 15 → 60 分鐘；連續 3 次失敗或授權失效 → 狀態「錯誤」，修正後按「重新啟用排程」。
- 刪除任務：預設保留 Google 文件；可勾選「同時移到垃圾桶」。
- 執行紀錄保留最近 200 筆、90 天。

## 實際連線測試清單（尚未以真實帳號驗證）

- [ ] 連結 Notion、Google 後卡片顯示「已連結」
- [ ] 貼 Notion 網址按「驗證」顯示頁面標題；未分享的頁面顯示沒有權限
- [ ] 「選擇資料夾」開啟 Google 選擇器並回填
- [ ] 建立後立即同步 → 資料夾出現文件，格式正確（標題、表格、圖片、清單、連結）
- [ ] 修改 Notion 後按「立即同步」→ 同一份文件更新、網址不變
- [ ] 沒修改時同步 → 紀錄「內容沒變，略過」
- [ ] 排程：設「每 15 分鐘」，等待 cron 觸發
- [ ] 暫停／繼續、編輯名稱（下次同步改文件名稱）、刪除（保留文件／移到垃圾桶）
- [ ] 在 Google 刪掉文件後同步 → 重新建立
- [ ] 中斷 Google 連結後同步 → 顯示授權錯誤

## Phase 2（未實作）

Notion Webhook 即時觸發、雙向同步。
