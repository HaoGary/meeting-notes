// 資料存取：Worker 以 Supabase secret key（service role）讀寫 ca_* 資料表與 competitor-assets bucket
// 介面與 test/memory-store.js 相同，擷取邏輯不直接依賴 Supabase
import { createClient } from '@supabase/supabase-js';

export const BUCKET = 'competitor-assets';

// 暫時性錯誤重試（Storage 偶發 5xx，例如 Cloudflare 520）：4xx 不重試；間隔 1 秒、3 秒
export async function withRetry(fn, { waits = [1000, 3000], sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let i = 0; ; i++) {
    const res = await fn().catch((error) => ({ error }));
    const code = Number(res?.error?.statusCode || res?.error?.status || 0);
    if (!res?.error || (code >= 400 && code < 500) || i >= waits.length) return res;
    await sleep(waits[i]);
  }
}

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
    async deletePages(ids) { if (ids.length) ok(await sb.from('ca_pages').delete().in('id', ids), 'delete pages'); },
    async listPages(siteId) { return ok(await sb.from('ca_pages').select('id, url, status, category').eq('site_id', siteId).neq('source', 'manual'), 'pages'); }, // 手動上傳的截圖不參與擷取
    async upsertPage(row) { ok(await sb.from('ca_pages').upsert(row, { onConflict: 'id' }), 'page upsert'); }, // id 以網址鍵（去 www）對應既有頁面
    async upload(path, body, contentType) {
      const res = await withRetry(() => sb.storage.from(BUCKET).upload(path, body, { contentType, upsert: true, cacheControl: '3600' }));
      if (res.error) throw new Error(`upload ${path}：${res.error.message || res.error.statusCode || '暫時性錯誤'}`);
      return path;
    },

    // ── AI 分析 ──
    async pagesForAnalysis(projectId) {
      return ok(await sb.from('ca_pages').select('id, site_id, url, path, title, category, depth, source, status, meta, style, shots, text_excerpt').eq('project_id', projectId), 'pages for analysis');
    },
    async sitesOf(projectId) { return ok(await sb.from('ca_sites').select('*').eq('project_id', projectId).order('sort'), 'sites'); },
    async download(path) {
      const { data, error } = await sb.storage.from(BUCKET).download(path);
      if (error) throw new Error(`下載 ${path} 失敗：${error.message}`);
      return Buffer.from(await data.arrayBuffer());
    },
    async createAgentRun(row) { return ok(await sb.from('ca_agent_runs').insert(row).select('id').single(), 'agent run').id; },
    async updateAgentRun(id, patch) { ok(await sb.from('ca_agent_runs').update(patch).eq('id', id), 'agent run update'); },
    // 同一次分析、同一個 Agent、同一個網站只保留一筆結果（唯一索引含 coalesce，無法用 upsert）
    async saveResult(row) {
      let q = sb.from('ca_results').delete().eq('project_id', row.project_id).eq('run_no', row.run_no).eq('agent', row.agent);
      q = row.site_id ? q.eq('site_id', row.site_id) : q.is('site_id', null);
      ok(await q, 'result delete');
      ok(await sb.from('ca_results').insert(row), 'result insert');
    },
    async resultsOf(projectId, runNo) { return ok(await sb.from('ca_results').select('agent, site_id, data').eq('project_id', projectId).eq('run_no', runNo), 'results'); },
    async runsOf(projectId, runNo) { return ok(await sb.from('ca_agent_runs').select('id, agent, site_id, status, cost_usd').eq('project_id', projectId).eq('run_no', runNo), 'agent runs'); },
    async saveReport(row) { ok(await sb.from('ca_reports').upsert(row, { onConflict: 'project_id,run_no' }), 'report'); },
    async getReport(projectId, runNo) { return ok(await sb.from('ca_reports').select('*').eq('project_id', projectId).eq('run_no', runNo).maybeSingle(), 'report'); },
    async setReportPdf(projectId, runNo, path) { ok(await sb.from('ca_reports').update({ pdf_path: path }).eq('project_id', projectId).eq('run_no', runNo), 'report pdf'); },
    async clearRun(projectId, runNo) {
      ok(await sb.from('ca_results').delete().eq('project_id', projectId).eq('run_no', runNo), 'clear results');
      ok(await sb.from('ca_agent_runs').delete().eq('project_id', projectId).eq('run_no', runNo).eq('cost_usd', 0), 'clear runs');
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
      return ok(await sb.from('ca_pages').select('id, shots, html_path').lt('crawled_at', before).neq('shots', '{}').limit(limit), 'expired');
    },
    async clearShots(ids) { ok(await sb.from('ca_pages').update({ shots: {}, html_path: null }).in('id', ids), 'clear shots'); },
    async removeFiles(paths) { if (paths.length) ok(await sb.storage.from(BUCKET).remove(paths), 'remove files'); },
  };
}
