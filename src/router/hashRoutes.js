
// Hash 路由：網址形如 #meetings、#meeting-<id>。
// 使用 hash 可直接部署在 GitHub Pages 等靜態主機，重新整理或分享連結都不需要伺服器轉址設定。
// 公開：#login #register #forgot-password #verify-email #confirm-<token> #reset-<token> #share-<token>
// 需登入：#meetings（後台首頁） #meeting-<id> #accounts #permissions #account（個人帳號設定） #vectorize（文件工具 › 圖片向量化） #convert（文件工具 › 多媒體轉檔） #notion-sync（文件工具 › Notion 文件同步） #costs（系統設定 › 平台費用管理，僅系統管理員） #forms #attributes #form-design-<id> #data #data-<formId>[-<recordId>|-new]（表單中心） #competitor #competitor-<id>[~<tab>] #ca-capture-<專案>~<網站>（AI工具 › 競品分析）
export const AUTH_PAGES = ['login', 'register', 'forgot-password', 'verify-email', 'confirm', 'reset'];
export const PUBLIC_PAGES = [...AUTH_PAGES, 'share'];
export const HOME = { page: 'meetings' };
export const PENDING_EMAIL = 'mn-pending-email';

export function parseHash() {
  const h = location.hash.slice(1);
  // 表單資料：#data-<formId>（列表）、#data-<formId>-new、#data-<formId>-<recordId>
  if (h.startsWith('data-')) {
    // 正式版的 ID 是 UUID（本身含 -），預覽模式是 f_xxx
    const m = h.slice(5).match(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[^-]+)(?:-(.+))?$/i);
    if (m) return m[2] ? { page: 'data-record', formId: m[1], id: m[2] } : { page: 'data-list', formId: m[1] };
  }
  // 競品分析 › 瀏覽器擷取視窗（書籤小工具開啟）：#ca-capture-<專案>~<網站>
  if (h.startsWith('ca-capture-')) { const [projectId, siteId] = h.slice(11).split('~'); if (projectId && siteId) return { page: 'competitor-capture', projectId, siteId }; }
  // 競品分析專案：#competitor-<id> 或 #competitor-<id>~<tab>
  if (h.startsWith('competitor-')) { const [id, tab] = h.slice(11).split('~'); if (id) return { page: 'competitor-project', id, tab: tab || null }; }
  for (const [prefix, page, key] of [['form-design-', 'form-design', 'id'], ['meeting-', 'meeting', 'id'], ['share-', 'share', 'token'], ['reset-', 'reset', 'token'], ['confirm-', 'confirm', 'token']]) {
    if (h.startsWith(prefix)) return { page, [key]: h.slice(prefix.length) };
  }
  if (h === 'verify-email') { let email = null; try { email = sessionStorage.getItem(PENDING_EMAIL); } catch {} return { page: 'verify-email', email }; }
  if (['login', 'register', 'forgot-password', 'permissions', 'accounts', 'account', 'meetings', 'vectorize', 'pixel-fix', 'convert', 'notion-sync', 'costs', 'forms', 'attributes', 'data', 'competitor'].includes(h)) return { page: h };
  return HOME;
}
export const toHash = (r) => ({ 'competitor-capture': `ca-capture-${r.projectId}~${r.siteId}`, 'competitor-project': `competitor-${r.id}${r.tab ? `~${r.tab}` : ''}`, 'data-list': `data-${r.formId}`, 'data-record': `data-${r.formId}-${r.id}`, 'form-design': `form-design-${r.id}`, meeting: `meeting-${r.id}`, share: `share-${r.token}`, reset: `reset-${r.token}`, confirm: `confirm-${r.token}` }[r.page] || r.page);
