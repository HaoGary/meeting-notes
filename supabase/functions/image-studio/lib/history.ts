// 生成紀錄：成果存進 Storage（bucket image-studio，不公開）＋ image_studio_images 一筆＝一個版本
// - 只有登入者的成果會存（服務金鑰沒有使用者）
// - 圖片去重（同一使用者內）：伺服器計算實際內容的 SHA-256；已有相同內容就引用既有檔案，否則存到 使用者ID/h/<sha256>.<副檔名>
//   路徑由內容決定 → Storage 的（bucket, 路徑）唯一約束保證同時上傳也只有一份；多筆紀錄（版本）可共用同一檔案
// - 刪除／過期：先刪紀錄，確認沒有其他紀錄引用才刪檔；孤立檔案（沒有紀錄引用、超過 1 天、新機制建立的）在清除時一併處理
// - 前端只拿到簽名網址（1 小時有效）；30 天前、未加星號的圖在有人使用時順便清除
// - 存檔失敗不影響生成，只記錄錯誤代碼
import { ApiError } from './http.ts';
import { admin } from './supabase.ts';
import { isPublicHost } from '../providers/gemini.ts';
import { characterRefsOf } from './characters.ts';

export const BUCKET = 'image-studio';
export const KEEP_DAYS = 30;
const SIGN_SECONDS = 3600;
const MAX_BYTES = 25 * 1024 * 1024;
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const COLUMNS = 'id,kind,source_id,provider,model,mode,prompt,params,mime,bytes,series_index,series_total,pinned,created_at,storage_path';

export type ImageBlob = { bytes: Uint8Array; mime: string };
export type SaveMeta = {
  userId: string | null; usageId?: string | null; kind: 'generate' | 'remove_bg' | 'layer' | 'reference' | 'upscale'; provider: 'higgsfield' | 'google' | 'recraft' | 'user';
  model: string; mode?: string | null; input?: Record<string, unknown> | null; sourceId?: string | null; characterId?: string | null;
};

// ── 去重：內容雜湊與檔案引用 ──
export async function sha256Hex(bytes: Uint8Array) {
  const d = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}
export const hashPath = (userId: string, sha: string, mime: string) => `${userId}/h/${sha}.${EXT[mime]}`;
const isHashPath = (p: string) => /^[0-9a-f-]{36}\/h\/[0-9a-f]{64}\.(png|jpg|webp)$/.test(p);
// 資料庫尚未加 sha256 欄位（尚未執行 SQL）：退回不查雜湊（仍以內容命名路徑，避免重複檔案）
const missingColumn = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42703' || e.code === 'PGRST204' || /sha256/.test(e.message || ''));

// Storage 裡某個檔案的大小（找不到回傳 -1）
async function objectSize(path: string) {
  const dir = path.slice(0, path.lastIndexOf('/')); const file = path.slice(dir.length + 1);
  const { data, error } = await admin.storage.from(BUCKET).list(dir, { search: file, limit: 10 });
  if (error) return -1;
  const hit = (data ?? []).find((d) => d.name === file);
  return hit ? Number(hit.metadata?.size ?? -1) : -1;
}

// 取得這份內容在 Storage 的路徑：同一使用者已有相同雜湊（含舊路徑）→ 直接引用、不上傳；否則上傳到以雜湊命名的路徑
// 同時上傳：第二個請求會得到「已存在」，確認大小一致才引用（避免錯誤引用）
async function storeBlob(userId: string, it: { bytes: Uint8Array; mime: string; sha: string }) {
  const { data: same, error } = await admin.from('image_studio_images').select('storage_path,bytes').eq('user_id', userId).eq('sha256', it.sha).limit(1);
  if (error && !missingColumn(error)) throw error;
  if (same?.length && (same[0].bytes == null || Number(same[0].bytes) === it.bytes.length)) return { path: String(same[0].storage_path), uploaded: false };
  const path = hashPath(userId, it.sha, it.mime);
  const { error: upErr } = await admin.storage.from(BUCKET).upload(path, it.bytes, { contentType: it.mime, upsert: false });
  if (upErr) {
    if (!/exist|duplicate/i.test(upErr.message)) throw upErr;
    if (await objectSize(path) !== it.bytes.length) throw new Error('HASH_PATH_MISMATCH');
    return { path, uploaded: false };
  }
  return { path, uploaded: true };
}

// 釋放檔案：刪除前再次確認沒有任何紀錄引用，才刪實體檔案；查詢失敗時一律不刪。回傳實際刪除的路徑
export async function releaseFiles(paths: string[]) {
  const uniq = [...new Set(paths.filter(Boolean))];
  if (!uniq.length) return [] as string[];
  const { data, error } = await admin.from('image_studio_images').select('storage_path').in('storage_path', uniq);
  if (error) { console.error('image-studio release check failed', error.code || 'error'); return []; }
  const used = new Set((data ?? []).map((r) => String(r.storage_path)));
  const free = uniq.filter((p) => !used.has(p));
  if (!free.length) return [];
  const { error: rmErr } = await admin.storage.from(BUCKET).remove(free);
  if (rmErr) { console.error('image-studio remove failed', rmErr.name || 'error'); return []; }
  return free;
}

// 孤立檔案：Storage 有、但沒有任何紀錄引用，且超過 1 天（RPC 只開放服務金鑰）；只清新機制建立的（以雜湊命名），舊檔只列報告
export async function sweepOrphans(limit = 50) {
  const { data, error } = await admin.rpc('image_studio_orphans', { p_limit: limit });
  if (error) return 0; // 尚未執行 SQL：略過
  const names = ((data ?? []) as { name: string }[]).map((r) => r.name).filter(isHashPath);
  return (await releaseFiles(names)).length;
}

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

export async function signUrls(paths: string[]) {
  if (!paths.length) return new Map<string, string>();
  const { data, error } = await admin.storage.from(BUCKET).createSignedUrls(paths, SIGN_SECONDS);
  if (error) { console.error('image-studio sign failed', error.name); return new Map<string, string>(); }
  return new Map((data ?? []).filter((d) => d.signedUrl && d.path).map((d) => [d.path as string, d.signedUrl]));
}

// 存檔並回傳 [{ id, url }]（順序與 images 相同）；任何一步失敗回傳空陣列
// 每張圖：計算 SHA-256 → 引用或上傳 → 新增一筆紀錄（版本，各自保存提示詞、模型、參數）
// 同一次請求（usage）重複存檔（例如同時兩次查詢完成）由資料庫唯一約束擋下，改回傳已存的紀錄
export async function saveImages(meta: SaveMeta, images: ImageBlob[]): Promise<{ id: string; url: string }[]> {
  if (!meta.userId || !images.length) return [];
  const userId = meta.userId;
  try {
    const valid = images.filter((im) => EXT[im.mime] && im.bytes.length <= MAX_BYTES);
    const items = await Promise.all(valid.map(async (im, i) => ({ ...im, index: i + 1, sha: await sha256Hex(im.bytes) })));
    const paths: string[] = [];
    for (const it of items) paths.push((await storeBlob(userId, it)).path); // 依序處理：同一批有相同內容時第二張直接引用
    const total = items.length;
    const input = meta.input || {};
    const { prompt, ...params } = input;
    const layer = meta.kind === 'layer'; // 圖層：layer_index 從 0（背景）開始，不算系列
    const rows = items.map((it, i) => ({
      user_id: userId, usage_id: meta.usageId ?? null, kind: meta.kind, source_id: meta.sourceId ?? null, provider: meta.provider, model: meta.model,
      mode: meta.mode ?? null, prompt: typeof prompt === 'string' ? prompt.slice(0, 5000) : null, params, storage_path: paths[i], sha256: it.sha, mime: it.mime, bytes: it.bytes.length,
      series_index: !layer && total > 1 ? it.index : null, series_total: !layer && total > 1 ? total : null,
      ...(layer ? { layer_index: it.index - 1 } : {}),
      ...(meta.characterId ? { character_id: meta.characterId } : {}), // 用哪個角色生成（未用角色時不送，相容尚未更新的資料庫）
    }));
    let { data: saved, error } = await admin.from('image_studio_images').insert(rows).select('id,storage_path');
    if (missingColumn(error)) ({ data: saved, error } = await admin.from('image_studio_images').insert(rows.map(({ sha256: _s, ...r }) => r)).select('id,storage_path'));
    if (error?.code === '23505' && meta.usageId) { // 這次請求已存過：回傳已存的紀錄
      const order = layer ? 'layer_index' : 'series_index';
      ({ data: saved, error } = await admin.from('image_studio_images').select('id,storage_path').eq('usage_id', meta.usageId).eq('kind', meta.kind).order(order, { ascending: true }));
    }
    if (error) throw error;
    const list = (saved ?? []).map((r) => ({ id: String(r.id), path: String(r.storage_path) }));
    const urls = await signUrls(list.map((r) => r.path));
    return list.filter((r) => urls.has(r.path)).map((r) => ({ id: r.id, url: urls.get(r.path)! }));
  } catch (e) {
    console.error('image-studio save failed', (e as Error)?.message?.slice(0, 80) || 'error');
    return [];
  }
}

// Higgsfield 完成：依 request_id 找使用紀錄；已存過就直接回傳，否則下載後存檔
export async function saveHiggsfieldResult(requestId: string, imageUrls: string[]) {
  try {
    const { data: usage } = await admin.from('image_studio_usage').select('id,user_id,model,input,mode').eq('request_id', requestId).limit(1);
    // deno-lint-ignore no-explicit-any
    const characterId = typeof (usage?.[0]?.input as any)?.character_id === 'string' ? String((usage![0].input as any).character_id) : null;
    const u = usage?.[0];
    if (!u?.user_id || !imageUrls.length) return [];
    const { data: existing } = await admin.from('image_studio_images').select('id,storage_path,series_index').eq('usage_id', u.id).order('series_index', { ascending: true });
    if (existing?.length) {
      const urls = await signUrls(existing.map((r) => String(r.storage_path)));
      return existing.filter((r) => urls.has(String(r.storage_path))).map((r) => ({ id: String(r.id), url: urls.get(String(r.storage_path))! }));
    }
    const blobs = (await Promise.all(imageUrls.map(downloadImage))).filter((b): b is ImageBlob => !!b);
    if (blobs.length !== imageUrls.length) return [];
    const { character_id: _c, ...input } = (u.input || {}) as Record<string, unknown>;
    return saveImages({ userId: u.user_id, usageId: u.id, kind: 'generate', provider: 'higgsfield', model: u.model, mode: u.mode, input, characterId }, blobs);
  } catch (e) {
    console.error('image-studio higgsfield save failed', (e as Error)?.name || 'error');
    return [];
  }
}

// 清除 30 天前、未加星號的圖（一次最多 limit 張）
export async function cleanupExpired(limit = 100) {
  try {
    const before = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString();
    const { data } = await admin.from('image_studio_images').select('id').eq('pinned', false).lt('created_at', before).limit(limit);
    let removed = 0;
    // 角色的基準圖、參考圖不自動清除（查詢失敗時這次全部略過，避免誤刪）
    const used = data?.length ? await characterRefsOf(data.map((r) => String(r.id))).catch(() => null) : new Map();
    const ids = used ? (data ?? []).map((r) => String(r.id)).filter((id) => !used.has(id)) : [];
    if (ids.length) {
      // 先刪紀錄（再確認仍未加星號），再釋放沒有其他紀錄引用的檔案（例如另一個已加星號的版本仍在用）
      const { data: gone, error } = await admin.from('image_studio_images').delete().in('id', ids).eq('pinned', false).select('id,storage_path');
      if (error) throw error;
      removed = (gone ?? []).length;
      await releaseFiles((gone ?? []).map((r) => String(r.storage_path)));
    }
    await sweepOrphans(50);
    return removed;
  } catch (e) {
    console.error('image-studio cleanup failed', (e as Error)?.name || 'error');
    return 0;
  }
}

export async function listHistory(userId: string, before: string | null, limit: number) {
  // 圖層不列在生成紀錄格子裡（選取原圖時再載入）
  // 排除已過期（未加星號且超過保存天數）的圖：清除與列表同時進行時不會列出正要刪除的檔案
  const cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString();
  let q = admin.from('image_studio_images').select(COLUMNS).eq('user_id', userId).not('kind', 'in', '(layer,reference)').or(`pinned.eq.true,created_at.gte.${cutoff}`).order('created_at', { ascending: false }).limit(limit + 1);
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

// 刪除：原圖的圖層與子孫圖層一起刪除；先刪紀錄（版本），再釋放沒有其他版本引用的檔案
export async function deleteImage(userId: string, id: string) {
  const row = await ownImage(userId, id);
  if (!row) throw new ApiError(404, '找不到這張圖', 'NOT_FOUND');
  // 連同所有子孫圖層（外鍵為 ON DELETE SET NULL，不會自動刪除）
  const layers = await descendantLayers(userId, id);
  // 角色正在使用的圖不能直接刪除
  const used = await characterRefsOf([id, ...layers.map((r) => r.id)]).catch(() => { throw new ApiError(500, '刪除失敗，請稍後再試', 'DB_ERROR'); });
  if (used.size) throw new ApiError(409, `這張圖是角色「${[...used.values()][0]}」的基準圖或參考圖，請先在角色庫更換`, 'IN_USE');
  if (layers.length) {
    const { error } = await admin.from('image_studio_images').delete().in('id', layers.map((r) => r.id)).eq('user_id', userId).eq('kind', 'layer');
    if (error) throw new ApiError(500, '刪除失敗，請稍後再試', 'DB_ERROR');
  }
  const { error } = await admin.from('image_studio_images').delete().eq('id', id).eq('user_id', userId);
  if (error) throw new ApiError(500, '刪除失敗，請稍後再試', 'DB_ERROR');
  // 檔案刪除失敗不影響結果：沒有紀錄引用的新檔會在孤立檔案檢查時清除
  await releaseFiles([String(row.storage_path), ...layers.map((r) => r.storage_path)]);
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

// ── 去重報告（不刪除、不搬移任何檔案）──
// 1. 補算舊紀錄的 SHA-256：下載檔案計算後只寫入 sha256 欄位（一次最多 limit 個檔案，remaining＞0 時再呼叫一次）
// 2. 重複：同一使用者、同一雜湊卻存在不同檔案（舊機制留下的）→ 列出可節省的空間
// 3. 共用：多個版本引用同一檔案（新機制）→ 列出省下的空間
// 4. 孤立檔案：Storage 有、沒有任何紀錄引用（新機制的會自動清除；舊檔只列出）
export async function storageReport(scopeUserId: string | null, limit = 40) {
  const base = () => { const q = admin.from('image_studio_images').select('id,user_id,storage_path,sha256,bytes,mime,created_at'); return scopeUserId ? q.eq('user_id', scopeUserId) : q; };
  const { data: todo, error: e1 } = await base().is('sha256', null).limit(limit);
  if (e1) throw new ApiError(missingColumn(e1) ? 503 : 500, missingColumn(e1) ? '資料庫尚未更新：請先在 SQL Editor 執行圖片去重的 SQL' : '讀取紀錄失敗', missingColumn(e1) ? 'DB_OUTDATED' : 'DB_ERROR');
  const byPath = new Map<string, string | null>(); // 同一檔案只下載一次
  let hashed = 0; const missing: string[] = [];
  for (const r of todo ?? []) {
    const path = String(r.storage_path);
    if (!byPath.has(path)) {
      const { data: blob, error } = await admin.storage.from(BUCKET).download(path);
      byPath.set(path, error || !blob ? null : await sha256Hex(new Uint8Array(await blob.arrayBuffer())));
    }
    const sha = byPath.get(path);
    if (!sha) { missing.push(path); continue; }
    const { error } = await admin.from('image_studio_images').update({ sha256: sha }).eq('id', String(r.id)).is('sha256', null);
    if (!error) hashed++;
  }
  const { count: remaining } = await (scopeUserId ? admin.from('image_studio_images').select('id', { count: 'exact', head: true }).eq('user_id', scopeUserId) : admin.from('image_studio_images').select('id', { count: 'exact', head: true })).is('sha256', null);
  const { data: all, error: e2 } = await base().not('sha256', 'is', null).limit(10000);
  if (e2) throw new ApiError(500, '讀取紀錄失敗', 'DB_ERROR');
  const groups = new Map<string, { sha256: string; user_id: string; paths: Map<string, number>; versions: number }>();
  for (const r of all ?? []) {
    const k = `${r.user_id}|${r.sha256}`;
    const g = groups.get(k) ?? { sha256: String(r.sha256), user_id: String(r.user_id), paths: new Map(), versions: 0 };
    g.versions++; g.paths.set(String(r.storage_path), Number(r.bytes) || 0); groups.set(k, g);
  }
  const duplicates = [...groups.values()].filter((g) => g.paths.size > 1).map((g) => {
    const sizes = [...g.paths.values()];
    return { sha256: g.sha256, user_id: g.user_id, files: [...g.paths.keys()], versions: g.versions, wasted_bytes: sizes.reduce((a, b) => a + b, 0) - Math.max(...sizes) };
  });
  const shared = [...groups.values()].filter((g) => g.paths.size === 1 && g.versions > 1).map((g) => ({ sha256: g.sha256, user_id: g.user_id, file: [...g.paths.keys()][0], versions: g.versions, saved_bytes: [...g.paths.values()][0] * (g.versions - 1) }));
  const { data: orphanRows, error: e3 } = await admin.rpc('image_studio_orphans', { p_limit: 1000, p_min_age_hours: 0 });
  const orphans = e3 ? null : ((orphanRows ?? []) as { name: string; bytes: number; created_at: string }[])
    .filter((o) => !scopeUserId || o.name.startsWith(`${scopeUserId}/`)).map((o) => ({ ...o, auto_clean: isHashPath(o.name) }));
  return {
    hashed, remaining: remaining ?? 0, missing_files: missing,
    files: new Set((all ?? []).map((r) => String(r.storage_path))).size, versions: (all ?? []).length,
    duplicates, duplicate_wasted_bytes: duplicates.reduce((a, d) => a + d.wasted_bytes, 0),
    shared, shared_saved_bytes: shared.reduce((a, d) => a + d.saved_bytes, 0),
    orphans, orphan_bytes: orphans ? orphans.reduce((a, o) => a + (Number(o.bytes) || 0), 0) : null,
  };
}
