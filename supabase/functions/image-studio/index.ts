// AI 圖像工作室：Higgsfield API 代理
// POST /functions/v1/image-studio   JSON { action, ... }
// action：verify（憑證＋預估）、upload（參考圖上傳）、estimate、submit（送出生成，立即回傳 request_id）、status、cancel、remove_bg（去背，Recraft）、
//         reconcile（補查尚未完成的請求狀態，平台費用頁同步前呼叫）
//
// - 金鑰存在 Supabase Secrets：HF_API_KEY_SECRET（完整金鑰，格式 KEY_ID:KEY_SECRET），只在伺服器端使用，不回傳、不寫入日誌
// - 依官方文件：Authorization: Key <KEY_ID>:<KEY_SECRET>；Base URL https://api.higgsfield.ai
//   預估費用 POST /estimate/{model}（與生成相同參數，回傳 USD）；生成為非同步：送出 → request_id → GET /requests/{id}/status
//   failed、nsfw 不收費；只有 queued 可取消；送出時帶 Idempotency-Key 避免重送造成重複扣費
// - Nano Banana 3：Google 官方 Gemini Interactions API（POST /v1beta/interactions，x-goog-api-key、Api-Revision 2026-05-20），
//   金鑰為 Supabase Secret GEMINI_API_KEY；同步回應 base64 圖片，以 data URL 回傳前端；費用依官方每張圖片 token 換算（不含思考與輸入 token）
// - 使用紀錄：每次生圖、去背寫一筆 image_studio_usage（平台費用自動估算用）；寫入失敗不影響生成，只記錄錯誤名稱
// - 權限：Supabase 服務金鑰（Dashboard 測試用），或具「權限管理」（system.permissions）的系統管理者
// - 開放模型：Muse Image 2.0、Grok Imagine 2.0、Seedream 5.0 Pro、Kling Image 4.0（文字生圖與多參考圖編輯；Kling 另有一次 2–10 張的系列模式）、Recraft V4.1／V4.1 Pro（僅文字生圖）、Nano Banana 3（Gemini API）；生成紀錄、額度、Storage 待資料庫規劃確認後再加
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
// 去背：沿用「AI 圖片向量化」已設定的 Recraft 金鑰（Supabase Secrets：RECRAFT_API_TOKEN）；US$0.01／次，開啟零資料保留
const RECRAFT_TOKEN = Deno.env.get('RECRAFT_API_TOKEN') || '';
const RECRAFT_BG_URL = 'https://external.api.recraft.ai/v1/images/removeBackground';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const GEMINI_REVISION = '2026-05-20';
const GEMINI_PRICE: Record<string, number> = { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 }; // 官方價目：每張輸出圖片（Standard）；前端 src/features/image-studio/models.js 的 GEMINI_PRICE 需同步
const NB_AR = ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '4:5', '5:4', '21:9'];
const clientOpts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, SECRET_KEY, clientOpts);

// 允許的模型與參數（依官方 API reference；只送出文件列出的參數，避免不相容的設定）
type Spec = { label: string; params: Record<string, string[]>; ints?: Record<string, [number, number, boolean]>; images: 'none' | 'optional' | 'required'; maxImages?: number; maxPrompt?: number };
const MUSE_AR = ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '4:5', '5:4', '21:9'];
const SEEDREAM_AR = ['auto', '1:1', '4:3', '16:9', '3:2', '21:9', '3:4', '9:16', '2:3'];
const GROK_AR = ['auto', '1:1', '1:2', '2:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16'];
const KLING_AR = ['auto', '16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9'];
const KLING_RES = ['2k', '4k', '8k'];
const RECRAFT_AR = ['1:1', '2:1', '1:2', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '6:10', '14:10', '10:14', '16:9', '9:16'];
const RECRAFT_FMT = ['jpg', 'png', 'webp'];
const SERIES: Record<string, [number, number, boolean]> = { series_amount: [2, 10, true] }; // [最小, 最大, 必填]
const SPECS: Record<string, Spec> = {
  // Muse Image 2.0：US$0.01／張（1k、2k 同價）
  'meta/muse-image-2.0/text-to-image': { label: 'Muse Image 2.0 文字生圖', params: { resolution: ['1k', '2k'], aspect_ratio: MUSE_AR }, images: 'none' },
  'meta/muse-image-2.0/edit': { label: 'Muse Image 2.0 編輯', params: { resolution: ['1k', '2k'], aspect_ratio: MUSE_AR }, images: 'required', maxImages: 10 },
  // Grok Imagine 2.0：同一個 endpoint 生成與編輯（image_urls 選填，最多 10 張）
  'xai/grok-imagine-image-2.0': { label: 'Grok Imagine 2.0', params: { quality: ['low', 'medium'], resolution: ['1k', '2k'], aspect_ratio: GROK_AR }, images: 'optional', maxImages: 10 },
  // Seedream 5.0 Pro：1k／1.5k US$0.054、2k US$0.108（官方價目）
  'bytedance/seedream/v5.0/pro/text-to-image': { label: 'Seedream 5.0 Pro 文字生圖', params: { resolution: ['1k', '1.5k', '2k'], aspect_ratio: SEEDREAM_AR }, images: 'none' },
  'bytedance/seedream/v5.0/pro/edit': { label: 'Seedream 5.0 Pro 編輯', params: { resolution: ['1k', '1.5k', '2k'], aspect_ratio: SEEDREAM_AR }, images: 'required', maxImages: 10 },
  // Kling Image 4.0：每張 2k US$0.063、4k US$0.094、8k US$0.157；系列模式一次 2–10 張（series_amount × 單價）
  'kling-image/v4.0/text-to-image': { label: 'Kling Image 4.0 文字生圖', params: { resolution: KLING_RES, aspect_ratio: KLING_AR }, images: 'none' },
  'kling-image/v4.0/text-to-image/series': { label: 'Kling Image 4.0 系列生圖', params: { resolution: KLING_RES, aspect_ratio: KLING_AR }, ints: SERIES, images: 'none' },
  'kling-image/v4.0/edit': { label: 'Kling Image 4.0 編輯', params: { resolution: KLING_RES, aspect_ratio: KLING_AR }, images: 'required', maxImages: 10 },
  'kling-image/v4.0/edit/series': { label: 'Kling Image 4.0 系列編輯', params: { resolution: KLING_RES, aspect_ratio: KLING_AR }, ints: SERIES, images: 'required', maxImages: 10 },
  // Recraft V4.1：只有文字生圖（不接受參考圖）；標準 1k、Pro 2k；官方未公布固定價，以 Estimate 為準
  'recraft/v4.1/text-to-image': { label: 'Recraft V4.1', params: { resolution: ['1k'], aspect_ratio: RECRAFT_AR, output_format: RECRAFT_FMT }, images: 'none' },
  'recraft/v4.1/pro/text-to-image': { label: 'Recraft V4.1 Pro', params: { resolution: ['2k'], aspect_ratio: RECRAFT_AR, output_format: RECRAFT_FMT }, images: 'none' },
  // Nano Banana 3（Google Gemini API）：參考圖選填；8K 與 high 思考可能超過 Edge Function 時限，暫不開放
  'google/gemini-nano-banana-3': { label: 'Nano Banana 3', params: { image_size: ['1K', '2K', '4K'], aspect_ratio: NB_AR, background: ['auto', 'transparent', 'opaque'], thinking_level: ['minimal', 'medium'] }, images: 'optional', maxImages: 10 },
};
const isGoogle = (model: string) => model.startsWith('google/');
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
  for (const [k, [min, max, required]] of Object.entries(spec.ints ?? {})) {
    if (i[k] === undefined || i[k] === null || i[k] === '') { if (required) throw new ApiError(422, `${spec.label} 需要 ${k}`, 'BAD_PARAM'); continue; }
    const v = Number(i[k]);
    if (!Number.isInteger(v) || v < min || v > max) throw new ApiError(422, `${spec.label} 的 ${k} 需為 ${min}–${max} 的整數`, 'BAD_PARAM');
    out[k] = v;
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

// ── 使用紀錄（image_studio_usage）：失敗不擋生成 ──
const TERMINAL = ['completed', 'failed', 'nsfw', 'canceled'];
async function logUsage(row: Record<string, unknown>) {
  const { error } = await admin.from('image_studio_usage').insert(row);
  if (error) console.error('image-studio usage insert failed', error.code);
}
async function updateUsage(requestId: string, status: string, error?: unknown) {
  if (!status) return;
  const patch: Record<string, unknown> = { status };
  if (TERMINAL.includes(status)) patch.finished_at = new Date().toISOString();
  if (error) patch.error = String(typeof error === 'string' ? error : JSON.stringify(error)).slice(0, 300);
  const { error: e } = await admin.from('image_studio_usage').update(patch).eq('request_id', requestId).neq('status', status);
  if (e) console.error('image-studio usage update failed', e.code);
}

// ── Nano Banana 3（Gemini Interactions API） ──
function geminiKey() {
  const key = (Deno.env.get('GEMINI_API_KEY') || '').trim();
  if (!key) throw new ApiError(503, '尚未設定 Gemini 金鑰（Supabase Secrets：GEMINI_API_KEY）', 'NOT_CONFIGURED');
  return key;
}
// 參考圖：Higgsfield 上傳後的 https 網址，由伺服器下載後以 base64 傳給 Gemini（合計 18 MB 以內）
// 防止被用來存取內部服務：只接受網域名稱（不接受 IP、localhost、內部網域），且不跟隨轉址
const isPublicHost = (host: string) => !!host && !host.startsWith('[') && !/^\d+(\.\d+){3}$/.test(host) && host.includes('.')
  && !/(^|\.)(localhost|local|internal|localdomain)$/i.test(host);
async function fetchRefImages(urls: string[]) {
  const out: { type: string; mime_type: string; data: string }[] = [];
  let total = 0;
  for (const u of urls) {
    if (!isPublicHost(new URL(u).hostname)) throw new ApiError(422, '參考圖網址不正確', 'BAD_IMAGES');
    let res: Response;
    try { res = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(30_000) }); } catch { throw new ApiError(422, '無法下載參考圖（逾時或網址轉址）', 'REF_FETCH'); }
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!res.ok || !['image/png', 'image/jpeg', 'image/webp'].includes(type)) throw new ApiError(422, '參考圖無法讀取（需為 PNG、JPG、WEBP）', 'REF_FETCH');
    const buf = new Uint8Array(await res.arrayBuffer());
    total += buf.length;
    if (total > 18 * 1024 * 1024) throw new ApiError(422, '參考圖合計超過 18 MB，請減少張數', 'REF_TOO_LARGE');
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    out.push({ type: 'image', mime_type: type, data: btoa(bin) });
  }
  return out;
}
async function geminiGenerate(input: Record<string, unknown>) {
  const refs = await fetchRefImages((input.image_urls as string[]) || []);
  const responseFormat: Record<string, unknown> = { type: 'image', mime_type: 'image/png' };
  if (input.aspect_ratio) responseFormat.aspect_ratio = input.aspect_ratio;
  if (input.image_size) responseFormat.image_size = input.image_size;
  if (input.background) responseFormat.background = input.background;
  const body: Record<string, unknown> = { model: 'gemini-nano-banana-3', input: [{ type: 'text', text: input.prompt }, ...refs], response_format: responseFormat };
  if (input.thinking_level) body.generation_config = { thinking_level: input.thinking_level };
  let res: Response;
  try {
    res = await fetch(GEMINI_URL, {
      method: 'POST', headers: { 'x-goog-api-key': geminiKey(), 'Content-Type': 'application/json', 'Api-Revision': GEMINI_REVISION },
      body: JSON.stringify(body), signal: AbortSignal.timeout(140_000),
    });
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(504, 'Gemini 回應逾時（可改用較低解析度或「快速」思考程度）', 'GEMINI_TIMEOUT');
  }
  const text = await res.text();
  let data: any = null; try { data = JSON.parse(text); } catch { data = null; }
  if (!res.ok) {
    const detail = String(data?.error?.message ?? '').slice(0, 200);
    if (res.status === 401 || res.status === 403) throw new ApiError(502, `Gemini 金鑰無效或沒有權限（HTTP ${res.status}）${detail ? `：${detail}` : ''}`, 'GEMINI_AUTH');
    if (res.status === 429) throw new ApiError(503, `Gemini 額度不足或請求過於頻繁${detail ? `：${detail}` : ''}`, 'GEMINI_RATE_LIMIT');
    if (res.status === 400) throw new ApiError(422, `參數不正確或內容不符規範${detail ? `：${detail}` : ''}`, 'GEMINI_INPUT');
    throw new ApiError(502, `Gemini 錯誤（HTTP ${res.status}）${detail ? `：${detail}` : ''}`, 'GEMINI_ERROR');
  }
  const images: string[] = [];
  for (const step of data?.steps ?? []) {
    if (step?.type !== 'model_output') continue;
    for (const c of step.content ?? []) if (c?.type === 'image' && typeof c.data === 'string') images.push(`data:${c.mime_type || 'image/png'};base64,${c.data}`);
  }
  return { images, interactionId: typeof data?.id === 'string' ? data.id : null };
}

const estimate = async (model: string, input: Record<string, unknown>) => {
  if (isGoogle(model)) return { usd: String(GEMINI_PRICE[String(input.image_size || '1K')] ?? GEMINI_PRICE['1K']), raw: { source: 'Google 官方價目（每張輸出圖片，不含思考與輸入 token）' } };
  const d = await hf(`/estimate/${model}`, { method: 'POST', body: input });
  const usd = d?.usd ?? d?.cost ?? d?.price ?? null;
  return { usd: usd == null ? null : String(usd), raw: d };
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    if (req.method !== 'POST') throw new ApiError(405, '只接受 POST', 'METHOD');
    const who = await authorize(req);
    const userId = (who as { userId?: string }).userId ?? null;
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
      if (isGoogle(model)) {
        const usd = Number((await estimate(model, input)).usd);
        // 失敗不計輸出圖片費用（Google 仍可能收少量思考與輸入 token，未列入估算）
        const logGoogle = (status: 'completed' | 'failed', images: number, error?: string) => logUsage({ user_id: userId, kind: 'generate', provider: 'google', model, images,
          est_usd: status === 'completed' ? usd * images : 0, status, error: error?.slice(0, 300), finished_at: new Date().toISOString() });
        let out;
        try { out = await geminiGenerate(input); } catch (e) { await logGoogle('failed', 1, (e as Error).message); throw e; }
        if (!out.images.length) {
          await logGoogle('failed', 1, '沒有回傳圖片');
          throw new ApiError(502, 'Gemini 沒有回傳圖片（可能內容不符規範），請調整提示詞', 'GEMINI_NO_IMAGE');
        }
        await logGoogle('completed', out.images.length);
        return json(200, { ok: true, requestId: null, status: 'completed', imageUrls: out.images, usd: String(usd * out.images.length) });
      }
      // 送出前先取得官方預估金額（不收費），作為平台費用的估算依據
      const est = await estimate(model, input).catch(() => ({ usd: null }));
      const sub = await hf(`/${model}`, { method: 'POST', body: input, headers: { 'Idempotency-Key': idem } });
      if (!sub?.request_id) throw new ApiError(502, 'Higgsfield 沒有回傳 request_id', 'HF_FORMAT');
      const usdNum = est.usd == null ? null : Number(est.usd);
      await logUsage({ user_id: userId, kind: 'generate', provider: 'higgsfield', model, request_id: String(sub.request_id), images: Number(input.series_amount) || 1,
        est_usd: Number.isFinite(usdNum) ? usdNum : null, status: TERMINAL.includes(sub.status) || sub.status === 'in_progress' ? sub.status : 'queued' });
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
      await updateUsage(id, 'canceled');
      return json(200, { ok: true, requestId: id, status: 'canceled' });
    }

    // 去背（Recraft Remove Background）：輸入為生成結果的 https 網址或使用者上傳圖片的 data URL；回傳透明 PNG（data URL，不經第三方暫存網址）
    if (action === 'remove_bg') {
      if (!RECRAFT_TOKEN) throw new ApiError(503, '去背尚未設定（缺少 Recraft API 金鑰），請聯絡系統管理員', 'NOT_CONFIGURED');
      const imageUrl = String(body.imageUrl || '');
      const dataUrl = String(body.dataUrl || '');
      let source = '';
      if (imageUrl) { if (!/^https:\/\/[^\s]+$/.test(imageUrl) || imageUrl.length > 2000) throw new ApiError(422, '圖片網址不正確', 'BAD_IMAGE'); source = imageUrl; }
      else if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
        if (dataUrl.length > 20 * 1024 * 1024 * 1.37) throw new ApiError(422, '圖片超過 20 MB', 'TOO_LARGE');
        source = dataUrl;
      } else throw new ApiError(422, '沒有收到圖片', 'NO_IMAGE');
      let res: Response;
      try {
        res = await fetch(RECRAFT_BG_URL, {
          method: 'POST', headers: { Authorization: `Bearer ${RECRAFT_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ image_url: source, image_format: 'png', response_format: 'b64_json', zdr: true }), signal: AbortSignal.timeout(90_000),
        });
      } catch { throw new ApiError(504, 'Recraft 回應逾時，請稍後再試', 'RECRAFT_NETWORK'); }
      const text = await res.text();
      if (!res.ok) {
        const t = text.slice(0, 200);
        if (res.status === 401 || res.status === 403) throw new ApiError(502, 'Recraft API 金鑰無效，請聯絡系統管理員', 'RECRAFT_AUTH');
        if (res.status === 402 || /balance|credit|insufficient/i.test(t)) throw new ApiError(502, 'Recraft 帳戶餘額不足，請聯絡系統管理員', 'RECRAFT_BALANCE');
        if (res.status === 429) throw new ApiError(503, 'Recraft 服務忙碌中，請稍後再試', 'RECRAFT_BUSY');
        if (res.status === 400 || res.status === 422) throw new ApiError(422, `無法處理這張圖片（邊長需 256–4096 px、1,600 萬像素以內）${t ? `：${t}` : ''}`, 'RECRAFT_INPUT');
        throw new ApiError(502, `Recraft 服務暫時無法使用（HTTP ${res.status}）`, 'RECRAFT_ERROR');
      }
      let out: any = null; try { out = JSON.parse(text); } catch { out = null; }
      const b64 = out?.image?.b64_json;
      if (typeof b64 !== 'string' || !b64) throw new ApiError(502, 'Recraft 回傳格式不正確', 'RECRAFT_FORMAT');
      await logUsage({ user_id: userId, kind: 'remove_bg', provider: 'recraft', model: 'recraft/remove-background', images: 1, est_usd: 0.01, status: 'completed', finished_at: new Date().toISOString() });
      return json(200, { ok: true, dataUrl: `data:image/png;base64,${b64}`, credits: out.credits ?? null, usd: '0.01' });
    }

    if (action === 'status') {
      const id = String(body.requestId || '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError(422, 'requestId 格式不正確', 'BAD_ID');
      const st = await hf(`/requests/${id}/status`);
      await updateUsage(id, String(st?.status || ''), st?.error);
      return json(200, { ok: st?.status === 'completed', requestId: id, status: st?.status, imageUrl: st?.images?.[0]?.url ?? null, imageUrls: Array.isArray(st?.images) ? st.images.map((x: any) => x?.url).filter(Boolean) : [], error: st?.error ?? null, expiresAt: st?.expires_at ?? null });
    }

    // 補查：使用者離開頁面時請求可能停在 queued／in_progress；查 30 秒前、7 天內（Higgsfield 保留期）的未完成請求，每次最多 20 筆
    if (action === 'reconcile') {
      const now = Date.now();
      const { data: rows, error } = await admin.from('image_studio_usage').select('request_id')
        .in('status', ['queued', 'in_progress']).not('request_id', 'is', null)
        .lt('created_at', new Date(now - 30_000).toISOString()).gt('created_at', new Date(now - 7 * 864e5).toISOString())
        .order('created_at').limit(20);
      if (error) throw new ApiError(500, '讀取使用紀錄失敗', 'DB_ERROR');
      let updated = 0;
      for (const r of rows ?? []) {
        try { const st = await hf(`/requests/${r.request_id}/status`); if (st?.status) { await updateUsage(r.request_id, String(st.status), st.error); updated++; } }
        catch { /* 單筆查詢失敗，下次再查 */ }
      }
      return json(200, { ok: true, checked: rows?.length ?? 0, updated });
    }

    throw new ApiError(400, '不支援的 action（verify、upload、estimate、submit、status、cancel、remove_bg、reconcile）', 'BAD_ACTION');
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError(500, '伺服器錯誤，請稍後再試', 'INTERNAL');
    if (!(e instanceof ApiError)) console.error('image-studio internal error', (e as Error)?.name);
    return json(err.status, { ok: false, error: { message: err.message, code: err.code } });
  }
});
