-- 智慧防詐查詢：新增「簡訊與對話分析」與「可疑網址查詢」
-- - 簡訊／對話原文不保存：只在查詢紀錄留下手法類型、風險等級與 AI 的手法摘要（已遮蔽個資，40 字內），供系統管理員看近期手法
-- - 網址黑名單只用政府公開資料：165 遭停止解析涉詐網站、數位發展部數位產業署停止解析網址清單（Edge Function 每天同步一次）
-- - 網址查詢結果快取 1 天；查詢紀錄仍是 30 天後刪除
-- - 可重複執行
begin;

-- 1. 查詢紀錄：區分電話／簡訊／網址，並保存結果統計（不存原文、號碼與網址只存雜湊）
alter table public.fraud_query_log add column if not exists kind text not null default 'phone';
alter table public.fraud_query_log drop constraint if exists fraud_query_log_kind_check;
alter table public.fraud_query_log add constraint fraud_query_log_kind_check check (kind in ('phone', 'text', 'url'));
alter table public.fraud_query_log add column if not exists level text;
alter table public.fraud_query_log add column if not exists tactics text[];
alter table public.fraud_query_log add column if not exists tactic_note text;
alter table public.fraud_query_log drop constraint if exists fraud_query_log_note_check;
alter table public.fraud_query_log add constraint fraud_query_log_note_check check (char_length(tactic_note) <= 60);
create index if not exists fraud_query_log_kind_idx on public.fraud_query_log (kind, created_at desc);

-- 2. 涉詐網址黑名單（政府公開資料）與網址查詢快取
create table if not exists public.fraud_url_blocklist (
  domain text primary key check (domain ~ '^[a-z0-9.-]+$'),
  source text not null check (source in ('npa165', 'moda')),
  label text check (char_length(label) <= 120),
  listed_on date,
  synced_at timestamptz not null default now()
);
alter table public.fraud_url_blocklist enable row level security;
revoke all on public.fraud_url_blocklist from anon, authenticated;

create table if not exists public.fraud_url_lookups (
  host text primary key check (host ~ '^[a-z0-9.:\[\]-]+$'),
  result jsonb not null,                              -- { registered, ageDays, rdapError, evidence[] }（不含網頁內容）
  searched_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table public.fraud_url_lookups enable row level security;
revoke all on public.fraud_url_lookups from anon, authenticated;

create table if not exists public.fraud_sync_state (
  source text primary key,
  synced_at timestamptz,
  rows int,
  error text check (char_length(error) <= 200)
);
alter table public.fraud_sync_state enable row level security;
revoke all on public.fraud_sync_state from anon, authenticated;

-- 同步搶鎖（Edge Function 以服務金鑰呼叫）：距離上次同步超過 20 小時才回 true，避免多個查詢同時下載
create or replace function public.fraud_sync_claim(p_source text) returns boolean
  language plpgsql volatile security definer set search_path = '' as $$
declare v boolean;
begin
  insert into public.fraud_sync_state (source, synced_at) values (p_source, now())
  on conflict (source) do update set synced_at = now()
    where public.fraud_sync_state.synced_at is null or public.fraud_sync_state.synced_at < now() - interval '20 hours'
  returning true into v;
  return coalesce(v, false);
end $$;
revoke all on function public.fraud_sync_claim(text) from public, anon, authenticated;

-- 3. 限流：加入查詢類型（三種查詢共用每分鐘 10 次、每天 50 次）
drop function if exists public.fraud_reserve(uuid, text, boolean);
create or replace function public.fraud_reserve(p_user uuid, p_hash text, p_cached boolean, p_kind text default 'phone') returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare v_min int; v_day int; v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('fraud:' || p_user::text));
  delete from public.fraud_query_log where created_at < now() - interval '30 days';
  delete from public.fraud_url_lookups where expires_at < now() - interval '7 days';
  select count(*) filter (where created_at > now() - interval '1 minute'), count(*) filter (where created_at > now() - interval '1 day')
    into v_min, v_day from public.fraud_query_log where user_id = p_user and created_at > now() - interval '1 day';
  if v_min >= 10 then return jsonb_build_object('ok', false, 'code', 'RATE_MINUTE', 'message', '查詢太頻繁，請 1 分鐘後再試'); end if;
  if v_day >= 50 then return jsonb_build_object('ok', false, 'code', 'RATE_DAY', 'message', '今天的查詢次數已達上限（每人每日 50 次），請明天再試'); end if;
  insert into public.fraud_query_log (user_id, num_hash, cached, status, kind)
    values (p_user, p_hash, p_cached, case when p_cached then 'completed' else 'in_progress' end, coalesce(p_kind, 'phone')) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;
revoke all on function public.fraud_reserve(uuid, text, boolean, text) from public, anon, authenticated;

-- 4. 近期詐騙手法（系統管理員）：簡訊／對話分析的手法類型統計與 AI 手法摘要；不含原文與查詢者
create or replace function public.fraud_text_trends(p_days int default 30) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare v_from timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 30));
begin
  if (select auth.uid()) is null or not public.is_active_user() then perform public.api_error(401, '請先登入', 'NOT_LOGGED_IN'); end if;
  if not public.is_system_admin() then perform public.api_error(403, '只有系統管理員可以查看手法統計', 'FORBIDDEN'); end if;
  return jsonb_build_object(
    'total', (select count(*) from public.fraud_query_log where kind = 'text' and status = 'completed' and created_at >= v_from),
    'levels', coalesce((select jsonb_object_agg(level, n) from (select level, count(*) n from public.fraud_query_log
      where kind = 'text' and status = 'completed' and level is not null and created_at >= v_from group by level) x), '{}'::jsonb),
    'tactics', coalesce((select jsonb_agg(jsonb_build_object('key', t, 'count', n) order by n desc) from (select t, count(*) n
      from public.fraud_query_log, unnest(tactics) t where kind = 'text' and status = 'completed' and created_at >= v_from group by t) x), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('note', tactic_note, 'tactics', tactics, 'level', level, 'at', created_at) order by created_at desc)
      from (select tactic_note, tactics, level, created_at from public.fraud_query_log
            where kind = 'text' and status = 'completed' and tactic_note is not null and created_at >= v_from order by created_at desc limit 30) x), '[]'::jsonb));
end $$;
revoke all on function public.fraud_text_trends(int) from public, anon;
grant execute on function public.fraud_text_trends(int) to authenticated;

-- 5. AI 使用歷程：防詐查詢依類型顯示
create or replace function public.ai_usage_union(p_user uuid, p_all boolean, p_from timestamptz, p_to timestamptz)
  returns table (tool text, ref text, user_id uuid, at timestamptz, item text, model text, qty int, tokens int, status text, usd numeric, twd numeric)
  language sql stable security definer set search_path = '' as $$
  with base as (
    select 'vectorize'::text as tool, v.id::text as ref, v.user_id, v.created_at as at, 'AI 圖片向量化'::text as item, 'recraft/vectorize'::text as model,
           1 as qty, null::int as tokens,
           case v.status when 'success' then 'completed' when 'failed' then 'failed' else 'in_progress' end as status,
           case when v.credits is null then null else v.credits / 1000.0 end as usd
    from public.ai_vectorize_usage v
    union all
    select 'image_studio', u.id::text, u.user_id, u.created_at,
           case when u.kind = 'remove_bg' then '去背' when u.model like '%upscale%' then '放大' when u.model like '%/layers' then '拆圖層'
                when u.model like '%analyze' then '圖片辨識' else '生成圖片' end,
           u.model, u.images, case when u.input_tokens is null then null else u.input_tokens + coalesce(u.output_tokens, 0) end,
           u.status, coalesce(u.actual_usd, u.est_usd)
    from public.image_studio_usage u
    union all
    select 'competitor', r.id::text, p.created_by, coalesce(r.started_at, r.finished_at, p.created_at),
           concat_ws('・', p.name, r.agent), r.model, 1, r.tokens_in + r.tokens_out,
           case r.status when 'done' then 'completed' when 'failed' then 'failed' when 'skipped' then 'canceled' else 'in_progress' end, r.cost_usd
    from public.ca_agent_runs r join public.ca_projects p on p.id = r.project_id
    union all
    select 'competitor', l.run_id::text, null::uuid, coalesce(l.started_at, l.finished_at, l.archived_at),
           concat_ws('・', coalesce(l.project_name, '已刪除專案'), l.agent), l.model, 1, l.tokens_in + l.tokens_out, 'completed', l.cost_usd
    from public.ca_cost_log l
    where p_all and p_user is null
    union all
    select 'fraud', q.id::text, q.user_id, q.created_at,
           '智慧防詐查詢・' || case q.kind when 'text' then '簡訊對話' when 'url' then '網址' else '電話' end,
           case q.kind when 'text' then 'gemini-3.5-flash-lite'
                else 'tavily-search' || case when q.ai_used then '＋gemini-3.5-flash-lite' else '' end end,
           1, null::int, q.status, q.usd
    from public.fraud_query_log q where not q.cached
  )
  select b.tool, b.ref, b.user_id, b.at, b.item, b.model, b.qty, b.tokens, b.status, b.usd,
         case h.status when 'settled' then h.charged when 'held' then h.amount when 'released' then 0 end as twd
  from base b
  left join public.ai_wallet_holds h on h.tool = b.tool and h.ref = b.ref
  where (p_user is null or b.user_id = p_user)
    and (p_from is null or b.at >= p_from) and (p_to is null or b.at < p_to)
$$;
revoke all on function public.ai_usage_union(uuid, boolean, timestamptz, timestamptz) from public, anon, authenticated;

commit;
