// ─────────────────────────────────────────────────────────────
// 模擬後端（僅供預覽）。正式版會換成既有專案的 API，
// 但權限檢查（角色權限 + 會議參與權限）、版本衝突（409）等規則會在後端以同樣邏輯實作。
// 資料表對應：meetings / meeting_content / meeting_attendees / meeting_history
//            roles / role_permissions / users(.role_id) / permission_audit_logs / meeting_shares
//            sessions / auth_tokens（驗證碼、重設密碼） / outbox（模擬寄信）
// ─────────────────────────────────────────────────────────────
import { buildSeed, PERMISSIONS, DEMO_PASSWORD } from './seed';
import { validateAll, registerSchema, resetSchema, EMAIL_RE, changePasswordSchema, profileSchema, adminUserSchema } from '../utils/validators';

const KEY = 'meeting-notes-preview-db-v7';
let db = load();
import { devFlags } from './devFlags';
import { createFormsApi } from './mockForms';
import { createCostsApi } from './mockCosts';
import { createWalletApi } from './mockWallet';
import { createAiUsageApi } from './mockAiUsage';
import { createCompetitorApi } from './mockCompetitor';
import { createIntelApi } from './mockIntel';
import { createFxApi } from './mockFx';
import { createMarketApi } from './mockMarket';
import { createNotionSyncApi } from './mockNotionSync';
import { suggestSplit, tierOf } from '../features/image-studio/models';
export { devFlags };

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return buildSeed();
}
// 外部成員名單（舊資料為字串陣列時自動轉換；首次使用時匯入會議中用過的名字）
function externals() {
  if (!db.externals) db.externals = [...new Set(db.meetings.flatMap((m) => [...(m.guests || []), ...(m.hostName ? [m.hostName] : [])]))];
  db.externals = db.externals.map((x, i) => (typeof x === 'string' ? { id: `x-${i}-${x}`, name: x } : x));
  return db.externals;
}
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {}
}
export function resetDb() { db = buildSeed(); ready = ensurePasswords(); persist(); }

// ── 密碼與 Token 雜湊（正式版於伺服器端以 bcrypt / Argon2 實作） ──
const enc = new TextEncoder();
const toHex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (n = 16) => toHex(crypto.getRandomValues(new Uint8Array(n)));
async function sha256(str) { return toHex(await crypto.subtle.digest('SHA-256', enc.encode(str))); }
async function hashPassword(password, salt = randomHex(16)) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' }, key, 256);
  return { salt, hash: toHex(bits) };
}
function safeEqual(a, b) { // 固定時間比較，避免時序攻擊
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function verifyPassword(password, user) {
  const { hash } = await hashPassword(password, user.passwordSalt);
  return safeEqual(hash, user.passwordHash);
}
// 示範帳號：首次載入時把預設密碼雜湊後存入（不保存明文）
async function ensurePasswords() {
  let changed = false;
  for (const u of db.users) {
    if (!u.passwordHash && !u.pendingInvite) { const { salt, hash } = await hashPassword(DEMO_PASSWORD); u.passwordSalt = salt; u.passwordHash = hash; changed = true; }
    if (u.failedAttempts === undefined) { u.failedAttempts = 0; u.lockedUntil = null; }
  }
  ['sessions', 'authTokens', 'outbox'].forEach((k) => { if (!db[k]) { db[k] = []; changed = true; } });
  if (!db.seededDevices) { // 示範：Gary 另有一台手機登入中
    db.sessions.push({ id: uid('s'), tokenHash: randomHex(32), userId: 'u1', remember: true, device: 'Safari · iPhone',
      createdAt: Date.now() - 2 * 864e5, lastActiveAt: Date.now() - 3 * 3600e3, expiresAt: Date.now() + 28 * 864e5 });
    db.seededDevices = true; changed = true;
  }
  if (changed) persist();
}
let ready = ensurePasswords();
const SENSITIVE = ['passwordHash', 'passwordSalt', 'failedAttempts'];
const safeUser = (u) => Object.fromEntries(Object.entries(u).filter(([k]) => !SENSITIVE.includes(k)));
// 產生符合密碼規則、易於轉告的臨時密碼（排除易混淆字元）
function tempPassword() {
  const pick = (set, n) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => set[x % set.length]).join('');
  const raw = pick('ABCDEFGHJKLMNPQRSTUVWXYZ', 3) + pick('abcdefghijkmnpqrstuvwxyz', 5) + pick('23456789', 4);
  return raw.split('').sort(() => crypto.getRandomValues(new Uint8Array(1))[0] - 128).join('');
}

class ApiError extends Error {
  constructor(status, message, data) { super(message); this.status = status; this.data = data; this.code = data?.code; }
}
const delay = async (ms = devFlags.latency) => { await ready; await new Promise((r) => setTimeout(r, ms * (0.6 + Math.random() * 0.8))); };
const uid = (p) => p + Math.random().toString(36).slice(2, 9);
const clone = (x) => JSON.parse(JSON.stringify(x));
const permLabel = (k) => PERMISSIONS.find((p) => p.key === k)?.label || k;

// ── Session ──────────────────────────────
const SESSION_TTL = 8 * 3600e3;        // 未勾選「記住我」：閒置 8 小時失效（滑動延長）
const REMEMBER_TTL = 30 * 864e5;       // 勾選「記住我」：30 天
async function createSession(user, remember, device = '未知裝置') {
  const token = randomHex(32);
  db.sessions = db.sessions.filter((x) => x.expiresAt > Date.now());
  db.sessions.push({ id: uid('s'), tokenHash: await sha256(token), userId: user.id, remember: !!remember, device,
    createdAt: Date.now(), lastActiveAt: Date.now(), expiresAt: Date.now() + (remember ? REMEMBER_TTL : SESSION_TTL) });
  persist();
  return { token, expiresAt: Date.now() + (remember ? REMEMBER_TTL : SESSION_TTL) };
}
function revokeSessions(userId, exceptId) { db.sessions = db.sessions.filter((x) => x.userId !== userId || x.id === exceptId); }

// ── 一次性 Token（Email 驗證碼 / 驗證連結 / 重設密碼連結），只儲存雜湊 ──
async function issueToken(user, kind, ttl) {
  db.authTokens = db.authTokens.filter((t) => !(t.userId === user.id && t.kind === kind)); // 舊的立即失效
  const raw = randomHex(20);
  const code = kind === 'verify' ? String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, '0') : null;
  db.authTokens.push({ id: uid('t'), userId: user.id, kind, tokenHash: await sha256(raw), codeHash: code ? await sha256(code) : null,
    attempts: 0, createdAt: Date.now(), expiresAt: Date.now() + ttl, usedAt: null });
  return { raw, code };
}
function sendMail(to, subject, body, extra = {}) {
  db.outbox.unshift({ id: uid('mail'), to, subject, body, at: Date.now(), read: false, ...extra });
}
const maskEmail = (e) => e.replace(/^(.)(.*)(@.*)$/, (_, a, b, c) => a + '*'.repeat(Math.max(2, b.length)) + c);
const findByEmail = (email) => db.users.find((u) => u.email.toLowerCase() === String(email).trim().toLowerCase());
const findByIdentifier = (id) => { const v = String(id).trim().toLowerCase(); return db.users.find((u) => u.username.toLowerCase() === v || u.email.toLowerCase() === v); };
// AI 向量化額度（台北時間當日）
function aiQuota(u) {
  const limit = db.settings?.aiVectorizeLimit ?? 20;
  const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const used = (db.aiUsage || []).filter((x) => x.userId === u.id && new Date(x.at + 8 * 3600e3).toISOString().slice(0, 10) === day).length;
  return { allowed: permsOf(u).has('tools.vectorize_ai'), limit, used, remaining: Math.max(0, limit - used), canConfigure: permsOf(u).has('tools.vectorize_limit') };
}
function permsOf(user) {
  const role = db.roles.find((r) => r.id === user.roleId);
  if (role?.locked) return new Set(PERMISSIONS.map((p) => p.key)); // 系統管理員擁有所有權限（含之後新增的）
  return new Set(role?.permissions || []);
}
function requirePerm(user, key) {
  if (!permsOf(user).has(key)) throw new ApiError(403, `沒有「${permLabel(key)}」權限`);
}
// 與後端 accounts 函式一致：操作系統管理員帳號需要「權限管理」權限
function guardAdminTarget(user, target) {
  if (target?.roleId === 'admin' && !permsOf(user).has('system.permissions'))
    throw new ApiError(403, '操作系統管理員帳號需要「權限管理」權限', { code: 'FORBIDDEN' });
}

// ── 會議層級權限：角色權限 + 參與者設定 ─────────
function meetingAccess(user, m) {
  const perms = permsOf(user);
  const a = db.attendees.find((x) => x.meetingId === m.id && x.userId === user.id);
  const own = m.hostId === user.id || m.createdBy === user.id;
  let permission = null;
  if (perms.has('meeting.edit_all') || own) permission = 'editor';
  else if (a) permission = a.permission;
  else if (perms.has('meeting.view_all')) permission = 'viewer';
  return {
    permission,
    canArchive: permission === 'editor' && perms.has('meeting.archive'),
    canShare: permission === 'editor' && perms.has('meeting.share'),
    canDelete: perms.has('meeting.delete_all') || (own && perms.has('meeting.delete_own')),
  };
}
function getMeetingOr404(id) {
  const m = db.meetings.find((x) => x.id === id);
  if (!m) throw new ApiError(404, '找不到此會議，可能已被刪除');
  return m;
}
function assertCan(user, meetingId, need) {
  const m = getMeetingOr404(meetingId);
  const acc = meetingAccess(user, m);
  if (!acc.permission) throw new ApiError(403, '您沒有檢視此會議的權限');
  if (need === 'edit') {
    if (acc.permission !== 'editor') throw new ApiError(403, '您只有檢視權限，無法修改');
    if (m.status === 'archived') throw new ApiError(423, '會議已封存，請先取消封存');
  }
  return acc;
}
function log(meetingId, userId, action) {
  db.history.unshift({ id: uid('h'), meetingId, userId, action, at: Date.now() });
}
function audit(userId, action) {
  db.auditLogs.unshift({ id: uid('a'), userId, action, at: Date.now() });
}
// ── 即時更新（預覽：同一個分頁內的事件匯流排，模擬 Supabase Realtime） ──
const bus = new Set();
function emit(e) { setTimeout(() => bus.forEach((f) => { try { f(e); } catch { /* ignore */ } }), 0); }

function touch(meetingId) {
  const m = db.meetings.find((x) => x.id === meetingId);
  if (m) m.updatedAt = Date.now();
}
function maybeFail() {
  if (devFlags.failSaves) throw new ApiError(503, '網路連線失敗（模擬）');
}
const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 56]).join('');
const publicUser = (u) => ({ id: u.id, name: u.name, color: u.color, active: u.active });

// ── API ─────────────────────────────────────
const demoNotifications = [
  { id: 1, type: 'meeting_added', meetingId: 'm1', title: '你已被加入會議「2027 Q1 日本線產品規劃會議」', body: '林怡君 將你加入，權限：可編輯', read: false, at: Date.now() - 25 * 60e3 },
  { id: 2, type: 'meeting_updated', meetingId: 'm2', title: '「每週業務例會」的時間已變更', body: '林怡君 更新為 週四 09:30–10:30', read: false, at: Date.now() - 5 * 3600e3 },
  { id: 3, type: 'role_changed', meetingId: null, title: '你的角色已變更為「系統管理員」', body: '由 系統 變更，可使用的功能可能有所不同', read: true, at: Date.now() - 3 * 864e5 },
];
export function createApi(getToken, { onUnauthorized } = {}) {
  // 由 Session token 解析目前登入者；token 失效時通知前端登出
  let currentSession = null;
  // allowPending：帳號需強制變更密碼時，只允許少數 API（me、變更密碼、登出）
  const me = async ({ allowPending = false } = {}) => {
    await ready;
    const token = getToken();
    if (!token) throw new ApiError(401, '請先登入', { code: 'NOT_LOGGED_IN' });
    const h = await sha256(token);
    const sess = db.sessions.find((x) => x.tokenHash === h);
    const fail = (msg, code) => { const e = new ApiError(401, msg, { code }); onUnauthorized?.(e); return e; };
    if (!sess || sess.expiresAt < Date.now()) {
      if (sess) db.sessions = db.sessions.filter((x) => x !== sess);
      throw fail('登入已逾時，請重新登入', 'SESSION_EXPIRED');
    }
    const u = db.users.find((x) => x.id === sess.userId);
    if (!u || !u.active) { revokeSessions(sess.userId); persist(); throw fail('此帳號已停用，請聯絡系統管理員', 'ACCOUNT_DISABLED'); }
    if (!sess.remember) sess.expiresAt = Date.now() + SESSION_TTL;
    sess.lastActiveAt = Date.now();
    currentSession = sess;
    if (u.mustChangePassword && !allowPending) throw new ApiError(403, '請先變更密碼後再繼續使用', { code: 'PASSWORD_CHANGE_REQUIRED' });
    return u;
  };
  // AI 點數（預覽模式；圖轉向量、AI 圖像工作室扣點）
  const { internal: walletOps, ...walletApi } = createWalletApi({
    getDb: () => db, persist, me: () => me(), delay, ApiError, can: (u, key) => permsOf(u).has(key),
    profileName: (id) => db.users.find((x) => x.id === id)?.name ?? null, users: () => db.users.filter((x) => !x.pendingInvite),
  });
  return {
    wallet: walletApi,
    // 維修公告（預覽模式；規則同 migration 20270111090000_maintenance_notice.sql）
    maintenance: {
      async get() {
        await delay(40); await me();
        const n = db.settings?.maintenance || { enabled: false, title: '系統維修中', message: '系統正在進行維修，暫時無法使用，造成不便敬請見諒。', pages: [] };
        return { ...n, updatedBy: n.updatedBy ? db.users.find((x) => x.id === n.updatedBy)?.name ?? null : null };
      },
      async save({ enabled, title, message, pages = [] }) {
        await delay(100); const u = await me();
        if (u.roleId !== 'admin') throw new ApiError(403, '只有系統管理員可以設定維修公告', { code: 'FORBIDDEN' });
        const t = String(title || '').trim(); const m = String(message || '').trim();
        if (!t || t.length > 60) throw new ApiError(422, '標題需為 1–60 字', { code: 'BAD_TITLE' });
        if (!m || m.length > 1000) throw new ApiError(422, '公告內容需為 1–1000 字', { code: 'BAD_MESSAGE' });
        if (pages.length > 50 || pages.some((x) => !/^[a-z][a-z-]{1,30}$/.test(x))) throw new ApiError(422, '影響頁面格式不正確', { code: 'BAD_PAGES' });
        db.settings = { ...(db.settings || {}), maintenance: { enabled: !!enabled, title: t, message: m, pages: [...pages], updatedAt: new Date().toISOString(), updatedBy: u.id } };
        persist();
        return this.get();
      },
    },
    aiUsage: createAiUsageApi({ getDb: () => db, me: () => me(), delay, ApiError, can: (u, key) => permsOf(u).has(key) }),
    // 目前登入者與其權限（前端只用來決定顯示，真正的檢查都在後端）
    async me() {
      await delay(120);
      const u = await me({ allowPending: true });
      const role = db.roles.find((r) => r.id === u.roleId);
      return clone({ user: { ...safeUser(u), roleName: role?.name }, permissions: [...permsOf(u)] });
    },
    // 一般使用者清單（選主持人、參與人員用）
    async listUsers() {
      await delay(120);
      (await me());
      return clone(db.users.filter((u) => u.active).map(publicUser));
    },
    async listExternalMembers() {
      await delay(80);
      (await me());
      return clone([...externals()].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant')));
    },
    async renameExternalMember(id, name) {
      await delay(120);
      const u = await me();
      const n = (name || '').trim();
      if (!n || n.length > 40) throw new ApiError(422, '名字需為 1–40 個字');
      const x = externals().find((e) => e.id === id);
      if (!x) throw new ApiError(404, '找不到此外部成員');
      if (externals().some((e) => e.id !== id && e.name.toLowerCase() === n.toLowerCase())) throw new ApiError(409, '已有相同名字的外部成員');
      const old = x.name; x.name = n;
      if (old !== n) db.meetings.forEach((m) => {
        let changed = false;
        if ((m.guests || []).includes(old)) { m.guests = [...new Set(m.guests.map((g) => (g === old ? n : g)))]; changed = true; }
        if (m.hostName === old) { m.hostName = n; changed = true; }
        if (changed) { m.updatedAt = Date.now(); log(m.id, u.id, '修改會議資料'); emit({ type: 'meeting', id: m.id, meeting: clone(m), by: u.id }); }
      });
      persist();
      return { id, name: n, old };
    },
    async deleteExternalMember(id) {
      await delay(120);
      (await me());
      if (!externals().some((e) => e.id === id)) throw new ApiError(404, '找不到此外部成員');
      db.externals = externals().filter((e) => e.id !== id);
      persist();
      return { ok: true };
    },
    async addExternalMember(name) {
      await delay(80);
      (await me());
      const n = (name || '').trim();
      if (!n || n.length > 40) throw new ApiError(422, '名字需為 1–40 個字');
      if (!externals().some((x) => x.name.toLowerCase() === n.toLowerCase())) { db.externals.push({ id: uid('x'), name: n }); persist(); }
      return n;
    },

    async listMeetings() {
      await delay(200);
      const u = (await me());
      return clone(
        db.meetings
          .map((m) => ({ m, acc: meetingAccess(u, m) }))
          .filter(({ acc }) => acc.permission)
          .sort((a, b) => (b.m.date + b.m.start).localeCompare(a.m.date + a.m.start))
          .map(({ m, acc }) => ({ ...m, ...acc, attendeeCount: db.attendees.filter((a) => a.meetingId === m.id).length }))
      );
    },

    async getMeeting(id) {
      await delay(250);
      const u = (await me());
      const acc = assertCan(u, id, 'view');
      return clone({
        meeting: getMeetingOr404(id),
        attendees: db.attendees.filter((a) => a.meetingId === id),
        content: db.content[id],
        ...acc,
      });
    },

    async getContent(id) {
      await delay(150);
      const u = (await me());
      assertCan(u, id, 'view');
      return clone(db.content[id]);
    },

    async createMeeting(data) {
      await delay();
      maybeFail();
      const u = (await me());
      requirePerm(u, 'meeting.create');
      const now = Date.now();
      const m = {
        id: uid('m'), title: data.title || '未命名會議', date: data.date, start: data.start || '10:00', end: data.end || '11:00',
        location: '', onlineUrl: '', hostId: u.id, type: data.type || '例行會議', status: 'draft', guests: [],
        createdBy: u.id, createdAt: now, updatedAt: now,
      };
      db.meetings.push(m);
      db.attendees.push({ meetingId: m.id, userId: u.id, permission: 'editor' });
      db.content[m.id] = { version: 1, doc: data.doc, updatedAt: now, updatedBy: u.id };
      log(m.id, u.id, '建立會議');
      persist();
      emit({ type: 'meeting', id: m.id });
      return clone(m);
    },

    async updateMeeting(id, patch) {
      await delay();
      maybeFail();
      const u = (await me());
      const m = getMeetingOr404(id);
      const onlyStatus = Object.keys(patch).length === 1 && 'status' in patch;
      if (onlyStatus) {
        const acc = meetingAccess(u, m);
        if (acc.permission !== 'editor') throw new ApiError(403, '您只有檢視權限，無法修改');
        if ((patch.status === 'archived' || m.status === 'archived') && !acc.canArchive) throw new ApiError(403, '沒有「封存會議」權限');
      } else assertCan(u, id, 'edit');
      if ('guests' in patch) {
        const g = [...new Set((patch.guests || []).map((x) => String(x).trim()).filter(Boolean))];
        if (g.some((x) => x.length > 40)) throw new ApiError(422, '名字最多 40 個字');
        if (g.length > 50) throw new ApiError(422, '外部參與人員最多 50 位');
        patch = { ...patch, guests: g };
      }
      if ('hostName' in patch) {
        const n = (patch.hostName || '').trim() || null;
        if (n && n.length > 40) throw new ApiError(422, '名字最多 40 個字');
        patch = { ...patch, hostName: n };
      }
      const allowed = ['title', 'date', 'start', 'end', 'location', 'onlineUrl', 'hostId', 'type', 'status', 'guests', 'hostName'];
      allowed.forEach((k) => { if (k in patch) m[k] = patch[k]; });
      m.updatedAt = Date.now();
      if ('status' in patch) log(id, u.id, `變更狀態為「${{ draft: '草稿', done: '已完成', archived: '已封存' }[patch.status]}」`);
      else log(id, u.id, '修改會議資料');
      persist();
      emit({ type: 'meeting', id, meeting: clone(m), by: u.id });
      return clone(m);
    },

    async deleteMeeting(id) {
      await delay();
      maybeFail();
      const u = (await me());
      const m = getMeetingOr404(id);
      if (!meetingAccess(u, m).canDelete) throw new ApiError(403, '沒有刪除此會議的權限');
      db.meetings = db.meetings.filter((x) => x.id !== id);
      db.attendees = db.attendees.filter((x) => x.meetingId !== id);
      db.shares = db.shares.filter((x) => x.meetingId !== id); // 刪除會議時一併失效分享連結
      delete db.content[id];
      persist();
      emit({ type: 'deleted', id });
      return { ok: true };
    },

    async setAttendees(id, list) {
      await delay();
      maybeFail();
      const u = (await me());
      assertCan(u, id, 'edit');
      db.attendees = db.attendees.filter((x) => x.meetingId !== id).concat(list.map((a) => ({ ...a, meetingId: id })));
      touch(id);
      log(id, u.id, '更新參與人員');
      persist();
      emit({ type: 'attendees', id });
      return clone(db.attendees.filter((x) => x.meetingId === id));
    },

    // 樂觀鎖：baseVersion 與伺服器不同 → 409 衝突
    async saveContent(id, doc, baseVersion) {
      await delay();
      maybeFail();
      const u = (await me());
      assertCan(u, id, 'edit');
      const cur = db.content[id];
      if (cur.version !== baseVersion) throw new ApiError(409, '此會議已被其他人更新', clone(cur));
      const next = { version: cur.version + 1, doc, updatedAt: Date.now(), updatedBy: u.id };
      db.content[id] = next;
      touch(id);
      const last = db.history.filter((h) => h.meetingId === id).sort((a, b) => b.at - a.at)[0];
      const label = `編輯內容（版本 ${next.version}）`;
      if (last && last.userId === u.id && last.action.startsWith('編輯內容') && Date.now() - last.at < 120e3) {
        last.action = label; last.at = Date.now();
      } else log(id, u.id, label);
      persist();
      emit({ type: 'content', id, version: next.version, updatedBy: u.id });
      return { version: next.version, updatedAt: next.updatedAt };
    },

    async listHistory(meetingId) {
      await delay(200);
      assertCan((await me()), meetingId, 'view');
      return clone(db.history.filter((h) => h.meetingId === meetingId).sort((a, b) => b.at - a.at).slice(0, 50));
    },

    // 圖片上傳：正式版改用既有雲端儲存（回傳 URL），預覽以 data URL 代替
    async uploadImage(meetingId, file) {
      assertCan((await me()), meetingId, 'edit');
      if (!/^image\/(png|jpe?g|gif|webp)$/.test(file.type)) throw new ApiError(415, '僅支援 PNG、JPG、GIF、WebP');
      if (file.size > 5 * 1024 * 1024) throw new ApiError(413, '圖片不可超過 5MB');
      await delay(400);
      return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve({ url: r.result });
        r.onerror = () => reject(new ApiError(500, '讀取圖片失敗'));
        r.readAsDataURL(file);
      });
    },

    // ── 分享（meeting_shares） ─────────────────────
    async getShare(meetingId) {
      await delay(150);
      const u = (await me());
      const acc = assertCan(u, meetingId, 'view');
      if (!acc.canShare) throw new ApiError(403, '沒有「分享會議」權限');
      return clone(db.shares.find((s) => s.meetingId === meetingId) || null);
    },
    // patch: { enabled, scope: 'org'|'public', expiresInDays: 7|30|0 }
    async updateShare(meetingId, patch) {
      await delay(300);
      maybeFail();
      const u = (await me());
      const m = getMeetingOr404(meetingId);
      if (!meetingAccess(u, m).canShare) throw new ApiError(403, '沒有「分享會議」權限');
      let s = db.shares.find((x) => x.meetingId === meetingId);
      if (!s) {
        s = { meetingId, token: newToken(), enabled: true, scope: 'org', expiresAt: Date.now() + 30 * 864e5, createdBy: u.id, createdAt: Date.now(), viewCount: 0 };
        db.shares.push(s);
        log(meetingId, u.id, '建立分享連結');
      }
      if ('scope' in patch) {
        if (!['org', 'public'].includes(patch.scope)) throw new ApiError(422, '無效的分享範圍');
        if (patch.scope !== s.scope) log(meetingId, u.id, `分享範圍改為「${patch.scope === 'public' ? '任何知道連結的人' : '僅限公司成員'}」`);
        s.scope = patch.scope;
      }
      if ('expiresInDays' in patch) s.expiresAt = patch.expiresInDays ? Date.now() + patch.expiresInDays * 864e5 : null;
      if ('enabled' in patch && patch.enabled !== s.enabled) {
        s.enabled = !!patch.enabled;
        log(meetingId, u.id, s.enabled ? '開啟分享連結' : '關閉分享連結');
      }
      persist();
      return clone(s);
    },
    // 重設連結：舊連結立即失效
    async resetShareToken(meetingId) {
      await delay(300);
      maybeFail();
      const u = (await me());
      const m = getMeetingOr404(meetingId);
      if (!meetingAccess(u, m).canShare) throw new ApiError(403, '沒有「分享會議」權限');
      const s = db.shares.find((x) => x.meetingId === meetingId);
      if (!s) throw new ApiError(404, '尚未建立分享連結');
      s.token = newToken();
      s.viewCount = 0;
      log(meetingId, u.id, '重設分享連結（舊連結已失效）');
      persist();
      return clone(s);
    },
    // 讀取分享內容：只回傳預覽需要的欄位（不含 email、修改紀錄等）
    async getSharedMeeting(token) {
      await delay(300);
      const s = db.shares.find((x) => x.token === token);
      if (!s || !s.enabled) throw new ApiError(404, '此分享連結不存在或已關閉');
      if (s.expiresAt && s.expiresAt < Date.now()) throw new ApiError(410, '此分享連結已過期');
      if (s.scope === 'org') {
        try { await me(); } catch { throw new ApiError(401, "此會議僅限公司成員檢視，請先登入", { code: "LOGIN_REQUIRED" }); }
      }
      const m = getMeetingOr404(s.meetingId);
      const name = (id) => { const x = db.users.find((y) => y.id === id); return x ? { id: x.id, name: x.name, color: x.color } : null; };
      s.viewCount++;
      persist();
      return clone({
        meeting: { title: m.title, date: m.date, start: m.start, end: m.end, location: m.location, onlineUrl: m.onlineUrl, type: m.type, status: m.status },
        host: m.hostName ? { id: null, name: m.hostName, external: true } : name(m.hostId),
        attendees: db.attendees.filter((a) => a.meetingId === m.id).map((a) => name(a.userId)).filter(Boolean),
        guests: m.guests || [],
        doc: db.content[m.id].doc,
        updatedAt: db.content[m.id].updatedAt,
        scope: s.scope,
        expiresAt: s.expiresAt,
      });
    },

    // ── 個人帳號設定（登入者本人） ─────────────────
    // ── AI 圖片向量化（預覽模式：模擬額度與結果，不會呼叫 Recraft） ──
    // ── 平台費用管理（僅系統管理員） ──
    forms: createFormsApi({ getDb: () => db, persist, me: () => me(), can: (u, key) => permsOf(u).has(key), delay, ApiError }),
    costs: createCostsApi({ getDb: () => db, persist, me: () => me(), delay, ApiError }),
    competitor: createCompetitorApi({ getDb: () => db, persist, me: () => me(), can: (u, key) => permsOf(u).has(key), delay, ApiError }),
    // 市場數據（預覽模式：示範資料，非真實統計）
    market: createMarketApi({ guard: async () => { const u = await me(); if (!permsOf(u).has('market.view') && !permsOf(u).has('market.manage')) requirePerm(u, 'ai.competitor_view'); }, delay }),
    fx: createFxApi({ getDb: () => db, persist, me: () => me(), delay, ApiError, can: (u, key) => permsOf(u).has(key) }),
    intel: createIntelApi({ getDb: () => db, persist, me: () => me(), delay, ApiError, walletOps, can: (u, key) => permsOf(u).has(key), userName: (id) => db.users.find((x) => x.id === id)?.name ?? null }),
    notionSync: createNotionSyncApi({ getDb: () => db, persist, me: () => me(), can: (u, key) => permsOf(u).has(key), delay, ApiError }),

    // AI 圖像工作室（預覽模式：不連線 Higgsfield，回傳示範結果）
    imageStudio: (() => {
      const jobs = new Map(); // requestId → { at, input, canceled }
      const idem = new Map(); // Idempotency-Key → 送出結果（Promise）
      // 「使用 AI 圖像工作室」或系統管理者（與 Edge Function 相同）
      const guard = async () => { const u = await me(); if (!permsOf(u).has('ai.image_studio')) requirePerm(u, 'system.permissions'); return u; };
      // 測試用延遲（只在預覽模式）：localStorage mock.imageStudio.delays = {"status":4000,"estimate:4k":1500}
      const testDelay = (k) => { try { return Number(JSON.parse(localStorage.getItem('mock.imageStudio.delays') || '{}')[k]) || 0; } catch { return 0; } };
      // 示範圖：依提示詞產生色塊 SVG（不連線 Higgsfield）
      const demo = (input) => {
        const [w, h] = (input.aspect_ratio || '1:1').split(':').map(Number).map((x) => (Number.isFinite(x) ? x : 1));
        const W = 512; const H = Math.round((W * h) / w) || 512;
        const hue = [...String(input.prompt)].reduce((n, c) => n + c.charCodeAt(0), 0) % 360;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="hsl(${hue},60%,92%)"/><circle cx="${W / 2}" cy="${H / 2}" r="${Math.min(W, H) / 4}" fill="hsl(${hue},70%,55%)"/><text x="50%" y="${H - 24}" font-size="20" text-anchor="middle" fill="#555">預覽模式示範圖</text></svg>`;
        return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      };
      // ── 生成資源與成本控制（與 Edge Function lib/limits.ts、RPC image_studio_reserve 相同規則；預設值同 migration）──
      const LIMITS_DEFAULT = {
        defaults: { count: 1, tier: 'draft', refs: 1 }, counts: [1, 2, 4], maxPerRequest: 4, maxRefs: 5, recommendRefs: 3,
        tiers: ['draft', 'standard', 'high', 'ultra'], retry: 1, warnRatio: 0.8,
        user: { dailyImages: 30, monthlyImages: 300, dailyUsd: null, monthlyUsd: null }, org: { dailyImages: 300, monthlyImages: 3000, dailyUsd: null, monthlyUsd: null },
        prices: { google: { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 }, flashLite: { input: 0.3, output: 2.5 }, recraft: { upscale: 0.004, remove_bg: 0.01 } },
      };
      const limitsOf = () => (db.imageStudioLimits ||= JSON.parse(JSON.stringify(LIMITS_DEFAULT)));
      const taipeiStart = (unit) => { const t = new Date(Date.now() + 8 * 3600e3); const d = Date.UTC(t.getUTCFullYear(), unit === 'month' ? t.getUTCMonth() : t.getUTCMonth(), unit === 'month' ? 1 : t.getUTCDate()); return d - 8 * 3600e3; };
      const totals = (uid) => {
        const d0 = taipeiStart('day'); const m0 = taipeiStart('month');
        const rows = (db.imageStudioUsage || []).filter((x) => (x.at || 0) >= m0 && !['failed', 'nsfw', 'canceled', 'error'].includes(x.status));
        const imgs = (x) => (x.kind === 'generate' && !/\/layers$|analyze$/.test(x.model) ? Number(x.images) || 1 : 0);
        const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
        const mine = rows.filter((x) => x.userId === uid); const today = (l) => l.filter((x) => x.at >= d0);
        const pack = (l) => ({ dailyImages: sum(today(l), imgs), monthlyImages: sum(l, imgs), dailyUsd: Math.round(sum(today(l), (x) => Number(x.usd) || 0) * 1e4) / 1e4, monthlyUsd: Math.round(sum(l, (x) => Number(x.usd) || 0) * 1e4) / 1e4 });
        return { user: pack(mine), org: pack(rows) };
      };
      const LABEL = { daily: '今日', monthly: '本月' };
      // 預留：JavaScript 單執行緒，檢查與寫入之間不會被其他請求插入（對應資料庫的加鎖）
      const reserve = (u, images, usd, { defer = false } = {}) => {
        const cfg = limitsOf();
        if (images > 0 && cfg.maxPerRequest != null && images > cfg.maxPerRequest) throw new ApiError(429, `單次最多生成 ${cfg.maxPerRequest} 張`, { code: 'OVER_REQUEST' });
        const used = totals(u.id); let warn = false;
        for (const scope of ['user', 'org']) for (const key of ['dailyImages', 'monthlyImages', 'dailyUsd', 'monthlyUsd']) {
          const lim = cfg[scope]?.[key]; if (lim == null) continue;
          const cur = used[scope][key]; const add = key.endsWith('Images') ? Math.max(images, 0) : Math.max(Number(usd) || 0, 0);
          if ((add > 0 && cur + add > lim) || (add === 0 && cur >= lim)) {
            const what = key.endsWith('Images') ? `${lim} 張` : `US$${Number(lim).toFixed(2)}`;
            throw new ApiError(429, `已達${scope === 'org' ? '全公司' : '個人'}${LABEL[key.startsWith('daily') ? 'daily' : 'monthly']}${key.endsWith('Images') ? '生成張數' : '預算'}上限（${what}），已停止新增付費工作；如需調整請洽系統管理者`, { code: 'OVER_LIMIT' });
          }
          if (lim > 0 && cur + add >= lim * (cfg.warnRatio ?? 0.8)) warn = true;
        }
        // AI 點數：預扣；同步完成的工作立即結算（defer＝之後再結算或退回）
        const ref = crypto.randomUUID();
        walletOps.hold(u.id, 'image_studio', ref, usd);
        const wallet = defer ? null : walletOps.settle('image_studio', ref);
        return { warn, ref, wallet: wallet && { charged: wallet.charged, balance: wallet.balance } };
      };
      const checkTier = (input) => { const t = tierOf(input?.image_size ?? input?.resolution); if (t && !limitsOf().tiers.includes(t)) throw new ApiError(422, '這個解析度目前未開放，請改用其他解析度或洽系統管理者', { code: 'TIER_DISABLED' }); };
      // 參數指紋（與 Edge Function similarHash 相同組成）：模型＋參數（不含參考圖網址）＋角色與帶入張數、視角＋參考圖內容雜湊
      const simKey = (model, input, meta = {}) => { const { image_urls: _u, character_refs: _c, ...p } = input || {}; return JSON.stringify([model, Object.keys(p).sort().map((k) => [k, p[k]]), meta.characterId || '', meta.characterId ? [Number(meta.characterRefs) || 1, meta.view || ''] : [], (meta.refHashes || []).slice(0, 10)]); };

      // 生成紀錄（與正式版 image_studio_images 相同規則：只看自己的、30 天後刪除未加星號的）
      const KEEP_DAYS = 30;
      const stripInput = (input = {}) => { const { image_urls: refs, ...rest } = input; return refs?.length ? { ...rest, image_count: refs.length } : rest; };
      const saveImages = (userId, meta, urls) => {
        const { prompt = null, ...params } = meta.input || {};
        const usageId = crypto.randomUUID(); const at = Date.now();
        const rows = urls.map((url, i) => ({ id: crypto.randomUUID(), userId, usage_id: usageId, kind: meta.kind, source_id: meta.sourceId || null, provider: meta.provider, model: meta.model, mode: meta.mode || null,
          prompt, params, url, mime: 'image/png', series_index: meta.kind !== 'layer' && urls.length > 1 ? i + 1 : null, series_total: meta.kind !== 'layer' && urls.length > 1 ? urls.length : null,
          layer_index: meta.kind === 'layer' ? i : null, character_id: meta.characterId || null, pinned: false, created_at: new Date(at + i).toISOString() }));
        db.imageStudioImages = [...rows, ...(db.imageStudioImages || [])];
        persist();
        return rows.map((r) => ({ id: r.id, url: r.url, run: usageId, createdAt: new Date(at).toISOString() }));
      };
      const toItem = ({ userId: _u, ...r }) => r;
      // 所有子孫圖層（原圖 → 圖層 → 再次拆解的子圖層…）
      const descendants = (userId, rootId) => {
        const out = []; let frontier = [rootId];
        while (frontier.length) {
          const next = (db.imageStudioImages || []).filter((x) => x.userId === userId && x.kind === 'layer' && frontier.includes(x.source_id));
          out.push(...next); frontier = next.map((x) => x.id);
        }
        return out;
      };
      // ── 角色庫與專案（與 Edge Function lib/characters.ts 相同規則）──
      const projectsOf = () => (db.imageStudioProjects ||= []);
      const membersOf = () => (db.imageStudioMembers ||= []);
      const charsOf = () => (db.imageStudioCharacters ||= []);
      const DEFAULT_LOCKS = { face: true, proportions: true, silhouette: true, palette: true, style: true, outfit: false, accessories: false };
      const FEATURE_KEYS = ['summary', 'face', 'hair', 'proportions', 'silhouette', 'palette', 'outfit', 'accessories', 'materials', 'style'];
      const clip = (v, n) => Array.from(String(v ?? '').trim()).slice(0, n).join('');
      const projectRole = (uid, pid) => { const p = projectsOf().find((x) => x.id === pid); if (!p) return null; if (p.owner_id === uid) return 'owner'; return membersOf().find((m) => m.project_id === pid && m.user_id === uid)?.role || null; };
      const chAccess = (uid, c) => (c.owner_id === uid ? 'owner' : c.project_id ? projectRole(uid, c.project_id) : null);
      const editable = (r) => r === 'owner' || r === 'editor';
      const imgRow = (id) => (db.imageStudioImages || []).find((x) => x.id === id);
      const directoryList = () => (db.users || []).filter((x) => x.active && (permsOf(x).has('ai.image_studio') || permsOf(x).has('system.permissions'))).map((x) => ({ id: x.id, name: x.name, email: x.email, color: x.color })).sort((a, b) => a.name.localeCompare(b.name));
      const shapeChar = (c, uid, withRefs = true) => {
        const role = chAccess(uid, c);
        return { id: c.id, projectId: c.project_id, ownerId: c.owner_id, name: c.name, category: c.category || '', favorite: (c.favorited_by || []).includes(uid), baseImageId: c.base_image_id, baseUrl: imgRow(c.base_image_id)?.url || null,
          ...(withRefs ? { refs: (c.ref_ids || []).map((id, i) => ({ id, view: c.ref_views?.[i] || 'other', url: imgRow(id)?.url || null })) } : {}),
          features: c.features || {}, locks: { ...DEFAULT_LOCKS, ...(c.locks || {}) }, prompt: c.prompt || '', role, canEdit: editable(role), updatedAt: c.updated_at };
      };
      const findChar = (uid, id) => { const c = charsOf().find((x) => x.id === id); const role = c ? chAccess(uid, c) : null; if (!c || !role) throw new ApiError(404, '找不到這個角色', { code: 'NOT_FOUND' }); return { c, role }; };
      const ownerOfProject = (uid, pid) => { if (projectRole(uid, pid) !== 'owner') throw new ApiError(403, '只有專案擁有者可以進行這個操作', { code: 'FORBIDDEN' }); };
      const memberList = (pid) => { const p = projectsOf().find((x) => x.id === pid); const who = (id) => (db.users || []).find((x) => x.id === id) || {};
        return [{ userId: p.owner_id, role: 'owner', name: who(p.owner_id).name, email: who(p.owner_id).email, color: who(p.owner_id).color }, ...membersOf().filter((m) => m.project_id === pid).map((m) => ({ userId: m.user_id, role: m.role, name: who(m.user_id).name, email: who(m.user_id).email, color: who(m.user_id).color }))]; };
      return {
        async directory() { await delay(80); await guard(); return directoryList(); },
        async projects() {
          await delay(80); const u = await guard();
          return projectsOf().filter((p) => projectRole(u.id, p.id)).sort((a, b) => b.updated_at.localeCompare(a.updated_at))
            .map((p) => ({ id: p.id, name: p.name, description: p.description || '', archived: false, role: projectRole(u.id, p.id), ownerId: p.owner_id, members: 1 + membersOf().filter((m) => m.project_id === p.id).length, characters: charsOf().filter((c) => c.project_id === p.id).length }));
        },
        async projectSave({ id, name, description = '' } = {}) {
          await delay(80); const u = await guard();
          const n = clip(name, 60); if (!n) throw new ApiError(422, '請輸入專案名稱', { code: 'BAD_INPUT' });
          const now = new Date().toISOString();
          if (id) { ownerOfProject(u.id, id); Object.assign(projectsOf().find((p) => p.id === id), { name: n, description: clip(description, 500), updated_at: now }); persist(); return { id, name: n, description }; }
          const p = { id: crypto.randomUUID(), owner_id: u.id, name: n, description: clip(description, 500), created_at: now, updated_at: now };
          projectsOf().push(p); persist(); return { id: p.id, name: n, description: p.description };
        },
        async projectDelete(id) {
          await delay(80); const u = await guard(); ownerOfProject(u.id, id);
          db.imageStudioProjects = projectsOf().filter((p) => p.id !== id);
          db.imageStudioMembers = membersOf().filter((m) => m.project_id !== id);
          charsOf().forEach((c) => { if (c.project_id === id) c.project_id = null; }); // 角色回到建立者個人
          persist(); return { ok: true };
        },
        async projectMembers(projectId) { await delay(80); const u = await guard(); if (!projectRole(u.id, projectId)) throw new ApiError(404, '找不到這個專案', { code: 'NOT_FOUND' }); return memberList(projectId); },
        async memberSet(projectId, userId, role) {
          await delay(80); const u = await guard(); ownerOfProject(u.id, projectId);
          if (!['editor', 'viewer'].includes(role)) throw new ApiError(422, '成員角色只能是編輯者或檢視者', { code: 'BAD_ROLE' });
          if (userId === u.id) throw new ApiError(422, '擁有者不需要加入成員', { code: 'BAD_MEMBER' });
          if (!directoryList().some((x) => x.id === userId)) throw new ApiError(422, '這位同事沒有「使用 AI 圖像工作室」權限，請先在權限管理指派', { code: 'NO_PERMISSION' });
          const m = membersOf().find((x) => x.project_id === projectId && x.user_id === userId);
          if (m) m.role = role; else membersOf().push({ project_id: projectId, user_id: userId, role, added_by: u.id });
          persist(); return memberList(projectId);
        },
        async memberRemove(projectId, userId) {
          await delay(80); const u = await guard();
          if (projectRole(u.id, projectId) !== 'owner' && userId !== u.id) throw new ApiError(403, '只有專案擁有者可以移除成員', { code: 'FORBIDDEN' });
          db.imageStudioMembers = membersOf().filter((m) => !(m.project_id === projectId && m.user_id === userId)); persist(); return { ok: true };
        },
        async characters() { await delay(100); const u = await guard(); return charsOf().filter((c) => chAccess(u.id, c)).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map((c) => shapeChar(c, u.id, false)); },
        async characterGet(id) { await delay(80); const u = await guard(); return shapeChar(findChar(u.id, id).c, u.id); },
        async characterSave(body = {}) {
          await delay(120); const u = await guard();
          const name = clip(body.name, 40); if (!name) throw new ApiError(422, '請輸入角色名稱', { code: 'BAD_INPUT' });
          const projectId = body.projectId || null;
          if (projectId && !editable(projectRole(u.id, projectId))) throw new ApiError(403, '沒有在這個專案新增或修改角色的權限', { code: 'FORBIDDEN' });
          if (!body.baseImageId) throw new ApiError(422, '請指定角色基準圖', { code: 'NEED_BASE' });
          const refs = (body.refs || []).slice(0, 6).filter((r) => r.id !== body.baseImageId);
          const features = Object.fromEntries(FEATURE_KEYS.map((k) => [k, clip(body.features?.[k], 200)]));
          features.colors = (body.features?.colors || []).filter((x) => /^#[0-9a-f]{6}$/i.test(x)).slice(0, 8).map((x) => x.toLowerCase());
          const locks = Object.fromEntries(Object.keys(DEFAULT_LOCKS).map((k) => [k, typeof body.locks?.[k] === 'boolean' ? body.locks[k] : DEFAULT_LOCKS[k]]));
          const row = { name, category: clip(body.category, 30), project_id: projectId, base_image_id: body.baseImageId, ref_ids: refs.map((r) => r.id), ref_views: refs.map((r) => r.view || 'other'), features, locks, prompt: clip(body.prompt, 2000), updated_at: new Date().toISOString() };
          const own = (ids, keep = []) => ids.filter((id) => !keep.includes(id)).every((id) => imgRow(id)?.userId === u.id);
          if (body.id) {
            const { c, role } = findChar(u.id, body.id);
            if (!editable(role)) throw new ApiError(403, '沒有修改這個角色的權限（檢視者只能使用角色生成）', { code: 'FORBIDDEN' });
            if (c.base_image_id && c.base_image_id !== body.baseImageId && body.confirmBase !== true) throw new ApiError(409, '要更換角色基準圖嗎？之後生成都會以新的基準圖為準', { code: 'CONFIRM_BASE' });
            if (!own([body.baseImageId, ...row.ref_ids], [c.base_image_id, ...(c.ref_ids || [])])) throw new ApiError(422, '只能使用自己生成或上傳的圖片', { code: 'BAD_IMAGE' });
            Object.assign(c, row); persist(); return shapeChar(c, u.id);
          }
          if (!own([body.baseImageId, ...row.ref_ids])) throw new ApiError(422, '只能使用自己生成或上傳的圖片', { code: 'BAD_IMAGE' });
          const c = { id: crypto.randomUUID(), owner_id: u.id, favorited_by: [], created_at: row.updated_at, ...row };
          charsOf().push(c); persist(); return shapeChar(c, u.id);
        },
        async characterDelete(id) {
          await delay(80); const u = await guard(); const { c, role } = findChar(u.id, id);
          if (role !== 'owner' && !(c.project_id && projectRole(u.id, c.project_id) === 'owner')) throw new ApiError(403, '只有角色建立者或專案擁有者可以刪除角色', { code: 'FORBIDDEN' });
          db.imageStudioCharacters = charsOf().filter((x) => x.id !== id); persist(); return { ok: true };
        },
        async characterFavorite(id, favorite) {
          await delay(60); const u = await guard(); const { c } = findChar(u.id, id);
          c.favorited_by = favorite ? [...new Set([...(c.favorited_by || []), u.id])] : (c.favorited_by || []).filter((x) => x !== u.id); persist(); return { ok: true, favorite: !!favorite };
        },
        // 角色特徵分析示範（不連線 Gemini）：同一張圖不重複分析
        async characterAnalyze({ imageUrl, dataUrl } = {}) {
          await delay(500 + testDelay('analyze')); const u = await guard();
          const src = String(imageUrl || dataUrl || ''); if (!src) throw new ApiError(422, '無法讀取原圖', { code: 'BAD_IMAGE' });
          let h = 0; for (let i = 0; i < src.length; i++) h = (h * 31 + src.charCodeAt(i)) | 0;
          const key = `char:${u.id}:${h}`; db.imageStudioAnalyses ||= {};
          if (db.imageStudioAnalyses[key]) return { ok: true, cached: true, ...db.imageStudioAnalyses[key], usd: '0', preview: true };
          const result = { name: '小藍熊', category: '吉祥物', sha256: Math.abs(h).toString(16).padStart(64, '0').slice(0, 64),
            features: { summary: '藍色小熊吉祥物', face: '圓臉、大眼、紅臉頰', hair: '短毛', proportions: '二頭身', silhouette: '圓潤、耳朵小', palette: '藍色身體、白色肚子', outfit: '紅色圍巾', accessories: '', materials: '絨毛', style: '扁平插畫、粗黑邊線' } };
          db.imageStudioAnalyses[key] = result;
          db.imageStudioUsage = [...(db.imageStudioUsage || []), { kind: 'generate', provider: 'google', model: 'google/gemini-3.5-flash-lite/character-analyze', images: 1, usd: 0.0021, status: 'completed', at: Date.now() }];
          persist(); return { ok: true, cached: false, ...result, usd: '0.0021', preview: true };
        },
        async referenceUpload(dataUrl) {
          await delay(150); const u = await guard();
          if (!/^data:image\/(png|jpeg|webp);base64,/.test(String(dataUrl))) throw new ApiError(422, '只支援 PNG、JPG、WEBP 圖片', { code: 'BAD_IMAGE' });
          const [image] = saveImages(u.id, { kind: 'reference', provider: 'user', model: 'user/upload' }, [dataUrl]);
          return image;
        },
        async history({ before = null, limit = 30 } = {}) {
          await delay(120); const u = await guard();
          const cutoff = Date.now() - KEEP_DAYS * 864e5;
          const inUse = new Set((db.imageStudioCharacters || []).flatMap((c) => [c.base_image_id, ...(c.ref_ids || [])])); // 角色使用中的圖不自動清除
          db.imageStudioImages = (db.imageStudioImages || []).filter((r) => r.pinned || inUse.has(r.id) || Date.parse(r.created_at) >= cutoff);
          const mine = db.imageStudioImages.filter((r) => r.userId === u.id && r.kind !== 'layer' && r.kind !== 'reference' && (!before || r.created_at < before)).sort((a, b) => b.created_at.localeCompare(a.created_at));
          const items = mine.slice(0, limit).map(toItem);
          return { ok: true, keepDays: KEEP_DAYS, items, next: mine.length > limit ? items[items.length - 1].created_at : null, preview: true };
        },
        async pin(id, pinned) {
          await delay(80); const u = await guard();
          const r = (db.imageStudioImages || []).find((x) => x.id === id && x.userId === u.id); if (!r) throw new ApiError(404, '找不到這張圖', { code: 'NOT_FOUND' });
          r.pinned = !!pinned;
          descendants(u.id, id).forEach((l) => { l.pinned = r.pinned; }); // 圖層與子圖層一起保留
          persist(); return { ok: true, id, pinned: r.pinned };
        },
        async deleteImage(id) {
          await delay(80); const u = await guard();
          const usedBy = (db.imageStudioCharacters || []).find((c) => c.base_image_id === id || (c.ref_ids || []).includes(id) || descendants(u.id, id).some((l) => c.base_image_id === l.id || (c.ref_ids || []).includes(l.id)));
          if (usedBy) throw new ApiError(409, `這張圖是角色「${usedBy.name}」的基準圖或參考圖，請先在角色庫更換`, { code: 'IN_USE' });
          const before = (db.imageStudioImages || []).length;
          const gone = new Set(descendants(u.id, id)); // 圖層與子圖層一起刪除
          db.imageStudioImages = (db.imageStudioImages || []).filter((x) => !(x.userId === u.id && (x.id === id || gone.has(x))));
          if (db.imageStudioImages.length === before) throw new ApiError(404, '找不到這張圖', { code: 'NOT_FOUND' });
          persist(); return { ok: true, id };
        },
        // 圖層拆分示範：第 0 層為背景、其後為透明背景上的圓形（不連線 Gemini）
        async layersCreate({ sourceId, imageUrl, dataUrl, split = 'scene', layers = 'auto', image_size = '1K', aspect_ratio = '1:1', elements = '' } = {}) {
          await delay(700 + testDelay('layers')); const u = await guard();
          if (testDelay('layersFail')) throw new ApiError(502, '模擬拆分失敗', { code: 'GEMINI_ERROR' });
          if (!imageUrl && !dataUrl) throw new ApiError(422, '無法讀取原圖', { code: 'BAD_IMAGE' });
          if (!['auto', '3', '4', '5', '6'].includes(String(layers)) || !['1K', '2K'].includes(image_size)) throw new ApiError(422, '圖層拆分參數不正確', { code: 'BAD_PARAM' });
          const max = (layers === 'auto' ? 6 : Number(layers)) - (split === 'character' ? 2 : 1);
          if (String(elements).split(/[、,，;；\n]+/).filter((x) => x.trim()).length > max) throw new ApiError(422, `最多可分離 ${max} 個元素`, { code: 'TOO_MANY_ELEMENTS' });
          // 不重複扣款：同一張圖＋相同設定、30 天內拆過 → 回傳那次的圖層（與 Edge Function 相同規則）
          const src0 = String(imageUrl || dataUrl); let hsh = 0; for (let i = 0; i < src0.length; i++) hsh = (hsh * 31 + src0.charCodeAt(i)) | 0;
          const dedupeKey = [hsh, split, layers, String(elements).trim(), image_size, aspect_ratio].join('|');
          const prev = (db.imageStudioImages || []).filter((x) => x.userId === u.id && x.kind === 'layer' && x.params?.dedupe_key === dedupeKey && Date.parse(x.created_at) >= Date.now() - KEEP_DAYS * 864e5);
          if (prev.length) {
            const run = prev.reduce((a, b) => (a.created_at > b.created_at ? a : b)).usage_id;
            const rows = prev.filter((x) => x.usage_id === run).sort((a, b) => a.layer_index - b.layer_index);
            const at = rows.reduce((a, b) => (a.created_at < b.created_at ? a : b)).created_at;
            return { ok: true, cached: true, layers: rows.map((x) => ({ index: x.layer_index, id: x.id, url: x.url, run, createdAt: at, name: x.params?.name ?? null, category: x.params?.category ?? null })), usd: '0', preview: true };
          }
          const n = layers === 'auto' ? 4 : Number(layers);
          const [w, h] = aspect_ratio.split(':').map(Number); const W = 512; const H = Math.round((W * h) / w);
          // 示範圖層為透明 PNG（與 Nano Banana 3 輸出格式相同），由原圖切出：第 0 層為原圖（圓形範圍「補畫」成灰色），
          // 其餘各層為原圖中的一個圓（彼此部分重疊），並加上些微色偏模擬 AI 重新生成；knob layersWrong：第 1 層內容故意不對
          const srcImg = new Image(); srcImg.src = String(imageUrl || dataUrl); await srcImg.decode().catch(() => {});
          const hasSrc = srcImg.naturalWidth > 0;
          const circles = Array.from({ length: n - 1 }, (_, k) => ({ cx: (W * (k + 1)) / n, cy: H / 2, r: Math.min(W, H) / 6 }));
          const png = (i) => {
            const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
            if (i === 0) {
              if (hasSrc) g.drawImage(srcImg, 0, 0, W, H); else { g.fillStyle = 'hsl(200,40%,88%)'; g.fillRect(0, 0, W, H); }
              g.fillStyle = 'rgb(196,198,206)'; circles.forEach((ci) => { g.beginPath(); g.arc(ci.cx, ci.cy, ci.r, 0, Math.PI * 2); g.fill(); });
            } else {
              const ci = circles[i - 1]; g.save(); g.beginPath(); g.arc(ci.cx, ci.cy, ci.r, 0, Math.PI * 2); g.clip();
              if (testDelay('layersWrong') && i === 1) { g.fillStyle = 'rgb(0,255,255)'; g.fillRect(0, 0, W, H); }
              else if (hasSrc) g.drawImage(srcImg, 0, 0, W, H); else { g.fillStyle = `hsl(${i * 70},70%,55%)`; g.fillRect(0, 0, W, H); }
              g.restore();
            }
            g.globalCompositeOperation = 'source-atop'; g.fillStyle = 'rgba(255,0,0,0.05)'; g.fillRect(0, 0, W, H); // 色偏
            return c.toDataURL('image/png');
          };
          const urls = Array.from({ length: n }, (_, i) => png(i));
          const unit = limitsOf().prices?.google?.[image_size] ?? null;
          const paid = reserve(u, 0, unit == null ? null : unit * 6);
          db.imageStudioUsage = [...(db.imageStudioUsage || []), { kind: 'generate', provider: 'google', model: 'google/gemini-nano-banana-3/layers', images: n, usd: unit == null ? 0 : unit * n, status: 'completed', at: Date.now(), userId: u.id }];
          const src = (db.imageStudioImages || []).find((x) => x.id === sourceId && x.userId === u.id);
          const saved = saveImages(u.id, { kind: 'layer', provider: 'google', model: 'google/gemini-nano-banana-3/layers', sourceId: src ? sourceId : null, input: { prompt: elements || null, split, layers, image_size, aspect_ratio, dedupe_key: dedupeKey } }, urls);
          return { ok: true, layers: saved.map((x, i) => ({ index: i, id: x.id, url: x.url, run: x.run, createdAt: x.createdAt })), usd: unit == null ? null : String(unit * n), wallet: paid.wallet, preview: true };
        },
        async layers(sourceId) {
          await delay(80); const u = await guard();
          const rows = (db.imageStudioImages || []).filter((x) => x.userId === u.id && x.kind === 'layer' && x.source_id === sourceId).sort((a, b) => a.layer_index - b.layer_index);
          const all = db.imageStudioImages || [];
          return { ok: true, layers: rows.map((x) => ({ id: x.id, index: x.layer_index, url: x.url, run: x.usage_id ?? x.created_at, createdAt: x.created_at, name: x.params?.name ?? null, category: x.params?.category ?? null, hasChildren: all.some((y) => y.kind === 'layer' && y.source_id === x.id) })), preview: true };
        },
        // 智慧拆圖層・辨識元素示範（不連線 Gemini）：同一張圖只分析一次
        async layersAnalyze({ imageUrl, dataUrl } = {}) {
          await delay(300 + testDelay('analyze')); const u = await guard();
          const src0 = String(imageUrl || dataUrl); let hsh = 0; for (let i = 0; i < src0.length; i++) hsh = (hsh * 31 + src0.charCodeAt(i)) | 0;
          const model = 'google/gemini-3.5-flash-lite/layer-analyze';
          const hit = (db.imageStudioUsage || []).find((x) => x.model === model && x.userId === u.id && x.sourceHash === hsh);
          if (hit) return { ok: true, cached: true, elements: hit.result.elements, background: hit.result.background, suggestion: suggestSplit(hit.result), usd: '0', preview: true };
          const result = { background: 'scene', elements: [
            { name: '背景', category: '背景', box_2d: [0, 0, 1000, 1000], depth: 0, main_character: false },
            { name: '主角', category: '人物', box_2d: [150, 300, 950, 700], depth: 1, main_character: true },
            { name: '帽子', category: '裝飾', box_2d: [120, 380, 300, 620], depth: 2, main_character: false },
            { name: '標題文字', category: '文字', box_2d: [40, 100, 140, 900], depth: 3, main_character: false },
          ] };
          db.imageStudioUsage = [...(db.imageStudioUsage || []), { kind: 'generate', provider: 'google', model, images: 1, usd: 0.004, status: 'completed', at: Date.now(), userId: u.id, sourceHash: hsh, result }];
          persist();
          return { ok: true, cached: false, elements: result.elements, background: result.background, suggestion: suggestSplit(result), usd: '0.004', preview: true };
        },
        // 手動重新命名圖層（存在 params.name；空白 = 恢復預設；最多 30 字）
        async layerRename(id, raw) {
          await delay(120); const u = await guard();
          const row = (db.imageStudioImages || []).find((x) => x.id === id && x.userId === u.id && x.kind === 'layer');
          if (!row) throw new ApiError(404, '找不到這個圖層', { code: 'NOT_FOUND' });
          const name = Array.from(String(raw ?? '').trim()).slice(0, 30).join('') || null;
          row.params = { ...(row.params || {}), name };
          persist();
          return { ok: true, id, name, preview: true };
        },
        async verify() {
          await delay(300); await guard();
          return { ok: true, credentials: 'valid', model: 'meta/muse-image-2.0/text-to-image', input: { prompt: 'A cute orange fox mascot with a green scarf, flat illustration, white background', resolution: '1k', aspect_ratio: '1:1' }, estimate: { usd: '0.01' }, preview: true };
        },
        async upload(dataUrl) {
          await delay(200); await guard();
          if (testDelay('uploadFail')) throw new ApiError(502, '上傳到 Higgsfield 失敗（測試）', { code: 'HF_UPLOAD' });
          return { ok: true, url: dataUrl };
        },
        async estimate(model, input) {
          await delay(150 + testDelay(`estimate:${input?.resolution || input?.image_size || ''}`)); await guard();
          // 示範價格（依官方價目；Grok、Recraft V4.1 未公布固定價，示範用 0.040）；Kling 系列＝張數 × 單價
          const kling = { '2k': 0.063, '4k': 0.094, '8k': 0.157 }[input?.resolution || '2k'] || 0.063;
          if (/^google\//.test(model)) { const p = limitsOf().prices?.google?.[input?.image_size || '1K']; return { ok: true, model, input, estimate: { usd: p == null ? null : String(p) }, preview: true }; }
          const usd = /seedream/.test(model) ? (input?.resolution === '2k' ? '0.108' : '0.054')
            : /kling/.test(model) ? (kling * (Number(input?.series_amount) || 1)).toFixed(3)
              : /grok|recraft/.test(model) ? '0.040' : '0.010';
          return { ok: true, model, input, estimate: { usd }, preview: true };
        },
        // 冪等：同一個 Idempotency-Key 重送（含同時送出）回傳同一個結果，不重複建立、不重複扣費
        submit(model, input, key, meta = {}) {
          if (!key) return this.submitOnce(model, input, meta);
          if (!idem.has(key)) { const p = this.submitOnce(model, input, meta); idem.set(key, p); p.catch(() => idem.delete(key)); }
          return idem.get(key);
        },
        async submitOnce(model, input, meta = {}) {
          await delay(200); const u = await guard();
          if (!String(input?.prompt || '').trim()) throw new ApiError(422, '提示詞需為 1–4000 字', { code: 'BAD_PROMPT' });
          const cfg = limitsOf();
          checkTier(input);
          // 帶入角色：檢查使用權限（與 Edge Function 相同）；依設定只帶 characterRefs 張（預設 1＝基準圖）
          let characterId = null; let charN = 0;
          if (meta.characterId) {
            if (/text-to-image$/.test(model)) throw new ApiError(422, '這個模型不接受參考圖', { code: 'BAD_IMAGES' });
            const c = (db.imageStudioCharacters || []).find((x) => x.id === meta.characterId);
            if (!c || !chAccess(u.id, c)) throw new ApiError(404, '找不到這個角色', { code: 'NOT_FOUND' });
            const avail = [...new Set([c.base_image_id, ...(c.ref_ids || [])].filter(Boolean))].length;
            charN = Math.min(Math.max(1, Number(meta.characterRefs) || cfg.defaults.refs || 1), cfg.maxRefs, avail, 3);
            characterId = c.id; input = { ...input, character_refs: charN };
          }
          const userRefs = [...new Set(input?.image_urls || [])];
          if (input?.image_urls) input = { ...input, image_urls: userRefs };
          if (charN + userRefs.length > cfg.maxRefs) throw new ApiError(422, `參考圖最多 ${cfg.maxRefs} 張（含角色圖），請減少參考圖`, { code: 'TOO_MANY_REFS' });
          const paramsHash = simKey(model, input, meta);
          const est = await this.estimate(model, input);
          const usd = est.estimate.usd == null ? null : Number(est.estimate.usd);
          // Nano Banana 3（Gemini）：同步回應，直接回傳圖片
          if (/^google\//.test(model)) {
            const r = reserve(u, 1, usd, { defer: true });
            const rec = { kind: 'generate', provider: 'google', model, images: 1, usd: usd ?? 0, status: 'in_progress', at: Date.now(), userId: u.id, paramsHash, inputTokens: null, outputTokens: null };
            db.imageStudioUsage = [...(db.imageStudioUsage || []), rec];
            persist();
            await delay(900 + testDelay('google'));
            if (testDelay('googleFail')) { rec.status = 'failed'; rec.usd = 0; walletOps.release('image_studio', r.ref); persist(); throw new ApiError(502, 'Gemini 錯誤（測試）', { code: 'GEMINI_ERROR' }); }
            const images = saveImages(u.id, { kind: 'generate', provider: 'google', model, mode: meta.mode, input: stripInput(input), characterId }, [demo(input)]);
            Object.assign(rec, { status: 'completed', usageId: images[0]?.run, durationMs: 900, inputTokens: 40 + 300 * charN, outputTokens: 1130, costSource: 'estimate' });
            const paid = walletOps.settle('image_studio', r.ref);
            persist();
            return ({ ok: true, requestId: null, status: 'completed', imageUrls: images.map((x) => x.url), images, usd: est.estimate.usd, warn: r.warn, wallet: { charged: paid.charged, balance: paid.balance }, preview: true });
          }
          const images = Number(input?.series_amount) || 1;
          const r = reserve(u, images, usd);
          const requestId = crypto.randomUUID(); jobs.set(requestId, { at: Date.now(), input, canceled: false, model, mode: meta.mode, userId: u.id, characterId });
          // 使用紀錄（與正式版 image_studio_usage 相同概念，平台費用估算用）
          db.imageStudioUsage = [...(db.imageStudioUsage || []), { requestId, kind: 'generate', model, images, usd: usd ?? 0, status: 'queued', at: Date.now(), userId: u.id, paramsHash }];
          persist();
          return ({ ok: true, requestId, status: 'queued', usd: est.estimate.usd, warn: r.warn, wallet: r.wallet, preview: true });
        },
        // ── 生成資源與成本控制 ──
        async limits() {
          await delay(60); const u = await guard();
          return { ok: true, used: totals(u.id), limits: limitsOf(), canConfigure: permsOf(u).has('system.permissions'), preview: true };
        },
        async saveLimits(v) {
          await delay(120); const u = await guard();
          if (!permsOf(u).has('system.permissions')) throw new ApiError(403, '只有系統管理者可以調整資源設定', { code: 'FORBIDDEN' });
          const bad = (m) => { throw new ApiError(422, m, { code: 'BAD_SETTING' }); };
          const counts = [...new Set((v?.counts || []).map(Number))].filter((x) => Number.isInteger(x) && x >= 1 && x <= 10).sort((a, b) => a - b);
          if (!counts.length) bad('至少要有一個可選張數');
          const tiers = ['draft', 'standard', 'high', 'ultra'].filter((t) => (v?.tiers || []).includes(t));
          if (!tiers.length) bad('至少要開放一種解析度');
          if (!(Number(v.warnRatio) >= 0.5 && Number(v.warnRatio) <= 0.99)) bad('提醒門檻需為 0.5–0.99');
          const maxRefs = Number(v.maxRefs); if (!(Number.isInteger(maxRefs) && maxRefs >= 1 && maxRefs <= 10)) bad('參考圖上限需為 1–10');
          const maxPerRequest = v.maxPerRequest == null || v.maxPerRequest === '' ? null : Number(v.maxPerRequest);
          if (maxPerRequest != null && counts.some((c) => c > maxPerRequest)) bad('可選張數不可超過單次張數上限');
          if (!counts.includes(Number(v.defaults?.count))) bad('預設張數需在可選張數之中');
          if (Number(v.defaults?.refs) > maxRefs) bad('預設參考圖數不可超過上限');
          const nz = (x) => (x === '' || x == null ? null : Number(x));
          const period = (o) => Object.fromEntries(['dailyImages', 'monthlyImages', 'dailyUsd', 'monthlyUsd'].map((k) => [k, nz(o?.[k])]));
          db.imageStudioLimits = { ...limitsOf(), defaults: { count: Number(v.defaults.count), tier: tiers.includes(v.defaults?.tier) ? v.defaults.tier : tiers[0], refs: Number(v.defaults.refs) || 1 },
            counts, maxPerRequest, maxRefs, recommendRefs: Math.min(Number(v.recommendRefs) || maxRefs, maxRefs), tiers, retry: Math.min(2, Math.max(0, Number(v.retry) || 0)), warnRatio: Number(v.warnRatio),
            user: period(v.user), org: period(v.org), prices: v.prices || limitsOf().prices };
          persist();
          return db.imageStudioLimits;
        },
        async findSimilar(model, input, meta = {}) {
          await delay(60); const u = await guard();
          const k = simKey(model, input, meta);
          const ids = (db.imageStudioUsage || []).filter((x) => x.userId === u.id && x.paramsHash === k && x.status === 'completed' && x.usageId).map((x) => x.usageId);
          const cutoff = Date.now() - KEEP_DAYS * 864e5;
          return (db.imageStudioImages || []).filter((x) => x.userId === u.id && ids.includes(x.usage_id) && (x.pinned || Date.parse(x.created_at) >= cutoff)).slice(0, 8)
            .map((x) => ({ id: x.id, url: x.url, createdAt: x.created_at, model: x.model }));
        },
        // 放大示範（Recraft Crisp Upscale）：保留原圖內容（同一張圖放大成 2 倍），結果另存一張並標示來源
        async upscale(imageId) {
          await delay(500 + testDelay('upscale')); const u = await guard();
          const src = (db.imageStudioImages || []).find((x) => x.id === imageId && x.userId === u.id);
          if (!src) throw new ApiError(404, '找不到這張圖片', { code: 'NOT_FOUND' });
          if (testDelay('upscaleFail')) throw new ApiError(503, 'Recraft 服務忙碌中，請稍後再試', { code: 'RECRAFT_BUSY' });
          const est = limitsOf().prices?.recraft?.upscale ?? null;
          const r = reserve(u, 0, est);
          db.imageStudioUsage = [...(db.imageStudioUsage || []), { kind: 'upscale', provider: 'recraft', model: 'recraft/crisp-upscale', images: 1, usd: est ?? 0, status: 'completed', at: Date.now(), userId: u.id, costSource: 'actual' }];
          const [saved] = saveImages(u.id, { kind: 'upscale', provider: 'recraft', model: 'recraft/crisp-upscale', sourceId: imageId }, [src.url]);
          return { ok: true, id: saved.id, url: saved.url, dataUrl: null, usd: est, costSource: 'actual', warn: r.warn, wallet: r.wallet, preview: true };
        },
        async status(requestId) {
          await delay(100 + testDelay('status')); await guard();
          const j = jobs.get(requestId); if (!j) throw new ApiError(404, '找不到這個請求');
          if (j.canceled) return { ok: false, requestId, status: 'canceled', imageUrl: null };
          const t = Date.now() - j.at;
          if (t < 800) return { ok: false, requestId, status: 'queued', imageUrl: null };
          if (t < 1800) return { ok: false, requestId, status: 'in_progress', imageUrl: null };
          const urls = Array.from({ length: Number(j.input?.series_amount) || 1 }, (_, i) => demo({ ...j.input, prompt: `${j.input.prompt}#${i}` }));
          const rec = (db.imageStudioUsage || []).find((x) => x.requestId === requestId);
          if (!j.saved) j.saved = saveImages(j.userId, { kind: 'generate', provider: 'higgsfield', model: j.model, mode: j.mode, input: stripInput(j.input), characterId: j.characterId }, urls);
          if (rec && rec.status !== 'completed') { rec.status = 'completed'; rec.usageId = j.saved[0]?.run; persist(); }
          return { ok: true, requestId, status: 'completed', imageUrl: urls[0], imageUrls: urls, saved: j.saved, preview: true };
        },
        // 去背示範：回傳透明背景的示範圖
        async removeBg({ imageUrl, dataUrl, sourceId }) {
          await delay(600); const u = await guard();
          if (!imageUrl && !dataUrl) throw new ApiError(422, '沒有收到圖片', { code: 'NO_IMAGE' });
          const est = limitsOf().prices?.recraft?.remove_bg ?? null;
          const paid = reserve(u, 0, est);
          db.imageStudioUsage = [...(db.imageStudioUsage || []), { kind: 'remove_bg', model: 'recraft/remove-background', images: 1, usd: est ?? 0, status: 'completed', at: Date.now(), userId: u.id, costSource: 'actual' }];
          persist();
          const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><circle cx="256" cy="256" r="128" fill="hsl(250,70%,55%)"/><text x="50%" y="488" font-size="20" text-anchor="middle" fill="#555">預覽模式去背示範</text></svg>';
          const src = (db.imageStudioImages || []).find((x) => x.id === sourceId && x.userId === u.id);
          const [saved] = saveImages(u.id, { kind: 'remove_bg', provider: 'recraft', model: 'recraft/remove-background', sourceId: src ? sourceId : null }, [`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`]);
          return { ok: true, dataUrl: null, url: saved.url, id: saved.id, usd: '0.01', wallet: paid.wallet, preview: true };
        },
        async reconcile() { await delay(50); await guard(); return { ok: true, checked: 0, updated: 0, preview: true }; },
        async cancel(requestId) {
          await delay(100); await guard();
          const j = jobs.get(requestId); if (!j) throw new ApiError(404, '找不到這個請求');
          if (Date.now() - j.at >= 800) throw new ApiError(409, '已開始處理，無法取消', { code: 'CANNOT_CANCEL' });
          j.canceled = true;
          const rec = (db.imageStudioUsage || []).find((x) => x.requestId === requestId); if (rec) { rec.status = 'canceled'; persist(); }
          return { ok: true, requestId, status: 'canceled' };
        },
      };
    })(),

    vectorizeAi: {
      async quota() {
        await delay(80);
        const u = await me();
        return aiQuota(u);
      },
      async setLimit(limit) {
        await delay(120);
        const u = await me();
        requirePerm(u, 'tools.vectorize_limit');
        if (!Number.isInteger(limit) || limit < 0 || limit > 1000) throw new ApiError(422, '每日上限需為 0–1000');
        db.settings = { ...(db.settings || {}), aiVectorizeLimit: limit };
        persist();
        return aiQuota(u);
      },
      async run(blob, { width, height }) {
        await delay(900);
        const u = await me();
        if (!permsOf(u).has('tools.vectorize_ai')) throw new ApiError(403, '你沒有使用 AI 向量化的權限，請聯絡系統管理員');
        if (!(width >= 256 && height >= 256 && width <= 4096 && height <= 4096 && width * height <= 16_000_000)) throw new ApiError(422, '圖片尺寸需在 256–4096 px 之間，且不超過 1,600 萬像素');
        const q = aiQuota(u);
        if (q.remaining <= 0) throw new ApiError(429, `今天的 AI 向量化次數已用完（每人每日 ${q.limit} 次），請明天再試，或改用本機引擎`, { code: 'QUOTA_EXCEEDED' });
        const unit = db.costs?.services?.find((x) => x.id === 'recraft')?.unitPrice ?? 0.01;
        const wallet = walletOps.charge(u.id, 'vectorize', unit, 10 / 1000); // Recraft：10 units＝US$0.01
        db.aiUsage = [...(db.aiUsage || []), { userId: u.id, at: Date.now() }];
        persist();
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
          + `<rect width="${width}" height="${height}" fill="#eef2ff"/><path d="M${width * 0.2} ${height * 0.75}L${width * 0.5} ${height * 0.25}L${width * 0.8} ${height * 0.75}Z" fill="#4f46e5"/></svg>`;
        return { svg, credits: 10, quota: aiQuota(u), wallet, simulated: true };
      },
    },

    account: {
      async updateProfile(data) {
        await delay(400);
        maybeFail();
        const u = await me();
        const errs = validateAll(profileSchema, data);
        if (Object.keys(errs).length) throw new ApiError(422, '資料格式有誤', { code: 'VALIDATION', fields: errs });
        u.name = data.name.trim();
        persist();
        return clone(safeUser(u));
      },
      // 一般變更需驗證目前密碼；被要求強制變更（臨時密碼）時免輸入
      async changePassword({ current, password, confirm }) {
        await delay(700);
        maybeFail();
        const u = await me({ allowPending: true });
        const forced = !!u.mustChangePassword;
        const errs = validateAll(forced ? resetSchema : changePasswordSchema, { current, password, confirm });
        if (Object.keys(errs).length) throw new ApiError(422, '資料格式有誤', { code: 'VALIDATION', fields: errs });
        if (!forced && !(await verifyPassword(current, u))) throw new ApiError(422, '目前密碼不正確', { code: 'WRONG_PASSWORD', fields: { current: '目前密碼不正確' } });
        if (await verifyPassword(password, u)) throw new ApiError(422, '新密碼不可與目前密碼相同', { code: 'SAME_PASSWORD', fields: { password: '新密碼不可與目前密碼相同' } });
        const { salt, hash } = await hashPassword(password);
        u.passwordSalt = salt; u.passwordHash = hash; u.mustChangePassword = false;
        revokeSessions(u.id, currentSession?.id); // 其他裝置全部登出，保留目前這台
        sendMail(u.email, '您的密碼已變更', `${u.name} 您好，\n\n您的帳號密碼已於 ${new Date().toLocaleString('zh-TW')} 變更，其他裝置已登出。\n\n若這不是您本人的操作，請立即使用「忘記密碼」重設並聯絡系統管理員。`);
        persist();
        return { ok: true };
      },
      // 預覽：驗證密碼後直接變更（正式版會先寄確認信）
      async requestEmailChange({ email, password }) {
        await delay(500);
        maybeFail();
        const u = await me();
        const next = String(email || '').trim().toLowerCase();
        const fields = {};
        if (!EMAIL_RE.test(next)) fields.email = 'Email 格式不正確';
        else if (next === u.email.toLowerCase()) fields.email = '與目前的 Email 相同';
        else if (db.users.some((x) => x.id !== u.id && x.email.toLowerCase() === next)) fields.email = '此 Email 已被其他帳號使用';
        if (!password) fields.password = '請輸入目前密碼';
        if (Object.keys(fields).length) throw new ApiError(422, '資料格式有誤', { code: 'VALIDATION', fields });
        if (!(await verifyPassword(password, u))) throw new ApiError(422, '目前密碼不正確', { code: 'WRONG_PASSWORD', fields: { password: '目前密碼不正確' } });
        const prev = u.email; u.email = next;
        sendMail(prev, '您的 Email 已變更', `${u.name} 您好，\n\n您的帳號 Email 已由 ${prev} 變更為 ${next}。若這不是您本人的操作，請立即聯絡系統管理員。`);
        persist();
        return { pending: false, email: next, current: prev };
      },
      async listSessions() {
        await delay(200);
        const u = await me();
        return clone(db.sessions.filter((x) => x.userId === u.id && x.expiresAt > Date.now())
          .sort((a, b) => (b.lastActiveAt || 0) - (a.lastActiveAt || 0))
          .map((x) => ({ id: x.id, device: x.device || '未知裝置', createdAt: x.createdAt, lastActiveAt: x.lastActiveAt || x.createdAt, remember: x.remember, current: x.id === currentSession?.id })));
      },
      async revokeSession(id) {
        await delay(300);
        maybeFail();
        const u = await me();
        if (id === currentSession?.id) throw new ApiError(422, '無法登出目前使用中的裝置，請使用右上角「登出」');
        db.sessions = db.sessions.filter((x) => !(x.id === id && x.userId === u.id));
        persist();
        return { ok: true };
      },
      async revokeOtherSessions() {
        await delay(300);
        maybeFail();
        const u = await me();
        const before = db.sessions.filter((x) => x.userId === u.id).length;
        revokeSessions(u.id, currentSession?.id);
        persist();
        return { count: before - 1 };
      },
    },

    // 帳號停用、或這台裝置被登出時回傳 false
    async sessionOk() {
      // 其他分頁（例如另一台「裝置」）可能已撤銷登入，先同步儲存的 session 與帳號狀態
      try { const raw = localStorage.getItem(KEY); if (raw) { const f = JSON.parse(raw); db.sessions = f.sessions; db.users = f.users; } } catch { /* ignore */ }
      const token = getToken();
      if (!token) return false;
      const h = await sha256(token);
      const sess = db.sessions.find((x) => x.tokenHash === h && x.expiresAt > Date.now());
      const u = sess && db.users.find((x) => x.id === sess.userId);
      return !!(u && u.active);
    },

    realtime: {
      onMeetingsChange(cb) { const f = (e) => { if (['meeting', 'deleted', 'attendees'].includes(e.type)) cb(); }; bus.add(f); return () => bus.delete(f); },
      watchMeeting(id, { onContent, onMeeting, onAttendees, onDeleted }) {
        const f = (e) => {
          if (e.id !== id) return;
          if (e.type === 'content') onContent?.({ version: e.version, updatedBy: e.updatedBy });
          else if (e.type === 'meeting' && e.meeting) onMeeting?.(e.meeting);
          else if (e.type === 'attendees') onAttendees?.();
          else if (e.type === 'deleted') onDeleted?.();
        };
        bus.add(f); return () => bus.delete(f);
      },
      presence(_id, _me, onSync) { onSync([]); return () => {}; }, // 預覽只有自己
    },

    // ── 通知（預覽：示範資料存在記憶體） ──
    notifications: {
      async list() {
        await delay(150);
        await me();
        return clone(demoNotifications);
      },
      async markRead(id) { const n = demoNotifications.find((x) => x.id === id); if (n) n.read = true; return { ok: true }; },
      async markAllRead() { const c = demoNotifications.filter((x) => !x.read).length; demoNotifications.forEach((x) => { x.read = true; }); return { count: c }; },
      subscribe() { return () => {}; },
    },

    // ── 帳號驗證（不需登入） ───────────────────
    auth: {
      async login({ identifier, password, remember, device }) {
        await delay(600);
        maybeFail();
        if (!identifier?.trim() || !password) throw new ApiError(422, '請輸入帳號與密碼', { code: 'VALIDATION' });
        const u = findByIdentifier(identifier);
        // 依需求明確提示「帳號不存在」；若需防止帳號列舉，可改為統一的「帳號或密碼錯誤」
        if (!u) throw new ApiError(404, '找不到此帳號，請確認帳號或 Email 是否正確', { code: 'ACCOUNT_NOT_FOUND' });
        if (u.lockedUntil && u.lockedUntil > Date.now()) {
          const min = Math.ceil((u.lockedUntil - Date.now()) / 60000);
          throw new ApiError(423, `密碼錯誤次數過多，帳號已暫時鎖定，請於 ${min} 分鐘後再試，或使用「忘記密碼」重設`, { code: 'ACCOUNT_LOCKED' });
        }
        if (!u.passwordHash) throw new ApiError(403, '此帳號尚未設定密碼，請使用邀請信中的連結設定，或使用「忘記密碼」', { code: 'PASSWORD_NOT_SET' });
        if (!(await verifyPassword(password, u))) {
          u.failedAttempts = (u.failedAttempts || 0) + 1;
          const left = 5 - u.failedAttempts;
          if (left <= 0) { u.lockedUntil = Date.now() + 15 * 60e3; u.failedAttempts = 0; persist();
            throw new ApiError(423, '密碼錯誤次數過多，帳號已暫時鎖定 15 分鐘，或使用「忘記密碼」重設', { code: 'ACCOUNT_LOCKED' }); }
          persist();
          throw new ApiError(401, `密碼錯誤${left <= 2 ? `，再錯 ${left} 次帳號將暫時鎖定` : ''}`, { code: 'INVALID_PASSWORD', left });
        }
        if (!u.active) throw new ApiError(403, '此帳號已停用，請聯絡系統管理員', { code: 'ACCOUNT_DISABLED' });
        if (!u.emailVerified) throw new ApiError(403, '尚未完成 Email 驗證，請先驗證後再登入', { code: 'EMAIL_NOT_VERIFIED', email: u.email });
        u.failedAttempts = 0; u.lockedUntil = null; u.lastLoginAt = Date.now();
        const sess = await createSession(u, remember, device);
        return { ...sess, user: { name: u.name } };
      },

      async logout(token) {
        await ready;
        if (token) { const h = await sha256(token); db.sessions = db.sessions.filter((x) => x.tokenHash !== h); persist(); }
        return { ok: true };
      },

      // 即時檢查帳號 / Email 是否可用（註冊時離開欄位觸發）
      async checkAvailability({ username, email }) {
        await delay(250);
        maybeFail();
        if (username && db.users.some((u) => u.username.toLowerCase() === username.trim().toLowerCase())) return { field: 'username', available: false };
        if (email && findByEmail(email)) return { field: 'email', available: false };
        return { available: true };
      },

      async register(data) {
        await delay(700);
        maybeFail();
        const errs = validateAll(registerSchema, data); // 後端再驗證一次，不信任前端
        if (Object.keys(errs).length) throw new ApiError(422, '資料格式有誤，請檢查欄位', { code: 'VALIDATION', fields: errs });
        if (db.users.some((u) => u.username.toLowerCase() === data.username.trim().toLowerCase()))
          throw new ApiError(409, '此帳號已被使用，請換一個', { code: 'DUPLICATE', fields: { username: '此帳號已被使用，請換一個' } });
        if (findByEmail(data.email))
          throw new ApiError(409, '此 Email 已註冊', { code: 'DUPLICATE', fields: { email: '此 Email 已註冊，可直接登入或使用忘記密碼' } });
        const { salt, hash } = await hashPassword(data.password);
        const colors = ['#0d9488', '#9333ea', '#e11d48', '#2563eb', '#ca8a04'];
        const u = {
          id: uid('u'), username: data.username.trim(), name: data.name.trim(), email: data.email.trim().toLowerCase(),
          roleId: 'viewer', active: true, emailVerified: false, color: colors[db.users.length % colors.length],
          passwordSalt: salt, passwordHash: hash, failedAttempts: 0, lockedUntil: null, createdAt: Date.now(), lastLoginAt: null,
        };
        db.users.push(u);
        await sendVerification(u);
        persist();
        return { email: u.email, maskedEmail: maskEmail(u.email) };
      },

      async resendVerification(email) {
        await delay(400);
        maybeFail();
        const u = findByEmail(email);
        if (!u || u.emailVerified) return { ok: true }; // 不透露帳號狀態
        const last = db.authTokens.find((t) => t.userId === u.id && t.kind === 'verify');
        if (last && last.expiresAt > Date.now() && last.attempts < 5 && Date.now() - last.createdAt < 60e3)
          throw new ApiError(429, `請稍候 ${Math.ceil((60e3 - (Date.now() - last.createdAt)) / 1000)} 秒後再重新寄送`, { code: 'TOO_SOON' });
        await sendVerification(u);
        persist();
        return { ok: true };
      },

      // 以 6 位數驗證碼或信中連結完成驗證
      async verifyEmail({ email, code, token }) {
        await delay(500);
        maybeFail();
        let t;
        if (token) {
          const h = await sha256(token);
          t = db.authTokens.find((x) => x.kind === 'verify' && x.tokenHash === h);
          if (!t) throw new ApiError(410, '驗證連結無效或已被使用', { code: 'TOKEN_INVALID' });
        } else {
          const u = findByEmail(email);
          t = u && db.authTokens.find((x) => x.kind === 'verify' && x.userId === u.id);
          if (u?.emailVerified) return { ok: true, already: true };
          if (!t) throw new ApiError(410, '驗證碼已失效，請重新寄送', { code: 'CODE_EXPIRED' });
        }
        if (t.expiresAt < Date.now()) throw new ApiError(410, '驗證碼已過期，請重新寄送驗證信', { code: 'CODE_EXPIRED' });
        if (!token) {
          if (t.attempts >= 5) throw new ApiError(429, '錯誤次數過多，請重新寄送驗證碼', { code: 'TOO_MANY' });
          if (!safeEqual(await sha256(String(code).trim()), t.codeHash)) {
            t.attempts++; persist();
            const left = 5 - t.attempts;
            throw new ApiError(422, left > 0 ? `驗證碼錯誤，還可嘗試 ${left} 次` : '錯誤次數過多，請重新寄送驗證碼', { code: left > 0 ? 'CODE_INVALID' : 'TOO_MANY' });
          }
        }
        const u = db.users.find((x) => x.id === t.userId);
        u.emailVerified = true;
        db.authTokens = db.authTokens.filter((x) => x !== t);
        persist();
        return { ok: true, email: u.email, username: u.username };
      },

      // 為避免洩漏哪些 Email 已註冊，無論是否存在都回傳相同結果
      async requestPasswordReset(email) {
        await delay(600);
        maybeFail();
        if (!EMAIL_RE.test(String(email || '').trim())) throw new ApiError(422, 'Email 格式不正確', { code: 'VALIDATION' });
        const u = findByEmail(email);
        if (u && u.active) {
          const last = db.authTokens.find((t) => t.userId === u.id && t.kind === 'reset');
          if (!last || Date.now() - last.createdAt > 60e3) {
            const { raw } = await issueToken(u, 'reset', 30 * 60e3);
            sendMail(u.email, '重設您的密碼', `${u.name} 您好，\n\n我們收到重設密碼的申請。請點擊下方連結設定新密碼，連結 30 分鐘內有效且只能使用一次。\n\n若您沒有提出申請，請忽略此信，您的密碼不會被變更。`,
              { link: `#reset-${raw}`, linkLabel: '重設密碼' });
            persist();
          }
        }
        return { ok: true, maskedEmail: maskEmail(String(email).trim().toLowerCase()) };
      },

      async checkResetToken(token) {
        await delay(300);
        maybeFail();
        const t = await findResetToken(token);
        const u = db.users.find((x) => x.id === t.userId);
        return { maskedEmail: maskEmail(u.email) };
      },

      async resetPassword({ token, password, confirm }) {
        await delay(700);
        maybeFail();
        const t = await findResetToken(token);
        const errs = validateAll(resetSchema, { password, confirm });
        if (Object.keys(errs).length) throw new ApiError(422, '密碼不符合規則', { code: 'VALIDATION', fields: errs });
        const u = db.users.find((x) => x.id === t.userId);
        if (u.passwordHash && await verifyPassword(password, u)) throw new ApiError(422, '新密碼不可與目前密碼相同', { code: 'SAME_PASSWORD', fields: { password: '新密碼不可與目前密碼相同' } });
        const { salt, hash } = await hashPassword(password);
        u.passwordSalt = salt; u.passwordHash = hash; u.failedAttempts = 0; u.lockedUntil = null;
        u.mustChangePassword = false; if (u.pendingInvite) { u.pendingInvite = false; u.emailVerified = true; }
        t.usedAt = Date.now();
        revokeSessions(u.id); // 重設後所有裝置需重新登入
        sendMail(u.email, '您的密碼已變更', `${u.name} 您好，\n\n您的帳號密碼已於 ${new Date().toLocaleString('zh-TW')} 重設成功，所有裝置已登出。\n\n若這不是您本人的操作，請立即聯絡系統管理員。`);
        persist();
        return { ok: true, username: u.username };
      },
    },

    // ── 權限管理（皆需 system.permissions） ─────────────
    admin: {
      async listRoles() {
        await delay(200);
        requirePerm((await me()), 'system.permissions');
        return clone(db.roles.map((r) => ({ ...r, userCount: db.users.filter((u) => u.roleId === r.id).length })));
      },
      async saveRolePermissions(changes) { // { roleId: [perms] }
        await delay();
        maybeFail();
        const u = (await me());
        requirePerm(u, 'system.permissions');
        Object.entries(changes).forEach(([roleId, perms]) => {
          const r = db.roles.find((x) => x.id === roleId);
          if (!r) throw new ApiError(404, '角色不存在');
          if (r.locked) throw new ApiError(403, `「${r.name}」為系統角色，無法修改`);
          const valid = perms.filter((p) => PERMISSIONS.some((x) => x.key === p));
          const added = valid.filter((p) => !r.permissions.includes(p)).map(permLabel);
          const removed = r.permissions.filter((p) => !valid.includes(p)).map(permLabel);
          r.permissions = valid;
          const parts = [added.length && `新增「${added.join('、')}」`, removed.length && `移除「${removed.join('、')}」`].filter(Boolean);
          if (parts.length) audit(u.id, `更新「${r.name}」權限：${parts.join('；')}`);
        });
        persist();
        return clone(db.roles);
      },
      async createRole({ name, desc, copyFrom }) {
        await delay();
        maybeFail();
        const u = (await me());
        requirePerm(u, 'system.permissions');
        if (!name?.trim()) throw new ApiError(422, '請輸入角色名稱');
        if (db.roles.some((r) => r.name === name.trim())) throw new ApiError(409, '角色名稱已存在');
        const src = db.roles.find((r) => r.id === copyFrom);
        const r = { id: uid('r'), name: name.trim(), desc: desc?.trim() || '', color: '#9333ea', permissions: src && !src.locked ? [...src.permissions] : [] };
        db.roles.push(r);
        audit(u.id, `新增角色「${r.name}」`);
        persist();
        return clone(r);
      },
      async deleteRole(roleId) {
        await delay();
        maybeFail();
        const u = (await me());
        requirePerm(u, 'system.permissions');
        const r = db.roles.find((x) => x.id === roleId);
        if (!r) return { ok: true };
        if (r.locked) throw new ApiError(403, '系統角色無法刪除');
        const n = db.users.filter((x) => x.roleId === roleId).length;
        if (n) throw new ApiError(409, `仍有 ${n} 位使用者屬於此角色，請先變更他們的角色`);
        db.roles = db.roles.filter((x) => x.id !== roleId);
        audit(u.id, `刪除角色「${r.name}」`);
        persist();
        return { ok: true };
      },
      async listUsers() {
        await delay(200);
        requirePerm((await me()), 'system.permissions');
        return clone(db.users.map((x) => ({
          ...safeUser(x), meetingCount: db.attendees.filter((a) => a.userId === x.id).length,
        })));
      },
      async updateUser(userId, patch) {
        await delay(350);
        maybeFail();
        const u = (await me());
        if ('roleId' in patch) requirePerm(u, 'system.permissions');
        if ('active' in patch) requirePerm(u, 'system.accounts');
        const t = db.users.find((x) => x.id === userId);
        if (!t) throw new ApiError(404, '找不到使用者');
        if (userId === u.id) throw new ApiError(403, '無法變更自己的角色或狀態，以免失去管理權限');
        if ('active' in patch) guardAdminTarget(u, t);
        const adminsLeft = db.users.filter((x) => x.id !== userId && x.active && x.roleId === 'admin').length;
        if (t.roleId === 'admin' && (patch.roleId && patch.roleId !== 'admin' || patch.active === false) && adminsLeft < 1)
          throw new ApiError(409, '至少需保留一位啟用中的系統管理員');
        if ('roleId' in patch) {
          const r = db.roles.find((x) => x.id === patch.roleId);
          if (!r) throw new ApiError(422, '角色不存在');
          t.roleId = r.id;
          audit(u.id, `將「${t.name}」的角色設為「${r.name}」`);
        }
        if ('active' in patch) {
          t.active = !!patch.active;
          if (!t.active) revokeSessions(t.id); // 停用時立即登出該帳號所有裝置
          audit(u.id, `${t.active ? '啟用' : '停用'}帳號「${t.name}」`);
        }
        persist();
        return clone(safeUser(t));
      },
      // ── 帳號管理（system.accounts） ──
      async listAccounts() {
        await delay(250);
        requirePerm(await me(), 'system.accounts');
        const now = Date.now();
        return clone(db.users.map((x) => ({
          ...safeUser(x),
          locked: !!(x.lockedUntil && x.lockedUntil > now),
          sessionCount: db.sessions.filter((s) => s.userId === x.id && s.expiresAt > now).length,
          meetingCount: db.attendees.filter((a) => a.userId === x.id).length,
          roleName: db.roles.find((r) => r.id === x.roleId)?.name,
        })));
      },
      async createAccount(data) {
        await delay(600);
        maybeFail();
        const u = await me();
        requirePerm(u, 'system.accounts');
        const errs = validateAll(adminUserSchema, data);
        if (Object.keys(errs).length) throw new ApiError(422, '資料格式有誤', { code: 'VALIDATION', fields: errs });
        if (db.users.some((x) => x.username.toLowerCase() === data.username.trim().toLowerCase()))
          throw new ApiError(409, '此帳號已被使用', { code: 'DUPLICATE', fields: { username: '此帳號已被使用，請換一個' } });
        if (findByEmail(data.email)) throw new ApiError(409, '此 Email 已註冊', { code: 'DUPLICATE', fields: { email: '此 Email 已有帳號' } });
        if (!db.roles.some((r) => r.id === data.roleId)) throw new ApiError(422, '角色不存在');
        if (data.roleId === 'admin') requirePerm(u, 'system.permissions');
        const colors = ['#0d9488', '#9333ea', '#e11d48', '#2563eb', '#ca8a04', '#0891b2'];
        const t = {
          id: uid('u'), username: data.username.trim(), name: data.name.trim(), email: data.email.trim().toLowerCase(), roleId: data.roleId,
          active: true, emailVerified: true, color: colors[db.users.length % colors.length], failedAttempts: 0, lockedUntil: null,
          createdAt: Date.now(), lastLoginAt: null, createdBy: u.id,
        };
        let temp = null;
        if (data.method === 'temp') {
          temp = tempPassword();
          const { salt, hash } = await hashPassword(temp);
          Object.assign(t, { passwordSalt: salt, passwordHash: hash, mustChangePassword: true });
        } else {
          t.pendingInvite = true; t.emailVerified = false;
        }
        db.users.push(t);
        if (!temp) {
          const { raw } = await issueToken(t, 'reset', 72 * 3600e3);
          sendMail(t.email, '您的帳號已建立，請設定密碼', `${t.name} 您好，\n\n${u.name} 已為您建立會議紀錄系統帳號（帳號：${t.username}）。請於 72 小時內點擊下方連結設定密碼後登入。`, { link: `#reset-${raw}`, linkLabel: '設定密碼' });
        }
        audit(u.id, `新增帳號「${t.name}」（${temp ? '臨時密碼' : '寄送邀請信'}）`);
        persist();
        return clone({ user: safeUser(t), tempPassword: temp });
      },
      async updateAccount(userId, data) {
        await delay(450);
        maybeFail();
        const u = await me();
        requirePerm(u, 'system.accounts');
        const t = db.users.find((x) => x.id === userId);
        if (!t) throw new ApiError(404, '找不到使用者');
        guardAdminTarget(u, t);
        const errs = validateAll({ name: adminUserSchema.name, email: adminUserSchema.email, username: adminUserSchema.username }, data);
        if (Object.keys(errs).length) throw new ApiError(422, '資料格式有誤', { code: 'VALIDATION', fields: errs });
        if (db.users.some((x) => x.id !== userId && x.username.toLowerCase() === data.username.trim().toLowerCase()))
          throw new ApiError(409, '此帳號已被使用', { code: 'DUPLICATE', fields: { username: '此帳號已被使用，請換一個' } });
        const dupe = findByEmail(data.email);
        if (dupe && dupe.id !== userId) throw new ApiError(409, '此 Email 已被使用', { code: 'DUPLICATE', fields: { email: '此 Email 已被其他帳號使用' } });
        const changes = [];
        if (t.name !== data.name.trim()) changes.push('姓名');
        if (t.email !== data.email.trim().toLowerCase()) changes.push('Email');
        if (t.username !== data.username.trim()) changes.push('帳號');
        Object.assign(t, { name: data.name.trim(), email: data.email.trim().toLowerCase(), username: data.username.trim() });
        if (changes.length) audit(u.id, `修改「${t.name}」的${changes.join('、')}`);
        persist();
        return clone(safeUser(t));
      },
      // method: 'email'（寄送重設信）| 'temp'（產生臨時密碼，下次登入強制變更）
      async resetAccountPassword(userId, method) {
        await delay(500);
        maybeFail();
        const u = await me();
        requirePerm(u, 'system.accounts');
        const t = db.users.find((x) => x.id === userId);
        if (!t) throw new ApiError(404, '找不到使用者');
        guardAdminTarget(u, t);
        if (t.id === u.id) throw new ApiError(403, '請至「帳號設定」變更自己的密碼');
        let temp = null;
        if (method === 'temp') {
          temp = tempPassword();
          const { salt, hash } = await hashPassword(temp);
          Object.assign(t, { passwordSalt: salt, passwordHash: hash, mustChangePassword: true, lockedUntil: null, failedAttempts: 0 });
          revokeSessions(t.id);
          sendMail(t.email, '管理員已重設您的密碼', `${t.name} 您好，\n\n系統管理員已重設您的密碼，所有裝置已登出。請向管理員取得臨時密碼，登入後需立即設定新密碼。`);
        } else {
          const { raw } = await issueToken(t, 'reset', 30 * 60e3);
          sendMail(t.email, '重設您的密碼', `${t.name} 您好，\n\n系統管理員為您發送了重設密碼連結，請於 30 分鐘內點擊下方連結設定新密碼。`, { link: `#reset-${raw}`, linkLabel: '重設密碼' });
        }
        audit(u.id, `重設「${t.name}」的密碼（${temp ? '臨時密碼' : '寄送重設信'}）`);
        persist();
        return { tempPassword: temp };
      },
      async unlockAccount(userId) {
        await delay(300);
        maybeFail();
        const u = await me();
        requirePerm(u, 'system.accounts');
        const t = db.users.find((x) => x.id === userId);
        guardAdminTarget(u, t);
        t.lockedUntil = null; t.failedAttempts = 0;
        audit(u.id, `解除「${t.name}」的登入鎖定`);
        persist();
        return { ok: true };
      },
      async revokeAccountSessions(userId) {
        await delay(300);
        maybeFail();
        const u = await me();
        requirePerm(u, 'system.accounts');
        const t = db.users.find((x) => x.id === userId);
        guardAdminTarget(u, t);
        if (t.id === u.id) throw new ApiError(403, '請至「帳號設定」管理自己的登入裝置');
        revokeSessions(t.id);
        audit(u.id, `強制登出「${t.name}」的所有裝置`);
        persist();
        return { ok: true };
      },
      async resendInvite(userId) {
        await delay(400);
        maybeFail();
        const u = await me();
        requirePerm(u, 'system.accounts');
        const t = db.users.find((x) => x.id === userId);
        guardAdminTarget(u, t);
        if (t.pendingInvite) {
          const { raw } = await issueToken(t, 'reset', 72 * 3600e3);
          sendMail(t.email, '您的帳號已建立，請設定密碼', `${t.name} 您好，\n\n這是重新寄送的帳號邀請（帳號：${t.username}）。請於 72 小時內點擊下方連結設定密碼後登入。`, { link: `#reset-${raw}`, linkLabel: '設定密碼' });
        } else if (!t.emailVerified) await sendVerification(t);
        persist();
        return { ok: true };
      },
      async listAuditLogs() {
        await delay(200);
        requirePerm((await me()), 'system.permissions');
        return clone([...db.auditLogs].sort((a, b) => b.at - a.at).slice(0, 100));
      },
    },
  };
}

async function sendVerification(u) {
  const { raw, code } = await issueToken(u, 'verify', 10 * 60e3);
  sendMail(u.email, '請驗證您的 Email', `${u.name} 您好，\n\n感謝註冊會議紀錄系統。您的驗證碼為：${code}\n驗證碼 10 分鐘內有效。\n\n也可以直接點擊下方連結完成驗證。`,
    { code, link: `#confirm-${raw}`, linkLabel: '驗證 Email' });
}
async function findResetToken(token) {
  await ready;
  const h = await sha256(String(token || ''));
  const t = db.authTokens.find((x) => x.kind === 'reset' && x.tokenHash === h);
  if (!t) throw new ApiError(410, '此重設密碼連結無效，可能已被新的申請取代', { code: 'RESET_INVALID' });
  if (t.usedAt) throw new ApiError(410, '此連結已使用過，每個重設連結只能使用一次', { code: 'RESET_USED' });
  if (t.expiresAt < Date.now()) throw new ApiError(410, '此重設密碼連結已過期（有效時間 30 分鐘）', { code: 'RESET_EXPIRED' });
  return t;
}

// ── 開發工具（預覽控制台用，不經權限） ─────────
export async function devLogin(userId, device) {
  await ready;
  const u = db.users.find((x) => x.id === userId);
  return createSession(u, false, device);
}
export function devOutbox() { return clone(db.outbox || []); }
export function devMarkRead(id) { const m = db.outbox.find((x) => x.id === id); if (m) { m.read = true; persist(); } }
export function devExpireTokens() { (db.authTokens || []).forEach((t) => { t.expiresAt = Date.now() - 1000; }); persist(); }
export function devUsers() {
  return clone(db.users.map((u) => ({ ...safeUser(u), roleName: db.roles.find((r) => r.id === u.roleId)?.name })));
}
export function simulateOtherUserEdit(meetingId, userId = 'u2') {
  const cur = db.content[meetingId];
  if (!cur) return false;
  const doc = clone(cur.doc);
  doc.content.push({ type: 'paragraph', content: [{ type: 'text', text: '（林怡君 剛剛補充：請一併評估沖繩線的機位。）', marks: [{ type: 'italic' }] }] });
  db.content[meetingId] = { version: cur.version + 1, doc, updatedAt: Date.now(), updatedBy: userId };
  log(meetingId, userId, `編輯內容（版本 ${cur.version + 1}）`);
  touch(meetingId);
  persist();
  emit({ type: 'content', id: meetingId, version: cur.version + 1, updatedBy: userId });
  return true;
}
