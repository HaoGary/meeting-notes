// 平台費用 › 使用中的 API：同步服務商官方提供的額度（目前只有 Tavily 有官方額度 API）
// - 每小時最多查一次（quota_at）；失敗只記錄，不影響其他工作
// - 寫入 cost_services 的 quota_*（migration 20270119090000_cost_api_status.sql）
import { tavilyUsage } from './search.js';

export async function syncTavilyQuota({ db, apiKey, fetchImpl = fetch, now = new Date(), minIntervalMs = 3_600_000, log = console.log }) {
  if (!apiKey) return false;
  try {
    const at = await db.quotaAt('tavily');
    if (at && now.getTime() - Date.parse(at) < minIntervalMs) return false;
    const u = await tavilyUsage({ apiKey, fetchImpl });
    await db.setQuota('tavily', { quota_plan: u.plan, quota_used: u.used, quota_limit: u.limit, quota_at: now.toISOString() });
    return true;
  } catch (e) { log('[quota] Tavily 額度同步失敗', e.message); return false; }
}
