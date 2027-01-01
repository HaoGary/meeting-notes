# 匯率資訊（臺灣銀行牌告匯率）

## 資料來源
- 唯一來源：臺灣銀行官方 CSV `https://rate.bot.com.tw/xrt/flcsv/0/day`（當日）、`https://rate.bot.com.tw/xrt/flcsv/0/YYYY-MM-DD`（歷史，用於回補）。
- 不需要 API Key；不使用 AI、Tavily、Manus 或其他第三方服務。
- CSV 每列 21 欄：`[0]幣別 [1]本行買入 [2]現金 [3]即期 [4–10]遠期 [11]本行賣出 [12]現金 [13]即期 [14–20]遠期`；表頭依語系為中文或英文，開頭可能有 BOM；沒有報價為 0 → 存成 null。
- 官網註明牌告匯率「僅供參考」，畫面同樣標示；實際交易以銀行交易時的匯率為準。

## 架構（沿用既有資源）
| 項目 | 做法 |
|---|---|
| 資料 | `mi_series`（key `bot:<幣別>`，每日一列＝當日最後一次有效牌告；extra `{cb, cs, sb, ss, at}`） |
| 同步狀態 | `app_settings`（key `fx_bot_sync`：時間、成功與否、錯誤、掛牌時間、回補數、官方無資料日） |
| 同步 | Edge Function `fx-rates`；pg_cron 平日台北 09:00–16:00 每 30 分鐘（`fx-rates-sync`、`fx-rates-sync-close`），Vault 密鑰 `fx_cron_secret` |
| 讀取 | RPC `fx_rates_latest`、`fx_rates_history`（所有登入者） |
| 手動更新 | `fx_refresh_check`（需要「管理市場情報」；60 秒內只同步一次，其餘回傳快取狀態） |
| 前端 | `#fx-rates`（AI工具 › 匯率資訊），換算與漲跌全部程式計算 |

## 同步規則
- 只連線 `https://rate.bot.com.tw`；逾時 15 秒，連線中斷或 5xx 重試 1 次，不跟隨轉址。
- 驗證表頭、幣別代碼、買賣標記、欄數、數值；同一種匯率買入高於賣出的列略過；全部不符時視為官方改版並記錄錯誤。
- 四種報價都與最新資料相同就不寫入（假日官方沿用前一營業日報價，不會產生新的一天）。
- 牌告日期：下載檔名帶有 `@YYYYMMDDHHmm` 時取用（同時記為掛牌時間）；沒有時使用同步當天（台北）日期。
- 回補：近一年缺少的平日，每次最多 6 天，由近到遠；官方沒有資料的日子記錄下來不再重抓。
- 失敗時保留最後有效資料，畫面提示更新失敗。

## 部署
1. 在 Supabase SQL Editor 執行 `supabase/migrations/20270126090000_fx_rates.sql`（建立函式、Vault 密鑰與排程）。
2. push 到 main：GitHub Actions 部署 Edge Function `fx-rates`（`verify_jwt = false`，函式內自行驗證排程密鑰或登入與權限），並部署前端。
3. 第一次資料：等下一個排程時間，或由有「管理市場情報」權限的人在頁面按「更新」；之後每次排程會自動回補近一年歷史（約 2 個工作天補齊）。

## 測試
- `deno test -A --node-modules-dir=none supabase/functions/fx-rates/`（CSV 解析、掛牌時間、比對、回補、同步、失敗、網域限制）
- `npx vitest run tests/unit/fx.test.js`（買賣方向、換算、漲跌、走勢、顯示位數）
- `npx playwright test tests/e2e/fx-rates.spec.js`（預覽模式）
