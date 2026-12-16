-- 新進入者（稅籍登記「設立日期」）
-- 變更內容（只新增，不修改既有資料表與函式）：
--   1. mk_business_setups：各行業（稅籍 6 碼）× 縣市 × 設立月份的營業中家數；Worker 每次同步稅籍資料時整批覆蓋（只保留最新快照、近 36 個月）
--   2. mk_new_entrants(產業代碼)：近 12 個月與前 12 個月的新設立家數、全部行業同期基準、新設立最多的縣市（需要「檢視競品分析」權限，Worker 以 service role 讀取）
-- 口徑：稅籍資料只包含營業中的店家，早年設立已停業的不在資料中，前 12 個月會偏少；因此以「全部行業同期比值」為基準相除，抵銷大部分偏差

create table public.mk_business_setups (
  industry_code  text not null,        -- 稅籍登記行業代號（6 碼）
  city_name      text not null,
  setup_month    date not null check (setup_month = date_trunc('month', setup_month)::date),
  businesses     int not null check (businesses > 0),
  stat_date      date not null,        -- 資料快照日期（同步日）
  run_id         uuid references public.mk_sync_runs(id) on delete set null,
  primary key (industry_code, city_name, setup_month)
);
create index mk_business_setups_month_idx on public.mk_business_setups (setup_month);

alter table public.mk_business_setups enable row level security;
revoke all on public.mk_business_setups from anon, authenticated;
grant select, insert, update, delete on public.mk_business_setups to service_role;

-- 新進入者：以最新快照月份的前一個月為最後一個完整月份
create or replace function public.mk_new_entrants(p_industries text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_stat date; v_to date; r record; b record; v_cities jsonb; v_series jsonb; v_codes text[];
begin
  perform public.mk_guard();
  select coalesce(array_agg(distinct public.mk_consumption_code_of(x)), '{}') into v_codes from unnest(coalesce(p_industries, '{}')) x;
  select max(stat_date) into v_stat from public.mk_business_setups;
  if v_stat is null or cardinality(v_codes) = 0 then
    return jsonb_build_object('industries', v_codes, 'hasData', false);
  end if;
  v_to := (date_trunc('month', v_stat) - interval '1 month')::date;
  -- 產業：近 12 個月、前 12 個月
  select coalesce(sum(businesses) filter (where setup_month > (v_to - interval '12 months')::date and setup_month <= v_to), 0) recent,
         coalesce(sum(businesses) filter (where setup_month > (v_to - interval '24 months')::date and setup_month <= (v_to - interval '12 months')::date), 0) previous
    into r from public.mk_business_setups where public.mk_consumption_code_of(industry_code) = any(v_codes);
  -- 基準：全部行業同期
  select coalesce(sum(businesses) filter (where setup_month > (v_to - interval '12 months')::date and setup_month <= v_to), 0) recent,
         coalesce(sum(businesses) filter (where setup_month > (v_to - interval '24 months')::date and setup_month <= (v_to - interval '12 months')::date), 0) previous
    into b from public.mk_business_setups;
  select coalesce(jsonb_agg(jsonb_build_object('city', city_name, 'recent', n) order by n desc, city_name), '[]'::jsonb) into v_cities from (
    select city_name, sum(businesses) n from public.mk_business_setups
    where public.mk_consumption_code_of(industry_code) = any(v_codes) and setup_month > (v_to - interval '12 months')::date and setup_month <= v_to
    group by city_name order by 2 desc, 1 limit 3) c;
  select coalesce(jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'businesses', coalesce(n, 0)) order by m), '[]'::jsonb) into v_series from (
    select gs::date m, (select sum(businesses) from public.mk_business_setups s where s.setup_month = gs::date and public.mk_consumption_code_of(s.industry_code) = any(v_codes)) n
    from generate_series((v_to - interval '23 months')::date, v_to, interval '1 month') gs) t;
  return jsonb_build_object(
    'industries', v_codes, 'hasData', true, 'statDate', to_char(v_stat, 'YYYY-MM-DD'),
    'period', jsonb_build_object('recentFrom', to_char(v_to - interval '11 months', 'YYYY-MM'), 'recentTo', to_char(v_to, 'YYYY-MM'),
      'previousFrom', to_char(v_to - interval '23 months', 'YYYY-MM'), 'previousTo', to_char(v_to - interval '12 months', 'YYYY-MM')),
    'recent', r.recent, 'previous', r.previous,
    'ratio', case when r.previous > 0 then round(r.recent::numeric / r.previous, 4) end,
    'baseline', jsonb_build_object('recent', b.recent, 'previous', b.previous, 'ratio', case when b.previous > 0 then round(b.recent::numeric / b.previous, 4) end),
    -- 相對指數：產業比值 ÷ 全部行業比值（> 1 表示新設立增加得比整體快）
    'index', case when r.previous > 0 and b.previous > 0 and b.recent > 0 then round((r.recent::numeric / r.previous) / (b.recent::numeric / b.previous), 4) end,
    'topCities', v_cities, 'monthly', v_series,
    'source', jsonb_build_object('name', '全國營業(稅籍)登記資料集', 'url', 'https://data.gov.tw/dataset/9400', 'note', '只包含營業中的店家；以全部行業同期比值為基準')
  );
end $$;

revoke all on function public.mk_new_entrants(text[]) from public, anon;
grant execute on function public.mk_new_entrants(text[]) to authenticated, service_role;
