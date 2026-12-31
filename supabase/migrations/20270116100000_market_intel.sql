-- AI 市場情報中心（第 1 階段）：追蹤主題、市場指標時間序列、權限
-- - 追蹤主題（mi_topics）：產業、地區、品牌、商品、關鍵字、排除字、來源、更新頻率、預警條件、要看的指標；可關聯競品專案
-- - 市場指標（mi_series）：匯率、原油、黃金（FinMind）、上市公司月營收與產業合計（TWSE OpenAPI）；只存官方數值，不推估
--   由 Worker 透過既有的 mk_sync_runs 佇列同步（新增資料集 fx_commodity、twse_revenue）
-- - 政府市場數據（mk_*）與競品分析共用：mk_guard() 改為「檢視競品分析」或「檢視市場情報」皆可讀取（全國統計資料，不含專案資料）
-- - 所有資料表啟用 RLS 並撤銷直接存取，只能透過下方 RPC
-- - 可重複執行
begin;

-- 1. 權限
insert into public.permissions (key, "group", label, description, sort) values
  ('market.view', 'AI工具', '檢視市場情報', '查看 AI 市場情報中心與自己（或共用）的追蹤主題', 330),
  ('market.manage', 'AI工具', '管理市場情報', '管理所有追蹤主題、手動同步市場指標', 331)
on conflict (key) do update set "group" = excluded."group", label = excluded.label, description = excluded.description, sort = excluded.sort;
insert into public.role_permissions (role_id, permission_key) values ('admin', 'market.view'), ('admin', 'market.manage'), ('manager', 'market.view')
on conflict do nothing;

-- 2. 追蹤主題
create table if not exists public.mi_topics (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid references public.profiles(id) on delete set null,
  name        text not null check (char_length(btrim(name)) between 1 and 60),
  shared      boolean not null default false,               -- true：所有「檢視市場情報」的人都看得到
  industries  text[] not null default '{}',                 -- mk_industries 代碼（稅務行業中類／合併類）
  regions     text[] not null default '{TW}',               -- TW、JP、CN、US、GLOBAL…
  brands      text[] not null default '{}',
  products    text[] not null default '{}',
  keywords    text[] not null default '{}',
  excludes    text[] not null default '{}',
  sources     text[] not null default '{news,gov,finance}', -- news（Tavily）、web（Serper 補充）、gov（政府開放資料）、finance（FinMind、TWSE）
  frequency   text not null default 'daily' check (frequency in ('daily', 'weekly', 'manual')),
  alerts      jsonb not null default '{}'::jsonb,           -- { minImportance, indicators: [{ key, changePct }] }
  indicators  text[] not null default '{}',                 -- mi_series 的指標鍵（fx:USD、oil:Brent、gold）
  companies   text[] not null default '{}',                 -- 上市公司代號（月營收）
  project_id  uuid references public.ca_projects(id) on delete set null, -- 由競品分析專案建立時記錄
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists mi_topics_owner_idx on public.mi_topics (owner);
alter table public.mi_topics enable row level security;
revoke all on public.mi_topics from anon, authenticated;

-- 3. 指標目錄與時間序列
create table if not exists public.mi_indicators (
  key       text primary key check (key ~ '^[a-z_]+:[A-Za-z0-9_]+$|^gold$'),
  category  text not null check (category in ('fx', 'commodity')),
  name      text not null,
  unit      text not null,
  source    text not null,
  note      text,
  sort      int not null default 0
);
alter table public.mi_indicators enable row level security;
revoke all on public.mi_indicators from anon, authenticated;
insert into public.mi_indicators (key, category, name, unit, source, note, sort) values
  ('fx:USD', 'fx', '美元／新台幣', 'TWD', 'FinMind TaiwanExchangeRate', '臺灣銀行即期賣出匯率', 1),
  ('fx:JPY', 'fx', '日圓／新台幣', 'TWD', 'FinMind TaiwanExchangeRate', '臺灣銀行即期賣出匯率', 2),
  ('fx:CNY', 'fx', '人民幣／新台幣', 'TWD', 'FinMind TaiwanExchangeRate', '臺灣銀行即期賣出匯率', 3),
  ('fx:EUR', 'fx', '歐元／新台幣', 'TWD', 'FinMind TaiwanExchangeRate', '臺灣銀行即期賣出匯率', 4),
  ('fx:KRW', 'fx', '韓元／新台幣', 'TWD', 'FinMind TaiwanExchangeRate', '臺灣銀行即期賣出匯率', 5),
  ('fx:HKD', 'fx', '港幣／新台幣', 'TWD', 'FinMind TaiwanExchangeRate', '臺灣銀行即期賣出匯率', 6),
  ('fx:THB', 'fx', '泰銖／新台幣', 'TWD', 'FinMind TaiwanExchangeRate', '臺灣銀行即期賣出匯率', 7),
  ('fx:SGD', 'fx', '新加坡幣／新台幣', 'TWD', 'FinMind TaiwanExchangeRate', '臺灣銀行即期賣出匯率', 8),
  ('oil:Brent', 'commodity', '布蘭特原油', 'USD/桶', 'FinMind CrudeOilPrices', '現貨價，約延遲一週', 20),
  ('oil:WTI', 'commodity', '西德州原油', 'USD/桶', 'FinMind CrudeOilPrices', '現貨價，約延遲一週', 21),
  ('gold', 'commodity', '黃金', 'USD/盎司', 'FinMind GoldPrice', '取每日最後一筆報價', 22)
on conflict (key) do update set category = excluded.category, name = excluded.name, unit = excluded.unit, source = excluded.source, note = excluded.note, sort = excluded.sort;

-- key：fx:USD、oil:Brent、gold、rev:2330（公司月營收，千元）、revind:半導體業（產業月營收合計，千元）
create table if not exists public.mi_series (
  key     text not null check (char_length(key) between 3 and 60),
  date    date not null,
  value   numeric not null,
  extra   jsonb not null default '{}'::jsonb,  -- 月營收：{ name, industry, mom, yoy, ytd, ytdYoy }（官方公布值）
  source  text not null,
  primary key (key, date)
);
alter table public.mi_series enable row level security;
revoke all on public.mi_series from anon, authenticated;
grant select, insert, update, delete on public.mi_series to service_role;

-- 4. 同步佇列：沿用 mk_sync_runs（新增兩個資料集）
alter table public.mk_sync_runs drop constraint if exists mk_sync_runs_dataset_check;
alter table public.mk_sync_runs add constraint mk_sync_runs_dataset_check
  check (dataset in ('industries', 'consumption', 'business_counts', 'population', 'fx_commodity', 'twse_revenue'));
insert into public.mk_sources (key, name, agency, url, api_url, grain, measures, definition, update_freq, notes, sort) values
('fx_commodity', '匯率、原油、黃金', 'FinMind（資料來源：臺灣銀行、國際市場）', 'https://finmind.github.io/',
 'https://api.finmindtrade.com/api/v4/data', '日', '即期賣出匯率、原油現貨價、黃金價格',
 '匯率為臺灣銀行即期賣出價；原油為現貨價（約延遲一週）；黃金取每日最後一筆報價。', '每日', '只保存每日一筆數值。', 10),
('twse_revenue', '上市公司每月營業收入', '臺灣證券交易所 OpenAPI', 'https://openapi.twse.com.tw/',
 'https://openapi.twse.com.tw/v1/opendata/t187ap05_L', '月 × 上市公司（另彙總產業合計）', '當月營收、月增率、年增率、累計營收（千元）',
 '公司自行申報的月營收；產業合計為同一產業別公司加總，年增率以同一批公司的去年同月營收計算。', '每月（每月 10 日前公布）', null, 11)
on conflict (key) do update set name = excluded.name, agency = excluded.agency, url = excluded.url, api_url = excluded.api_url, grain = excluded.grain,
  measures = excluded.measures, definition = excluded.definition, update_freq = excluded.update_freq, notes = excluded.notes, sort = excluded.sort;

-- 排程：政府資料 10 天一次；匯率商品每日；上市公司月營收 3 天檢查一次（有新月份才會寫入）
create or replace function public.mk_worker_enqueue_due(p_min_age interval default '10 days') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d text; age interval; added text[] := '{}';
begin
  foreach d in array array['industries', 'consumption', 'business_counts', 'population', 'fx_commodity', 'twse_revenue'] loop
    age := case d when 'fx_commodity' then interval '20 hours' when 'twse_revenue' then interval '3 days' else p_min_age end;
    if not exists (select 1 from public.mk_sync_runs where dataset = d and status in ('queued', 'running'))
       and coalesce((select max(finished_at) from public.mk_sync_runs where dataset = d and status = 'done'), '-infinity') < now() - age then
      insert into public.mk_sync_runs (dataset, trigger) values (d, 'schedule');
      added := added || d;
    end if;
  end loop;
  return jsonb_build_object('queued', to_jsonb(added));
end $$;

-- 競品分析的同步狀態只列它自己的資料集（不被每日的匯率同步洗掉）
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
      from (select * from public.mk_sync_runs where dataset in ('industries', 'consumption', 'business_counts', 'population') order by created_at desc limit 30) r
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end $$;

-- 政府市場數據：檢視競品分析或檢視市場情報皆可讀取
create or replace function public.mk_guard() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') = 'service_role' then return; end if;
  if auth.uid() is null then perform public.api_error(401, '請先登入', 'LOGIN_REQUIRED'); end if;
  if not public.is_active_user() or not (public.has_perm('ai.competitor_view') or public.has_perm('market.view')) then
    perform public.api_error(403, '沒有「檢視競品分析」或「檢視市場情報」權限', 'FORBIDDEN');
  end if;
end $$;
create or replace function public.mk_industry_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.mk_guard();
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

-- 5. 前端 RPC
create or replace function public.mi_guard(p_perm text default 'market.view') returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then perform public.api_error(401, '請先登入', 'LOGIN_REQUIRED'); end if;
  if not public.is_active_user() or not (public.has_perm(p_perm) or public.has_perm('market.manage')) then
    perform public.api_error(403, '沒有「檢視市場情報」權限', 'FORBIDDEN');
  end if;
  return auth.uid();
end $$;

create or replace function public.mi_topic_json(t public.mi_topics) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'name', t.name, 'shared', t.shared, 'industries', t.industries, 'regions', t.regions, 'brands', t.brands,
    'products', t.products, 'keywords', t.keywords, 'excludes', t.excludes, 'sources', t.sources, 'frequency', t.frequency, 'alerts', t.alerts,
    'indicators', t.indicators, 'companies', t.companies, 'projectId', t.project_id, 'active', t.active,
    'mine', t.owner = auth.uid(), 'ownerName', (select name from public.profiles p where p.id = t.owner),
    'createdAt', public.ca_ms(t.created_at), 'updatedAt', public.ca_ms(t.updated_at))
$$;

-- 自己的、共用的（管理者看全部）
create or replace function public.mi_topics_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.mi_guard(); admin boolean := public.has_perm('market.manage');
begin
  return coalesce((select jsonb_agg(public.mi_topic_json(t) order by t.owner = uid desc, t.updated_at desc)
    from public.mi_topics t where admin or t.owner = uid or t.shared), '[]'::jsonb);
end $$;

-- 文字陣列整理：去空白、去重、限制數量與長度
create or replace function public.mi_clean_list(p jsonb, p_max int, p_len int) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce((select array_agg(v order by ord) from (
    select distinct on (lower(v)) v, ord from (
      select left(btrim(x), p_len) v, ord from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) with ordinality as e(x, ord)
    ) a where v <> '' order by lower(v), ord) b limit p_max), '{}')
$$;

create or replace function public.mi_topic_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.mi_guard(); admin boolean := public.has_perm('market.manage'); t public.mi_topics; v_id uuid;
  v_name text := btrim(coalesce(p->>'name', '')); v_freq text := coalesce(p->>'frequency', 'daily'); v_project uuid;
begin
  if v_name = '' or char_length(v_name) > 60 then perform public.api_error(422, '主題名稱需要 1–60 字', 'BAD_NAME'); end if;
  if v_freq not in ('daily', 'weekly', 'manual') then perform public.api_error(422, '更新頻率不正確', 'BAD_FREQUENCY'); end if;
  v_id := nullif(p->>'id', '')::uuid;
  v_project := nullif(p->>'projectId', '')::uuid;
  if v_project is not null and not exists (select 1 from public.ca_projects where id = v_project) then v_project := null; end if;
  if v_id is null then
    if (select count(*) from public.mi_topics where owner = uid) >= 10 then perform public.api_error(422, '每人最多 10 個追蹤主題', 'TOO_MANY'); end if;
    insert into public.mi_topics (owner, name) values (uid, v_name) returning * into t;
  else
    select * into t from public.mi_topics where id = v_id for update;
    if t.id is null then perform public.api_error(404, '找不到追蹤主題', 'NOT_FOUND'); end if;
    if t.owner is distinct from uid and not admin then perform public.api_error(403, '只能修改自己的追蹤主題', 'FORBIDDEN'); end if;
  end if;
  if exists (select 1 from jsonb_array_elements_text(coalesce(p->'regions', '[]')) r where r not in ('TW', 'JP', 'CN', 'US', 'KR', 'SEA', 'EU', 'GLOBAL')) then
    perform public.api_error(422, '地區不正確', 'BAD_REGION'); end if;
  if exists (select 1 from jsonb_array_elements_text(coalesce(p->'sources', '[]')) r where r not in ('news', 'web', 'gov', 'finance')) then
    perform public.api_error(422, '情報來源不正確', 'BAD_SOURCE'); end if;
  update public.mi_topics set
    name = v_name, shared = coalesce((p->>'shared')::boolean, false), frequency = v_freq,
    industries = public.mi_clean_list(p->'industries', 10, 10),
    regions = coalesce(nullif(public.mi_clean_list(p->'regions', 8, 10), '{}'), '{TW}'),
    brands = public.mi_clean_list(p->'brands', 20, 40), products = public.mi_clean_list(p->'products', 20, 40),
    keywords = public.mi_clean_list(p->'keywords', 20, 40), excludes = public.mi_clean_list(p->'excludes', 20, 40),
    sources = coalesce(nullif(public.mi_clean_list(p->'sources', 4, 10), '{}'), '{news,gov,finance}'),
    indicators = (select coalesce(array_agg(k), '{}') from unnest(public.mi_clean_list(p->'indicators', 12, 30)) k where exists (select 1 from public.mi_indicators i where i.key = k)),
    companies = (select coalesce(array_agg(c), '{}') from unnest(public.mi_clean_list(p->'companies', 20, 6)) c where c ~ '^[0-9A-Z]{4,6}$'),
    alerts = case when jsonb_typeof(p->'alerts') = 'object' then p->'alerts' else '{}'::jsonb end,
    project_id = v_project, active = coalesce((p->>'active')::boolean, true), updated_at = now()
  where id = t.id returning * into t;
  return public.mi_topic_json(t);
end $$;

create or replace function public.mi_topic_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.mi_guard(); t public.mi_topics;
begin
  select * into t from public.mi_topics where id = p_id;
  if t.id is null then perform public.api_error(404, '找不到追蹤主題', 'NOT_FOUND'); end if;
  if t.owner is distinct from uid and not public.has_perm('market.manage') then perform public.api_error(403, '只能刪除自己的追蹤主題', 'FORBIDDEN'); end if;
  delete from public.mi_topics where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- 指標目錄（含最新值與日期）
create or replace function public.mi_indicator_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.mi_guard();
  return coalesce((select jsonb_agg(jsonb_build_object('key', i.key, 'category', i.category, 'name', i.name, 'unit', i.unit, 'source', i.source, 'note', i.note,
      'latest', l.value, 'latestDate', to_char(l.date, 'YYYY-MM-DD')) order by i.sort)
    from public.mi_indicators i
    left join lateral (select s.value, s.date from public.mi_series s where s.key = i.key order by s.date desc limit 1) l on true), '[]'::jsonb);
end $$;

-- 時間序列：最多 20 個指標、最長 5 年
create or replace function public.mi_series_get(p_keys text[], p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_to date := coalesce(p_to, current_date); v_from date := coalesce(p_from, coalesce(p_to, current_date) - 365);
begin
  perform public.mi_guard();
  if cardinality(coalesce(p_keys, '{}')) = 0 then return '[]'::jsonb; end if;
  if cardinality(p_keys) > 20 then perform public.api_error(422, '一次最多 20 個指標', 'TOO_MANY'); end if;
  if v_from > v_to then perform public.api_error(422, '開始日期不能晚於結束日期', 'BAD_RANGE'); end if;
  if v_to - v_from > 1830 then v_from := v_to - 1830; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', k, 'source', (select max(source) from public.mi_series s where s.key = k and s.date between v_from and v_to),
      'points', coalesce((select jsonb_agg(jsonb_build_array(to_char(s.date, 'YYYY-MM-DD'), s.value, nullif(s.extra, '{}'::jsonb)) order by s.date)
        from public.mi_series s where s.key = k and s.date between v_from and v_to), '[]'::jsonb)))
    from unnest(p_keys) k), '[]'::jsonb);
end $$;

-- 上市公司搜尋（最新一期月營收名單）
create or replace function public.mi_company_search(p_q text default null, p_codes text[] default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare q text := nullif(btrim(coalesce(p_q, '')), '');
begin
  perform public.mi_guard();
  return coalesce((select jsonb_agg(x) from (
    select distinct on (s.key) jsonb_build_object('code', substr(s.key, 5), 'name', s.extra->>'name', 'industry', s.extra->>'industry', 'month', to_char(s.date, 'YYYY-MM')) x
    from public.mi_series s
    where s.key like 'rev:%' and s.date >= (current_date - 400)
      and (p_codes is null or substr(s.key, 5) = any(p_codes))
      and (q is null or substr(s.key, 5) like q || '%' or s.extra->>'name' ilike '%' || q || '%')
    order by s.key, s.date desc limit 30) y), '[]'::jsonb);
end $$;

-- 同步狀態與手動同步（市場情報的資料集）
create or replace function public.mi_sync_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.mi_guard();
  return jsonb_build_object(
    'sources', public.mk_source_json(array['fx_commodity', 'twse_revenue', 'consumption', 'business_counts']),
    'canManage', public.has_perm('market.manage'),
    'runs', coalesce((select jsonb_agg(jsonb_build_object('dataset', r.dataset, 'status', r.status, 'rows', r.rows, 'warning', r.warning, 'error', r.error,
        'createdAt', public.ca_ms(r.created_at), 'finishedAt', public.ca_ms(r.finished_at)) order by r.created_at desc)
      from (select * from public.mk_sync_runs where dataset in ('fx_commodity', 'twse_revenue') order by created_at desc limit 10) r), '[]'::jsonb));
end $$;
create or replace function public.mi_request_sync() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.mi_guard('market.manage'); d text; added text[] := '{}';
begin
  foreach d in array array['fx_commodity', 'twse_revenue'] loop
    if not exists (select 1 from public.mk_sync_runs where dataset = d and status in ('queued', 'running')) then
      insert into public.mk_sync_runs (dataset, trigger, requested_by) values (d, 'manual', uid);
      added := added || d;
    end if;
  end loop;
  return jsonb_build_object('queued', to_jsonb(added));
end $$;

do $$ declare f text; begin
  foreach f in array array['mi_guard(text)', 'mi_topic_json(public.mi_topics)', 'mi_clean_list(jsonb, int, int)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f); end loop;
  foreach f in array array['mi_topics_list()', 'mi_topic_save(jsonb)', 'mi_topic_delete(uuid)', 'mi_indicator_list()', 'mi_series_get(text[], date, date)',
    'mi_company_search(text, text[])', 'mi_sync_status()', 'mi_request_sync()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f); end loop;
end $$;

commit;
