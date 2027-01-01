// 維修公告：可選的影響頁面與共用狀態（SQL 見 20270111090000_maintenance_notice.sql）
// - 只在載入、切換頁面、回到視窗時向後端確認（不輪詢）
import { useEffect, useSyncExternalStore } from 'react';

// key：頁面代碼（存到後端）；routes：屬於這個頁面的路由（含明細頁）
export const MAINTENANCE_PAGES = [
  { group: '會議管理', key: 'meetings', label: '會議紀錄', routes: ['meetings', 'meeting'] },
  { group: '文件工具', key: 'vectorize', label: '圖片向量化', routes: ['vectorize'] },
  { group: '文件工具', key: 'pixel-fix', label: '像素圖修復', routes: ['pixel-fix'] },
  { group: '文件工具', key: 'convert', label: '多媒體轉檔', routes: ['convert'] },
  { group: '文件工具', key: 'notion-sync', label: 'Notion 文件同步', routes: ['notion-sync'] },
  { group: '表單中心', key: 'data', label: '表單資料', routes: ['data', 'data-list', 'data-record'] },
  { group: '表單中心', key: 'forms', label: '表單管理', routes: ['forms', 'form-design'] },
  { group: '表單中心', key: 'attributes', label: '屬性管理', routes: ['attributes'] },
  { group: 'AI工具', key: 'competitor', label: '競品分析', routes: ['competitor', 'competitor-project'] },
  { group: 'AI工具', key: 'image-studio', label: 'AI 圖像工作室', routes: ['image-studio'] },
  { group: 'AI工具', key: 'market-intel', label: 'AI 市場情報', routes: ['market-intel'] },
  { group: 'AI工具', key: 'fx-rates', label: '匯率資訊', routes: ['fx-rates'] },
  { group: 'AI工具', key: 'ai-usage', label: 'AI 使用歷程', routes: ['ai-usage'] },
  { group: '系統設定', key: 'accounts', label: '帳號管理', routes: ['accounts'] },
  { group: '系統設定', key: 'permissions', label: '權限管理', routes: ['permissions'] },
  { group: '系統設定', key: 'costs', label: '平台費用管理', routes: ['costs'] },
  { group: '個人', key: 'account', label: '帳號設定', routes: ['account'] },
];

// 公告是否影響目前頁面（pages 空陣列＝全部頁面）
export function affects(notice, routePage) {
  if (!notice?.enabled) return false;
  const pages = notice.pages || [];
  if (!pages.length) return true;
  return MAINTENANCE_PAGES.some((p) => pages.includes(p.key) && p.routes.includes(routePage));
}
export const pagesLabel = (pages = []) => (pages.length ? MAINTENANCE_PAGES.filter((p) => pages.includes(p.key)).map((p) => p.label).join('、') : '全部頁面');

let state = { notice: null, unavailable: false };
const subs = new Set();
let pending = null;
const emit = (patch) => { state = { ...state, ...patch }; subs.forEach((f) => f()); };

export function refreshMaintenance(api) {
  if (!api?.maintenance) return Promise.resolve(null);
  if (pending) return pending;
  pending = api.maintenance.get()
    .then((notice) => { emit({ notice, unavailable: false }); return notice; })
    .catch((e) => { if (e?.status !== 401) emit({ unavailable: true }); return null; })
    .finally(() => { pending = null; });
  return pending;
}
export const setMaintenance = (notice) => emit({ notice });

export function useMaintenance(api, routePage, enabled = true) {
  const snap = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
  useEffect(() => { if (enabled) refreshMaintenance(api); }, [api, routePage, enabled]);
  useEffect(() => {
    if (!enabled) return undefined;
    const onFocus = () => refreshMaintenance(api);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [api, enabled]);
  return snap;
}
