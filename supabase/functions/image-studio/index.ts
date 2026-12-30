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
import { authorize } from './lib/supabase.ts';
import * as chars from './lib/characters.ts';
import { isGoogle, validateInput, validateLayerInput } from './lib/specs.ts';
import { logUsage, pendingRequestIds, TERMINAL, updateUsage } from './lib/usage.ts';
import { cleanupExpired, decodeDataUrl, deleteImage, downloadImage, findCachedUsage, findLayerRun, renameLayer, KEEP_DAYS, listHistory, listLayers, ownImage, saveHiggsfieldResult, saveImages, setPinned, sha256Hex, storageReport, storedInput } from './lib/history.ts';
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
const modeOf = (v: unknown) => (v === 'character' || v === 'text' ? v : null);
const needUser = (userId: string | null) => { if (!userId) throw new ApiError(403, '生成紀錄需要以使用者身分登入', 'NEED_USER'); return userId; };
const UUID = /^[0-9a-f-]{36}$/i;

// Nano Banana 3：同步生成；失敗不計輸出圖片費用（Google 仍可能收少量思考與輸入 token，未列入估算）
async function submitGoogle(model: string, input: Record<string, unknown>, mode: string | null, userId: string | null, characterId: string | null = null) {
  const usd = Number(gemini.estimate(input).usd);
  const log = (status: 'completed' | 'failed', images: number, error?: string) => logUsage({ user_id: userId, kind: 'generate', provider: 'google', model, images,
    est_usd: status === 'completed' ? usd * images : 0, status, error: error?.slice(0, 300), finished_at: now(), input: { ...storedInput(input), ...(characterId ? { character_id: characterId } : {}) }, mode });
  let out;
  try { out = await gemini.generate(input); } catch (e) { await log('failed', 1, (e as Error).message); throw e; }
  if (!out.images.length) {
    await log('failed', 1, '沒有回傳圖片');
    throw new ApiError(502, 'Gemini 沒有回傳圖片（可能內容不符規範），請調整提示詞', 'GEMINI_NO_IMAGE');
  }
  const usageId = await log('completed', out.images.length);
  // 存進生成紀錄：成功時只回傳簽名網址（不再傳一次 base64）；失敗時回傳原圖 data URL
  const blobs = out.images.map(decodeDataUrl).filter((b) => !!b) as { bytes: Uint8Array; mime: string }[];
  const saved = await saveImages({ userId, usageId, kind: 'generate', provider: 'google', model, mode, input: storedInput(input), characterId }, blobs);
  const ok = saved.length === out.images.length;
  return { ok: true, requestId: null, status: 'completed', imageUrls: ok ? saved.map((x) => x.url) : out.images, images: ok ? saved : [], usd: String(usd * out.images.length) };
}

// Higgsfield：非同步；送出前先取得官方預估金額（不收費）作為平台費用的估算依據
async function submitHiggsfield(model: string, input: Record<string, unknown>, idem: string, mode: string | null, userId: string | null, characterId: string | null = null) {
  const est = await higgsfield.estimate(model, input).catch(() => ({ usd: null }));
  const sub = await higgsfield.submit(model, input, idem);
  const usdNum = est.usd == null ? null : Number(est.usd);
  await logUsage({ user_id: userId, kind: 'generate', provider: 'higgsfield', model, request_id: sub.requestId, images: Number(input.series_amount) || 1,
    est_usd: Number.isFinite(usdNum) ? usdNum : null, status: TERMINAL.includes(sub.status) || sub.status === 'in_progress' ? sub.status : 'queued',
    input: { ...storedInput(input), ...(characterId ? { character_id: characterId } : {}) }, mode });
  return { ok: true, requestId: sub.requestId, status: sub.status, expiresAfter: sub.expiresAfter };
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

// 智慧拆圖層・辨識元素：同一張圖 30 天內只分析一次（結果存在使用紀錄的 input.result）
const ANALYZE_MODEL = `google/${gemini.FLASH_LITE}/layer-analyze`;
async function analyzeLayers(body: Record<string, unknown>, userId: string | null) {
  const source = await readSource(body);
  const sourceSha = await sha256Hex(source.bytes);
  const hit = userId ? await findCachedUsage(userId, ANALYZE_MODEL, sourceSha) : null;
  // deno-lint-ignore no-explicit-any
  const stored = (hit?.input as any)?.result;
  if (stored?.elements) return { ok: true, cached: true, elements: stored.elements, background: stored.background ?? null, suggestion: gemini.suggestSplit(stored), usd: '0' };
  let res;
  try { res = await gemini.analyzeElements(source); } catch (e) {
    await logUsage({ user_id: userId, kind: 'generate', provider: 'google', model: ANALYZE_MODEL, images: 1, est_usd: 0, status: 'failed', error: (e as Error).message.slice(0, 300), finished_at: now(), input: { source_sha256: sourceSha }, mode: null });
    throw e;
  }
  await logUsage({ user_id: userId, kind: 'generate', provider: 'google', model: ANALYZE_MODEL, images: 1, est_usd: res.usd, status: 'completed', finished_at: now(), input: { source_sha256: sourceSha, result: res.result }, mode: null });
  return { ok: true, cached: false, elements: res.result.elements, background: res.result.background, suggestion: gemini.suggestSplit(res.result), usd: String(res.usd) };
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
  let res;
  try { res = await gemini.analyzeCharacter(source); } catch (e) {
    await logUsage({ user_id: userId, kind: 'generate', provider: 'google', model: CHARACTER_MODEL, images: 1, est_usd: 0, status: 'failed', error: (e as Error).message.slice(0, 300), finished_at: now(), input: { source_sha256: sourceSha }, mode: null });
    throw e;
  }
  await logUsage({ user_id: userId, kind: 'generate', provider: 'google', model: CHARACTER_MODEL, images: 1, est_usd: res.usd, status: 'completed', finished_at: now(), input: { source_sha256: sourceSha, result: res.result }, mode: null });
  return { ok: true, cached: false, ...res.result, sha256: sourceSha, usd: String(res.usd) };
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
  const unit = Number(gemini.estimate(input).usd);
  const log = (status: 'completed' | 'failed', images: number, error?: string) => logUsage({ user_id: userId, kind: 'generate', provider: 'google', model: LAYER_MODEL, images,
    est_usd: status === 'completed' ? unit * images : 0, status, error: error?.slice(0, 300), finished_at: now(), input: { ...input, source_sha256: sourceSha, dedupe_key: dedupeKey }, mode: null });
  let out;
  try { out = await gemini.decompose(source, input); } catch (e) { await log('failed', 1, (e as Error).message); throw e; }
  if (!out.images.length) {
    await log('failed', 1, '沒有回傳圖層');
    throw new ApiError(502, 'Gemini 沒有回傳圖層（可能內容不符規範），請換一張圖或調整要分離的元素', 'GEMINI_NO_IMAGE');
  }
  const usageId = await log('completed', out.images.length);
  const blobs = out.images.map(decodeDataUrl).filter((b) => !!b) as { bytes: Uint8Array; mime: string }[];
  const { elements, ...params } = input;
  const saved = await saveImages({ userId, usageId, kind: 'layer', provider: 'google', model: LAYER_MODEL, sourceId, input: { prompt: elements ?? null, ...params } }, blobs);
  const ok = saved.length === out.images.length;
  const run = usageId ?? crypto.randomUUID(); const createdAt = new Date().toISOString();
  return { ok: true, layers: out.images.map((u, i) => ({ index: i, id: ok ? saved[i].id : null, url: ok ? saved[i].url : u, run, createdAt, name: null, category: null })), usd: String(unit * out.images.length) };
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
      const raw = { ...((body.input as Record<string, unknown>) || {}) };
      const idem = String(body.idempotencyKey || '');
      if (!/^[\w-]{8,64}$/.test(idem)) throw new ApiError(422, '缺少 idempotencyKey', 'BAD_IDEMPOTENCY');
      // 帶入角色：伺服器檢查使用權限後，把角色的基準圖與設定圖放在參考圖最前面（前端提示詞以相同順序說明）
      let characterId: string | null = null;
      if (body.characterId) {
        validateInput(model, { ...raw, image_urls: ['https://placeholder.invalid/x.png'] }); // 先確認模型接受參考圖，再讀取角色圖片
        const ref = await chars.characterImageUrls(needUser(userId), body.characterId, isGoogle(model) ? 'google' : 'higgsfield');
        characterId = ref.characterId;
        raw.image_urls = [...ref.urls, ...(Array.isArray(raw.image_urls) ? raw.image_urls : [])];
      }
      const input = validateInput(model, raw);
      const mode = modeOf(body.mode);
      return isGoogle(model) ? submitGoogle(model, input, mode, userId, characterId) : submitHiggsfield(model, input, idem, mode, userId, characterId);
    }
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
      const out = await recraft.removeBackground(source);
      const usageId = await logUsage({ user_id: userId, kind: 'remove_bg', provider: 'recraft', model: 'recraft/remove-background', images: 1, est_usd: recraft.REMOVE_BG_USD, status: 'completed', finished_at: now() });
      // 去背結果存進生成紀錄，並記下原圖（只接受自己的紀錄）
      const sid = String(body.sourceId || '');
      const sourceId = userId && UUID.test(sid) && (await ownImage(userId, sid)) ? sid : null;
      const blob = decodeDataUrl(out.dataUrl);
      const [saved] = blob ? await saveImages({ userId, usageId, kind: 'remove_bg', provider: 'recraft', model: 'recraft/remove-background', sourceId }, [blob]) : [];
      return { ok: true, dataUrl: saved ? null : out.dataUrl, url: saved?.url ?? null, id: saved?.id ?? null, credits: out.credits, usd: String(recraft.REMOVE_BG_USD) };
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
      const [, mine, listed] = await Promise.all([cleanupExpired(100), pendingRequestIds(5, uid), listHistory(uid, before, limit)]);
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
    const { userId } = await authorize(req);
    const body = await req.json().catch(() => ({}));
    return json(200, await handle(String(body.action || 'verify'), body, userId));
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError(500, '伺服器錯誤，請稍後再試', 'INTERNAL');
    if (!(e instanceof ApiError)) console.error('image-studio internal error', (e as Error)?.name);
    return json(err.status, { ok: false, error: { message: err.message, code: err.code } });
  }
});
