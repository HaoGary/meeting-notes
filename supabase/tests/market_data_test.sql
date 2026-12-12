-- 市場數據 SQL 測試：在空的 Postgres 依序執行
--   psql -d test -f supabase/tests/forms_center_stub.sql -f supabase/tests/market_data_test.sql
--   （本檔會 \i 載入競品分析與市場數據 migration）最後輸出 ALL TESTS PASSED。
\set ON_ERROR_STOP 1
do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$;
grant usage on schema public to service_role;
alter role service_role bypassrls; -- 與 Supabase 相同：service role 不受 RLS 限制
create table if not exists public.app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now(), updated_by uuid);
insert into public.permissions (key, "group", label) values ('system.permissions', '系統', '權限管理') on conflict do nothing;
insert into public.role_permissions values ('admin', 'system.permissions') on conflict do nothing;
\ir ../migrations/20261203090000_ai_competitor.sql
\ir ../migrations/20261216090000_market_data.sql
-- viewer 只有檢視權限
insert into public.role_permissions values ('viewer', 'ai.competitor_view') on conflict do nothing;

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

-- ── Worker 寫入測試資料（service role） ──
set role service_role;
insert into public.mk_industries (code, name, level, parent_code, consumption_code, has_consumption, sort) values
  ('56', '餐飲業', 'mid', null, '56', true, 56), ('79', '旅行及相關服務業', 'mid', null, '79', true, 79),
  ('47-48', '零售業', 'group', null, '47-48', true, 47), ('47', '零售業', 'mid', '47-48', '47-48', false, 47),
  ('48', '零售業', 'mid', '47-48', '47-48', false, 48), ('01', '農、牧業', 'mid', null, '01', false, 1),
  ('561111', '餐館', 'fine', '56', '56', false, 0);
-- 餐飲業：臺北、臺中，2023-01～2025-12 三個完整年度；旅行業只有 2025-06～2025-12
insert into public.mk_consumption_monthly (month, city_code, city_name, industry_code, with_carrier, amount, invoices)
select m::date, c.code, c.name, '56', w, (1000 + extract(month from m) * 100 + case when w then 1 else 0 end * 500) * c.k * (1 + (extract(year from m) - 2023) * 0.1), 10 * c.k
from generate_series('2023-01-01'::date, '2025-12-01'::date, interval '1 month') m,
     (values ('A', '臺北市', 2), ('B', '臺中市', 1)) c(code, name, k), (values (true), (false)) wc(w);
insert into public.mk_consumption_monthly (month, city_code, city_name, industry_code, with_carrier, amount, invoices)
select m::date, 'A', '臺北市', '79', false, 5000, 5 from generate_series('2025-06-01'::date, '2025-12-01'::date, interval '1 month') m;
insert into public.mk_business_counts (stat_date, industry_code, city_name, businesses) values
  ('2026-12-01', '561111', '臺北市', 120), ('2026-12-01', '561112', '臺中市', 30), ('2026-12-01', '471111', '臺北市', 9),
  ('2026-11-01', '561111', '臺北市', 999);
reset role;

-- ── 權限 ──
set role authenticated;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.expect_error($$select public.mk_industry_list()$$, 'PT401');
select pg_temp.as_user(2);
select pg_temp.expect_error($$select public.mk_overview(array['56'])$$, 'PT403');
-- 資料表不能直接讀
select pg_temp.expect_error($$select count(*) from public.mk_consumption_monthly$$, '42501');
select pg_temp.expect_error($$select public.mk_worker_claim_sync('x')$$, '42501');

-- ── viewer：可讀、不可同步 ──
select pg_temp.as_user(3);
select pg_temp.ok(jsonb_array_length(public.mk_industry_list()) = 6, 'industry list (mid + group only)');
select pg_temp.ok((select x->>'from' from jsonb_array_elements(public.mk_industry_list()) x where x->>'code' = '56') = '2023-01', 'industry coverage');
select pg_temp.expect_error($$select public.mk_request_sync()$$, 'PT403');
select pg_temp.ok(not (public.mk_sync_status()->>'canManage')::boolean, 'viewer cannot manage');
select pg_temp.ok(public.mk_sync_status()->'runs' = '[]'::jsonb, 'viewer sees no runs');

-- ── 參數驗證 ──
select pg_temp.expect_error($$select public.mk_overview(array[]::text[])$$, 'PT400');
select pg_temp.expect_error($$select public.mk_overview(array['01'])$$, 'PT400');
select pg_temp.expect_error($$select public.mk_overview(array['56'], '2025-06-01', '2025-01-01')$$, 'PT400');
select pg_temp.expect_error($$select public.mk_overview(array['01','02','03','04','05','06','07','08','09','10','11'])$$, 'PT400');

-- ── 概況：預設最新 12 個月（2025-01～2025-12） ──
do $$
declare o jsonb := public.mk_overview(array['56']); exp numeric;
begin
  perform pg_temp.ok(o->'period'->>'from' = '2025-01' and o->'period'->>'to' = '2025-12' and (o->'period'->>'monthsWithData')::int = 12, 'default period');
  select sum(amount) into exp from (select (1000 + mo * 100 + w * 500) * k * 1.2 amount from generate_series(1, 12) mo, (values (1), (0)) a(w), (values (2), (1)) b(k)) x;
  perform pg_temp.ok((o->>'amount')::numeric = exp, 'overview amount ' || (o->>'amount') || ' vs ' || exp);
  perform pg_temp.ok((o->>'invoices')::bigint = 12 * 2 * 30, 'overview invoices');
  perform pg_temp.ok(o->'peakMonth'->>'month' = '2025-12' and o->'lowMonth'->>'month' = '2025-01', 'peak / low');
  perform pg_temp.ok(o->'topCity'->>'city' = '臺北市' and (o->'topCity'->>'share')::numeric = 0.6667, 'top city');
  perform pg_temp.ok((o->>'yoyPeriod')::numeric = round(0.1 / 1.1, 4), 'yoy period ' || (o->>'yoyPeriod'));
  perform pg_temp.ok((o->>'yoyMonth')::numeric = round(0.1 / 1.1, 4), 'yoy month');
  perform pg_temp.ok((o->>'mom')::numeric = round(200.0 / 4700, 4), 'mom ' || (o->>'mom'));
  -- 營業家數：最新快照、只算對應中類（561111 + 561112），不含 47 與舊快照
  perform pg_temp.ok((o->'businesses'->>'count')::int = 150 and o->'businesses'->>'statDate' = '2026-12-01', 'business counts');
  perform pg_temp.ok(jsonb_array_length(o->'sources') = 2, 'sources attached');
end $$;
-- 旅行業：去年同期沒有資料 → 期間 YoY 為 null，不推估
do $$
declare o jsonb := public.mk_overview(array['79']);
begin
  perform pg_temp.ok((o->'period'->>'monthsWithData')::int = 7, 'travel months with data');
  perform pg_temp.ok(o->'yoyPeriod' = 'null'::jsonb and o->'yoyMonth' = 'null'::jsonb, 'no yoy without last year');
  perform pg_temp.ok(o->'businesses' = 'null'::jsonb, 'no business count for travel');
end $$;
-- 細類代碼會換成所屬中類；合併類 47／48 → 47-48
reset role;
select pg_temp.ok(public.mk_consumption_code_of('561111') = '56' and public.mk_consumption_code_of('48') = '47-48', 'consumption code mapping');
set role authenticated;
select pg_temp.ok((public.mk_overview(array['561111'])->'industries') = '["56"]'::jsonb, 'fine code maps to mid');

-- ── 趨勢 ──
do $$
declare t jsonb := public.mk_trend(array['56'], '2024-01-01', '2024-12-01'); r jsonb;
begin
  perform pg_temp.ok(jsonb_array_length(t->'rows') = 12, 'trend rows');
  r := t->'rows'->0;
  perform pg_temp.ok(r->>'month' = '2024-01' and (r->>'yoy')::numeric = round(0.1, 4) and r->'amountLastYear' <> 'null'::jsonb, 'trend yoy');
  perform pg_temp.ok((r->>'avgPerInvoice')::numeric > 0, 'trend avg');
end $$;
select pg_temp.ok((public.mk_trend(array['56'], '2023-01-01', '2023-03-01')->'rows'->0->'yoy') = 'null'::jsonb, 'first year has no yoy');

-- ── 縣市（商家所在地） ──
do $$
declare c jsonb := public.mk_by_city(array['56']);
begin
  perform pg_temp.ok(c->>'location' = 'merchant', 'merchant location');
  perform pg_temp.ok(jsonb_array_length(c->'rows') = 2 and c->'rows'->0->>'city' = '臺北市' and (c->'rows'->0->>'rank')::int = 1, 'city rank');
  perform pg_temp.ok((c->'rows'->0->>'share')::numeric + (c->'rows'->1->>'share')::numeric between 0.9999 and 1.0001, 'shares sum to 1');
  perform pg_temp.ok((c->'rows'->1->>'yoy')::numeric = round(0.1 / 1.1, 4), 'city yoy');
end $$;

-- ── 淡旺季 ──
do $$
declare s jsonb := public.mk_seasonality(array['56']);
begin
  perform pg_temp.ok(jsonb_array_length(s->'cells') = 36, 'season cells');
  perform pg_temp.ok(s->'completeYears' = '[2023, 2024, 2025]'::jsonb, 'complete years');
  perform pg_temp.ok(jsonb_array_length(s->'index') = 12 and (s->'index'->11->>'index')::numeric > 1 and (s->'index'->0->>'index')::numeric < 1, 'season index');
end $$;
-- 旅行業沒有完整年度 → 季節指數為空（不以不完整年度計算）
select pg_temp.ok(public.mk_seasonality(array['79'])->'index' = '[]'::jsonb, 'no index without full year');

-- ── 同步佇列 ──
select pg_temp.as_user(1);
select pg_temp.ok(public.mk_request_sync()->'queued' = '["industries", "consumption", "business_counts"]'::jsonb, 'request all');
select pg_temp.ok(public.mk_request_sync('consumption')->'queued' = '[]'::jsonb, 'no duplicate queue');
select pg_temp.expect_error($$select public.mk_request_sync('x')$$, 'PT400');
select pg_temp.ok(jsonb_array_length(public.mk_sync_status()->'runs') = 3, 'admin sees runs');
reset role;

set role service_role;
do $$
declare r jsonb; r2 jsonb; f jsonb;
begin
  r := public.mk_worker_claim_sync('w1');
  perform pg_temp.ok(r->>'dataset' = 'industries' and r->>'status' = 'running' and (r->>'attempts')::int = 1, 'claim industries first');
  -- 失敗 → 延後重新排入
  f := public.mk_worker_finish_sync((r->>'id')::uuid, 'failed', p_error => 'timeout');
  perform pg_temp.ok(f->>'status' = 'queued' and (f->>'not_before')::timestamptz > now(), 'retry later');
  r2 := public.mk_worker_claim_sync('w1');
  perform pg_temp.ok(r2->>'dataset' = 'consumption', 'delayed run skipped');
  f := public.mk_worker_finish_sync((r2->>'id')::uuid, 'done', 170000, '2026-09-01', null, null, '{"pages":340}');
  perform pg_temp.ok(f->>'status' = 'done' and (f->>'rows')::int = 170000 and f->>'latest_month' = '2026-09-01', 'finish done');
  perform pg_temp.ok(public.mk_worker_finish_sync((r2->>'id')::uuid, 'done') is null, 'finish twice ignored');
  -- 重試次數用完 → failed
  update public.mk_sync_runs set not_before = now(), attempts = 3 where id = (r->>'id')::uuid;
  r := public.mk_worker_claim_sync('w1');
  perform pg_temp.ok(r->>'dataset' = 'industries' and (r->>'attempts')::int = 4, 'claim again');
  update public.mk_sync_runs set max_attempts = 4 where id = (r->>'id')::uuid;
  f := public.mk_worker_finish_sync((r->>'id')::uuid, 'failed', p_error => 'boom');
  perform pg_temp.ok(f->>'status' = 'failed' and f->>'finished_at' is not null, 'give up after max attempts');
  -- 逾時任務放回佇列
  r := public.mk_worker_claim_sync('w1');
  update public.mk_sync_runs set heartbeat_at = now() - interval '1 hour' where id = (r->>'id')::uuid;
  r2 := public.mk_worker_claim_sync('w2');
  perform pg_temp.ok(r2->>'id' = r->>'id' and r2->>'locked_by' = 'w2', 'stale run reclaimed');
  perform pg_temp.ok(public.mk_worker_touch_sync((r2->>'id')::uuid), 'touch');
  -- 排程：consumption 剛同步 → 不排；industries 失敗、business_counts 執行中 → 只排 industries
  perform pg_temp.ok(public.mk_worker_enqueue_due()->'queued' = '["industries"]'::jsonb, 'enqueue due');
end $$;
reset role;

select 'ALL TESTS PASSED';
