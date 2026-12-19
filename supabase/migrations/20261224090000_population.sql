-- 市場數據：人口分布與年齡結構（內政部戶政司開放資料 ODRP014「村里戶數、單一年齡人口」）
-- 變更內容（只新增或放寬，不改既有資料）：
--   1. mk_population：每月一份快照，鄉鎮 × 5 歲年齡組 × 男女人數（只存加總，不存村里明細與個人資料）
--   2. 同步：mk_sync_runs 的資料集加上 population；自動排程與手動同步加入人口；mk_sources 新增來源說明
--   3. mk_population(縣市, 年齡起, 年齡迄)：各縣市人口、指定年齡層人數與占比、年增率；所選範圍的年齡結構
create table if not exists public.mk_population (
  stat_month  date not null check (extract(day from stat_month) = 1),
  town_code   text not null,              -- 鄉鎮市區代碼（戶政司區域別代碼前 8 碼）
  county      text not null,
  town        text not null,
  age_band    smallint not null check (age_band between 0 and 100 and age_band % 5 = 0), -- 0＝0–4 歲 … 100＝100 歲以上
  male        int not null check (male >= 0),
  female      int not null check (female >= 0),
  run_id      uuid references public.mk_sync_runs(id) on delete set null,
  primary key (stat_month, town_code, age_band)
);
create index if not exists mk_population_county_idx on public.mk_population (stat_month, county);
alter table public.mk_population enable row level security;
revoke all on public.mk_population from anon, authenticated;
grant select, insert, update, delete on public.mk_population to service_role;

alter table public.mk_sync_runs drop constraint if exists mk_sync_runs_dataset_check;
alter table public.mk_sync_runs add constraint mk_sync_runs_dataset_check check (dataset in ('industries', 'consumption', 'business_counts', 'population'));

insert into public.mk_sources (key, name, agency, url, api_url, grain, measures, definition, update_freq, notes, sort) values
('population', '村里戶數、單一年齡人口', '內政部戶政司', 'https://data.gov.tw/dataset/32973',
 'https://www.ris.gov.tw/rs-opendata/api/v1/datastore/ODRP014', '月 × 鄉鎮市區（戶籍地）× 5 歲年齡組 × 性別',
 '戶籍人口數（系統彙總）',
 '依戶籍登記的現住人口，由村里單一年齡人口加總到鄉鎮市區與 5 歲年齡組；是戶籍地，不一定是實際居住地。',
 '每月', '只保存彙總後的人數，不保存村里明細與個人資料。', 4)
on conflict (key) do update set name = excluded.name, agency = excluded.agency, url = excluded.url, api_url = excluded.api_url, grain = excluded.grain,
  measures = excluded.measures, definition = excluded.definition, update_freq = excluded.update_freq, notes = excluded.notes, sort = excluded.sort;

create or replace function public.mk_sync_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare manage boolean;
begin
  perform public.ca_guard('ai.competitor_view');
  manage := public.has_perm('ai.competitor_manage');
  return jsonb_build_object(
    'sources', public.mk_source_json(array['consumption', 'industries', 'business_counts', 'population']),
    'coverage', jsonb_build_object(
      'consumption', (select jsonb_build_object('from', to_char(min(month), 'YYYY-MM'), 'to', to_char(max(month), 'YYYY-MM'), 'rows', count(*)) from public.mk_consumption_monthly),
      'businessCounts', (select jsonb_build_object('statDate', to_char(max(stat_date), 'YYYY-MM-DD'), 'snapshots', count(distinct stat_date)) from public.mk_business_counts),
      'population', (select jsonb_build_object('latest', to_char(max(stat_month), 'YYYY-MM'), 'snapshots', count(distinct stat_month)) from public.mk_population),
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

create or replace function public.mk_request_sync(p_dataset text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid; d text; added text[] := '{}';
begin
  uid := public.ca_guard('ai.competitor_manage');
  if p_dataset is not null and p_dataset not in ('industries', 'consumption', 'business_counts', 'population') then
    perform public.api_error(400, '不支援的資料集', 'MK_BAD_DATASET');
  end if;
  foreach d in array case when p_dataset is null then array['industries', 'consumption', 'business_counts', 'population'] else array[p_dataset] end loop
    if not exists (select 1 from public.mk_sync_runs where dataset = d and status in ('queued', 'running')) then
      insert into public.mk_sync_runs (dataset, trigger, requested_by) values (d, 'manual', uid);
      added := added || d;
    end if;
  end loop;
  return jsonb_build_object('queued', to_jsonb(added));
end $$;

create or replace function public.mk_worker_enqueue_due(p_min_age interval default '10 days') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d text; added text[] := '{}';
begin
  foreach d in array array['industries', 'consumption', 'business_counts', 'population'] loop
    if not exists (select 1 from public.mk_sync_runs where dataset = d and status in ('queued', 'running'))
       and coalesce((select max(finished_at) from public.mk_sync_runs where dataset = d and status = 'done'), '-infinity') < now() - p_min_age then
      insert into public.mk_sync_runs (dataset, trigger) values (d, 'schedule');
      added := added || d;
    end if;
  end loop;
  return jsonb_build_object('queued', to_jsonb(added));
end $$;

-- 人口分布：各縣市總人口、指定年齡層（p_age_from～p_age_to，以 5 歲組為單位；p_age_to 空白＝以上）人數、占比與年增率（與去年同月比）；
-- 年齡結構：p_county 指定時為該縣市，否則全國
create or replace function public.mk_population(p_county text default null, p_age_from int default 0, p_age_to int default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_m date; v_prev date; v_from int; v_to int; v_counties jsonb; v_bands jsonb; v_total jsonb;
begin
  perform public.mk_guard();
  select max(stat_month) into v_m from public.mk_population;
  if v_m is null then return jsonb_build_object('hasData', false); end if;
  v_from := greatest(0, least(100, coalesce(p_age_from, 0))) / 5 * 5;
  v_to := case when p_age_to is null or p_age_to >= 100 then 100 else greatest(v_from, p_age_to / 5 * 5) end;
  v_prev := (v_m - interval '12 months')::date;
  if not exists (select 1 from public.mk_population where stat_month = v_prev) then v_prev := null; end if;
  if p_county is not null and not exists (select 1 from public.mk_population where stat_month = v_m and county = p_county) then
    perform public.api_error(400, '找不到這個縣市', 'MK_BAD_COUNTY');
  end if;

  with cur as (
    select county, sum(male + female) total, sum(male + female) filter (where age_band between v_from and v_to) target
    from public.mk_population where stat_month = v_m group by county
  ), prev as (
    select county, sum(male + female) filter (where age_band between v_from and v_to) target
    from public.mk_population where stat_month = v_prev group by county
  ), nat as (select sum(target) t from cur)
  select coalesce(jsonb_agg(jsonb_build_object('county', c.county, 'total', c.total, 'target', c.target,
      'share', round(c.target::numeric / nullif(c.total, 0), 4),
      'ofNation', round(c.target::numeric / nullif((select t from nat), 0), 4),
      'yoy', case when p.target > 0 then round((c.target - p.target)::numeric / p.target, 4) end)
    order by c.target desc, c.county), '[]'::jsonb)
  into v_counties from cur c left join prev p on p.county = c.county;

  select jsonb_build_object('total', sum(male + female), 'target', sum(male + female) filter (where age_band between v_from and v_to),
      'targetPrev', (select sum(male + female) from public.mk_population where stat_month = v_prev and age_band between v_from and v_to and (p_county is null or county = p_county)))
    into v_total from public.mk_population where stat_month = v_m and (p_county is null or county = p_county);

  select coalesce(jsonb_agg(jsonb_build_object('band', age_band, 'male', m, 'female', f) order by age_band), '[]'::jsonb) into v_bands from (
    select age_band, sum(male) m, sum(female) f from public.mk_population where stat_month = v_m and (p_county is null or county = p_county) group by age_band) b;

  return jsonb_build_object('hasData', true, 'statMonth', to_char(v_m, 'YYYY-MM'), 'prevMonth', to_char(v_prev, 'YYYY-MM'),
    'county', p_county, 'ageFrom', v_from, 'ageTo', case when v_to >= 100 then null else v_to + 4 end,
    'totals', v_total, 'counties', v_counties, 'bands', v_bands,
    'source', jsonb_build_object('name', '村里戶數、單一年齡人口', 'agency', '內政部戶政司', 'url', 'https://data.gov.tw/dataset/32973', 'note', '戶籍地人口，不一定是實際居住地'));
end $$;

revoke all on function public.mk_population(text, int, int) from public, anon;
grant execute on function public.mk_population(text, int, int) to authenticated, service_role;
revoke all on function public.mk_sync_status(), public.mk_request_sync(text) from public, anon;
grant execute on function public.mk_sync_status(), public.mk_request_sync(text) to authenticated;
revoke all on function public.mk_worker_enqueue_due(interval) from public, anon, authenticated;
grant execute on function public.mk_worker_enqueue_due(interval) to service_role;
