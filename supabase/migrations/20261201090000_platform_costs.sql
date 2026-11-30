-- 平台費用管理：服務、費用紀錄、匯率、同步紀錄（僅系統管理員可讀寫）
-- 規則
-- - 只有角色為「系統管理員（admin）」的啟用帳號可以讀寫（is_system_admin），不開放給其他角色或權限設定
-- - 每筆費用保留原幣別；換算新台幣時使用「使用日期當天或之前最近一筆」匯率，並回傳所用匯率
-- - status：actual = 帳單實際金額；estimated = 依使用量估算（不可當成帳單金額）
-- - source：auto = 系統依使用紀錄自動計算；manual = 手動登錄；import = CSV 匯入
-- - 歷史紀錄永久保留，不因月份切換覆蓋

create or replace function public.is_system_admin() returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.active and not p.must_change_password and p.role_id = 'admin'
  );
$$;
revoke all on function public.is_system_admin() from public, anon;
grant execute on function public.is_system_admin() to authenticated;

create or replace function public.require_system_admin() returns void
  language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_system_admin() then perform public.api_error(403, '只有系統管理員可以查看平台費用', 'FORBIDDEN'); end if;
end $$;
revoke all on function public.require_system_admin() from public, anon;

-- ── 服務 ─────────────────────────────────────────────
create table if not exists public.cost_services (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  category text not null check (category in ('ai_model', 'agents', 'crawler', 'database', 'hosting', 'third_party', 'other')),
  billing text not null default 'usage' check (billing in ('usage', 'subscription')),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  unit_price numeric(14, 6),            -- 依使用量估算時的單價（原幣別）
  unit_label text,                      -- 例如「次」「1K tokens」
  auto_source text,                     -- 自動計算的來源（目前：recraft_vectorize）
  note text check (char_length(note) <= 300),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ── 費用紀錄 ─────────────────────────────────────────
create table if not exists public.cost_records (
  id uuid primary key default gen_random_uuid(),
  usage_date date not null,
  service_id text not null references public.cost_services(id) on update cascade on delete restrict,
  item text not null check (char_length(btrim(item)) between 1 and 120),
  model text check (char_length(model) <= 80),
  usage_count numeric(14, 2),
  tokens bigint check (tokens >= 0),
  unit_cost numeric(14, 6),
  amount numeric(14, 6) not null check (amount >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null check (status in ('actual', 'estimated')),
  source text not null default 'manual' check (source in ('auto', 'manual', 'import')),
  source_ref text unique,               -- 自動計算的識別（例如 recraft:2026-12-01），重新同步時更新同一筆
  note text check (char_length(note) <= 300),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cost_records_date_idx on public.cost_records (usage_date desc);
create index if not exists cost_records_service_idx on public.cost_records (service_id, usage_date desc);

-- ── 匯率（1 單位外幣 = ? 新台幣），保留歷史 ─────────────
create table if not exists public.exchange_rates (
  id uuid primary key default gen_random_uuid(),
  currency text not null check (currency ~ '^[A-Z]{3}$' and currency <> 'TWD'),
  rate_to_twd numeric(14, 6) not null check (rate_to_twd > 0),
  effective_date date not null,
  note text check (char_length(note) <= 120),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (currency, effective_date)
);

-- ── 同步紀錄（資料來源與更新時間） ─────────────────────
create table if not exists public.cost_sync_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  ran_at timestamptz not null default now(),
  status text not null check (status in ('success', 'failed')),
  records int not null default 0,
  message text,
  ran_by uuid references public.profiles(id) on delete set null
);
create index if not exists cost_sync_runs_source_idx on public.cost_sync_runs (source, ran_at desc);

-- ── RLS：只有系統管理員 ───────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['cost_services', 'cost_records', 'exchange_rates', 'cost_sync_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_sysadmin', t);
    execute format('create policy %I on public.%I for all to authenticated using ((select public.is_system_admin())) with check ((select public.is_system_admin()))', t || '_sysadmin', t);
  end loop;
end $$;
grant select, insert, update, delete on public.cost_services, public.cost_records, public.exchange_rates to authenticated;
grant select on public.cost_sync_runs to authenticated;

create or replace function public.cost_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists cost_records_touch on public.cost_records;
create trigger cost_records_touch before update on public.cost_records for each row execute function public.cost_touch();
drop trigger if exists cost_services_touch on public.cost_services;
create trigger cost_services_touch before update on public.cost_services for each row execute function public.cost_touch();

-- 自動計算的紀錄只能由同步函式寫入，畫面上不可編輯或刪除
create or replace function public.cost_records_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_setting('app.cost_sync', true) = 'on' then return coalesce(new, old); end if;
  if tg_op in ('UPDATE', 'DELETE') and old.source = 'auto' then
    perform public.api_error(422, '自動計算的費用不可修改或刪除，請重新同步', 'AUTO_RECORD');
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    if new.source = 'auto' then perform public.api_error(422, '自動計算的費用只能由系統同步產生', 'AUTO_RECORD'); end if;
    if tg_op = 'INSERT' then new.created_by := (select auth.uid()); end if;
    new.source_ref := null;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists cost_records_guard on public.cost_records;
create trigger cost_records_guard before insert or update or delete on public.cost_records for each row execute function public.cost_records_guard();

-- ── 換算新台幣 ───────────────────────────────────────
create or replace function public.cost_rate(p_currency text, p_date date) returns numeric
  language sql stable security definer set search_path = '' as $$
  select case when p_currency = 'TWD' then 1 else (
    select r.rate_to_twd from public.exchange_rates r
    where r.currency = p_currency and r.effective_date <= p_date
    order by r.effective_date desc limit 1
  ) end;
$$;
revoke all on function public.cost_rate(text, date) from public, anon;

-- 費用明細（含新台幣換算與所用匯率）；篩選條件可為 null
create or replace function public.list_cost_records(p_from date, p_to date, p_category text default null, p_model text default null, p_status text default null)
returns table (
  id uuid, usage_date date, service_id text, service_name text, category text, item text, model text,
  usage_count numeric, tokens bigint, unit_cost numeric, amount numeric, currency text, rate numeric, amount_twd numeric,
  status text, source text, note text, updated_at timestamptz
) language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_system_admin();
  return query
  select c.id, c.usage_date, c.service_id, s.name, s.category, c.item, c.model, c.usage_count, c.tokens, c.unit_cost, c.amount, c.currency,
    public.cost_rate(c.currency, c.usage_date) as rate,
    round(c.amount * public.cost_rate(c.currency, c.usage_date), 2) as amount_twd,
    c.status, c.source, c.note, c.updated_at
  from public.cost_records c join public.cost_services s on s.id = c.service_id
  where c.usage_date between p_from and p_to
    and (p_category is null or s.category = p_category)
    and (p_model is null or c.model = p_model)
    and (p_status is null or c.status = p_status)
  order by c.usage_date desc, s.name, c.item;
end $$;
revoke all on function public.list_cost_records(date, date, text, text, text) from public, anon;
grant execute on function public.list_cost_records(date, date, text, text, text) to authenticated;

-- 費用總覽（台北時間）：本月、今日、上月、預估本月、累計；各項同時回傳其中估算的部分
create or replace function public.cost_overview() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_month date := date_trunc('month', v_today)::date;
  v_last date := (date_trunc('month', v_today) - interval '1 month')::date;
  v_days int := extract(day from (date_trunc('month', v_today) + interval '1 month - 1 day'))::int;
  v_elapsed int := extract(day from v_today)::int;
  r jsonb; v_usage numeric; v_sub_missing numeric; v_missing_rates int;
begin
  perform public.require_system_admin();
  with x as (
    select c.usage_date, c.status, s.billing, s.id as service_id, c.amount * public.cost_rate(c.currency, c.usage_date) as twd
    from public.cost_records c join public.cost_services s on s.id = c.service_id
  )
  select jsonb_build_object(
    'today', jsonb_build_object('total', coalesce(sum(twd) filter (where usage_date = v_today), 0), 'estimated', coalesce(sum(twd) filter (where usage_date = v_today and status = 'estimated'), 0)),
    'month', jsonb_build_object('total', coalesce(sum(twd) filter (where usage_date >= v_month and usage_date <= v_today), 0), 'estimated', coalesce(sum(twd) filter (where usage_date >= v_month and usage_date <= v_today and status = 'estimated'), 0)),
    'lastMonth', jsonb_build_object('total', coalesce(sum(twd) filter (where usage_date >= v_last and usage_date < v_month), 0), 'estimated', coalesce(sum(twd) filter (where usage_date >= v_last and usage_date < v_month and status = 'estimated'), 0)),
    'allTime', jsonb_build_object('total', coalesce(sum(twd), 0), 'estimated', coalesce(sum(twd) filter (where status = 'estimated'), 0))
  ), coalesce(sum(twd) filter (where usage_date >= v_month and usage_date <= v_today and billing = 'usage'), 0)
  into r, v_usage from x;

  -- 預估本月：已發生 + 按量計費服務的日平均 × 剩餘天數 + 本月尚未入帳的月費（以上月金額估）
  select coalesce(sum(t.twd), 0) into v_sub_missing from (
    select sum(c.amount * public.cost_rate(c.currency, c.usage_date)) as twd
    from public.cost_records c join public.cost_services s on s.id = c.service_id
    where s.billing = 'subscription' and s.active and c.usage_date >= v_last and c.usage_date < v_month
      and not exists (select 1 from public.cost_records c2 where c2.service_id = s.id and c2.usage_date >= v_month)
    group by s.id
  ) t;
  select count(*) into v_missing_rates from public.cost_records c where c.currency <> 'TWD' and public.cost_rate(c.currency, c.usage_date) is null;

  return r || jsonb_build_object(
    'forecast', jsonb_build_object('total', round((r->'month'->>'total')::numeric + v_usage / greatest(v_elapsed, 1) * (v_days - v_elapsed) + v_sub_missing, 2)),
    'asOf', v_today, 'daysInMonth', v_days, 'missingRates', v_missing_rates,
    'sources', coalesce((select jsonb_agg(jsonb_build_object('source', z.source, 'ranAt', z.ran_at, 'status', z.status, 'records', z.records, 'message', z.message))
      from (select distinct on (source) source, ran_at, status, records, message from public.cost_sync_runs order by source, ran_at desc) z), '[]'::jsonb),
    'manualUpdatedAt', (select max(updated_at) from public.cost_records where source <> 'auto')
  );
end $$;
revoke all on function public.cost_overview() from public, anon;
grant execute on function public.cost_overview() to authenticated;

-- 自動同步：Recraft AI 向量化依使用紀錄（成功次數 × 單價）按日彙總，標示為估算
create or replace function public.sync_platform_costs() returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare v_svc public.cost_services; v_n int := 0;
begin
  perform public.require_system_admin();
  perform set_config('app.cost_sync', 'on', true);
  for v_svc in select * from public.cost_services where active and auto_source = 'recraft_vectorize' loop
    with d as (
      select (u.created_at at time zone 'Asia/Taipei')::date as day, count(*) as n
      from public.ai_vectorize_usage u where u.status = 'success' group by 1
    ), up as (
      insert into public.cost_records (usage_date, service_id, item, model, usage_count, unit_cost, amount, currency, status, source, source_ref, note)
      select d.day, v_svc.id, 'AI 圖片向量化', 'Recraft Vectorize', d.n, v_svc.unit_price, d.n * coalesce(v_svc.unit_price, 0), v_svc.currency, 'estimated', 'auto',
        v_svc.id || ':' || d.day, '依系統使用紀錄估算（成功次數 × 單價），實際金額以 Recraft 帳單為準'
      from d
      on conflict (source_ref) do update set usage_count = excluded.usage_count, unit_cost = excluded.unit_cost, amount = excluded.amount, currency = excluded.currency, updated_at = now()
      returning 1
    ) select v_n + count(*) into v_n from up;
  end loop;
  insert into public.cost_sync_runs (source, status, records, message, ran_by)
  values ('recraft_vectorize', 'success', v_n, '依 AI 向量化使用紀錄估算', (select auth.uid()));
  return jsonb_build_object('records', v_n);
end $$;
revoke all on function public.sync_platform_costs() from public, anon;
grant execute on function public.sync_platform_costs() to authenticated;

-- ── 預設資料 ─────────────────────────────────────────
insert into public.cost_services (id, name, category, billing, currency, unit_price, unit_label, auto_source, note) values
  ('recraft', 'Recraft', 'third_party', 'usage', 'USD', 0.01, '次', 'recraft_vectorize', 'AI 圖片向量化；自動依使用紀錄估算'),
  ('supabase', 'Supabase', 'database', 'subscription', 'USD', null, '月', null, '資料庫、驗證、Edge Functions；請依帳單登錄'),
  ('github-pages', 'GitHub Pages', 'hosting', 'subscription', 'USD', null, '月', null, '網站主機（目前免費）')
on conflict (id) do nothing;
insert into public.exchange_rates (currency, rate_to_twd, effective_date, note)
values ('USD', 32.5, '2026-01-01', '初始匯率，請依實際更新') on conflict do nothing;
