// Notion 文件同步：Edge Function 共用程式（notion-sync-auth、notion-sync-api、notion-sync-run）
// - 授權憑證只在後端：以 service_role 呼叫 ns_credentials（Vault 解密）／ns_save_credentials（Vault 加密）
// - Notion API 每秒約 3 次上限：每次呼叫間隔 350ms，429 依 Retry-After 等待
// - Google：drive.file 範圍，只能存取使用者在選擇器點選過的資料夾與系統建立的文件
import { createClient } from 'npm:@supabase/supabase-js@2';
import { contentKey, countBlocks, notionToHtml } from './notionHtml.js';

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const envKey = (name: string, legacy: string) => {
  try { const k = JSON.parse(Deno.env.get(name) ?? '{}').default; if (k) return k as string; } catch { /* 使用舊金鑰 */ }
  return Deno.env.get(legacy)!;
};
export const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SECRET_KEY = envKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
const PUBLISHABLE_KEY = envKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
export const admin = createClient(SUPABASE_URL, SECRET_KEY, opts);
export const userClient = (auth: string) => createClient(SUPABASE_URL, PUBLISHABLE_KEY, { ...opts, global: { headers: { Authorization: auth } } });

export const ENV = {
  notionId: Deno.env.get('NOTION_CLIENT_ID') || '',
  notionSecret: Deno.env.get('NOTION_CLIENT_SECRET') || '',
  googleId: Deno.env.get('GOOGLE_CLIENT_ID') || '',
  googleSecret: Deno.env.get('GOOGLE_CLIENT_SECRET') || '',
  pickerKey: Deno.env.get('GOOGLE_PICKER_API_KEY') || '',
  projectNumber: Deno.env.get('GOOGLE_PROJECT_NUMBER') || '',
};
export const REDIRECT_URI = `${SUPABASE_URL}/functions/v1/notion-sync-auth`;
export const NOTION_VERSION = '2022-06-28';
export const GOOGLE_SCOPE = 'openid email https://www.googleapis.com/auth/drive.file';

// 授權完成後只能導回系統自己的網址（避免被當成任意轉址）：
// 預設 GitHub Pages 與本機開發；其他網址以 Secret NS_ALLOWED_ORIGINS（逗號分隔的 origin）加入
const DEFAULT_ORIGINS = ['https://haogary.github.io'];
export function isAllowedReturnUrl(raw: string, extra = Deno.env.get('NS_ALLOWED_ORIGINS') || '') {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)) return true;
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const allowed = [...DEFAULT_ORIGINS, ...extra.split(',').map((x) => x.trim().replace(/\/$/, '')).filter(Boolean)];
  return allowed.includes(u.origin);
}

// 後端下載圖片時只連公開網址（避免頁面中的圖片網址被用來存取內部服務）
export function isPublicImageUrl(raw: string) {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  const h = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (/^(localhost|metadata|metadata\.google\.internal)$|\.(internal|local|localhost)$/.test(h)) return false;
  const v4 = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127) || a >= 224);
  }
  if (h.includes(':')) return false; // IPv6 位址一律不下載（Notion 圖片網址都是網域名稱）
  return true;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = 'ERROR', public retryable = false) { super(message); }
}
export const errorResponse = (e: unknown) => {
  const er = e instanceof ApiError ? e : new ApiError(500, '系統錯誤，請稍後再試', 'INTERNAL');
  if (!(e instanceof ApiError)) console.error(e);
  return json(er.status, { error: { message: er.message, code: er.code } });
};
// Postgres 自訂錯誤：errcode 'PT<status>'，hint 為錯誤代碼
export const fromDb = (err: { code?: string; message?: string; hint?: string }) => {
  const m = /^PT(\d{3})$/.exec(err.code || '');
  return new ApiError(m ? Number(m[1]) : 500, err.message || '資料庫錯誤', err.hint || 'DB_ERROR');
};
export async function userRpc(auth: string, name: string, args?: Record<string, unknown>) {
  const { data, error } = await userClient(auth).rpc(name, args);
  if (error) throw fromDb(error);
  return data;
}
export async function svcRpc(name: string, args?: Record<string, unknown>) {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw fromDb(error);
  return data;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── 憑證 ─────────────────────────────────────────
type Cred = { token: Record<string, any>; label: string; status: string } | null;
async function loadCred(userId: string, provider: 'notion' | 'google'): Promise<Cred> {
  return await svcRpc('ns_credentials', { p_user: userId, p_provider: provider });
}
async function saveToken(userId: string, provider: string, token: unknown) {
  await svcRpc('ns_save_credentials', { p_user: userId, p_provider: provider, p_token: token, p_label: '', p_account: null, p_scopes: '' });
}
async function markInvalid(userId: string, provider: string) {
  await svcRpc('ns_mark_invalid', { p_user: userId, p_provider: provider });
}

// ── Notion ───────────────────────────────────────
export class Notion {
  private last = 0;
  constructor(private userId: string, private token: Record<string, any>) {}
  static async forUser(userId: string) {
    const c = await loadCred(userId, 'notion');
    if (!c) throw new ApiError(409, '尚未連結 Notion 帳號', 'NOTION_NOT_CONNECTED');
    if (c.status !== 'ok') throw new ApiError(409, 'Notion 授權已失效，請重新連結 Notion', 'NOTION_AUTH');
    return new Notion(userId, c.token);
  }
  private async refresh() {
    if (!this.token.refresh_token) return false;
    const res = await fetch('https://api.notion.com/v1/oauth/token', {
      method: 'POST', headers: { Authorization: `Basic ${btoa(`${ENV.notionId}:${ENV.notionSecret}`)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: this.token.refresh_token }),
    });
    if (!res.ok) return false;
    const t = await res.json();
    this.token = { ...this.token, ...t };
    await saveToken(this.userId, 'notion', this.token);
    return true;
  }
  async get(path: string, retried = false): Promise<any> {
    const wait = 350 - (Date.now() - this.last);
    if (wait > 0) await sleep(wait);
    this.last = Date.now();
    const res = await fetch(`https://api.notion.com/v1${path}`, {
      headers: { Authorization: `Bearer ${this.token.access_token}`, 'Notion-Version': NOTION_VERSION },
    });
    if (res.status === 429 && !retried) { await sleep(Math.min(Number(res.headers.get('Retry-After') || 2), 10) * 1000); return this.get(path, true); }
    if (res.status === 401) {
      if (!retried && await this.refresh()) return this.get(path, true);
      await markInvalid(this.userId, 'notion');
      throw new ApiError(409, 'Notion 授權已失效，請重新連結 Notion', 'NOTION_AUTH');
    }
    const body = await res.json().catch(() => ({}));
    if (res.status === 404 || (res.status === 400 && body.code === 'validation_error' && /page|block/i.test(body.message || ''))) {
      throw new ApiError(404, '找不到這個 Notion 頁面，或頁面沒有分享給整合：請在 Notion 頁面右上角「⋯ → 連線」加入本系統的整合', 'NOTION_NOT_FOUND');
    }
    if (res.status === 403) throw new ApiError(403, '整合沒有讀取這個 Notion 頁面的權限', 'NOTION_FORBIDDEN');
    if (!res.ok) throw new ApiError(502, `Notion 服務暫時無法使用（HTTP ${res.status}）`, 'NOTION_ERROR', true);
    return body;
  }
  async page(id: string) {
    const p = await this.get(`/pages/${id}`);
    const prop = Object.values(p.properties || {}).find((x: any) => x?.type === 'title') as any;
    const title = (prop?.title || []).map((t: any) => t.plain_text).join('') || '未命名頁面';
    return { id: p.id, title, url: p.url, editedAt: p.last_edited_time as string, archived: !!(p.archived || p.in_trash) };
  }
  // 遞迴讀取所有區塊（深度 8 層、最多 5,000 個）
  async blocks(id: string, depth = 0, state = { n: 0 }): Promise<any[]> {
    const out: any[] = [];
    let cursor: string | undefined;
    do {
      const r = await this.get(`/blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`);
      for (const b of r.results || []) {
        state.n += 1;
        if (state.n > 5000) throw new ApiError(413, '頁面超過 5,000 個區塊，請拆成多個頁面同步', 'TOO_LARGE');
        if (b.has_children && depth < 8 && b.type !== 'child_page' && b.type !== 'child_database') b.children = await this.blocks(b.id, depth + 1, state);
        out.push(b);
      }
      cursor = r.has_more ? r.next_cursor : undefined;
    } while (cursor);
    return out;
  }
}

// ── Google ───────────────────────────────────────
export class Google {
  private access = '';
  private expires = 0;
  constructor(private userId: string, private token: Record<string, any>) {}
  static async forUser(userId: string) {
    const c = await loadCred(userId, 'google');
    if (!c) throw new ApiError(409, '尚未連結 Google 帳號', 'GOOGLE_NOT_CONNECTED');
    if (c.status !== 'ok') throw new ApiError(409, 'Google 授權已失效，請重新連結 Google', 'GOOGLE_AUTH');
    return new Google(userId, c.token);
  }
  async accessToken() {
    if (this.access && Date.now() < this.expires - 60_000) return { token: this.access, expiresAt: this.expires };
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: ENV.googleId, client_secret: ENV.googleSecret, refresh_token: this.token.refresh_token, grant_type: 'refresh_token' }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) {
      if (body.error === 'invalid_grant') { await markInvalid(this.userId, 'google'); throw new ApiError(409, 'Google 授權已失效或被撤銷，請重新連結 Google', 'GOOGLE_AUTH'); }
      throw new ApiError(502, 'Google 授權服務暫時無法使用', 'GOOGLE_ERROR', true);
    }
    this.access = body.access_token; this.expires = Date.now() + (body.expires_in || 3600) * 1000;
    return { token: this.access, expiresAt: this.expires };
  }
  async call(url: string, init: RequestInit = {}) {
    const { token } = await this.accessToken();
    const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
    if (res.ok) return res.status === 204 ? null : res.json();
    const body = await res.json().catch(() => ({}));
    const reason = body?.error?.errors?.[0]?.reason || '';
    if (res.status === 404) throw new ApiError(404, 'Google 找不到這個資料夾或文件', 'GOOGLE_NOT_FOUND');
    if (res.status === 401) { await markInvalid(this.userId, 'google'); throw new ApiError(409, 'Google 授權已失效，請重新連結 Google', 'GOOGLE_AUTH'); }
    if (res.status === 403 && /rateLimit|userRateLimit/i.test(reason)) throw new ApiError(503, 'Google 服務忙碌中，稍後自動重試', 'GOOGLE_BUSY', true);
    if (res.status === 403 && /storageQuota/i.test(reason)) throw new ApiError(507, 'Google 雲端硬碟空間不足', 'GOOGLE_QUOTA');
    if (res.status === 403) throw new ApiError(403, '沒有權限寫入這個資料夾或文件', 'GOOGLE_FORBIDDEN');
    if (res.status === 429 || res.status >= 500) throw new ApiError(503, `Google 服務暫時無法使用（HTTP ${res.status}）`, 'GOOGLE_BUSY', true);
    throw new ApiError(502, body?.error?.message || `Google 回應錯誤（HTTP ${res.status}）`, 'GOOGLE_ERROR');
  }
  async folder(id: string) {
    const f = await this.call(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,name,mimeType,trashed,capabilities(canAddChildren)&supportsAllDrives=true`);
    if (f.mimeType !== 'application/vnd.google-apps.folder') throw new ApiError(422, '這個網址不是資料夾', 'NOT_FOLDER');
    if (f.trashed) throw new ApiError(422, '這個資料夾在垃圾桶中', 'FOLDER_TRASHED');
    if (f.capabilities && f.capabilities.canAddChildren === false) throw new ApiError(403, '你在這個資料夾沒有新增檔案的權限', 'GOOGLE_FORBIDDEN');
    return { folderId: f.id as string, name: f.name as string };
  }
  async docExists(id: string) {
    try {
      const f = await this.call(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,trashed&supportsAllDrives=true`);
      return !f.trashed;
    } catch (e) { if (e instanceof ApiError && e.code === 'GOOGLE_NOT_FOUND') return false; throw e; }
  }
  // 找出這個任務先前建立、但沒來得及記錄到資料庫的文件（例如寫入後執行被中斷），避免重複建立
  async findTaskDoc(folderId: string, taskId: string): Promise<string | null> {
    const q = `appProperties has { key='nsTaskId' and value='${taskId}' } and '${folderId}' in parents and trashed = false`;
    const r = await this.call(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({
      q, fields: 'files(id)', pageSize: '1', orderBy: 'createdTime', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' })}`);
    return r?.files?.[0]?.id || null;
  }
  // HTML 上傳後由 Google Drive 轉成 Google 文件；docId 有值時覆寫同一份文件（ID、網址不變）
  // 文件帶 appProperties.nsTaskId，之後可用 findTaskDoc 找回
  async writeDoc({ docId, folderId, name, html, taskId }: { docId?: string | null; folderId: string; name: string; html: string; taskId: string }) {
    const boundary = `ns${crypto.randomUUID().replace(/-/g, '')}`;
    const appProperties = { nsTaskId: taskId };
    const meta = docId ? { name, appProperties } : { name, mimeType: 'application/vnd.google-apps.document', parents: [folderId], appProperties };
    const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`
      + `--${boundary}\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n${html}\r\n--${boundary}--`;
    const url = docId
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(docId)}?uploadType=multipart&supportsAllDrives=true&fields=id`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id';
    const r = await this.call(url, { method: docId ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
    return r.id as string;
  }
  async docInfo(id: string) {
    return await this.call(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(id)}?fields=documentId,title,revisionId`);
  }
  async trash(id: string) {
    await this.call(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?supportsAllDrives=true`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }),
    });
  }
}

// 只下載公開 https 網址；轉址時每一站都重新檢查（最多 3 次）
async function fetchPublic(url: string): Promise<Response | null> {
  for (let i = 0; i < 4; i++) {
    if (!isPublicImageUrl(url)) return null;
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: 'manual' });
    if (res.status < 300 || res.status >= 400) return res;
    const next = res.headers.get('location');
    await res.body?.cancel();
    if (!next) return null;
    url = new URL(next, url).toString();
  }
  return null;
}

// ── 圖片：下載後內嵌（Notion 檔案網址 1 小時失效）；單張 5MB、全部 25MB 以內 ──
const toB64 = (buf: Uint8Array) => { let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000)); return btoa(s); };
async function embedImages(blocks: any[]) {
  const imgs: { id: string; url: string }[] = [];
  const walk = (list: any[]) => { for (const b of list) { if (b.type === 'image') { const u = b.image?.file?.url || b.image?.external?.url; if (u) imgs.push({ id: b.id, url: u }); } if (b.children) walk(b.children); } };
  walk(blocks);
  const out: Record<string, string> = {};
  let total = 0;
  for (const im of imgs.slice(0, 60)) {
    try {
      const res = await fetchPublic(im.url);
      if (!res) continue; // 不是公開網址或轉址過多：改放連結
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !/^image\/(png|jpe?g|gif|webp|bmp)/i.test(type)) continue;
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length > 5 * 1024 * 1024 || total + buf.length > 25 * 1024 * 1024) continue;
      total += buf.length;
      out[im.id] = `data:${type.split(';')[0]};base64,${toB64(buf)}`;
    } catch { /* 下載失敗：文件中改放連結 */ }
  }
  return { images: out, count: imgs.length };
}

const sha256 = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))
  .map((b) => b.toString(16).padStart(2, '0')).join('');

// ── 執行一個已領取的任務（ns_claim 的一筆），並以 ns_finish 記錄結果 ──
export async function runClaimed(job: any) {
  const finish = (p: Record<string, unknown>) => svcRpc('ns_finish', { p_run: job.runId, p_lock: job.lockToken, p });
  try {
    const notion = await Notion.forUser(job.ownerId);
    const google = await Google.forUser(job.ownerId);
    const page = await notion.page(job.notionPageId);
    if (page.archived) throw new ApiError(410, 'Notion 頁面已被刪除或封存', 'NOTION_ARCHIVED');

    let docId: string | null = job.docId;
    let recreated = false;
    if (docId && !(await google.docExists(docId))) { docId = null; recreated = true; }
    let adopted = false;
    if (!docId) { // 沒有紀錄時，先找是否已有這個任務建立的文件（上次寫入後被中斷）
      const found = await google.findTaskDoc(job.folderId, job.taskId);
      if (found) { docId = found; adopted = true; recreated = false; }
    }
    const renamed = !!docId && job.syncedName !== job.name;

    // 快速判斷：頁面編輯時間沒變、文件還在、名稱沒改 → 不讀內容
    if (docId && !adopted && !renamed && job.notionEditedAt && Date.parse(job.notionEditedAt) === Date.parse(page.editedAt)) {
      await finish({ result: 'skipped', notionTitle: page.title, message: 'Notion 頁面沒有編輯' });
      return { taskId: job.taskId, result: 'skipped' };
    }
    const blocks = await notion.blocks(job.notionPageId);
    const hash = await sha256(contentKey({ title: job.name, blocks }));
    if (docId && !adopted && !renamed && hash === job.contentHash) {
      await finish({ result: 'skipped', notionTitle: page.title, notionEditedAt: page.editedAt, blocks: countBlocks(blocks), message: '內容沒有變更，未更新文件' });
      return { taskId: job.taskId, result: 'skipped' };
    }
    const { images, count } = await embedImages(blocks);
    const { html, unsupported, missingImages } = notionToHtml({ title: job.name, blocks, images });
    if (html.length > 40 * 1024 * 1024) throw new ApiError(413, '內容超過 40MB（多半是圖片太多），請拆成多個頁面', 'TOO_LARGE');
    const id = await google.writeDoc({ docId, folderId: job.folderId, name: job.name, html, taskId: job.taskId });
    await google.docInfo(id).catch(() => null); // 以 Docs API 確認文件可讀（失敗不影響結果）
    const notes = [
      recreated ? '原文件已被刪除，已重新建立（網址已變更）' : '',
      adopted ? '找到上次中斷時建立的文件，已沿用並更新' : '',
      missingImages ? `${missingImages} 張圖片無法內嵌，已改為連結` : '',
      unsupported.length ? `不支援的區塊：${unsupported.join('、')}` : '',
    ].filter(Boolean).join('；');
    const result = docId && !adopted ? 'updated' : 'created';
    await finish({ result, docId: id, contentHash: hash, notionEditedAt: page.editedAt, notionTitle: page.title, syncedName: job.name,
      blocks: countBlocks(blocks), images: count, message: notes || null });
    return { taskId: job.taskId, result };
  } catch (e) {
    const er = e instanceof ApiError ? e : new ApiError(500, '同步時發生未預期的錯誤', 'INTERNAL', true);
    if (!(e instanceof ApiError)) console.error(e);
    await finish({ result: 'failed', message: er.message, errorCode: er.code, retryable: er.retryable }).catch((x) => console.error(x));
    return { taskId: job.taskId, result: 'failed', error: er.message };
  }
}
