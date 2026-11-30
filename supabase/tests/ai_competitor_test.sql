-- 競品分析 SQL 測試：在空的 Postgres 依序執行
--   supabase/tests/forms_center_stub.sql、本檔開頭的補充環境、migrations/20261203090000_ai_competitor.sql 之後的測試
-- 例：psql -d test -f supabase/tests/forms_center_stub.sql -f supabase/tests/ai_competitor_test.sql
--     （本檔會 \i 載入 migration）最後輸出 ALL TESTS PASSED。
\set ON_ERROR_STOP 1
-- 補充環境：service_role、app_settings、系統管理員權限
do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$;
grant usage on schema public to service_role;
create table if not exists public.app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now(), updated_by uuid);
insert into public.permissions (key, "group", label) values ('system.permissions', '系統', '權限管理') on conflict do nothing;
insert into public.role_permissions values ('admin', 'system.permissions') on conflict do nothing;
\ir ../migrations/20261203090000_ai_competitor.sql

set role authenticated;
create temp table t_ctx (k text primary key, v jsonb);
create or replace function pg_temp.expect_error(p_sql text, p_code text) returns text language plpgsql as $$
declare st text; msg text;
begin
  execute p_sql;
  raise exception 'EXPECTED ERROR % BUT SUCCEEDED: %', p_code, p_sql;
exception when others then
  get stacked diagnostics st = returned_sqlstate, msg = message_text;
  if st = 'P0001' and msg like 'EXPECTED ERROR%' then raise; end if;
  if st <> p_code then raise exception 'expected % got % (%): %', p_code, st, msg, p_sql; end if;
  return msg;
end $$;
create or replace function pg_temp.as_user(n int) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000' || n, false) $$;
create or replace function pg_temp.ok(c boolean, label text) returns void language plpgsql as $$ begin if not coalesce(c, false) then raise exception 'FAILED: %', label; end if; end $$;

-- 權限：manager / viewer 沒有權限；未登入
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.expect_error($$select public.ca_list()$$, 'PT401');
select pg_temp.as_user(2);
select pg_temp.expect_error($$select public.ca_list()$$, 'PT403');
select pg_temp.as_user(1);
select pg_temp.ok(public.ca_list() = '[]'::jsonb, 'empty list');

-- 設定
select pg_temp.ok((public.ca_config()->'ai'->>'enabled')::boolean = false, 'ai disabled before worker');
select pg_temp.ok(public.ca_config()->'ai'->>'reason' like 'Worker 尚未部署%', 'ai reason');
select pg_temp.ok((public.ca_config()->>'canConfigure')::boolean, 'admin can configure');
select pg_temp.expect_error($$select public.ca_save_config('{"maxPages":15,"maxDepth":3,"budgetUsd":2,"retentionDays":90}')$$, 'PT422');
select pg_temp.expect_error($$select public.ca_save_config('{"maxPages":20,"maxDepth":3,"budgetUsd":2,"retentionDays":45}')$$, 'PT422');
select pg_temp.ok(public.ca_save_config('{"maxPages":30,"maxDepth":2,"budgetUsd":3,"retentionDays":60}')->'defaults'->>'maxPages' = '30', 'save config');

-- 建立：驗證
\set S '{"maxPages":10,"maxDepth":3,"devices":["desktop","mobile"],"focus":["uiux","design"],"exclude":"/blog","budgetUsd":2}'
select pg_temp.expect_error($$select public.ca_create('{"name":" ","urls":[],"settings":{}}')$$, 'PT422');
select pg_temp.expect_error($$select public.ca_create('{"name":"x","urls":[{"url":"https://a.example"},{"url":"https://b.example"}],"settings":{}}')$$, 'PT422');
select pg_temp.expect_error(format($$select public.ca_create('{"name":"x","urls":[{"url":"https://a.example"},{"url":"notaurl"},{"url":"https://c.example"}],"settings":%s}')$$, :'S'), 'PT422');
select pg_temp.expect_error(format($$select public.ca_create('{"name":"x","urls":[{"url":"https://www.a.example"},{"url":"https://a.example/x"},{"url":"https://c.example"}],"settings":%s}')$$, :'S'), 'PT422');
select pg_temp.expect_error(format($$select public.ca_create('{"name":"x","urls":[{"url":"https://a.example"},{"url":"http://192.168.1.10"},{"url":"https://c.example"}],"settings":%s}')$$, :'S'), 'PT422');
select pg_temp.expect_error(format($$select public.ca_create('{"name":"x","urls":[{"url":"https://a.example","isOwn":true},{"url":"https://b.example","isOwn":true},{"url":"https://c.example"}],"settings":%s}')$$, :'S'), 'PT422');
select pg_temp.expect_error($$select public.ca_create('{"name":"x","urls":[{"url":"https://a.example"},{"url":"https://b.example"},{"url":"https://c.example"}],"settings":{"maxPages":10,"maxDepth":3,"devices":[],"focus":["uiux"],"budgetUsd":2}}')$$, 'PT422');
select pg_temp.expect_error($$select public.ca_create('{"name":"x","urls":[{"url":"https://a.example"},{"url":"https://b.example"},{"url":"https://c.example"}],"settings":{"maxPages":10,"maxDepth":3,"devices":["desktop"],"focus":["uiux"],"budgetUsd":2,"exclude":"blog"}}')$$, 'PT422');
-- 錯誤明細：重複網站指出第幾個
do $$ declare st text; d text; begin
  perform public.ca_create('{"name":"x","urls":[{"url":"https://www.a.example"},{"url":"https://a.example/x"},{"url":"https://c.example"}],"settings":{"maxPages":10,"maxDepth":3,"devices":["desktop"],"focus":["uiux"],"budgetUsd":2}}');
exception when others then get stacked diagnostics d = pg_exception_detail;
  if (d::jsonb->'errors'->'urls'->>1) <> '與第 1 個網址是同一個網站' or (d::jsonb->'errors'->'urls'->0) <> 'null'::jsonb then raise exception 'bad detail %', d; end if;
end $$;

insert into t_ctx select 'p', public.ca_create(format('{"name":"競品 A","description":"測試","urls":[{"url":"https://www.alpha.example","name":"Alpha","isOwn":true},{"url":"https://beta.example/"},{"url":"https://gamma.example"}],"settings":%s}', :'S')::jsonb);
select pg_temp.ok((select v->>'status' from t_ctx where k = 'p') = 'draft', 'created draft');
select pg_temp.ok(jsonb_array_length((select v->'sites' from t_ctx where k = 'p')) = 3, '3 sites');
select pg_temp.ok((select v->'sites'->1->>'name' from t_ctx where k = 'p') = 'beta.example', 'default name = host');
select pg_temp.ok((select v->'sites'->0->>'origin' from t_ctx where k = 'p') = 'https://www.alpha.example', 'origin');
\set PID '(select (v->>''id'')::uuid from t_ctx where k = ''p'')'

-- 更新範圍
select pg_temp.ok(public.ca_update(:PID, '{"settings":{"maxPages":20}}') is not null, 'update settings');
reset role;
select pg_temp.ok((select (settings->>'maxPages')::int = 20 and settings->'focus' ? 'design' from public.ca_projects where id = :PID), 'settings merged');
set role authenticated;
select pg_temp.expect_error(format($$select public.ca_update('%s', '{"settings":{"maxDepth":9}}')$$, :PID), 'PT422');

-- 尚未擷取不能分析
select pg_temp.expect_error(format($$select public.ca_start_analysis('%s')$$, :PID), 'PT409');

-- 啟動擷取 → 3 個任務
select pg_temp.ok((public.ca_start_crawl(:PID)->>'dispatch')::boolean, 'start crawl');
select pg_temp.expect_error(format($$select public.ca_start_crawl('%s')$$, :PID), 'PT409');
select pg_temp.expect_error(format($$select public.ca_delete('%s')$$, :PID), 'PT409');
select pg_temp.ok((public.ca_get(:PID)->>'queued')::boolean, 'queued flag');

-- 使用者不能呼叫 Worker 函式
select pg_temp.expect_error($$select public.ca_worker_claim('x')$$, '42501');
select pg_temp.expect_error($$select public.ca_worker_heartbeat('{}')$$, '42501');
-- 也不能直接讀資料表
select pg_temp.expect_error($$select * from public.ca_pages$$, '42501');

-- Worker：領取並寫入頁面
set role service_role;
reset role; -- 測試中以 superuser 模擬 service role 寫入資料表（正式環境 service_role 有表格權限）
create temp table t_job as select public.ca_worker_claim('w1') j;
select pg_temp.ok((select j->>'kind' from t_job) = 'crawl', 'claimed crawl');
select pg_temp.ok((select status from public.ca_sites where id = (select (j->>'site_id')::uuid from t_job)) = 'crawling', 'site crawling');
insert into public.ca_pages (site_id, project_id, url, path, title, category, status, http_status, meta, shots)
select (j->>'site_id')::uuid, (j->>'project_id')::uuid, 'https://www.alpha.example/', '/', '首頁', 'home', 'done', 200, '{"textLength":1200,"links":20,"images":5,"forms":0}', '{"desktop":"p/d.webp","mobile":"p/m.webp"}' from t_job;
insert into public.ca_pages (site_id, project_id, url, path, status, http_status, error)
select (j->>'site_id')::uuid, (j->>'project_id')::uuid, 'https://www.alpha.example/old', '/old', 'failed', 404, '頁面不存在（404）' from t_job;
select pg_temp.ok(public.ca_worker_touch((select (j->>'id')::uuid from t_job)) = false, 'touch not cancelled');
select public.ca_worker_finish((select (j->>'id')::uuid from t_job), 'done');
select pg_temp.ok((select status = 'partial' and pages_done = 1 and pages_failed = 1 from public.ca_sites where id = (select (j->>'site_id')::uuid from t_job)), 'site partial');
-- 第二個網站：整站失敗
create temp table t_job2 as select public.ca_worker_claim('w1') j;
select public.ca_worker_finish((select (j->>'id')::uuid from t_job2), 'failed', '網站啟用防機器人驗證，已停止擷取');
select pg_temp.ok((select status = 'failed' and error like '網站啟用防機器人%' from public.ca_sites where id = (select (j->>'site_id')::uuid from t_job2)), 'site failed');
select pg_temp.ok((select status from public.ca_projects where id = :PID) = 'crawling', 'still crawling');
-- 第三個：逾時後重新排隊，超過次數失敗
create temp table t_job3 as select public.ca_worker_claim('w1') j;
update public.ca_jobs set heartbeat_at = now() - interval '20 minutes' where id = (select (j->>'id')::uuid from t_job3);
select pg_temp.ok((public.ca_worker_claim('w2')->>'id') = (select j->>'id' from t_job3), 'stale job requeued and reclaimed');
update public.ca_jobs set heartbeat_at = now() - interval '20 minutes' where id = (select (j->>'id')::uuid from t_job3);
select pg_temp.ok(public.ca_worker_claim('w3') is null, 'no more jobs');
select pg_temp.ok((select status from public.ca_jobs where id = (select (j->>'id')::uuid from t_job3)) = 'failed', 'stale job failed after max attempts');
-- 失敗的任務由 Worker 收尾時更新網站（模擬：逾時後由下一次 claim 標記失敗，網站仍需 finish 才結束）
select public.ca_worker_finish((select (j->>'id')::uuid from t_job3), 'failed', 'Worker 逾時沒有回應');
select pg_temp.ok((select status from public.ca_projects where id = :PID) = 'partial', 'project partial');

-- 使用者讀取頁面
set role authenticated;
select pg_temp.ok(jsonb_array_length(public.ca_pages(:PID)) = 2, '2 pages');
select pg_temp.ok((public.ca_pages(:PID)->0->'shots') = '["desktop", "mobile"]'::jsonb, 'shots keys');
select pg_temp.ok(not (public.ca_pages(:PID)->0 ? 'text_excerpt'), 'no excerpt in list');

-- AI 尚未啟用 → 409 AI_DISABLED
do $$ declare st text; h text; begin
  perform public.ca_start_analysis((select (v->>'id')::uuid from t_ctx where k = 'p'));
exception when others then get stacked diagnostics st = returned_sqlstate, h = pg_exception_hint;
  if st <> 'PT409' or h <> 'AI_DISABLED' then raise exception 'expected AI_DISABLED got % %', st, h; end if;
end $$;

-- Worker 回報有 OpenAI Key 後可以分析
reset role;
select public.ca_worker_heartbeat('{"version":"0.1.0","hasOpenAI":true,"models":{"fast":"gpt-5-mini","strong":"gpt-5.5"}}');
set role authenticated;
select pg_temp.ok((public.ca_config()->'ai'->>'enabled')::boolean, 'ai enabled');
select pg_temp.ok((public.ca_start_analysis(:PID)->>'runNo')::int = 1, 'analysis run 1');
select pg_temp.ok((select v from (select public.ca_get(:PID) v) x)->>'status' = 'analyzing', 'analyzing');
-- 取消分析 → 回到 crawled（沒有報告）
select pg_temp.ok(public.ca_cancel(:PID)->>'status' = 'crawled', 'cancel analysis');
reset role;
select pg_temp.ok((select status from public.ca_jobs where project_id = :PID and kind = 'analyze') = 'cancelled', 'analyze job cancelled');

-- Worker 寫入結果與報告
insert into public.ca_results (project_id, run_no, agent, site_id, data) select :PID, 1, 'uiux', id, '{"scores":{"cta":60}}' from public.ca_sites where project_id = :PID and sort = 0;
insert into public.ca_results (project_id, run_no, agent, data) values (:PID, 1, 'compare', '{"summary":"x"}');
insert into public.ca_reports (project_id, run_no, summary, cost_usd, site_count, finding_count) values (:PID, 1, '摘要', 0.42, 3, 7);
set role authenticated;
select pg_temp.ok(public.ca_results(:PID)->'agents'->'compare'->'project'->>'summary' = 'x', 'project-level result');
select pg_temp.ok(jsonb_typeof(public.ca_results(:PID)->'agents'->'uiux') = 'object', 'site-level result');
select pg_temp.ok((public.ca_results(:PID)->'report'->>'costUsd')::numeric = 0.42, 'report');
select pg_temp.ok(jsonb_array_length(public.ca_history(:PID)) = 1, 'history');
select pg_temp.ok((public.ca_request_pdf(:PID)->>'queued')::boolean, 'pdf queued');
select pg_temp.ok((public.ca_request_pdf(:PID)->>'queued')::boolean, 'pdf queued twice ok');
reset role;
select pg_temp.ok((select count(*) from public.ca_jobs where project_id = :PID and kind = 'report_pdf') = 1, 'pdf job not duplicated');
set role authenticated;

-- 重新擷取失敗：只排有失敗的網站
select pg_temp.ok((public.ca_start_crawl(:PID, true)->>'dispatch')::boolean, 'retry failed');
reset role;
select pg_temp.ok((select count(*) from public.ca_jobs where project_id = :PID and kind = 'crawl' and status = 'queued') = 3, 'retry all 3 sites (partial/failed/failed)');
select pg_temp.ok((select count(*) from public.ca_pages where project_id = :PID) = 2, 'retry keeps pages');
set role authenticated;
select pg_temp.ok(public.ca_cancel(:PID)->>'status' = 'cancelled', 'cancel crawl');

-- 刪除
select pg_temp.ok((public.ca_delete(:PID)->>'ok')::boolean, 'delete');
select pg_temp.expect_error(format($$select public.ca_get('%s')$$, :PID), 'PT404');
reset role;
select pg_temp.ok((select count(*) from public.ca_storage_cleanup where prefix like '%/') >= 1, 'cleanup queued');
select pg_temp.ok((select count(*) from public.ca_sites) = 0 and (select count(*) from public.ca_pages) = 0 and (select count(*) from public.ca_jobs) = 0, 'cascade');

-- 函式權限：authenticated 只能執行公開 RPC
select pg_temp.ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname like 'ca\_%' and has_function_privilege('authenticated', p.oid, 'execute')) = 14, 'exactly 14 rpc for authenticated');
select pg_temp.ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname like 'ca\_%' and has_function_privilege('anon', p.oid, 'execute')) = 0, 'none for anon');
select 'ALL TESTS PASSED';
