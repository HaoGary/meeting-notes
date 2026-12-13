-- 單站分析快取（RAG 第 1 階段）SQL 測試：
--   psql -d test -f supabase/tests/forms_center_stub.sql -f supabase/tests/site_cache_test.sql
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

-- 1. 快取表：前端讀寫不到；Worker 可寫入；同網域＋Agent＋模型＋比對碼唯一
insert into public.ca_projects (id, name, settings, status) values ('11111111-1111-1111-1111-111111111111', '快取', '{"budgetUsd":2}', 'crawled');
insert into public.ca_sites (id, project_id, name, url, origin, pages_done, status) values ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111', 'A', 'https://a.example/', 'https://a.example', 2, 'done');
set role service_role;
insert into public.ca_site_cache (origin, agent, model, fingerprint, data, source_project) values ('a.example', 'function', 'gpt-6.1-terra', 'fp1', '{"summary":"s"}', '11111111-1111-1111-1111-111111111111');
select pg_temp.expect_error($$insert into public.ca_site_cache (origin, agent, model, fingerprint, data) values ('a.example', 'function', 'gpt-6.1-terra', 'fp1', '{}')$$, '23505');
select pg_temp.expect_error($$insert into public.ca_site_cache (origin, agent, model, fingerprint, data) values ('a.example', 'rwd', 'm', 'fp2', '{}')$$, '23514');
select pg_temp.ok((select expires_at > now() + interval '29 days' and expires_at < now() + interval '31 days' from public.ca_site_cache), '30 天到期');
reset role;
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.expect_error($$select * from public.ca_site_cache$$, '42501');
select pg_temp.expect_error($$delete from public.ca_site_cache$$, '42501');

-- 2. ca_start_analysis：不傳參數時與原本相同（noCache false）；可指定不使用快取
reset role;
insert into public.app_settings (key, value) values ('ca_worker', '{"lastSeen":"2026-12-13T00:00:00Z","hasOpenAI":true}') on conflict (key) do update set value = excluded.value;
select pg_temp.ok((select count(*) from pg_proc where proname = 'ca_start_analysis') = 1, '只有一個版本');
set role authenticated;
do $$ declare r jsonb := public.ca_start_analysis('11111111-1111-1111-1111-111111111111'); begin perform pg_temp.ok((r->>'runNo')::int = 1 and (r->>'dispatch')::boolean, 'start ' || r::text); end $$;
reset role;
select pg_temp.ok((select payload->>'noCache' = 'false' from public.ca_jobs where run_no = 1), 'noCache 預設 false');
update public.ca_projects set status = 'completed';
set role authenticated;
select public.ca_start_analysis('11111111-1111-1111-1111-111111111111', true);
reset role;
select pg_temp.ok((select (payload->>'noCache')::boolean and (payload->>'budgetUsd')::numeric = 2 from public.ca_jobs where run_no = 2), 'noCache true');
-- 3. 專案刪除：快取保留，只清空來源專案
delete from public.ca_projects;
select pg_temp.ok((select source_project is null from public.ca_site_cache), '來源專案清空');
select 'ALL TESTS PASSED';
