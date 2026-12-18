-- 綜合報告（報告 Agent）SQL 測試：
--   psql -d test -f supabase/tests/forms_center_stub.sql -f supabase/tests/report_agent_test.sql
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
\ir ../migrations/20261223090000_report_agent.sql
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

-- 1. Agent 類型：report 可寫入，既有類型仍可寫入，未知類型擋下
insert into public.ca_projects (id, name, settings, status, run_no) values ('11111111-1111-1111-1111-111111111111', '報告', '{"budgetUsd":2}', 'completed', 1);
insert into public.ca_agent_runs (project_id, run_no, agent, status) values ('11111111-1111-1111-1111-111111111111', 1, 'report', 'done'), ('11111111-1111-1111-1111-111111111111', 1, 'news', 'done'), ('11111111-1111-1111-1111-111111111111', 1, 'master', 'done');
select pg_temp.expect_error($$insert into public.ca_agent_runs (project_id, run_no, agent, status) values ('11111111-1111-1111-1111-111111111111', 1, 'bogus', 'done')$$, '23514');

-- 2. 重新產生報告：需要分析結果、AI 啟用、管理權限；只跑 report
insert into public.app_settings (key, value) values ('ca_worker', '{"lastSeen":"2026-12-15T00:00:00Z","hasOpenAI":true}') on conflict (key) do update set value = excluded.value;
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.expect_error($$select public.ca_start_report('11111111-1111-1111-1111-111111111111')$$, 'PT409'); -- 還沒有分析結果
select pg_temp.expect_error($$select public.ca_start_report('99999999-9999-9999-9999-999999999999')$$, 'PT404');
reset role;
insert into public.ca_results (project_id, run_no, agent, data) values ('11111111-1111-1111-1111-111111111111', 1, 'compare', '{}');
set role authenticated;
select pg_temp.as_user(3);
select pg_temp.expect_error($$select public.ca_start_report('11111111-1111-1111-1111-111111111111')$$, 'PT403');
select pg_temp.as_user(1);
do $$ declare r jsonb := public.ca_start_report('11111111-1111-1111-1111-111111111111'); begin perform pg_temp.ok((r->>'dispatch')::boolean and r->>'status' = 'analyzing', 'start ' || r::text); end $$;
select pg_temp.expect_error($$select public.ca_start_report('11111111-1111-1111-1111-111111111111')$$, 'PT409'); -- 執行中
reset role;
select pg_temp.ok((select payload->'agents' = '["report"]'::jsonb and kind = 'analyze' and run_no = 1 from public.ca_jobs order by created_at desc limit 1), 'job payload');
-- AI 未啟用
update public.ca_projects set status = 'completed';
update public.app_settings set value = '{"lastSeen":"2026-12-15T00:00:00Z","hasOpenAI":false}' where key = 'ca_worker';
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.expect_error($$select public.ca_start_report('11111111-1111-1111-1111-111111111111')$$, 'PT409');
reset role;
-- 報告結果存在 ca_results（agent = report）
insert into public.ca_results (project_id, run_no, agent, data) values ('11111111-1111-1111-1111-111111111111', 1, 'report', '{"headline":"h"}');
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.ok((public.ca_results('11111111-1111-1111-1111-111111111111')->'agents'->'report'->'project'->>'headline') = 'h', 'ca_results 回傳 report');
reset role;
\echo 'report agent tests passed'
