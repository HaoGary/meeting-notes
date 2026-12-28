// Higgsfield API 連線測試：以官方 SDK（@higgsfield/client v2）的 subscribe 產生一段 Seedance 2.5 影片
// ⚠ 會產生一次計費請求（5 秒、720p）。
//
// 使用方式（在你自己的電腦執行，金鑰不要貼到對話或寫進程式）：
//   1. 在專案根目錄建立 .env.local（已被 .gitignore 排除），內容一行：
//        HF_CREDENTIALS=你的KEY_ID:你的KEY_SECRET
//   2. npm install
//   3. node --env-file=.env.local scripts/higgsfield/seedance-test.mjs
//
// 程式只讀取環境變數，不會印出或記錄金鑰。
// 參數依官方模型文件：bytedance/seedance-2.5/text-to-video（duration 4–30、resolution 480p/720p/1080p、aspect_ratio 16:9 等）
import { config, higgsfield, HiggsfieldError, NotEnoughCreditsError, AuthenticationError } from '@higgsfield/client/v2';

const MODEL = 'bytedance/seedance-2.5/text-to-video';
const input = { prompt: 'A cinematic scene at sunset', duration: 5, resolution: '720p', aspect_ratio: '16:9' };

if (!process.env.HF_CREDENTIALS || !process.env.HF_CREDENTIALS.includes(':')) {
  console.error('找不到 HF_CREDENTIALS（格式 key-id:key-secret）。請在 .env.local 設定後，以 node --env-file=.env.local 執行。');
  process.exit(1);
}

config({
  credentials: process.env.HF_CREDENTIALS,
  // SDK 預設在連線錯誤時重送 POST（最多 3 次），可能造成重複扣費；測試時關閉重送
  maxRetries: 0,
  pollInterval: 3000,
  maxPollTime: 10 * 60 * 1000, // 影片生成較久，最多等 10 分鐘
});

const started = Date.now();
try {
  console.log(`送出：${MODEL}`, input);
  const result = await higgsfield.subscribe(MODEL, { input, withPolling: true });
  const secs = Math.round((Date.now() - started) / 1000);
  console.log(`request_id：${result.request_id}｜狀態：${result.status}｜耗時 ${secs} 秒`);
  if (result.status === 'completed' && result.video?.url) {
    console.log(`完成，影片網址（約 7 天後失效，請自行下載保存）：${result.video.url}`);
    process.exit(0);
  }
  if (result.status === 'nsfw') console.error('未完成：內容被判定為不安全（nsfw），官方說明此狀態不收費。');
  else if (result.status === 'failed') console.error(`未完成：生成失敗${result.error ? `（${result.error}）` : ''}，官方說明此狀態不收費。`);
  else if (result.status === 'canceled') console.error('未完成：請求已取消。');
  else console.error(`未完成：狀態 ${result.status}，沒有取得影片網址。`);
  process.exit(1);
} catch (e) {
  // 注意：SDK 的輪詢遇到 canceled 不會停止，會等到 maxPollTime 後丟出 TimeoutError
  if (e instanceof AuthenticationError) console.error('驗證失敗：請確認 HF_CREDENTIALS 是否正確。');
  else if (e instanceof NotEnoughCreditsError) console.error('HTTP 403：餘額不足或沒有權限，請到 Higgsfield Console 確認餘額與金鑰權限。');
  else if (e instanceof HiggsfieldError) console.error(`Higgsfield 錯誤：${e.name}｜${e.message}`);
  else console.error(`執行失敗：${e?.message || e}`);
  process.exit(1);
}
