// AI 圖像工作室：生圖服務代理（Higgsfield、Google Gemini、Recraft）
// POST /functions/v1/image-studio   JSON { action, ... }
// action：verify（憑證＋預估）、upload（參考圖上傳）、estimate、submit（送出生成）、status、cancel、remove_bg（去背）、
//         reconcile（補查尚未完成的請求狀態，平台費用頁同步前呼叫）
//
// 檔案結構：
//   lib/http.ts        CORS、錯誤類別、JSON 回應
//   lib/supabase.ts    Supabase 連線、權限（服務金鑰或系統管理者）
//   lib/specs.ts       允許的模型與參數、輸入驗證（新增模型從這裡開始）
//   lib/usage.ts       使用紀錄 image_studio_usage（平台費用估算用）
//   providers/*.ts     各家服務（higgsfield、gemini、recraft）
// 金鑰都在 Supabase Secrets（HF_API_KEY_SECRET、GEMINI_API_KEY、RECRAFT_API_TOKEN），只在伺服器端使用，不回傳、不寫入日誌
// 生成紀錄、額度、Storage 待資料庫規劃確認後再加
import { ApiError, CORS, json } from './lib/http.ts';
import { authorize } from './lib/supabase.ts';
import { isGoogle, validateInput } from './lib/specs.ts';
import { logUsage, pendingRequestIds, TERMINAL, updateUsage } from './lib/usage.ts';
import * as higgsfield from './providers/higgsfield.ts';
import * as gemini from './providers/gemini.ts';
import * as recraft from './providers/recraft.ts';

const TEST_MODEL = 'meta/muse-image-2.0/text-to-image';
const TEST_INPUT = { prompt: 'A cute orange fox mascot with a green scarf, flat illustration, white background', resolution: '1k', aspect_ratio: '1:1' };
const REQUEST_ID = /^[0-9a-f-]{36}$/i;
const requestId = (body: Record<string, unknown>) => {
  const id = String(body.requestId || '');
  if (!REQUEST_ID.test(id)) throw new ApiError(422, 'requestId 格式不正確', 'BAD_ID');
  return id;
};
const estimate = (model: string, input: Record<string, unknown>) => (isGoogle(model) ? Promise.resolve(gemini.estimate(input)) : higgsfield.estimate(model, input));
const now = () => new Date().toISOString();

// Nano Banana 3：同步生成；失敗不計輸出圖片費用（Google 仍可能收少量思考與輸入 token，未列入估算）
async function submitGoogle(model: string, input: Record<string, unknown>, userId: string | null) {
  const usd = Number(gemini.estimate(input).usd);
  const log = (status: 'completed' | 'failed', images: number, error?: string) => logUsage({ user_id: userId, kind: 'generate', provider: 'google', model, images,
    est_usd: status === 'completed' ? usd * images : 0, status, error: error?.slice(0, 300), finished_at: now() });
  let out;
  try { out = await gemini.generate(input); } catch (e) { await log('failed', 1, (e as Error).message); throw e; }
  if (!out.images.length) {
    await log('failed', 1, '沒有回傳圖片');
    throw new ApiError(502, 'Gemini 沒有回傳圖片（可能內容不符規範），請調整提示詞', 'GEMINI_NO_IMAGE');
  }
  await log('completed', out.images.length);
  return { ok: true, requestId: null, status: 'completed', imageUrls: out.images, usd: String(usd * out.images.length) };
}

// Higgsfield：非同步；送出前先取得官方預估金額（不收費）作為平台費用的估算依據
async function submitHiggsfield(model: string, input: Record<string, unknown>, idem: string, userId: string | null) {
  const est = await higgsfield.estimate(model, input).catch(() => ({ usd: null }));
  const sub = await higgsfield.submit(model, input, idem);
  const usdNum = est.usd == null ? null : Number(est.usd);
  await logUsage({ user_id: userId, kind: 'generate', provider: 'higgsfield', model, request_id: sub.requestId, images: Number(input.series_amount) || 1,
    est_usd: Number.isFinite(usdNum) ? usdNum : null, status: TERMINAL.includes(sub.status) || sub.status === 'in_progress' ? sub.status : 'queued' });
  return { ok: true, requestId: sub.requestId, status: sub.status, expiresAfter: sub.expiresAfter };
}

async function handle(action: string, body: Record<string, unknown>, userId: string | null) {
  switch (action) {
    case 'verify': // 驗證憑證＋費用預估（不產生圖片）
      return { ok: true, credentials: 'valid', model: TEST_MODEL, input: TEST_INPUT, estimate: await higgsfield.estimate(TEST_MODEL, TEST_INPUT) };
    case 'estimate': {
      const model = String(body.model || '');
      const input = validateInput(model, (body.input as Record<string, unknown>) || {});
      return { ok: true, model, input, estimate: await estimate(model, input) };
    }
    case 'upload':
      return { ok: true, url: await higgsfield.upload(String(body.dataUrl || ''), String(body.contentType || '')) };
    case 'submit': { // 帶 Idempotency-Key（前端每次按下產生一個），重送不會重複建立請求
      const model = String(body.model || '');
      const input = validateInput(model, (body.input as Record<string, unknown>) || {});
      const idem = String(body.idempotencyKey || '');
      if (!/^[\w-]{8,64}$/.test(idem)) throw new ApiError(422, '缺少 idempotencyKey', 'BAD_IDEMPOTENCY');
      return isGoogle(model) ? submitGoogle(model, input, userId) : submitHiggsfield(model, input, idem, userId);
    }
    case 'status': {
      const id = requestId(body);
      const st = await higgsfield.status(id);
      await updateUsage(id, st.status, st.error);
      return { ok: st.status === 'completed', requestId: id, status: st.status, imageUrl: st.imageUrls[0] ?? null, imageUrls: st.imageUrls, error: st.error, expiresAt: st.expiresAt };
    }
    case 'cancel': {
      const id = requestId(body);
      await higgsfield.cancel(id);
      await updateUsage(id, 'canceled');
      return { ok: true, requestId: id, status: 'canceled' };
    }
    case 'remove_bg': {
      const source = recraft.bgSource(String(body.imageUrl || ''), String(body.dataUrl || ''));
      const out = await recraft.removeBackground(source);
      await logUsage({ user_id: userId, kind: 'remove_bg', provider: 'recraft', model: 'recraft/remove-background', images: 1, est_usd: recraft.REMOVE_BG_USD, status: 'completed', finished_at: now() });
      return { ok: true, dataUrl: out.dataUrl, credits: out.credits, usd: String(recraft.REMOVE_BG_USD) };
    }
    case 'reconcile': { // 使用者離開頁面時請求可能停在 queued／in_progress
      const ids = await pendingRequestIds(20);
      if (!ids) throw new ApiError(500, '讀取使用紀錄失敗', 'DB_ERROR');
      let updated = 0;
      for (const id of ids) {
        try { const st = await higgsfield.status(id); if (st.status) { await updateUsage(id, st.status, st.error); updated++; } }
        catch { /* 單筆查詢失敗，下次再查 */ }
      }
      return { ok: true, checked: ids.length, updated };
    }
    default:
      throw new ApiError(400, '不支援的 action（verify、upload、estimate、submit、status、cancel、remove_bg、reconcile）', 'BAD_ACTION');
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    if (req.method !== 'POST') throw new ApiError(405, '只接受 POST', 'METHOD');
    const { userId } = await authorize(req);
    const body = await req.json().catch(() => ({}));
    return json(200, await handle(String(body.action || 'verify'), body, userId));
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError(500, '伺服器錯誤，請稍後再試', 'INTERNAL');
    if (!(e instanceof ApiError)) console.error('image-studio internal error', (e as Error)?.name);
    return json(err.status, { ok: false, error: { message: err.message, code: err.code } });
  }
});
