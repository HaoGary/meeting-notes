// AI 點數：前端共用狀態（頁首餘額、各 AI 工具的台幣預估共用同一份摘要，避免重複請求）
// - 只在載入時與 AI 操作完成後更新（不輪詢）
// - 後端尚未執行 migration（找不到 my_wallet）時 data 為 null、unavailable 為 true，各處自動隱藏
import { useEffect, useSyncExternalStore } from 'react';

let state = { data: null, loading: false, unavailable: false, error: null };
let api = null; let pending = null;
const subs = new Set();
const emit = (patch) => { state = { ...state, ...patch }; subs.forEach((f) => f()); };

export function refreshWallet(nextApi = api) {
  if (!nextApi?.wallet) return Promise.resolve(null);
  api = nextApi;
  if (pending) return pending;
  emit({ loading: true });
  pending = api.wallet.summary()
    .then((data) => { emit({ data, loading: false, unavailable: false, error: null }); return data; })
    .catch((e) => {
      const missing = e?.status === 503 || e?.status === 404 || /PGRST202|my_wallet|function/i.test(`${e?.code} ${e?.message}`);
      emit({ loading: false, unavailable: missing, error: missing ? null : e });
      return null;
    })
    .finally(() => { pending = null; });
  return pending;
}

// AI 操作完成：有回傳餘額先更新畫面，再向後端取得完整摘要（預扣中、最近到期）
export function notifyWallet(result) {
  if (result && Number.isFinite(Number(result.balance)) && state.data) emit({ data: { ...state.data, balance: Number(result.balance) } });
  return refreshWallet();
}

// 目前的摘要（給非 React 的格式化函式使用；畫面需配合 useWallet 才會在變動時重繪）
export const walletData = () => state.data;

export function resetWallet() { state = { data: null, loading: false, unavailable: false, error: null }; api = null; subs.forEach((f) => f()); }

export function useWallet(apiArg, enabled = true) {
  const snap = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
  useEffect(() => { if (enabled && apiArg && (api !== apiArg || (!state.data && !state.unavailable))) refreshWallet(apiArg); }, [apiArg, enabled]);
  return snap;
}

export const fmtTwd = (n, { sign = false } = {}) => {
  const v = Number(n) || 0;
  const s = `NT$${Math.abs(v).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (v < 0) return `-${s}`;
  return sign && v > 0 ? `+${s}` : s;
};

// 美金 → 扣點（與後端 wallet_twd 相同：四捨五入到 0.01、最少 0.01；未知或 0 → null）
export function usdToTwd(usd, w) {
  const u = Number(usd);
  if (usd == null || usd === '' || !Number.isFinite(u) || !w?.rate) return null;
  if (u <= 0) return 0;
  return Math.max(0.01, Math.round(u * w.rate * (w.markup || 1) * 100) / 100);
}

export const KIND_LABEL = { topup: '加值', hold: '預扣', settle: '結算', release: '退回', adjust: '調整', expire: '到期失效' };
export const TOOL_LABEL = { vectorize: '圖轉向量', image_studio: 'AI 圖像工作室', competitor: '競品分析', market_intel: 'AI 市場情報', fraud: '智慧防詐查詢（已停用）' }; // fraud：已移除的功能，保留標籤顯示舊扣點紀錄

// 距離到期天數（無則 null）
export const daysLeft = (at) => (at ? Math.ceil((new Date(at).getTime() - Date.now()) / 864e5) : null);
export const fmtDay = (at) => new Date(at).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric' });
// 到期時間存的是「隔天 00:00」，顯示為最後可用日
export const fmtLastDay = (at) => fmtDay(new Date(new Date(at).getTime() - 1000));
