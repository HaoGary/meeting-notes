-- 產業辨識與確認 SQL 測試：
--   psql -d test -f supabase/tests/forms_center_stub.sql -f supabase/tests/market_industries_test.sql
\set ON_ERROR_STOP 1
do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$;
grant usage on schema public to service_role;
alter role service_role bypassrls;
create table if not exists public.app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now(), updated_by uuid);
\ir ../migrations/20261203090000_ai_competitor.sql
\ir ../migrations/20261216090000_market_data.sql
\ir ../migrations/20261217090000_market_industries.sql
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
create or replace function pg_temp.as_user(n int) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000' || n, false) $$;
create or replace function pg_temp.ok(c boolean, label text) returns void language plpgsql as $$ begin if not coalesce(c, false) then raise exception 'FAILED: %', label; end if; end $$;

insert into public.mk_industries (code, name, level, parent_code, consumption_code, has_consumption) values
  ('79', '旅行及相關服務業', 'mid', null, '79', true), ('56', '餐飲業', 'mid', null, '56', true), ('47-48', '零售業', 'group', null, '47-48', true),
  ('48', '零售業', 'mid', '47-48', '47-48', false), ('01', '農、牧業', 'mid', null, '01', false);
insert into public.ca_projects (id, name, settings) values ('11111111-1111-1111-1111-111111111111', '測試', '{}');
insert into public.ca_results (project_id, run_no, agent, data) values
  ('11111111-1111-1111-1111-111111111111', 1, 'master', '{"summary":"x","industries":{"sites":[],"suggested":[{"code":"56","name":"餐飲業","source":"ai","reason":"舊"}]}}'),
  ('11111111-1111-1111-1111-111111111111', 2, 'master', '{"summary":"y","industries":{"sites":[{"siteId":"s","ban":"12345675","codes":[{"code":"791111","name":"旅行社"}]}],"suggested":[{"code":"79","name":"旅行及相關服務業","source":"registry"}]}}'),
  ('11111111-1111-1111-1111-111111111111', 0, 'master', '{"summary":"test","industries":{"suggested":[]}}');

set role authenticated;
select pg_temp.as_user(2);
select pg_temp.expect_error($$select public.ca_industries('11111111-1111-1111-1111-111111111111')$$, 'PT403');
select pg_temp.as_user(3);
do $$ declare r jsonb := public.ca_industries('11111111-1111-1111-1111-111111111111'); begin
  perform pg_temp.ok(r->'confirmed' = 'null'::jsonb, 'not confirmed');
  perform pg_temp.ok((r->'recognized'->>'runNo')::int = 2 and r->'recognized'->'suggested'->0->>'source' = 'registry', 'latest recognition (run 0 ignored)');
  perform pg_temp.ok(not (r->>'canEdit')::boolean, 'viewer cannot edit');
end $$;
select pg_temp.expect_error($$select public.ca_set_industries('11111111-1111-1111-1111-111111111111', array['79'])$$, 'PT403');
select pg_temp.as_user(1);
select pg_temp.expect_error($$select public.ca_industries('22222222-2222-2222-2222-222222222222')$$, 'PT404');
select pg_temp.expect_error($$select public.ca_set_industries('11111111-1111-1111-1111-111111111111', array[]::text[])$$, 'PT422');
select pg_temp.expect_error($$select public.ca_set_industries('11111111-1111-1111-1111-111111111111', array['01'])$$, 'PT422');
select pg_temp.expect_error($$select public.ca_set_industries('11111111-1111-1111-1111-111111111111', array['79','56','47-48','01','02','03'])$$, 'PT422');
do $$ declare r jsonb := public.ca_set_industries('11111111-1111-1111-1111-111111111111', array['791111', '481111', '79', ' ']); begin
  perform pg_temp.ok(r->'confirmed'->'items' = '[{"code":"79","name":"旅行及相關服務業","hasConsumption":true},{"code":"47-48","name":"零售業","hasConsumption":true}]'::jsonb, 'normalized codes ' || (r->'confirmed'->'items')::text);
  perform pg_temp.ok(r->'confirmed'->>'confirmedBy' = 'Gary' and r->'confirmed'->>'confirmedAt' is not null, 'confirmed by');
  perform pg_temp.ok((r->>'canEdit')::boolean, 'admin can edit');
end $$;
-- 使用者不能直接改欄位
select pg_temp.expect_error($$update public.ca_projects set industries = null$$, '42501');
reset role;
select pg_temp.ok((select industries->'codes' from public.ca_projects) = '["79","47-48"]'::jsonb, 'stored');
select 'ALL TESTS PASSED';
