-- 市場洞察（第四階段）SQL 測試：
--   psql -d test -f supabase/tests/forms_center_stub.sql -f supabase/tests/market_insight_test.sql
\set ON_ERROR_STOP 1
do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$;
grant usage on schema public to service_role;
alter role service_role bypassrls;
-- Supabase 的 auth.role() 依 JWT 判定；測試以設定值模擬
create or replace function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
grant usage on schema auth to service_role;
create table if not exists public.app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now(), updated_by uuid);
\ir ../migrations/20261203090000_ai_competitor.sql
\ir ../migrations/20261216090000_market_data.sql
\ir ../migrations/20261217090000_market_industries.sql
\ir ../migrations/20261218090000_market_insight.sql
\ir ../migrations/20261218090000_market_insight.sql
insert into public.role_permissions values ('viewer', 'ai.competitor_view') on conflict do nothing;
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
create or replace function pg_temp.as_user(n int) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000' || n, false), set_config('request.jwt.claim.role', 'authenticated', false) $$;
create or replace function pg_temp.ok(c boolean, label text) returns void language plpgsql as $$ begin if not coalesce(c, false) then raise exception 'FAILED: %', label; end if; end $$;

-- 1. Agent 類型
insert into public.ca_projects (id, name, settings, run_no, status) values
  ('11111111-1111-1111-1111-111111111111', '市場', '{"budgetUsd":2}', 0, 'crawled'),
  ('33333333-3333-3333-3333-333333333333', '截圖', '{"mode":"shots"}', 1, 'completed');
insert into public.ca_agent_runs (project_id, run_no, agent, status) values ('11111111-1111-1111-1111-111111111111', 1, 'market', 'done');
select pg_temp.expect_error($$insert into public.ca_agent_runs (project_id, run_no, agent, status) values ('11111111-1111-1111-1111-111111111111', 1, 'nope', 'done')$$, '23514');
delete from public.ca_agent_runs;

-- 2. 市場指標權限
insert into public.mk_industries (code, name, level, consumption_code, has_consumption) values ('56', '餐飲業', 'mid', '56', true);
insert into public.mk_consumption_monthly (month, city_code, city_name, industry_code, with_carrier, amount, invoices) values
  ('2026-10-01', 'A', '臺北市', '56', true, 100, 10), ('2025-10-01', 'A', '臺北市', '56', true, 80, 8);
select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claim.role', 'anon', false);
set role authenticated;
select pg_temp.expect_error($$select public.mk_overview(array['56'], null, null)$$, 'PT401');
reset role;
select set_config('request.jwt.claim.role', 'service_role', false);
set role service_role;
select pg_temp.ok(public.mk_overview(array['56'], null, null) is not null, 'service role reads overview');
select pg_temp.ok(public.mk_trend(array['56'], null, null) is not null and public.mk_by_city(array['56'], null, null) is not null and public.mk_seasonality(array['56']) is not null, 'service role reads all');
-- 一般角色不能直接呼叫 mk_guard
reset role;
set role authenticated;
select pg_temp.as_user(2);
select pg_temp.expect_error($$select public.mk_guard()$$, '42501');
select pg_temp.expect_error($$select public.mk_overview(array['56'], null, null)$$, 'PT403');
select pg_temp.as_user(3);
select pg_temp.ok(public.mk_overview(array['56'], null, null) is not null, 'viewer reads overview');

-- 3. 只執行市場洞察
select pg_temp.expect_error($$select public.ca_start_market_insight('11111111-1111-1111-1111-111111111111')$$, 'PT403');
select pg_temp.as_user(1);
select pg_temp.expect_error($$select public.ca_start_market_insight('22222222-2222-2222-2222-222222222222')$$, 'PT404');
select pg_temp.expect_error($$select public.ca_start_market_insight('33333333-3333-3333-3333-333333333333')$$, 'PT409');
-- 尚未分析
select pg_temp.expect_error($$select public.ca_start_market_insight('11111111-1111-1111-1111-111111111111')$$, 'PT409');
reset role;
update public.ca_projects set run_no = 1, status = 'completed' where id = '11111111-1111-1111-1111-111111111111';
insert into public.ca_results (project_id, run_no, agent, data) values ('11111111-1111-1111-1111-111111111111', 1, 'master', '{"summary":"x"}');
set role authenticated;
do $$ declare m text := pg_temp.expect_error($q$select public.ca_start_market_insight('11111111-1111-1111-1111-111111111111')$q$, 'PT409');
begin perform pg_temp.ok(m like '%產業%', 'needs industries: ' || m); end $$;
select public.ca_set_industries('11111111-1111-1111-1111-111111111111', array['56']);
do $$ declare m text := pg_temp.expect_error($q$select public.ca_start_market_insight('11111111-1111-1111-1111-111111111111')$q$, 'PT409');
begin perform pg_temp.ok(m like 'AI 分析尚未啟用%', 'needs ai: ' || m); end $$;
reset role;
insert into public.app_settings (key, value) values ('ca_worker', '{"lastSeen":"2026-12-13T00:00:00Z","hasOpenAI":true}') on conflict (key) do update set value = excluded.value;
update public.ca_projects set status = 'analyzing' where id = '11111111-1111-1111-1111-111111111111';
set role authenticated;
select pg_temp.expect_error($$select public.ca_start_market_insight('11111111-1111-1111-1111-111111111111')$$, 'PT409');
reset role;
update public.ca_projects set status = 'completed' where id = '11111111-1111-1111-1111-111111111111';
set role authenticated;
do $$ declare r jsonb := public.ca_start_market_insight('11111111-1111-1111-1111-111111111111'); begin
  perform pg_temp.ok((r->>'dispatch')::boolean and r->>'status' = 'analyzing', 'started ' || r::text);
end $$;
reset role;
select pg_temp.ok((select run_no from public.ca_projects where id = '11111111-1111-1111-1111-111111111111') = 1, 'run_no unchanged');
select pg_temp.ok((select payload->'agents' = '["market"]'::jsonb and (payload->>'budgetUsd')::numeric = 2 and run_no = 1 and kind = 'analyze' from public.ca_jobs), 'job payload');
select 'ALL TESTS PASSED';
