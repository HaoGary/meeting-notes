-- 新進入者（稅籍設立日期）SQL 測試：
--   psql -d test -f supabase/tests/forms_center_stub.sql -f supabase/tests/new_entrants_test.sql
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
select pg_temp.ok((public.mk_new_entrants(array['56'])->>'hasData')::boolean = false, '沒有資料');
-- 1. 資料表：前端不能直接讀；Worker 可寫；檢查條件
insert into public.mk_business_setups (industry_code, city_name, setup_month, businesses, stat_date) values
  -- 餐飲（56）：近 12 個月（2025-12～2026-11）60 家、前 12 個月（2024-12～2025-11）30 家
  ('561100', '臺北市', '2026-11-01', 20, '2026-12-12'), ('561100', '新竹縣', '2026-03-01', 30, '2026-12-12'), ('563000', '臺北市', '2025-12-01', 10, '2026-12-12'),
  ('561100', '臺北市', '2025-06-01', 30, '2026-12-12'),
  ('561100', '臺北市', '2026-12-01', 99, '2026-12-12'), -- 快照當月（不完整）不計
  ('561100', '臺北市', '2024-11-01', 99, '2026-12-12'), -- 24 個月以前不計
  -- 其他行業：近 12 個月 240、前 12 個月 200（基準比值 1.2）
  ('471100', '臺北市', '2026-05-01', 180, '2026-12-12'), ('471100', '臺北市', '2025-05-01', 170, '2026-12-12');
select pg_temp.expect_error($$insert into public.mk_business_setups (industry_code, city_name, setup_month, businesses, stat_date) values ('561100', '臺北市', '2026-05-15', 1, '2026-12-12')$$, '23514');
select pg_temp.expect_error($$insert into public.mk_business_setups (industry_code, city_name, setup_month, businesses, stat_date) values ('561101', '臺北市', '2026-05-01', 0, '2026-12-12')$$, '23514');
reset role;
set role authenticated; select pg_temp.as_user(1);
select pg_temp.expect_error($$select * from public.mk_business_setups$$, '42501');
-- 2. RPC：數字、基準、相對指數、縣市、月份序列
do $$ declare r jsonb := public.mk_new_entrants(array['56']); begin
  perform pg_temp.ok((r->>'recent')::int = 60 and (r->>'previous')::int = 30 and (r->>'ratio')::numeric = 2, 'industry ' || r::text);
  perform pg_temp.ok((r->'baseline'->>'recent')::int = 240 and (r->'baseline'->>'previous')::int = 200, 'baseline ' || (r->'baseline')::text);
  perform pg_temp.ok((r->>'index')::numeric = round(2 / 1.2, 4), 'index ' || (r->>'index'));
  perform pg_temp.ok(r->'period'->>'recentTo' = '2026-11' and r->'period'->>'previousFrom' = '2024-12', 'period ' || (r->'period')::text);
  perform pg_temp.ok(r->'topCities'->0->>'city' = '新竹縣' and (r->'topCities'->0->>'recent')::int = 30, 'cities ' || (r->'topCities')::text);
  perform pg_temp.ok(jsonb_array_length(r->'monthly') = 24 and r->'monthly'->23->>'month' = '2026-11' and (r->'monthly'->23->>'businesses')::int = 20, 'monthly');
end $$;
-- 合併類（47-48）以消費代碼對應
do $$ declare r jsonb := public.mk_new_entrants(array['47-48']); begin
  perform pg_temp.ok((r->>'recent')::int = 180 and (r->>'previous')::int = 170, '47-48 ' || r::text);
end $$;
-- 3. 權限：沒有「檢視競品分析」權限的使用者不能讀
select pg_temp.as_user(3);
select pg_temp.expect_error($$select public.mk_new_entrants(array['56'])$$, 'PT403');
reset role;
\echo 'ALL TESTS PASSED'
