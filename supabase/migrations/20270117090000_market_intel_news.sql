-- AI 市場情報中心（第 2 階段）：新聞收集、去重、AI 分析（情報總覽、產業趨勢）
-- - mi_articles：全站共用的文章（同一網址只存一份；只存標題、300 字內摘要、連結、發布日期，版權屬原媒體）
-- - mi_topic_articles：主題與文章的關聯與篩選結果（增量：已分析過的文章不再送 AI）
-- - mi_items：AI 整理的情報（事實／推論分開；重要性由程式計算；單一來源標示「未確認」）
-- - mi_runs：每個主題的收集紀錄與佇列（Worker 領取，記錄搜尋次數、Tavily 額度、tokens、費用）
-- - mi_settings：每日搜尋上限、每月費用上限、保留天數（超過上限時 Worker 不執行並記錄原因）
-- - 所有資料表啟用 RLS 並撤銷直接存取，只能透過下方 RPC；Worker 以 service_role 存取
-- - 可重複執行
begin;

-- 0. 主題的搜尋關鍵字翻譯（Worker 寫入；關鍵字或地區沒變就沿用，不重複呼叫 AI）
alter table public.mi_topics add column if not exists query_terms jsonb not null default '{}'::jsonb;

-- 1. 共用文章
create table if not exists public.mi_articles (
  id            uuid primary key default gen_random_uuid(),
  url           text not null unique check (url ~ '^https?://'),
  domain        text,
  title         text not null default '',
  snippet       text not null default '',
  lang          text,
  published_at  date,
  content_hash  text not null,            -- 標題＋摘要正規化後的雜湊（不同網址的轉載去重）
  source        text not null check (source in ('tavily', 'serper')),
  first_seen    timestamptz not null default now()
);
create index if not exists mi_articles_hash_idx on public.mi_articles (content_hash);
create index if not exists mi_articles_seen_idx on public.mi_articles (first_seen);
alter table public.mi_articles enable row level security;
revoke all on public.mi_articles from anon, authenticated;

-- 2. 情報
create table if not exists public.mi_items (
  id           uuid primary key default gen_random_uuid(),
  topic_id     uuid not null references public.mi_topics(id) on delete cascade,
  title        text not null,
  category     text not null check (category in ('competitor', 'product', 'price', 'demand', 'policy', 'supply', 'macro', 'tech')),
  region       text not null default 'TW',
  fact         text not null default '',   -- 發生什麼（只寫來源中的事實）
  why          text not null default '',   -- 為什麼重要（AI 推論）
  impact       text not null default '',   -- 影響（AI 推論）
  opportunity  text not null default '',
  risk         text not null default '',
  action       text not null default '',
  gap          text not null default '',   -- 未確認、資料不足的地方
  ai_impact    text not null default 'low' check (ai_impact in ('high', 'medium', 'low')),
  importance   text not null default 'low' check (importance in ('high', 'medium', 'low')),
  stance       text not null default 'neutral' check (stance in ('opportunity', 'risk', 'mixed', 'neutral')),
  domains      int not null default 1,     -- 不同媒體網域數（2 個以上視為多方報導）
  article_ids  uuid[] not null default '{}',
  first_seen   date,
  last_seen    date,
  hidden       boolean not null default false,
  model        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists mi_items_topic_idx on public.mi_items (topic_id, last_seen desc);
alter table public.mi_items enable row level security;
revoke all on public.mi_items from anon, authenticated;

create table if not exists public.mi_topic_articles (
  topic_id    uuid not null references public.mi_topics(id) on delete cascade,
  article_id  uuid not null references public.mi_articles(id) on delete cascade,
  status      text not null default 'new' check (status in ('new', 'relevant', 'irrelevant', 'duplicate')),
  item_id     uuid references public.mi_items(id) on delete set null,
  added_at    timestamptz not null default now(),
  primary key (topic_id, article_id)
);
create index if not exists mi_topic_articles_article_idx on public.mi_topic_articles (article_id);
alter table public.mi_topic_articles enable row level security;
revoke all on public.mi_topic_articles from anon, authenticated;

-- 3. 收集紀錄／佇列
create table if not exists public.mi_runs (
  id             uuid primary key default gen_random_uuid(),
  topic_id       uuid not null references public.mi_topics(id) on delete cascade,
  trigger        text not null default 'schedule' check (trigger in ('schedule', 'manual')),
  status         text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'skipped')),
  requested_by   uuid references public.profiles(id) on delete set null,
  worker         text,
  attempts       int not null default 0,
  searches       int not null default 0,
  search_credits numeric not null default 0,
  found          int not null default 0,
  new_articles   int not null default 0,
  analyzed       int not null default 0,
  items_new      int not null default 0,
  items_updated  int not null default 0,
  tokens_in      int not null default 0,
  tokens_cached  int not null default 0,
  tokens_out     int not null default 0,
  search_usd     numeric not null default 0,
  ai_usd         numeric not null default 0,
  cost_usd       numeric not null default 0,
  note           text,
  error          text,
  created_at     timestamptz not null default now(),
  started_at     timestamptz,
  heartbeat_at   timestamptz,
  finished_at    timestamptz
);
create index if not exists mi_runs_topic_idx on public.mi_runs (topic_id, created_at desc);
create index if not exists mi_runs_status_idx on public.mi_runs (status, created_at);
alter table public.mi_runs enable row level security;
revoke all on public.mi_runs from anon, authenticated;

-- 4. 上限與保留設定（單列）
create table if not exists public.mi_settings (
  id                     int primary key default 1 check (id = 1),
  daily_search_cap       int not null default 40 check (daily_search_cap between 0 and 1000),
  monthly_cost_cap_usd   numeric not null default 15 check (monthly_cost_cap_usd between 0 and 1000),
  article_retention_days int not null default 180 check (article_retention_days between 30 and 1095),
  updated_by             uuid references public.profiles(id) on delete set null,
  updated_at             timestamptz not null default now()
);
insert into public.mi_settings (id) values (1) on conflict do nothing;
alter table public.mi_settings enable row level security;
revoke all on public.mi_settings from anon, authenticated;

grant select, insert, update, delete on public.mi_articles, public.mi_items, public.mi_topic_articles, public.mi_runs to service_role;
grant select on public.mi_settings, public.mi_topics, public.mk_industries to service_role;
grant update (query_terms) on public.mi_topics to service_role;

-- 5. 共用函式
-- 主題可見：自己的、共用的、管理者全部
create or replace function public.mi_topic_guard(p_topic uuid) returns public.mi_topics
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.mi_guard(); t public.mi_topics;
begin
  select * into t from public.mi_topics where id = p_topic;
  if t.id is null or not (t.owner = uid or t.shared or public.has_perm('market.manage')) then
    perform public.api_error(404, '找不到追蹤主題', 'NOT_FOUND'); end if;
  return t;
end $$;

-- 用量：今日（台北時間）搜尋次數、本月費用
create or replace function public.mi_usage_json() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'searchesToday', coalesce((select sum(searches) from public.mi_runs where created_at >= (date_trunc('day', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei')), 0),
    'costMonth', coalesce((select round(sum(cost_usd), 4) from public.mi_runs where created_at >= (date_trunc('month', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei')), 0),
    'dailySearchCap', s.daily_search_cap, 'monthlyCostCap', s.monthly_cost_cap_usd, 'retentionDays', s.article_retention_days)
  from public.mi_settings s where s.id = 1
$$;

-- 6. 前端 RPC
-- 情報列表：期間（天）、地區、重要性、類別；含來源文章
create or replace function public.mi_items_list(p_topic uuid, p_days int default 30, p_region text default null, p_importance text default null, p_category text default null, p_hidden boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t public.mi_topics := public.mi_topic_guard(p_topic); v_days int := least(greatest(coalesce(p_days, 30), 1), 730);
begin
  if p_hidden and not public.has_perm('market.manage') then p_hidden := false; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'category', i.category, 'region', i.region, 'fact', i.fact, 'why', i.why,
      'impact', i.impact, 'opportunity', i.opportunity, 'risk', i.risk, 'action', i.action, 'gap', i.gap, 'importance', i.importance, 'stance', i.stance,
      'domains', i.domains, 'confirmed', i.domains >= 2, 'firstSeen', to_char(i.first_seen, 'YYYY-MM-DD'), 'lastSeen', to_char(i.last_seen, 'YYYY-MM-DD'),
      'hidden', i.hidden, 'model', i.model, 'updatedAt', public.ca_ms(i.updated_at),
      'sources', coalesce((select jsonb_agg(jsonb_build_object('title', a.title, 'url', a.url, 'domain', a.domain, 'date', to_char(a.published_at, 'YYYY-MM-DD')) order by a.published_at desc nulls last)
        from public.mi_articles a where a.id = any(i.article_ids)), '[]'::jsonb))
      order by case i.importance when 'high' then 0 when 'medium' then 1 else 2 end, i.last_seen desc nulls last)
    from public.mi_items i
    where i.topic_id = t.id and i.hidden = coalesce(p_hidden, false)
      and coalesce(i.last_seen, i.created_at::date) >= current_date - v_days
      and (p_region is null or i.region = p_region)
      and (p_importance is null or i.importance = p_importance)
      and (p_category is null or i.category = p_category)), '[]'::jsonb);
end $$;

-- 產業趨勢：每週各類別的情報數（依最早報導日）、收集歷史長度；趨勢方向由前端以基準期計算
create or replace function public.mi_trends(p_topic uuid, p_weeks int default 26) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t public.mi_topics := public.mi_topic_guard(p_topic); v_weeks int := least(greatest(coalesce(p_weeks, 26), 4), 104);
  v_from date := (date_trunc('week', current_date) - make_interval(weeks => v_weeks - 1))::date;
begin
  return jsonb_build_object(
    'from', to_char(v_from, 'YYYY-MM-DD'),
    'firstRunAt', (select public.ca_ms(min(finished_at)) from public.mi_runs where topic_id = t.id and status = 'done'),
    'runs', (select count(*) from public.mi_runs where topic_id = t.id and status = 'done'),
    'weeks', coalesce((select jsonb_agg(jsonb_build_object('week', w, 'category', c, 'items', n, 'high', h) order by w, c) from (
      select to_char(date_trunc('week', i.first_seen), 'YYYY-MM-DD') w, i.category c, count(*) n, count(*) filter (where i.importance = 'high') h
      from public.mi_items i where i.topic_id = t.id and not i.hidden and i.first_seen >= v_from
      group by 1, 2) x), '[]'::jsonb));
end $$;

-- 收集狀態：最近紀錄、用量與上限
create or replace function public.mi_collect_status(p_topic uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t public.mi_topics := public.mi_topic_guard(p_topic); manage boolean := public.has_perm('market.manage');
begin
  return jsonb_build_object('canManage', manage, 'usage', public.mi_usage_json(),
    'pending', exists (select 1 from public.mi_runs where topic_id = t.id and status in ('queued', 'running')),
    'runs', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'status', r.status, 'trigger', r.trigger, 'searches', r.searches, 'found', r.found,
        'newArticles', r.new_articles, 'analyzed', r.analyzed, 'itemsNew', r.items_new, 'itemsUpdated', r.items_updated,
        'costUsd', case when manage then r.cost_usd end, 'note', r.note, 'error', r.error,
        'createdAt', public.ca_ms(r.created_at), 'finishedAt', public.ca_ms(r.finished_at)) order by r.created_at desc)
      from (select * from public.mi_runs where topic_id = t.id order by created_at desc limit 10) r), '[]'::jsonb));
end $$;

create or replace function public.mi_request_collect(p_topic uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.mi_guard('market.manage'); t public.mi_topics := public.mi_topic_guard(p_topic); v_id uuid;
begin
  if exists (select 1 from public.mi_runs where topic_id = t.id and status in ('queued', 'running')) then
    perform public.api_error(409, '這個主題已在更新中', 'PENDING'); end if;
  insert into public.mi_runs (topic_id, trigger, requested_by) values (t.id, 'manual', uid) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.mi_item_hide(p_id uuid, p_hidden boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.mi_guard('market.manage');
begin
  update public.mi_items set hidden = coalesce(p_hidden, true), updated_at = now() where id = p_id;
  if not found then perform public.api_error(404, '找不到情報', 'NOT_FOUND'); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.mi_settings_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.mi_guard('market.manage');
begin
  update public.mi_settings set
    daily_search_cap = coalesce((p->>'dailySearchCap')::int, daily_search_cap),
    monthly_cost_cap_usd = coalesce((p->>'monthlyCostCap')::numeric, monthly_cost_cap_usd),
    article_retention_days = coalesce((p->>'retentionDays')::int, article_retention_days),
    updated_by = uid, updated_at = now()
  where id = 1;
  return public.mi_usage_json();
exception when check_violation or invalid_text_representation then
  perform public.api_error(422, '上限需介於：每日搜尋 0–1000 次、每月費用 US$0–1000、保留 30–1095 天', 'BAD_SETTINGS');
end $$;

-- 7. Worker RPC（service_role）
-- 排程：每日主題 20 小時、每週主題 6.5 天；手動主題不排程
create or replace function public.mi_worker_enqueue_due() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  insert into public.mi_runs (topic_id, trigger)
  select t.id, 'schedule' from public.mi_topics t
  where t.active and t.frequency in ('daily', 'weekly') and ('news' = any(t.sources) or 'web' = any(t.sources))
    and not exists (select 1 from public.mi_runs r where r.topic_id = t.id and r.status in ('queued', 'running'))
    and coalesce((select max(r.created_at) from public.mi_runs r where r.topic_id = t.id and r.status in ('done', 'skipped')), '-infinity')
        < now() - case t.frequency when 'daily' then interval '20 hours' else interval '156 hours' end;
  get diagnostics n = row_count;
  return jsonb_build_object('queued', n);
end $$;

-- 領取：排隊中，或執行中但 15 分鐘沒有回報（Worker 中斷）；最多 3 次
create or replace function public.mi_worker_claim(p_worker text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.mi_runs;
begin
  update public.mi_runs set status = 'failed', error = '重試 3 次仍失敗', finished_at = now()
  where status in ('queued', 'running') and attempts >= 3 and coalesce(heartbeat_at, created_at) < now() - interval '15 minutes';
  select * into r from public.mi_runs
  where (status = 'queued' or (status = 'running' and heartbeat_at < now() - interval '15 minutes')) and attempts < 3
  order by created_at for update skip locked limit 1;
  if r.id is null then return null; end if;
  update public.mi_runs set status = 'running', worker = p_worker, attempts = attempts + 1, started_at = now(), heartbeat_at = now() where id = r.id returning * into r;
  return to_jsonb(r);
end $$;

create or replace function public.mi_worker_touch(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.mi_runs set heartbeat_at = now() where id = p_id
$$;

create or replace function public.mi_worker_finish(p_id uuid, p_status text, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.mi_runs r set status = p_status, finished_at = now(),
    searches = coalesce((p->>'searches')::int, r.searches), search_credits = coalesce((p->>'searchCredits')::numeric, r.search_credits),
    found = coalesce((p->>'found')::int, r.found), new_articles = coalesce((p->>'newArticles')::int, r.new_articles),
    analyzed = coalesce((p->>'analyzed')::int, r.analyzed), items_new = coalesce((p->>'itemsNew')::int, r.items_new),
    items_updated = coalesce((p->>'itemsUpdated')::int, r.items_updated), tokens_in = coalesce((p->>'tokensIn')::int, r.tokens_in),
    tokens_cached = coalesce((p->>'tokensCached')::int, r.tokens_cached), tokens_out = coalesce((p->>'tokensOut')::int, r.tokens_out),
    search_usd = coalesce((p->>'searchUsd')::numeric, r.search_usd), ai_usd = coalesce((p->>'aiUsd')::numeric, r.ai_usd),
    cost_usd = coalesce((p->>'searchUsd')::numeric, r.search_usd) + coalesce((p->>'aiUsd')::numeric, r.ai_usd),
    note = left(p->>'note', 500), error = left(p->>'error', 1000)
  where r.id = p_id;
end $$;

create or replace function public.mi_worker_usage() returns jsonb
language sql stable security definer set search_path = '' as $$ select public.mi_usage_json() $$;

-- 保留期限：過期且沒有被情報引用的文章、不相關的關聯、1 年前的收集紀錄
create or replace function public.mi_worker_cleanup() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare days int := (select article_retention_days from public.mi_settings where id = 1); a int; r int;
begin
  delete from public.mi_topic_articles ta using public.mi_articles x
  where ta.article_id = x.id and ta.item_id is null and x.first_seen < now() - make_interval(days => days);
  delete from public.mi_articles x where x.first_seen < now() - make_interval(days => days)
    and not exists (select 1 from public.mi_items i where x.id = any(i.article_ids))
    and not exists (select 1 from public.mi_topic_articles ta where ta.article_id = x.id);
  get diagnostics a = row_count;
  delete from public.mi_runs where created_at < now() - interval '365 days' and status not in ('queued', 'running');
  get diagnostics r = row_count;
  return jsonb_build_object('articles', a, 'runs', r);
end $$;

do $$ declare f text; begin
  foreach f in array array['mi_topic_guard(uuid)', 'mi_usage_json()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f); end loop;
  foreach f in array array['mi_items_list(uuid, int, text, text, text, boolean)', 'mi_trends(uuid, int)', 'mi_collect_status(uuid)', 'mi_request_collect(uuid)',
    'mi_item_hide(uuid, boolean)', 'mi_settings_save(jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f); end loop;
  foreach f in array array['mi_worker_enqueue_due()', 'mi_worker_claim(text)', 'mi_worker_touch(uuid)', 'mi_worker_finish(uuid, text, jsonb)',
    'mi_worker_usage()', 'mi_worker_cleanup()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f); end loop;
end $$;

commit;
