-- ════════════════════════════════════════════════════════════════════
-- AI工具 › 競品分析（Phase 3）
--   專案 ca_projects → 網站 ca_sites → 頁面 ca_pages（擷取結果，所有 Agent 共用）
--   任務佇列 ca_jobs（Worker 以 SKIP LOCKED 領取）
--   Agent 執行紀錄 ca_agent_runs、分析結果 ca_results、報告 ca_reports
--   截圖、HTML、PDF 存在私有 bucket competitor-assets（{project_id}/{site_id}/...）
-- 前端只能呼叫 ca_* RPC（security definer，在函式內檢查權限與驗證）；
-- Worker 使用 service role 呼叫 ca_worker_* 函式（不開放給登入使用者）。
-- 規則與前端 src/features/competitor/constants.js、src/services/mockCompetitor.js 相同。
-- ════════════════════════════════════════════════════════════════════

-- ── 權限：預設只給系統管理員 ────────────────────────────────────────
insert into public.permissions (key, "group", label, description, sort) values
  ('ai.competitor_view',   'AI工具', '檢視競品分析',       '查看分析專案、擷取頁面與分析報告', 140),
  ('ai.competitor_manage', 'AI工具', '建立與執行競品分析', '建立專案、啟動網站擷取與 AI 分析（會產生 OpenAI 費用）', 150)
on conflict (key) do nothing;
insert into public.role_permissions (role_id, permission_key)
select 'admin', k from unnest(array['ai.competitor_view', 'ai.competitor_manage']) k
on conflict do nothing;

-- ── 設定（沿用 app_settings）───────────────────────────────────────
insert into public.app_settings (key, value) values
  ('ca_config', '{"defaults":{"maxPages":20,"maxDepth":3,"budgetUsd":2},"retentionDays":90}'::jsonb),
  ('ca_worker', '{}'::jsonb)
on conflict (key) do nothing;

-- ── 資料表 ──────────────────────────────────────────────────────────
create table public.ca_projects (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 60),
  description text not null default '' check (char_length(description) <= 200),
  status      text not null default 'draft' check (status in ('draft', 'crawling', 'crawled', 'partial', 'analyzing', 'completed', 'failed', 'cancelled')),
  settings    jsonb not null check (jsonb_typeof(settings) = 'object'),
  run_no      int not null default 0,
  crawl_started_at timestamptz,
  created_at  timestamptz not null default now(),
  created_by  uuid references public.profiles(id) on delete set null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references public.profiles(id) on delete set null
);

create table public.ca_sites (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references public.ca_projects(id) on delete cascade,
  sort         int not null default 0,
  url          text not null,
  origin       text not null,
  name         text not null check (char_length(btrim(name)) between 1 and 40),
  is_own       boolean not null default false,
  status       text not null default 'pending' check (status in ('pending', 'queued', 'crawling', 'done', 'partial', 'failed', 'cancelled')),
  pages_found  int not null default 0,
  pages_done   int not null default 0,
  pages_failed int not null default 0,
  error        text,
  robots       jsonb,
  updated_at   timestamptz not null default now()
);
create index ca_sites_project_idx on public.ca_sites (project_id);
create unique index ca_sites_one_own on public.ca_sites (project_id) where is_own;

create table public.ca_pages (
  id           uuid primary key default gen_random_uuid(),
  site_id      uuid not null references public.ca_sites(id) on delete cascade,
  project_id   uuid not null references public.ca_projects(id) on delete cascade,
  url          text not null,
  path         text not null,
  title        text,
  category     text not null default 'other' check (category in ('home', 'listing', 'detail', 'article', 'about', 'contact', 'form', 'search', 'auth', 'other')),
  depth        int not null default 0,
  source       text not null default 'link' check (source in ('sitemap', 'link', 'start')),
  status       text not null default 'done' check (status in ('done', 'failed', 'skipped')),
  http_status  int,
  error        text,
  text_excerpt text,                      -- 主要文字（裁切），給 Agent 用，不回傳給列表
  meta         jsonb not null default '{}'::jsonb,   -- textLength、links、images、forms、headings…
  style        jsonb,                     -- 計算後樣式取樣（Design System Agent 用）
  shots        jsonb not null default '{}'::jsonb,   -- {"desktop": "<storage path>", "mobile": "..."}
  html_path    text,
  crawled_at   timestamptz not null default now(),
  unique (site_id, url)
);
create index ca_pages_project_idx on public.ca_pages (project_id);

create table public.ca_jobs (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references public.ca_projects(id) on delete cascade,
  site_id      uuid references public.ca_sites(id) on delete cascade,
  kind         text not null check (kind in ('crawl', 'analyze', 'report_pdf')),
  run_no       int,
  status       text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  payload      jsonb not null default '{}'::jsonb,
  attempts     int not null default 0,
  max_attempts int not null default 2,
  cancel_requested boolean not null default false,
  locked_by    text,
  heartbeat_at timestamptz,
  error        text,
  created_at   timestamptz not null default now(),
  started_at   timestamptz,
  finished_at  timestamptz
);
create index ca_jobs_queue_idx on public.ca_jobs (created_at) where status = 'queued';
create index ca_jobs_project_idx on public.ca_jobs (project_id);

create table public.ca_agent_runs (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.ca_projects(id) on delete cascade,
  run_no      int not null,
  agent       text not null check (agent in ('master', 'research', 'uiux', 'function', 'design', 'rwd', 'compare', 'optimize')),
  site_id     uuid references public.ca_sites(id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed', 'skipped')),
  model       text,
  tokens_in   int not null default 0,
  tokens_out  int not null default 0,
  cost_usd    numeric(10, 4) not null default 0,
  error       text,
  started_at  timestamptz,
  finished_at timestamptz
);
create index ca_agent_runs_project_idx on public.ca_agent_runs (project_id, run_no);

create table public.ca_results (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.ca_projects(id) on delete cascade,
  run_no     int not null,
  agent      text not null,
  site_id    uuid references public.ca_sites(id) on delete cascade,
  data       jsonb not null,
  created_at timestamptz not null default now()
);
create unique index ca_results_unique on public.ca_results (project_id, run_no, agent, coalesce(site_id, '00000000-0000-0000-0000-000000000000'::uuid));

create table public.ca_reports (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.ca_projects(id) on delete cascade,
  run_no        int not null,
  summary       text,
  cost_usd      numeric(10, 4) not null default 0,
  site_count    int not null default 0,
  finding_count int not null default 0,
  pdf_path      text,
  created_at    timestamptz not null default now(),
  unique (project_id, run_no)
);

-- 刪除專案後待 Worker 清除的檔案路徑前綴（storage 物件要用 Storage API 刪除）
create table public.ca_storage_cleanup (
  prefix     text primary key,
  created_at timestamptz not null default now()
);

-- 所有資料表：開啟 RLS、不開放直接存取
do $$
declare t text;
begin
  foreach t in array array['ca_projects', 'ca_sites', 'ca_pages', 'ca_jobs', 'ca_agent_runs', 'ca_results', 'ca_reports', 'ca_storage_cleanup'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ── 內部輔助 ────────────────────────────────────────────────────────
create or replace function public.ca_error(p_status int, p_message text, p_code text default null, p_detail jsonb default null)
returns void language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'PT' || p_status::text, message = p_message, hint = coalesce(p_code, ''), detail = coalesce(p_detail::text, '');
end $$;

create or replace function public.ca_guard(p_perm text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then perform public.api_error(401, '請先登入', 'LOGIN_REQUIRED'); end if;
  if not public.is_active_user() or not public.has_perm(p_perm) then
    perform public.api_error(403, case p_perm when 'ai.competitor_manage' then '沒有「建立與執行競品分析」權限' else '沒有「檢視競品分析」權限' end, 'FORBIDDEN');
  end if;
  return auth.uid();
end $$;

create or replace function public.ca_ms(t timestamptz) returns bigint language sql immutable set search_path = '' as $$
  select (extract(epoch from t) * 1000)::bigint
$$;

create or replace function public.ca_host(p_url text) returns text language sql immutable set search_path = '' as $$
  select regexp_replace(lower(substring(p_url from '^https?://([^/:?#]+)')), '^www\.', '')
$$;

-- 設定驗證（與前端 validateSettings 相同）；回傳正規化後的 settings
create or replace function public.ca_check_settings(p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare v_pages int; v_depth int; v_budget numeric; v_ex text; v_line text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then perform public.ca_error(422, '分析範圍設定不正確', 'VALIDATION'); end if;
  begin
    v_pages := (p->>'maxPages')::int; v_depth := (p->>'maxDepth')::int; v_budget := (p->>'budgetUsd')::numeric;
  exception when others then perform public.ca_error(422, '分析範圍設定不正確', 'VALIDATION');
  end;
  if v_pages is null or v_pages not in (10, 20, 30, 50) then perform public.ca_error(422, '請選擇頁數上限', 'VALIDATION', '{"errors":{"settings":{"maxPages":"請選擇頁數上限"}}}'); end if;
  if v_depth is null or v_depth not between 1 and 4 then perform public.ca_error(422, '請選擇探索深度', 'VALIDATION', '{"errors":{"settings":{"maxDepth":"請選擇探索深度"}}}'); end if;
  if jsonb_typeof(p->'devices') <> 'array' or jsonb_array_length(p->'devices') = 0
     or exists (select 1 from jsonb_array_elements_text(p->'devices') d where d not in ('desktop', 'mobile')) then
    perform public.ca_error(422, '至少選擇一種裝置', 'VALIDATION', '{"errors":{"settings":{"devices":"至少選擇一種裝置"}}}');
  end if;
  if jsonb_typeof(p->'focus') <> 'array' or jsonb_array_length(p->'focus') = 0
     or exists (select 1 from jsonb_array_elements_text(p->'focus') d where d not in ('uiux', 'function', 'design', 'rwd')) then
    perform public.ca_error(422, '至少選擇一個分析重點', 'VALIDATION', '{"errors":{"settings":{"focus":"至少選擇一個分析重點"}}}');
  end if;
  if v_budget is null or v_budget < 0.5 or v_budget > 20 then perform public.ca_error(422, '預算需介於 US$0.5～20', 'VALIDATION', '{"errors":{"settings":{"budgetUsd":"預算需介於 US$0.5～20"}}}'); end if;
  v_ex := coalesce(p->>'exclude', '');
  if char_length(v_ex) > 1000 then perform public.ca_error(422, '排除路徑太長', 'VALIDATION'); end if;
  foreach v_line in array string_to_array(v_ex, E'\n') loop
    if btrim(v_line) <> '' and left(btrim(v_line), 1) <> '/' then
      perform public.ca_error(422, format('「%s」需以 / 開頭', btrim(v_line)), 'VALIDATION', jsonb_build_object('errors', jsonb_build_object('settings', jsonb_build_object('exclude', format('「%s」需以 / 開頭', btrim(v_line))))));
    end if;
  end loop;
  return jsonb_build_object('maxPages', v_pages, 'maxDepth', v_depth, 'budgetUsd', v_budget,
    'devices', (select jsonb_agg(distinct d) from jsonb_array_elements_text(p->'devices') d),
    'focus', (select jsonb_agg(distinct d) from jsonb_array_elements_text(p->'focus') d),
    'exclude', v_ex);
end $$;

create or replace function public.ca_project_row(p_id uuid) returns public.ca_projects
language plpgsql stable security definer set search_path = '' as $$
declare r public.ca_projects;
begin
  select * into r from public.ca_projects where id = p_id;
  if not found then perform public.ca_error(404, '找不到這個分析專案', 'NOT_FOUND'); end if;
  return r;
end $$;

create or replace function public.ca_summary_json(p public.ca_projects) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'description', p.description, 'status', p.status, 'demo', false, 'runNo', p.run_no,
    'sites', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'origin', s.origin, 'isOwn', s.is_own, 'status', s.status) order by s.sort) from public.ca_sites s where s.project_id = p.id), '[]'::jsonb),
    'progress', (select jsonb_build_object('found', coalesce(sum(s.pages_found), 0), 'done', coalesce(sum(s.pages_done), 0), 'failed', coalesce(sum(s.pages_failed), 0)) from public.ca_sites s where s.project_id = p.id),
    'createdByName', (select u.name from public.profiles u where u.id = p.created_by),
    'createdAt', public.ca_ms(p.created_at), 'updatedAt', public.ca_ms(p.updated_at))
$$;

-- 依網站狀態重新計算專案狀態（擷取階段）
create or replace function public.ca_refresh_status(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_status text; v_total int; v_failed int; v_ok int; v_active int;
begin
  select status into v_status from public.ca_projects where id = p_id for update;
  if v_status is distinct from 'crawling' then return v_status; end if;
  select count(*), count(*) filter (where status = 'failed'), count(*) filter (where status = 'done'), count(*) filter (where status in ('pending', 'queued', 'crawling'))
    into v_total, v_failed, v_ok, v_active from public.ca_sites where project_id = p_id;
  if v_active > 0 then return v_status; end if;
  v_status := case when v_failed = v_total then 'failed' when v_ok = v_total then 'crawled' else 'partial' end;
  update public.ca_projects set status = v_status, updated_at = now() where id = p_id;
  return v_status;
end $$;

-- Worker 狀態：ca_worker = {"lastSeen": ms, "version": "...", "hasOpenAI": bool, "models": {...}}
create or replace function public.ca_ai_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  with w as (select coalesce((select value from public.app_settings where key = 'ca_worker'), '{}'::jsonb) v)
  select jsonb_build_object(
    'worker', jsonb_build_object('online', (w.v ? 'lastSeen'), 'lastSeen', w.v->'lastSeen', 'version', w.v->>'version', 'mode', 'cloud'),
    'ai', jsonb_build_object(
      'enabled', coalesce((w.v->>'hasOpenAI')::boolean, false),
      'reason', case when not (w.v ? 'lastSeen') then 'Worker 尚未部署或尚未回報狀態。'
                     when not coalesce((w.v->>'hasOpenAI')::boolean, false) then 'Worker 尚未設定 OpenAI API Key。'
                     else null end,
      'models', coalesce(w.v->'models', '{"fast":"gpt-5-mini","strong":"gpt-5.5"}'::jsonb)))
  from w
$$;

-- ── 前端 RPC ────────────────────────────────────────────────────────
create or replace function public.ca_config() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_cfg jsonb;
begin
  perform public.ca_guard('ai.competitor_view');
  select value into v_cfg from public.app_settings where key = 'ca_config';
  return coalesce(v_cfg, '{}'::jsonb) || public.ca_ai_status()
    || jsonb_build_object('canConfigure', public.has_perm('system.permissions'), 'canManage', public.has_perm('ai.competitor_manage'));
end $$;

create or replace function public.ca_save_config(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_view'); v_s jsonb; v_r int;
begin
  if not public.has_perm('system.permissions') then perform public.api_error(403, '只有系統管理員可以修改設定', 'FORBIDDEN'); end if;
  v_s := public.ca_check_settings(jsonb_build_object('maxPages', p->'maxPages', 'maxDepth', p->'maxDepth', 'budgetUsd', p->'budgetUsd', 'devices', '["desktop"]'::jsonb, 'focus', '["uiux"]'::jsonb));
  begin v_r := (p->>'retentionDays')::int; exception when others then v_r := null; end;
  if v_r is null or v_r not in (30, 60, 90, 180) then perform public.ca_error(422, '請選擇保留天數', 'VALIDATION', '{"errors":{"retentionDays":"請選擇保留天數"}}'); end if;
  update public.app_settings set value = jsonb_build_object('defaults', jsonb_build_object('maxPages', v_s->'maxPages', 'maxDepth', v_s->'maxDepth', 'budgetUsd', v_s->'budgetUsd'), 'retentionDays', v_r),
    updated_at = now(), updated_by = v_uid where key = 'ca_config';
  return (select value from public.app_settings where key = 'ca_config');
end $$;

create or replace function public.ca_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ca_guard('ai.competitor_view');
  return coalesce((select jsonb_agg(public.ca_summary_json(p) order by p.updated_at desc) from public.ca_projects p), '[]'::jsonb);
end $$;

create or replace function public.ca_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p public.ca_projects; v_runs jsonb;
begin
  perform public.ca_guard('ai.competitor_view');
  p := public.ca_project_row(p_id);
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'agent', r.agent, 'siteId', r.site_id, 'status', r.status, 'model', r.model,
      'tokensIn', r.tokens_in, 'tokensOut', r.tokens_out, 'costUsd', r.cost_usd, 'error', r.error,
      'startedAt', public.ca_ms(r.started_at), 'finishedAt', public.ca_ms(r.finished_at)) order by r.started_at nulls last), '[]'::jsonb)
    into v_runs from public.ca_agent_runs r where r.project_id = p_id and r.run_no = p.run_no;
  return public.ca_summary_json(p) || jsonb_build_object(
    'settings', p.settings,
    'sites', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'projectId', s.project_id, 'sort', s.sort, 'url', s.url, 'origin', s.origin, 'name', s.name, 'isOwn', s.is_own,
        'status', s.status, 'pagesFound', s.pages_found, 'pagesDone', s.pages_done, 'pagesFailed', s.pages_failed, 'error', s.error) order by s.sort) from public.ca_sites s where s.project_id = p_id), '[]'::jsonb),
    'agentRuns', v_runs,
    'crawlStartedAt', public.ca_ms(p.crawl_started_at),
    'costUsd', coalesce((select sum(cost_usd) from public.ca_agent_runs where project_id = p_id and run_no = p.run_no), 0),
    'queued', exists (select 1 from public.ca_jobs j where j.project_id = p_id and j.status = 'queued'),
    'running', exists (select 1 from public.ca_jobs j where j.project_id = p_id and j.status = 'running'));
end $$;

-- 建立專案：{ name, description, urls: [{ url, name, isOwn }], settings }
create or replace function public.ca_create(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); v_name text := btrim(coalesce(p->>'name', '')); v_settings jsonb;
  v_id uuid; v_n int; v_row jsonb; v_url text; v_host text; v_hosts text[] := '{}'; v_errs jsonb := '[]'::jsonb; v_i int := 0; v_bad boolean := false;
begin
  if v_name = '' then perform public.ca_error(422, '請輸入專案名稱', 'VALIDATION', '{"errors":{"name":"請輸入專案名稱"}}'); end if;
  if char_length(v_name) > 60 then perform public.ca_error(422, '專案名稱最多 60 字', 'VALIDATION', '{"errors":{"name":"專案名稱最多 60 字"}}'); end if;
  if jsonb_typeof(p->'urls') <> 'array' then perform public.ca_error(422, '請輸入網站網址', 'VALIDATION'); end if;
  v_n := jsonb_array_length(p->'urls');
  if v_n < 3 then perform public.ca_error(422, '請輸入至少 3 個網站', 'VALIDATION', '{"errors":{"count":"請輸入至少 3 個網站"}}'); end if;
  if v_n > 5 then perform public.ca_error(422, '最多 5 個網站', 'VALIDATION', '{"errors":{"count":"最多 5 個網站"}}'); end if;
  if (select count(*) from jsonb_array_elements(p->'urls') x where coalesce((x->>'isOwn')::boolean, false)) > 1 then
    perform public.ca_error(422, '只能標記一個「我方網站」', 'VALIDATION', '{"errors":{"count":"只能標記一個「我方網站」"}}');
  end if;
  for v_row in select * from jsonb_array_elements(p->'urls') loop
    v_url := btrim(coalesce(v_row->>'url', ''));
    v_host := public.ca_host(v_url);
    if v_url !~* '^https?://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}(:[0-9]{1,5})?(/[^\s]*)?$' or char_length(v_url) > 500 then
      v_errs := v_errs || to_jsonb('網址格式不正確，例如 https://www.example.com'::text); v_bad := true;
    elsif v_host ~ '^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' then
      v_errs := v_errs || to_jsonb('不支援內部網路位址'::text); v_bad := true;
    elsif v_host = any(v_hosts) then
      v_errs := v_errs || to_jsonb(format('與第 %s 個網址是同一個網站', array_position(v_hosts, v_host))); v_bad := true;
    else v_errs := v_errs || 'null'::jsonb;
    end if;
    v_hosts := v_hosts || v_host;
    v_i := v_i + 1;
  end loop;
  if v_bad then perform public.ca_error(422, '請修正網址欄位', 'VALIDATION', jsonb_build_object('errors', jsonb_build_object('urls', v_errs))); end if;
  v_settings := public.ca_check_settings(p->'settings');

  insert into public.ca_projects (name, description, settings, created_by, updated_by)
  values (v_name, left(btrim(coalesce(p->>'description', '')), 200), v_settings, v_uid, v_uid) returning id into v_id;
  insert into public.ca_sites (project_id, sort, url, origin, name, is_own)
  select v_id, x.ord - 1, btrim(x.v->>'url'), substring(btrim(x.v->>'url') from '^(https?://[^/?#]+)'),
         left(coalesce(nullif(btrim(x.v->>'name'), ''), public.ca_host(x.v->>'url')), 40), coalesce((x.v->>'isOwn')::boolean, false)
  from jsonb_array_elements(p->'urls') with ordinality x(v, ord);
  return public.ca_summary_json(public.ca_project_row(v_id));
end $$;

create or replace function public.ca_update(p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects := public.ca_project_row(p_id);
begin
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '執行中的專案不能修改設定，請先取消', 'CONFLICT'); end if;
  if p ? 'name' then
    if btrim(coalesce(p->>'name', '')) = '' then perform public.ca_error(422, '請輸入專案名稱', 'VALIDATION', '{"errors":{"name":"請輸入專案名稱"}}'); end if;
    update public.ca_projects set name = left(btrim(p->>'name'), 60) where id = p_id;
  end if;
  if p ? 'description' then update public.ca_projects set description = left(btrim(coalesce(p->>'description', '')), 200) where id = p_id; end if;
  if p ? 'settings' then update public.ca_projects set settings = public.ca_check_settings(r.settings || (p->'settings')) where id = p_id; end if;
  update public.ca_projects set updated_at = now(), updated_by = v_uid where id = p_id;
  return public.ca_summary_json(public.ca_project_row(p_id));
end $$;

-- 刪除：資料列直接刪除；Storage 檔案交給 Worker 清除
create or replace function public.ca_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.ca_projects;
begin
  perform public.ca_guard('ai.competitor_manage');
  r := public.ca_project_row(p_id);
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '執行中的專案不能刪除，請先取消', 'CONFLICT'); end if;
  insert into public.ca_storage_cleanup (prefix) values (p_id::text || '/') on conflict do nothing;
  delete from public.ca_projects where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- 啟動擷取：每個網站一個 crawl 任務；p_retry_failed 只處理有失敗頁面或整站失敗／取消的網站
create or replace function public.ca_start_crawl(p_id uuid, p_retry_failed boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects; v_n int := 0; s record;
begin
  select * into r from public.ca_projects where id = p_id for update;
  if not found then perform public.ca_error(404, '找不到這個分析專案', 'NOT_FOUND'); end if;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中', 'CONFLICT'); end if;
  for s in select * from public.ca_sites where project_id = p_id order by sort loop
    if p_retry_failed and not (s.status in ('failed', 'cancelled', 'pending') or s.pages_failed > 0) then continue; end if;
    if not p_retry_failed then
      delete from public.ca_pages where site_id = s.id;
      update public.ca_sites set pages_found = 0, pages_done = 0, pages_failed = 0, error = null where id = s.id;
    end if;
    update public.ca_sites set status = 'queued', updated_at = now() where id = s.id;
    insert into public.ca_jobs (project_id, site_id, kind, payload) values (p_id, s.id, 'crawl', jsonb_build_object('retryFailed', p_retry_failed));
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then perform public.ca_error(409, '沒有需要重新擷取的頁面', 'CONFLICT'); end if;
  if not p_retry_failed then insert into public.ca_storage_cleanup (prefix) values (p_id::text || '/pages/') on conflict do nothing; end if;
  update public.ca_projects set status = 'crawling', crawl_started_at = now(), updated_at = now(), updated_by = v_uid where id = p_id;
  return public.ca_summary_json(public.ca_project_row(p_id)) || jsonb_build_object('dispatch', true);
end $$;

create or replace function public.ca_cancel(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects;
begin
  select * into r from public.ca_projects where id = p_id for update;
  if not found then perform public.ca_error(404, '找不到這個分析專案', 'NOT_FOUND'); end if;
  if r.status not in ('crawling', 'analyzing') then perform public.ca_error(409, '專案目前沒有執行中的任務', 'CONFLICT'); end if;
  update public.ca_jobs set status = 'cancelled', finished_at = now() where project_id = p_id and status = 'queued';
  update public.ca_jobs set cancel_requested = true where project_id = p_id and status = 'running';
  update public.ca_sites set status = 'cancelled', updated_at = now() where project_id = p_id and status in ('pending', 'queued', 'crawling');
  update public.ca_agent_runs set status = 'skipped', finished_at = now() where project_id = p_id and run_no = r.run_no and status in ('pending', 'running');
  update public.ca_projects set status = case when r.status = 'analyzing' then (case when exists (select 1 from public.ca_reports t where t.project_id = p_id) then 'completed' else 'crawled' end) else 'cancelled' end,
    updated_at = now(), updated_by = v_uid where id = p_id;
  return public.ca_summary_json(public.ca_project_row(p_id));
end $$;

-- 啟動 AI 分析：需要 Worker 已回報有 OpenAI Key；建立新的 run_no 與 analyze 任務
create or replace function public.ca_start_analysis(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects; v_ai jsonb := public.ca_ai_status();
begin
  select * into r from public.ca_projects where id = p_id for update;
  if not found then perform public.ca_error(404, '找不到這個分析專案', 'NOT_FOUND'); end if;
  if r.status not in ('crawled', 'partial', 'completed') then perform public.ca_error(409, '請先完成網站擷取', 'CONFLICT'); end if;
  if not coalesce((v_ai->'ai'->>'enabled')::boolean, false) then
    perform public.ca_error(409, 'AI 分析尚未啟用：' || coalesce(v_ai->'ai'->>'reason', ''), 'AI_DISABLED');
  end if;
  if not exists (select 1 from public.ca_sites where project_id = p_id and pages_done > 0) then perform public.ca_error(409, '沒有成功擷取的頁面，無法分析', 'CONFLICT'); end if;
  update public.ca_projects set run_no = run_no + 1, status = 'analyzing', updated_at = now(), updated_by = v_uid where id = p_id returning * into r;
  insert into public.ca_jobs (project_id, kind, run_no, payload) values (p_id, 'analyze', r.run_no, jsonb_build_object('budgetUsd', r.settings->'budgetUsd'));
  return public.ca_summary_json(r) || jsonb_build_object('dispatch', true);
end $$;

create or replace function public.ca_pages(p_id uuid, p_site uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ca_guard('ai.competitor_view');
  perform public.ca_project_row(p_id);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', x.id, 'siteId', x.site_id, 'projectId', x.project_id, 'url', x.url, 'path', x.path, 'title', x.title, 'category', x.category, 'depth', x.depth,
      'source', x.source, 'status', x.status, 'httpStatus', x.http_status, 'error', x.error,
      'textLength', coalesce((x.meta->>'textLength')::int, 0), 'links', coalesce((x.meta->>'links')::int, 0), 'images', coalesce((x.meta->>'images')::int, 0), 'forms', coalesce((x.meta->>'forms')::int, 0),
      'shots', (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from jsonb_object_keys(x.shots) k), 'shotPaths', x.shots, 'crawledAt', public.ca_ms(x.crawled_at))
    order by x.depth, x.path) from public.ca_pages x where x.project_id = p_id and (p_site is null or x.site_id = p_site)), '[]'::jsonb);
end $$;

create or replace function public.ca_results(p_id uuid, p_run int default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r public.ca_projects; v_run int; v_agents jsonb;
begin
  perform public.ca_guard('ai.competitor_view');
  r := public.ca_project_row(p_id);
  v_run := coalesce(p_run, r.run_no);
  select coalesce(jsonb_object_agg(a.agent, a.data), '{}'::jsonb) into v_agents from (
    select x.agent, jsonb_object_agg(coalesce(x.site_id::text, 'project'), x.data) data from public.ca_results x where x.project_id = p_id and x.run_no = v_run group by x.agent) a;
  return jsonb_build_object('runNo', v_run, 'demo', false, 'agents', v_agents,
    'report', (select jsonb_build_object('id', t.id, 'runNo', t.run_no, 'createdAt', public.ca_ms(t.created_at), 'costUsd', t.cost_usd, 'summary', t.summary, 'pdfPath', t.pdf_path)
               from public.ca_reports t where t.project_id = p_id and t.run_no = v_run));
end $$;

create or replace function public.ca_history(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ca_guard('ai.competitor_view');
  perform public.ca_project_row(p_id);
  return coalesce((select jsonb_agg(jsonb_build_object('runNo', t.run_no, 'createdAt', public.ca_ms(t.created_at), 'costUsd', t.cost_usd, 'sites', t.site_count, 'findings', t.finding_count, 'pdf', t.pdf_path is not null) order by t.run_no desc)
    from public.ca_reports t where t.project_id = p_id), '[]'::jsonb);
end $$;

-- PDF：已產生就回傳路徑；否則排入 report_pdf 任務（Phase 7 由 Worker 產生）
create or replace function public.ca_request_pdf(p_id uuid, p_run int default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.ca_projects; t public.ca_reports;
begin
  perform public.ca_guard('ai.competitor_view');
  r := public.ca_project_row(p_id);
  select * into t from public.ca_reports where project_id = p_id and run_no = coalesce(p_run, r.run_no);
  if not found then perform public.ca_error(404, '這次分析還沒有報告', 'NOT_FOUND'); end if;
  if t.pdf_path is not null then return jsonb_build_object('path', t.pdf_path); end if;
  if not exists (select 1 from public.ca_jobs where project_id = p_id and kind = 'report_pdf' and run_no = t.run_no and status in ('queued', 'running')) then
    insert into public.ca_jobs (project_id, kind, run_no) values (p_id, 'report_pdf', t.run_no);
  end if;
  return jsonb_build_object('queued', true, 'dispatch', true);
end $$;

-- ── Worker 專用（service role）──────────────────────────────────────
-- 回報狀態：{ version, hasOpenAI, models }
create or replace function public.ca_worker_heartbeat(p jsonb) returns void
language sql security definer set search_path = '' as $$
  update public.app_settings set value = jsonb_build_object('lastSeen', public.ca_ms(now()), 'version', p->>'version',
    'hasOpenAI', coalesce((p->>'hasOpenAI')::boolean, false), 'models', coalesce(p->'models', '{}'::jsonb)), updated_at = now()
  where key = 'ca_worker'
$$;

-- 領取下一個任務：先處理逾時任務（15 分鐘沒有 heartbeat），再以 SKIP LOCKED 取最早的 queued
create or replace function public.ca_worker_claim(p_worker text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare j public.ca_jobs;
begin
  update public.ca_jobs set status = case when attempts >= max_attempts then 'failed' else 'queued' end,
    error = case when attempts >= max_attempts then 'Worker 逾時沒有回應' else error end,
    finished_at = case when attempts >= max_attempts then now() else null end, locked_by = null
  where status = 'running' and coalesce(heartbeat_at, started_at) < now() - interval '15 minutes';
  select * into j from public.ca_jobs where status = 'queued' order by created_at for update skip locked limit 1;
  if not found then return null; end if;
  update public.ca_jobs set status = 'running', attempts = attempts + 1, locked_by = p_worker, started_at = now(), heartbeat_at = now()
  where id = j.id returning * into j;
  if j.kind = 'crawl' then update public.ca_sites set status = 'crawling', updated_at = now() where id = j.site_id; end if;
  return to_jsonb(j);
end $$;

-- 任務心跳；回傳是否被要求取消
create or replace function public.ca_worker_touch(p_job uuid) returns boolean
language sql security definer set search_path = '' as $$
  update public.ca_jobs set heartbeat_at = now() where id = p_job returning cancel_requested
$$;

-- 重新計算網站頁數
create or replace function public.ca_worker_site_counts(p_site uuid) returns void
language sql security definer set search_path = '' as $$
  update public.ca_sites s set pages_done = c.done, pages_failed = c.failed, pages_found = greatest(s.pages_found, c.total), updated_at = now()
  from (select count(*) filter (where status = 'done') done, count(*) filter (where status = 'failed') failed, count(*) total from public.ca_pages where site_id = p_site) c
  where s.id = p_site
$$;

-- 結束任務：crawl 會同時更新網站狀態與專案狀態
create or replace function public.ca_worker_finish(p_job uuid, p_status text, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.ca_jobs; v_site public.ca_sites;
begin
  update public.ca_jobs set status = p_status, error = p_error, finished_at = now(), locked_by = null where id = p_job returning * into j;
  if not found then return; end if;
  if j.kind = 'crawl' and j.site_id is not null then
    perform public.ca_worker_site_counts(j.site_id);
    select * into v_site from public.ca_sites where id = j.site_id;
    update public.ca_sites set status = case
        when j.cancel_requested then 'cancelled'
        when v_site.pages_done = 0 then 'failed'
        when v_site.pages_failed > 0 then 'partial' else 'done' end,
      error = case when v_site.pages_done = 0 then coalesce(p_error, v_site.error, '無法擷取任何頁面') else null end, updated_at = now()
    where id = j.site_id;
    perform public.ca_refresh_status(j.project_id);
  elsif j.kind = 'analyze' then
    update public.ca_projects set status = case when p_status = 'done' or exists (select 1 from public.ca_reports t where t.project_id = j.project_id) then 'completed' else 'crawled' end, updated_at = now()
    where id = j.project_id and status = 'analyzing';
  end if;
end $$;

-- ── 檔案儲存（私有 bucket）──────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('competitor-assets', 'competitor-assets', false, 10485760, array['image/webp', 'image/png', 'image/jpeg', 'text/html', 'application/pdf'])
on conflict (id) do nothing;
-- 只開放讀取（建立 signed URL）；寫入與刪除由 Worker 以 service role 執行
create policy "競品分析：可檢視者讀取檔案" on storage.objects for select to authenticated
  using (bucket_id = 'competitor-assets' and (select public.has_perm('ai.competitor_view')));

-- ── 函式權限 ────────────────────────────────────────────────────────
do $$
declare fn text;
begin
  for fn in
    select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'ca\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
  end loop;
end $$;
grant execute on function
  public.ca_config(), public.ca_save_config(jsonb), public.ca_list(), public.ca_get(uuid), public.ca_create(jsonb), public.ca_update(uuid, jsonb),
  public.ca_delete(uuid), public.ca_start_crawl(uuid, boolean), public.ca_cancel(uuid), public.ca_start_analysis(uuid),
  public.ca_pages(uuid, uuid), public.ca_results(uuid, int), public.ca_history(uuid), public.ca_request_pdf(uuid, int)
to authenticated;
grant execute on function
  public.ca_worker_heartbeat(jsonb), public.ca_worker_claim(text), public.ca_worker_touch(uuid), public.ca_worker_site_counts(uuid),
  public.ca_worker_finish(uuid, text, text), public.ca_refresh_status(uuid)
to service_role;
