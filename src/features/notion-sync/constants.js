// 文件工具 › Notion 文件同步：前端與預覽模式共用的規則
// 正式版的驗證與排程計算在資料庫（20261209090000_notion_sync.sql）以相同規則再做一次。

// ── 網址解析 ─────────────────────────────────────
// Notion：https://www.notion.so/<工作區>/<標題>-<32 碼>、https://<名稱>.notion.site/<標題>-<32 碼>、?p=<32 碼>
// 取網址中最後一組 32 碼（可含連字號）作為頁面 ID
export function parseNotionUrl(input) {
  const s = String(input || '').trim();
  if (!s) return { error: '請輸入 Notion 頁面網址' };
  let url;
  try { url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return { error: '網址格式不正確' }; }
  if (!/(^|\.)notion\.(so|site)$/i.test(url.hostname)) return { error: '請貼上 Notion 頁面網址（notion.so 或 notion.site）' };
  const hay = `${url.pathname} ${url.searchParams.get('p') || ''}`.replace(/-/g, '');
  const ids = hay.match(/[0-9a-f]{32}/gi);
  if (!ids) return { error: '網址中找不到頁面 ID，請在 Notion 頁面右上角「分享 → 複製連結」' };
  const id = ids[ids.length - 1].toLowerCase();
  return { pageId: `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}` };
}

// Google Drive 資料夾：/drive/folders/<id>、/drive/u/0/folders/<id>、?id=<id>
export function parseDriveFolderUrl(input) {
  const s = String(input || '').trim();
  if (!s) return { error: '請輸入 Google Drive 資料夾網址' };
  let url;
  try { url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return { error: '網址格式不正確' }; }
  if (!/^drive\.google\.com$/i.test(url.hostname)) return { error: '請貼上 Google Drive 資料夾網址（drive.google.com）' };
  const m = url.pathname.match(/\/folders\/([A-Za-z0-9_-]{10,})/) || [null, url.searchParams.get('id')];
  if (!m[1] || !/^[A-Za-z0-9_-]{10,}$/.test(m[1])) return { error: '網址中找不到資料夾 ID，請在 Drive 開啟資料夾後複製網址列' };
  return { folderId: m[1] };
}

export const docUrl = (id) => (id ? `https://docs.google.com/document/d/${id}/edit` : null);
export const folderUrl = (id) => (id ? `https://drive.google.com/drive/folders/${id}` : null);

// ── 同步頻率 ─────────────────────────────────────
// schedule：{ type: 'manual' } | { type: 'interval', minutes } | { type: 'daily', time: 'HH:MM' } | { type: 'weekly', weekday: 1–7（一～日）, time }
export const INTERVALS = [15, 30, 60, 180, 360, 720];
export const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
export const DEFAULT_SCHEDULE = { type: 'interval', minutes: 60 };
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function scheduleLabel(s) {
  if (!s || s.type === 'manual') return '只手動同步';
  if (s.type === 'interval') return s.minutes < 60 ? `每 ${s.minutes} 分鐘` : `每 ${s.minutes / 60} 小時`;
  if (s.type === 'daily') return `每天 ${s.time}`;
  if (s.type === 'weekly') return `每週${WEEKDAYS[s.weekday - 1]} ${s.time}`;
  return '—';
}

export function validateSchedule(s) {
  if (!s || !['manual', 'interval', 'daily', 'weekly'].includes(s.type)) return '請選擇同步頻率';
  if (s.type === 'interval' && !INTERVALS.includes(Number(s.minutes))) return '同步間隔不正確';
  if ((s.type === 'daily' || s.type === 'weekly') && !TIME_RE.test(s.time || '')) return '請輸入時間（HH:MM）';
  if (s.type === 'weekly' && !(s.weekday >= 1 && s.weekday <= 7)) return '請選擇星期';
  return null;
}
export const cleanSchedule = (s) => (s.type === 'interval' ? { type: 'interval', minutes: Number(s.minutes) }
  : s.type === 'daily' ? { type: 'daily', time: s.time }
    : s.type === 'weekly' ? { type: 'weekly', weekday: Number(s.weekday), time: s.time } : { type: 'manual' });

// 下次執行時間（台北時間 UTC+8，無日光節約）；manual 回傳 null
const TZ = 8 * 3600e3;
export function nextRunAt(s, from = Date.now()) {
  if (!s || s.type === 'manual') return null;
  if (s.type === 'interval') return from + s.minutes * 60e3;
  const [h, m] = s.time.split(':').map(Number);
  const local = new Date(from + TZ);
  let t = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, m) - TZ;
  if (s.type === 'daily') return t > from ? t : t + 86400e3;
  const dow = ((local.getUTCDay() + 6) % 7) + 1; // 1=一 … 7=日
  t += ((s.weekday - dow + 7) % 7) * 86400e3;
  return t > from ? t : t + 7 * 86400e3;
}

// ── 任務驗證（新增、編輯共用）────────────────────
export function validateTask(v) {
  const e = {};
  if (!v.notionPageId) e.notion = '請先驗證 Notion 頁面';
  if (!v.folderId) e.folder = '請先選擇 Google Drive 資料夾';
  const name = String(v.name || '').trim();
  if (!name) e.name = '請輸入文件名稱';
  else if (name.length > 200) e.name = '文件名稱最多 200 個字';
  const se = validateSchedule(v.schedule);
  if (se) e.schedule = se;
  return e;
}

// ── 狀態 ─────────────────────────────────────────
// 任務狀態：active（正常）、paused（已暫停）、error（連續失敗，需要處理）；running 由 lockUntil 判斷
export const TASK_STATUS = {
  pending: { label: '等待首次同步', color: '#6b7280', bg: '#f3f4f6' },
  running: { label: '同步中', color: '#2563eb', bg: '#eff6ff' },
  active: { label: '正常', color: '#047857', bg: '#ecfdf5' },
  retrying: { label: '重試中', color: '#b45309', bg: '#fffbeb' },
  paused: { label: '已暫停', color: '#6b7280', bg: '#f3f4f6' },
  error: { label: '同步失敗', color: '#b91c1c', bg: '#fef2f2' },
};
export function taskState(t, now = Date.now()) {
  if (t.running || (t.lockUntil && t.lockUntil > now)) return 'running';
  if (t.status === 'paused') return 'paused';
  if (t.status === 'error') return 'error';
  if (t.failures > 0) return 'retrying';
  if (!t.docId) return 'pending';
  return 'active';
}

export const RUN_RESULT = {
  running: { label: '執行中', color: '#2563eb' },
  updated: { label: '已更新文件', color: '#047857' },
  created: { label: '已建立文件', color: '#047857' },
  skipped: { label: '內容沒變，略過', color: '#6b7280' },
  failed: { label: '失敗', color: '#b91c1c' },
};
// 距離下次執行的時間（例如「12 分鐘後」）
export function fmtUntil(ts, now = Date.now()) {
  const s = (ts - now) / 1000;
  if (s <= 60) return '即將執行';
  if (s < 3600) return `${Math.ceil(s / 60)} 分鐘後`;
  if (s < 86400) return `${Math.round(s / 3600)} 小時後`;
  return new Date(ts).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

export const RUN_TRIGGER = { schedule: '排程', manual: '手動', retry: '自動重試' };

// 失敗重試：5、15、60 分鐘後各一次，連續失敗 3 次標記為「同步失敗」
export const RETRY_MINUTES = [5, 15, 60];
export const MAX_FAILURES = 3;
