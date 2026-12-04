// 文件工具 › Notion 文件同步（預覽模式）
// - 不會連線到 Notion 或 Google：授權、網址驗證、資料夾選擇、同步都是模擬流程
// - 規則（驗證、權限、執行鎖、重試、內容沒變不更新）與正式版 RPC／Edge Function 相同
// - 「模擬 Notion 內容異動」只在預覽模式提供，用來展示「有變更才更新文件」
import { cleanSchedule, nextRunAt, parseDriveFolderUrl, parseNotionUrl, validateTask } from '../features/notion-sync/constants';

const RUN_MS = 1400; // 模擬：一次同步的時間
const uid = (p) => `${p}${Math.random().toString(36).slice(2, 10)}`;
const fakeDocId = () => `1Mock${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;
const PERM = 'tools.notion_sync';

// 依頁面 ID 產生固定的模擬標題
const TITLES = ['產品週會紀錄', '2027 Q1 旅遊產品規劃', '客服常見問題整理', '日本線行程報價說明', '新人訓練手冊'];
const titleOf = (pageId) => TITLES[parseInt(pageId.replace(/-/g, '').slice(0, 6), 16) % TITLES.length];

export function createNotionSyncApi({ getDb, persist, me, can, delay, ApiError }) {
  const S = () => {
    const db = getDb();
    if (!db.notionSync) db.notionSync = { connections: {}, tasks: [], runs: [], pages: {}, seeded: false };
    const s = db.notionSync;
    if (!s.seeded) { seedDemo(s); s.seeded = true; persist(); }
    return s;
  };
  const guard = async () => {
    const u = await me();
    if (!can(u, PERM)) throw new ApiError(403, '沒有「Notion 文件同步」權限', { code: 'FORBIDDEN' });
    return u;
  };
  const conns = (s, u) => s.connections[u.id] || (s.connections[u.id] = {});
  const connected = (s, u) => ['notion', 'google'].every((p) => conns(s, u)[p]?.status === 'ok');
  const own = (s, u, id) => {
    const t = s.tasks.find((x) => x.id === id && x.ownerId === u.id);
    if (!t) throw new ApiError(404, '找不到同步任務', { code: 'NOT_FOUND' });
    return t;
  };
  const page = (s, pageId) => s.pages[pageId] || (s.pages[pageId] = { version: 1, editedAt: Date.now() - 3600e3 });

  // 模擬排程：讀取時處理到期與執行完成的任務（正式版由 pg_cron 每 5 分鐘處理）
  function tick(s) {
    const now = Date.now();
    let changed = false;
    for (const t of s.tasks) {
      if (t.lockUntil && t.lockUntil <= now) { finishRun(s, t); changed = true; }
      if (!t.lockUntil && ((t.status === 'active' && t.nextRunAt && t.nextRunAt <= now) || t.runRequested)) { startRun(s, t); changed = true; }
    }
    if (changed) persist();
  }
  function startRun(s, t) {
    const trigger = t.runRequested ? 'manual' : t.failures > 0 ? 'retry' : 'schedule';
    t.runRequested = false; t.lockUntil = Date.now() + RUN_MS; t.lastRunAt = Date.now();
    s.runs.unshift({ id: uid('r'), taskId: t.id, trigger, result: 'running', startedAt: Date.now(), finishedAt: null });
  }
  function finishRun(s, t) {
    const run = s.runs.find((r) => r.taskId === t.id && r.result === 'running');
    const p = page(s, t.notionPageId);
    const now = Date.now();
    t.lockUntil = null;
    let result; let message = null;
    if (/0{6}/.test(t.notionPageId.replace(/-/g, ''))) { // 模擬：頁面沒有分享給整合
      result = 'failed'; message = '找不到這個 Notion 頁面，或頁面沒有分享給整合：請在 Notion 頁面右上角「⋯ → 連線」加入本系統的整合';
    } else if (!t.docId) { result = 'created'; t.docId = fakeDocId(); }
    else if (t.syncedVersion === p.version && t.syncedName === t.name) { result = 'skipped'; message = '內容沒有變更，未更新文件'; }
    else result = 'updated';
    if (run) Object.assign(run, { result, finishedAt: now, message, blocks: result === 'failed' ? null : 24 + p.version * 3, images: result === 'failed' ? null : 2 });
    if (result === 'failed') {
      t.failures += 1; t.lastError = message;
      // 頁面不存在屬於無法自動恢復的錯誤：不重試，標記「同步失敗」（暫時性錯誤在正式版會 5／15／60 分鐘後重試）
      if (t.status !== 'paused') t.status = 'error';
      t.nextRunAt = null;
    } else {
      Object.assign(t, { failures: 0, lastError: null, lastSuccessAt: now, syncedVersion: p.version, syncedName: t.name, notionEditedAt: p.editedAt });
      if (result !== 'skipped') t.lastChangedAt = now;
      if (t.status === 'error') t.status = 'active';
      t.nextRunAt = t.status === 'paused' ? null : nextRunAt(t.schedule, now);
    }
    t.updatedAt = now;
    s.runs = s.runs.filter((r, i, all) => r.taskId !== t.id || all.filter((x) => x.taskId === t.id).indexOf(r) < 200);
  }

  const toJson = (s, t) => {
    const last = s.runs.find((r) => r.taskId === t.id);
    return {
      id: t.id, name: t.name, notionPageId: t.notionPageId, notionUrl: t.notionUrl, notionTitle: t.notionTitle,
      folderId: t.folderId, folderName: t.folderName, docId: t.docId, docUrl: t.docId ? `https://docs.google.com/document/d/${t.docId}/edit` : null,
      schedule: t.schedule, status: t.status, nextRunAt: t.nextRunAt, runRequested: !!t.runRequested,
      running: !!(t.lockUntil && t.lockUntil > Date.now()), lockUntil: t.lockUntil, failures: t.failures, lastError: t.lastError,
      lastRunAt: t.lastRunAt, lastSuccessAt: t.lastSuccessAt, lastChangedAt: t.lastChangedAt, createdAt: t.createdAt, updatedAt: t.updatedAt,
      lastRun: last ? { result: last.result, trigger: last.trigger, startedAt: last.startedAt, message: last.message } : null,
      demo: !!t.demo,
    };
  };
  const checkInput = (v, hasDoc) => {
    const e = validateTask(v);
    if (hasDoc) { delete e.notion; delete e.folder; }
    const first = Object.values(e)[0];
    if (first) throw new ApiError(422, first, { code: 'VALIDATION', fields: e });
  };

  function seedDemo(s) {
    const u = 'u1';
    const now = Date.now();
    s.connections[u] = {
      notion: { status: 'ok', label: '百事達旅行社（示範）', connectedAt: now - 5 * 86400e3 },
      google: { status: 'ok', label: 'gary.chen@example.com', connectedAt: now - 5 * 86400e3 },
    };
    const mk = (name, pageHex, schedule, extra) => {
      const id = uid('ns');
      const pageId = `${pageHex.slice(0, 8)}-${pageHex.slice(8, 12)}-${pageHex.slice(12, 16)}-${pageHex.slice(16, 20)}-${pageHex.slice(20)}`;
      s.pages[pageId] = { version: 3, editedAt: now - 2 * 3600e3 };
      const t = { id, ownerId: u, name, notionPageId: pageId, notionUrl: `https://www.notion.so/besttour/${encodeURIComponent(name)}-${pageHex}`, notionTitle: name,
        folderId: '1MockFolderMeetingSync01', folderName: '會議紀錄同步（示範）', docId: fakeDocId(), schedule, status: 'active', nextRunAt: nextRunAt(schedule, now),
        runRequested: false, lockUntil: null, failures: 0, lastError: null, lastRunAt: now - 40 * 60e3, lastSuccessAt: now - 40 * 60e3,
        lastChangedAt: now - 2 * 3600e3, syncedVersion: 3, syncedName: name, createdAt: now - 4 * 86400e3, updatedAt: now - 40 * 60e3, demo: true, ...extra };
      s.tasks.push(t);
      const hist = [['skipped', 'schedule', 40], ['updated', 'schedule', 160], ['skipped', 'schedule', 280], ['updated', 'manual', 1500], ['created', 'manual', 5700]];
      for (const [result, trigger, minAgo] of hist) {
        s.runs.push({ id: uid('r'), taskId: id, trigger, result, startedAt: now - minAgo * 60e3, finishedAt: now - minAgo * 60e3 + 4200,
          blocks: 33, images: 2, message: result === 'skipped' ? '內容沒有變更，未更新文件' : null });
      }
      return t;
    };
    mk('產品週會紀錄', 'a1b2c3d4e5f60718293a4b5c6d7e8f90', { type: 'interval', minutes: 60 });
    mk('客服常見問題整理', 'b2c3d4e5f60718293a4b5c6d7e8f90a1', { type: 'daily', time: '09:00' });
    s.runs.sort((a, b) => b.startedAt - a.startedAt);
  }

  return {
    async status() {
      await delay(60);
      const u = await me();
      const s = S();
      const c = conns(s, u);
      return { allowed: can(u, PERM), connections: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, { connected: true, label: v.label, status: v.status, connectedAt: v.connectedAt }])) };
    },
    // 預覽模式：直接模擬授權完成（正式版會導向 Notion／Google 授權頁）
    async connect(provider) {
      await delay(500);
      const u = await guard();
      const s = S();
      conns(s, u)[provider] = { status: 'ok', label: provider === 'notion' ? `${u.name} 的工作區（模擬）` : u.email, connectedAt: Date.now() };
      persist();
      return { connected: true };
    },
    async disconnect(provider) {
      await delay(200);
      const u = await guard();
      const s = S();
      delete conns(s, u)[provider];
      persist();
      return this.status();
    },
    async checkNotion(url) {
      await delay(500);
      const u = await guard();
      const s = S();
      if (!conns(s, u).notion) throw new ApiError(409, '尚未連結 Notion 帳號', { code: 'NOTION_NOT_CONNECTED' });
      const r = parseNotionUrl(url);
      if (r.error) throw new ApiError(422, r.error, { code: 'VALIDATION' });
      if (/private/i.test(url)) throw new ApiError(404, '找不到這個 Notion 頁面，或頁面沒有分享給整合：請在 Notion 頁面右上角「⋯ → 連線」加入本系統的整合', { code: 'NOTION_NOT_FOUND' });
      return { pageId: r.pageId, title: titleOf(r.pageId), url: String(url).trim() };
    },
    async checkFolder(folderId) {
      await delay(400);
      const u = await guard();
      if (!conns(S(), u).google) throw new ApiError(409, '尚未連結 Google 帳號', { code: 'GOOGLE_NOT_CONNECTED' });
      return { folderId, name: '會議紀錄同步（模擬）' };
    },
    // 預覽模式：沒有 Google 選擇器，直接使用輸入的資料夾網址（沒有輸入時使用模擬資料夾）
    async pickFolder(initialId) {
      await delay(300);
      return this.checkFolder(initialId || '1MockFolderPicked00001');
    },
    parseFolder: parseDriveFolderUrl,
    async list() {
      await delay(80);
      const u = await guard();
      const s = S();
      tick(s);
      return s.tasks.filter((t) => t.ownerId === u.id).sort((a, b) => b.createdAt - a.createdAt).map((t) => toJson(s, t));
    },
    async get(id) {
      await delay(80);
      const u = await guard();
      const s = S();
      tick(s);
      const t = own(s, u, id);
      return { ...toJson(s, t), runs: s.runs.filter((r) => r.taskId === id).slice(0, 50) };
    },
    async create(v) {
      await delay(300);
      const u = await guard();
      const s = S();
      if (!connected(s, u)) throw new ApiError(409, '請先連結 Notion 與 Google 帳號', { code: 'NOT_CONNECTED' });
      checkInput(v, false);
      if (s.tasks.filter((t) => t.ownerId === u.id).length >= 50) throw new ApiError(409, '每人最多 50 個同步任務', { code: 'LIMIT' });
      if (s.tasks.some((t) => t.ownerId === u.id && t.notionPageId === v.notionPageId && t.folderId === v.folderId)) {
        throw new ApiError(409, '這個 Notion 頁面已經同步到同一個資料夾', { code: 'DUPLICATE' });
      }
      const now = Date.now();
      const t = { id: uid('ns'), ownerId: u.id, name: v.name.trim(), notionPageId: v.notionPageId, notionUrl: v.notionUrl, notionTitle: v.notionTitle || '',
        folderId: v.folderId, folderName: v.folderName || '', docId: null, schedule: cleanSchedule(v.schedule), status: 'active', nextRunAt: now,
        runRequested: false, lockUntil: null, failures: 0, lastError: null, lastRunAt: null, lastSuccessAt: null, lastChangedAt: null, createdAt: now, updatedAt: now };
      page(s, t.notionPageId);
      s.tasks.push(t);
      persist();
      return toJson(s, t);
    },
    async update(id, v) {
      await delay(250);
      const u = await guard();
      const s = S();
      const t = own(s, u, id);
      checkInput(v, !!t.docId);
      if (!t.docId && s.tasks.some((x) => x.ownerId === u.id && x.id !== id && x.notionPageId === v.notionPageId && x.folderId === v.folderId)) {
        throw new ApiError(409, '這個 Notion 頁面已經同步到同一個資料夾', { code: 'DUPLICATE' });
      }
      t.name = v.name.trim();
      t.schedule = cleanSchedule(v.schedule);
      if (!t.docId) Object.assign(t, { notionPageId: v.notionPageId, notionUrl: v.notionUrl, notionTitle: v.notionTitle || '', folderId: v.folderId, folderName: v.folderName || '' });
      if (t.status === 'active') t.nextRunAt = !t.docId || t.name !== t.syncedName ? Date.now() : nextRunAt(t.schedule, t.lastRunAt || Date.now());
      t.updatedAt = Date.now();
      persist();
      return toJson(s, t);
    },
    async setPaused(id, paused) {
      await delay(200);
      const u = await guard();
      const s = S();
      const t = own(s, u, id);
      if (paused) Object.assign(t, { status: 'paused', nextRunAt: null });
      else Object.assign(t, { status: 'active', failures: 0, lastError: null, nextRunAt: t.docId ? nextRunAt(t.schedule) : Date.now() });
      t.updatedAt = Date.now();
      persist();
      return toJson(s, t);
    },
    async runNow(id) {
      await delay(200);
      const u = await guard();
      const s = S();
      tick(s);
      const t = own(s, u, id);
      if (t.lockUntil && t.lockUntil > Date.now()) throw new ApiError(409, '正在同步中，請稍候', { code: 'RUNNING' });
      if (!connected(s, u)) throw new ApiError(409, '請先連結 Notion 與 Google 帳號', { code: 'NOT_CONNECTED' });
      t.runRequested = true;
      startRun(s, t);
      persist();
      return { started: true };
    },
    async remove(id, { trashDoc = false } = {}) {
      await delay(250);
      const u = await guard();
      const s = S();
      const t = own(s, u, id);
      if (t.lockUntil && t.lockUntil > Date.now()) throw new ApiError(409, '正在同步中，請等同步結束再刪除', { code: 'RUNNING' });
      s.tasks = s.tasks.filter((x) => x.id !== id);
      s.runs = s.runs.filter((r) => r.taskId !== id);
      persist();
      return { deleted: true, trashed: !!(trashDoc && t.docId) };
    },
    // 只有預覽模式：模擬 Notion 頁面被編輯，下次同步會更新文件
    async simulateEdit(id) {
      await delay(150);
      const u = await guard();
      const s = S();
      const t = own(s, u, id);
      const p = page(s, t.notionPageId);
      p.version += 1; p.editedAt = Date.now();
      persist();
      return { version: p.version };
    },
  };
}
