-- ════════════════════════════════════════════════════════════════════
-- AI工具 › 競品分析 › 市場數據（第四階段：AI 市場數據 × 競品功能交叉分析）
--   1. ca_agent_runs 的 Agent 類型加上 market（市場洞察 Agent 的執行紀錄與費用）；只放寬限制，不改既有資料
--   2. mk_guard()：Worker（service role）可讀取市場指標；一般使用者仍需「檢視競品分析」權限
--      重新建立 mk_overview／mk_trend／mk_by_city／mk_seasonality：只把權限檢查換成 mk_guard()，計算邏輯不變
--   3. ca_start_market_insight(專案)：只執行市場洞察（沿用目前的分析次數與結果，不新增一次分析）
--   市場洞察結果存在 ca_results（agent = 'market'，site_id = null），資料表結構不變。
-- ════════════════════════════════════════════════════════════════════

-- ── 1. Agent 類型 ──
alter table public.ca_agent_runs drop constraint if exists ca_agent_runs_agent_check;
alter table public.ca_agent_runs add constraint ca_agent_runs_agent_check
  check (agent in ('master', 'research', 'uiux', 'function', 'design', 'rwd', 'compare', 'optimize', 'market'));

-- ── 2. 市場指標的讀取權限 ──
create or replace function public.mk_guard() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  -- Supabase 依 JWT 判定角色（無法由前端偽造）；Worker 使用 service role
  if coalesce(auth.role(), '') = 'service_role' then return; end if;
  perform public.ca_guard('ai.competitor_view');
end $$;

create or replace function public.mk_overview(p_industries text[], p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a record; months int; months_ly int; cur record; ly record; m_to record; m_prev record; m_ly record;
  peak record; low record; top record; biz record;
begin
  perform public.mk_guard();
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

create or replace function public.mk_trend(p_industries text[], p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a record;
begin
  perform public.mk_guard();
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

create or replace function public.mk_by_city(p_industries text[], p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a record; months int;
begin
  perform public.mk_guard();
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

create or replace function public.mk_seasonality(p_industries text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a record;
begin
  perform public.mk_guard();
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

-- ── 3. 只執行市場洞察 ──
create or replace function public.ca_start_market_insight(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects; v_ai jsonb := public.ca_ai_status();
begin
  select * into r from public.ca_projects where id = p_id for update;
  if not found then perform public.ca_error(404, '找不到這個分析專案', 'NOT_FOUND'); end if;
  if r.settings->>'mode' = 'shots' then perform public.ca_error(409, '截圖分析專案不提供市場洞察', 'CONFLICT'); end if;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中', 'CONFLICT'); end if;
  if r.run_no < 1 or not exists (select 1 from public.ca_results x where x.project_id = p_id and x.run_no = r.run_no) then
    perform public.ca_error(409, '請先完成 AI 分析', 'CONFLICT');
  end if;
  if r.industries is null or jsonb_array_length(coalesce(r.industries->'codes', '[]'::jsonb)) = 0 then
    perform public.ca_error(409, '請先確認產業', 'CONFLICT');
  end if;
  if not coalesce((v_ai->'ai'->>'enabled')::boolean, false) then
    perform public.ca_error(409, 'AI 分析尚未啟用：' || coalesce(v_ai->'ai'->>'reason', ''), 'AI_DISABLED');
  end if;
  update public.ca_projects set status = 'analyzing', updated_at = now(), updated_by = v_uid where id = p_id returning * into r;
  insert into public.ca_jobs (project_id, kind, run_no, payload)
  values (p_id, 'analyze', r.run_no, jsonb_build_object('budgetUsd', r.settings->'budgetUsd', 'agents', jsonb_build_array('market')));
  return public.ca_summary_json(r) || jsonb_build_object('dispatch', true);
end $$;

-- ── 權限 ──
revoke all on function public.mk_guard() from public, anon, authenticated;
revoke all on function public.ca_start_market_insight(uuid) from public, anon;
grant execute on function public.ca_start_market_insight(uuid) to authenticated;
revoke all on function public.mk_overview(text[], date, date), public.mk_trend(text[], date, date), public.mk_by_city(text[], date, date), public.mk_seasonality(text[]) from public, anon;
grant execute on function public.mk_overview(text[], date, date), public.mk_trend(text[], date, date), public.mk_by_city(text[], date, date), public.mk_seasonality(text[]) to authenticated, service_role;
