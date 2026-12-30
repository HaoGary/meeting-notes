// AI 點數：送出前預扣、完成後結算、失敗退回（RPC wallet_hold／wallet_settle／wallet_release，見 migration 20270109090000_ai_wallet.sql）
// - 換算（美金 × 匯率 × 加成倍率）、餘額檢查、效期都在資料庫內加鎖處理；這裡只傳美金成本與使用紀錄 id
// - 以服務金鑰呼叫（Dashboard 測試，沒有使用者）時不扣點數
// - 結算、退回失敗只記錄錯誤，不影響已完成的工作；逾時未結算的預扣 7 天後自動退回
import { admin } from './supabase.ts';
import { ApiError } from './http.ts';

const TOOL = 'image_studio';
const fmt = (n: unknown) => Number(n ?? 0).toFixed(2);

export async function hold(userId: string | null, ref: string | null, usd: number | null) {
  if (!userId || !ref) return null;
  const { data, error } = await admin.rpc('wallet_hold', { p_user: userId, p_tool: TOOL, p_ref: ref, p_usd: usd });
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') throw new ApiError(503, '資料庫尚未更新：請系統管理者在 Supabase SQL Editor 執行 20270109090000_ai_wallet.sql', 'DB_NOT_MIGRATED');
    const m = /^PT(\d{3})$/.exec(error.code || '');
    throw new ApiError(m ? Number(m[1]) : 500, m ? error.message : '檢查 AI 點數失敗，請稍後再試', m ? (error.hint || 'WALLET_ERROR') : 'DB_ERROR');
  }
  // deno-lint-ignore no-explicit-any
  const r = data as any;
  if (!r?.ok) throw new ApiError(402, `AI 點數不足（餘額 NT$${fmt(r?.balance)}，這次需要 NT$${fmt(r?.need)}），請洽管理員加值`, 'INSUFFICIENT_BALANCE');
  return { amount: Number(r.amount), balance: Number(r.balance) };
}

// usd：實際美金成本；null＝照預扣金額
export async function settle(ref: string | null, usd: number | null) {
  if (!ref) return null;
  const { data, error } = await admin.rpc('wallet_settle', { p_tool: TOOL, p_ref: ref, p_usd: usd });
  if (error) { console.error('wallet settle failed', error.code); return null; }
  // deno-lint-ignore no-explicit-any
  const r = data as any;
  return r?.ok && r.charged != null ? { charged: Number(r.charged), balance: Number(r.balance) } : null;
}

export async function release(ref: string | null) {
  if (!ref) return;
  const { error } = await admin.rpc('wallet_release', { p_tool: TOOL, p_ref: ref });
  if (error) console.error('wallet release failed', error.code);
}
