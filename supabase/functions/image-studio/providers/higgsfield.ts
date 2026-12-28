// Higgsfield API（https://api.higgsfield.ai）
// - 金鑰：Supabase Secret HF_API_KEY_SECRET（完整金鑰，格式 KEY_ID:KEY_SECRET），標頭 Authorization: Key <KEY_ID>:<KEY_SECRET>
// - 預估 POST /estimate/{model}；生成為非同步：送出 → request_id → GET /requests/{id}/status
//   failed、nsfw 不收費；只有 queued 可取消；送出時帶 Idempotency-Key 避免重送造成重複扣費
import { ApiError, withDetail } from '../lib/http.ts';

const HF_BASE = 'https://api.higgsfield.ai';
const UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const UPLOAD_MAX = 8 * 1024 * 1024;

function hfAuth() {
  const key = (Deno.env.get('HF_API_KEY_SECRET') || '').trim();
  if (!key) throw new ApiError(503, '尚未設定 Higgsfield 金鑰（Supabase Secrets：HF_API_KEY_SECRET）', 'NOT_CONFIGURED');
  if (!/^[^:\s]+:[^:\s]+$/.test(key)) throw new ApiError(503, 'HF_API_KEY_SECRET 格式不正確：應為 KEY_ID:KEY_SECRET（中間以冒號分隔）', 'BAD_KEY_FORMAT');
  return `Key ${key}`;
}

// deno-lint-ignore no-explicit-any
async function hf(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<any> {
  let res: Response;
  try {
    res = await fetch(`${HF_BASE}${path}`, {
      method: init.method || 'GET',
      headers: { Authorization: hfAuth(), 'Content-Type': 'application/json', ...(init.headers || {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(504, '無法連線到 Higgsfield，請稍後再試', 'HF_NETWORK');
  }
  const text = await res.text();
  // deno-lint-ignore no-explicit-any
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const detail = String(data?.detail ?? data?.error ?? data?.message ?? text ?? '').slice(0, 200);
    if (res.status === 401) throw new ApiError(502, withDetail('Higgsfield 憑證無效（HTTP 401）', detail), 'HF_AUTH');
    if (res.status === 402 || res.status === 403) throw new ApiError(502, withDetail(`Higgsfield 餘額不足或沒有權限（HTTP ${res.status}）`, detail), 'HF_FORBIDDEN');
    if ([404, 423, 503].includes(res.status)) throw new ApiError(502, withDetail(`這個模型目前無法使用（HTTP ${res.status}）`, detail), 'HF_MODEL_UNAVAILABLE');
    if (res.status === 422 || res.status === 400) throw new ApiError(422, withDetail(`參數不正確（HTTP ${res.status}）`, detail), 'HF_INPUT');
    if (res.status === 429) throw new ApiError(503, 'Higgsfield 請求過於頻繁，請稍後再試', 'HF_RATE_LIMIT');
    throw new ApiError(502, withDetail(`Higgsfield 錯誤（HTTP ${res.status}）`, detail), 'HF_ERROR');
  }
  return data;
}

export async function estimate(model: string, input: Record<string, unknown>) {
  const d = await hf(`/estimate/${model}`, { method: 'POST', body: input });
  const usd = d?.usd ?? d?.cost ?? d?.price ?? null;
  return { usd: usd == null ? null : String(usd), raw: d };
}

// 參考圖上傳（官方預簽網址流程：取得 upload_url → PUT → 回傳 public_url 供 image_urls 使用）
export async function upload(dataUrl: string, contentType: string) {
  if (!UPLOAD_TYPES.includes(contentType)) throw new ApiError(422, '只支援 PNG、JPG、WEBP', 'BAD_TYPE');
  const m = /^data:([\w/+.-]+);base64,(.+)$/.exec(dataUrl);
  if (!m || m[1] !== contentType) throw new ApiError(422, '圖片資料格式不正確', 'BAD_DATA');
  const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  if (bytes.length > UPLOAD_MAX) throw new ApiError(422, '圖片超過 8 MB', 'TOO_LARGE');
  const up = await hf('/files/generate-upload-url', { method: 'POST', body: { content_type: contentType } });
  if (!up?.upload_url || !up?.public_url) throw new ApiError(502, 'Higgsfield 沒有回傳上傳網址', 'HF_FORMAT');
  let put: Response;
  try { put = await fetch(up.upload_url, { method: 'PUT', headers: { ...(up.upload_headers || {}), 'Content-Type': contentType }, body: bytes, signal: AbortSignal.timeout(60_000) }); }
  catch { throw new ApiError(504, '上傳到 Higgsfield 逾時，請稍後再試', 'HF_UPLOAD'); }
  if (!put.ok) throw new ApiError(502, `上傳到 Higgsfield 失敗（HTTP ${put.status}）`, 'HF_UPLOAD');
  return String(up.public_url);
}

export async function submit(model: string, input: Record<string, unknown>, idempotencyKey: string) {
  const sub = await hf(`/${model}`, { method: 'POST', body: input, headers: { 'Idempotency-Key': idempotencyKey } });
  if (!sub?.request_id) throw new ApiError(502, 'Higgsfield 沒有回傳 request_id', 'HF_FORMAT');
  return { requestId: String(sub.request_id), status: String(sub.status || 'queued'), expiresAfter: sub.expires_after ?? null };
}

export async function status(requestId: string) {
  const st = await hf(`/requests/${requestId}/status`);
  // deno-lint-ignore no-explicit-any
  const imageUrls: string[] = Array.isArray(st?.images) ? st.images.map((x: any) => x?.url).filter(Boolean) : [];
  return { status: String(st?.status || ''), imageUrls, error: st?.error ?? null, expiresAt: st?.expires_at ?? null };
}

// 官方只允許 queued 時取消（成功 202；已開始處理回 400）
export async function cancel(requestId: string) {
  try { await hf(`/requests/${requestId}/cancel`, { method: 'POST' }); } catch (e) {
    if (e instanceof ApiError && e.code === 'HF_INPUT') throw new ApiError(409, '已開始處理，無法取消', 'CANNOT_CANCEL');
    throw e;
  }
}
