-- ════════════════════════════════════════════════════════════════════
-- AI工具 › 競品分析 › 市場數據（第一階段：資料層）
--   全站共用的政府公開市場資料，不屬於任何專案：
--     mk_sources              資料來源說明（機關、網址、統計口徑、計算方式、更新頻率）
--     mk_industries           稅務行業分類（中類／合併類／細類）與消費資料對照
--     mk_consumption_monthly  電子發票消費：月 × 縣市（商家所在地）× 行業 × 有無載具 → 金額、張數
--     mk_business_counts      營業家數：統計日 × 行業代號（6 碼）× 縣市（只存彙總，不存個別營業人）
--     mk_sync_runs            資料同步紀錄兼佇列（Worker 以 SKIP LOCKED 領取，失敗自動重試）
-- 規則：
--   * 數值一律由 SQL 計算（mk_overview／mk_trend／mk_by_city／mk_seasonality），AI 與前端只讀結果。
--   * 前端只能呼叫 mk_* 讀取 RPC（security definer，函式內檢查權限）；資料表不開放直接存取。
--   * 只有 Worker（service role）寫入資料；同步由 mk_request_sync（管理者）或 mk_worker_enqueue_due（排程）排入。
--   * 資料庫中沒有的期間或行業一律回傳 null／空陣列，不推估。
--   * 消費資料集的行業以名稱提供，且 45／46（批發業）、47／48（零售業）合併為同一名稱，
--     因此以合併代碼 45-46、47-48 表示，無法再拆分。
-- ════════════════════════════════════════════════════════════════════

-- ── 資料表 ──────────────────────────────────────────────────────────
create table public.mk_sources (
  key          text primary key,
  name         text not null,
  agency       text not null,
  url          text not null,
  api_url      text,
  grain        text not null,          -- 統計粒度
  measures     text not null,          -- 提供的數值
  definition   text not null,          -- 統計口徑與計算方式
  update_freq  text not null,
  notes        text,
  sort         int not null default 0
);

create table public.mk_industries (
  code             text primary key,  -- 中類 2 碼、合併類 45-46／47-48、細類 6 碼
  name             text not null,
  level            text not null check (level in ('mid', 'group', 'fine')),
  parent_code      text,              -- 細類 → 中類；中類 45／46／47／48 → 合併類
  consumption_code text,              -- 查消費資料時使用的代碼（中類本身或合併類）
  has_consumption  boolean not null default false,
  sort             int not null default 0,
  updated_at       timestamptz not null default now()
);
create index mk_industries_parent_idx on public.mk_industries (parent_code);

create table public.mk_sync_runs (
  id            uuid primary key default gen_random_uuid(),
  dataset       text not null check (dataset in ('industries', 'consumption', 'business_counts')),
  status        text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  trigger       text not null default 'manual' check (trigger in ('manual', 'schedule')),
  requested_by  uuid,
  attempts      int not null default 0,
  max_attempts  int not null default 3,
  not_before    timestamptz not null default now(),
  locked_by     text,
  heartbeat_at  timestamptz,
  rows          int,
  latest_month  date,                  -- 資料最新月份（消費資料）或統計日（營業家數）
  warning       text,                  -- 例：筆數比上次少 30% 以上，未覆蓋舊資料
  error         text,
  detail        jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  started_at    timestamptz,
  finished_at   timestamptz
);
create index mk_sync_runs_queue_idx on public.mk_sync_runs (not_before) where status = 'queued';
create index mk_sync_runs_dataset_idx on public.mk_sync_runs (dataset, created_at desc);

create table public.mk_consumption_monthly (
  month          date not null check (extract(day from month) = 1),
  city_code      text not null,
  city_name      text not null,
  industry_code  text not null,
  with_carrier   boolean not null,
  amount         numeric(20, 0) not null check (amount >= 0),
  invoices       bigint not null check (invoices >= 0),
  run_id         uuid references public.mk_sync_runs(id) on delete set null,
  primary key (month, city_code, industry_code, with_carrier)
);
create index mk_consumption_industry_idx on public.mk_consumption_monthly (industry_code, month);

create table public.mk_business_counts (
  stat_date      date not null,
  industry_code  text not null,        -- 稅籍登記行業代號（6 碼）
  city_name      text not null,
  businesses     int not null check (businesses >= 0),
  run_id         uuid references public.mk_sync_runs(id) on delete set null,
  primary key (stat_date, industry_code, city_name)
);

-- 開啟 RLS、不開放直接存取（只能透過 RPC；Worker 使用 service role）
do $$
declare t text;
begin
  foreach t in array array['mk_sources', 'mk_industries', 'mk_sync_runs', 'mk_consumption_monthly', 'mk_business_counts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ── 資料來源說明 ────────────────────────────────────────────────────
insert into public.mk_sources (key, name, agency, url, api_url, grain, measures, definition, update_freq, notes, sort) values
('consumption', '消費通路發票統計', '財政部財政資訊中心', 'https://www.einvoice.nat.gov.tw/portal/ods/ODS318E/einvoice_open_data',
 'https://dataset.einvoice.nat.gov.tw/ods/portal/api/v1/ConsumpInvoiceStatic', '月 × 縣市（商家所在地）× 稅務行業中類 × 有無使用載具',
 '電子發票金額、電子發票張數',
 '電子發票開立金額與張數加總；平均每張金額 = 金額 ÷ 張數。只涵蓋開立電子發票的交易，未開立發票（如代收轉付收據）不在統計內，不等於產業營業額。',
 '每月', '45／46（批發業）、47／48（零售業）在本資料集合併為同一名稱，無法拆分。', 1),
('industries', '行業別電子發票開立統計', '財政部財政資訊中心', 'https://www.einvoice.nat.gov.tw/portal/ods/ODS318E/einvoice_open_data',
 'https://dataset.einvoice.nat.gov.tw/ods/portal/api/v1/DonateScaleByBusiCd', '月 × 稅務行業中類（2 碼）',
 '電子發票張數', '用於建立行業代碼與名稱對照，並與消費資料的全國總張數對帳。', '每月', null, 2),
('business_counts', '全國營業(稅籍)登記資料集', '財政部財政資訊中心', 'https://data.gov.tw/dataset/9400',
 'https://eip.fia.gov.tw/data/BGMOPEN1.zip', '統計日 × 行業代號（6 碼）× 縣市（營業地址）',
 '營業家數（系統彙總）',
 '依營業中的稅籍登記資料，以主行業代號與營業地址縣市彙總家數；只有目前營業中的家數，沒有歷史資料，系統自同步日起累積快照。',
 '每日（系統每月取一次快照）', '原始檔只用於彙總，不保存個別營業人資料。', 3)
on conflict (key) do update set name = excluded.name, agency = excluded.agency, url = excluded.url, api_url = excluded.api_url, grain = excluded.grain,
  measures = excluded.measures, definition = excluded.definition, update_freq = excluded.update_freq, notes = excluded.notes, sort = excluded.sort;

-- ── 內部輔助 ────────────────────────────────────────────────────────
-- 行業代號 → 查消費資料用的代碼（45／46 → 45-46、47／48 → 47-48，其餘取前 2 碼）
create or replace function public.mk_consumption_code_of(p_code text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_code in ('45-46', '47-48') then p_code
    when left(p_code, 2) in ('45', '46') then '45-46'
    when left(p_code, 2) in ('47', '48') then '47-48'
    else left(p_code, 2) end
$$;

-- 驗證並整理查詢條件：行業（1–10 個，必須有消費資料）與期間（預設最新 12 個月）
create or replace function public.mk_args(p_industries text[], p_from date, p_to date)
returns table (codes text[], d_from date, d_to date, latest date)
language plpgsql stable security definer set search_path = '' as $$
declare c text[]; l date; f date; t date;
begin
  select coalesce(array_agg(distinct public.mk_consumption_code_of(x)), '{}') into c
  from unnest(coalesce(p_industries, '{}')) x where nullif(trim(x), '') is not null;
  if cardinality(c) = 0 then perform public.api_error(400, '請選擇產業', 'MK_NO_INDUSTRY'); end if;
  if cardinality(c) > 10 then perform public.api_error(400, '一次最多選擇 10 個產業', 'MK_TOO_MANY'); end if;
  if exists (select 1 from unnest(c) x where not exists (select 1 from public.mk_industries i where i.code = x and i.has_consumption)) then
    perform public.api_error(400, '所選產業沒有電子發票消費資料', 'MK_NO_DATA_INDUSTRY');
  end if;
  select max(m.month) into l from public.mk_consumption_monthly m where m.industry_code = any(c);
  t := coalesce(date_trunc('month', p_to)::date, l);
  f := coalesce(date_trunc('month', p_from)::date, (t - interval '11 months')::date);
  if f > t then perform public.api_error(400, '開始月份不能晚於結束月份', 'MK_BAD_PERIOD'); end if;
  return query select c, f, t, l;
end $$;

-- 來源資訊（附在每個 RPC 結果中）
create or replace function public.mk_source_json(p_keys text[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'key', s.key, 'name', s.name, 'agency', s.agency, 'url', s.url, 'definition', s.definition, 'updateFreq', s.update_freq, 'notes', s.notes,
    'lastSyncedAt', (select public.ca_ms(max(r.finished_at)) from public.mk_sync_runs r where r.dataset = s.key and r.status = 'done')
  ) order by s.sort), '[]'::jsonb)
  from public.mk_sources s where s.key = any(p_keys)
$$;

-- ── 前端 RPC（需要「檢視競品分析」權限） ────────────────────────────
-- 可選產業：中類與合併類，標示有無消費資料與資料期間
create or replace function public.mk_industry_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ca_guard('ai.competitor_view');
  return (
    select coalesce(jsonb_agg(jsonb_build_object('code', i.code, 'name', i.name, 'level', i.level, 'parent', i.parent_code,
      'hasConsumption', i.has_consumption, 'from', r.min_month, 'to', r.max_month) order by i.sort, i.code), '[]'::jsonb)
    from public.mk_industries i
    left join lateral (
      select to_char(min(m.month), 'YYYY-MM') min_month, to_char(max(m.month), 'YYYY-MM') max_month
      from public.mk_consumption_monthly m where m.industry_code = i.code
    ) r on true
    where i.level in ('mid', 'group')
  );
end $$;

-- 市場概況：期間總額、張數、平均、最新月 MoM／YoY、期間 YoY（同期間資料完整才計算）、高峰／低谷月、最高縣市、載具占比、營業家數
create or replace function public.mk_overview(p_industries text[], p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a record; months int; months_ly int; cur record; ly record; m_to record; m_prev record; m_ly record;
  peak record; low record; top record; biz record;
begin
  perform public.ca_guard('ai.competitor_view');
  select * into a from public.mk_args(p_industries, p_from, p_to);
  if a.latest is null then
    return jsonb_build_object('industries', a.codes, 'hasData', false, 'sources', public.mk_source_json(array['consumption']));
  end if;
  months := (extract(year from age(a.d_to, a.d_from)) * 12 + extract(month from age(a.d_to, a.d_from)))::int + 1;

  select sum(amount) amount, sum(invoices) invoices, count(distinct month) n,
         sum(amount) filter (where with_carrier) carrier_amount
    into cur from public.mk_consumption_monthly where industry_code = any(a.codes) and month between a.d_from and a.d_to;
  select sum(amount) amount, sum(invoices) invoices, count(distinct month) n
    into ly from public.mk_consumption_monthly where industry_code = any(a.codes)
    and month between (a.d_from - interval '1 year')::date and (a.d_to - interval '1 year')::date;
  months_ly := ly.n;

  select sum(amount) amount into m_to from public.mk_consumption_monthly where industry_code = any(a.codes) and month = a.d_to;
  select sum(amount) amount into m_prev from public.mk_consumption_monthly where industry_code = any(a.codes) and month = (a.d_to - interval '1 month')::date;
  select sum(amount) amount into m_ly from public.mk_consumption_monthly where industry_code = any(a.codes) and month = (a.d_to - interval '1 year')::date;

  select month, sum(amount) amount into peak from public.mk_consumption_monthly
    where industry_code = any(a.codes) and month between a.d_from and a.d_to group by month order by 2 desc, 1 limit 1;
  select month, sum(amount) amount into low from public.mk_consumption_monthly
    where industry_code = any(a.codes) and month between a.d_from and a.d_to group by month order by 2 asc, 1 limit 1;
  select city_name, sum(amount) amount into top from public.mk_consumption_monthly
    where industry_code = any(a.codes) and month between a.d_from and a.d_to group by city_name order by 2 desc, 1 limit 1;

  select b.stat_date, sum(b.businesses) n into biz from public.mk_business_counts b
    where b.stat_date = (select max(stat_date) from public.mk_business_counts)
      and public.mk_consumption_code_of(b.industry_code) = any(a.codes)
    group by b.stat_date;

  return jsonb_build_object(
    'industries', a.codes, 'hasData', coalesce(cur.n, 0) > 0,
    'period', jsonb_build_object('from', to_char(a.d_from, 'YYYY-MM'), 'to', to_char(a.d_to, 'YYYY-MM'), 'months', months, 'monthsWithData', coalesce(cur.n, 0)),
    'latestMonth', to_char(a.latest, 'YYYY-MM'),
    'amount', cur.amount, 'invoices', cur.invoices,
    'avgPerInvoice', case when cur.invoices > 0 then round(cur.amount / cur.invoices, 1) end,
    'carrierShare', case when cur.amount > 0 then round(coalesce(cur.carrier_amount, 0) / cur.amount, 4) end,
    'mom', case when m_prev.amount > 0 and m_to.amount is not null then round((m_to.amount - m_prev.amount) / m_prev.amount, 4) end,
    'yoyMonth', case when m_ly.amount > 0 and m_to.amount is not null then round((m_to.amount - m_ly.amount) / m_ly.amount, 4) end,
    -- 期間 YoY：今年與去年同期間的月份都齊全才計算
    'yoyPeriod', case when cur.n = months and months_ly = months and ly.amount > 0 then round((cur.amount - ly.amount) / ly.amount, 4) end,
    'peakMonth', case when peak.month is not null then jsonb_build_object('month', to_char(peak.month, 'YYYY-MM'), 'amount', peak.amount) end,
    'lowMonth', case when low.month is not null then jsonb_build_object('month', to_char(low.month, 'YYYY-MM'), 'amount', low.amount) end,
    'topCity', case when top.city_name is not null then jsonb_build_object('city', top.city_name, 'amount', top.amount,
      'share', case when cur.amount > 0 then round(top.amount / cur.amount, 4) end) end,
    'businesses', case when biz.stat_date is not null then jsonb_build_object('count', biz.n, 'statDate', to_char(biz.stat_date, 'YYYY-MM-DD')) end,
    'sources', public.mk_source_json(array['consumption', 'business_counts'])
  );
end $$;

-- 每月趨勢：金額、張數、平均、去年同月、MoM、YoY
create or replace function public.mk_trend(p_industries text[], p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a record;
begin
  perform public.ca_guard('ai.competitor_view');
  select * into a from public.mk_args(p_industries, p_from, p_to);
  return jsonb_build_object(
    'industries', a.codes, 'period', jsonb_build_object('from', to_char(a.d_from, 'YYYY-MM'), 'to', to_char(a.d_to, 'YYYY-MM')),
    'latestMonth', to_char(a.latest, 'YYYY-MM'),
    'rows', coalesce((
      with m as (
        select month, sum(amount) amount, sum(invoices) invoices from public.mk_consumption_monthly
        where industry_code = any(a.codes) and month between (a.d_from - interval '1 year')::date and a.d_to group by month
      )
      select jsonb_agg(jsonb_build_object(
        'month', to_char(c.month, 'YYYY-MM'), 'amount', c.amount, 'invoices', c.invoices,
        'avgPerInvoice', case when c.invoices > 0 then round(c.amount / c.invoices, 1) end,
        'amountLastYear', l.amount,
        'mom', case when p.amount > 0 then round((c.amount - p.amount) / p.amount, 4) end,
        'yoy', case when l.amount > 0 then round((c.amount - l.amount) / l.amount, 4) end
      ) order by c.month)
      from m c
      left join m p on p.month = (c.month - interval '1 month')::date
      left join m l on l.month = (c.month - interval '1 year')::date
      where c.month between a.d_from and a.d_to
    ), '[]'::jsonb),
    'sources', public.mk_source_json(array['consumption'])
  );
end $$;

-- 縣市分布（商家所在地）：金額、張數、平均、占比、期間 YoY（去年同期間月份齊全才計算）、排名
create or replace function public.mk_by_city(p_industries text[], p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a record; months int;
begin
  perform public.ca_guard('ai.competitor_view');
  select * into a from public.mk_args(p_industries, p_from, p_to);
  months := (extract(year from age(a.d_to, a.d_from)) * 12 + extract(month from age(a.d_to, a.d_from)))::int + 1;
  return jsonb_build_object(
    'industries', a.codes, 'period', jsonb_build_object('from', to_char(a.d_from, 'YYYY-MM'), 'to', to_char(a.d_to, 'YYYY-MM')),
    'location', 'merchant',
    'rows', coalesce((
      with cur as (
        select city_code, city_name, sum(amount) amount, sum(invoices) invoices, count(distinct month) n from public.mk_consumption_monthly
        where industry_code = any(a.codes) and month between a.d_from and a.d_to group by city_code, city_name
      ), ly as (
        select city_code, sum(amount) amount, count(distinct month) n from public.mk_consumption_monthly
        where industry_code = any(a.codes) and month between (a.d_from - interval '1 year')::date and (a.d_to - interval '1 year')::date group by city_code
      ), tot as (select sum(amount) s from cur)
      select jsonb_agg(jsonb_build_object(
        'rank', r.rk, 'cityCode', r.city_code, 'city', r.city_name, 'amount', r.amount, 'invoices', r.invoices,
        'avgPerInvoice', case when r.invoices > 0 then round(r.amount / r.invoices, 1) end,
        'share', case when r.s > 0 then round(r.amount / r.s, 4) end,
        'yoy', case when r.n = months and r.ly_n = months and r.ly_amount > 0 then round((r.amount - r.ly_amount) / r.ly_amount, 4) end
      ) order by r.rk)
      from (
        select c.*, l.amount ly_amount, l.n ly_n, t.s, rank() over (order by c.amount desc) rk
        from cur c left join ly l using (city_code) cross join tot t
      ) r
    ), '[]'::jsonb),
    'sources', public.mk_source_json(array['consumption'])
  );
end $$;

-- 淡旺季：全部資料的年 × 月金額；各月份平均與季節指數（月平均 ÷ 全部月份平均，只用完整年度計算）
create or replace function public.mk_seasonality(p_industries text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a record;
begin
  perform public.ca_guard('ai.competitor_view');
  select * into a from public.mk_args(p_industries, null, null);
  return jsonb_build_object(
    'industries', a.codes, 'latestMonth', to_char(a.latest, 'YYYY-MM'),
    'cells', coalesce((
      select jsonb_agg(jsonb_build_object('year', y, 'month', mo, 'amount', amount, 'invoices', invoices) order by y, mo)
      from (
        select extract(year from month)::int y, extract(month from month)::int mo, sum(amount) amount, sum(invoices) invoices
        from public.mk_consumption_monthly where industry_code = any(a.codes) group by 1, 2
      ) x
    ), '[]'::jsonb),
    'completeYears', coalesce((
      select jsonb_agg(y order by y) from (
        select extract(year from month)::int y from public.mk_consumption_monthly where industry_code = any(a.codes)
        group by 1 having count(distinct month) = 12
      ) x
    ), '[]'::jsonb),
    'index', coalesce((
      with yrs as (
        select extract(year from month)::int y from public.mk_consumption_monthly where industry_code = any(a.codes)
        group by 1 having count(distinct month) = 12
      ), m as (
        select extract(month from month)::int mo, extract(year from month)::int y, sum(amount) amount
        from public.mk_consumption_monthly where industry_code = any(a.codes) and extract(year from month)::int in (select y from yrs) group by 1, 2
      ), avg_all as (select avg(amount) v from m)
      select jsonb_agg(jsonb_build_object('month', s.mo, 'avgAmount', round(s.v, 0), 'index', case when t.v > 0 then round(s.v / t.v, 3) end) order by s.mo)
      from (select mo, avg(amount) v from m group by mo) s cross join avg_all t
    ), '[]'::jsonb),
    'sources', public.mk_source_json(array['consumption'])
  );
end $$;

-- 資料來源與同步狀態（資料來源說明人人可看；同步紀錄與錯誤只給管理者）
create or replace function public.mk_sync_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare manage boolean;
begin
  perform public.ca_guard('ai.competitor_view');
  manage := public.has_perm('ai.competitor_manage');
  return jsonb_build_object(
    'sources', public.mk_source_json(array['consumption', 'industries', 'business_counts']),
    'coverage', jsonb_build_object(
      'consumption', (select jsonb_build_object('from', to_char(min(month), 'YYYY-MM'), 'to', to_char(max(month), 'YYYY-MM'), 'rows', count(*)) from public.mk_consumption_monthly),
      'businessCounts', (select jsonb_build_object('statDate', to_char(max(stat_date), 'YYYY-MM-DD'), 'snapshots', count(distinct stat_date)) from public.mk_business_counts),
      'industries', (select count(*) from public.mk_industries)
    ),
    'canManage', manage,
    'runs', case when manage then coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'dataset', r.dataset, 'status', r.status, 'trigger', r.trigger, 'attempts', r.attempts,
        'rows', r.rows, 'latest', to_char(r.latest_month, 'YYYY-MM-DD'), 'warning', r.warning, 'error', r.error,
        'createdAt', public.ca_ms(r.created_at), 'finishedAt', public.ca_ms(r.finished_at)) order by r.created_at desc)
      from (select * from public.mk_sync_runs order by created_at desc limit 30) r
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end $$;

-- 手動要求同步（需要「建立與執行競品分析」權限）；已有排隊或執行中的同一資料集不重複排入
create or replace function public.mk_request_sync(p_dataset text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid; d text; added text[] := '{}';
begin
  uid := public.ca_guard('ai.competitor_manage');
  if p_dataset is not null and p_dataset not in ('industries', 'consumption', 'business_counts') then
    perform public.api_error(400, '不支援的資料集', 'MK_BAD_DATASET');
  end if;
  foreach d in array case when p_dataset is null then array['industries', 'consumption', 'business_counts'] else array[p_dataset] end loop
    if not exists (select 1 from public.mk_sync_runs where dataset = d and status in ('queued', 'running')) then
      insert into public.mk_sync_runs (dataset, trigger, requested_by) values (d, 'manual', uid);
      added := added || d;
    end if;
  end loop;
  return jsonb_build_object('queued', to_jsonb(added));
end $$;

-- ── Worker（service role） ──────────────────────────────────────────
-- 排程呼叫：上次成功同步超過 p_min_age 的資料集排入佇列
create or replace function public.mk_worker_enqueue_due(p_min_age interval default '10 days') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d text; added text[] := '{}';
begin
  foreach d in array array['industries', 'consumption', 'business_counts'] loop
    if not exists (select 1 from public.mk_sync_runs where dataset = d and status in ('queued', 'running'))
       and coalesce((select max(finished_at) from public.mk_sync_runs where dataset = d and status = 'done'), '-infinity') < now() - p_min_age then
      insert into public.mk_sync_runs (dataset, trigger) values (d, 'schedule');
      added := added || d;
    end if;
  end loop;
  return jsonb_build_object('queued', to_jsonb(added));
end $$;

-- 領取下一個同步任務：逾時（30 分鐘沒有 heartbeat）的任務先放回佇列或標記失敗；行業對照優先
create or replace function public.mk_worker_claim_sync(p_worker text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.mk_sync_runs;
begin
  update public.mk_sync_runs set
    status = case when attempts < max_attempts then 'queued' else 'failed' end,
    error = case when attempts < max_attempts then error else coalesce(error, 'Worker 逾時沒有回應') end,
    finished_at = case when attempts < max_attempts then null else now() end,
    locked_by = null
  where status = 'running' and heartbeat_at < now() - interval '30 minutes';

  select * into r from public.mk_sync_runs where status = 'queued' and not_before <= now()
  order by case dataset when 'industries' then 0 else 1 end, created_at
  for update skip locked limit 1;
  if r.id is null then return null; end if;
  update public.mk_sync_runs set status = 'running', attempts = attempts + 1, locked_by = p_worker, heartbeat_at = now(),
    started_at = coalesce(started_at, now()), error = null
  where id = r.id returning * into r;
  return to_jsonb(r);
end $$;

create or replace function public.mk_worker_touch_sync(p_id uuid) returns boolean
language sql security definer set search_path = '' as $$
  update public.mk_sync_runs set heartbeat_at = now() where id = p_id and status = 'running' returning true
$$;

-- 結束同步：失敗且尚可重試 → 依次數延後 10、20 分鐘重新排入
create or replace function public.mk_worker_finish_sync(p_id uuid, p_status text, p_rows int default null, p_latest date default null,
  p_warning text default null, p_error text default null, p_detail jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.mk_sync_runs;
begin
  if p_status not in ('done', 'failed') then raise exception 'bad status %', p_status; end if;
  select * into r from public.mk_sync_runs where id = p_id for update;
  if r.id is null or r.status <> 'running' then return null; end if;
  if p_status = 'failed' and r.attempts < r.max_attempts then
    update public.mk_sync_runs set status = 'queued', not_before = now() + (r.attempts * interval '10 minutes'), locked_by = null,
      error = left(p_error, 2000), detail = coalesce(p_detail, detail)
    where id = p_id returning * into r;
  else
    update public.mk_sync_runs set status = p_status, rows = p_rows, latest_month = p_latest, warning = left(p_warning, 2000),
      error = left(p_error, 2000), detail = coalesce(p_detail, detail), finished_at = now(), locked_by = null
    where id = p_id returning * into r;
  end if;
  return to_jsonb(r);
end $$;

-- ── 函式權限 ────────────────────────────────────────────────────────
do $$
declare fn text;
begin
  for fn in
    select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'mk\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
  end loop;
end $$;
grant execute on function
  public.mk_industry_list(), public.mk_overview(text[], date, date), public.mk_trend(text[], date, date),
  public.mk_by_city(text[], date, date), public.mk_seasonality(text[]), public.mk_sync_status(), public.mk_request_sync(text)
to authenticated;
grant execute on function
  public.mk_worker_enqueue_due(interval), public.mk_worker_claim_sync(text), public.mk_worker_touch_sync(uuid),
  public.mk_worker_finish_sync(uuid, text, int, date, text, text, jsonb)
to service_role;
grant select, insert, update, delete on public.mk_sources, public.mk_industries, public.mk_sync_runs,
  public.mk_consumption_monthly, public.mk_business_counts to service_role;
