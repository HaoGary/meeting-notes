-- ════════════════════════════════════════════════════════════════════
-- 文件工具 › Notion 文件同步（第一階段：Notion → Google 文件單向、定時同步）
--   連線 ns_connections（授權憑證加密存在 Supabase Vault，資料表只存 Vault 代號）
--   授權流程 ns_auth_states（一次性驗證碼，10 分鐘失效）
--   任務 ns_tasks → 執行紀錄 ns_runs
--   排程：pg_cron 每 5 分鐘，有到期任務時以 pg_net 呼叫 Edge Function notion-sync-run
--
-- 規則
-- - 權限 tools.notion_sync「Notion 文件同步」，預設只給系統管理員；任務只有建立者看得到、操作得到
-- - 所有資料表開啟 RLS 且不開放直接存取；前端只能呼叫下列 RPC（每支檢查登入與權限）
--   ns_status、ns_auth_start、ns_disconnect、ns_list、ns_get、ns_create、ns_update、ns_set_paused、ns_delete、ns_request_run
-- - Edge Function 以 service_role 呼叫：ns_cron_ok、ns_auth_consume、ns_save_credentials、ns_credentials、
--   ns_mark_invalid、ns_claim、ns_finish（authenticated 無法執行）
-- - 同一任務以執行鎖（lock_token、lock_until 10 分鐘）防止重複執行
-- - 失敗重試：5、15、60 分鐘後各一次；連續失敗 3 次或無法自動恢復的錯誤 → 狀態「同步失敗」，停止排程
-- 只新增資料表、函式、權限與排程；不修改既有資料表與函式。
-- 執行前請確認：Supabase Dashboard → Database → Extensions 中 pg_cron、pg_net、supabase_vault 可啟用（本檔會自動建立）。
-- ════════════════════════════════════════════════════════════════════

create extension if not exists pg_net;
create extension if not exists pg_cron;
create extension if not exists supabase_vault with schema vault;

-- ── 1. 權限 ───────────────────────────────────────────
insert into public.permissions (key, "group", label, description, sort)
values ('tools.notion_sync', '文件工具', 'Notion 文件同步', '連結自己的 Notion 與 Google 帳號，把 Notion 頁面定時同步成 Google 文件', 102)
on conflict (key) do nothing;
insert into public.role_permissions (role_id, permission_key) values ('admin', 'tools.notion_sync')
on conflict do nothing;

-- ── 2. 資料表 ─────────────────────────────────────────
create table if not exists public.ns_connections (
  user_id       uuid not null references public.profiles(id) on delete cascade,
  provider      text not null check (provider in ('notion', 'google')),
  account_label text not null default '',            -- Notion 工作區名稱／Google Email
  account_id    text,                                -- Notion bot_id／Google sub
  secret_id     uuid not null,                       -- vault.secrets.id（加密的授權憑證）
  scopes        text not null default '',
  status        text not null default 'ok' check (status in ('ok', 'invalid')),
  connected_at  timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (user_id, provider)
);

create table if not exists public.ns_auth_states (
  state      text primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  provider   text not null check (provider in ('notion', 'google')),
  return_url text not null check (return_url ~ '^https?://' and char_length(return_url) <= 500),
  created_at timestamptz not null default now()
);

create table if not exists public.ns_tasks (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null references public.profiles(id) on delete cascade,
  name             text not null check (char_length(btrim(name)) between 1 and 200),
  notion_page_id   uuid not null,
  notion_url       text not null check (char_length(notion_url) between 1 and 2000),
  notion_title     text not null default '' check (char_length(notion_title) <= 500),
  folder_id        text not null check (folder_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  folder_name      text not null default '' check (char_length(folder_name) <= 500),
  doc_id           text check (doc_id ~ '^[A-Za-z0-9_-]{10,200}$'),   -- 第一次同步建立後固定，網址不變
  synced_name      text,                                               -- 上次寫入的文件名稱（改名時要更新）
  schedule         jsonb not null,
  status           text not null default 'active' check (status in ('active', 'paused', 'error')),
  next_run_at      timestamptz,
  run_requested    boolean not null default false,
  lock_token       uuid,
  lock_until       timestamptz,
  failures         int not null default 0,
  last_error       text,
  last_run_at      timestamptz,
  last_success_at  timestamptz,
  last_changed_at  timestamptz,
  content_hash     text,
  notion_edited_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create unique index if not exists ns_tasks_unique_target on public.ns_tasks (owner_id, notion_page_id, folder_id);
create index if not exists ns_tasks_due on public.ns_tasks (next_run_at) where status = 'active';
create index if not exists ns_tasks_owner on public.ns_tasks (owner_id, created_at desc);

create table if not exists public.ns_runs (
  id          bigint generated always as identity primary key,
  task_id     uuid not null references public.ns_tasks(id) on delete cascade,
  trigger     text not null check (trigger in ('schedule', 'manual', 'retry')),
  result      text not null default 'running' check (result in ('running', 'created', 'updated', 'skipped', 'failed')),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  blocks      int,
  images      int,
  message     text,
  error_code  text
);
create index if not exists ns_runs_task on public.ns_runs (task_id, started_at desc);

alter table public.ns_connections enable row level security;
alter table public.ns_auth_states enable row level security;
alter table public.ns_tasks enable row level security;
alter table public.ns_runs enable row level security;
revoke all on public.ns_connections, public.ns_auth_states, public.ns_tasks, public.ns_runs from anon, authenticated;

-- ── 3. 共用函式（內部使用）─────────────────────────────
create or replace function public.ns_ms(t timestamptz) returns bigint
  language sql immutable set search_path = '' as $$ select (extract(epoch from t) * 1000)::bigint $$;

create or replace function public.ns_guard() returns uuid
  language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_active_user() then perform public.api_error(401, '請先登入', 'NOT_LOGGED_IN'); end if;
  if not public.has_perm('tools.notion_sync') then perform public.api_error(403, '沒有「Notion 文件同步」權限', 'FORBIDDEN'); end if;
  return (select auth.uid());
end $$;

-- 同步頻率：{type:'manual'} | {type:'interval',minutes} | {type:'daily',time} | {type:'weekly',weekday,time}
create or replace function public.ns_schedule_error(s jsonb) returns text
  language plpgsql immutable set search_path = '' as $$
declare t text := s->>'type';
begin
  if s is null or jsonb_typeof(s) <> 'object' or t is null or t not in ('manual', 'interval', 'daily', 'weekly') then return '請選擇同步頻率'; end if;
  if t = 'interval' and coalesce((s->>'minutes'), '') not in ('15', '30', '60', '180', '360', '720') then return '同步間隔不正確'; end if;
  if t in ('daily', 'weekly') and coalesce(s->>'time', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return '請輸入時間（HH:MM）'; end if;
  if t = 'weekly' and coalesce(s->>'weekday', '') !~ '^[1-7]$' then return '請選擇星期'; end if;
  return null;
end $$;

create or replace function public.ns_clean_schedule(s jsonb) returns jsonb
  language sql immutable set search_path = '' as $$
  select case s->>'type'
    when 'interval' then jsonb_build_object('type', 'interval', 'minutes', (s->>'minutes')::int)
    when 'daily' then jsonb_build_object('type', 'daily', 'time', s->>'time')
    when 'weekly' then jsonb_build_object('type', 'weekly', 'weekday', (s->>'weekday')::int, 'time', s->>'time')
    else jsonb_build_object('type', 'manual') end
$$;

-- 下次執行時間（台北時間）；manual 回傳 null
create or replace function public.ns_next_run(s jsonb, p_from timestamptz default now()) returns timestamptz
  language plpgsql stable set search_path = '' as $$
declare v_local timestamp := p_from at time zone 'Asia/Taipei'; v_t timestamp; v_dow int;
begin
  if s->>'type' = 'interval' then return p_from + make_interval(mins => (s->>'minutes')::int); end if;
  if s->>'type' not in ('daily', 'weekly') then return null; end if;
  v_t := date_trunc('day', v_local) + (s->>'time')::time;
  if s->>'type' = 'weekly' then
    v_dow := extract(isodow from v_local)::int;
    v_t := v_t + make_interval(days => ((s->>'weekday')::int - v_dow + 7) % 7);
    if v_t <= v_local then v_t := v_t + interval '7 days'; end if;
  elsif v_t <= v_local then v_t := v_t + interval '1 day';
  end if;
  return v_t at time zone 'Asia/Taipei';
end $$;

create or replace function public.ns_task_json(t public.ns_tasks) returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'name', t.name, 'notionPageId', t.notion_page_id, 'notionUrl', t.notion_url, 'notionTitle', t.notion_title,
    'folderId', t.folder_id, 'folderName', t.folder_name, 'docId', t.doc_id,
    'docUrl', case when t.doc_id is null then null else 'https://docs.google.com/document/d/' || t.doc_id || '/edit' end,
    'schedule', t.schedule, 'status', t.status, 'nextRunAt', public.ns_ms(t.next_run_at), 'runRequested', t.run_requested,
    'running', coalesce(t.lock_until > now(), false), 'lockUntil', public.ns_ms(t.lock_until),
    'failures', t.failures, 'lastError', t.last_error, 'lastRunAt', public.ns_ms(t.last_run_at),
    'lastSuccessAt', public.ns_ms(t.last_success_at), 'lastChangedAt', public.ns_ms(t.last_changed_at),
    'createdAt', public.ns_ms(t.created_at), 'updatedAt', public.ns_ms(t.updated_at),
    'lastRun', (select jsonb_build_object('result', r.result, 'trigger', r.trigger, 'startedAt', public.ns_ms(r.started_at), 'message', r.message)
                from public.ns_runs r where r.task_id = t.id order by r.started_at desc limit 1))
$$;

create or replace function public.ns_own_task(p_id uuid) returns public.ns_tasks
  language plpgsql stable security definer set search_path = '' as $$
declare t public.ns_tasks;
begin
  select * into t from public.ns_tasks where id = p_id and owner_id = (select auth.uid());
  if t.id is null then perform public.api_error(404, '找不到同步任務', 'NOT_FOUND'); end if;
  return t;
end $$;

create or replace function public.ns_validate(p jsonb, p_has_doc boolean) returns void
  language plpgsql stable set search_path = '' as $$
declare v_err text := public.ns_schedule_error(p->'schedule');
begin
  if char_length(btrim(coalesce(p->>'name', ''))) not between 1 and 200 then perform public.api_error(422, '文件名稱需為 1–200 個字', 'VALIDATION'); end if;
  if v_err is not null then perform public.api_error(422, v_err, 'VALIDATION'); end if;
  if not p_has_doc then
    if coalesce(p->>'notionPageId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then perform public.api_error(422, '請先驗證 Notion 頁面', 'VALIDATION'); end if;
    if coalesce(p->>'notionUrl', '') !~* '^https://([a-z0-9-]+\.)*notion\.(so|site)/' then perform public.api_error(422, 'Notion 網址不正確', 'VALIDATION'); end if;
    if coalesce(p->>'folderId', '') !~ '^[A-Za-z0-9_-]{10,200}$' then perform public.api_error(422, '請先選擇 Google Drive 資料夾', 'VALIDATION'); end if;
  end if;
end $$;

-- ── 4. 前端 RPC ───────────────────────────────────────
create or replace function public.ns_status() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if not public.is_active_user() then perform public.api_error(401, '請先登入', 'NOT_LOGGED_IN'); end if;
  return jsonb_build_object(
    'allowed', public.has_perm('tools.notion_sync'),
    'connections', coalesce((select jsonb_object_agg(c.provider, jsonb_build_object(
        'connected', true, 'label', c.account_label, 'status', c.status, 'connectedAt', public.ns_ms(c.connected_at)))
      from public.ns_connections c where c.user_id = v_uid), '{}'::jsonb));
end $$;

create or replace function public.ns_auth_start(p_provider text, p_return_url text) returns text
  language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ns_guard(); v_state text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if p_provider not in ('notion', 'google') then perform public.api_error(422, '不支援的服務', 'VALIDATION'); end if;
  if coalesce(p_return_url, '') !~ '^https?://' or char_length(p_return_url) > 500 then perform public.api_error(422, '返回網址不正確', 'VALIDATION'); end if;
  delete from public.ns_auth_states where created_at < now() - interval '10 minutes' or user_id = v_uid;
  insert into public.ns_auth_states (state, user_id, provider, return_url) values (v_state, v_uid, p_provider, p_return_url);
  return v_state;
end $$;

create or replace function public.ns_disconnect(p_provider text) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ns_guard(); v_secret uuid;
begin
  delete from public.ns_connections where user_id = v_uid and provider = p_provider returning secret_id into v_secret;
  if v_secret is not null then delete from vault.secrets where id = v_secret; end if;
  return public.ns_status();
end $$;

create or replace function public.ns_list() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := public.ns_guard();
begin
  return coalesce((select jsonb_agg(public.ns_task_json(t) order by t.created_at desc) from public.ns_tasks t where t.owner_id = v_uid), '[]'::jsonb);
end $$;

create or replace function public.ns_get(p_id uuid) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare t public.ns_tasks;
begin
  perform public.ns_guard();
  t := public.ns_own_task(p_id);
  return public.ns_task_json(t) || jsonb_build_object('runs', coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'trigger', r.trigger, 'result', r.result, 'startedAt', public.ns_ms(r.started_at),
      'finishedAt', public.ns_ms(r.finished_at), 'blocks', r.blocks, 'images', r.images, 'message', r.message, 'errorCode', r.error_code) order by r.started_at desc)
    from (select * from public.ns_runs where task_id = t.id order by started_at desc limit 50) r), '[]'::jsonb));
end $$;

create or replace function public.ns_create(p jsonb) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ns_guard(); t public.ns_tasks;
begin
  if (select count(*) from public.ns_connections c where c.user_id = v_uid and c.status = 'ok') < 2 then
    perform public.api_error(409, '請先連結 Notion 與 Google 帳號', 'NOT_CONNECTED');
  end if;
  perform public.ns_validate(p, false);
  if (select count(*) from public.ns_tasks where owner_id = v_uid) >= 50 then perform public.api_error(409, '每人最多 50 個同步任務', 'LIMIT'); end if;
  if exists (select 1 from public.ns_tasks where owner_id = v_uid and notion_page_id = (p->>'notionPageId')::uuid and folder_id = p->>'folderId') then
    perform public.api_error(409, '這個 Notion 頁面已經同步到同一個資料夾', 'DUPLICATE');
  end if;
  insert into public.ns_tasks (owner_id, name, notion_page_id, notion_url, notion_title, folder_id, folder_name, schedule, next_run_at)
  values (v_uid, btrim(p->>'name'), (p->>'notionPageId')::uuid, p->>'notionUrl', left(coalesce(p->>'notionTitle', ''), 500),
          p->>'folderId', left(coalesce(p->>'folderName', ''), 500), public.ns_clean_schedule(p->'schedule'), now())  -- 第一次同步：下一輪排程立即執行
  returning * into t;
  return public.ns_task_json(t);
end $$;

-- 已建立文件後，不能更換 Notion 頁面與資料夾（要換請建立新任務），只能改名稱與頻率
create or replace function public.ns_update(p_id uuid, p jsonb) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare t public.ns_tasks;
begin
  perform public.ns_guard();
  t := public.ns_own_task(p_id);
  perform public.ns_validate(p, t.doc_id is not null);
  if t.doc_id is null and exists (select 1 from public.ns_tasks where owner_id = t.owner_id and id <> t.id
      and notion_page_id = (p->>'notionPageId')::uuid and folder_id = p->>'folderId') then
    perform public.api_error(409, '這個 Notion 頁面已經同步到同一個資料夾', 'DUPLICATE');
  end if;
  update public.ns_tasks set
    name = btrim(p->>'name'),
    schedule = public.ns_clean_schedule(p->'schedule'),
    notion_page_id = case when doc_id is null then (p->>'notionPageId')::uuid else notion_page_id end,
    notion_url = case when doc_id is null then p->>'notionUrl' else notion_url end,
    notion_title = case when doc_id is null then left(coalesce(p->>'notionTitle', ''), 500) else notion_title end,
    folder_id = case when doc_id is null then p->>'folderId' else folder_id end,
    folder_name = case when doc_id is null then left(coalesce(p->>'folderName', ''), 500) else folder_name end,
    content_hash = case when doc_id is null then null else content_hash end,
    next_run_at = case when status <> 'active' then next_run_at
                       when doc_id is null then now()
                       when btrim(p->>'name') <> coalesce(synced_name, name) then now()   -- 改名：下一輪就更新文件名稱
                       else public.ns_next_run(public.ns_clean_schedule(p->'schedule'), coalesce(last_run_at, now())) end,
    updated_at = now()
  where id = t.id returning * into t;
  return public.ns_task_json(t);
end $$;

create or replace function public.ns_set_paused(p_id uuid, p_paused boolean) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare t public.ns_tasks;
begin
  perform public.ns_guard();
  t := public.ns_own_task(p_id);
  if p_paused then
    update public.ns_tasks set status = 'paused', next_run_at = null, updated_at = now() where id = t.id returning * into t;
  else
    update public.ns_tasks set status = 'active', failures = 0, last_error = null,
      next_run_at = case when doc_id is null then now() else coalesce(public.ns_next_run(schedule, now()), null) end, updated_at = now()
    where id = t.id returning * into t;
  end if;
  return public.ns_task_json(t);
end $$;

-- 刪除任務：Google 文件預設保留（要一併移到垃圾桶，由 Edge Function notion-sync-api 先處理文件再呼叫此函式）
create or replace function public.ns_delete(p_id uuid) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare t public.ns_tasks;
begin
  perform public.ns_guard();
  t := public.ns_own_task(p_id);
  if t.lock_until > now() then perform public.api_error(409, '正在同步中，請等同步結束再刪除', 'RUNNING'); end if;
  delete from public.ns_tasks where id = t.id;
  return jsonb_build_object('deleted', true, 'docId', t.doc_id);
end $$;

-- 手動同步：只標記，由 Edge Function notion-sync-run 立即執行（Edge Function 無法使用時，下一輪排程會執行）
create or replace function public.ns_request_run(p_id uuid) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare t public.ns_tasks;
begin
  perform public.ns_guard();
  t := public.ns_own_task(p_id);
  if t.lock_until > now() then perform public.api_error(409, '正在同步中，請稍候', 'RUNNING'); end if;
  if not exists (select 1 from public.ns_connections c where c.user_id = t.owner_id and c.status = 'ok' having count(*) = 2) then
    perform public.api_error(409, '請先連結 Notion 與 Google 帳號', 'NOT_CONNECTED');
  end if;
  update public.ns_tasks set run_requested = true, updated_at = now() where id = t.id returning * into t;
  return public.ns_task_json(t);
end $$;

-- ── 5. Edge Function 使用（service_role）────────────────
create or replace function public.ns_cron_ok(p_secret text) returns boolean
  language sql stable security definer set search_path = '' as $$
  select coalesce(p_secret, '') <> '' and exists (select 1 from vault.decrypted_secrets where name = 'ns_cron_secret' and decrypted_secret = p_secret)
$$;

create or replace function public.ns_auth_consume(p_state text) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare s public.ns_auth_states;
begin
  delete from public.ns_auth_states where state = p_state returning * into s;
  if s.state is null or s.created_at < now() - interval '10 minutes' then return null; end if;
  if not exists (select 1 from public.profiles p join public.role_permissions rp on rp.role_id = p.role_id
                 where p.id = s.user_id and p.active and rp.permission_key = 'tools.notion_sync') then return null; end if;
  return jsonb_build_object('userId', s.user_id, 'provider', s.provider, 'returnUrl', s.return_url);
end $$;

create or replace function public.ns_save_credentials(p_user uuid, p_provider text, p_token jsonb, p_label text, p_account text, p_scopes text) returns void
  language plpgsql security definer set search_path = '' as $$
declare v_secret uuid;
begin
  select secret_id into v_secret from public.ns_connections where user_id = p_user and provider = p_provider;
  if v_secret is null then
    v_secret := vault.create_secret(p_token::text, 'ns_' || p_provider || '_' || p_user::text, 'Notion 文件同步：' || p_provider || ' 授權憑證');
    insert into public.ns_connections (user_id, provider, account_label, account_id, secret_id, scopes)
    values (p_user, p_provider, left(coalesce(p_label, ''), 200), p_account, v_secret, coalesce(p_scopes, ''));
  else
    perform vault.update_secret(v_secret, p_token::text);
    update public.ns_connections set account_label = coalesce(nullif(left(p_label, 200), ''), account_label), account_id = coalesce(p_account, account_id),
      scopes = coalesce(nullif(p_scopes, ''), scopes), status = 'ok', updated_at = now()
    where user_id = p_user and provider = p_provider;
  end if;
end $$;

create or replace function public.ns_credentials(p_user uuid, p_provider text) returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('token', s.decrypted_secret::jsonb, 'label', c.account_label, 'status', c.status)
  from public.ns_connections c join vault.decrypted_secrets s on s.id = c.secret_id
  where c.user_id = p_user and c.provider = p_provider
$$;

create or replace function public.ns_mark_invalid(p_user uuid, p_provider text) returns void
  language sql security definer set search_path = '' as $$
  update public.ns_connections set status = 'invalid', updated_at = now() where user_id = p_user and provider = p_provider
$$;

-- 領取任務：p_task 有值時只領這一個（必須已由使用者 ns_request_run 標記）；否則領到期的 active 任務
create or replace function public.ns_claim(p_task uuid default null, p_limit int default 5) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare out jsonb := '[]'::jsonb; t public.ns_tasks; v_run bigint; v_lock uuid; v_trigger text;
begin
  for t in
    select * from public.ns_tasks
    where (lock_until is null or lock_until < now())
      and case when p_task is not null then id = p_task and run_requested
               else (status = 'active' and next_run_at <= now()) or run_requested end
    order by run_requested desc, next_run_at nulls last
    limit least(greatest(coalesce(p_limit, 5), 1), 20)
    for update skip locked
  loop
    v_lock := gen_random_uuid();
    v_trigger := case when t.run_requested then 'manual' when t.failures > 0 then 'retry' else 'schedule' end;
    update public.ns_tasks set lock_token = v_lock, lock_until = now() + interval '10 minutes', run_requested = false, last_run_at = now()
    where id = t.id;
    insert into public.ns_runs (task_id, trigger) values (t.id, v_trigger) returning id into v_run;
    out := out || jsonb_build_object('runId', v_run, 'lockToken', v_lock, 'trigger', v_trigger, 'taskId', t.id, 'ownerId', t.owner_id,
      'name', t.name, 'notionPageId', t.notion_page_id, 'folderId', t.folder_id, 'docId', t.doc_id, 'syncedName', t.synced_name,
      'contentHash', t.content_hash, 'notionEditedAt', t.notion_edited_at);
  end loop;
  return out;
end $$;

-- 結束執行：p = { result: created|updated|skipped|failed, docId, contentHash, notionEditedAt, notionTitle, syncedName,
--               blocks, images, message, errorCode, retryable }
create or replace function public.ns_finish(p_run bigint, p_lock uuid, p jsonb) returns boolean
  language plpgsql security definer set search_path = '' as $$
declare r public.ns_runs; t public.ns_tasks; v_ok boolean := p->>'result' in ('created', 'updated', 'skipped'); v_fail int;
begin
  select * into r from public.ns_runs where id = p_run;
  select * into t from public.ns_tasks where id = r.task_id for update;
  if t.id is null or t.lock_token is distinct from p_lock then return false; end if;
  update public.ns_runs set result = coalesce(p->>'result', 'failed'), finished_at = now(),
    blocks = (p->>'blocks')::int, images = (p->>'images')::int, message = left(p->>'message', 1000), error_code = left(p->>'errorCode', 60)
  where id = p_run;
  if v_ok then
    update public.ns_tasks set
      doc_id = coalesce(p->>'docId', doc_id), synced_name = coalesce(p->>'syncedName', synced_name),
      content_hash = coalesce(p->>'contentHash', content_hash), notion_edited_at = coalesce((p->>'notionEditedAt')::timestamptz, notion_edited_at),
      notion_title = coalesce(left(p->>'notionTitle', 500), notion_title),
      failures = 0, last_error = null, last_success_at = now(),
      last_changed_at = case when p->>'result' in ('created', 'updated') then now() else last_changed_at end,
      status = case when status = 'error' then 'active' else status end,
      next_run_at = case when status = 'paused' then null else public.ns_next_run(schedule, now()) end,
      lock_token = null, lock_until = null, updated_at = now()
    where id = t.id;
  else
    v_fail := t.failures + 1;
    update public.ns_tasks set
      failures = v_fail, last_error = left(coalesce(p->>'message', '同步失敗'), 1000),
      status = case when status = 'paused' then 'paused'
                    when coalesce((p->>'retryable')::boolean, true) is false or v_fail >= 3 then 'error' else status end,
      next_run_at = case when status = 'paused' or coalesce((p->>'retryable')::boolean, true) is false or v_fail >= 3 then null
                         else now() + make_interval(mins => (array[5, 15, 60])[v_fail]) end,
      lock_token = null, lock_until = null, updated_at = now()
    where id = t.id;
  end if;
  -- 執行紀錄只保留最近 200 筆、90 天
  delete from public.ns_runs where task_id = t.id and (started_at < now() - interval '90 days'
    or id not in (select id from public.ns_runs where task_id = t.id order by started_at desc limit 200));
  return true;
end $$;

-- ── 6. 執行權限 ───────────────────────────────────────
do $$ declare f text; begin
  foreach f in array array[
    'ns_ms(timestamptz)', 'ns_guard()', 'ns_schedule_error(jsonb)', 'ns_clean_schedule(jsonb)', 'ns_next_run(jsonb, timestamptz)',
    'ns_task_json(public.ns_tasks)', 'ns_own_task(uuid)', 'ns_validate(jsonb, boolean)',
    'ns_status()', 'ns_auth_start(text, text)', 'ns_disconnect(text)', 'ns_list()', 'ns_get(uuid)', 'ns_create(jsonb)',
    'ns_update(uuid, jsonb)', 'ns_set_paused(uuid, boolean)', 'ns_delete(uuid)', 'ns_request_run(uuid)',
    'ns_cron_ok(text)', 'ns_auth_consume(text)', 'ns_save_credentials(uuid, text, jsonb, text, text, text)', 'ns_credentials(uuid, text)',
    'ns_mark_invalid(uuid, text)', 'ns_claim(uuid, int)', 'ns_finish(bigint, uuid, jsonb)']
  loop execute format('revoke all on function public.%s from public, anon, authenticated', f); end loop;
  foreach f in array array['ns_status()', 'ns_auth_start(text, text)', 'ns_disconnect(text)', 'ns_list()', 'ns_get(uuid)', 'ns_create(jsonb)',
    'ns_update(uuid, jsonb)', 'ns_set_paused(uuid, boolean)', 'ns_delete(uuid)', 'ns_request_run(uuid)']
  loop execute format('grant execute on function public.%s to authenticated', f); end loop;
  foreach f in array array['ns_cron_ok(text)', 'ns_auth_consume(text)', 'ns_save_credentials(uuid, text, jsonb, text, text, text)', 'ns_credentials(uuid, text)',
    'ns_mark_invalid(uuid, text)', 'ns_claim(uuid, int)', 'ns_finish(bigint, uuid, jsonb)']
  loop execute format('grant execute on function public.%s to service_role', f); end loop;
end $$;

-- ── 7. 排程：每 5 分鐘，有到期任務才呼叫 Edge Function ─────────
-- 呼叫密鑰自動產生並加密存在 Vault（不需要手動設定）；Edge Function 以 ns_cron_ok() 比對
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'ns_cron_secret', 'Notion 文件同步：排程呼叫 notion-sync-run 的密鑰')
where not exists (select 1 from vault.secrets where name = 'ns_cron_secret');

select cron.unschedule('notion-sync') where exists (select 1 from cron.job where jobname = 'notion-sync');
select cron.schedule('notion-sync', '*/5 * * * *', $cron$
  select net.http_post(
    url := 'https://lvfpljcpyajhkdpzxcde.supabase.co/functions/v1/notion-sync-run',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'X-Cron-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ns_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 5000)
  where exists (select 1 from public.ns_tasks
                where ((status = 'active' and next_run_at <= now()) or run_requested)
                  and (lock_until is null or lock_until < now()));
$cron$);
