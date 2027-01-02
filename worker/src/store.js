// 資料存取：Worker 以 Supabase secret key（service role）讀寫 ca_* 資料表與 competitor-assets bucket
// 介面與 test/memory-store.js 相同，擷取邏輯不直接依賴 Supabase
import { createClient } from '@supabase/supabase-js';

export const BUCKET = 'competitor-assets';

// 暫時性錯誤重試（Storage 偶發 5xx，例如 Cloudflare 520）：4xx 不重試；間隔 1 秒、3 秒
export async function withRetry(fn, { waits = [1000, 3000], sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let i = 0; ; i++) {
    // Supabase 查詢物件只有 then、沒有 catch：先包成真正的 Promise
    const res = await Promise.resolve().then(fn).catch((error) => ({ error }));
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
    // 跨網站 Agent 快取：這次（含）以前最近一次的結果
    async lastProjectResult(projectId, agent, runNo) {
      const rows = ok(await sb.from('ca_results').select('run_no, data').eq('project_id', projectId).eq('agent', agent).is('site_id', null).gt('run_no', 0).lte('run_no', runNo).order('run_no', { ascending: false }).limit(1), 'last project result') || [];
      return rows[0] || null;
    },
    // Serper 每月上限：所有專案本月的價格搜尋次數（含同一次分析重跑前已用的次數）
    async serperUsedSince(since) {
      const rows = ok(await sb.from('ca_results').select('searches:data->serper->searches, carried:data->serper->carried').eq('agent', 'pricing').is('site_id', null).gte('created_at', since), 'serper usage') || [];
      return rows.reduce((n, r) => n + (Number(r.searches) || 0) + (Number(r.carried) || 0), 0);
    },
    // 市場口碑快取：最近一次市場洞察的 voc
    async lastVoc(projectId) {
      const rows = ok(await sb.from('ca_results').select('data').eq('project_id', projectId).eq('agent', 'market').is('site_id', null).gt('run_no', 0).order('run_no', { ascending: false }).limit(3), 'last voc') || [];
      return rows.map((r) => r.data?.voc).find((v) => v && v.fetchedAt) || null;
    },
    // 威脅偵測：各頁面最後擷取（或手動上傳）的時間
    async pageTimes(projectId) { return new Map((ok(await sb.from('ca_pages').select('id, crawled_at').eq('project_id', projectId), 'page times') || []).map((p) => [p.id, p.crawled_at])); },
    async pagesForAnalysis(projectId) {
      // 固定順序（深度 → 路徑 → 網址）：同樣的頁面每次組出相同的 AI 輸入，單站分析快取才比對得到
      return ok(await sb.from('ca_pages').select('id, site_id, url, path, title, category, depth, source, status, meta, style, shots, text_excerpt').eq('project_id', projectId).order('depth').order('path').order('url'), 'pages for analysis');
    },
    // 產業辨識：有完整 HTML 的頁面、有消費資料的產業（中類與合併類）
    async htmlPagesOf(projectId) { return ok(await sb.from('ca_pages').select('id, site_id, path, depth, status, html_path').eq('project_id', projectId).not('html_path', 'is', null), 'html pages'); },
    // 市場洞察：各確認產業的市場指標（mk_* RPC，以 service role 讀取；計算邏輯與前端「市場數據」頁相同）
    async marketMetrics(codes) {
      const names = ok(await sb.from('mk_industries').select('code, name').in('code', codes), 'industry names');
      const out = [];
      for (const code of codes) {
        const p = { p_industries: [code] };
        const [overview, byCity, seasonality] = await Promise.all([rpc('mk_overview', p), rpc('mk_by_city', p), rpc('mk_seasonality', p)]);
        out.push({ code, name: names.find((n) => n.code === code)?.name || code, overview, byCity, seasonality });
      }
      return out;
    },
    // 人口（戶政司）：全部年齡與 65 歲以上（mk_population，service role 讀取）；尚未同步時 hasData = false
    async marketPopulation() {
      const [all, old] = await Promise.all([rpc('mk_population', { p_county: null, p_age_from: 0, p_age_to: null }), rpc('mk_population', { p_county: null, p_age_from: 65, p_age_to: null })]);
      return all?.hasData ? { all, old } : null;
    },
    // 新進入者（稅籍設立日期）：mk_new_entrants（SQL 未執行時會丟出錯誤，呼叫端略過）
    async marketNewEntrants(codes) {
      const out = [];
      for (const code of codes) out.push({ code, ...(await rpc('mk_new_entrants', { p_industries: [code] })) });
      return out;
    },
    async industryCandidates() { return ok(await sb.from('mk_industries').select('code, name').eq('has_consumption', true).in('level', ['mid', 'group']).order('sort'), 'industry candidates'); },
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

    // ── 單站分析快取（ca_site_cache，見 src/cache.js） ──
    siteCache: {
      async get(origin, agent, model, fingerprint) {
        const rows = ok(await sb.from('ca_site_cache').select('id, data, page_paths, source_project, source_run, hits').eq('origin', origin).eq('agent', agent).eq('model', model).eq('fingerprint', fingerprint).gt('expires_at', new Date().toISOString()).limit(1), 'site cache get');
        return rows[0] || null;
      },
      async hit(id, hits) { ok(await sb.from('ca_site_cache').update({ hits: hits + 1, last_hit_at: new Date().toISOString() }).eq('id', id), 'site cache hit'); },
      async put(row) { ok(await sb.from('ca_site_cache').upsert(row, { onConflict: 'origin,agent,model,fingerprint' }), 'site cache put'); },
      async cleanup() { ok(await sb.from('ca_site_cache').delete().lt('expires_at', new Date().toISOString()), 'site cache cleanup'); },
    },
    async projectName(id) { const r = await sb.from('ca_projects').select('name').eq('id', id).maybeSingle(); return r.data?.name || null; },

    // ── 競品威脅分析（ti_*，見 src/threat/index.js） ──
    async functionHistory(projectId) { return ok(await sb.from('ca_results').select('run_no, site_id, data, created_at').eq('project_id', projectId).eq('agent', 'function').gte('run_no', 1).not('site_id', 'is', null).order('run_no'), 'function history'); },
    threat: {
      async lastRunNo(projectId) { const r = ok(await sb.from('ti_runs').select('run_no').eq('project_id', projectId).order('run_no', { ascending: false }).limit(1), 'ti last run'); return r[0]?.run_no || 0; },
      async createRun(row) { return ok(await sb.from('ti_runs').insert(row).select('id').single(), 'ti run').id; },
      async finishRun(id, patch) { ok(await sb.from('ti_runs').update(patch).eq('id', id), 'ti run finish'); },
      async sources() { return ok(await sb.from('ti_sources').select('key, tier').eq('enabled', true), 'ti sources'); },
      // 同一個 fingerprint 只保留一筆：更新狀態（潛在 → 已確認）與證據，保留第一次偵測時間
      async upsertEvents(projectId, rows) {
        if (rows.length) ok(await sb.from('ti_events').upsert(rows.map((r) => ({ ...r, project_id: projectId, updated_at: new Date().toISOString() })), { onConflict: 'project_id,fingerprint' }), 'ti events upsert');
        return ok(await sb.from('ti_events').select('*').eq('project_id', projectId).order('occurred_at', { ascending: false }).limit(1000), 'ti events');
      },
      async deleteStaleEvents(projectId, sourceKey, keep) {
        let q = sb.from('ti_events').delete().eq('project_id', projectId).eq('source_key', sourceKey);
        if (keep.length) q = q.not('fingerprint', 'in', `(${keep.map((f) => `"${f.replace(/"/g, '')}"`).join(',')})`);
        ok(await q, 'ti events cleanup');
      },
      async threatsOf(projectId) {
        const rows = ok(await sb.from('ti_threats').select('id, key, resolved_at').eq('project_id', projectId), 'ti threats');
        if (!rows.length) return [];
        const vs = ok(await sb.from('ti_threat_versions').select('threat_id, score, level, created_at').in('threat_id', rows.map((r) => r.id)).order('created_at', { ascending: false }), 'ti versions');
        return rows.map((r) => ({ ...r, latest: vs.find((v) => v.threat_id === r.id) || null }));
      },
      // 報告用：未解除的威脅與最新一期評估（分數、等級、影響說明、相關事件）
      async activeThreats(projectId) {
        const rows = ok(await sb.from('ti_threats').select('id, name, category, status, site_ids').eq('project_id', projectId).is('resolved_at', null), 'ti active threats');
        if (!rows.length) return [];
        const vs = ok(await sb.from('ti_threat_versions').select('threat_id, score, level, impact_text, strategy, event_ids, created_at').in('threat_id', rows.map((r) => r.id)).order('created_at', { ascending: false }), 'ti versions');
        return rows.map((r) => { const v = vs.find((x) => x.threat_id === r.id); return v ? { id: r.id, name: r.name, category: r.category, status: r.status, score: v.score, level: v.level, impactText: v.impact_text, strategy: v.strategy, eventIds: v.event_ids || [] } : null; }).filter(Boolean);
      },
      async eventsByIds(projectId, ids) {
        if (!ids.length) return [];
        return ok(await sb.from('ti_events').select('id, source_key, kind, title, status, occurred_at, evidence').eq('project_id', projectId).in('id', ids), 'ti events by ids');
      },
      async upsertThreat(row) { return ok(await sb.from('ti_threats').upsert(row, { onConflict: 'project_id,key' }).select('id').single(), 'ti threat').id; },
      async insertVersion(row) { ok(await sb.from('ti_threat_versions').insert(row), 'ti version'); },
      async resolveThreats(ids) { ok(await sb.from('ti_threats').update({ resolved_at: new Date().toISOString() }).in('id', ids), 'ti resolve'); },
    },

    // ── 市場情報新聞收集（mi_*，見 src/intel/news.js） ──
    intel: {
      enqueueDue: () => rpc('mi_worker_enqueue_due', {}),
      claim: (worker) => rpc('mi_worker_claim', { p_worker: worker }),
      touch: (id) => rpc('mi_worker_touch', { p_id: id }).catch(() => {}),
      finish: (id, status, p) => rpc('mi_worker_finish', { p_id: id, p_status: status, p }),
      usage: () => rpc('mi_worker_usage', {}),
      cleanup: () => rpc('mi_worker_cleanup', {}),
      async topic(id) { return ok(await sb.from('mi_topics').select('*').eq('id', id).maybeSingle(), 'mi_topics'); },
      async industryNames(codes) {
        if (!codes?.length) return [];
        const rows = ok(await sb.from('mk_industries').select('code, name').in('code', codes), 'mk_industries');
        return codes.map((c) => rows.find((r) => r.code === c)?.name).filter(Boolean);
      },
      // 每週綜合分析（./intel/digest.js）
      async digestItems(topicId, from) {
        const rank = { high: 0, medium: 1, low: 2 };
        const rows = ok(await sb.from('mi_items').select('id, title, fact, impact, category, region, domains, importance, last_seen').eq('topic_id', topicId).eq('hidden', false).gte('last_seen', from).order('last_seen', { ascending: false }).limit(80), 'mi_items digest');
        return rows.sort((a, b) => (rank[a.importance] ?? 3) - (rank[b.importance] ?? 3) || String(b.last_seen).localeCompare(String(a.last_seen)));
      },
      async seriesSince(keys, from) { return ok(await sb.from('mi_series').select('key, date, value').in('key', keys).gte('date', from).order('date').limit(2000), 'mi_series digest'); },
      async indicatorNames(keys) { return Object.fromEntries(ok(await sb.from('mi_indicators').select('key, name').in('key', keys), 'mi_indicators').map((r) => [r.key, r.name])); },
      async saveDigest(id, digest) { ok(await withRetry(() => sb.from('mi_topics').update({ digest, digest_at: digest.at }).eq('id', id)), 'mi_topics digest'); },
      async saveQueryTerms(id, v) { ok(await sb.from('mi_topics').update({ query_terms: v }).eq('id', id), 'mi_topics query_terms'); },
      async lastDoneAt(topicId) { const r = ok(await sb.from('mi_runs').select('finished_at').eq('topic_id', topicId).eq('status', 'done').order('finished_at', { ascending: false }).limit(1), 'mi_runs last'); return r[0]?.finished_at || null; },
      // 寫入文章並關聯到主題；回傳 { fresh: 待分析的文章, added: 這次新關聯數, duplicates }
      async upsertArticles(topicId, list) {
        const cols = 'id, url, domain, title, snippet, lang, published_at, content_hash, first_seen';
        const byUrl = list.length ? ok(await sb.from('mi_articles').select(cols).in('url', list.map((a) => a.url)), 'mi_articles url') : [];
        const byHash = list.length ? ok(await sb.from('mi_articles').select(cols).in('content_hash', [...new Set(list.map((a) => a.content_hash))]), 'mi_articles hash') : [];
        const known = new Map(); for (const a of [...byHash, ...byUrl]) { known.set(`u:${a.url}`, a); if (!known.has(`h:${a.content_hash}`)) known.set(`h:${a.content_hash}`, a); }
        const insert = []; const pick = []; let duplicates = 0; const seenHash = new Set();
        for (const a of list) {
          const hit = known.get(`u:${a.url}`) || known.get(`h:${a.content_hash}`);
          if (seenHash.has(a.content_hash)) { duplicates++; continue; }
          seenHash.add(a.content_hash);
          if (hit) { if (hit.url !== a.url) duplicates++; pick.push(hit); continue; }
          insert.push({ url: a.url, domain: a.domain, title: a.title, snippet: a.snippet, lang: a.lang, published_at: a.published_at, content_hash: a.content_hash, source: a.source });
        }
        if (insert.length) pick.push(...ok(await withRetry(() => sb.from('mi_articles').upsert(insert, { onConflict: 'url' }).select(cols)), 'mi_articles insert'));
        const links = !pick.length ? [] : ok(await withRetry(() => sb.from('mi_topic_articles').upsert(pick.map((a) => ({ topic_id: topicId, article_id: a.id })), { onConflict: 'topic_id,article_id', ignoreDuplicates: true }).select('article_id')), 'mi_topic_articles');
        // 待分析：這次新關聯的，加上之前留到下次（或分析失敗）的文章
        const pending = ok(await sb.from('mi_topic_articles').select('article_id').eq('topic_id', topicId).eq('status', 'new').order('added_at').limit(100), 'mi_topic_articles pending');
        const ids = pending.map((p) => p.article_id);
        const arts = ids.length ? ok(await sb.from('mi_articles').select(cols).in('id', ids), 'mi_articles pending') : [];
        const byId = new Map(arts.map((a) => [a.id, a]));
        return { fresh: ids.map((id) => byId.get(id)).filter(Boolean), added: links.length, duplicates };
      },
      async recentItems(topicId, n) {
        const items = ok(await sb.from('mi_items').select('id, title, category, region, ai_impact, article_ids, last_seen').eq('topic_id', topicId).eq('hidden', false).order('last_seen', { ascending: false, nullsFirst: false }).limit(n), 'mi_items recent');
        const ids = [...new Set(items.flatMap((i) => i.article_ids))];
        const arts = ids.length ? ok(await sb.from('mi_articles').select('id, domain, published_at, first_seen').in('id', ids), 'mi_articles of items') : [];
        const byId = new Map(arts.map((a) => [a.id, a]));
        return items.map((i) => ({ ...i, articles: i.article_ids.map((id) => byId.get(id)).filter(Boolean) }));
      },
      async saveAnalysis(topicId, { newItems, updates, irrelevant }) {
        const link = async (articleIds, patch) => { if (articleIds.length) ok(await sb.from('mi_topic_articles').update(patch).eq('topic_id', topicId).in('article_id', articleIds), 'mi_topic_articles update'); };
        if (newItems.length) {
          const rows = ok(await withRetry(() => sb.from('mi_items').insert(newItems.map((x) => x.row)).select('id')), 'mi_items insert');
          for (let i = 0; i < rows.length; i++) await link(newItems[i].articleIds, { status: 'relevant', item_id: rows[i].id });
        }
        for (const u of updates) {
          ok(await sb.from('mi_items').update({ ...u.patch, updated_at: new Date().toISOString() }).eq('id', u.id), 'mi_items update');
          await link(u.articleIds, { status: 'relevant', item_id: u.id });
        }
        await link(irrelevant, { status: 'irrelevant' });
      },
    },
    // ── 市場數據同步（mk_*，見 src/market.js） ──
    market: {
      enqueueDue: () => rpc('mk_worker_enqueue_due', {}),
      claim: (worker) => rpc('mk_worker_claim_sync', { p_worker: worker }),
      touch: (id) => rpc('mk_worker_touch_sync', { p_id: id }),
      finish: (id, status, { rows = null, latest = null, warning = null, error = null, detail = null } = {}) =>
        rpc('mk_worker_finish_sync', { p_id: id, p_status: status, p_rows: rows, p_latest: latest, p_warning: warning, p_error: error, p_detail: detail }),
      async upsert(table, rows, onConflict) { if (rows.length) ok(await withRetry(() => sb.from(table).upsert(rows, { onConflict })), `${table} upsert`); },
      async industries() { return ok(await sb.from('mk_industries').select('code, name, level, parent_code').in('level', ['mid', 'group']), 'mk_industries'); },
      async hasPopulation(month) { const r = await sb.from('mk_population').select('*', { count: 'exact', head: true }).eq('stat_month', month); ok(r, 'mk_population count'); return (r.count || 0) > 0; },
      // 市場情報指標：某個指標的最新日期（增量同步用）
      async seriesLatest(key, source) { let q = sb.from('mi_series').select('date').eq('key', key); if (source) q = q.eq('source', source); const r = ok(await q.order('date', { ascending: false }).limit(1), 'mi_series latest'); return r[0]?.date || null; },
      // 報關匯率：某指標、某來源已有的日期（判斷是否需要下載歷史檔）
      async seriesDates(key, source, from) {
        const out = new Set();
        for (let i = 0; ; i += 1000) { const r = ok(await sb.from('mi_series').select('date').eq('key', key).eq('source', source).gte('date', from).order('date').range(i, i + 999), 'mi_series dates'); r.forEach((x) => out.add(x.date)); if (r.length < 1000) return out; }
      },
      async count(table) { const r = await sb.from(table).select('*', { count: 'exact', head: true }); ok(r, `${table} count`); return r.count || 0; },
      async setHasConsumption(codes) {
        ok(await sb.from('mk_industries').update({ has_consumption: true }).in('code', codes), 'has_consumption on');
        ok(await sb.from('mk_industries').update({ has_consumption: false }).in('level', ['mid', 'group']).not('code', 'in', `(${codes.map((c) => `"${c}"`).join(',')})`), 'has_consumption off');
      },
      // 新進入者（設立月份）：寫入本次快照後，刪除舊快照的資料列（整批覆蓋）
      async replaceSetups(rows, statDate, touch) {
        for (let i = 0; i < rows.length; i += 1000) { ok(await withRetry(() => sb.from('mk_business_setups').upsert(rows.slice(i, i + 1000), { onConflict: 'industry_code,city_name,setup_month' })), 'mk_business_setups upsert'); await touch?.(); }
        ok(await sb.from('mk_business_setups').delete().lt('stat_date', statDate), 'mk_business_setups cleanup');
      },
      // 上一次快照的營業中家數合計（用於檢查資料是否異常縮水）
      async latestBusinessTotal() {
        const last = ok(await sb.from('mk_business_counts').select('stat_date').order('stat_date', { ascending: false }).limit(1), 'latest snapshot');
        if (!last.length) return 0;
        let total = 0;
        for (let from = 0; ; from += 1000) {
          const rows = ok(await sb.from('mk_business_counts').select('businesses').eq('stat_date', last[0].stat_date).range(from, from + 999), 'snapshot rows');
          total += rows.reduce((s, r) => s + r.businesses, 0);
          if (rows.length < 1000) return total;
        }
      },
    },
    // ── AI 深度研究（mi_research，見 src/research.js；migration 20270121090000_market_research.sql） ──
    research: {
      claim: (worker) => rpc('mi_research_claim', { p_worker: worker }),
      async update(id, patch) { ok(await withRetry(() => sb.from('mi_research').update(patch).eq('id', id)), 'mi_research update'); },
      async cancelRequested(id) { const r = ok(await sb.from('mi_research').select('cancel_requested').eq('id', id).limit(1), 'mi_research cancel'); return !!r[0]?.cancel_requested; },
      recordCost: (id) => rpc('mi_research_record_cost', { p_id: id }),
    },
    // ── 平台費用：服務商官方額度（src/quota.js；欄位見 migration 20270119090000_cost_api_status.sql） ──
    costs: {
      async quotaAt(id) { const r = ok(await sb.from('cost_services').select('quota_at').eq('id', id).limit(1), 'cost_services quota'); return r[0]?.quota_at || null; },
      async setQuota(id, row) { ok(await sb.from('cost_services').update(row).eq('id', id), 'cost_services quota update'); },
    },
  };
}
