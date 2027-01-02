# 競品分析 Worker：部署到 Google Cloud Run Jobs

Worker 程式在 `worker/`（Node.js 22 + Playwright）。它是一個「有任務才啟動、做完就結束」的 Cloud Run Job：

```
前端建立任務 → Edge Function competitor-dispatch → 啟動 Cloud Run Job
  → Worker 從 Supabase 領取任務、擷取網站、上傳截圖 → 佇列清空後結束
```

全部步驟在 **Google Cloud Shell**（Cloud Console 右上角的 `>_` 圖示）執行，不需要在自己電腦安裝任何工具。
預計 20–30 分鐘。金鑰一律由你自己貼上，不要貼到聊天或程式碼裡。

> 下面的 `PROJECT_ID` 換成你的 Google Cloud 專案 ID（Cloud Console 首頁「專案資訊」可以看到）。
> 區域使用台灣 `asia-east1`。

---

## 1. 設定專案、啟用服務

```bash
gcloud config set project PROJECT_ID
export PROJECT_ID=$(gcloud config get-value project) REGION=asia-east1
gcloud services enable run.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com iam.googleapis.com
```

建議同時設定預算警示：Cloud Console → 帳單 → 預算與快訊 → 建立預算（例如每月 US$5，50%／90%／100% 通知）。

## 2. 上傳 Worker 程式

方法 A（程式碼在 GitHub）：

```bash
git clone https://github.com/你的帳號/你的儲存庫.git app && cd app/worker
```

方法 B：Cloud Shell 右上角「⋮ → 上傳」把 `meeting-notes.zip` 傳上去：

```bash
unzip -q meeting-notes.zip && cd meeting-notes/worker
```

## 3. 建置映像檔

```bash
gcloud artifacts repositories create ca --repository-format=docker --location=$REGION --description="競品分析 Worker"
gcloud builds submit --tag $REGION-docker.pkg.dev/$PROJECT_ID/ca/worker:0.43.2 .
```

（第一次建置約 5–8 分鐘；之後更新只要重跑 `gcloud builds submit`，版本號改成新的）

## 4. Worker 的執行身分與 Supabase 金鑰

Worker 用一個**沒有任何 Google Cloud 權限**的服務帳號執行，只能讀取自己的那一個密鑰：

```bash
gcloud iam service-accounts create ca-worker --display-name="競品分析 Worker（執行身分）"
```

到 Supabase Dashboard → Project Settings → API Keys，複製 **Secret key**（`sb_secret_...`），然後在 Cloud Shell 執行下面指令，**貼上金鑰後按 Enter**（畫面不會顯示，也不會留在指令紀錄）：

```bash
read -rs SB_KEY && printf '%s' "$SB_KEY" | gcloud secrets create ca-supabase-secret --data-file=- && unset SB_KEY
gcloud secrets add-iam-policy-binding ca-supabase-secret \
  --member="serviceAccount:ca-worker@$PROJECT_ID.iam.gserviceaccount.com" --role="roles/secretmanager.secretAccessor"
```

### 新聞搜尋（Tavily，可選）

到 [app.tavily.com](https://app.tavily.com/home) 註冊並複製 API Key（免費方案每月 1,000 個額度；每次威脅分析約使用 3～6 個）。在 Cloud Shell 執行，**貼上金鑰後按 Enter**（畫面不會顯示，也不會留在指令紀錄）：

```bash
read -rs TV_KEY && printf '%s' "$TV_KEY" | gcloud secrets create ca-tavily-key --data-file=- && unset TV_KEY
gcloud secrets add-iam-policy-binding ca-tavily-key \
  --member="serviceAccount:ca-worker@$PROJECT_ID.iam.gserviceaccount.com" --role="roles/secretmanager.secretAccessor"
gcloud run jobs update ca-worker --region=$REGION --update-secrets=TAVILY_API_KEY=ca-tavily-key:latest
```

不設定時威脅預警照常運作，「已檢查項目」的新聞顯示「未啟用」。

### AI 深度研究（Gemini，可選）

沿用 AI 圖像工作室已在使用的 Gemini API Key（到 [AI Studio](https://aistudio.google.com/apikey) 複製同一把即可，不需申請新的）。Gemini API 改為預付制時，請確認 [AI Studio 帳單頁](https://aistudio.google.com/billing) 有餘額。在 Cloud Shell 執行，**貼上金鑰後按 Enter**（畫面不會顯示，也不會留在指令紀錄）：

```bash
read -rs GM_KEY && printf '%s' "$GM_KEY" | gcloud secrets create ca-gemini-key --data-file=- && unset GM_KEY
gcloud secrets add-iam-policy-binding ca-gemini-key \
  --member="serviceAccount:ca-worker@$PROJECT_ID.iam.gserviceaccount.com" --role="roles/secretmanager.secretAccessor"
gcloud run jobs update ca-worker --region=$REGION --update-secrets=GEMINI_API_KEY=ca-gemini-key:latest
```

不設定時送出的研究會標記失敗並說明原因；每月費用上限在「AI 市場情報 › AI 深度研究」調整（預設 US$20）。

### 價格來源（Serper，可選）

到 [serper.dev](https://serper.dev/) 註冊並複製 API Key（新帳號 2,500 次免費搜尋；每次分析最多 12 次，只搜尋官網價格不足的品牌，7 天內同一組關鍵字不重搜，每月上限預設 500 次）。在 Cloud Shell 執行，**貼上金鑰後按 Enter**（畫面不會顯示，也不會留在指令紀錄）：

```bash
read -rs SP_KEY && printf '%s' "$SP_KEY" | gcloud secrets create ca-serper-key --data-file=- && unset SP_KEY
gcloud secrets add-iam-policy-binding ca-serper-key \
  --member="serviceAccount:ca-worker@$PROJECT_ID.iam.gserviceaccount.com" --role="roles/secretmanager.secretAccessor"
gcloud run jobs update ca-worker --region=$REGION --update-secrets=SERPER_API_KEY=ca-serper-key:latest
```

選填環境變數：`CA_SERPER_MONTHLY_MAX`（每月搜尋上限，預設 500）、`CA_PRICE_DOMAINS`（官方線上點餐平台網域，逗號分隔，預設 `nidin.shop`；外送平台不採用）。不設定金鑰時只統計官網價格，其他功能照常。

### 市場情報指標（FinMind，選填）

AI 市場情報的匯率、原油、黃金由 Worker 每天從 FinMind 同步（上市公司月營收來自臺灣證券交易所 OpenAPI，不需要金鑰）。FinMind 暫停期間（預設），美元用中央銀行每日收盤匯率，其他幣別用關務署每旬報關匯率（政府資料開放授權、不需金鑰，見 `worker/src/intel/customs.js`），原油用美國能源資訊署 EIA 現貨價（經 FRED CSV，公有領域、不需金鑰，見 `worker/src/intel/oil.js`），黃金用世界銀行 Pink Sheet 月平均價（CC BY 4.0，見 `worker/src/intel/gold.js`）。FinMind 不設定 Token 也能使用，但次數上限較低；建議到 FinMind 免費註冊取得 Token：

```bash
printf '%s' '你的 FinMind Token' | gcloud secrets create ca-finmind-token --data-file=-
gcloud secrets add-iam-policy-binding ca-finmind-token \
  --member="serviceAccount:ca-worker@$PROJECT_ID.iam.gserviceaccount.com" --role="roles/secretmanager.secretAccessor"
gcloud run jobs update ca-worker --region=$REGION --update-secrets=FINMIND_TOKEN=ca-finmind-token:latest
```

同步沿用市場數據佇列（`mk_sync_runs`）：匯率商品每 20 小時、月營收每 3 天檢查一次；只在 Worker 執行時處理（由競品任務或「7. 市場數據定期同步」排程喚醒）。

## 5. 建立 Cloud Run Job

```bash
gcloud run jobs create ca-worker \
  --image=$REGION-docker.pkg.dev/$PROJECT_ID/ca/worker:0.43.2 --region=$REGION \
  --service-account=ca-worker@$PROJECT_ID.iam.gserviceaccount.com \
  --cpu=2 --memory=4Gi --task-timeout=3600 --max-retries=0 --tasks=1 \
  --set-env-vars=SUPABASE_URL=https://lvfpljcpyajhkdpzxcde.supabase.co,CONCURRENCY=2,MAX_RUNTIME_MIN=50 \
  --set-secrets=SUPABASE_SECRET_KEY=ca-supabase-secret:latest
```

先手動執行一次確認連線：

```bash
gcloud run jobs execute ca-worker --region=$REGION --wait
```

成功後，後台「AI工具 › 競品分析 → 右上角設定」的 Worker 會顯示「連線中・0.5.0」。
失敗時到 Cloud Console → Cloud Run → 工作 → ca-worker → 記錄 查看原因。

## 6. 讓後台可以自動喚醒 Worker

新專案預設禁止建立服務帳號金鑰（組織政策 `iam.disableServiceAccountKeyCreation`），所以改用一個很小的
**喚醒服務 `ca-trigger`**（同一個映像檔、Cloud Run 服務、沒有請求時不收費）。它用自己的執行身分啟動 Job，
不需要任何金鑰檔；Supabase 只保存一組隨機密鑰用來呼叫它。

```bash
# 執行身分：只能啟動 ca-worker 這個 Job
gcloud iam service-accounts create ca-dispatcher --display-name="競品分析 喚醒 Worker"
gcloud run jobs add-iam-policy-binding ca-worker --region=$REGION \
  --member="serviceAccount:ca-dispatcher@$PROJECT_ID.iam.gserviceaccount.com" --role="roles/run.invoker"

# 隨機密鑰（Supabase 呼叫喚醒服務時使用）
TRIGGER_SECRET=$(openssl rand -hex 32)
printf '%s' "$TRIGGER_SECRET" | gcloud secrets create ca-trigger-secret --data-file=-
gcloud secrets add-iam-policy-binding ca-trigger-secret \
  --member="serviceAccount:ca-dispatcher@$PROJECT_ID.iam.gserviceaccount.com" --role="roles/secretmanager.secretAccessor"

# 部署喚醒服務
gcloud run deploy ca-trigger \
  --image=$REGION-docker.pkg.dev/$PROJECT_ID/ca/worker:0.43.2 --region=$REGION \
  --service-account=ca-dispatcher@$PROJECT_ID.iam.gserviceaccount.com \
  --command=node --args=src/trigger.js \
  --cpu=1 --memory=512Mi --min-instances=0 --max-instances=1 --concurrency=10 \
  --no-invoker-iam-check \
  --set-env-vars=GCP_PROJECT_ID=$PROJECT_ID,GCP_REGION=$REGION,CA_JOB_NAME=ca-worker \
  --set-secrets=TRIGGER_SECRET=ca-trigger-secret:latest
```

測試喚醒服務（回傳 `"started":true`，Cloud Run → 工作 → ca-worker 會多一次執行）：

```bash
TRIGGER_URL=$(gcloud run services describe ca-trigger --region=$REGION --format='value(status.url)')
curl -s -X POST "$TRIGGER_URL/run" -H "X-Trigger-Secret: $TRIGGER_SECRET"; echo
echo "CA_TRIGGER_URL=$TRIGGER_URL"; echo "CA_TRIGGER_SECRET=$TRIGGER_SECRET"
```

把最後印出的兩個值加到 Supabase Dashboard → Edge Functions → Secrets：

| 名稱 | 值 |
|---|---|
| `CA_TRIGGER_URL` | `https://ca-trigger-....run.app` |
| `CA_TRIGGER_SECRET` | 64 個字元的隨機密鑰 |

完成後清掉終端機裡的變數：`unset TRIGGER_SECRET`

> `--no-invoker-iam-check` 讓服務可以從網路呼叫（組織政策通常也禁止 `allUsers`），
> 服務本身會檢查密鑰，密鑰錯誤一律回 401；它只能做「啟動 ca-worker」這一件事。
>
> 如果組織允許建立金鑰，也可以改用服務帳號金鑰（Supabase Secrets：`GCP_SA_KEY`、`GCP_REGION`、`CA_JOB_NAME`）。

## 7. 測試

1. 後台新增一個分析專案（3 個網址、每站 10 頁），勾選「建立後立即開始擷取」。
2. 約 30–60 秒後 Worker 啟動，網站卡片開始顯示進度。
3. 完成後到「網站截圖」確認頁面清單與 Desktop／Mobile 截圖。

## 更新 Worker

```bash
cd worker
gcloud builds submit --tag $REGION-docker.pkg.dev/$PROJECT_ID/ca/worker:新版本 .
gcloud run jobs update ca-worker --region=$REGION --image=$REGION-docker.pkg.dev/$PROJECT_ID/ca/worker:新版本
```

## 安全設計摘要

- Worker 只會連到公開網際網路：網址或任何頁面請求解析到內部位址（含 Cloud Run metadata server）都會被擋下。
- Worker 執行身分沒有任何 Google Cloud 權限；Supabase 金鑰放在 Secret Manager，OpenAI Key（Phase 5）也一樣。
- 遵守 robots.txt 與 Crawl-delay；遇到防機器人驗證頁就停止該網站，不嘗試繞過。
- 喚醒用的服務帳號只能執行 `ca-worker` 這一個 Job。

## 費用估算

每個專案（3–5 站、每站 20 頁、Desktop＋Mobile）約 10–20 分鐘 × 2 vCPU／4 GiB。
Cloud Run Jobs 免費額度每月 24 萬 vCPU‑秒、45 萬 GiB‑秒，大約可以跑 50–100 個專案；
Artifact Registry 映像約 1 GB（每月約 US$0.1）。

## AI Agent 測試模式（Phase 5）

只對指定專案執行指定 Agent，結果寫在第 0 次分析（後台畫面不顯示、不影響正式資料），費用照常記錄：

```bash
gcloud run jobs execute ca-worker --region=$REGION --wait \
  --update-env-vars='^@^CA_TEST_PROJECT=專案ID@CA_TEST_AGENTS=research,uiux,function,design,rwd@CA_TEST_BUDGET=0.3'
```

- 開頭的 `^@^` 是 gcloud 的分隔符號設定：因為 Agent 清單本身有逗號，改用 `@` 分隔各個變數
- `CA_TEST_AGENTS`：逗號分隔，可用 `research`、`uiux`、`function`、`design`、`rwd`、`compare`、`optimize`、`master`，或 `all`（全部重跑）
  - 只指定 `compare,optimize,master` 時，沿用第 0 次已有的單站結果，只執行跨網站分析（較省）
  - 測試模式不寫入報告（ca_reports），報告內容會印在記錄中（`[test] 報告`）
- 跨網站 Agent 使用強模型（`OPENAI_MODEL_STRONG`，預設 gpt-5.5）；測試時想省費用可加上 `@OPENAI_MODEL_STRONG=gpt-5-mini`
- `CA_TEST_BUDGET`：這次測試的預算上限（US$，預設 0.2）
- 執行紀錄：Cloud Run → 工作 → ca-worker → 記錄，搜尋 `[test]`
- `--update-env-vars` 只影響這一次執行，不會改變 Job 設定

## AI 分析（Phase 5.4 起）

- 流程：單站分析（research → uiux → function → rwd，依「分析重點」；Design System 分析已於 0.8.0 移除）→ 競品比較 compare → 優化建議 optimize → 結論摘要 master → 寫入報告
- 單站分析各網站並行，數量由 `ANALYZE_CONCURRENCY` 控制（預設 3）
- 預算：單站分析階段會保留跨網站分析的最高預估費用（最多保留一半預算）；預算不足的步驟會標記「略過」並寫入報告的分析限制
- 依據：跨網站 Agent 只能引用單站結果整理出的事實編號，程式再換回真實頁面／截圖；沒有有效依據的內容會被剔除
- Worker 中斷後重跑同一次分析：已完成的 Agent 直接沿用，不重複付費
- 取消：後台「取消執行」後，進行中的 Agent 完成後就停止，不寫報告
- `AGENTS_READY`（src/index.js）：0.7.1 起為 `true`。部署後 Worker 要執行一次才會回報「AI 可用」，後台「啟動 AI 分析」按鈕才會開啟

## 報告 PDF（Phase 7）

- 後台「報告」頁按「匯出 PDF」→ 建立 `report_pdf` 任務並喚醒 Worker → Worker 以 Playwright 產生 A4 PDF
- 內容取自該次分析的結果（不另外呼叫 AI，沒有額外費用），每條結論附依據頁面；網站概覽附首頁截圖縮圖
- 檔案：`competitor-assets/{projectId}/reports/run-{n}.pdf`（「全部重新擷取」只清 `pages/`，不會刪到報告）
- 同一次分析重新產生報告時，舊的 PDF 會失效並重新產生
- 「歷史紀錄」可以點選過去的分析，檢視當次報告並匯出 PDF

## 體驗評分依據（0.8.0）

- UI/UX 六項分數與響應式分數都要附 1–3 個依據頁面（頁面＋裝置），程式檢查依據真實存在；沒有有效依據的分數不評分（顯示「—」並註明原因）
- 第一印象必須引用首頁；響應式分數至少要引用 1 個 Mobile 截圖
- 起始網址（深度 0）一律視為首頁；標題為「無資料／查無／找不到／404」的空頁面不當分析樣本
- 後台「UI/UX」頁點分數可查看理由、信心度與依據截圖；競品比較分數表滑過可看理由；PDF 附錄列出全部評分理由與依據
- Design System 分析已移除：舊專案設定中的 design 不再執行，編輯分析範圍時會自動去掉；擷取時仍會記錄頁面樣式資料（ca_pages.style），目前沒有使用

## 刪除專案與費用紀錄（migration 20261206090000）

- 刪除分析專案：頁面、截圖、分析結果、報告、PDF 照舊永久刪除
- AI 費用保留：Agent 執行紀錄刪除前，有費用的紀錄（日期、模型、token、費用、專案與網站名稱）會寫入 `ca_cost_log`
- 「平台費用管理」重新同步時，OpenAI 費用＝現有執行紀錄＋`ca_cost_log`，刪除專案不會讓費用變少
- 已補登 12/1、12/2 刪除的測試專案費用（36 筆）

## 7. 市場數據定期同步（0.19.0 起，選用）

Worker 每次啟動都會檢查市場數據是否超過 10 天未同步並自動排入；平常沒有人建立任務時，用 Cloud Scheduler 每月 6、21 日喚醒一次：

```bash
gcloud services enable cloudscheduler.googleapis.com
TRIGGER_URL=$(gcloud run services describe ca-trigger --region=$REGION --format='value(status.url)')
TRIGGER_SECRET=$(gcloud secrets versions access latest --secret=ca-trigger-secret)
gcloud scheduler jobs create http ca-market-sync --location=$REGION \
  --schedule="17 3 6,21 * *" --time-zone="Asia/Taipei" \
  --uri="$TRIGGER_URL/run" --http-method=POST --headers="X-Trigger-Secret=$TRIGGER_SECRET"
unset TRIGGER_SECRET
```

第一次同步可直接執行 `gcloud run jobs execute ca-worker --region=$REGION`（約 10–20 分鐘），完成後在 SQL Editor 查 `select dataset, status, rows, latest_month, warning, error from mk_sync_runs order by created_at desc;`。

## 8. 市場情報新聞收集（0.54.0 起）

AI 市場情報的「情報總覽」「產業趨勢」由 Worker 收集：每次啟動時排入到期的追蹤主題（每天的主題 20 小時、每週的主題 6.5 天一次），也可由管理者在頁面按「立即更新」（經 `competitor-dispatch` 喚醒 Worker）。

- 金鑰沿用競品分析已設定的 Cloud Run Secret：`TAVILY_API_KEY`（新聞）、`SERPER_API_KEY`（主題勾選「Google 搜尋補充」時）、`OPENAI_API_KEY`（翻譯關鍵字與分析，fast 模型）。沒有設定的服務會略過並在更新紀錄說明。
- 用量上限在頁面「用量上限」設定（預設每日搜尋 40 次、每月 US$15、文章保留 180 天）；超過時當天或當月不執行。每次收集的搜尋次數、Tavily 額度、tokens 與費用記錄在 `mi_runs`。
- 設定 `MI_COLLECT=0` 可關閉收集。
- 每天的主題需要 Worker 每天至少啟動一次；若只靠「7. 市場數據定期同步」（每月 2 次），可把排程改為每天：

```bash
gcloud scheduler jobs update http ca-market-sync --location=$REGION --schedule="17 7 * * *" --time-zone="Asia/Taipei"
```

查詢紀錄：`select t.name, r.status, r.searches, r.new_articles, r.items_new, r.cost_usd, r.note, r.error from mi_runs r join mi_topics t on t.id = r.topic_id order by r.created_at desc limit 20;`

## 分析結果呈現（0.9.0）

- 後台分頁：總覽｜分析結果｜UI/UX 詳細｜功能流程詳細｜網站與截圖｜報告（舊網址 ~compare、~optimize 自動導向「分析結果」）
- 0.15.1：方案 1：擷取每頁時等內容載入完成（由程式產生的內容等文字長度穩定、慢速捲到底觸發延遲載入、等網路閒置與圖片載入）再截圖；連結實際是檔案下載時標示略過、不算失敗，/download/ 這類路徑排在最後。每頁擷取時間約增加 2–6 秒
- 0.16.0：方案 2＋3：首頁／列表／搜尋頁做安全互動（展開分頁籤與 details、點「載入更多」、送出 GET 搜尋表單；每站最多 3 次表單、10 次點擊；攔截所有非 GET 請求；不送出含個資欄位的表單、不點購買／登入／送出類按鈕），互動得到的頁面標示來源；文字很少、以圖片為主的頁面（圖片菜單、價目表）附上頁面截圖給功能分析，依據加註「（依頁面截圖）」。需先執行 SQL 20261214
- 0.16.1：擷取順序修正：門市據點頁（網址含 store／address／location，或連結文字為門市、據點、找店等）在還沒擷取到時優先；已擷取列表的分頁（/list/2、/list/1/2、/page/3、?page=2）與 /index.php 重複網址排到最後，不佔用頁數。不需執行 SQL
- 0.16.2：分頁判斷改為「已擷取列表底下、尾端為數字」都算分頁（例如 /get_address_list/all/all/all/2）；網址或連結文字含 news、blog、catalog、消息、活動等的頁面不算門市據點頁（例如 /news_catalogs/store）。不需執行 SQL
- 0.16.3：連結文字是「門市資訊」但網址是消息分類（/news_catalogs/store）時不算門市頁，避免擋住真正的門市頁（清心福全 /store.php）。不需執行 SQL
- 0.16.4：Storage 上傳遇到暫時性錯誤（5xx，例如 520）自動重試 2 次（間隔 1、3 秒）；截圖或 HTML 仍上傳失敗時只影響該頁，不中止整站；擷取中途中止時網站狀態改為「部分完成」並記錄原因，不再顯示完成。不需執行 SQL
- 0.17.0：功能判定改由 AI 依頁面文字與截圖判定：除圖片為主的頁面外，其他擷取頁面也附截圖（每種頁面類型先取 1 張，每站最多 8 張；功能分析每站約多 US$0.003–0.01）；看完仍找不到的功能標為「無」。報告不再顯示「未擷取」「未驗證」。不需執行 SQL；需重新分析才會套用
- 0.18.0：新增流程規劃（跨競品功能整合與建議流程）：單站功能分析後，以強模型看各站截圖（Desktop 優先、有 Mobile 一併附上，合計最多 24 張）與功能分析摘要，依使用情境整合功能並規劃建議流程；競品觀察的功能與節點附原始截圖，AI 補充的標示「AI 規劃建議」。結果與執行紀錄記在 function／site_id = null（不改資料表）。每次分析約多 US$0.10–0.35。不需執行 SQL；需重新分析
- 0.18.1：建立專案時填寫的「說明」交給競品比較、改善建議、結論摘要與流程規劃，作為分析重點（只依擷取資料判斷，不推測看不到的內容）；不影響擷取哪些頁面。不需執行 SQL；需重新分析
- 0.43.2：競品比較（compare）不再產生「體驗面向」矩陣（面向 × 網站的領先／相近／較弱與優缺點），改為 2–4 條關鍵差異（供改善建議、結論摘要、報告使用）；比較與報告的輸出上限 8000 → 5000 tokens，預算保留同步調低。截圖分析的體驗面向不受影響。包含 0.43.1 的變更。不需執行 SQL
- 0.43.1：端對端測試修正——改善建議說「我方沒有／未顯示」某項內容，但我方擷取頁面文字出現該內容的關鍵詞時，改為待確認（潛在缺點）、影響降一級並附上頁面原文（實測：首頁有「熱門關鍵字」卻建議加入熱門搜尋提示）；報告引用待確認的建議時一律標為待驗證；口碑分類加入產業脈絡，排除目的地當地消費、其他國家市場與無關新聞（實測：韓國觀光宰客貼文被當成旅行社價格不透明的依據）。口碑快取 7 天內仍沿用舊分類，需要時在市場洞察按「重新產生」。不需執行 SQL
- 0.43.0：報告 Agent 改為 5 段總結（核心結論、關鍵洞察、我方機會、潛在風險、行動建議），移除與其他段落重複的一句話結論、核心發現、優劣勢、綜合結論與下一步（輸出上限 8000 → 5000 tokens）；不再傳入與 C／H／G 重複的比較摘要；程式新增 basis 驗證（事實／推論／待驗證，證據不足自動降級）、跨段落去重、依威脅等級／建議優先級／跨來源數量排序、未被引用的高風險威脅自動補進潛在風險、主題以外的行動排在最後。舊報告照原樣顯示，新報告在下次分析或重新產生市場洞察時產生。包含 0.42.3、0.42.4 的變更。不需執行 SQL
- 0.42.4：產業建議的理由改為 15 字以內、只寫網站上的依據，不重複產業名稱（顯示在「確認產業」彈窗）。包含 0.42.3 的變更，尚未部署 0.42.3 時直接部署 0.42.4 即可。不需執行 SQL
- 0.42.3：威脅分析 AI 不再產生畫面沒用到的 summary、why、purpose（減少輸出 Token）；補充規則：一般動態不過度解讀（寫「影響有限，持續觀察」）、缺少證據或我方資料一定寫待確認、成效指標要寫可量測的指標。評分仍由程式計算。不需執行 SQL
- 0.42.2：功能分析補充截圖的預設寬度調回 1024（0.42.0 的 768 實測每次只省約 US$0.01，且認證標章判定變差）；FUNCTION_SHOT_WIDTH 仍可調整。不需執行 SQL
- 0.42.1：移除報告 PDF 匯出（不保留）：刪除 PDF 產生程式（src/report.js）；舊的 report_pdf 任務直接結束並說明已停用。已產生的 PDF 檔與 ca_reports.pdf_path 欄位保留不動。不需執行 SQL
- 0.42.0：功能分析的補充頁面截圖（文字資料已完整的頁面）改以 768 寬送出（涵蓋範圍不變、只降低解析度），每張圖片 tokens 約少 40%；手動上傳截圖、以圖片呈現內容的頁面維持 1024 寬。可用環境變數 FUNCTION_SHOT_WIDTH（512–1024）調整，設 1024 即與舊版相同。不需執行 SQL；需重新分析才會套用
- 0.41.1：市場口碑的網站數把行動版網域（m.mobile01.com）與主網域視為同一個網站，避免「多來源」被高估
- 0.41.0：市場口碑：痛點與情緒只用消費者心得計算，媒體與評測另計「業界觀點」（只有業界觀點的主題不可寫成痛點、需求或口碑）；品牌別名取自首頁標題（例如喜鴻假期）；主題「服務」拆成「人員服務」「產品與體驗」並附定義；優惠碼類導購文由程式排除；送 AI 的內容縮為 350 字。跨網站 Agent 快取：比較、改善建議、摘要、流程規劃、市場洞察、報告的輸入（文字、指令、格式、模型、Worker 版本）與上次相同時沿用結果，費用 0；市場洞察只提供功能與功能差距事實；報告的市場章節由程式帶入市場機會、口碑改善機會與威脅原文，AI 不再重寫
- 0.40.1：市場口碑分批分類（每批 40 筆），修正一次送太多筆造成「模型輸出不符合格式」；某一批失敗只略過該批；上次失敗的結果不沿用快取；旅行業等低估產業的縣市指標不交給 AI，任何主張都視為誤用
- 0.40.0：市場口碑（VOC）：產生市場洞察時以 Tavily 搜尋品牌評價、抱怨、論壇討論、競品比較與產業痛點（近 12 個月、基本搜尋、每次約 15–18 次），摘要太短的論壇與評論頁以 Extract 補內文（最多 10 個網址）；VOC Agent（fast）逐筆分類，程式驗證摘錄必須是原文並彙整各主題來源數；市場洞察產出口碑結論（引用 V 編號、不可有數字或比例用語），報告可引用；7 天內沿用上次的搜尋結果。需先執行 20261226090000_voc_agent.sql（ca_agent_runs 允許 agent = 'voc'）
- 0.39.3：JavaScript 錯誤不再計入資源載入失敗（含擷取時刻意略過的影片）；報告只改寫「缺少…」類的劣勢與發現，描述競品做得好的句子不加「擷取頁面未見」
- 0.39.2：技術檢測改在捲動載入之前量測（捲動會觸發延遲載入，讓 LCP、CLS 被高估）；任務走查支援沒有 <form> 的搜尋元件：Enter 沒反應時點同一區塊的搜尋按鈕（按鈕文字忽略空白），結果改在同一頁開啟以維持非 GET 攔截
- 0.39.1：還沒以新版重新擷取的網站，不再顯示「無法自動完成搜尋走查」
- 0.39.0：擷取時記錄技術檢測（首位元組、DOM 完成、完整載入、LCP、CLS、傳輸量、請求數、JavaScript 錯誤；存在 ca_pages.meta.perf，實驗室數據），超過建議值列為問題（判斷方法：技術檢測）；任務走查：設定測試關鍵字時在首頁搜尋欄輸入關鍵字（仍只送出 GET），記錄結果頁商品連結數並優先擷取第一筆詳情（ca_pages.meta.walk），整理成任務走查事實；產品定位、目標客群提供給比較、改善建議、摘要、市場、報告、流程規劃與威脅 Agent
- 0.38.0：改善建議由程式分類為已確認缺點（我方截圖直接看到）、潛在缺點（只依據未發現或沒有截圖，最高 P1、附先確認）、改善機會（最高 P1）、策略差異（與主題無關的功能差距，最高 P2）、延續優勢；附判斷方法（啟發式評估、任務流程、功能完整性、競品差距…）、發生位置、嚴重程度、使用者影響與商業影響（不可宣稱已造成下降）；UI/UX 問題標示違反的啟發式原則；未執行 UX 啟發式評估時列入資料限制
- 0.37.0：不同競品在同一期間推出的同類價格促銷歸為同一個威脅（影響程度依競品數加分）
- 0.36.0：修正已移除的功能事件仍被交給 AI 產生威脅（沒有依據的「已確認」威脅）；Threat Agent 改為輸出「競品做了什麼（事實）／為什麼值得關注／對我方影響（因果）／建議做法＋目的＋負責角色／待確認」，不再使用「若確認」條件句與粗體；評分附各維度白話說明（存在 ti_threat_versions.basis：{ rules, explain, detail }，不需調整資料表）；提供我方功能現況給 Threat Agent
- 0.35.0：競品功能變化事件只認「同一頁面在兩次分析之間重新擷取後才看到的變化」，新補的截圖、新擷取的頁面或同一份截圖的判定起伏不再列為競品事件（功能分析結果新增 inputPages）；威脅預警跑完後自動依最新威脅重新產生綜合報告；「保留、延續、維持」開頭的建議視為延續優勢；建議標題沒有我方依據支持的不採用；競品「未見」類缺點移到未驗證項目；單月年增率需搭配近 12 個月年增率才能作為依據
- 0.34.0：擷取、截圖、重複頁面等系統問題不再寫成競品缺點（改列資料限制）；威脅只列與本專案產業有關的項目，先前存下的展覽、獎項類產業新聞也不再交給 AI（仍保留在事件時間軸）；報告中「擷取頁面未見」類的劣勢不可寫成「缺少」；依分析任務自動產生資料限制（缺少搜尋結果頁、詳情頁等、只有手動截圖、重複頁面）
- 0.33.0：綜合報告不把「延續優勢」列為建議；沒有引用威脅的項目不列為威脅；有分析說明時，無障礙類問題（替代文字、對比度等）一律算主題以外，除非說明提到無障礙；擷取時只差站內追蹤參數（fr、ref、adid、ud1…）的網址視為同一頁，重新擷取時合併重複頁面
- 0.32.0：改善建議區分「修正缺口」與「延續優勢」，延續優勢最高 P2；綜合報告 P0 上限改為 3 項（與改善建議一致），主題以外的比較內容不列入核心發現與洞察，功能差距附競品頁面截圖；威脅預警的產業新聞排除展覽、博覽會、獎項類
- 0.31.0：AI 市場洞察加入人口指標（全國人口與年增率、人口前 3 縣市、人口成長最快縣市、年齡結構、65 歲以上人口、高齡占比前 3 縣市；來源內政部戶政司），新增「客群／年齡」建議類型；人口不可說成需求、購買力或市場規模，也不可推論競品客群（程式檢查）；綜合報告同步採用
- 0.30.0：市場數據新增人口同步（內政部戶政司 ODRP014 村里單一年齡人口 → 鄉鎮 × 5 歲年齡組 × 男女，每 10 天檢查一次；第一次同步會補抓去年同月）；需先執行 20261224090000_population.sql
- 0.29.0：新增報告 Agent（綜合報告）：完整分析最後整合比較、改善建議、市場洞察與威脅做二次分析（核心摘要、關鍵洞察、優劣勢、市場機會與威脅、建議、結論）；來源編號驗證、數字檢查，優先順序與急迫性由程式計算；市場洞察更新後報告一併更新；需先執行 20261223090000_report_agent.sql
- 0.28.0：改善建議依專案分析說明聚焦（主題以外的標示「其他發現」、不列 P0），結論摘要先回答分析說明；市場洞察移除不能支持結論的指標引用（縣市分布為商家所在地，不推論目的地；載具占比只支持付款類；低估產業的平均每張不代表預算）
- 0.27.1：威脅只在能直接因應時才對應既有改善建議（促銷、法規、產業動態等不對應，且名稱需與建議有共同關鍵詞），未採用的對應保留 AI 因應建議
- 0.27.0：威脅預警新增新聞事件來源（Tavily）：程式組合關鍵字（每個競品一組、確認的產業一組，最多 6 次搜尋，限定新聞、台灣、近一個月），News Agent（fast 模型）判斷是否確實報導具體事件並分類；新聞事件可信度等級 3、單一媒體為潛在、2 家以上媒體可信度 +1；只保存標題、200 字摘要、連結與日期；搜尋次數記在 ti_runs.news_queries。未設定 TAVILY_API_KEY 時不搜尋。需先執行 SQL `20261222090000_threat_news.sql`，並設定 Secret（見「新聞搜尋（Tavily）」）
- 0.26.2：市場洞察只有門市／地區、季節活動、線上交易、商品資訊類型可對應既有改善建議（加盟／招募、介面類不對應，計入略過數）；移除指標編號後只剩動詞開頭時補上主詞（「顯示…」→「數據顯示…」）。不需執行 SQL；重新產生市場洞察後生效
- 0.26.1：威脅分析記錄「已檢查項目」（功能變化可比對的分析次數、各產業消費年增率與新進入者相對指數、門檻與是否觸發、讀取失敗的來源），寫在同一次分析的 threat 結果（ca_results.data.checks；沒有事件、未呼叫 AI 時也寫入）。不需執行 SQL；重新分析威脅後生效
- 0.26.0：威脅預警新增「新進入者」事件：稅籍同步時解析「設立日期」，寫入 mk_business_setups（行業×縣市×設立月份、近 36 個月、只保留最新快照；設立日期無法解析只計數；資料表不存在時只記錄警告，不影響營業家數）；威脅分析以 mk_new_entrants 計算近 12 個月與前 12 個月新設立家數，相對全部行業同期比值 ≥ 1.15 且近 12 個月 ≥ 30 家列為已確認事件。需先執行 SQL `20261221090000_new_entrants.sql`，再同步一次稅籍資料
- 0.25.4：市場洞察對應收緊（正式資料驗證：6 個改善建議有 5 個被逐項背書，依據多為營業家數、發票張數）：對應既有項目須引用與建議類型相關的特定指標（縣市、淡旺季、載具、平均每張、成長最快縣市），只引用整體產業指標（消費金額、發票張數、營業家數、整體年增率）的對應不採用並記錄略過數；新建議只有整體產業指標時依據強度為弱；修正移除指標編號後殘留「依據 ，」。不需執行 SQL；重新產生市場洞察後生效
- 0.25.3：資訊架構 P2：市場洞察與 Threat Agent 收到既有改善建議清單（A 編號），先回報對應的項目（actionId，程式驗證編號），有對應時不再重寫建議（市場：不輸出理由；威脅：不輸出建議與可做的功能），只有清單沒有的才寫新建議；市場建議不再輸出預期價值與驗證方式，對應項目沿用改善建議的優先級，P0 上限只計新建議；市場輸出上限 8000→6000、威脅 6000→5000 tokens。前端優先採用 actionId，舊結果仍用關鍵詞比對。不需執行 SQL；下次分析（市場洞察、威脅）生效
- 0.25.2：威脅預警文字精簡：Threat Agent 的影響、建議改為一句話 30 字內（動詞開頭）、驗證 25 字內、建議功能每項 12 字內，最關鍵的 1 個詞以 **粗體** 標示（不成對的標記移除）；名稱與建議功能不含粗體。不需執行 SQL；已產生的威脅需重新分析威脅才會套用
- 0.25.1：威脅預警修正誤判（實際資料驗證：手搖飲料官網 32 個事件、8 個威脅幾乎都是 AI 判定起伏造成）：功能變化只認「穩定的升級」（之前每次都沒有、之後每次都維持，同一變化只產生 1 個事件）；功能分析結果加上判定方式版本（method），只比對同一版本的分析，0.25.1 以前的分析不納入；沒有版本標記的舊功能快取會重新分析一次。不需執行 SQL
- 0.25.0：新增「威脅預警」（競品威脅分析 P0）：比對歷次分析的功能檢核偵測競品功能變化（連續兩次維持為已確認、只在最新一次為潛在）、依電子發票年增率偵測產業下滑；Threat Agent（強模型）只負責歸納威脅與撰寫影響、策略、建議功能與驗證方式，必須引用事件；可能性、影響、可信度與等級由程式依規則計算。需先執行 SQL `20261220090000_threat_intel.sql`；每次約 US$0.02–0.06
- 0.24.5：PDF 判斷「市場研究模式」改與前端相同（專案模式為 market，或沒有我方網站），章節標題「值得參考的做法／優先改善建議」兩邊一致；新增測試確認 PDF 章節與前端 reportChapters 相同。不需執行 SQL
- 0.24.4：PDF 章節改成與畫面一致：1 整體分析摘要、2 競品比較（優缺點、整體評估、響應式一張表＋體驗分數）、3 功能差異、4 優先改善建議／值得參考的做法、5 建議功能與流程（新增，流程以步驟清單呈現）、6 市場數據與產品機會；原第 3、4 章併入第 2 章。沒有獨立功能差異章時後續章節依序遞補（與畫面相同）。不需執行 SQL
- 0.24.3：PDF 第 2 節移除「領先／相近／較弱」矩陣，只保留各面向優缺點對照表與體驗分數。不需執行 SQL
- 0.24.2：PDF 功能差異表下方的說明移除「「無」表示擷取頁面中未發現」。不需執行 SQL
- 0.24.1：PDF「值得參考的做法」（市場研究模式）移除「採用網站」欄，做法欄加寬；排序規則不變。不需執行 SQL
- 0.24.0：競品比較 Agent 依專案確認的產業（沒有時依專案說明與網站內容）從 20 項功能清單挑出 10 項重要功能（keyFeatures：功能＋理由，依重要性排序）；程式只接受清單內、不重複的名稱，5–9 項時以預設核心功能補足，少於 5 項不採用。功能差異（畫面與 PDF）改比較這 10 項，舊結果沿用預設核心功能。需重新分析才會產生；單站分析快取不受影響。不需執行 SQL
- 0.23.5：PDF 移除摘要的關鍵數字區塊與比較總覽矩陣上方的統計句（程式保留，KEY_NUMBERS 改為 true 可恢復關鍵數字）。不需執行 SQL
- 0.23.4：PDF 功能差異只列 10 項核心功能（與前端 CORE_FEATURES 相同），附錄「完整功能檢核」維持全部 20 項。不需執行 SQL
- 0.23.3：PDF 功能差異的群組列不再顯示各站覆蓋率百分比，只顯示群組名稱，並移除覆蓋率的計算說明。不需執行 SQL
- 0.23.2：PDF 不再呈現優先級矩陣（程式保留，report.js 的 PRIORITY_MATRIX 改為 true 可恢復）。不需執行 SQL
- 0.23.1：PDF 移除優先級矩陣下方的判定說明（只在有項目缺少判定時顯示筆數）與功能差異群組列的「・覆蓋率」字樣。不需執行 SQL
- 0.23.0：PDF 報告加入視覺化（沿用既有分析結果，不需重新分析）：摘要關鍵數字、第 2 節比較總覽矩陣（比較面向 × 網站的領先／相近／較弱）、功能差異依群組並顯示覆蓋率與「我方缺少」、建議章節的優先級矩陣（有我方＝影響 × 成本；市場研究＝採用網站數 × 成本）。不需執行 SQL
- 0.22.1：讀取分析用頁面時固定順序（深度 → 路徑 → 網址），同樣的頁面每次組出相同的 AI 輸入，避免資料庫回傳順序不同造成單站分析快取比對不到。不需執行 SQL
- 0.22.0：單站分析快取（RAG 第 1 階段）：網站架構、功能分析在同網域、送給 AI 的文字內容＋指令＋輸出格式＋模型都相同且 30 天內時，沿用 ca_site_cache 的結果（pageId 依網址路徑換成新專案頁面），執行紀錄記費用 0、note「沿用快取（來源…）」；響應式、手動截圖網站、截圖分析、跨網站分析不快取；ca_jobs payload.noCache = true 時不使用快取；測試模式不使用快取；清理程序刪除過期快取。需先執行 SQL 20261219090000_site_cache.sql
- 0.21.2：市場洞察依據強度加嚴：建議新增類型（門市／地區、季節活動、線上交易、加盟／招募、商品資訊、其他），採用的競品少於 2 個、引用的指標與類型無關、季節活動但季節差異小，任一不符降一級並記錄原因；季節指數最高與最低相差小於 0.2 時旺季／淡季指標標示「季節差異小」，季節活動建議不可為 P0。不需執行 SQL
- 0.21.1：市場洞察文字中「D4 與 D5 顯示…」移除編號後殘留「與」的問題修正。不需執行 SQL
- 0.21.0：新增「市場洞察」Agent（市場數據 × 競品功能交叉分析）：市場指標由 Worker 以 service role 讀取 mk_overview／mk_by_city／mk_seasonality 計算（D 編號），模型只能引用編號、不能自寫數字；沒有市場指標依據的建議剔除、文字含指標以外的數字剔除；依據強度、我方現況由程式判定。已確認產業的專案在完整分析時自動執行；也可在「市場數據」頁單獨產生（ca_jobs payload.agents = ['market']，沿用同一次分析的其他結果，報告費用累計）。PDF 新增「市場數據與產品機會」章節。需先執行 SQL 20261218090000_market_insight.sql
- 0.20.1：OpenAI 已於 2026-12-11 停用 gpt-5-mini（官方公告，建議改用 gpt-6.1-terra），預設快速模型改為 gpt-6.1-terra（US$1／US$5 每百萬 tokens，加入預設單價；單站分析費用約為原本 2.5–4 倍）；若 Job 有設定 OPENAI_MODEL_FAST=gpt-5-mini 請移除或改為 gpt-6.1-terra。Master 資料不足而略過時仍保存稅籍登記的產業辨識結果。不需執行 SQL
- 0.20.0：產業辨識（市場數據第二階段）：AI 分析時讀取各網站首頁、關於、聯絡等頁面的完整 HTML 找統一編號（檢查碼驗證），以稅籍登記 CSV 串流查出登記行業；我方（市場研究則為全部網站）沒有登記資料時，Master Agent 從有消費資料的產業中推薦 1–3 個（輸入多約 1,500 tokens）。結果寫在 Master 分析結果 data.industries；使用者在「分析範圍 › 產業」確認後才用於市場數據。同步警示文字標示空白行業名稱與筆數。需先執行 SQL 20261217；需重新分析才會產生辨識結果
- 0.19.1：修正市場數據寫入資料庫失敗（重試工具不支援 Supabase 查詢物件：fn(...).catch is not a function）；消費資料同步時若行業對照尚未完成，先自動同步行業對照。不需執行 SQL
- 0.19.0：市場數據同步（第一階段資料層）：Worker 啟動時檢查 mk_worker_enqueue_due，超過 10 天未同步的資料集自動排入；與競品任務並行處理 mk_sync_runs：行業對照（DonateScaleByBusiCd）→ 消費資料（ConsumpInvoiceStatic，22 縣市分頁全量，約 17 萬筆 upsert）→ 營業家數（稅籍登記 CSV 串流彙總，只存家數）。筆數比現有少 30% 以上不覆蓋並標記警示；失敗由資料庫依次數延後重試（最多 3 次）。環境變數 MK_SYNC=0 可關閉。需先執行 SQL 20261216；Cloud Run 需能連到 dataset.einvoice.nat.gov.tw、eip.fia.gov.tw（預設可連外）
- 0.18.2：流程規劃字數縮短（規劃摘要 50 字內；整合原則標題 10 字內、理由 20 字內），原則標題結尾不加標點（前端也同步去掉，避免「。：」）。不需執行 SQL；需重新分析
- 0.15.0：截圖分析模式（settings.mode = 'shots'）：強模型一次讀取分析需求與全部截圖（最多 24 張），輸出比較表、各對象優缺點、建議（有我方時依影響與可信度排序）、未驗證項目；引用截圖編號由程式檢查；結果寫成 compare／optimize／master，執行紀錄記為 compare；PDF 沒有第 4 節、封面顯示分析需求（需先執行 SQL 20261213）
- 0.14.4：同一個已擷取頁面底下的子頁面最多 2 頁（例如 /menu 底下的各區菜單；首頁底下不限）；沒有文字但主要內容有圖片或嵌入內容的頁面不再當成空頁（例如只有檢驗報告圖片的頁面）
- 0.14.3：擷取依覆蓋率調整順序：分析任務需要的頁面類型還沒擷取到時，可能是該類型的頁面優先（加盟、聯絡、預約、報名等連結文字也算轉換頁）；同一種網址樣式（數字片段視為相同，例如 /news-detail/123）最多 2 頁，避免新聞或出發日佔滿頁數
- 0.14.2：功能檢核的依據含手動截圖時，程式自動加註「（依手動截圖）」；比較的缺點中「X 未發現」移到未驗證項目
- 0.14.1：表單問題中「擷取中未顯示送出後畫面」「資料缺口」「未觀察到」等改列未驗證；未驗證項目去標記、每條流程最多 3 項、每項 80 字內；PDF 第 4 節不列未驗證內容；流程不寫「假定／若」；頁面分類辨識 _ 或 - 連接的路徑關鍵字（menu、list、address、about、contact 等，例如 /load_page/get_menu_page 為列表）
- 0.14.0：手動上傳截圖：功能分析附上手動截圖（每站最多 4 張）並註明「依手動截圖」；擷取時不計入、不覆蓋手動頁面；關鍵頁面與手動頁面不當成首頁；未驗證文字移除模型寫入的 observed／unverified 標記，「擷取未發現」「未在擷取」等也視為未驗證（需先執行 SQL 20261212）
- 0.13.1：功能分析輸出上限 5,000 → 8,000 tokens（實際用量已達 4,500–4,900，超過時 JSON 被截斷，顯示「模型輸出不符合格式」）；輸出被截斷時重試會把上限加大 1.6 倍，仍失敗則顯示「模型輸出超過長度上限」；格式錯誤的原因寫入 Cloud Run 記錄
- 0.13.0：頁面分類修正（搜尋欄不算表單、有「報名／立即訂購」按鈕為詳情頁、有分頁為列表；同標題詳情頁與 0 字頁標為略過）；P0 階段 B：未驗證項目與缺點分開、比較模式的建議改為必要欄位（我方現況、競品做法、差距、影響任務、驗證指標）並由程式計算優先順序、剔除假設語氣，PDF 建議附縮圖
- 0.12.0：功能檢核表改為通用清單（20 項：站內搜尋、篩選與排序、商品／服務詳情、價格資訊、最新消息／公告、線上購買／預訂、線上付款、詢問／聯絡表單、優惠／促銷、會員登入／註冊、訂單／紀錄查詢、收藏／比較、即時客服／聊天、客服電話／門市資訊、常見問題、評價／口碑、保障／認證資訊、電子報／社群訂閱、App 下載、多語系），不再限定旅遊業；舊報告保留原本的項目名稱
- 0.53.0：AI 市場情報第 1 階段：市場數據佇列新增 fx_commodity（FinMind 匯率、原油、黃金，每 20 小時）與 twse_revenue（TWSE 上市公司月營收與產業合計，每 3 天），寫入 mi_series；需執行 SQL 20270116100000_market_intel.sql，FINMIND_TOKEN 選填。
- 0.54.0：AI 市場情報第 2 階段：新聞收集（Tavily 新聞、Serper 補充；台灣以外地區用 AI 翻譯的關鍵字並指定語言，翻譯存在主題上重複使用）、網址與轉載去重、排除關鍵字、只分析新文章（fast 模型，每次最多 40 則）；事實欄位的數字必須出現在來源、推論欄位不可有數字；重要性由程式計算（單一來源最多「中」）；每日搜尋與每月費用上限、保留期限清理。需執行 SQL 20270117090000_market_intel_news.sql
- 0.54.1：不認得的市場資料集改為標示失敗（不再誤跑營業家數同步）；情報「未確認」說明去掉重複的結尾標點
- 0.54.2：臺灣銀行沒有即期報價的幣別（韓元）改用現金賣出匯率（整個幣別同一種報價，標示 basis: cash）；之前韓元沒有寫入任何資料，更新後會自動回補 3 年
- 0.54.3：共用搜尋服務 src/search.js（Tavily、Serper 三份實作合一，各呼叫端送出的參數不變）；市場情報改用競品分析同一套 AI 重試規則（callWithRetry）；市場情報收集分別記錄 Tavily 額度、Serper 次數與模型，供平台費用同步（需執行 SQL 20270118090000_platform_costs_market_intel.sql）
- 0.54.4：FinMind 同步預設暫停（官方條款：免費、Backer、Sponsor 皆為非商業授權，公司使用需 Sponsor Pro）；設定 FINMIND_ENABLED=1 才同步。暫停時同步紀錄標示原因，畫面的更新時間旁顯示警示；上市公司月營收（TWSE）不受影響
- 0.54.5：FinMind 暫停期間，美元／新台幣改用中央銀行「銀行間市場新臺幣對美元收盤匯率」WebAPI（政府資料開放授權，data.gov.tw 7232，不需金鑰）；第一次同步回補 3 年並覆蓋同日期的 FinMind 舊資料，之後增量更新。其他幣別、原油、黃金仍暫停（畫面不顯示 FinMind 舊資料，資料庫保留）；中央銀行連線失敗時同步不中斷，只在紀錄附警示
- 0.55.0：平台費用「使用中的 API」：每次執行結束時查詢 Tavily 官方額度（GET /usage，每小時最多一次），寫入 cost_services 的 quota_*；查詢失敗只記錄、不影響其他工作（需先執行 SQL 20270119090000_cost_api_status.sql，未執行時只會記錄失敗）
- 0.56.0：AI 市場情報第 4 階段「AI 深度研究」：Gemini Deep Research（deep-research-preview-04-2026，官方預覽版）經 Interactions API 背景執行、每 15 秒輪詢；Worker 時間用完時由下一次 Worker 依 interaction_id 接手，單件最長 60 分鐘。需要 Cloud Run 環境變數 GEMINI_API_KEY（沿用既有的 Gemini API Key，以 Secret 設定；沒有設定時研究會標記失敗並說明）；MI_RESEARCH=0 可關閉。費用以 token × Gemini 3.1 Pro 單價估算並寫入平台費用（未含 Google 搜尋次數）。需先執行 SQL 20270121090000_market_research.sql
- 0.56.1：修正深度研究完成後寫入平台費用被 cost_records_guard 擋下、導致研究被標記失敗且報告沒有存下的問題：先寫回研究結果，再呼叫資料庫函式 mi_research_record_cost 記錄費用（失敗只記錄、不影響結果）。需執行 SQL 20270123090000_market_research_cost.sql（請在部署 0.56.1 之後執行，該 SQL 會把因此失敗的研究改回排隊中，由 Worker 依研究編號取回已完成的結果）
- 0.57.0：AI 深度研究用量優化（依 2027-01-01 正式環境第一份研究的實際用量）：提示詞 v2（字數與結構上限、不要另列參考清單、關鍵結論才要求兩個來源、證據足夠即停止搜尋、帶入主題已收集的情報最多 8 則避免重複查證）；只開 google_search 與 url_context（不開程式執行）；程式清理報告（文末轉址清單、[cite] 標記），來源不收 Google 轉址、上限 40；費用改為含工具讀取網頁的 token；usage.metrics 記錄搜尋次數、快取率、執行時間與提示詞版本。不需執行 SQL
- 0.57.1：AI 市場情報扣 AI 點數：深度研究每個結束狀態（完成、失敗、取消、逾時、沒有金鑰）都呼叫 mi_research_record_cost，資料庫同時記平台費用並結算點數（沒有費用時全額退回）；新聞收集由 mi_worker_finish 結算。需執行 SQL 20270124090000_market_intel_points.sql（SQL 與 Worker 先後皆可；舊版 Worker 未結算的預扣會在 7 天後自動退回）
- 0.58.0：FinMind 暫停期間，市場數據「匯率與原物料」的 8 種匯率改從臺灣銀行牌告匯率官方 CSV 同步（即期賣出；韓元無即期，用現金賣出並標示），取代中央銀行美元；每次同步寫入當日報價並回補近 3 年缺少的平日（每次最多 40 天，間隔 0.5 秒，假日記錄在同步紀錄 detail.noData 不重抓）；臺灣銀行無法連線時美元仍改用中央銀行。不需 SQL、不需金鑰
- 0.58.1：正式環境第一次同步回報「臺灣銀行 CSV 表頭格式不符」→ 解析放寬（欄位引號、「美金 (USD)」寫法、中英文買賣標記）、UTF-8 解碼失敗時改用 Big5、回傳網頁時明確提示；格式仍不符時錯誤訊息附上實際開頭內容以便判斷
- 0.59.0：臺灣銀行牌告網站對伺服器連線有機器人驗證（0.58.1 回報 Challenge Validation），不繞過、移除臺灣銀行來源；美元恢復中央銀行每日收盤匯率，日圓、人民幣、歐元、韓元、港幣、泰銖、新加坡幣改用關務署「每旬報關匯率」（data.gov.tw 6708，臺灣銀行賣出匯率，每 10 天一筆）；近 3 年不足 80 旬時下載關務署歷史文字檔補齊一次。不需 SQL
- 0.60.0：FinMind 暫停期間，布蘭特、西德州原油改用美國能源資訊署 EIA 現貨價（FRED fredgraph.csv，DCOILBRENTEU／DCOILWTICO，公有領域、不需金鑰）；第一次回補 3 年，之後從最新日期隔天增量；黃金仍暫停。不需 SQL
- 0.61.0：FinMind 暫停期間，黃金改用世界銀行商品價格 Pink Sheet 月平均價（CMO-Historical-Data-Monthly.xlsx，工作表 Monthly Prices 的 Gold 欄，CC BY 4.0）；下載網址每年換路徑，先從 Commodity Markets 頁面找連結；只在缺少上個月時下載（第一次補 3 年）；xlsx 以 Node 內建 zlib 解壓縮，不新增套件。XAUS 經查沒有正式使用條款、每日歷史來自 COMEX 期貨價（授權不明），不採用。不需 SQL
- 0.61.1：FinMind 暫停期間的 4 個來源（中央銀行、關務署、EIA 原油、世界銀行黃金）改為同時執行，兩種原油也同時抓；FRED 逾時 30→20 秒、世界銀行 60→45 秒。正式環境實測 0.61.0 依序執行時 FRED 逾時使整次同步 2 分鐘
- 0.62.0：市場數據健檢修正：美元（中央銀行）每次寫入近 3 年並標記 extra.src = 'cbc'，畫面排除同指標殘留的 4 筆 FinMind 舊資料（授權）；同步警示只記真正的失敗，資料來源說明改放 detail.note（畫面不再一直顯示警示圖示）；上市公司月營收 extra 加入官方上月、去年同月營收（prev、ly）供畫面比較。不需 SQL
- 「分析結果」與報告／PDF 同一順序：1 整體分析摘要 → 2 競品關鍵差異比較 → 3 各競品主要優勢與待改善 → 4 響應式、功能及流程重點發現 → 5 優先改善建議；PDF 附錄 A 網站概覽、B 評分理由與依據、C 完整功能檢核、D 資料不足與分析限制
- AI 輸出精簡：摘要 1–3 句＋最多 3 個重點；矩陣 3–6 個有差異的面向、每格 20 字內；優劣各最多 3 條；建議 3–8 條、標題相同自動合併
- 不重複：compare 結果記錄已引用的單站發現（cited），第 4 節不再列出
- 詳細內容預設收合（依據、評分理由、建議的問題／方案／效益），完整清單在詳細分頁與 PDF 附錄

## UI/UX 分析停用（0.10.0）

- 後台已移除「UI/UX 詳細」頁，正式分析不再執行 UI/UX Agent（舊專案設定中的 uiux 會被忽略，編輯分析範圍時自動去掉）
- 體驗分數只剩「響應式」；第 4 節改為「響應式、功能及流程重點發現」
- 舊的分析結果若有 UI/UX 資料仍可顯示；程式（agents/uiux.js）保留供測試與舊結果相容

## 操作流程圖（0.11.0）

Function Analysis Agent 的流程改為結構化 JSON（前端以 React Flow＋dagre 動態繪製，不使用圖片）：

```json
{
  "name": "搜尋並預訂行程",
  "nodes": [
    { "id": "n1", "type": "start", "label": "進入首頁", "detail": null, "pageId": "<頁面ID>", "friction": null },
    { "id": "n2", "type": "decision", "label": "是否已登入", "detail": "預約前需登入", "pageId": null, "friction": null }
  ],
  "edges": [
    { "id": "e1", "source": "n1", "target": "n2", "label": null, "kind": "next" },
    { "id": "e2", "source": "n2", "target": "n3", "label": "未登入", "kind": "branch" },
    { "id": "e3", "source": "n5", "target": "n3", "label": "返回修改", "kind": "back" }
  ],
  "steps": ["進入首頁", "是否已登入"], "stepPages": ["<頁面ID>", null], "frictions": [], "evidence": ["<頁面ID>"]
}
```

- type：start／step／decision／end；kind：next（下一步）／branch（條件分支）／back（返回）
- Worker 檢查：節點代號不重複、連線兩端存在、頁面必須是擷取成功的頁面（否則顯示「未擷取頁面」），並補齊開始／結束節點
- steps／stepPages 為依順序的步驟清單，給舊畫面與報告相容；舊資料只有 steps 時前端自動轉成直線流程圖
