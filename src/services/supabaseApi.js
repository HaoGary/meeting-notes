// 以 Supabase 實作與 mockServer 相同介面的 createApi()
// 頁面只依賴這組方法與回傳格式（camelCase、時間為毫秒），後端從模擬換成 Supabase 時頁面不需修改。
// 權限檢查都在資料庫（RLS、RPC）與 Edge Function 執行，這裡只做格式轉換與錯誤對應。
import { createClient } from '@supabase/supabase-js';
import { supabase as sb, setRemember, appUrl, SUPABASE_URL, SUPABASE_KEY } from './supabaseClient';
import { validateAll, resetSchema, changePasswordSchema, profileSchema, EMAIL_RE } from '../utils/validators';
import { MANUAL_TYPES, validateManualFiles } from '../features/competitor/manualFiles';

export class ApiError extends Error {
  constructor(status, message, data) { super(message); this.status = status; this.data = data; this.code = data?.code; }
}

// ── 格式轉換 ───────────────────────────────────
const ms = (t) => (t ? Date.parse(t) : null);
const hhmm = (t) => (t ? String(t).slice(0, 5) : t);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maskEmail = (e = '') => e.replace(/^(.)(.*)(@.*)$/, (_, a, b, c) => a + '*'.repeat(Math.max(2, b.length)) + c);

const toMeeting = (r) => ({
  id: r.id, title: r.title, date: r.meeting_date, start: hhmm(r.start_time), end: hhmm(r.end_time),
  location: r.location, onlineUrl: r.online_url, hostId: r.host_id, type: r.type, status: r.status, guests: r.guests || [], hostName: r.host_name || null,
  createdBy: r.created_by, createdAt: ms(r.created_at), updatedAt: ms(r.updated_at),
  ...('permission' in r ? {
    permission: r.permission, canArchive: !!r.can_archive, canShare: !!r.can_share,
    canDelete: !!r.can_delete, attendeeCount: r.attendee_count,
  } : {}),
});
const MEETING_COLUMNS = { title: 'title', date: 'meeting_date', start: 'start_time', end: 'end_time',
  location: 'location', onlineUrl: 'online_url', hostId: 'host_id', type: 'type', guests: 'guests', hostName: 'host_name' };
// 外部參與人員（無系統帳號）：去除空白與重複，名字最多 40 字、最多 50 位
export const cleanGuests = (list = []) => {
  const out = [...new Set(list.map((g) => String(g).trim()).filter(Boolean))];
  if (out.some((g) => g.length > 40)) throw new ApiError(422, '名字最多 40 個字', { code: 'VALIDATION' });
  if (out.length > 50) throw new ApiError(422, '外部參與人員最多 50 位', { code: 'VALIDATION' });
  return out;
};
const toAttendee = (a) => ({ meetingId: a.meeting_id, userId: a.user_id, permission: a.permission });
const toContent = (c) => c && ({ version: c.version, doc: c.doc, updatedAt: ms(c.updated_at), updatedBy: c.updated_by });
const toShare = (s) => s && ({
  meetingId: s.meeting_id, token: s.token, enabled: s.enabled, scope: s.scope, expiresAt: ms(s.expires_at),
  createdBy: s.created_by, createdAt: ms(s.created_at), viewCount: s.view_count,
});
const toHistory = (h) => ({ id: h.id, meetingId: h.meeting_id, userId: h.user_id, action: h.action, at: ms(h.created_at) });
const toProfile = (p, roles = {}) => ({
  id: p.id, username: p.username, name: p.name, email: p.email, roleId: p.role_id, roleName: roles[p.role_id],
  active: p.active, color: p.color, mustChangePassword: !!p.must_change_password,
  createdAt: ms(p.created_at), createdBy: p.created_by ?? null,
  ...('email_confirmed_at' in p ? { emailVerified: !!p.email_confirmed_at } : {}),
  ...('last_sign_in_at' in p ? { lastLoginAt: ms(p.last_sign_in_at) } : {}),
  ...('pending_invite' in p ? { pendingInvite: !!p.pending_invite } : {}),
  ...('session_count' in p ? { sessionCount: Number(p.session_count) } : {}),
  locked: false, // 依需求不做登入鎖定
});

export function createApi(_getToken, { onUnauthorized, onSignedOut } = {}) {
  let expectingSignOut = false; // 主動登出時不觸發「登入已逾時」
  sb.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT' && !expectingSignOut) {
      onUnauthorized?.(new ApiError(401, '登入已逾時或已在其他地方登出，請重新登入', { code: 'SESSION_EXPIRED' }));
    }
  });
  const signOut = async (scope) => {
    expectingSignOut = true;
    try { await sb.auth.signOut({ scope }); } finally { expectingSignOut = false; }
    onSignedOut?.(); // 讓畫面清除登入狀態（例如重設密碼後）
  };
  const unauthorized = (msg = '登入已逾時，請重新登入', code = 'SESSION_EXPIRED') => {
    const e = new ApiError(401, msg, { code });
    onUnauthorized?.(e);
    return e;
  };

  // 資料庫錯誤 → ApiError（RPC 以 SQLSTATE 'PT<HTTP 狀態>' 回傳，hint 為錯誤代碼）
  const dbError = (error) => {
    const c = error.code || '';
    if (/^PT\d{3}$/.test(c)) {
      if (c === 'PT401' && error.hint !== 'LOGIN_REQUIRED') return unauthorized(error.message, error.hint);
      // 表單中心的錯誤在 detail 帶 JSON（欄位錯誤、使用情形），合併到錯誤資料
      let extra = {};
      if (error.details && error.details.startsWith('{')) { try { extra = JSON.parse(error.details); } catch { /* 非 JSON */ } }
      return new ApiError(Number(c.slice(2)), error.message, { ...extra, code: error.hint || undefined });
    }
    if (c === 'PGRST301' || c === 'PGRST303' || /jwt expired/i.test(error.message)) return unauthorized();
    if (c === '42501') return new ApiError(403, '您沒有執行此操作的權限', { code: 'FORBIDDEN' });
    if (c === '23514') return new ApiError(422, '資料不符合規則，請檢查欄位（例如結束時間需晚於開始時間）', { code: 'VALIDATION' });
    if (c === '23505') return new ApiError(409, '資料重複', { code: 'DUPLICATE' });
    if (c === '22P02') return new ApiError(404, '找不到資料', { code: 'NOT_FOUND' });
    if (!c && /fetch|network/i.test(error.message || '')) return new ApiError(0, '網路連線失敗，請稍後再試', { code: 'NETWORK' });
    return new ApiError(400, error.message || '操作失敗，請稍後再試', { code: c || undefined });
  };
  const run = async (promise) => {
    let res;
    try { res = await promise; } catch { throw new ApiError(0, '網路連線失敗，請稍後再試', { code: 'NETWORK' }); }
    if (res.error) throw dbError(res.error);
    return res.data;
  };
  const rpc = (name, args) => run(sb.rpc(name, args));
  // 市場情報第 2 階段的 RPC：資料庫尚未更新時給明確提示
  const miRpc = (name, args) => rpc(name, args).catch((e) => {
    if (/Could not find the function|PGRST202|schema cache/i.test(`${e.message} ${e.code || ''}`)) throw new ApiError(503, '資料庫尚未更新：請先在 SQL Editor 執行 20270117090000_market_intel_news.sql', { code: 'DB_OUTDATED' });
    throw e;
  });


  // Edge Function：accounts
  const fn = async (action, params = {}) => {
    const { data, error } = await sb.functions.invoke('accounts', { body: { action, ...params } });
    if (!error) return data;
    let body = null;
    try { body = await error.context?.json(); } catch { /* 非 JSON 回應 */ }
    const status = error.context?.status || 0;
    const er = body?.error || {};
    if (status === 401) throw unauthorized(er.message, er.code);
    throw new ApiError(status, er.message || (status ? '操作失敗，請稍後再試' : '網路連線失敗，請稍後再試'),
      { code: er.code, fields: er.fields });
  };

  const sessionUser = async () => {
    const { data } = await sb.auth.getSession();
    if (!data.session) throw unauthorized('請先登入', 'NOT_LOGGED_IN');
    return data.session.user;
  };
  const roleNames = async () => Object.fromEntries((await run(sb.from('roles').select('id, name'))).map((r) => [r.id, r.name]));

  return {
    // ── 目前登入者 ──
    async me() {
      // 個人資料與角色名稱同時查詢（原本依序等待兩次往返）
      const [data, names] = await Promise.all([rpc('my_profile'), roleNames()]);
      if (!data) throw unauthorized('找不到帳號資料，請重新登入', 'NOT_LOGGED_IN');
      const u = data.user;
      if (!u.active) {
        await signOut('local');
        throw unauthorized('此帳號已停用，請聯絡系統管理員', 'ACCOUNT_DISABLED');
      }
      return { user: toProfile(u, names), permissions: data.permissions };
    },
    async listUsers() {
      const rows = await run(sb.from('profiles').select('id, name, color, active').eq('active', true).order('created_at'));
      return rows;
    },
    // 外部成員名單（沒有系統帳號的人）
    async listExternalMembers() {
      return run(sb.from('external_members').select('id, name').order('name'));
    },
    async renameExternalMember(id, name) {
      return rpc('rename_external_member', { p_id: id, p_name: name });
    },
    async deleteExternalMember(id) {
      return rpc('delete_external_member', { p_id: id });
    },
    async addExternalMember(name) {
      const n = (name || '').trim();
      if (!n || n.length > 40) throw new ApiError(422, '名字需為 1–40 個字', { code: 'VALIDATION' });
      const u = await sessionUser();
      const { error } = await sb.from('external_members').insert({ name: n, created_by: u.id });
      if (error && error.code !== '23505') throw new ApiError(400, '無法新增外部成員');
      return n;
    },

    // ── 會議 ──
    async listMeetings() {
      return (await rpc('list_meetings')).map(toMeeting);
    },
    async getMeeting(id) {
      if (!UUID_RE.test(id)) throw new ApiError(404, '找不到此會議，可能已被刪除', { code: 'NOT_FOUND' });
      const [m, a, c, acc] = await Promise.all([
        run(sb.from('meetings').select('*').eq('id', id).maybeSingle()),
        run(sb.from('meeting_attendees').select('*').eq('meeting_id', id).order('added_at')),
        run(sb.from('meeting_contents').select('*').eq('meeting_id', id).maybeSingle()),
        rpc('get_meeting_access', { p_meeting: id }),
      ]);
      if (!m) throw new ApiError(404, '找不到此會議，可能已被刪除，或您沒有檢視權限', { code: 'NOT_FOUND' });
      return {
        meeting: toMeeting(m), attendees: a.map(toAttendee), content: toContent(c),
        permission: acc.permission, canArchive: acc.can_archive, canShare: acc.can_share, canDelete: acc.can_delete,
      };
    },
    // 只取內容（收到他人更新通知時重新載入）
    async getContent(id) {
      const c = await run(sb.from('meeting_contents').select('*').eq('meeting_id', id).maybeSingle());
      if (!c) throw new ApiError(404, '找不到此會議', { code: 'NOT_FOUND' });
      return toContent(c);
    },
    async createMeeting(d) {
      return toMeeting(await rpc('create_meeting', {
        p_title: d.title, p_date: d.date, p_start: d.start, p_end: d.end, p_type: d.type, p_doc: d.doc ?? null,
      }));
    },
    async updateMeeting(id, patch) {
      if (Object.keys(patch).length === 1 && 'status' in patch) {
        return toMeeting(await rpc('set_meeting_status', { p_meeting: id, p_status: patch.status }));
      }
      if ('guests' in patch) patch = { ...patch, guests: cleanGuests(patch.guests) };
      if ('hostName' in patch) {
        const n = (patch.hostName || '').trim() || null;
        if (n && n.length > 40) throw new ApiError(422, '名字最多 40 個字', { code: 'VALIDATION' });
        patch = { ...patch, hostName: n };
      }
      const row = {};
      Object.entries(patch).forEach(([k, v]) => { if (MEETING_COLUMNS[k]) row[MEETING_COLUMNS[k]] = v; });
      const rows = await run(sb.from('meetings').update(row).eq('id', id).select());
      if (!rows.length) throw new ApiError(403, '無法修改：您只有檢視權限，或會議已封存', { code: 'FORBIDDEN' });
      return toMeeting(rows[0]);
    },
    async deleteMeeting(id) {
      const rows = await run(sb.from('meetings').delete().eq('id', id).select('id'));
      if (!rows.length) throw new ApiError(403, '沒有刪除此會議的權限', { code: 'FORBIDDEN' });
      return { ok: true };
    },
    async setAttendees(id, list) {
      const rows = await rpc('set_meeting_attendees', {
        p_meeting: id, p_attendees: list.map((x) => ({ user_id: x.userId, permission: x.permission })),
      });
      return rows.map(toAttendee);
    },
    // 樂觀鎖：版本不同時丟出 409，data 為伺服器上的最新內容（與模擬後端相同）
    async saveContent(id, doc, baseVersion) {
      const r = await rpc('save_meeting_content', { p_meeting: id, p_doc: doc, p_base_version: baseVersion });
      if (r.conflict) {
        throw new ApiError(409, '此會議已被其他人更新',
          { code: 'CONFLICT', version: r.version, doc: r.doc, updatedAt: ms(r.updated_at), updatedBy: r.updated_by });
      }
      return { version: r.version, updatedAt: ms(r.updated_at) };
    },
    async listHistory(meetingId) {
      const rows = await run(sb.from('meeting_history').select('id, meeting_id, user_id, action, created_at').eq('meeting_id', meetingId)
        .order('created_at', { ascending: false }).limit(50));
      return rows.map(toHistory);
    },
    async uploadImage(meetingId, file) {
      if (!/^image\/(png|jpe?g|gif|webp)$/.test(file.type)) throw new ApiError(415, '僅支援 PNG、JPG、GIF、WebP');
      if (file.size > 5 * 1024 * 1024) throw new ApiError(413, '圖片不可超過 5MB');
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[file.type];
      const path = `${meetingId}/${crypto.randomUUID()}.${ext}`;
      const bucket = sb.storage.from('meeting-images');
      const { error } = await bucket.upload(path, file, { contentType: file.type, upsert: false });
      if (error) throw new ApiError(error.statusCode === '403' ? 403 : 400, error.statusCode === '403' ? '沒有上傳圖片的權限' : `上傳失敗：${error.message}`);
      return { url: bucket.getPublicUrl(path).data.publicUrl };
    },

    // ── 分享 ──
    async getShare(meetingId) {
      return toShare(await run(sb.from('meeting_shares').select('*').eq('meeting_id', meetingId).maybeSingle()));
    },
    async updateShare(meetingId, patch) {
      const p = {};
      if ('enabled' in patch) p.enabled = patch.enabled;
      if ('scope' in patch) p.scope = patch.scope;
      if ('expiresInDays' in patch) p.expires_in_days = patch.expiresInDays;
      return toShare(await rpc('update_share', { p_meeting: meetingId, p_patch: p }));
    },
    async resetShareToken(meetingId) {
      return toShare(await rpc('reset_share_token', { p_meeting: meetingId }));
    },
    async getSharedMeeting(token) {
      const r = await rpc('get_shared_meeting', { p_token: token });
      const m = r.meeting;
      return {
        meeting: { title: m.title, date: m.meeting_date, start: hhmm(m.start_time), end: hhmm(m.end_time),
          location: m.location, onlineUrl: m.online_url, type: m.type, status: m.status },
        host: r.host, attendees: r.attendees, guests: r.guests || [], doc: r.doc, updatedAt: ms(r.updated_at), scope: r.scope, expiresAt: ms(r.expires_at),
      };
    },

    // ── 表單中心：資料庫串接於第 4 輪完成；在此之前頁面不會開放（features.formsCenter） ──
    // ── 表單中心（RPC 在 20261202090000_forms_center.sql；權限與驗證都在資料庫執行） ──
    forms: (() => {
      const FILES = 'form-files';
      const bucket = () => sb.storage.from(FILES);
      // 新選的檔案（含 file）先上傳到 {formId}/{uuid}-{檔名}，資料只存 name、size、type、path
      const isNewFile = (x) => x && typeof x === 'object' && x.file instanceof Blob;
      const safeName = (n) => (String(n || 'file').normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').slice(-80) || 'file');
      async function uploadFiles(formId, data) {
        const uploaded = [];
        const conv = async (x) => {
          if (isNewFile(x)) {
            const path = `${formId}/${crypto.randomUUID()}-${safeName(x.name)}`;
            const { error } = await bucket().upload(path, x.file, { contentType: x.type || 'application/octet-stream', upsert: false });
            if (error) throw new ApiError(error.statusCode === '403' ? 403 : 400, error.statusCode === '403' ? '沒有上傳檔案的權限' : `「${x.name}」上傳失敗：${error.message}`);
            uploaded.push(path);
            return { name: x.name, size: x.size, type: x.type, path };
          }
          if (x && typeof x === 'object' && 'path' in x && 'size' in x) return { name: x.name, size: x.size, type: x.type, path: x.path };
          return x;
        };
        const out = {};
        try {
          for (const [k, v] of Object.entries(data || {})) out[k] = Array.isArray(v) ? await Promise.all(v.map(conv)) : v;
        } catch (e) { if (uploaded.length) await bucket().remove(uploaded); throw e; }
        return { data: out, uploaded };
      }
      const removeFiles = async (paths) => { if (paths?.length) await bucket().remove(paths).catch(() => {}); };
      // 讀取時替檔案加上短期簽章網址（私有 bucket）
      async function signRecords(records) {
        const items = [];
        const walk = (v) => { if (Array.isArray(v)) for (const x of v) { if (x && typeof x === 'object' && x.path && 'size' in x) items.push(x); else if (x && typeof x === 'object') Object.values(x).forEach(walk); } };
        for (const r of records) Object.values(r.data || {}).forEach(walk);
        const paths = [...new Set(items.map((x) => x.path))];
        if (!paths.length) return records;
        const { data } = await bucket().createSignedUrls(paths, 3600);
        const map = Object.fromEntries((data || []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]));
        for (const x of items) x.url = map[x.path] || null;
        return records;
      }
      const attributes = {
        list: () => rpc('form_attrs_list'),
        usage: (id) => rpc('form_attr_usage', { p_id: id }),
        save: (attr) => rpc('form_attr_save', { p_attr: attr }),
        duplicate: (id) => rpc('form_attr_duplicate', { p_id: id }),
        setStatus: (id, status) => rpc('form_attr_set_status', { p_id: id, p_status: status }),
        remove: (id) => rpc('form_attr_delete', { p_id: id }),
      };
      const records = {
        forms: () => rpc('form_records_forms'),
        context: (formId) => rpc('form_records_context', { p_form: formId }),
        async list(formId, { q = '', filters = [], sort = null, page = 0, size = 20 } = {}) {
          const r = await rpc('form_records_list', { p_form: formId, p_q: q, p_filters: filters, p_sort: sort, p_page: page, p_size: size });
          await signRecords(r.rows); return r;
        },
        async get(formId, id) { const r = await rpc('form_record_get', { p_form: formId, p_id: id }); await signRecords([r]); return r; },
        async create(formId, data) {
          const up = await uploadFiles(formId, data);
          try { const r = await rpc('form_record_create', { p_form: formId, p_data: up.data }); await signRecords([r]); return r; }
          catch (e) { await removeFiles(up.uploaded); throw e; }
        },
        async update(formId, id, data, { baseUpdatedAt } = {}) {
          const up = await uploadFiles(formId, data);
          let r;
          try { r = await rpc('form_record_update', { p_form: formId, p_id: id, p_data: up.data, p_base: baseUpdatedAt ?? null }); }
          catch (e) { await removeFiles(up.uploaded); throw e; }
          await removeFiles(r.removedFiles);
          await signRecords([r]); return r;
        },
        async remove(formId, id) { const r = await rpc('form_record_delete', { p_form: formId, p_id: id }); await removeFiles(r.removedFiles); },
        saveView: (formId, view, { asDefault = false } = {}) => rpc('form_records_save_view', { p_form: formId, p_view: view, p_default: asDefault }),
      };
      return {
        tabs: () => rpc('forms_tabs'),
        saveTab: ({ id, name }) => rpc('forms_save_tab', { p_id: id || null, p_name: name }),
        reorderTabs: (ids) => rpc('forms_reorder_tabs', { p_ids: ids }),
        deleteTab: (id) => rpc('forms_delete_tab', { p_id: id }),
        list: () => rpc('forms_list'),
        create: ({ tabId, name, code, description }) => rpc('forms_create', { p_tab: tabId, p_name: name, p_code: code, p_description: description || '' }),
        update: (id, patch) => rpc('forms_update', { p_id: id, p_patch: patch }),
        duplicate: (id, { name, code, tabId }) => rpc('forms_duplicate', { p_id: id, p_name: name, p_code: code, p_tab: tabId }),
        setStatus: (id, status) => rpc('forms_set_status', { p_id: id, p_status: status }),
        remove: (id) => rpc('forms_delete', { p_id: id }),
        versions: (id) => rpc('forms_versions', { p_id: id }),
        getDesign: (id) => rpc('forms_get_design', { p_id: id }),
        saveDraft: (id, schema, { baseUpdatedAt } = {}) => rpc('forms_save_draft', { p_id: id, p_schema: schema, p_base: baseUpdatedAt ?? null }),
        discardDraft: (id) => rpc('forms_discard_draft', { p_id: id }),
        publish: (id, { note } = {}) => rpc('forms_publish', { p_id: id, p_note: note || '' }),
        restoreVersion: (id, versionId) => rpc('forms_restore_version', { p_id: id, p_version: versionId }),
        attributes, records,
      };
    })(),

    // ── 平台費用管理（僅系統管理員；資料表 RLS 與 RPC 都會再驗證） ──
    costs: {
      async overview() {
        const r = await rpc('cost_overview');
        const n = (o) => ({ total: Number(o?.total || 0), estimated: Number(o?.estimated || 0) });
        return {
          today: n(r.today), month: n(r.month), lastMonth: n(r.lastMonth), allTime: n(r.allTime), forecast: n(r.forecast),
          asOf: r.asOf, daysInMonth: r.daysInMonth, missingRates: r.missingRates || 0, manualUpdatedAt: ms(r.manualUpdatedAt),
          sources: (r.sources || []).map((x) => ({ ...x, ranAt: ms(x.ranAt) })),
        };
      },
      async list({ from, to, category = null, model = null, status = null }) {
        const rows = await rpc('list_cost_records', { p_from: from, p_to: to, p_category: category || null, p_model: model || null, p_status: status || null });
        return rows.map((r) => ({
          id: r.id, date: r.usage_date, serviceId: r.service_id, serviceName: r.service_name, category: r.category, item: r.item, model: r.model,
          count: r.usage_count == null ? null : Number(r.usage_count), tokens: r.tokens == null ? null : Number(r.tokens),
          unitCost: r.unit_cost == null ? null : Number(r.unit_cost), amount: Number(r.amount), currency: r.currency,
          rate: r.rate == null ? null : Number(r.rate), amountTwd: r.amount_twd == null ? null : Number(r.amount_twd),
          status: r.status, source: r.source, note: r.note, updatedAt: ms(r.updated_at),
        }));
      },
      async sync() { return rpc('sync_platform_costs'); },
      async models() {
        const rows = await run(sb.from('cost_records').select('model').not('model', 'is', null).limit(5000));
        return [...new Set(rows.map((r) => r.model))].sort();
      },
      async services() {
        const rows = await run(sb.from('cost_services').select('*').order('name'));
        return rows.map((r) => ({ id: r.id, name: r.name, category: r.category, billing: r.billing, currency: r.currency, unitPrice: r.unit_price == null ? null : Number(r.unit_price), unitLabel: r.unit_label, autoSource: r.auto_source, note: r.note, active: r.active }));
      },
      async saveService(svc, { isNew } = {}) {
        const row = { id: svc.id, name: svc.name, category: svc.category, billing: svc.billing, currency: svc.currency, unit_price: svc.unitPrice ?? null, unit_label: svc.unitLabel || null, note: svc.note || null, active: svc.active !== false };
        if (isNew) await run(sb.from('cost_services').insert(row));
        else { const { id, ...rest } = row; await run(sb.from('cost_services').update(rest).eq('id', id)); }
      },
      // 使用中的 API：用量、費用、餘額／額度（migration 20270119090000_cost_api_status.sql）
      async apiStatus() {
        const rows = await rpc('cost_api_status').catch((e) => {
          if (/Could not find the function|PGRST202|schema cache/i.test(`${e.message} ${e.code || ''}`)) throw new ApiError(503, '資料庫尚未更新：請先在 SQL Editor 執行 20270119090000_cost_api_status.sql', { code: 'DB_OUTDATED' });
          throw e;
        });
        const n = (v) => (v == null ? null : Number(v));
        return (rows || []).map((r) => ({ ...r, monthAmount: n(r.monthAmount), monthTwd: n(r.monthTwd), monthCount: n(r.monthCount), monthTokens: n(r.monthTokens), totalAmount: n(r.totalAmount), totalTwd: n(r.totalTwd),
          totalCount: n(r.totalCount), totalTokens: n(r.totalTokens), balance: n(r.balance), balanceAlert: n(r.balanceAlert), spentSince: n(r.spentSince), quotaUsed: n(r.quotaUsed), quotaLimit: n(r.quotaLimit) }));
      },
      // 只更新餘額相關欄位（登錄時間以伺服器時間為準）；清空餘額時一併清除登錄時間
      async saveBalance(id, { balance, balanceAlert, billingUrl }) {
        const row = { balance: balance ?? null, balance_at: balance == null ? null : new Date().toISOString(), balance_alert: balanceAlert ?? null, billing_url: billingUrl || null };
        await run(sb.from('cost_services').update(row).eq('id', id));
      },
      async saveRecord(rec) {
        const row = { usage_date: rec.date, service_id: rec.serviceId, item: rec.item, model: rec.model || null, usage_count: rec.count ?? null, tokens: rec.tokens ?? null,
          unit_cost: rec.unitCost ?? null, amount: rec.amount, currency: rec.currency, status: rec.status, source: rec.source === 'import' ? 'import' : 'manual', note: rec.note || null };
        if (rec.id) await run(sb.from('cost_records').update(row).eq('id', rec.id));
        else await run(sb.from('cost_records').insert(row));
      },
      async importRecords(list) {
        const rows = list.map((rec) => ({ usage_date: rec.date, service_id: rec.serviceId, item: rec.item, model: rec.model || null, usage_count: rec.count ?? null, tokens: rec.tokens ?? null,
          unit_cost: rec.unitCost ?? null, amount: rec.amount, currency: rec.currency, status: rec.status, source: 'import', note: rec.note || null }));
        await run(sb.from('cost_records').insert(rows));
        return { count: rows.length };
      },
      async deleteRecord(id) { await run(sb.from('cost_records').delete().eq('id', id)); },
      async rates() {
        const rows = await run(sb.from('exchange_rates').select('*').order('effective_date', { ascending: false }));
        return rows.map((r) => ({ id: r.id, currency: r.currency, rate: Number(r.rate_to_twd), effectiveDate: r.effective_date, note: r.note, createdAt: ms(r.created_at) }));
      },
      async addRate({ currency, rate, effectiveDate, note }) {
        await run(sb.from('exchange_rates').upsert({ currency, rate_to_twd: rate, effective_date: effectiveDate, note: note || null }, { onConflict: 'currency,effective_date' }));
      },
      async deleteRate(id) { await run(sb.from('exchange_rates').delete().eq('id', id)); },
    },

    // ── AI工具 › 競品分析（RPC：ca_*；截圖在私有 bucket competitor-assets，以 signed URL 讀取）──
    // 啟動任務後呼叫 Edge Function competitor-dispatch 喚醒 Worker（Cloud Run Job）；
    // 尚未部署時任務保留在佇列中，畫面顯示「等待 Worker」，不影響資料。
    // ── 市場數據（RPC：mk_*；數值由資料庫計算，前端只顯示） ──
    market: {
      overview: (industries, { from, to } = {}) => rpc('mk_overview', { p_industries: industries, p_from: from || null, p_to: to || null }),
      trend: (industries, { from, to } = {}) => rpc('mk_trend', { p_industries: industries, p_from: from || null, p_to: to || null }),
      byCity: (industries, { from, to } = {}) => rpc('mk_by_city', { p_industries: industries, p_from: from || null, p_to: to || null }),
      seasonality: (industries) => rpc('mk_seasonality', { p_industries: industries }),
      newEntrants: (industries) => rpc('mk_new_entrants', { p_industries: industries }),
      population: (county, ageFrom, ageTo) => rpc('mk_population', { p_county: county || null, p_age_from: ageFrom ?? 0, p_age_to: ageTo ?? null }),
      status: () => rpc('mk_sync_status'),
    },
    // ── AI 市場情報（RPC：mi_*，見 migration 20270116100000_market_intel.sql；指標由 Worker 同步） ──
    // ── 匯率資訊：臺灣銀行牌告匯率（migration 20270126090000_fx_rates.sql、Edge Function fx-rates） ──
    fx: (() => {
      const fr = (name, args) => rpc(name, args).catch((e) => {
        if (/Could not find the function|PGRST202|schema cache/i.test(`${e.message} ${e.code || ''}`)) throw new ApiError(503, '資料庫尚未更新：請先在 SQL Editor 執行 20270126090000_fx_rates.sql', { code: 'DB_OUTDATED' });
        throw e;
      });
      return {
        latest: () => fr('fx_rates_latest'),
        history: (code, days) => fr('fx_rates_history', { p_code: code, p_days: days }),
        async refresh() {
          const { data, error } = await sb.functions.invoke('fx-rates', { body: { action: 'sync' } });
          if (!error) return data;
          let res = null; try { res = await error.context?.json(); } catch { /* 非 JSON */ }
          throw new ApiError(error.context?.status || 0, res?.error?.message || '更新失敗，請稍後再試', { code: res?.error?.code });
        },
      };
    })(),
    intel: {
      topics: () => rpc('mi_topics_list'),
      saveTopic: (t) => rpc('mi_topic_save', { p: t }),
      deleteTopic: (id) => rpc('mi_topic_delete', { p_id: id }),
      indicators: () => rpc('mi_indicator_list'),
      series: (keys, { from, to } = {}) => rpc('mi_series_get', { p_keys: keys, p_from: from || null, p_to: to || null }),
      companies: (q, codes = null) => rpc('mi_company_search', { p_q: q || null, p_codes: codes }),
      industryOptions: () => rpc('mk_industry_list'),
      syncStatus: () => rpc('mi_sync_status'),
      requestSync: async () => { const r = await rpc('mi_request_sync'); sb.functions.invoke('competitor-dispatch', { body: { source: 'market' } }).catch(() => {}); return r; },
      // 第 2 階段：新聞情報（migration 20270117090000_market_intel_news.sql）
      items: (topicId, { days = 30, region = null, importance = null, category = null, hidden = false } = {}) => miRpc('mi_items_list', { p_topic: topicId, p_days: days, p_region: region || null, p_importance: importance || null, p_category: category || null, p_hidden: hidden }),
      trends: (topicId, weeks = 26) => miRpc('mi_trends', { p_topic: topicId, p_weeks: weeks }),
      collectStatus: (topicId) => miRpc('mi_collect_status', { p_topic: topicId }),
      // 排入佇列後喚醒 Worker（不等喚醒結果，按鈕立即回應；沒有設定喚醒方式時留在佇列，由下一次排程執行）
      requestCollect: async (topicId) => { const r = await miRpc('mi_request_collect', { p_topic: topicId }); sb.functions.invoke('competitor-dispatch', { body: { source: 'market' } }).catch(() => {}); return r; },
      wakeCollect: () => sb.functions.invoke('competitor-dispatch', { body: { source: 'market' } }).catch(() => {}),
      hideItem: (id, hidden = true) => miRpc('mi_item_hide', { p_id: id, p_hidden: hidden }),
      saveSettings: (v) => miRpc('mi_settings_save', { p: v }),
      // 第 4 階段：AI 深度研究（migration 20270121090000_market_research.sql）；送出後喚醒 Worker
      research: (() => {
        const rr = (name, args) => rpc(name, args).catch((e) => {
          if (/Could not find the function|PGRST202|schema cache/i.test(`${e.message} ${e.code || ''}`)) throw new ApiError(503, '資料庫尚未更新：請先在 SQL Editor 執行 20270121090000_market_research.sql', { code: 'DB_OUTDATED' });
          throw e;
        });
        const wake = () => sb.functions.invoke('competitor-dispatch', { body: { source: 'market' } }).catch(() => {});
        return {
          list: (topicId) => rr('mi_research_list', { p_topic: topicId }),
          get: (id) => rr('mi_research_get', { p_id: id }),
          request: async (topicId, question) => { const r = await rr('mi_research_request', { p_topic: topicId, p_question: question }); wake(); return r; },
          cancel: (id) => rr('mi_research_cancel', { p_id: id }),
          remove: (id) => rr('mi_research_delete', { p_id: id }),
          saveCap: (cap) => rr('mi_research_settings_save', { p_cap: cap }),
          wake,
        };
      })(),
    },
    competitor: (() => {
      const ASSETS = 'competitor-assets';
      // 上傳一張截圖到手動截圖路徑（編輯、更換共用）
      const uploadShot = async (projectId, siteId, file) => {
        const err = validateManualFiles([file], 0, 1); if (err) throw new ApiError(422, err);
        const path = `${projectId}/manual/${siteId}/${crypto.randomUUID()}.${MANUAL_TYPES[file.type]}`;
        const { error } = await sb.storage.from(ASSETS).upload(path, file, { contentType: file.type, upsert: false });
        if (error) throw new ApiError(400, `截圖上傳失敗：${error.message}`);
        return path;
      };
      let lastWake = 0;
      const wake = async () => { lastWake = Date.now(); try { await sb.functions.invoke('competitor-dispatch', { body: {} }); } catch { /* Worker 尚未部署：任務留在佇列 */ } };
      const dispatch = async (res) => { if (res?.dispatch) await wake(); return res; };
      const threatRpc = async (name, args) => {
        try { return await rpc(name, args); } catch (e) {
          if (/Could not find the function|PGRST202|schema cache/i.test(`${e.message} ${e.code || ''}`)) throw new ApiError(503, '資料庫尚未更新：請先在 SQL Editor 執行 20261220090000_threat_intel.sql', { code: 'DB_OUTDATED' });
          throw e;
        }
      };
      return {
        config: () => rpc('ca_config'),
        saveConfig: (v) => rpc('ca_save_config', { p: v }),
        list: () => rpc('ca_list'),
        // 任務在佇列中但沒有 Worker 執行（例如上一次執行到時間上限）：每分鐘最多再喚醒一次
        async get(id) {
          const res = await rpc('ca_get', { p_id: id });
          if (res.queued && !res.running && Date.now() - lastWake > 60_000) wake();
          return res;
        },
        create: ({ name, description, urls, settings }) => rpc('ca_create', { p: { name, description, urls, settings } }),
        createShots: ({ name, description, targets, settings }) => rpc('ca_create_shots', { p: { name, description, targets, settings } }),
        update: (id, patch) => rpc('ca_update', { p_id: id, p: patch }),
        remove: (id) => rpc('ca_delete', { p_id: id }),
        startCrawl: async (id, { retryFailed = false } = {}) => dispatch(await rpc('ca_start_crawl', { p_id: id, p_retry_failed: retryFailed })),
        cancel: (id) => rpc('ca_cancel', { p_id: id }),
        // 產業（市場數據）：已確認的產業＋最新分析的辨識結果；確認產業；可選產業清單
        industries: (id) => rpc('ca_industries', { p_id: id }),
        setIndustries: (id, codes) => rpc('ca_set_industries', { p_id: id, p_codes: codes }),
        industryOptions: () => rpc('mk_industry_list'),
        addKeyPages: async (siteId, urls) => dispatch(await rpc('ca_add_key_pages', { p_site: siteId, p_urls: urls })),
        // 手動上傳截圖：先上傳到 <專案>/manual/<網站>/<uuid>.<副檔名>（Storage 權限限制路徑），再登記；登記失敗時刪除剛上傳的檔案
        async addManualPages(projectId, siteId, items) {
          const err = validateManualFiles(items.map((x) => x.file));
          if (err) throw new ApiError(422, err);
          const uploaded = [];
          try {
            for (const it of items) {
              const path = `${projectId}/manual/${siteId}/${crypto.randomUUID()}.${MANUAL_TYPES[it.file.type]}`;
              const { error } = await sb.storage.from(ASSETS).upload(path, it.file, { contentType: it.file.type, upsert: false });
              if (error) throw new ApiError(400, `「${it.file.name}」上傳失敗：${error.message}`);
              uploaded.push(path);
            }
            return await rpc('ca_add_manual_page', { p_site: siteId, p_items: items.map((it, i) => ({ path: uploaded[i], device: it.device, category: it.category, note: it.note || null, forUrl: it.forUrl || null, step: it.step ?? null, ...(it.prices?.length ? { prices: it.prices } : {}) })) });
          } catch (e) {
            if (uploaded.length) await sb.storage.from(ASSETS).remove(uploaded).catch(() => {});
            throw e;
          }
        },
        removeManualPage: (pageId) => rpc('ca_remove_manual_page', { p_page: pageId }),
        // 編輯手動頁面（類型、裝置、說明、網址、價格），file：更換截圖
        async updateManualPage(projectId, siteId, pageId, patch, file = null) {
          const path = file ? await uploadShot(projectId, siteId, file) : null;
          try { return await rpc('ca_update_manual_page', { p_page: pageId, p_patch: { ...patch, ...(path ? { path } : {}) } }); }
          catch (e) { if (path) await sb.storage.from(ASSETS).remove([path]).catch(() => {}); throw e; }
        },
        // 更換系統擷取頁面的截圖（指定裝置）
        async replacePageShot(projectId, siteId, pageId, device, file) {
          const path = await uploadShot(projectId, siteId, file);
          try { return await rpc('ca_replace_page_shot', { p_page: pageId, p_device: device, p_path: path }); }
          catch (e) { await sb.storage.from(ASSETS).remove([path]).catch(() => {}); throw e; }
        },
        removePage: (pageId) => rpc('ca_remove_page', { p_page: pageId }),
        // noCache：不使用單站分析快取（只在勾選時傳，未更新資料庫時一般分析仍可用）
        startAnalysis: async (id, { noCache = false } = {}) => dispatch(await rpc('ca_start_analysis', noCache ? { p_id: id, p_no_cache: true } : { p_id: id })),
        startMarketInsight: async (id) => dispatch(await rpc('ca_start_market_insight', { p_id: id })),
        // 威脅預警（競品威脅分析）：資料庫尚未執行 threat_intel SQL 時，回報需要更新資料庫
        startThreatAnalysis: async (id) => dispatch(await threatRpc('ca_start_threat_analysis', { p_id: id })),
        threats: (id) => threatRpc('ca_threats', { p_id: id }),
        threatHistory: (id) => threatRpc('ca_threat_history', { p_id: id }),
        async pages(id, { siteId } = {}) {
          const list = await rpc('ca_pages', { p_id: id, p_site: siteId || null });
          const paths = [...new Set(list.flatMap((x) => Object.values(x.shotPaths || {})))];
          if (paths.length) {
            const urls = {};
            for (let i = 0; i < paths.length; i += 200) {
              const { data } = await sb.storage.from(ASSETS).createSignedUrls(paths.slice(i, i + 200), 3600);
              for (const d of data || []) if (d.signedUrl) urls[d.path] = d.signedUrl;
            }
            for (const x of list) x.shotUrls = Object.fromEntries(Object.entries(x.shotPaths || {}).map(([k, v]) => [k, urls[v]]).filter(([, v]) => v));
          }
          return list;
        },
        results: (id, { runNo } = {}) => rpc('ca_results', { p_id: id, p_run: runNo || null }),
        history: (id) => rpc('ca_history', { p_id: id }),
      };
    })(),

    // ── 文件工具 › Notion 文件同步（RPC：ns_*；授權、網址驗證、同步經 Edge Function notion-sync-auth／-api／-run）──
    // 授權憑證只存在後端（Supabase Vault）；Google 選擇器使用後端簽發的短期 drive.file 權杖
    notionSync: (() => {
      const call = async (name, body) => {
        const { data, error } = await sb.functions.invoke(name, { body });
        if (!error) return data;
        let res = null;
        try { res = await error.context?.json(); } catch { /* 非 JSON 回應 */ }
        const status = error.context?.status || 0;
        const er = res?.error || {};
        if (status === 401) throw unauthorized(er.message, er.code);
        throw new ApiError(status, er.message || (status ? '操作失敗，請稍後再試' : '網路連線失敗，請稍後再試'), { code: er.code });
      };
      const toP = (v) => ({ name: v.name, notionPageId: v.notionPageId, notionUrl: v.notionUrl, notionTitle: v.notionTitle, folderId: v.folderId, folderName: v.folderName, schedule: v.schedule });
      return {
        status: () => rpc('ns_status'),
        // 導向 Notion／Google 授權頁；完成後回到 #notion-sync（網址帶 ?ns_auth=結果）
        async connect(provider) {
          const r = await call('notion-sync-auth', { action: 'start', provider, returnUrl: appUrl() });
          window.location.assign(r.url);
          return new Promise(() => {});
        },
        disconnect: (provider) => rpc('ns_disconnect', { p_provider: provider }),
        checkNotion: (url) => call('notion-sync-api', { action: 'notion', url }),
        checkFolder: (folderId) => call('notion-sync-api', { action: 'folder', folderId }),
        async pickFolder(initialId) {
          const t = await call('notion-sync-auth', { action: 'picker' });
          const { openFolderPicker } = await import('../features/notion-sync/googlePicker');
          return openFolderPicker({ ...t, initialId });
        },
        list: () => rpc('ns_list'),
        get: (id) => rpc('ns_get', { p_id: id }),
        create: (v) => rpc('ns_create', { p: toP(v) }),
        update: (id, v) => rpc('ns_update', { p_id: id, p: toP(v) }),
        setPaused: (id, paused) => rpc('ns_set_paused', { p_id: id, p_paused: paused }),
        // 立即同步：Edge Function 無法連線時改為標記，由下一輪排程（5 分鐘內）執行
        async runNow(id) {
          try { return await call('notion-sync-run', { taskId: id }); } catch (e) {
            if (e.status === 0 || e.status >= 500) { await rpc('ns_request_run', { p_id: id }); return { queued: true }; }
            throw e;
          }
        },
        remove: (id, { trashDoc = false } = {}) => (trashDoc ? call('notion-sync-api', { action: 'delete', taskId: id, trashDoc: true }) : rpc('ns_delete', { p_id: id })),
      };
    })(),

    // ── 個人帳號設定 ──
    // ── AI 圖像工作室（Higgsfield，經 Edge Function image-studio；以登入者的工作階段呼叫，金鑰只在伺服器端） ──
    imageStudio: (() => {
      const call = async (action, params = {}) => {
        const { data, error } = await sb.functions.invoke('image-studio', { body: { action, ...params } });
        if (!error) return data;
        let res = null;
        try { res = await error.context?.json(); } catch { /* 非 JSON 回應 */ }
        const status = error.context?.status || 0;
        const er = res?.error || {};
        if (status === 401) throw unauthorized(er.message, er.code);
        throw new ApiError(status, er.message || (status ? 'AI 圖像服務暫時無法使用，請稍後再試' : '網路連線失敗，請稍後再試'), { code: er.code });
      };
      const simMeta = (meta) => ({ ...(meta.characterId ? { characterId: meta.characterId, characterRefs: meta.characterRefs, view: meta.view } : {}), ...(meta.refHashes?.length ? { refHashes: meta.refHashes } : {}) });
      return {
        verify: () => call('verify'), // 驗證憑證＋費用預估（不生成圖片）
        upload: (dataUrl, contentType) => call('upload', { dataUrl, contentType }),
        estimate: (model, input) => call('estimate', { model, input }),
        // characterId：伺服器帶入角色（characterRefs 張、依 view 挑選）；refHashes：使用者參考圖的 SHA-256（比對相同參數用）
        submit: (model, input, idempotencyKey, meta = {}) => call('submit', { model, input, idempotencyKey, mode: meta.mode, ...simMeta(meta) }),
        // 生成資源與成本控制：用量與上限、相同參數的既有成果、放大、資源設定（系統管理者）
        limits: () => call('limits'),
        saveLimits: (limits) => call('limits_save', { limits }).then((r) => r.limits),
        findSimilar: (model, input, meta = {}) => call('find_similar', { model, input, ...simMeta(meta) }).then((r) => r.items || []),
        upscale: (imageId) => call('upscale', { imageId }),
        status: (requestId) => call('status', { requestId }),
        cancel: (requestId) => call('cancel', { requestId }),
        removeBg: ({ imageUrl, dataUrl, sourceId }) => call('remove_bg', { ...(imageUrl ? { imageUrl } : { dataUrl }), sourceId }), // 去背（Recraft，每次 US$0.01）
        reconcile: () => call('reconcile'), // 補查未完成請求的狀態（平台費用同步前）
        // 生成紀錄（保存 30 天，加星號保留）
        history: ({ before = null, limit = 30 } = {}) => call('history', { before, limit }),
        pin: (id, pinned) => call('pin', { id, pinned }),
        deleteImage: (id) => call('delete', { id }),
        // 圖層拆分（Nano Banana 3）：layers 'auto'|'3'–'6'、image_size '1K'|'2K'、aspect_ratio、elements（選填）
        layersCreate: (params) => call('layers_create', params),
        layersAnalyze: (params) => call('layers_analyze', params),
        layerRename: (id, name) => call('layer_rename', { id, name }),
        layers: (sourceId) => call('layers', { sourceId }),
        // 角色庫與專案（第 1 階段）：專案＝分享單位；權限檢查在 Edge Function
        directory: () => call('directory').then((r) => r.people),
        projects: () => call('projects').then((r) => r.projects),
        projectSave: (p) => call('project_save', p).then((r) => r.project),
        projectDelete: (id) => call('project_delete', { id }),
        projectMembers: (projectId) => call('project_members', { projectId }).then((r) => r.members),
        memberSet: (projectId, userId, role) => call('member_set', { projectId, userId, role }).then((r) => r.members),
        memberRemove: (projectId, userId) => call('member_remove', { projectId, userId }),
        characters: () => call('characters').then((r) => r.characters),
        characterGet: (id) => call('character_get', { id }).then((r) => r.character),
        characterSave: (c) => call('character_save', c).then((r) => r.character),
        characterDelete: (id) => call('character_delete', { id }),
        characterFavorite: (id, favorite) => call('character_favorite', { id, favorite }),
        characterAnalyze: ({ imageUrl, dataUrl }) => call('character_analyze', imageUrl ? { imageUrl } : { dataUrl }),
        referenceUpload: (dataUrl) => call('reference_upload', { dataUrl }).then((r) => r.image),
      };
    })(),

    // ── AI 點數（1 點＝NT$1；RPC 見 migration 20270109090000_ai_wallet.sql） ──
    wallet: {
      async summary() { return rpc('my_wallet'); },
      async ledger({ userId = null, before = null, limit = 30 } = {}) { return rpc('wallet_ledger', { p_user: userId, p_before: before, p_limit: limit }); },
      async adminList() { return rpc('wallet_admin_list'); },
      async topup(userId, amount, note) { return rpc('wallet_topup', { p_user: userId, p_amount: amount, p_note: note || null }); },
      async adjust(userId, amount, note) { return rpc('wallet_adjust', { p_user: userId, p_amount: amount, p_note: note }); },
      async saveSettings({ markup, lowBalance }) { return rpc('wallet_settings_save', { p_markup: markup, p_low_balance: lowBalance }); },
      async topupTotals() { const r = await rpc('wallet_topup_totals'); return { month: Number(r.month) || 0, all: Number(r.all) || 0, count: Number(r.count) || 0 }; },
    },


    // ── 維修公告（RPC 見 migration 20270111090000_maintenance_notice.sql） ──
    maintenance: {
      async get() { return rpc('maintenance_notice'); },
      async save({ enabled, title, message, pages }) { return rpc('maintenance_notice_save', { p_enabled: enabled, p_title: title, p_message: message, p_pages: pages }); },
    },

    // ── AI 使用歷程（RPC 見 migration 20270110090000_ai_usage_history.sql） ──
    aiUsage: {
      async history({ userId = null, tool = null, from = null, to = null, limit = 50, offset = 0 } = {}) {
        return rpc('ai_usage_history', { p_user: userId, p_tool: tool, p_from: from, p_to: to, p_limit: limit, p_offset: offset });
      },
      async summary({ from = null, to = null } = {}) { return rpc('ai_usage_summary', { p_from: from, p_to: to }); },
    },

    // ── AI 圖片向量化（Recraft，經 Edge Function vectorize-ai） ──
    vectorizeAi: {
      async quota() { return rpc('ai_vectorize_quota'); },
      async setLimit(limit) { return rpc('set_ai_vectorize_limit', { p_limit: limit }); },
      async run(blob, { width, height, name = 'image' }) {
        const body = new FormData();
        body.append('file', blob, name);
        body.append('width', String(width));
        body.append('height', String(height));
        const { data, error } = await sb.functions.invoke('vectorize-ai', { body });
        if (!error) return data;
        let res = null;
        try { res = await error.context?.json(); } catch { /* 非 JSON 回應 */ }
        const status = error.context?.status || 0;
        const er = res?.error || {};
        if (status === 401) throw unauthorized(er.message, er.code);
        throw new ApiError(status, er.message || (status ? 'AI 向量化失敗，請稍後再試' : '網路連線失敗，請稍後再試'), { code: er.code });
      },
    },

    account: {
      async updateProfile(data) {
        const errs = validateAll(profileSchema, data);
        if (Object.keys(errs).length) throw new ApiError(422, '資料格式有誤', { code: 'VALIDATION', fields: errs });
        const u = await sessionUser();
        const rows = await run(sb.from('profiles').update({ name: data.name.trim() }).eq('id', u.id).select('id'));
        if (!rows.length) throw new ApiError(403, '無法更新個人資料', { code: 'FORBIDDEN' });
        return { ok: true };
      },
      // 一般變更需驗證目前密碼；被要求強制變更（臨時密碼）時免輸入
      async changePassword({ current, password, confirm }) {
        const u = await sessionUser();
        const forced = !!(await rpc('my_profile'))?.user?.must_change_password;
        const errs = validateAll(forced ? resetSchema : changePasswordSchema, { current, password, confirm });
        if (Object.keys(errs).length) throw new ApiError(422, '資料格式有誤', { code: 'VALIDATION', fields: errs });
        if (!forced) {
          // 用獨立的暫時 client 驗證目前密碼（不影響目前登入狀態；產生的 session 稍後一併登出）
          const check = createClient(SUPABASE_URL, SUPABASE_KEY,
            { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'mn-verify' } });
          const { error } = await check.auth.signInWithPassword({ email: u.email, password: current });
          if (error) throw new ApiError(422, '目前密碼不正確', { code: 'WRONG_PASSWORD', fields: { current: '目前密碼不正確' } });
        }
        const { error } = await sb.auth.updateUser({ password });
        if (error) {
          if (error.code === 'same_password') throw new ApiError(422, '新密碼不可與目前密碼相同', { code: 'SAME_PASSWORD', fields: { password: '新密碼不可與目前密碼相同' } });
          if (error.code === 'weak_password') throw new ApiError(422, '密碼強度不足', { code: 'VALIDATION', fields: { password: '密碼強度不足，請換一個' } });
          throw new ApiError(400, `變更密碼失敗：${error.message}`);
        }
        if (forced) await rpc('complete_password_change');
        await sb.auth.signOut({ scope: 'others' }); // 其他裝置全部登出，保留目前這台
        return { ok: true };
      },
      // 變更自己的 Email：驗證目前密碼後，由 Supabase 寄出確認信；點信中連結後才生效
      async requestEmailChange({ email, password }) {
        const u = await sessionUser();
        const next = String(email || '').trim().toLowerCase();
        const fields = {};
        if (!EMAIL_RE.test(next)) fields.email = 'Email 格式不正確';
        else if (next === String(u.email).toLowerCase()) fields.email = '與目前的 Email 相同';
        if (!password) fields.password = '請輸入目前密碼';
        if (Object.keys(fields).length) throw new ApiError(422, '資料格式有誤', { code: 'VALIDATION', fields });
        const check = createClient(SUPABASE_URL, SUPABASE_KEY,
          { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'mn-verify' } });
        const { error: pwErr } = await check.auth.signInWithPassword({ email: u.email, password });
        if (pwErr) throw new ApiError(422, '目前密碼不正確', { code: 'WRONG_PASSWORD', fields: { password: '目前密碼不正確' } });
        await check.auth.signOut({ scope: 'local' }).catch(() => {});
        const { error } = await sb.auth.updateUser({ email: next }, { emailRedirectTo: appUrl() });
        if (error) {
          if (error.code === 'email_exists') throw new ApiError(422, '此 Email 已被使用', { code: 'DUPLICATE', fields: { email: '此 Email 已被其他帳號使用' } });
          if (error.code === 'over_email_send_rate_limit') throw new ApiError(429, '寄信次數過多，請稍後再試');
          throw new ApiError(400, `無法變更 Email：${error.message}`);
        }
        return { pending: true, email: next, current: u.email };
      },
      async listSessions() {
        const { sessions } = await fn('listSessions');
        return sessions.map((s) => ({ ...s, createdAt: ms(s.createdAt), lastActiveAt: ms(s.lastActiveAt), remember: false }));
      },
      async revokeSession(id) {
        return fn('revokeSession', { sessionId: id });
      },
      async revokeOtherSessions() {
        const { sessions } = await fn('listSessions');
        await sb.auth.signOut({ scope: 'others' });
        return { count: sessions.filter((s) => !s.current).length };
      },
    },

    // ── 登入、密碼（不需登入） ──
    auth: {
      async login({ identifier, password, remember }) {
        const email = String(identifier || '').trim().toLowerCase();
        if (!EMAIL_RE.test(email)) throw new ApiError(422, '請輸入正確的 Email', { code: 'ACCOUNT_NOT_FOUND' });
        setRemember(remember);
        let res;
        try { res = await sb.auth.signInWithPassword({ email, password }); } catch { throw new ApiError(0, '網路連線失敗，請稍後再試', { code: 'NETWORK' }); }
        const { data, error } = res;
        if (error) {
          if (!error.status || /fetch/i.test(error.message)) throw new ApiError(0, '網路連線失敗，請稍後再試', { code: 'NETWORK' });
          if (error.code === 'invalid_credentials') throw new ApiError(401, 'Email 或密碼錯誤', { code: 'INVALID_PASSWORD' });
          if (error.code === 'email_not_confirmed') throw new ApiError(403, '尚未完成 Email 驗證，請先驗證後再登入', { code: 'EMAIL_NOT_VERIFIED', email });
          if (error.code === 'user_banned') throw new ApiError(403, '此帳號已停用，請聯絡系統管理員', { code: 'ACCOUNT_DISABLED' });
          if (error.status === 429) throw new ApiError(429, '嘗試次數過多，請稍後再試', { code: 'TOO_MANY' });
          throw new ApiError(error.status || 400, error.message || '登入失敗，請稍後再試');
        }
        return { token: data.session.access_token, expiresAt: data.session.expires_at * 1000,
          user: { name: data.user.user_metadata?.name || email } };
      },
      async logout() {
        await signOut('local');
        return { ok: true };
      },
      async checkAvailability() { return { available: true }; },
      async register() {
        throw new ApiError(403, '目前不開放自行註冊，請聯絡系統管理員建立帳號', { code: 'SIGNUP_DISABLED' });
      },
      async resendVerification(email) {
        const { error } = await sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: appUrl() } });
        if (error?.status === 429) throw new ApiError(429, '請稍候 60 秒後再重新寄送', { code: 'TOO_SOON' });
        return { ok: true };
      },
      async verifyEmail({ email, code, token }) {
        if (token) throw new ApiError(410, '驗證連結無效或已被使用', { code: 'TOKEN_INVALID' });
        const { error } = await sb.auth.verifyOtp({ email, token: String(code).trim(), type: 'signup' });
        if (error) {
          if (error.code === 'otp_expired') throw new ApiError(410, '驗證碼錯誤或已過期，請重新寄送', { code: 'CODE_EXPIRED' });
          throw new ApiError(422, '驗證碼錯誤，請再確認一次', { code: 'CODE_INVALID' });
        }
        await signOut('local'); // 驗證完成後回登入頁重新登入
        return { ok: true, email, username: email };
      },
      // 為避免洩漏哪些 Email 已註冊，無論是否存在都回傳相同結果
      async requestPasswordReset(email) {
        const v = String(email || '').trim().toLowerCase();
        if (!EMAIL_RE.test(v)) throw new ApiError(422, 'Email 格式不正確', { code: 'VALIDATION' });
        const { error } = await sb.auth.resetPasswordForEmail(v, { redirectTo: appUrl() });
        if (error?.status === 429) throw new ApiError(429, '申請太頻繁，請稍後再試', { code: 'TOO_SOON' });
        return { ok: true, maskedEmail: maskEmail(v) };
      },
      // 信件連結回來時已由 handleAuthRedirect 建立 session；token 為 recovery / invite / invalid
      async checkResetToken(token) {
        const { data } = await sb.auth.getSession();
        if (!['recovery', 'invite'].includes(token) || !data.session) {
          throw new ApiError(410, '此連結無效或已過期', { code: 'RESET_EXPIRED' });
        }
        return { maskedEmail: maskEmail(data.session.user.email) };
      },
      async resetPassword({ token, password, confirm }) {
        const errs = validateAll(resetSchema, { password, confirm });
        if (Object.keys(errs).length) throw new ApiError(422, '密碼不符合規則', { code: 'VALIDATION', fields: errs });
        const { data } = await sb.auth.getSession();
        if (!['recovery', 'invite'].includes(token) || !data.session) {
          throw new ApiError(410, '此連結無效或已過期', { code: 'RESET_EXPIRED' });
        }
        const email = data.session.user.email;
        const { error } = await sb.auth.updateUser({ password });
        if (error) {
          if (error.code === 'same_password') throw new ApiError(422, '新密碼不可與目前密碼相同', { code: 'SAME_PASSWORD', fields: { password: '新密碼不可與目前密碼相同' } });
          throw new ApiError(400, `設定密碼失敗：${error.message}`);
        }
        try { await rpc('complete_password_change'); } catch { /* 沒有待變更旗標時忽略 */ }
        await signOut('global'); // 重設後所有裝置需重新登入
        return { ok: true, username: email };
      },
    },

    // ── 登入狀態檢查：帳號被停用、或這台裝置被強制登出時回傳 false；網路異常時回傳 null（不判定） ──
    async sessionOk() {
      const { data } = await sb.auth.getSession();
      if (!data.session) return false;
      const { data: ok, error } = await sb.rpc('session_ok');
      if (error) return null;
      return !!ok;
    },

    // ── 即時更新（Realtime，仍受 RLS 限制）；每個函式都回傳取消訂閱函式 ──
    realtime: {
      // 會議列表：任何會議或參與人員變動
      onMeetingsChange(cb) {
        const ch = sb.channel(`meetings-list-${Math.random().toString(36).slice(2)}`)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'meetings' }, () => cb())
          .on('postgres_changes', { event: '*', schema: 'public', table: 'meeting_attendees' }, () => cb())
          .subscribe();
        return () => sb.removeChannel(ch);
      },
      // 單一會議：內容、基本資料、參與人員、刪除
      watchMeeting(id, { onContent, onMeeting, onAttendees, onDeleted }) {
        const ch = sb.channel(`meeting-${id}-${Math.random().toString(36).slice(2)}`)
          .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'meeting_contents', filter: `meeting_id=eq.${id}` },
            (p) => onContent?.({ version: p.new.version, updatedBy: p.new.updated_by }))
          .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'meetings', filter: `id=eq.${id}` }, (p) => onMeeting?.(toMeeting(p.new)))
          // Realtime 的 DELETE 事件無法加 filter，改為自行比對主鍵
          .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'meetings' }, (p) => { if (p.old?.id === id) onDeleted?.(); })
          .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'meeting_attendees', filter: `meeting_id=eq.${id}` }, () => onAttendees?.())
          .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'meeting_attendees', filter: `meeting_id=eq.${id}` }, () => onAttendees?.())
          .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'meeting_attendees' }, (p) => { if (p.old?.meeting_id === id) onAttendees?.(); })
          .subscribe();
        return () => sb.removeChannel(ch);
      },
      // 誰也在看這場會議（Presence）
      presence(id, me, onSync) {
        const ch = sb.channel(`presence-meeting-${id}`, { config: { presence: { key: `${me.id}-${Math.random().toString(36).slice(2, 8)}` } } });
        ch.on('presence', { event: 'sync' }, () => {
          const seen = new Map();
          Object.values(ch.presenceState()).flat().forEach((x) => { if (x.id && x.id !== me.id) seen.set(x.id, { id: x.id, name: x.name, color: x.color, editing: !!x.editing }); });
          onSync([...seen.values()]);
        }).subscribe((st) => { if (st === 'SUBSCRIBED') ch.track({ id: me.id, name: me.name, color: me.color }); });
        return () => sb.removeChannel(ch);
      },
    },

    // ── 通知（只能讀、標記自己的；新增由資料庫觸發器產生） ──
    notifications: {
      async list() {
        const rows = await run(sb.from('notifications').select('id, type, meeting_id, title, body, read_at, created_at')
          .order('created_at', { ascending: false }).limit(50));
        return rows.map((n) => ({ id: n.id, type: n.type, meetingId: n.meeting_id, title: n.title, body: n.body, read: !!n.read_at, at: ms(n.created_at) }));
      },
      async markRead(id) {
        await run(sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id).is('read_at', null));
        return { ok: true };
      },
      async markAllRead() {
        return { count: await rpc('mark_all_notifications_read') };
      },
      // 新通知即時推送（Realtime，仍受 RLS 限制）；回傳取消訂閱函式
      subscribe(onInsert) {
        let channel = null; let stopped = false;
        sb.auth.getSession().then(({ data }) => {
          const uid = data.session?.user?.id;
          if (!uid || stopped) return;
          channel = sb.channel(`notifications-${uid}`)
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${uid}` }, () => onInsert())
            .subscribe();
        });
        return () => { stopped = true; if (channel) sb.removeChannel(channel); };
      },
    },

    // ── 權限管理、帳號管理 ──
    admin: {
      async listRoles() {
        const [roles, rp, profiles] = await Promise.all([
          run(sb.from('roles').select('*').order('sort')),
          run(sb.from('role_permissions').select('role_id, permission_key')),
          run(sb.from('profiles').select('role_id')),
        ]);
        return roles.map((r) => ({
          id: r.id, name: r.name, desc: r.description, color: r.color, locked: r.locked,
          permissions: rp.filter((x) => x.role_id === r.id).map((x) => x.permission_key),
          userCount: profiles.filter((p) => p.role_id === r.id).length,
        }));
      },
      async saveRolePermissions(changes) {
        await rpc('save_role_permissions', { p_changes: changes });
        return this.listRoles();
      },
      async createRole({ name, desc, copyFrom }) {
        const r = await rpc('create_role', { p_name: name, p_description: desc || '', p_copy_from: copyFrom || null });
        const perms = await run(sb.from('role_permissions').select('permission_key').eq('role_id', r.id));
        return { id: r.id, name: r.name, desc: r.description, color: r.color, locked: r.locked, permissions: perms.map((x) => x.permission_key), userCount: 0 };
      },
      async deleteRole(roleId) {
        await rpc('delete_role', { p_role: roleId });
        return { ok: true };
      },
      async listUsers() {
        const [rows, roles] = await Promise.all([
          run(sb.from('profiles').select('id, username, name, role_id, active, color, must_change_password, created_at').order('created_at')),
          roleNames(),
        ]);
        return rows.map((p) => toProfile(p, roles));
      },
      async updateUser(userId, patch) {
        if ('roleId' in patch) await rpc('set_user_role', { p_user: userId, p_role: patch.roleId });
        if ('active' in patch) await fn('setActive', { userId, active: !!patch.active });
        return { ok: true };
      },
      async listAccounts() {
        const [rows, roles] = await Promise.all([rpc('list_accounts'), roleNames()]);
        return rows.map((p) => toProfile(p, roles));
      },
      async createAccount(data) {
        const r = await fn('create', data);
        return { user: toProfile(r.user, await roleNames()), tempPassword: r.tempPassword };
      },
      async updateAccount(userId, data) {
        const r = await fn('update', { userId, ...data });
        return toProfile(r.user, await roleNames());
      },
      async resetAccountPassword(userId, method) {
        return fn('resetPassword', { userId, method });
      },
      async unlockAccount() {
        throw new ApiError(400, '此版本沒有登入鎖定功能', { code: 'NOT_SUPPORTED' });
      },
      async revokeAccountSessions(userId) {
        return fn('revokeSessions', { userId });
      },
      async resendInvite(userId) {
        return fn('resendInvite', { userId });
      },
      async listAuditLogs() {
        const rows = await run(sb.from('audit_logs').select('id, actor_id, action, created_at').order('created_at', { ascending: false }).limit(100));
        return rows.map((a) => ({ id: a.id, userId: a.actor_id, action: a.action, at: ms(a.created_at) }));
      },
    },
  };
}
