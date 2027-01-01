-- AI 使用歷程：加入「AI 市場情報」（新聞收集與深度研究）
-- 前提：已執行 20270117090000_market_intel_news.sql、20270118090000_platform_costs_market_intel.sql（mi_runs.model）、20270121090000_market_research.sql（mi_research）
-- - 新聞收集：手動更新歸送出者，排程歸主題建立者；「未執行」（skipped）不列入；費用＝搜尋＋AI 分析（mi_runs.cost_usd）
-- - 深度研究：歸送出者；費用為估算（mi_research.cost_usd）
-- - 市場情報不向使用者扣點（沒有 AI 點數預扣），扣點欄為空
-- - 只重新定義 ai_usage_union／ai_usage_history／ai_usage_summary，參數與權限不變；不改資料
begin;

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
    -- AI 市場情報：新聞收集（手動更新歸送出者；排程歸主題建立者；「未執行」不列入）
    select 'market_intel', r.id::text, coalesce(r.requested_by, t.owner), coalesce(r.started_at, r.finished_at, r.created_at),
           concat_ws('・', t.name, case r.trigger when 'manual' then '新聞收集' else '新聞收集（排程）' end), r.model, 1,
           nullif(r.tokens_in + r.tokens_out, 0),
           case r.status when 'done' then 'completed' when 'failed' then 'failed' else 'in_progress' end, r.cost_usd
    from public.mi_runs r join public.mi_topics t on t.id = r.topic_id
    where r.status <> 'skipped'
    union all
    -- AI 市場情報：深度研究
    select 'market_intel', d.id::text, d.requested_by, coalesce(d.started_at, d.created_at),
           concat_ws('・', t.name, '深度研究：' || left(d.question, 40)), d.agent, 1,
           nullif(coalesce((d.usage->>'total_input_tokens')::int, 0) + coalesce((d.usage->>'total_output_tokens')::int, 0) + coalesce((d.usage->>'total_thought_tokens')::int, 0), 0),
           case d.status when 'done' then 'completed' when 'failed' then 'failed' when 'cancelled' then 'canceled' else 'in_progress' end, d.cost_usd
    from public.mi_research d join public.mi_topics t on t.id = d.topic_id
  )
  select b.tool, b.ref, b.user_id, b.at, b.item, b.model, b.qty, b.tokens, b.status, b.usd,
         case h.status when 'settled' then h.charged when 'held' then h.amount when 'released' then 0 end as twd
  from base b
  left join public.ai_wallet_holds h on h.tool = b.tool and h.ref = b.ref
  where (p_user is null or b.user_id = p_user)
    and (p_from is null or b.at >= p_from) and (p_to is null or b.at < p_to)
$$;

create or replace function public.ai_usage_history(p_user uuid default null, p_tool text default null, p_from date default null, p_to date default null,
  p_limit int default 50, p_offset int default 0) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare s record; v_from timestamptz; v_to timestamptz;
begin
  select * into s from public.ai_usage_scope(p_user);
  if p_tool is not null and p_tool not in ('vectorize', 'image_studio', 'competitor', 'market_intel') then perform public.api_error(422, '不支援的工具', 'BAD_TOOL'); end if;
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
           count(*) filter (where tool = 'market_intel') as market_intel,
           coalesce(round(sum(usd) filter (where status = 'completed'), 4), 0) as usd,
           coalesce(sum(twd), 0) as twd,
           max(at) as last_at
    from public.ai_usage_union(s.target, s.all_users, v_from, v_to) t
    group by t.user_id) x), '[]'::jsonb);
end $$;

revoke all on function public.ai_usage_union(uuid, boolean, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.ai_usage_history(uuid, text, date, date, int, int), public.ai_usage_summary(date, date) from public, anon;
grant execute on function public.ai_usage_history(uuid, text, date, date, int, int), public.ai_usage_summary(date, date) to authenticated;

commit;
