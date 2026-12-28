// 使用紀錄（image_studio_usage，平台費用自動估算用）：寫入失敗不擋生成，只記錄錯誤代碼
import { admin } from './supabase.ts';

export const TERMINAL = ['completed', 'failed', 'nsfw', 'canceled'];

export async function logUsage(row: Record<string, unknown>) {
  const { error } = await admin.from('image_studio_usage').insert(row);
  if (error) console.error('image-studio usage insert failed', error.code);
}

export async function updateUsage(requestId: string, status: string, error?: unknown) {
  if (!status) return;
  const patch: Record<string, unknown> = { status };
  if (TERMINAL.includes(status)) patch.finished_at = new Date().toISOString();
  if (error) patch.error = String(typeof error === 'string' ? error : JSON.stringify(error)).slice(0, 300);
  const { error: e } = await admin.from('image_studio_usage').update(patch).eq('request_id', requestId).neq('status', status);
  if (e) console.error('image-studio usage update failed', e.code);
}

// 補查用：30 秒前、7 天內（Higgsfield 保留期）尚未完成的請求，每次最多 limit 筆
export async function pendingRequestIds(limit = 20) {
  const now = Date.now();
  const { data, error } = await admin.from('image_studio_usage').select('request_id')
    .in('status', ['queued', 'in_progress']).not('request_id', 'is', null)
    .lt('created_at', new Date(now - 30_000).toISOString()).gt('created_at', new Date(now - 7 * 864e5).toISOString())
    .order('created_at').limit(limit);
  if (error) return null;
  return (data ?? []).map((r) => String(r.request_id));
}
