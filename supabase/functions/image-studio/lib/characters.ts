// 角色庫與專案（第 1 階段）：專案是分享單位（擁有者＋編輯者／檢視者），角色可放專案或只給建立者自己
// - 所有寫入都經這裡檢查權限（資料表 RLS 只開放讀取）；角色的圖片可能是其他成員上傳的，簽名網址在權限檢查後由這裡產生
// - 角色只存圖片 ID：基準圖＋最多 6 張參考圖（正面／側面／背面…）；檔案在 Storage（已去重）
// - 生成時帶入角色：基準圖與前 2 張參考圖（最多 3 張）放在參考圖最前面；Higgsfield 模型先上傳到 Higgsfield 取得網址
import { ApiError } from './http.ts';
import { admin } from './supabase.ts';
import { BUCKET, signUrls } from './history.ts';
import * as higgsfield from '../providers/higgsfield.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LOCK_KEYS = ['face', 'proportions', 'silhouette', 'palette', 'style', 'outfit', 'accessories'] as const;
export const DEFAULT_LOCKS: Record<string, boolean> = { face: true, proportions: true, silhouette: true, palette: true, style: true, outfit: false, accessories: false };
const FEATURE_KEYS = ['summary', 'face', 'hair', 'proportions', 'silhouette', 'palette', 'outfit', 'accessories', 'materials', 'style'];
const VIEWS = ['front', 'side', 'back', 'other'];
export const MAX_CHARACTER_REFS = 3; // 生成時帶入的角色圖張數上限（基準圖＋2 張設定圖），控制輸入量
const COLUMNS = 'id,project_id,owner_id,name,category,favorited_by,base_image_id,ref_ids,ref_views,features,locks,prompt,analysis_sha256,created_at,updated_at';

const need = (v: unknown, msg: string, code = 'BAD_INPUT') => { if (!v) throw new ApiError(422, msg, code); };
const idOf = (v: unknown, what: string) => { const s = String(v ?? ''); if (!UUID.test(s)) throw new ApiError(422, `${what} 格式不正確`, 'BAD_ID'); return s; };
const text = (v: unknown, max: number) => Array.from(String(v ?? '').trim()).slice(0, max).join('');
const dbFail = (e: { code?: string } | null, msg = '資料庫錯誤') => { if (e) { console.error('image-studio characters db', e.code || 'error'); throw new ApiError(500, msg, 'DB_ERROR'); } };

// ── 權限 ──
// 專案身分：owner／editor／viewer／null
export async function projectRole(userId: string, projectId: string) {
  const { data: p, error } = await admin.from('image_studio_projects').select('id,owner_id').eq('id', projectId).limit(1);
  dbFail(error);
  if (!p?.length) return null;
  if (String(p[0].owner_id) === userId) return 'owner';
  const { data: m, error: e2 } = await admin.from('image_studio_project_members').select('role').eq('project_id', projectId).eq('user_id', userId).limit(1);
  dbFail(e2);
  return m?.length ? String(m[0].role) as 'editor' | 'viewer' : null;
}
// 角色存取：建立者＝owner；專案成員依專案身分；其他人沒有權限
// deno-lint-ignore no-explicit-any
async function characterAccess(userId: string, ch: any) {
  if (String(ch.owner_id) === userId) return 'owner';
  return ch.project_id ? await projectRole(userId, String(ch.project_id)) : null;
}
const canEdit = (role: string | null) => role === 'owner' || role === 'editor';

async function loadCharacter(userId: string, id: string) {
  const { data, error } = await admin.from('image_studio_characters').select(COLUMNS).eq('id', id).limit(1);
  dbFail(error);
  const ch = data?.[0];
  const role = ch ? await characterAccess(userId, ch) : null;
  if (!ch || !role) throw new ApiError(404, '找不到這個角色', 'NOT_FOUND');
  return { ch, role };
}

// ── 同事名單（可加入專案的人：擁有「使用 AI 圖像工作室」或「權限管理」權限、帳號啟用中）──
export async function directory() {
  const { data: rp, error } = await admin.from('role_permissions').select('role_id').in('permission_key', ['ai.image_studio', 'system.permissions']);
  dbFail(error);
  const roles = [...new Set((rp ?? []).map((r) => String(r.role_id)))];
  if (!roles.length) return [];
  const { data, error: e2 } = await admin.from('profiles').select('id,name,email,color').in('role_id', roles).eq('active', true).order('name', { ascending: true }).limit(500);
  dbFail(e2);
  return (data ?? []).map((p) => ({ id: String(p.id), name: String(p.name ?? ''), email: p.email ? String(p.email) : null, color: p.color ?? null }));
}

// ── 專案 ──
export async function listProjects(userId: string) {
  const { data: own, error } = await admin.from('image_studio_projects').select('id,owner_id,name,description,archived,created_at,updated_at').eq('owner_id', userId);
  dbFail(error);
  const { data: mem, error: e2 } = await admin.from('image_studio_project_members').select('project_id,role').eq('user_id', userId);
  dbFail(e2);
  const memberOf = new Map((mem ?? []).map((m) => [String(m.project_id), String(m.role)]));
  let shared: typeof own = [];
  if (memberOf.size) {
    const { data, error: e3 } = await admin.from('image_studio_projects').select('id,owner_id,name,description,archived,created_at,updated_at').in('id', [...memberOf.keys()]);
    dbFail(e3); shared = data ?? [];
  }
  const all = [...(own ?? []).map((p) => ({ ...p, role: 'owner' })), ...(shared ?? []).map((p) => ({ ...p, role: memberOf.get(String(p.id)) }))];
  const ids = all.map((p) => String(p.id));
  const counts = new Map<string, { members: number; characters: number }>();
  if (ids.length) {
    const [{ data: ms }, { data: cs }] = await Promise.all([
      admin.from('image_studio_project_members').select('project_id').in('project_id', ids),
      admin.from('image_studio_characters').select('project_id').in('project_id', ids),
    ]);
    for (const id of ids) counts.set(id, { members: 1 + (ms ?? []).filter((m) => String(m.project_id) === id).length, characters: (cs ?? []).filter((c) => String(c.project_id) === id).length });
  }
  return all.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
    .map((p) => ({ id: String(p.id), name: String(p.name), description: p.description ?? '', archived: !!p.archived, role: p.role, ownerId: String(p.owner_id), ...counts.get(String(p.id)) }));
}

export async function saveProject(userId: string, body: Record<string, unknown>) {
  const name = text(body.name, 60); need(name, '請輸入專案名稱');
  const description = text(body.description, 500);
  if (body.id) {
    const id = idOf(body.id, '專案 id');
    if (await projectRole(userId, id) !== 'owner') throw new ApiError(403, '只有專案擁有者可以修改專案', 'FORBIDDEN');
    const { error } = await admin.from('image_studio_projects').update({ name, description, updated_at: new Date().toISOString() }).eq('id', id);
    dbFail(error);
    return { id, name, description };
  }
  const { data, error } = await admin.from('image_studio_projects').insert({ owner_id: userId, name, description }).select('id').single();
  dbFail(error);
  return { id: String(data!.id), name, description };
}

export async function deleteProject(userId: string, idRaw: unknown) {
  const id = idOf(idRaw, '專案 id');
  if (await projectRole(userId, id) !== 'owner') throw new ApiError(403, '只有專案擁有者可以刪除專案', 'FORBIDDEN');
  // 專案裡的角色回到各自建立者個人（外鍵 ON DELETE SET NULL）；成員一併移除（ON DELETE CASCADE）
  const { error } = await admin.from('image_studio_projects').delete().eq('id', id);
  dbFail(error);
}

export async function listMembers(userId: string, idRaw: unknown) {
  const id = idOf(idRaw, '專案 id');
  if (!(await projectRole(userId, id))) throw new ApiError(404, '找不到這個專案', 'NOT_FOUND');
  const { data: p } = await admin.from('image_studio_projects').select('owner_id').eq('id', id).limit(1);
  const { data: ms, error } = await admin.from('image_studio_project_members').select('user_id,role,created_at').eq('project_id', id);
  dbFail(error);
  const ids = [String(p?.[0]?.owner_id), ...(ms ?? []).map((m) => String(m.user_id))];
  const { data: people } = await admin.from('profiles').select('id,name,email,color').in('id', ids);
  const who = new Map((people ?? []).map((x) => [String(x.id), x]));
  const row = (uid: string, role: string) => ({ userId: uid, role, name: String(who.get(uid)?.name ?? ''), email: who.get(uid)?.email ?? null, color: who.get(uid)?.color ?? null });
  return [row(ids[0], 'owner'), ...(ms ?? []).map((m) => row(String(m.user_id), String(m.role)))];
}

export async function setMember(userId: string, body: Record<string, unknown>) {
  const id = idOf(body.projectId, '專案 id'); const uid = idOf(body.userId, '成員 id');
  const role = String(body.role ?? '');
  if (!['editor', 'viewer'].includes(role)) throw new ApiError(422, '成員角色只能是編輯者或檢視者', 'BAD_ROLE');
  if (await projectRole(userId, id) !== 'owner') throw new ApiError(403, '只有專案擁有者可以管理成員', 'FORBIDDEN');
  if (uid === userId) throw new ApiError(422, '擁有者不需要加入成員', 'BAD_MEMBER');
  if (!(await directory()).some((p) => p.id === uid)) throw new ApiError(422, '這位同事沒有「使用 AI 圖像工作室」權限，請先在權限管理指派', 'NO_PERMISSION');
  const { error } = await admin.from('image_studio_project_members').upsert({ project_id: id, user_id: uid, role, added_by: userId }, { onConflict: 'project_id,user_id' });
  dbFail(error);
}

export async function removeMember(userId: string, body: Record<string, unknown>) {
  const id = idOf(body.projectId, '專案 id'); const uid = idOf(body.userId, '成員 id');
  const role = await projectRole(userId, id);
  if (role !== 'owner' && uid !== userId) throw new ApiError(403, '只有專案擁有者可以移除成員', 'FORBIDDEN'); // 成員可以自己退出
  const { error } = await admin.from('image_studio_project_members').delete().eq('project_id', id).eq('user_id', uid);
  dbFail(error);
}

// ── 角色 ──
async function imagePaths(ids: string[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return new Map();
  const { data, error } = await admin.from('image_studio_images').select('id,storage_path').in('id', uniq);
  dbFail(error);
  return new Map((data ?? []).map((r) => [String(r.id), String(r.storage_path)]));
}
// deno-lint-ignore no-explicit-any
const shape = (ch: any, role: string | null, userId: string, urls: Map<string, string | null>, paths: Map<string, string>) => {
  const url = (id: string | null) => (id && paths.has(id) ? urls.get(paths.get(id)!) ?? null : null);
  const refs = (ch.ref_ids ?? []).map((id: string, i: number) => ({ id: String(id), view: String(ch.ref_views?.[i] ?? 'other'), url: url(String(id)) }));
  return {
    id: String(ch.id), projectId: ch.project_id ? String(ch.project_id) : null, ownerId: String(ch.owner_id), name: String(ch.name), category: ch.category ?? '',
    favorite: (ch.favorited_by ?? []).map(String).includes(userId), baseImageId: ch.base_image_id ? String(ch.base_image_id) : null, baseUrl: url(ch.base_image_id ? String(ch.base_image_id) : null),
    refs, features: ch.features ?? {}, locks: { ...DEFAULT_LOCKS, ...(ch.locks ?? {}) }, prompt: ch.prompt ?? '', role, canEdit: canEdit(role), updatedAt: ch.updated_at ?? null,
  };
};

export async function listCharacters(userId: string) {
  const projects = await listProjects(userId);
  const pids = projects.map((p) => p.id);
  const { data: own, error } = await admin.from('image_studio_characters').select(COLUMNS).eq('owner_id', userId).order('updated_at', { ascending: false }).limit(200);
  dbFail(error);
  let shared: typeof own = [];
  if (pids.length) {
    const { data, error: e2 } = await admin.from('image_studio_characters').select(COLUMNS).in('project_id', pids).neq('owner_id', userId).order('updated_at', { ascending: false }).limit(200);
    dbFail(e2); shared = data ?? [];
  }
  const roleOf = new Map(projects.map((p) => [p.id, p.role as string]));
  const all = [...(own ?? []), ...(shared ?? [])];
  const paths = await imagePaths(all.map((c) => (c.base_image_id ? String(c.base_image_id) : '')));
  const urls = await signUrls([...paths.values()]);
  return all.map((c) => shape(c, String(c.owner_id) === userId ? 'owner' : roleOf.get(String(c.project_id)) ?? null, userId, urls, paths))
    .map(({ refs: _r, ...c }) => c); // 列表不含參考圖（開啟時再載入）
}

export async function getCharacter(userId: string, idRaw: unknown) {
  const { ch, role } = await loadCharacter(userId, idOf(idRaw, '角色 id'));
  const paths = await imagePaths([ch.base_image_id ? String(ch.base_image_id) : '', ...(ch.ref_ids ?? []).map(String)]);
  const urls = await signUrls([...paths.values()]);
  return shape(ch, role, userId, urls, paths);
}

// 圖片可否放進角色：自己的圖，或已在這個角色裡的圖（其他成員先前放的）
async function checkImages(userId: string, ids: string[], keep: Set<string>) {
  const fresh = [...new Set(ids)].filter((id) => !keep.has(id));
  if (!fresh.length) return;
  const { data, error } = await admin.from('image_studio_images').select('id').in('id', fresh).eq('user_id', userId);
  dbFail(error);
  if ((data ?? []).length !== fresh.length) throw new ApiError(422, '只能使用自己生成或上傳的圖片', 'BAD_IMAGE');
}

export async function saveCharacter(userId: string, body: Record<string, unknown>) {
  const name = text(body.name, 40); need(name, '請輸入角色名稱');
  const projectId = body.projectId ? idOf(body.projectId, '專案 id') : null;
  if (projectId && !canEdit(await projectRole(userId, projectId))) throw new ApiError(403, '沒有在這個專案新增或修改角色的權限', 'FORBIDDEN');
  const baseImageId = body.baseImageId ? idOf(body.baseImageId, '基準圖 id') : null;
  need(baseImageId, '請指定角色基準圖', 'NEED_BASE');
  // deno-lint-ignore no-explicit-any
  const refsIn = (Array.isArray(body.refs) ? body.refs : []) as any[];
  if (refsIn.length > 6) throw new ApiError(422, '參考圖最多 6 張', 'TOO_MANY_REFS');
  const refs = refsIn.map((r) => ({ id: idOf(r?.id, '參考圖 id'), view: VIEWS.includes(String(r?.view)) ? String(r.view) : 'other' })).filter((r) => r.id !== baseImageId);
  // deno-lint-ignore no-explicit-any
  const featuresIn = (body.features && typeof body.features === 'object' ? body.features : {}) as Record<string, any>;
  const features: Record<string, unknown> = Object.fromEntries(FEATURE_KEYS.map((k) => [k, text(featuresIn[k], 200)]));
  features.colors = (Array.isArray(featuresIn.colors) ? featuresIn.colors : []).map(String).filter((c: string) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 8).map((c: string) => c.toLowerCase());
  // deno-lint-ignore no-explicit-any
  const locksIn = (body.locks && typeof body.locks === 'object' ? body.locks : {}) as Record<string, any>;
  const locks = Object.fromEntries(LOCK_KEYS.map((k) => [k, typeof locksIn[k] === 'boolean' ? locksIn[k] : DEFAULT_LOCKS[k]]));
  const analysis = /^[0-9a-f]{64}$/.test(String(body.analysisSha256 ?? '')) ? String(body.analysisSha256) : null;
  const row = { name, category: text(body.category, 30) || null, project_id: projectId, base_image_id: baseImageId, ref_ids: refs.map((r) => r.id), ref_views: refs.map((r) => r.view), features, locks, prompt: text(body.prompt, 2000) || null, analysis_sha256: analysis, updated_at: new Date().toISOString() };

  if (body.id) {
    const { ch, role } = await loadCharacter(userId, idOf(body.id, '角色 id'));
    if (!canEdit(role)) throw new ApiError(403, '沒有修改這個角色的權限（檢視者只能使用角色生成）', 'FORBIDDEN');
    // 移到別的專案：只有角色建立者或原專案擁有者
    if ((ch.project_id ? String(ch.project_id) : null) !== projectId && role !== 'owner' && !(ch.project_id && await projectRole(userId, String(ch.project_id)) === 'owner')) throw new ApiError(403, '只有角色建立者或專案擁有者可以移動角色', 'FORBIDDEN');
    // 基準圖：未經使用者確認不得覆蓋
    if (ch.base_image_id && String(ch.base_image_id) !== baseImageId && body.confirmBase !== true) throw new ApiError(409, '要更換角色基準圖嗎？之後生成都會以新的基準圖為準', 'CONFIRM_BASE');
    await checkImages(userId, [baseImageId!, ...refs.map((r) => r.id)], new Set([String(ch.base_image_id ?? ''), ...(ch.ref_ids ?? []).map(String)]));
    const { error } = await admin.from('image_studio_characters').update(row).eq('id', String(ch.id));
    dbFail(error);
    return getCharacter(userId, ch.id);
  }
  await checkImages(userId, [baseImageId!, ...refs.map((r) => r.id)], new Set());
  const { data, error } = await admin.from('image_studio_characters').insert({ ...row, owner_id: userId }).select('id').single();
  dbFail(error);
  return getCharacter(userId, data!.id);
}

export async function deleteCharacter(userId: string, idRaw: unknown) {
  const { ch, role } = await loadCharacter(userId, idOf(idRaw, '角色 id'));
  const projectOwner = ch.project_id ? (await projectRole(userId, String(ch.project_id))) === 'owner' : false;
  if (role !== 'owner' && !projectOwner) throw new ApiError(403, '只有角色建立者或專案擁有者可以刪除角色', 'FORBIDDEN');
  const { error } = await admin.from('image_studio_characters').delete().eq('id', String(ch.id));
  dbFail(error);
}

export async function favoriteCharacter(userId: string, idRaw: unknown, on: boolean) {
  const { ch } = await loadCharacter(userId, idOf(idRaw, '角色 id'));
  const set = new Set((ch.favorited_by ?? []).map(String));
  if (on) set.add(userId); else set.delete(userId);
  const { error } = await admin.from('image_studio_characters').update({ favorited_by: [...set] }).eq('id', String(ch.id));
  dbFail(error);
  return on;
}

// 被角色引用的圖片（基準圖或參考圖）：回傳 圖片 ID → 角色名稱
export async function characterRefsOf(imageIds: string[]) {
  const ids = [...new Set(imageIds.filter((x) => UUID.test(x)))];
  if (!ids.length) return new Map<string, string>();
  const { data, error } = await admin.from('image_studio_characters').select('name,base_image_id,ref_ids').or(`base_image_id.in.(${ids.join(',')}),ref_ids.ov.{${ids.join(',')}}`);
  if (error) throw error;
  const out = new Map<string, string>();
  for (const c of data ?? []) for (const id of [c.base_image_id, ...(c.ref_ids ?? [])].map(String)) if (ids.includes(id) && !out.has(id)) out.set(id, String(c.name));
  return out;
}

// ── 生成時帶入角色 ──
// 回傳要放在最前面的角色參考圖網址（基準圖＋前 2 張參考圖）；Nano Banana 3 用簽名網址（伺服器自己下載），Higgsfield 先上傳取得網址
// 依當次需求挑選角色圖：基準圖一定在第一張；其餘依視角（正面／側面／背面）與本次要求相符者優先，不送全部角色圖與歷史版本
// count：本次要帶幾張（預設 1＝只帶基準圖，上限 MAX_CHARACTER_REFS 或資源設定）；內容相同的圖（同一個 SHA-256 檔案）只送一次
export function pickCharacterRefs(ch: { base_image_id?: unknown; ref_ids?: unknown[]; ref_views?: unknown[] }, count: number, view = '') {
  const want = /front/.test(view) ? 'front' : /side|three-quarter/.test(view) ? 'side' : /back/.test(view) ? 'back' : '';
  const refs = (ch.ref_ids ?? []).map((id, i) => ({ id: String(id), view: String(ch.ref_views?.[i] ?? 'other'), i }));
  refs.sort((a, b) => (Number(b.view === want) - Number(a.view === want)) || a.i - b.i);
  const ids = [ch.base_image_id ? String(ch.base_image_id) : '', ...refs.map((r) => r.id)].filter(Boolean);
  return [...new Set(ids)].slice(0, Math.max(1, count));
}

// 只讀取角色（含使用權限檢查），供「相同參數」比對挑選角色圖
export async function characterForRefs(userId: string, idRaw: unknown) {
  const { ch } = await loadCharacter(userId, idOf(idRaw, '角色 id'));
  return ch;
}

export async function characterImageUrls(userId: string, idRaw: unknown, provider: 'google' | 'higgsfield', opts: { count?: number; view?: string } = {}) {
  const { ch } = await loadCharacter(userId, idOf(idRaw, '角色 id'));
  const ids = pickCharacterRefs(ch, Math.min(opts.count ?? 1, MAX_CHARACTER_REFS), opts.view ?? '');
  if (!ch.base_image_id || !ids.length) throw new ApiError(422, '這個角色還沒有基準圖', 'NEED_BASE');
  const paths = await imagePaths(ids);
  const ordered = [...new Set(ids.map((id) => paths.get(id)).filter((p): p is string => !!p))];
  if (provider === 'google') {
    const urls = await signUrls(ordered);
    return { characterId: String(ch.id), ids, urls: ordered.map((p) => urls.get(p)).filter((u): u is string => !!u) };
  }
  const out: string[] = [];
  for (const p of ordered) {
    const { data: blob, error } = await admin.storage.from(BUCKET).download(p);
    if (error || !blob) throw new ApiError(502, '讀取角色圖片失敗，請稍後再試', 'STORAGE_ERROR');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const type = blob.type || (p.endsWith('.jpg') ? 'image/jpeg' : p.endsWith('.webp') ? 'image/webp' : 'image/png');
    let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    out.push(await higgsfield.upload(`data:${type};base64,${btoa(bin)}`, type));
  }
  return { characterId: String(ch.id), ids, urls: out };
}
