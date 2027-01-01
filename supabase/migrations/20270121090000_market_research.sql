-- AI 市場情報 第 4 階段：AI 深度研究（Gemini Deep Research Agent，官方預覽版 deep-research-preview-04-2026）
-- 流程：管理者在追蹤主題下輸入研究問題 → 排入 mi_research → Worker（0.56.0）以 Interactions API 背景執行並輪詢 → 寫回報告、來源、token 用量與估算費用
-- 規則：
--   * 只有「管理市場情報」權限可以送出、取消；能看到主題的人可以閱讀該主題的研究
--   * 每月費用上限（mi_settings.research_monthly_cap_usd，預設 US$20）：本月已完成的估算費用＋排隊／執行中每件預留 US$3 超過上限就不能送出
--   * 同時最多 2 件排隊或執行中
--   * 費用為估算（token × 官方單價），實際以 Google 帳單為準；Worker 另寫入平台費用（cost_records，source_ref = mi_research:<id>）
--   * API Key 只放 Cloud Run 環境變數 GEMINI_API_KEY，不寫入資料庫
-- 不修改既有資料表的資料；mi_settings 只新增一個欄位

alter table public.mi_settings
  add column if not exists research_monthly_cap_usd numeric not null default 20 check (research_monthly_cap_usd between 0 and 500);

create table if not exists public.mi_research (
  id               uuid primary key default gen_random_uuid(),
  topic_id         uuid not null references public.mi_topics(id) on delete cascade,
  question         text not null check (char_length(btrim(question)) between 10 and 1000),
  status           text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  agent            text not null default 'deep-research-preview-04-2026',
  interaction_id   text,
  cancel_requested boolean not null default false,
  report           text check (char_length(report) <= 200000),
  sources          jsonb not null default '[]'::jsonb,
  usage            jsonb,
  cost_usd         numeric(10, 4),
  error            text check (char_length(error) <= 500),
  attempts         int not null default 0,
  worker           text,
  requested_by     uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  started_at       timestamptz,
  heartbeat_at     timestamptz,
  finished_at      timestamptz
);
create index if not exists mi_research_topic_idx on public.mi_research (topic_id, created_at desc);
create index if not exists mi_research_status_idx on public.mi_research (status) where status in ('queued', 'running');
alter table public.mi_research enable row level security;
revoke all on public.mi_research from anon, authenticated;
grant select, insert, update, delete on public.mi_research to service_role;

-- 本月（台北時間）已用估算費用＋預留
create or replace function public.mi_research_usage_json() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'monthCostUsd', coalesce((select sum(cost_usd) from public.mi_research
      where status in ('done', 'failed', 'cancelled') and finished_at >= date_trunc('month', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei'), 0),
    'pending', (select count(*) from public.mi_research where status in ('queued', 'running')),
    'reservePerTask', 3,
    'monthlyCapUsd', (select research_monthly_cap_usd from public.mi_settings where id = 1))
$$;

create or replace function public.mi_research_json(r public.mi_research, p_full boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'topicId', r.topic_id, 'question', r.question, 'status', r.status, 'agent', r.agent,
    'cancelRequested', r.cancel_requested, 'costUsd', r.cost_usd, 'error', r.error, 'sourceCount', jsonb_array_length(r.sources),
    'requestedBy', (select name from public.profiles p where p.id = r.requested_by), 'mine', r.requested_by = auth.uid(),
    'createdAt', public.ca_ms(r.created_at), 'startedAt', public.ca_ms(r.started_at), 'finishedAt', public.ca_ms(r.finished_at))
  || case when p_full then jsonb_build_object('report', r.report, 'sources', r.sources, 'usage', r.usage) else '{}'::jsonb end
$$;

create or replace function public.mi_research_list(p_topic uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t public.mi_topics := public.mi_topic_guard(p_topic);
begin
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(public.mi_research_json(r, false) order by r.created_at desc)
      from (select * from public.mi_research where topic_id = t.id order by created_at desc limit 50) r), '[]'::jsonb),
    'usage', public.mi_research_usage_json(),
    'canManage', public.has_perm('market.manage'));
end $$;

create or replace function public.mi_research_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r public.mi_research;
begin
  perform public.mi_guard();
  select * into r from public.mi_research where id = p_id;
  if r.id is null then perform public.api_error(404, '找不到研究', 'NOT_FOUND'); end if;
  perform public.mi_topic_guard(r.topic_id);
  return public.mi_research_json(r, true);
end $$;

create or replace function public.mi_research_request(p_topic uuid, p_question text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.mi_guard('market.manage'); t public.mi_topics := public.mi_topic_guard(p_topic); u jsonb; v_id uuid; q text := btrim(coalesce(p_question, ''));
begin
  if char_length(q) < 10 or char_length(q) > 1000 then perform public.api_error(422, '研究問題需為 10–1000 個字', 'VALIDATION'); end if;
  u := public.mi_research_usage_json();
  if (u->>'pending')::int >= 2 then perform public.api_error(409, '已有 2 件研究在進行中，請等完成後再送出', 'PENDING'); end if;
  if (u->>'monthCostUsd')::numeric + ((u->>'pending')::int + 1) * 3 > (u->>'monthlyCapUsd')::numeric then
    perform public.api_error(422, format('本月研究費用已接近上限（已用約 US$%s／上限 US$%s），請調整上限或下個月再試', round((u->>'monthCostUsd')::numeric, 2), u->>'monthlyCapUsd'), 'OVER_CAP'); end if;
  insert into public.mi_research (topic_id, question, requested_by) values (t.id, q, uid) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

-- 排隊中直接取消；執行中標記由 Worker 取消 Google 端的研究（已用的 token 仍會計費）
create or replace function public.mi_research_cancel(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.mi_guard('market.manage'); r public.mi_research;
begin
  select * into r from public.mi_research where id = p_id for update;
  if r.id is null then perform public.api_error(404, '找不到研究', 'NOT_FOUND'); end if;
  perform public.mi_topic_guard(r.topic_id);
  if r.status = 'queued' then update public.mi_research set status = 'cancelled', finished_at = now(), cost_usd = 0 where id = p_id;
  elsif r.status = 'running' then update public.mi_research set cancel_requested = true where id = p_id;
  else perform public.api_error(409, '這份研究已結束', 'DONE'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- 刪除已結束的研究（送出者或管理者）；費用紀錄保留在平台費用
create or replace function public.mi_research_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.mi_guard('market.manage'); r public.mi_research;
begin
  select * into r from public.mi_research where id = p_id;
  if r.id is null then perform public.api_error(404, '找不到研究', 'NOT_FOUND'); end if;
  perform public.mi_topic_guard(r.topic_id);
  if r.status in ('queued', 'running') then perform public.api_error(409, '研究進行中，請先取消', 'PENDING'); end if;
  delete from public.mi_research where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.mi_research_settings_save(p_cap numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.mi_guard('market.manage');
begin
  if p_cap is null or p_cap < 0 or p_cap > 500 then perform public.api_error(422, '每月上限需介於 US$0–500', 'VALIDATION'); end if;
  update public.mi_settings set research_monthly_cap_usd = p_cap, updated_by = uid, updated_at = now() where id = 1;
  return public.mi_research_usage_json();
end $$;

-- ── Worker（service role） ──
-- 領取：排隊中，或執行中但超過 3 分鐘沒有心跳（上一個 Worker 結束時研究仍在 Google 端進行，接手繼續輪詢）
create or replace function public.mi_research_claim(p_worker text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.mi_research;
begin
  update public.mi_research set status = 'failed', error = '重試 3 次仍失敗', finished_at = now()
  where status in ('queued', 'running') and attempts >= 3 and coalesce(heartbeat_at, created_at) < now() - interval '3 minutes';
  select * into r from public.mi_research
  where (status = 'queued' or (status = 'running' and coalesce(heartbeat_at, started_at) < now() - interval '3 minutes')) and attempts < 3
  order by created_at for update skip locked limit 1;
  if r.id is null then return null; end if;
  update public.mi_research set status = 'running', worker = p_worker, attempts = attempts + 1, started_at = coalesce(started_at, now()), heartbeat_at = now()
  where id = r.id returning * into r;
  return to_jsonb(r) || jsonb_build_object('topic', (select to_jsonb(t) - 'owner' from public.mi_topics t where t.id = r.topic_id));
end $$;

do $$ declare f text; begin
  foreach f in array array['mi_research_usage_json()', 'mi_research_json(public.mi_research, boolean)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f); end loop;
  foreach f in array array['mi_research_list(uuid)', 'mi_research_get(uuid)', 'mi_research_request(uuid, text)', 'mi_research_cancel(uuid)',
    'mi_research_delete(uuid)', 'mi_research_settings_save(numeric)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f); end loop;
  execute 'revoke all on function public.mi_research_claim(text) from public, anon, authenticated';
  execute 'grant execute on function public.mi_research_claim(text) to service_role';
end $$;

-- 平台費用：Gemini 服務說明加上深度研究（只改說明文字）
update public.cost_services set note = 'AI 圖像工作室 Nano Banana 3、AI 市場情報深度研究（Deep Research）；依生成紀錄與 token 用量自動估算，實際以 Google 帳單為準'
where id = 'google-gemini';
