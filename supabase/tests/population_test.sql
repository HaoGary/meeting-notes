-- 人口分布 SQL 測試：
--   psql -d test -f supabase/tests/forms_center_stub.sql -f supabase/tests/population_test.sql
\set ON_ERROR_STOP 1
do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$;
grant usage on schema public to service_role;
alter role service_role bypassrls;
create or replace function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
grant usage on schema auth to service_role;
create table if not exists public.app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now(), updated_by uuid);
\ir ../migrations/20261203090000_ai_competitor.sql
\ir ../migrations/20261216090000_market_data.sql
\ir ../migrations/20261217090000_market_industries.sql
\ir ../migrations/20261218090000_market_insight.sql
\ir ../migrations/20261221090000_new_entrants.sql
\ir ../migrations/20261224090000_population.sql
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

-- 0. 沒有資料
set role service_role; select set_config('request.jwt.claim.role', 'service_role', false);
select pg_temp.ok((public.mk_population()->>'hasData')::boolean = false, '沒有資料');
-- 1. 資料表：Worker 可寫；檢查條件
insert into public.mk_population (stat_month, town_code, county, town, age_band, male, female) values
  ('2026-11-01', '63000010', '臺北市', '松山區', 20, 100, 100), ('2026-11-01', '63000010', '臺北市', '松山區', 55, 50, 70), ('2026-11-01', '63000010', '臺北市', '松山區', 100, 1, 2),
  ('2026-11-01', '10004010', '新竹縣', '竹北市', 20, 80, 80), ('2026-11-01', '10004010', '新竹縣', '竹北市', 60, 40, 40),
  ('2025-11-01', '63000010', '臺北市', '松山區', 55, 50, 50), ('2025-11-01', '10004010', '新竹縣', '竹北市', 60, 30, 30);
select pg_temp.expect_error($$insert into public.mk_population (stat_month, town_code, county, town, age_band, male, female) values ('2026-11-02', 'x', 'x', 'x', 0, 1, 1)$$, '23514');
select pg_temp.expect_error($$insert into public.mk_population (stat_month, town_code, county, town, age_band, male, female) values ('2026-11-01', 'x', 'x', 'x', 3, 1, 1)$$, '23514');
insert into public.mk_sync_runs (dataset, trigger) values ('population', 'manual');
select pg_temp.expect_error($$insert into public.mk_sync_runs (dataset, trigger) values ('bogus', 'manual')$$, '23514');
reset role;

-- 2. 讀取：需要「檢視競品分析」；前端不能直接讀資料表
set role authenticated;
select pg_temp.as_user(1);
select pg_temp.expect_error($$select * from public.mk_population$$, '42501');
do $$ declare r jsonb := public.mk_population(null, 55, 64); c jsonb := r->'counties'; begin
  perform pg_temp.ok(r->>'statMonth' = '2026-11' and r->>'prevMonth' = '2025-11' and (r->>'ageFrom')::int = 55 and (r->>'ageTo')::int = 64, 'meta ' || r::text);
  -- 55–64 歲：臺北 120（去年 100）、新竹縣 80（去年 60）
  perform pg_temp.ok(c->0->>'county' = '臺北市' and (c->0->>'target')::int = 120 and (c->0->>'total')::int = 323 and (c->0->>'yoy')::numeric = 0.2, 'taipei ' || (c->0)::text);
  perform pg_temp.ok(c->1->>'county' = '新竹縣' and (c->1->>'yoy')::numeric = 0.3333 and (c->1->>'ofNation')::numeric = 0.4, 'hsinchu ' || (c->1)::text);
  perform pg_temp.ok((r->'totals'->>'target')::int = 200 and (r->'totals'->>'targetPrev')::int = 160 and (r->'totals'->>'total')::int = 563, 'totals ' || (r->'totals')::text);
  perform pg_temp.ok(jsonb_array_length(r->'bands') = 4, 'bands ' || (r->'bands')::text);
end $$;
do $$ declare r jsonb := public.mk_population('新竹縣'); begin
  perform pg_temp.ok(jsonb_array_length(r->'bands') = 2 and (r->'bands'->0->>'male')::int = 80 and r->>'ageTo' is null and (r->'totals'->>'total')::int = 240, 'county ' || r::text);
end $$;
select pg_temp.expect_error($$select public.mk_population('火星市')$$, 'PT400');
select pg_temp.as_user(3);
select pg_temp.expect_error($$select public.mk_population()$$, 'PT403');
-- 3. 手動同步與排程：population 可排入
select pg_temp.as_user(1);
select pg_temp.expect_error($$select public.mk_request_sync('bogus')$$, 'PT400');
do $$ declare s jsonb := public.mk_sync_status(); begin
  perform pg_temp.ok(s->'coverage'->'population'->>'latest' = '2026-11' and (s->'coverage'->'population'->>'snapshots')::int = 2, 'coverage ' || (s->'coverage')::text);
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(s->'sources') x where x->>'key' = 'population'), 'source');
end $$;
reset role;
delete from public.mk_sync_runs;
set role service_role; select set_config('request.jwt.claim.role', 'service_role', false);
select pg_temp.ok(public.mk_worker_enqueue_due()->'queued' ? 'population', 'enqueue population');
reset role;
\echo 'population tests passed'
