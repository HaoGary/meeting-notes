-- 競品威脅分析 P0 SQL 測試：
--   psql -d test -f supabase/tests/forms_center_stub.sql -f supabase/tests/threat_intel_test.sql
\set ON_ERROR_STOP 1
do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$;
grant usage on schema public to service_role;
alter role service_role bypassrls;
create table if not exists public.app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now(), updated_by uuid);
\ir ../migrations/20261201090000_platform_costs.sql
\ir ../migrations/20261203090000_ai_competitor.sql
\ir ../migrations/20261205090000_ai_competitor_agents.sql
\ir ../migrations/20261206090000_ai_competitor_cost_log.sql
\ir ../migrations/20261207090000_ai_competitor_budget_perm.sql
\ir ../migrations/20261211090000_ai_competitor_p0.sql
\ir ../migrations/20261212090000_ai_competitor_manual_shots.sql
\ir ../migrations/20261213090000_ai_competitor_shots.sql
\ir ../migrations/20261214090000_ai_competitor_interact.sql
\ir ../migrations/20261215090000_ai_competitor_finish_run.sql
\ir ../migrations/20261219090000_site_cache.sql
\ir ../migrations/20261220090000_threat_intel.sql
\ir ../migrations/20261222090000_threat_news.sql
create or replace function pg_temp.expect_error(p_sql text, p_code text) returns text language plpgsql as $$
declare st text; msg text;
begin
  execute p_sql; raise exception 'EXPECTED ERROR % BUT SUCCEEDED: %', p_code, p_sql;
exception when others then
  get stacked diagnostics st = returned_sqlstate, msg = message_text;
  if st = 'P0001' and msg like 'EXPECTED ERROR%' then raise; end if;
  if st <> p_code then raise exception 'expected % got % (%): %', p_code, st, msg, p_sql; end if;
  return msg;
end $$;
create or replace function pg_temp.as_user(n int) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000' || n, false) $$;
create or replace function pg_temp.ok(c boolean, label text) returns void language plpgsql as $$ begin if not coalesce(c, false) then raise exception 'FAILED: %', label; end if; end $$;

-- 0. Agent 類型：threat 可寫入，既有類型仍可寫入
insert into public.ca_projects (id, name, settings, status, run_no) values ('11111111-1111-1111-1111-111111111111', '威脅', '{"budgetUsd":2}', 'completed', 1);
insert into public.ca_sites (id, project_id, name, url, origin, pages_done, status) values ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111', 'A', 'https://a.example/', 'https://a.example', 2, 'done');
insert into public.ca_agent_runs (project_id, run_no, agent, status) values ('11111111-1111-1111-1111-111111111111', 1, 'threat', 'done'), ('11111111-1111-1111-1111-111111111111', 1, 'market', 'done');
select pg_temp.expect_error($$insert into public.ca_agent_runs (project_id, run_no, agent, status) values ('11111111-1111-1111-1111-111111111111', 1, 'bogus', 'done')$$, '23514');
select pg_temp.ok((select count(*) = 4 from public.ti_sources where enabled), '預設 4 個來源（含新聞）');
select pg_temp.ok((select tier = 3 and kind = 'search' from public.ti_sources where key = 'tavily_news'), '新聞來源等級 3');
insert into public.ca_agent_runs (project_id, run_no, agent, status) values ('11111111-1111-1111-1111-111111111111', 1, 'news', 'done');

-- 1. 資料表：前端不能直接讀寫；Worker 可寫入；檢查條件
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.expect_error($$select * from public.ti_threats$$, '42501');
select pg_temp.expect_error($$select * from public.ti_events$$, '42501');
select pg_temp.expect_error($$insert into public.ti_sources (key, name, kind, tier) values ('x1', 'x', 'gov', 3)$$, '42501');
reset role;
set role service_role;
insert into public.ti_runs (id, project_id, run_no, analysis_run_no, status, finished_at, event_count, threat_count, new_count, news_queries)
  values ('33333333-3333-3333-3333-333333333331', '11111111-1111-1111-1111-111111111111', 1, 1, 'done', now() - interval '1 day', 1, 1, 1, 3),
         ('33333333-3333-3333-3333-333333333332', '11111111-1111-1111-1111-111111111111', 2, 1, 'done', now(), 1, 1, 0, 0);
insert into public.ti_events (id, project_id, site_id, source_key, kind, subject, title, before_value, after_value, occurred_at, occurred_from, date_estimated, status, evidence, fingerprint)
  values ('44444444-4444-4444-4444-444444444444', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', 'run_diff', 'feature_added', '線上付款', 'A 新增線上付款', 'not_found', 'yes', '2026-12-10', '2026-12-01', true, 'confirmed', '[{"type":"page","path":"/pay"}]', 'f1');
select pg_temp.expect_error($$insert into public.ti_events (project_id, source_key, kind, title, fingerprint) values ('11111111-1111-1111-1111-111111111111', 'run_diff', 'feature_added', 'dup', 'f1')$$, '23505');
select pg_temp.expect_error($$insert into public.ti_events (project_id, source_key, kind, title, fingerprint) values ('11111111-1111-1111-1111-111111111111', 'nope', 'feature_added', 'x', 'f2')$$, '23503');
select pg_temp.expect_error($$insert into public.ti_events (project_id, source_key, kind, title, fingerprint) values ('11111111-1111-1111-1111-111111111111', 'run_diff', 'bogus', 'x', 'f3')$$, '23514');
insert into public.ti_events (project_id, source_key, kind, title, fingerprint, status) values ('11111111-1111-1111-1111-111111111111', 'tavily_news', 'promotion', '雄獅推出早鳥優惠', 'news:abc', 'potential');
select pg_temp.expect_error($$update public.ti_runs set news_queries = -1 where run_no = 1$$, '23514');
insert into public.ti_threats (id, project_id, key, name, category, force, status, site_ids, latest_event_at)
  values ('55555555-5555-5555-5555-555555555555', '11111111-1111-1111-1111-111111111111', 'feature:線上付款', '競品新增線上付款', 'new_feature', 'rivalry', 'confirmed', array['22222222-2222-2222-2222-222222222222']::uuid[], '2026-12-10');
select pg_temp.expect_error($$insert into public.ti_threats (project_id, key, name, category, force, status) values ('11111111-1111-1111-1111-111111111111', 'k2', 'x', 'bogus', 'rivalry', 'confirmed')$$, '23514');
insert into public.ti_threat_versions (threat_id, run_id, likelihood, impact, credibility, score, level, change, event_ids)
  values ('55555555-5555-5555-5555-555555555555', '33333333-3333-3333-3333-333333333331', 3, 3, 5, 9, 'medium', 'new', array['44444444-4444-4444-4444-444444444444']::uuid[]),
         ('55555555-5555-5555-5555-555555555555', '33333333-3333-3333-3333-333333333332', 5, 4, 5, 20, 'high', 'upgraded', array['44444444-4444-4444-4444-444444444444']::uuid[]);
select pg_temp.expect_error($$insert into public.ti_threat_versions (threat_id, run_id, likelihood, impact, credibility, score, level) values ('55555555-5555-5555-5555-555555555555', '33333333-3333-3333-3333-333333333331', 6, 1, 1, 6, 'low')$$, '23514');
reset role;

-- 2. 讀取 RPC：有「檢視競品分析」權限才能讀；最新一期評估＋上一期分數；事件與證據
set role authenticated;
select pg_temp.as_user(1);
do $$ declare r jsonb := public.ca_threats('11111111-1111-1111-1111-111111111111'); t jsonb := r->'threats'->0; begin
  perform pg_temp.ok((r->'run'->>'runNo')::int = 2, 'run ' || (r->'run')::text);
  perform pg_temp.ok(jsonb_array_length(r->'threats') = 1 and t->>'level' = 'high' and (t->>'score')::int = 20 and t->>'change' = 'upgraded', 'threat ' || t::text);
  perform pg_temp.ok((t->'previous'->>'score')::int = 9 and (t->'previous'->>'runNo')::int = 1, 'previous ' || (t->'previous')::text);
  perform pg_temp.ok(jsonb_array_length(r->'events') = 2 and r->'events'->0->>'status' = 'confirmed' and (r->'events'->0->>'dateEstimated')::boolean, 'events');
  perform pg_temp.ok(jsonb_array_length(r->'sources') = 4, 'sources');
end $$;
do $$ declare h jsonb := public.ca_threat_history('11111111-1111-1111-1111-111111111111'); begin
  perform pg_temp.ok(jsonb_array_length(h) = 2 and (h->0->>'medium')::int = 1 and (h->1->>'high')::int = 1, 'history ' || h::text);
end $$;
select pg_temp.as_user(3);
select pg_temp.expect_error($$select public.ca_threats('11111111-1111-1111-1111-111111111111')$$, 'PT403');
select pg_temp.as_user(1);
select pg_temp.expect_error($$select public.ca_threats('99999999-9999-9999-9999-999999999999')$$, 'PT404');
reset role;

-- 3. 啟動威脅分析：需要分析結果與 AI 啟用；建立只跑 threat 的分析任務
insert into public.app_settings (key, value) values ('ca_worker', '{"lastSeen":"2026-12-15T00:00:00Z","hasOpenAI":true}') on conflict (key) do update set value = excluded.value;
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.expect_error($$select public.ca_start_threat_analysis('11111111-1111-1111-1111-111111111111')$$, 'PT409'); -- 還沒有分析結果
reset role;
insert into public.ca_results (project_id, run_no, agent, data) values ('11111111-1111-1111-1111-111111111111', 1, 'compare', '{}');
set role authenticated;
select pg_temp.as_user(3);
select pg_temp.expect_error($$select public.ca_start_threat_analysis('11111111-1111-1111-1111-111111111111')$$, 'PT403');
select pg_temp.as_user(1);
do $$ declare r jsonb := public.ca_start_threat_analysis('11111111-1111-1111-1111-111111111111'); begin perform pg_temp.ok((r->>'dispatch')::boolean and r->>'status' = 'analyzing', 'start ' || r::text); end $$;
select pg_temp.expect_error($$select public.ca_start_threat_analysis('11111111-1111-1111-1111-111111111111')$$, 'PT409'); -- 執行中
reset role;
select pg_temp.ok((select payload->'agents' = '["threat"]'::jsonb and kind = 'analyze' and run_no = 1 from public.ca_jobs order by created_at desc limit 1), 'job payload');
update public.ca_projects set status = 'completed', settings = settings || '{"mode":"shots"}';
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.expect_error($$select public.ca_start_threat_analysis('11111111-1111-1111-1111-111111111111')$$, 'PT409'); -- 截圖分析
reset role;

-- 4. 刪除專案：事件、威脅、評估、執行紀錄一併刪除；來源登錄保留
delete from public.ca_projects;
select pg_temp.ok((select count(*) from public.ti_events) + (select count(*) from public.ti_threats) + (select count(*) from public.ti_threat_versions) + (select count(*) from public.ti_runs) = 0, '連帶刪除');
select pg_temp.ok((select count(*) = 4 from public.ti_sources), '來源保留');
\echo 'ALL TESTS PASSED'
