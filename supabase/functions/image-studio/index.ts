// AI 圖像工作室：生圖服務代理（Higgsfield、Google Gemini、Recraft）
// POST /functions/v1/image-studio   JSON { action, ... }
// action：verify（憑證＋預估）、upload（參考圖上傳）、estimate、submit（送出生成）、status、cancel、remove_bg（去背）、
//         reconcile（補查尚未完成的請求狀態，平台費用頁同步前呼叫）、history／pin／delete（生成紀錄）、
//         layers_create（圖層拆分，Nano Banana 3）、layers（某張原圖已拆好的圖層）
//
// 檔案結構：
//   lib/http.ts        CORS、錯誤類別、JSON 回應
//   lib/supabase.ts    Supabase 連線、權限（服務金鑰或系統管理者）
//   lib/specs.ts       允許的模型與參數、輸入驗證（新增模型從這裡開始）
//   lib/usage.ts       使用紀錄 image_studio_usage（平台費用估算用）
//   lib/history.ts     生成紀錄：成果存進 Storage（bucket image-studio）＋ image_studio_images，30 天後自動清除
//   providers/*.ts     各家服務（higgsfield、gemini、recraft）
// 金鑰都在 Supabase Secrets（HF_API_KEY_SECRET、GEMINI_API_KEY、RECRAFT_API_TOKEN），只在伺服器端使用，不回傳、不寫入日誌
import { ApiError, CORS, json } from './lib/http.ts';
import { admin, authorize } from './lib/supabase.ts';
import * as chars from './lib/characters.ts';
import { isGoogle, SPECS, validateInput, validateLayerInput } from './lib/specs.ts';
import { pendingRequestIds, TERMINAL, updateUsage } from './lib/usage.ts';
import * as limits from './lib/limits.ts';
import * as wallet from './lib/wallet.ts';
import { BUCKET, signUrls, cleanupExpired, decodeDataUrl, deleteImage, downloadImage, findCachedUsage, findLayerRun, renameLayer, KEEP_DAYS, listHistory, listLayers, ownImage, saveHiggsfieldResult, saveImages, setPinned, sha256Hex, storageReport, storedInput } from './lib/history.ts';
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
const estimate = (model: string, input: Record<string, unknown>, cfg: limits.Limits) =>
  (isGoogle(model) ? Promise.resolve(gemini.estimate(limits.googleImageUsd(cfg, input.image_size))) : higgsfield.estimate(model, input));
const now = () => new Date().toISOString();
const modeOf = (v: unknown) => (v === 'character' || v === 'text' ? v : null);
const needUser = (userId: string | null) => { if (!userId) throw new ApiError(403, '生成紀錄需要以使用者身分登入', 'NEED_USER'); return userId; };
const UUID = /^[0-9a-f-]{36}$/i;

// 送出前：預留額度（張數上限）＋預扣 AI 點數；點數不足時把剛建立的使用紀錄標成失敗後擋下（不呼叫 AI）
async function reserveAndHold(userId: string | null, images: number, usd: number | null, row: Record<string, unknown>) {
  const r = await limits.reserve(userId, images, usd, row);
  try { await wallet.hold(userId, r.id, usd); } catch (e) {
    await limits.finish(r.id, { status: 'failed', est_usd: 0, error: (e as Error).message.slice(0, 300), finished_at: now() });
    throw e;
  }
  return r;
}
// 失敗：使用紀錄記為失敗（金額 0）並全額退回預扣的點數
async function fail(id: string | null, patch: Record<string, unknown>) {
  await limits.finish(id, { ...patch, status: 'failed', est_usd: 0 });
  await wallet.release(id);
}

// 送出前：先在資料庫預留額度（超過上限或預算直接擋下），取得使用紀錄 id，完成後回寫實際結果
type SubmitCtx = { mode: string | null; userId: string | null; characterId: string | null; cfg: limits.Limits; paramsHash: string | null };
const usageInput = (input: Record<string, unknown>, characterId: string | null) => ({ ...storedInput(input), ...(characterId ? { character_id: characterId } : {}) });
const elapsed = (t0: number) => Math.round(performance.now() - t0);
// Gemini：只重試 429（請求未被處理、不會收費）；其他錯誤可能已生成並計費，不重試
const geminiRetryable = (e: unknown) => e instanceof ApiError && e.code === 'GEMINI_RATE_LIMIT';
// Higgsfield 送出帶冪等鍵，同一個鍵重送不會重複建立：網路逾時與 5xx／429 可重試；參數錯誤、額度不足不重試
const hfRetryable = (e: unknown) => e instanceof ApiError && ['HF_NETWORK', 'HF_BUSY', 'HF_ERROR', 'HF_RATE_LIMIT'].includes(String(e.code));

// Nano Banana 3：同步生成；失敗不計輸出圖片費用（Google 仍可能收少量思考與輸入 token，記在實際 token）
async function submitGoogle(model: string, input: Record<string, unknown>, ctx: SubmitCtx) {
  const { mode, userId, characterId, cfg } = ctx;
  const unit = limits.googleImageUsd(cfg, input.image_size);
  const res = await reserveAndHold(userId, 1, unit, { kind: 'generate', provider: 'google', model, images: 1, input: usageInput(input, characterId), mode, params_hash: ctx.paramsHash });
  const t0 = performance.now();
  let out; let retries = 0;
  try { ({ value: out, retries } = await limits.withRetry(() => gemini.generate(input), geminiRetryable, cfg.retry)); } catch (e) {
    await fail(res.id, { error: (e as Error).message.slice(0, 300), finished_at: now(), duration_ms: elapsed(t0) });
    throw e;
  }
  const tokens = limits.tokenUsage(out.usage);
  const base = { finished_at: now(), duration_ms: elapsed(t0), retries, input_tokens: tokens?.input ?? null, output_tokens: tokens?.output ?? null };
  if (!out.images.length) {
    await fail(res.id, { ...base, error: '沒有回傳圖片' });
    throw new ApiError(502, 'Gemini 沒有回傳圖片（可能內容不符規範），請調整提示詞', 'GEMINI_NO_IMAGE');
  }
  const images = Math.min(out.images.length, 10);
  const usd = unit == null ? null : unit * images;
  await limits.finish(res.id, { ...base, status: 'completed', images, est_usd: usd, cost_source: 'estimate' });
  const charged = await wallet.settle(res.id, usd);
  // 存進生成紀錄：成功時只回傳簽名網址（不再傳一次 base64）；失敗時回傳原圖 data URL
  const blobs = out.images.map(decodeDataUrl).filter((b) => !!b) as { bytes: Uint8Array; mime: string }[];
  const saved = await saveImages({ userId, usageId: res.id, kind: 'generate', provider: 'google', model, mode, input: storedInput(input), characterId }, blobs);
  const ok = saved.length === out.images.length;
  return { ok: true, requestId: null, status: 'completed', imageUrls: ok ? saved.map((x) => x.url) : out.images, images: ok ? saved : [], usd: usd == null ? null : String(usd), warn: res.warn, tokens, wallet: charged };
}

// Higgsfield：非同步；送出前先取得官方預估金額（不收費）作為額度預留與平台費用的估算依據
async function submitHiggsfield(model: string, input: Record<string, unknown>, idem: string, ctx: SubmitCtx) {
  const { mode, userId, characterId, cfg } = ctx;
  const est = await limits.withRetry(() => higgsfield.estimate(model, input), hfRetryable, cfg.retry).then((r) => r.value).catch(() => ({ usd: null }));
  const usdNum = est.usd == null ? null : Number(est.usd);
  const usd = Number.isFinite(usdNum) ? usdNum : null;
  const images = Number(input.series_amount) || 1;
  const res = await reserveAndHold(userId, images, usd, { kind: 'generate', provider: 'higgsfield', model, images, input: usageInput(input, characterId), mode, params_hash: ctx.paramsHash });
  let sub; let retries = 0;
  try { ({ value: sub, retries } = await limits.withRetry(() => higgsfield.submit(model, input, idem), hfRetryable, cfg.retry)); } catch (e) {
    await fail(res.id, { error: (e as Error).message.slice(0, 300), finished_at: now(), retries });
    throw e;
  }
  await limits.finish(res.id, { request_id: sub.requestId, retries, status: TERMINAL.includes(sub.status) || sub.status === 'in_progress' ? sub.status : 'queued' });
  return { ok: true, requestId: sub.requestId, status: sub.status, expiresAfter: sub.expiresAfter, usd: usd == null ? null : String(usd), warn: res.warn };
}

// 查詢未完成請求的最新狀態；完成的存進生成紀錄（單筆失敗下次再查）
async function refreshPending(ids: string[]) {
  let updated = 0;
  await Promise.all(ids.map(async (id) => {
    try {
      const st = await higgsfield.status(id);
      if (st.status) { await updateUsage(id, st.status, st.error); updated++; }
      if (st.status === 'completed') await saveHiggsfieldResult(id, st.imageUrls);
    } catch { /* 下次再查 */ }
  }));
  return updated;
}

// 原圖：生成紀錄的簽名網址、Higgsfield 網址或上傳的 data URL
async function readSource(body: Record<string, unknown>) {
  const imageUrl = String(body.imageUrl || '');
  const source = imageUrl ? await downloadImage(imageUrl) : decodeDataUrl(String(body.dataUrl || ''));
  if (!source) throw new ApiError(422, '無法讀取原圖（需為 PNG、JPG、WEBP 的網址或上傳圖片，25 MB 以內）', 'BAD_IMAGE');
  if (source.bytes.length > 18 * 1024 * 1024) throw new ApiError(422, '原圖超過 18 MB', 'TOO_LARGE');
  return source;
}

// AI 分析完成：依實際 token × 設定單價記錄（費用來源＝實際 token）；結果存進 input.result 供快取
// deno-lint-ignore no-explicit-any
async function finishAnalysis(id: string | null, cfg: limits.Limits, usage: any, t0: number, input: Record<string, unknown>) {
  const tokens = limits.tokenUsage(usage);
  const usd = limits.flashLiteUsd(cfg, tokens);
  await limits.finish(id, { status: 'completed', finished_at: now(), duration_ms: elapsed(t0), input, input_tokens: tokens?.input ?? null, output_tokens: tokens?.output ?? null,
    est_usd: usd, actual_usd: usd, cost_source: usd == null ? null : 'actual' });
  await wallet.settle(id, usd ?? 0);
  return usd;
}

// 智慧拆圖層・辨識元素：同一張圖 30 天內只分析一次（結果存在使用紀錄的 input.result）
const ANALYZE_MODEL = `google/${gemini.FLASH_LITE}/layer-analyze`;
async function analyzeLayers(body: Record<string, unknown>, userId: string | null) {
  const source = await readSource(body);
  const sourceSha = await sha256Hex(source.bytes);
  const hit = userId ? await findCachedUsage(userId, ANALYZE_MODEL, sourceSha) : null;
  // deno-lint-ignore no-explicit-any
  const stored = (hit?.input as any)?.result;
  if (stored?.elements) return { ok: true, cached: true, elements: stored.elements, background: stored.background ?? null, suggestion: gemini.suggestSplit(stored), usd: '0' };
  const cfg = await limits.loadLimits();
  const r = await reserveAndHold(userId, 0, null, { kind: 'generate', provider: 'google', model: ANALYZE_MODEL, images: 1, input: { source_sha256: sourceSha } });
  const t0 = performance.now();
  let res;
  try { res = await gemini.analyzeElements(source); } catch (e) {
    await fail(r.id, { error: (e as Error).message.slice(0, 300), finished_at: now(), duration_ms: elapsed(t0) });
    throw e;
  }
  const usd = await finishAnalysis(r.id, cfg, res.usage, t0, { source_sha256: sourceSha, result: res.result });
  return { ok: true, cached: false, elements: res.result.elements, background: res.result.background, suggestion: gemini.suggestSplit(res.result), usd: usd == null ? null : String(usd) };
}

// 角色特徵分析：同一張圖（內容雜湊）30 天內分析過就直接回傳，不重複扣款
const CHARACTER_MODEL = 'google/gemini-3.5-flash-lite/character-analyze';
async function analyzeCharacter(body: Record<string, unknown>, userId: string) {
  const source = await readSource(body);
  const sourceSha = await sha256Hex(source.bytes);
  const hit = await findCachedUsage(userId, CHARACTER_MODEL, sourceSha);
  // deno-lint-ignore no-explicit-any
  const stored = (hit?.input as any)?.result;
  if (stored?.features) return { ok: true, cached: true, ...stored, sha256: sourceSha, usd: '0' };
  const cfg = await limits.loadLimits();
  const r = await reserveAndHold(userId, 0, null, { kind: 'generate', provider: 'google', model: CHARACTER_MODEL, images: 1, input: { source_sha256: sourceSha } });
  const t0 = performance.now();
  let res;
  try { res = await gemini.analyzeCharacter(source); } catch (e) {
    await fail(r.id, { error: (e as Error).message.slice(0, 300), finished_at: now(), duration_ms: elapsed(t0) });
    throw e;
  }
  const usd = await finishAnalysis(r.id, cfg, res.usage, t0, { source_sha256: sourceSha, result: res.result });
  return { ok: true, cached: false, ...res.result, sha256: sourceSha, usd: usd == null ? null : String(usd) };
}

// 上傳角色圖（基準圖、設定圖）：存進 Storage（去重），不列在生成紀錄格子
async function uploadReference(body: Record<string, unknown>, userId: string) {
  const blob = decodeDataUrl(String(body.dataUrl || ''));
  if (!blob) throw new ApiError(422, '只支援 PNG、JPG、WEBP 圖片', 'BAD_IMAGE');
  if (blob.bytes.length > 12 * 1024 * 1024) throw new ApiError(422, '圖片超過 12 MB', 'TOO_LARGE');
  const [saved] = await saveImages({ userId, kind: 'reference', provider: 'user', model: 'user/upload' }, [blob]);
  if (!saved) throw new ApiError(502, '圖片儲存失敗，請稍後再試', 'STORAGE_ERROR');
  return { ok: true, image: saved };
}

// 圖層拆分：原圖可為生成紀錄的簽名網址、Higgsfield 網址或上傳的 data URL；每一層都算一張輸出圖的費用
const LAYER_MODEL = 'google/gemini-nano-banana-3/layers';
async function createLayers(body: Record<string, unknown>, userId: string | null) {
  const input = validateLayerInput(body);
  const source = await readSource(body);
  const sid = String(body.sourceId || '');
  const sourceId = userId && UUID.test(sid) && (await ownImage(userId, sid)) ? sid : null;
  // 不重複扣款：同一張圖（內容雜湊）＋相同參數與指令，30 天內拆過就直接回傳那次的圖層
  const sourceSha = await sha256Hex(source.bytes);
  const dedupeKey = await sha256Hex(new TextEncoder().encode(JSON.stringify([sourceSha, LAYER_MODEL, input.split ?? 'scene', input.layers ?? 'auto', input.elements ?? '', input.image_size, input.aspect_ratio, input.thinking_level, gemini.layerPromptFor(input)])));
  if (userId) {
    const hit = await findLayerRun(userId, LAYER_MODEL, dedupeKey);
    if (hit) return { ok: true, cached: true, layers: hit, usd: '0' };
  }
  const cfg = await limits.loadLimits();
  const unit = limits.googleImageUsd(cfg, input.image_size);
  const maxLayers = input.layers && input.layers !== 'auto' ? Number(input.layers) : 6;
  const logInput = { ...input, source_sha256: sourceSha, dedupe_key: dedupeKey };
  // 預留以最多層數估算（實際依回傳層數回寫）
  const r = await reserveAndHold(userId, 0, unit == null ? null : unit * maxLayers, { kind: 'generate', provider: 'google', model: LAYER_MODEL, images: 1, input: logInput });
  const t0 = performance.now();
  let out;
  try { out = await gemini.decompose(source, input); } catch (e) {
    await fail(r.id, { error: (e as Error).message.slice(0, 300), finished_at: now(), duration_ms: elapsed(t0) });
    throw e;
  }
  const tokens = limits.tokenUsage(out.usage);
  const base = { finished_at: now(), duration_ms: elapsed(t0), input_tokens: tokens?.input ?? null, output_tokens: tokens?.output ?? null };
  if (!out.images.length) {
    await fail(r.id, { ...base, error: '沒有回傳圖層' });
    throw new ApiError(502, 'Gemini 沒有回傳圖層（可能內容不符規範），請換一張圖或調整要分離的元素', 'GEMINI_NO_IMAGE');
  }
  const n = Math.min(out.images.length, 10);
  const usd = unit == null ? null : unit * out.images.length;
  await limits.finish(r.id, { ...base, status: 'completed', images: n, est_usd: usd, cost_source: 'estimate' });
  const charged = await wallet.settle(r.id, usd);
  const usageId = r.id;
  const blobs = out.images.map(decodeDataUrl).filter((b) => !!b) as { bytes: Uint8Array; mime: string }[];
  const { elements, ...params } = input;
  const saved = await saveImages({ userId, usageId, kind: 'layer', provider: 'google', model: LAYER_MODEL, sourceId, input: { prompt: elements ?? null, ...params } }, blobs);
  const ok = saved.length === out.images.length;
  const run = usageId ?? crypto.randomUUID(); const createdAt = new Date().toISOString();
  return { ok: true, layers: out.images.map((u, i) => ({ index: i, id: ok ? saved[i].id : null, url: ok ? saved[i].url : u, run, createdAt, name: null, category: null })), usd: usd == null ? null : String(usd), wallet: charged };
}

// 只驗證參數（參考圖以佔位網址代替，比對指紋時不含參考圖網址）
function paramsOnly(model: string, raw: Record<string, unknown>) {
  const needs = SPECS[model]?.images;
  const out = validateInput(model, { ...raw, image_urls: needs === 'none' || !needs ? undefined : ['https://placeholder.invalid/x.png'] });
  delete out.image_urls;
  return out;
}

// 參數指紋：模型＋參數（不含每次都會變的參考圖網址）＋角色與挑選的角色圖＋使用者參考圖的內容雜湊（前端計算）
function similarHash(model: string, input: Record<string, unknown>, body: Record<string, unknown>, characterImages: string[]) {
  const { image_urls: _u, ...params } = input;
  const keys = Object.keys(params).sort();
  const refHashes = (Array.isArray(body.refHashes) ? body.refHashes : []).map(String).filter((h) => /^[0-9a-f]{64}$/.test(h)).slice(0, 10);
  return limits.paramsHash([model, keys.map((k) => [k, params[k]]), String(body.characterId || ''), characterImages, refHashes]);
}

// 相同參數的成果：自己的、已完成、圖片仍在（未刪除、未過期）
async function findSimilar(userId: string, hash: string) {
  const { data: usage, error } = await admin.from('image_studio_usage').select('id').eq('user_id', userId).eq('params_hash', hash).eq('status', 'completed')
    .gte('created_at', new Date(Date.now() - KEEP_DAYS * 864e5).toISOString()).order('created_at', { ascending: false }).limit(3);
  if (error || !usage?.length) return [];
  const { data: rows } = await admin.from('image_studio_images').select('id,storage_path,created_at,model,usage_id').in('usage_id', usage.map((u) => String(u.id))).eq('user_id', userId).order('created_at', { ascending: false }).limit(8);
  const urls = await signUrls((rows ?? []).map((r) => String(r.storage_path)));
  return (rows ?? []).map((r) => ({ id: String(r.id), url: urls.get(String(r.storage_path)) ?? null, createdAt: r.created_at, model: r.model })).filter((x) => x.url);
}

// 圖片放大（Recraft Crisp Upscale）：保留原本內容放大，不重新生成；只接受自己的圖片；結果另存一張（標示來源）
async function upscale(body: Record<string, unknown>, userId: string) {
  const id = String(body.imageId || '');
  const own = UUID.test(id) ? await ownImage(userId, id) : null;
  if (!own) throw new ApiError(404, '找不到這張圖片', 'NOT_FOUND');
  const { data: blob, error } = await admin.storage.from(BUCKET).download(String(own.storage_path));
  if (error || !blob) throw new ApiError(502, '讀取圖片失敗，請稍後再試', 'STORAGE_ERROR');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length > 20 * 1024 * 1024) throw new ApiError(422, '圖片超過 20 MB，無法放大', 'TOO_LARGE');
  const path = String(own.storage_path);
  const type = blob.type && blob.type.startsWith('image/') ? blob.type : path.endsWith('.jpg') ? 'image/jpeg' : path.endsWith('.webp') ? 'image/webp' : 'image/png';
  let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const cfg = await limits.loadLimits();
  const est = limits.recraftUsd(cfg, 'upscale');
  const r = await reserveAndHold(userId, 0, est, { kind: 'upscale', provider: 'recraft', model: 'recraft/crisp-upscale', images: 1, input: { source_id: id } });
  const t0 = performance.now();
  let out;
  try { out = await recraft.crispUpscale(`data:${type};base64,${btoa(bin)}`); } catch (e) {
    await fail(r.id, { error: (e as Error).message.slice(0, 300), finished_at: now(), duration_ms: elapsed(t0) });
    throw e;
  }
  const actual = recraft.creditsToUsd(out.credits);
  await limits.finish(r.id, { status: 'completed', finished_at: now(), duration_ms: elapsed(t0), est_usd: est, actual_usd: actual, cost_source: actual == null ? 'estimate' : 'actual' });
  const charged = await wallet.settle(r.id, actual ?? est);
  const img = decodeDataUrl(out.dataUrl);
  const [saved] = img ? await saveImages({ userId, usageId: r.id, kind: 'upscale', provider: 'recraft', model: 'recraft/crisp-upscale', sourceId: id }, [img]) : [];
  return { ok: true, id: saved?.id ?? null, url: saved?.url ?? null, dataUrl: saved ? null : out.dataUrl, usd: actual ?? est, costSource: actual == null ? 'estimate' : 'actual', warn: r.warn, wallet: charged };
}

async function handle(action: string, body: Record<string, unknown>, userId: string | null, canConfigure: () => Promise<boolean> = () => Promise.resolve(false)) {
  switch (action) {
    case 'verify': // 驗證憑證＋費用預估（不產生圖片）
      return { ok: true, credentials: 'valid', model: TEST_MODEL, input: TEST_INPUT, estimate: await higgsfield.estimate(TEST_MODEL, TEST_INPUT) };
    case 'estimate': {
      const model = String(body.model || '');
      const input = validateInput(model, (body.input as Record<string, unknown>) || {});
      return { ok: true, model, input, estimate: await estimate(model, input, await limits.loadLimits()) };
    }
    case 'upload':
      return { ok: true, url: await higgsfield.upload(String(body.dataUrl || ''), String(body.contentType || '')) };
    case 'submit': { // 帶 Idempotency-Key（前端每次按下產生一個），重送不會重複建立請求
      const model = String(body.model || '');
      const raw = { ...((body.input as Record<string, unknown>) || {}) };
      const idem = String(body.idempotencyKey || '');
      if (!/^[\w-]{8,64}$/.test(idem)) throw new ApiError(422, '缺少 idempotencyKey', 'BAD_IDEMPOTENCY');
      const cfg = await limits.loadLimits();
      limits.checkTier(raw, cfg); // 未開放的解析度直接擋下（不會自動改成其他解析度）
      // 已用完時在上傳角色圖到 Higgsfield 之前就擋下（其他情況由 reserve 檢查即可，不多查一次）
      if (body.characterId && !isGoogle(model)) await limits.precheck(userId, cfg);
      // 帶入角色：伺服器檢查使用權限後，依本次需求挑選角色圖（預設只帶基準圖）放在參考圖最前面（前端提示詞以相同順序說明）
      let characterId: string | null = null; let characterImages: string[] = [];
      const userRefs = [...new Set((Array.isArray(raw.image_urls) ? raw.image_urls : []).map(String))]; // 完全相同的網址只送一次
      if (body.characterId) {
        validateInput(model, { ...raw, image_urls: ['https://placeholder.invalid/x.png'] }); // 先確認模型接受參考圖，再讀取角色圖片
        const want = Math.max(1, Math.min(Number(body.characterRefs) || cfg.defaults.refs || 1, cfg.maxRefs));
        const ref = await chars.characterImageUrls(needUser(userId), body.characterId, isGoogle(model) ? 'google' : 'higgsfield', { count: want, view: String(body.view || '') });
        characterId = ref.characterId; characterImages = ref.ids;
        raw.image_urls = [...ref.urls, ...userRefs];
      } else if (userRefs.length) raw.image_urls = userRefs;
      const refCount = Array.isArray(raw.image_urls) ? raw.image_urls.length : 0;
      if (refCount > cfg.maxRefs) throw new ApiError(422, `參考圖最多 ${cfg.maxRefs} 張（含角色圖），請減少參考圖`, 'TOO_MANY_REFS');
      const input = validateInput(model, raw);
      const mode = modeOf(body.mode);
      const ctx = { mode, userId, characterId, cfg, paramsHash: await similarHash(model, input, body, characterImages) };
      return isGoogle(model) ? submitGoogle(model, input, ctx) : submitHiggsfield(model, input, idem, ctx);
    }
    case 'find_similar': { // 相同參數已有成果：回傳既有圖片，讓使用者選「直接使用」或「重新生成」（只查資料庫，不呼叫生圖 API）
      const model = String(body.model || '');
      const input = paramsOnly(model, (body.input as Record<string, unknown>) || {});
      let characterImages: string[] = [];
      if (body.characterId) characterImages = chars.pickCharacterRefs(await chars.characterForRefs(needUser(userId), body.characterId), Math.max(1, Number(body.characterRefs) || 1), String(body.view || ''));
      return { ok: true, items: userId ? await findSimilar(userId, await similarHash(model, input, body, characterImages)) : [] };
    }
    case 'limits': // 目前用量、上限與單價（前端顯示預估、80% 提醒）；canConfigure：可調整設定
      return { ok: true, ...(await limits.quota(userId) as Record<string, unknown>), canConfigure: await canConfigure() };
    case 'limits_save':
      if (!(await canConfigure())) throw new ApiError(403, '只有系統管理者可以調整資源設定', 'FORBIDDEN');
      return { ok: true, limits: await limits.saveLimits(userId, body.limits) };
    case 'upscale': return upscale(body, needUser(userId));
    case 'status': {
      const id = requestId(body);
      const st = await higgsfield.status(id);
      await updateUsage(id, st.status, st.error);
      const saved = st.status === 'completed' ? await saveHiggsfieldResult(id, st.imageUrls) : [];
      return { ok: st.status === 'completed', requestId: id, status: st.status, imageUrl: st.imageUrls[0] ?? null, imageUrls: st.imageUrls, saved, error: st.error, expiresAt: st.expiresAt };
    }
    case 'cancel': {
      const id = requestId(body);
      await higgsfield.cancel(id);
      await updateUsage(id, 'canceled');
      return { ok: true, requestId: id, status: 'canceled' };
    }
    case 'remove_bg': {
      const source = recraft.bgSource(String(body.imageUrl || ''), String(body.dataUrl || ''));
      const cfg = await limits.loadLimits();
      const est = limits.recraftUsd(cfg, 'remove_bg');
      const r = await reserveAndHold(userId, 0, est, { kind: 'remove_bg', provider: 'recraft', model: 'recraft/remove-background', images: 1 });
      const t0 = performance.now();
      let out;
      try { out = await recraft.removeBackground(source); } catch (e) {
        await fail(r.id, { error: (e as Error).message.slice(0, 300), finished_at: now(), duration_ms: elapsed(t0) });
        throw e;
      }
      const actual = recraft.creditsToUsd(out.credits);
      await limits.finish(r.id, { status: 'completed', finished_at: now(), duration_ms: elapsed(t0), est_usd: est, actual_usd: actual, cost_source: actual == null ? 'estimate' : 'actual' });
      const charged = await wallet.settle(r.id, actual ?? est);
      const usageId = r.id;
      // 去背結果存進生成紀錄，並記下原圖（只接受自己的紀錄）
      const sid = String(body.sourceId || '');
      const sourceId = userId && UUID.test(sid) && (await ownImage(userId, sid)) ? sid : null;
      const blob = decodeDataUrl(out.dataUrl);
      const [saved] = blob ? await saveImages({ userId, usageId, kind: 'remove_bg', provider: 'recraft', model: 'recraft/remove-background', sourceId }, [blob]) : [];
      return { ok: true, dataUrl: saved ? null : out.dataUrl, url: saved?.url ?? null, id: saved?.id ?? null, credits: out.credits, usd: String(actual ?? est ?? '') || null, warn: r.warn, wallet: charged };
    }
    case 'reconcile': { // 使用者離開頁面時請求可能停在 queued／in_progress
      const ids = await pendingRequestIds(20);
      if (!ids) throw new ApiError(500, '讀取使用紀錄失敗', 'DB_ERROR');
      return { ok: true, checked: ids.length, updated: await refreshPending(ids) };
    }
    case 'history': { // 自己的生成紀錄（新到舊）；順便清除過期的圖、補回自己未完成的請求（重新整理頁面時）
      const uid = needUser(userId);
      const limit = Math.min(60, Math.max(1, Number(body.limit) || 30));
      const before = typeof body.before === 'string' && !Number.isNaN(Date.parse(body.before)) ? body.before : null;
      // 加快載入：清除過期、查未完成請求、列出紀錄三件事同時進行（列表本身已排除過期的圖）；有補回的請求才重新列一次
      // 「載入更多」（before）只列紀錄：清除與補查在第一頁做過即可
      const [, mine, listed] = await Promise.all([before ? null : cleanupExpired(100), before ? null : pendingRequestIds(5, uid), listHistory(uid, before, limit)]);
      const recovered = mine?.length ? await refreshPending(mine) : 0;
      return { ok: true, keepDays: KEEP_DAYS, recovered, ...(recovered ? await listHistory(uid, before, limit) : listed) };
    }
    // ── 角色庫與專案（第 1 階段）──
    case 'directory': needUser(userId); return { ok: true, people: await chars.directory() };
    case 'projects': return { ok: true, projects: await chars.listProjects(needUser(userId)) };
    case 'project_save': return { ok: true, project: await chars.saveProject(needUser(userId), body) };
    case 'project_delete': await chars.deleteProject(needUser(userId), body.id); return { ok: true };
    case 'project_members': return { ok: true, members: await chars.listMembers(needUser(userId), body.projectId) };
    case 'member_set': await chars.setMember(needUser(userId), body); return { ok: true, members: await chars.listMembers(userId!, body.projectId) };
    case 'member_remove': await chars.removeMember(needUser(userId), body); return { ok: true };
    case 'characters': return { ok: true, characters: await chars.listCharacters(needUser(userId)) };
    case 'character_get': return { ok: true, character: await chars.getCharacter(needUser(userId), body.id) };
    case 'character_save': return { ok: true, character: await chars.saveCharacter(needUser(userId), body) };
    case 'character_delete': await chars.deleteCharacter(needUser(userId), body.id); return { ok: true };
    case 'character_favorite': return { ok: true, favorite: await chars.favoriteCharacter(needUser(userId), body.id, body.favorite === true) };
    case 'character_analyze': return analyzeCharacter(body, needUser(userId));
    case 'reference_upload': return uploadReference(body, needUser(userId));
    case 'storage_report': { // 圖片去重報告：補算舊圖的 SHA-256（只寫雜湊欄位）並列出重複與孤立檔案；不刪除、不搬移任何檔案
      const scope = userId; // 使用者：只看自己的圖；服務金鑰（Dashboard）：全部
      return { ok: true, ...(await storageReport(scope, Math.min(100, Math.max(1, Number(body.limit) || 40)))) };
    }
    case 'pin': {
      const uid = needUser(userId);
      const id = String(body.id || '');
      await setPinned(uid, id, body.pinned === true);
      return { ok: true, id, pinned: body.pinned === true };
    }
    case 'layers_create':
      return createLayers(body, userId);
    case 'layers_analyze':
      return analyzeLayers(body, userId);
    case 'layer_rename': {
      const uid = needUser(userId);
      const id = String(body.id || '');
      if (!UUID.test(id)) throw new ApiError(422, '圖層 id 格式不正確', 'BAD_ID');
      return { ok: true, id, name: await renameLayer(uid, id, body.name) };
    }
    case 'layers': {
      const uid = needUser(userId);
      const sid = String(body.sourceId || '');
      if (!UUID.test(sid)) throw new ApiError(422, 'sourceId 格式不正確', 'BAD_ID');
      return { ok: true, layers: await listLayers(uid, sid) };
    }
    case 'delete': {
      const uid = needUser(userId);
      const id = String(body.id || '');
      await deleteImage(uid, id);
      return { ok: true, id };
    }
    default:
      throw new ApiError(400, '不支援的 action（verify、upload、estimate、submit、status、cancel、remove_bg、reconcile、history、pin、delete、layers_create、layers）', 'BAD_ACTION');
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    if (req.method !== 'POST') throw new ApiError(405, '只接受 POST', 'METHOD');
    // 排程補查（pg_cron，標頭 X-Cron-Secret，見 20270115090000_image_studio_reconcile.sql）：密鑰只能執行 reconcile
    const cron = req.headers.get('X-Cron-Secret');
    if (cron) {
      const { data: ok } = await admin.rpc('is_cron_ok', { p_secret: cron });
      if (ok !== true) throw new ApiError(401, '密鑰錯誤', 'BAD_CRON_SECRET');
      return json(200, await handle('reconcile', {}, null));
    }
    const { userId, canConfigure } = await authorize(req);
    const body = await req.json().catch(() => ({}));
    return json(200, await handle(String(body.action || 'verify'), body, userId, canConfigure));
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError(500, '伺服器錯誤，請稍後再試', 'INTERNAL');
    if (!(e instanceof ApiError)) console.error('image-studio internal error', (e as Error)?.name);
    return json(err.status, { ok: false, error: { message: err.message, code: err.code } });
  }
});
