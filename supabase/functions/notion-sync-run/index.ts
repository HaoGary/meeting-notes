// Notion 文件同步：執行同步
//
// POST（pg_cron 每 5 分鐘，標頭 X-Cron-Secret）→ 逐一領取到期任務執行，背景處理，立即回 202
// POST { taskId }（使用者「立即同步」，需登入）  → 標記並立即執行該任務，背景處理，立即回 202；前端輪詢任務狀態
//
// - 同一任務由資料庫執行鎖防止重複執行（ns_claim：SKIP LOCKED＋10 分鐘鎖）
// - 單次呼叫最多處理約 110 秒，剩下的任務留給下一輪排程
// 部署時 verify_jwt = false（排程呼叫沒有登入權杖；自行驗證密鑰或登入）
import { ApiError, CORS, errorResponse, json, runClaimed, svcRpc, userRpc } from '../_shared/notionSync.ts';

declare const EdgeRuntime: { waitUntil: (p: Promise<unknown>) => void };
const BUDGET_MS = 110_000;

async function drain(start: number) {
  while (Date.now() - start < BUDGET_MS - 30_000) {
    const jobs = await svcRpc('ns_claim', { p_task: null, p_limit: 1 });
    if (!jobs?.length) break;
    for (const job of jobs) await runClaimed(job);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: { message: '只接受 POST' } });
  const start = Date.now();
  try {
    const cron = req.headers.get('X-Cron-Secret');
    if (cron) {
      if (!(await svcRpc('ns_cron_ok', { p_secret: cron }))) return json(401, { error: { message: '密鑰錯誤' } });
      EdgeRuntime.waitUntil(drain(start).catch((e) => console.error(e)));
      return json(202, { accepted: true });
    }
    const auth = req.headers.get('Authorization') || '';
    if (!auth) throw new ApiError(401, '請先登入', 'NOT_LOGGED_IN');
    const body = await req.json().catch(() => ({}));
    if (!body.taskId) throw new ApiError(400, '缺少任務', 'BAD_REQUEST');
    await userRpc(auth, 'ns_request_run', { p_id: body.taskId }); // 檢查權限、擁有者與是否已在執行
    const jobs = await svcRpc('ns_claim', { p_task: body.taskId, p_limit: 1 });
    if (!jobs?.length) return json(202, { started: false, queued: true });
    EdgeRuntime.waitUntil(runClaimed(jobs[0]).catch((e) => console.error(e)));
    return json(202, { started: true });
  } catch (e) { return errorResponse(e); }
});
