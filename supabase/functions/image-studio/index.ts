// AI 圖像工作室：Higgsfield API 代理
// POST /functions/v1/image-studio   JSON { action, ... }
// action：verify（憑證＋預估）、upload（參考圖上傳）、estimate、submit（送出生成，立即回傳 request_id）、status、cancel
//
// - 金鑰存在 Supabase Secrets：HF_API_KEY_SECRET（完整金鑰，格式 KEY_ID:KEY_SECRET），只在伺服器端使用，不回傳、不寫入日誌
// - 依官方文件：Authorization: Key <KEY_ID>:<KEY_SECRET>；Base URL https://api.higgsfield.ai
//   預估費用 POST /estimate/{model}（與生成相同參數，回傳 USD）；生成為非同步：送出 → request_id → GET /requests/{id}/status
//   failed、nsfw 不收費；只有 queued 可取消；送出時帶 Idempotency-Key 避免重送造成重複扣費
// - 權限：Supabase 服務金鑰（Dashboard 測試用），或具「權限管理」（system.permissions）的系統管理者
// - 開放模型：Muse Image 2.0、Grok Imagine 2.0、Seedream 5.0 Pro（文字生圖與多參考圖編輯）；生成紀錄、額度、Storage 待資料庫規劃確認後再加
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const envKey = (json: string, legacy: string) => {
  try { const k = JSON.parse(Deno.env.get(json) ?? '{}').default; if (k) return k as string; } catch { /* 使用舊金鑰 */ }
  return Deno.env.get(legacy) || '';
};
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SECRET_KEY = envKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
const LEGACY_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const PUBLISHABLE_KEY = envKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
const HF_BASE = 'https://api.higgsfield.ai';
const clientOpts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, SECRET_KEY, clientOpts);

// 允許的模型與參數（依官方 API reference；只送出文件列出的參數，避免不相容的設定）
type Spec = { label: string; params: Record<string, string[]>; images: 'none' | 'optional' | 'required'; maxImages?: number };
const MUSE_AR = ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '4:5', '5:4', '21:9'];
const SEEDREAM_AR = ['auto', '1:1', '4:3', '16:9', '3:2', '21:9', '3:4', '9:16', '2:3'];
const GROK_AR = ['auto', '1:1', '1:2', '2:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16'];
const SPECS: Record<string, Spec> = {
  // Muse Image 2.0：US$0.01／張（1k、2k 同價）
  'meta/muse-image-2.0/text-to-image': { label: 'Muse Image 2.0 文字生圖', params: { resolution: ['1k', '2k'], aspect_ratio: MUSE_AR }, images: 'none' },
  'meta/muse-image-2.0/edit': { label: 'Muse Image 2.0 編輯', params: { resolution: ['1k', '2k'], aspect_ratio: MUSE_AR }, images: 'required', maxImages: 10 },
  // Grok Imagine 2.0：同一個 endpoint 生成與編輯（image_urls 選填，最多 10 張）
  'xai/grok-imagine-image-2.0': { label: 'Grok Imagine 2.0', params: { quality: ['low', 'medium'], resolution: ['1k', '2k'], aspect_ratio: GROK_AR }, images: 'optional', maxImages: 10 },
  // Seedream 5.0 Pro：1k／1.5k US$0.054、2k US$0.108（官方價目）
  'bytedance/seedream/v5.0/pro/text-to-image': { label: 'Seedream 5.0 Pro 文字生圖', params: { resolution: ['1k', '1.5k', '2k'], aspect_ratio: SEEDREAM_AR }, images: 'none' },
  'bytedance/seedream/v5.0/pro/edit': { label: 'Seedream 5.0 Pro 編輯', params: { resolution: ['1k', '1.5k', '2k'], aspect_ratio: SEEDREAM_AR }, images: 'required', maxImages: 10 },
};
function validateInput(model: string, i: Record<string, unknown>) {
  const spec = SPECS[model];
  if (!spec) throw new ApiError(422, '不支援的模型', 'BAD_MODEL');
  const prompt = String(i.prompt ?? '').trim();
  if (!prompt || prompt.length > 4000) throw new ApiError(422, '提示詞需為 1–4000 字', 'BAD_PROMPT');
  const out: Record<string, unknown> = { prompt };
  for (const [k, allowed] of Object.entries(spec.params)) {
    if (i[k] === undefined || i[k] === null || i[k] === '') continue; // 未指定時使用模型預設值
    if (!allowed.includes(String(i[k]))) throw new ApiError(422, `${spec.label} 不支援 ${k}=${String(i[k])}`, 'BAD_PARAM');
    out[k] = String(i[k]);
  }
  const urls = Array.isArray(i.image_urls) ? i.image_urls.map(String) : [];
  if (spec.images === 'none' && urls.length) throw new ApiError(422, `${spec.label} 不接受參考圖`, 'BAD_IMAGES');
  if (spec.images === 'required' && urls.length < 1) throw new ApiError(422, '請至少提供 1 張參考圖', 'BAD_IMAGES');
  if (urls.length > (spec.maxImages ?? 0)) throw new ApiError(422, `參考圖最多 ${spec.maxImages} 張`, 'BAD_IMAGES');
  if (!urls.every((u) => /^https:\/\/[^\s]+$/.test(u) && u.length < 2000)) throw new ApiError(422, '參考圖網址不正確', 'BAD_IMAGES');
  if (urls.length) out.image_urls = urls;
  return out;
}
const UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const UPLOAD_MAX = 8 * 1024 * 1024;
const TEST_INPUT = { prompt: 'A cute orange fox mascot with a green scarf, flat illustration, white background', resolution: '1k', aspect_ratio: '1:1' };

class ApiError extends Error {
  constructor(public status: number, message: string, public code = 'ERROR') { super(message); }
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

function hfAuth() {
  const key = (Deno.env.get('HF_API_KEY_SECRET') || '').trim();
  if (!key) throw new ApiError(503, '尚未設定 Higgsfield 金鑰（Supabase Secrets：HF_API_KEY_SECRET）', 'NOT_CONFIGURED');
  if (!/^[^:\s]+:[^:\s]+$/.test(key)) throw new ApiError(503, 'HF_API_KEY_SECRET 格式不正確：應為 KEY_ID:KEY_SECRET（中間以冒號分隔）', 'BAD_KEY_FORMAT');
  return `Key ${key}`;
}

// 呼叫 Higgsfield；錯誤訊息只帶狀態碼與對方回傳的錯誤說明（不含任何標頭或金鑰）
async function hf(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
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
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const detail = String(data?.detail ?? data?.error ?? data?.message ?? text ?? '').slice(0, 200);
    if (res.status === 401) throw new ApiError(502, `Higgsfield 憑證無效（HTTP 401）${detail ? `：${detail}` : ''}`, 'HF_AUTH');
    if (res.status === 402 || res.status === 403) throw new ApiError(502, `Higgsfield 餘額不足或沒有權限（HTTP ${res.status}）${detail ? `：${detail}` : ''}`, 'HF_FORBIDDEN');
    if ([404, 423, 503].includes(res.status)) throw new ApiError(502, `這個模型目前無法使用（HTTP ${res.status}）${detail ? `：${detail}` : ''}`, 'HF_MODEL_UNAVAILABLE');
    if (res.status === 422 || res.status === 400) throw new ApiError(422, `參數不正確（HTTP ${res.status}）${detail ? `：${detail}` : ''}`, 'HF_INPUT');
    if (res.status === 429) throw new ApiError(503, 'Higgsfield 請求過於頻繁，請稍後再試', 'HF_RATE_LIMIT');
    throw new ApiError(502, `Higgsfield 錯誤（HTTP ${res.status}）${detail ? `：${detail}` : ''}`, 'HF_ERROR');
  }
  return data;
}

// 服務金鑰：只接受與本專案伺服器端金鑰完全相同的值（Authorization: Bearer 或 apikey 標頭皆可）
// Dashboard 的 Test 使用新版 API 金鑰（sb_secret_…）時放在 apikey 標頭、且不是 JWT，因此不能只看 Authorization
const allSecretKeys = () => { try { return Object.values(JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')).map(String); } catch { return []; } };
const SERVICE_KEYS = [SECRET_KEY, LEGACY_SERVICE_KEY, ...allSecretKeys()].filter((k) => k && k.length >= 20);
const isServiceKey = (v: string) => !!v && SERVICE_KEYS.some((k) => k === v);

async function authorize(req: Request) {
  const bearer = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim() || '';
  const apikey = req.headers.get('apikey')?.trim() || '';
  if (isServiceKey(bearer) || isServiceKey(apikey)) return { by: 'service' };
  const token = bearer;
  if (!token) throw new ApiError(401, `請先登入（未收到 Authorization 標頭${apikey ? '；apikey 不是本專案的服務金鑰' : ''}）`, 'NOT_LOGGED_IN');
  const { data: auth, error } = await admin.auth.getUser(token);
  if (error || !auth.user) throw new ApiError(401, '登入已失效，請重新登入', 'SESSION_EXPIRED');
  const asUser = createClient(SUPABASE_URL, PUBLISHABLE_KEY, { ...clientOpts, global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: ok, error: permErr } = await asUser.rpc('has_perm', { p_key: 'system.permissions' });
  if (permErr || ok !== true) throw new ApiError(403, '目前只開放系統管理者測試 Higgsfield 串接', 'FORBIDDEN');
  return { by: 'user', userId: auth.user.id };
}

const estimate = async (model: string, input: Record<string, unknown>) => {
  const d = await hf(`/estimate/${model}`, { method: 'POST', body: input });
  const usd = d?.usd ?? d?.cost ?? d?.price ?? null;
  return { usd: usd == null ? null : String(usd), raw: d };
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    if (req.method !== 'POST') throw new ApiError(405, '只接受 POST', 'METHOD');
    await authorize(req);
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || 'verify');

    // 1. 驗證憑證＋費用預估（不產生圖片）
    if (action === 'verify') {
      const model = 'meta/muse-image-2.0/text-to-image';
      const est = await estimate(model, TEST_INPUT);
      return json(200, { ok: true, credentials: 'valid', model, input: TEST_INPUT, estimate: est });
    }

    if (action === 'estimate') {
      const model = String(body.model || '');
      const input = validateInput(model, body.input || {});
      return json(200, { ok: true, model, input, estimate: await estimate(model, input) });
    }

    // 參考圖上傳（官方預簽網址流程：取得 upload_url → PUT → 回傳 public_url 供 image_urls 使用）
    if (action === 'upload') {
      const contentType = String(body.contentType || '');
      if (!UPLOAD_TYPES.includes(contentType)) throw new ApiError(422, '只支援 PNG、JPG、WEBP', 'BAD_TYPE');
      const m = /^data:([\w/+.-]+);base64,(.+)$/.exec(String(body.dataUrl || ''));
      if (!m || m[1] !== contentType) throw new ApiError(422, '圖片資料格式不正確', 'BAD_DATA');
      const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      if (bytes.length > UPLOAD_MAX) throw new ApiError(422, '圖片超過 8 MB', 'TOO_LARGE');
      const up = await hf('/files/generate-upload-url', { method: 'POST', body: { content_type: contentType } });
      if (!up?.upload_url || !up?.public_url) throw new ApiError(502, 'Higgsfield 沒有回傳上傳網址', 'HF_FORMAT');
      let put: Response;
      try { put = await fetch(up.upload_url, { method: 'PUT', headers: { ...(up.upload_headers || {}), 'Content-Type': contentType }, body: bytes, signal: AbortSignal.timeout(60_000) }); }
      catch { throw new ApiError(504, '上傳到 Higgsfield 逾時，請稍後再試', 'HF_UPLOAD'); }
      if (!put.ok) throw new ApiError(502, `上傳到 Higgsfield 失敗（HTTP ${put.status}）`, 'HF_UPLOAD');
      return json(200, { ok: true, url: up.public_url });
    }

    // 送出生成：帶 Idempotency-Key（前端每次按下產生一個），重送不會重複建立請求；立即回傳，前端以 status 查詢進度
    if (action === 'submit') {
      const model = String(body.model || '');
      const input = validateInput(model, body.input || {});
      const idem = String(body.idempotencyKey || '');
      if (!/^[\w-]{8,64}$/.test(idem)) throw new ApiError(422, '缺少 idempotencyKey', 'BAD_IDEMPOTENCY');
      const sub = await hf(`/${model}`, { method: 'POST', body: input, headers: { 'Idempotency-Key': idem } });
      if (!sub?.request_id) throw new ApiError(502, 'Higgsfield 沒有回傳 request_id', 'HF_FORMAT');
      return json(200, { ok: true, requestId: sub.request_id, status: sub.status || 'queued', expiresAfter: sub.expires_after ?? null });
    }

    // 取消：官方只允許 queued 時取消（成功 202；已開始處理回 400）
    if (action === 'cancel') {
      const id = String(body.requestId || '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError(422, 'requestId 格式不正確', 'BAD_ID');
      try { await hf(`/requests/${id}/cancel`, { method: 'POST' }); } catch (e) {
        if (e instanceof ApiError && e.code === 'HF_INPUT') throw new ApiError(409, '已開始處理，無法取消', 'CANNOT_CANCEL');
        throw e;
      }
      return json(200, { ok: true, requestId: id, status: 'canceled' });
    }

    if (action === 'status') {
      const id = String(body.requestId || '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError(422, 'requestId 格式不正確', 'BAD_ID');
      const st = await hf(`/requests/${id}/status`);
      return json(200, { ok: st?.status === 'completed', requestId: id, status: st?.status, imageUrl: st?.images?.[0]?.url ?? null, error: st?.error ?? null, expiresAt: st?.expires_at ?? null });
    }

    throw new ApiError(400, '不支援的 action（verify、upload、estimate、submit、status、cancel）', 'BAD_ACTION');
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError(500, '伺服器錯誤，請稍後再試', 'INTERNAL');
    if (!(e instanceof ApiError)) console.error('image-studio internal error', (e as Error)?.name);
    return json(err.status, { ok: false, error: { message: err.message, code: err.code } });
  }
});
