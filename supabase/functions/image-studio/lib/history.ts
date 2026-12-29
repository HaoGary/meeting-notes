// 生成紀錄：成果存進 Storage（bucket image-studio，不公開）＋ image_studio_images 一張圖一筆
// - 只有登入者的成果會存（服務金鑰沒有使用者）；路徑 使用者ID/年月/檔名
// - 前端只拿到簽名網址（1 小時有效）；30 天前、未加星號的圖在有人使用時順便清除
// - 存檔失敗不影響生成，只記錄錯誤代碼
import { ApiError } from './http.ts';
import { admin } from './supabase.ts';
import { isPublicHost } from '../providers/gemini.ts';

const BUCKET = 'image-studio';
export const KEEP_DAYS = 30;
const SIGN_SECONDS = 3600;
const MAX_BYTES = 25 * 1024 * 1024;
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const COLUMNS = 'id,kind,source_id,provider,model,mode,prompt,params,mime,bytes,series_index,series_total,pinned,created_at,storage_path';

export type ImageBlob = { bytes: Uint8Array; mime: string };
export type SaveMeta = {
  userId: string | null; usageId?: string | null; kind: 'generate' | 'remove_bg' | 'layer'; provider: 'higgsfield' | 'google' | 'recraft';
  model: string; mode?: string | null; input?: Record<string, unknown> | null; sourceId?: string | null; pathKey?: string;
};

// 送出參數存檔用：去掉參考圖網址（會過期），只記張數
export function storedInput(input: Record<string, unknown>) {
  const { image_urls, ...rest } = input;
  return Array.isArray(image_urls) && image_urls.length ? { ...rest, image_count: image_urls.length } : rest;
}

export function decodeDataUrl(dataUrl: string): ImageBlob | null {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(dataUrl);
  if (!m) return null;
  return { mime: m[1], bytes: Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)) };
}

// 下載生成結果（Higgsfield 圖片網址）；只接受網域名稱、PNG／JPG／WEBP、25 MB 以內
export async function downloadImage(url: string): Promise<ImageBlob | null> {
  try {
    if (!/^https:\/\//.test(url) || !isPublicHost(new URL(url).hostname)) return null;
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
    const mime = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!res.ok || !EXT[mime]) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    return bytes.length && bytes.length <= MAX_BYTES ? { bytes, mime } : null;
  } catch { return null; }
}

async function signUrls(paths: string[]) {
  if (!paths.length) return new Map<string, string>();
  const { data, error } = await admin.storage.from(BUCKET).createSignedUrls(paths, SIGN_SECONDS);
  if (error) { console.error('image-studio sign failed', error.name); return new Map<string, string>(); }
  return new Map((data ?? []).filter((d) => d.signedUrl && d.path).map((d) => [d.path as string, d.signedUrl]));
}

const yyyymm = () => new Date().toISOString().slice(0, 7).replace('-', '');

// 存檔並回傳 [{ id, url }]（順序與 images 相同）；任何一步失敗回傳空陣列
export async function saveImages(meta: SaveMeta, images: ImageBlob[]): Promise<{ id: string; url: string }[]> {
  if (!meta.userId || !images.length) return [];
  try {
    const month = yyyymm();
    const items = images.filter((im) => EXT[im.mime] && im.bytes.length <= MAX_BYTES).map((im, i) => ({
      ...im, index: i + 1,
      path: `${meta.userId}/${month}/${meta.pathKey ? `${meta.pathKey}-${i + 1}` : crypto.randomUUID()}.${EXT[im.mime]}`,
    }));
    for (const it of items) {
      const { error } = await admin.storage.from(BUCKET).upload(it.path, it.bytes, { contentType: it.mime, upsert: false });
      if (error && !/exist|duplicate/i.test(error.message)) throw error;
    }
    const total = items.length;
    const input = meta.input || {};
    const { prompt, ...params } = input;
    const layer = meta.kind === 'layer'; // 圖層：layer_index 從 0（背景）開始，不算系列
    const rows = items.map((it) => ({
      user_id: meta.userId, usage_id: meta.usageId ?? null, kind: meta.kind, source_id: meta.sourceId ?? null, provider: meta.provider, model: meta.model,
      mode: meta.mode ?? null, prompt: typeof prompt === 'string' ? prompt.slice(0, 5000) : null, params, storage_path: it.path, mime: it.mime, bytes: it.bytes.length,
      series_index: !layer && total > 1 ? it.index : null, series_total: !layer && total > 1 ? total : null,
      ...(layer ? { layer_index: it.index - 1 } : {}),
    }));
    const { error: insErr } = await admin.from('image_studio_images').upsert(rows, { onConflict: 'storage_path', ignoreDuplicates: true });
    if (insErr) throw insErr;
    const paths = items.map((it) => it.path);
    const { data: saved, error: selErr } = await admin.from('image_studio_images').select('id,storage_path').in('storage_path', paths);
    if (selErr) throw selErr;
    const ids = new Map((saved ?? []).map((r) => [String(r.storage_path), String(r.id)]));
    const urls = await signUrls(paths);
    return paths.filter((p) => ids.has(p) && urls.has(p)).map((p) => ({ id: ids.get(p)!, url: urls.get(p)! }));
  } catch (e) {
    console.error('image-studio save failed', (e as Error)?.name || 'error');
    return [];
  }
}

// Higgsfield 完成：依 request_id 找使用紀錄；已存過就直接回傳，否則下載後存檔
export async function saveHiggsfieldResult(requestId: string, imageUrls: string[]) {
  try {
    const { data: usage } = await admin.from('image_studio_usage').select('id,user_id,model,input,mode').eq('request_id', requestId).limit(1);
    const u = usage?.[0];
    if (!u?.user_id || !imageUrls.length) return [];
    const { data: existing } = await admin.from('image_studio_images').select('id,storage_path,series_index').eq('usage_id', u.id).order('series_index', { ascending: true });
    if (existing?.length) {
      const urls = await signUrls(existing.map((r) => String(r.storage_path)));
      return existing.filter((r) => urls.has(String(r.storage_path))).map((r) => ({ id: String(r.id), url: urls.get(String(r.storage_path))! }));
    }
    const blobs = (await Promise.all(imageUrls.map(downloadImage))).filter((b): b is ImageBlob => !!b);
    if (blobs.length !== imageUrls.length) return [];
    return saveImages({ userId: u.user_id, usageId: u.id, kind: 'generate', provider: 'higgsfield', model: u.model, mode: u.mode, input: u.input, pathKey: requestId }, blobs);
  } catch (e) {
    console.error('image-studio higgsfield save failed', (e as Error)?.name || 'error');
    return [];
  }
}

// 清除 30 天前、未加星號的圖（一次最多 limit 張）
export async function cleanupExpired(limit = 100) {
  try {
    const before = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString();
    const { data } = await admin.from('image_studio_images').select('id,storage_path').eq('pinned', false).lt('created_at', before).limit(limit);
    if (!data?.length) return 0;
    const { error } = await admin.storage.from(BUCKET).remove(data.map((r) => String(r.storage_path)));
    if (error) throw error;
    await admin.from('image_studio_images').delete().in('id', data.map((r) => String(r.id)));
    return data.length;
  } catch (e) {
    console.error('image-studio cleanup failed', (e as Error)?.name || 'error');
    return 0;
  }
}

export async function listHistory(userId: string, before: string | null, limit: number) {
  // 圖層不列在生成紀錄格子裡（選取原圖時再載入）
  // 排除已過期（未加星號且超過保存天數）的圖：清除與列表同時進行時不會列出正要刪除的檔案
  const cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString();
  let q = admin.from('image_studio_images').select(COLUMNS).eq('user_id', userId).neq('kind', 'layer').or(`pinned.eq.true,created_at.gte.${cutoff}`).order('created_at', { ascending: false }).limit(limit + 1);
  if (before) q = q.lt('created_at', before);
  const { data, error } = await q;
  if (error) throw new ApiError(500, '讀取生成紀錄失敗', 'DB_ERROR');
  const rows = (data ?? []).slice(0, limit);
  const urls = await signUrls(rows.map((r) => String(r.storage_path)));
  return {
    items: rows.map(({ storage_path, ...r }) => ({ ...r, url: urls.get(String(storage_path)) ?? null })),
    next: (data ?? []).length > limit ? rows[rows.length - 1]?.created_at ?? null : null,
  };
}

export async function ownImage(userId: string, id: string) {
  const { data } = await admin.from('image_studio_images').select('id,storage_path').eq('id', id).eq('user_id', userId).limit(1);
  return data?.[0] ?? null;
}

// 某張原圖的圖層（依層序）
async function layerRows(userId: string, sourceId: string) {
  const { data, error } = await admin.from('image_studio_images').select('id,storage_path,layer_index,usage_id,created_at,params').eq('source_id', sourceId).eq('user_id', userId).eq('kind', 'layer').order('created_at', { ascending: false }).order('layer_index', { ascending: true });
  if (error) throw new ApiError(500, '讀取圖層失敗', 'DB_ERROR');
  return data ?? [];
}

// 所有子孫圖層（原圖 → 圖層 → 再次拆解的子圖層…），只限本人；最多 4 代
async function descendantLayers(userId: string, rootId: string) {
  const out: { id: string; storage_path: string }[] = [];
  let frontier = [rootId];
  for (let depth = 0; depth < 4 && frontier.length; depth++) {
    const { data, error } = await admin.from('image_studio_images').select('id,storage_path,source_id').in('source_id', frontier).eq('user_id', userId).eq('kind', 'layer');
    if (error) throw new ApiError(500, '讀取圖層失敗', 'DB_ERROR');
    const rows = (data ?? []).map((r) => ({ id: String(r.id), storage_path: String(r.storage_path) }));
    out.push(...rows);
    frontier = rows.map((r) => r.id);
  }
  return out;
}

export async function listLayers(userId: string, sourceId: string) {
  const rows = await layerRows(userId, sourceId);
  const urls = await signUrls(rows.map((r) => String(r.storage_path)));
  // 哪些圖層已再次拆解（有子圖層）
  const ids = rows.map((r) => String(r.id));
  const parents = new Set<string>();
  if (ids.length) {
    const { data } = await admin.from('image_studio_images').select('source_id').in('source_id', ids).eq('user_id', userId).eq('kind', 'layer');
    for (const r of data ?? []) parents.add(String(r.source_id));
  }
  // run：同一次拆分的圖層共用（usage id；舊資料沒有時用建立時間）
  return rows.map((r) => ({ id: String(r.id), index: Number(r.layer_index), url: urls.get(String(r.storage_path)) ?? null, run: String(r.usage_id ?? r.created_at), createdAt: r.created_at ?? null, ...layerLabel(r.params), hasChildren: parents.has(String(r.id)) }));
}

// 加星號：原圖的圖層與再次拆解的子圖層（所有子孫）一起保留
export async function setPinned(userId: string, id: string, pinned: boolean) {
  const { data, error } = await admin.from('image_studio_images').update({ pinned }).eq('id', id).eq('user_id', userId).select('id');
  if (error) throw new ApiError(500, '更新失敗', 'DB_ERROR');
  if (!data?.length) throw new ApiError(404, '找不到這張圖', 'NOT_FOUND');
  const ids = (await descendantLayers(userId, id)).map((r) => r.id);
  if (ids.length) await admin.from('image_studio_images').update({ pinned }).in('id', ids).eq('user_id', userId).eq('kind', 'layer');
}

// 刪除：原圖的圖層與子孫圖層一起刪除（圖檔與紀錄）
export async function deleteImage(userId: string, id: string) {
  const row = await ownImage(userId, id);
  if (!row) throw new ApiError(404, '找不到這張圖', 'NOT_FOUND');
  // 連同所有子孫圖層（外鍵為 ON DELETE SET NULL，不會自動刪除）
  const layers = await descendantLayers(userId, id);
  const { error } = await admin.storage.from(BUCKET).remove([String(row.storage_path), ...layers.map((r) => r.storage_path)]);
  if (error) throw new ApiError(502, '刪除圖檔失敗，請稍後再試', 'STORAGE_ERROR');
  if (layers.length) await admin.from('image_studio_images').delete().in('id', layers.map((r) => r.id)).eq('user_id', userId).eq('kind', 'layer');
  await admin.from('image_studio_images').delete().eq('id', id).eq('user_id', userId);
}

// 不重複扣款：同一使用者、同一比對鍵（原圖雜湊＋參數與指令雜湊）、30 天內完成的拆分 → 回傳那次的圖層
// 查詢失敗或圖層已被清除時回傳 null（照常重新拆分，不影響使用）
export async function findLayerRun(userId: string, model: string, key: string) {
  const since = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString();
  const { data: runs, error } = await admin.from('image_studio_usage').select('id,created_at').eq('user_id', userId).eq('model', model).eq('status', 'completed')
    .eq('input->>dedupe_key', key).gte('created_at', since).order('created_at', { ascending: false }).limit(1);
  if (error || !runs?.length) return null;
  const run = runs[0];
  const { data: rows, error: e2 } = await admin.from('image_studio_images').select('id,storage_path,layer_index,params').eq('usage_id', run.id).eq('user_id', userId).eq('kind', 'layer').order('layer_index', { ascending: true });
  if (e2 || !rows?.length) return null;
  const urls = await signUrls(rows.map((r) => String(r.storage_path)));
  return rows.map((r) => ({ index: Number(r.layer_index), id: String(r.id), url: urls.get(String(r.storage_path)) ?? null, run: String(run.id), createdAt: String(run.created_at), ...layerLabel(r.params) }));
}

// 圖層名稱（手動命名，存在既有的 params 欄位）
// deno-lint-ignore no-explicit-any
export const layerLabel = (params: any) => ({ name: typeof params?.name === 'string' ? params.name : null, category: typeof params?.category === 'string' ? params.category : null });

// 手動重新命名圖層（只限本人的圖層）：名稱存在既有 params.name；空白 = 恢復預設名稱；最多 30 字
export async function renameLayer(userId: string, id: string, raw: unknown) {
  const name = Array.from(String(raw ?? '').trim()).slice(0, 30).join('') || null;
  const { data, error } = await admin.from('image_studio_images').select('id,params').eq('id', id).eq('user_id', userId).eq('kind', 'layer').limit(1);
  if (error) throw new ApiError(500, '讀取圖層失敗', 'DB_ERROR');
  if (!data?.length) throw new ApiError(404, '找不到這個圖層', 'NOT_FOUND');
  const { error: e2 } = await admin.from('image_studio_images').update({ params: { ...(data[0].params || {}), name } }).eq('id', id).eq('user_id', userId).eq('kind', 'layer');
  if (e2) throw new ApiError(500, '儲存名稱失敗', 'DB_ERROR');
  return name;
}

// 同一張圖（內容雜湊）30 天內已完成的結果（例如元素辨識）；查詢失敗回傳 null
export async function findCachedUsage(userId: string, model: string, sourceSha: string) {
  const since = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString();
  const { data, error } = await admin.from('image_studio_usage').select('id,created_at,input').eq('user_id', userId).eq('model', model).eq('status', 'completed')
    .eq('input->>source_sha256', sourceSha).gte('created_at', since).order('created_at', { ascending: false }).limit(1);
  return error || !data?.length ? null : data[0];
}
