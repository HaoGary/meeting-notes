-- AI 使用歷程：合併圖轉向量、AI 圖像工作室、競品分析的使用紀錄，帶出 AI 點數扣款（只讀，不改現有資料表）
-- 需先執行 20270109090000_ai_wallet.sql（讀取 ai_wallet_holds）
-- - 有「檢視 AI 使用歷程」者可查所有人並依使用者篩選；其他人只看得到自己的紀錄
-- - 競品分析沒有記錄執行者，以專案建立者歸屬；已刪除專案（ca_cost_log）沒有使用者，只在查「所有人」時列出
-- - 日期條件以台北時間的日期計算（含起訖兩天）

insert into public.permissions (key, "group", label, description, sort) values
  ('ai.usage_view', 'AI工具', '檢視 AI 使用歷程', '查看所有人的 AI 工具使用紀錄與扣點，並依使用者查詢', 170)
on conflict (key) do nothing;
insert into public.role_permissions (role_id, permission_key) values ('admin', 'ai.usage_view')
on conflict do nothing;

-- 內部：合併三個工具的紀錄（呼叫端已檢查權限）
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
  )
  select b.tool, b.ref, b.user_id, b.at, b.item, b.model, b.qty, b.tokens, b.status, b.usd,
         case h.status when 'settled' then h.charged when 'held' then h.amount when 'released' then 0 end as twd
  from base b
  left join public.ai_wallet_holds h on h.tool = b.tool and h.ref = b.ref
  where (p_user is null or b.user_id = p_user)
    and (p_from is null or b.at >= p_from) and (p_to is null or b.at < p_to)
$$;
revoke all on function public.ai_usage_union(uuid, boolean, timestamptz, timestamptz) from public, anon, authenticated;

-- 權限與查詢範圍：沒有「檢視 AI 使用歷程」只能查自己
create or replace function public.ai_usage_scope(p_user uuid) returns table (target uuid, all_users boolean)
  language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_all boolean;
begin
  if v_uid is null or not public.is_active_user() then perform public.api_error(401, '請先登入', 'NOT_LOGGED_IN'); end if;
  v_all := public.has_perm('ai.usage_view');
  if not v_all and p_user is not null and p_user <> v_uid then perform public.api_error(403, '沒有「檢視 AI 使用歷程」權限', 'FORBIDDEN'); end if;
  return query select case when v_all then p_user else v_uid end, v_all;
end $$;
revoke all on function public.ai_usage_scope(uuid) from public, anon, authenticated;

-- 明細（新到舊）：p_tool＝vectorize｜image_studio｜competitor｜fraud（fraud 需執行 20270112090000）；回傳 rows、total、合計
create or replace function public.ai_usage_history(p_user uuid default null, p_tool text default null, p_from date default null, p_to date default null,
  p_limit int default 50, p_offset int default 0) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare s record; v_from timestamptz; v_to timestamptz;
begin
  select * into s from public.ai_usage_scope(p_user);
  if p_tool is not null and p_tool not in ('vectorize', 'image_studio', 'competitor', 'fraud') then perform public.api_error(422, '不支援的工具', 'BAD_TOOL'); end if;
  if p_from is not null and p_to is not null and p_from > p_to then perform public.api_error(422, '開始日期不可晚於結束日期', 'BAD_RANGE'); end if;
  v_from := case when p_from is null then null else p_from::timestamp at time zone 'Asia/Taipei' end;
  v_to := case when p_to is null then null else (p_to + 1)::timestamp at time zone 'Asia/Taipei' end;
  return (
    with t as (
      select * from public.ai_usage_union(s.target, s.all_users, v_from, v_to) where p_tool is null or tool = p_tool
    )
    select jsonb_build_object(
      'total', (select count(*) from t),
      'totals', (select jsonb_build_object('count', count(*), 'images', coalesce(sum(qty) filter (where tool = 'image_studio' and status = 'completed'), 0),
                  'usd', coalesce(round(sum(usd) filter (where status = 'completed'), 4), 0), 'twd', coalesce(sum(twd), 0)) from t),
      'canViewAll', s.all_users,
      'rows', coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc, x.ref) from (
        select t.*, (select name from public.profiles p where p.id = t.user_id) as user_name
        from t order by t.at desc, t.ref
        limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0)) x), '[]'::jsonb))
  );
end $$;

-- 每人彙總（有權限者為所有人；其他人只有自己）
create or replace function public.ai_usage_summary(p_from date default null, p_to date default null) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare s record; v_from timestamptz; v_to timestamptz;
begin
  select * into s from public.ai_usage_scope(null);
  v_from := case when p_from is null then null else p_from::timestamp at time zone 'Asia/Taipei' end;
  v_to := case when p_to is null then null else (p_to + 1)::timestamp at time zone 'Asia/Taipei' end;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.twd desc nulls last, x.usd desc) from (
    select t.user_id, (select name from public.profiles p where p.id = t.user_id) as user_name,
           count(*) as count,
           count(*) filter (where tool = 'vectorize') as vectorize,
           count(*) filter (where tool = 'image_studio') as image_studio,
           count(*) filter (where tool = 'competitor') as competitor,
           count(*) filter (where tool = 'fraud') as fraud,
           coalesce(round(sum(usd) filter (where status = 'completed'), 4), 0) as usd,
           coalesce(sum(twd), 0) as twd,
           max(at) as last_at
    from public.ai_usage_union(s.target, s.all_users, v_from, v_to) t
    group by t.user_id) x), '[]'::jsonb);
end $$;

revoke all on function public.ai_usage_history(uuid, text, date, date, int, int), public.ai_usage_summary(date, date) from public, anon;
grant execute on function public.ai_usage_history(uuid, text, date, date, int, int), public.ai_usage_summary(date, date) to authenticated;

-- 手動加值總額（平台費用管理）：只算「加值」，不含管理員調整；本月以台北時間計算
create or replace function public.wallet_topup_totals() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare v_month timestamptz := date_trunc('month', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei';
begin
  if not public.has_perm('ai.wallet_topup') then perform public.api_error(403, '沒有「管理 AI 點數」權限', 'FORBIDDEN'); end if;
  return (select jsonb_build_object(
    'month', coalesce(sum(amount) filter (where created_at >= v_month), 0),
    'all', coalesce(sum(amount), 0),
    'count', count(*))
    from public.ai_wallet_ledger where kind = 'topup');
end $$;
revoke all on function public.wallet_topup_totals() from public, anon;
grant execute on function public.wallet_topup_totals() to authenticated;
