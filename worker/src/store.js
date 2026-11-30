// 資料存取：Worker 以 Supabase secret key（service role）讀寫 ca_* 資料表與 competitor-assets bucket
// 介面與 test/memory-store.js 相同，擷取邏輯不直接依賴 Supabase
import { createClient } from '@supabase/supabase-js';

export const BUCKET = 'competitor-assets';

export function createSupabaseStore({ url, key }) {
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const ok = (res, what) => { if (res.error) throw new Error(`${what}：${res.error.message}`); return res.data; };
  const rpc = async (fn, args) => ok(await sb.rpc(fn, args), fn);

  return {
    heartbeat: (info) => rpc('ca_worker_heartbeat', { p: info }),
    claim: (worker) => rpc('ca_worker_claim', { p_worker: worker }),
    touch: async (jobId) => !!(await rpc('ca_worker_touch', { p_job: jobId })),
    finish: (jobId, status, error = null) => rpc('ca_worker_finish', { p_job: jobId, p_status: status, p_error: error }),
    siteCounts: (siteId) => rpc('ca_worker_site_counts', { p_site: siteId }),

    async getConfig() {
      const rows = ok(await sb.from('app_settings').select('value').eq('key', 'ca_config'), 'ca_config');
      return rows[0]?.value || {};
    },
    async getProject(id) { return ok(await sb.from('ca_projects').select('*').eq('id', id).single(), 'project'); },
    async getSite(id) { return ok(await sb.from('ca_sites').select('*').eq('id', id).single(), 'site'); },
    async updateSite(id, patch) { ok(await sb.from('ca_sites').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id), 'site update'); },
    async listPages(siteId) { return ok(await sb.from('ca_pages').select('id, url, status').eq('site_id', siteId), 'pages'); },
    async upsertPage(row) { ok(await sb.from('ca_pages').upsert(row, { onConflict: 'site_id,url' }), 'page upsert'); },
    async upload(path, body, contentType) {
      ok(await sb.storage.from(BUCKET).upload(path, body, { contentType, upsert: true, cacheControl: '3600' }), `upload ${path}`);
      return path;
    },

    // ── 清理 ──
    async cleanupPrefixes() { return ok(await sb.from('ca_storage_cleanup').select('prefix').order('created_at').limit(20), 'cleanup list'); },
    async doneCleanup(prefix) { ok(await sb.from('ca_storage_cleanup').delete().eq('prefix', prefix), 'cleanup delete'); },
    // 遞迴列出 prefix 下的檔案並刪除（Storage API 一次最多 1000 筆）
    async removePrefix(prefix, keep = () => false) {
      let removed = 0;
      const walk = async (dir) => {
        for (let offset = 0; ; offset += 1000) {
          const items = ok(await sb.storage.from(BUCKET).list(dir.replace(/\/$/, ''), { limit: 1000, offset }), `list ${dir}`);
          if (!items.length) break;
          const files = [];
          for (const it of items) {
            const p = `${dir.replace(/\/$/, '')}/${it.name}`;
            if (it.id === null) await walk(`${p}/`); else if (!keep(p)) files.push(p);
          }
          if (files.length) { ok(await sb.storage.from(BUCKET).remove(files), 'remove'); removed += files.length; }
          if (items.length < 1000) break;
        }
      };
      await walk(prefix);
      return removed;
    },
    async keptPaths(projectId) {
      const rows = ok(await sb.from('ca_pages').select('shots, html_path').eq('project_id', projectId), 'kept');
      return new Set(rows.flatMap((r) => [...Object.values(r.shots || {}), r.html_path].filter(Boolean)));
    },
    // 超過保留天數的截圖與 HTML：刪檔並清空欄位（分析結果與報告保留）
    async expiredPages(days, limit = 200) {
      const before = new Date(Date.now() - days * 864e5).toISOString();
      return ok(await sb.from('ca_pages').select('id, shots, html_path').lt('crawled_at', before).neq('shots', {}).limit(limit), 'expired');
    },
    async clearShots(ids) { ok(await sb.from('ca_pages').update({ shots: {}, html_path: null }).in('id', ids), 'clear shots'); },
    async removeFiles(paths) { if (paths.length) ok(await sb.storage.from(BUCKET).remove(paths), 'remove files'); },
  };
}
