-- ════════════════════════════════════════════════════════════════════
-- 競品分析 Phase 5：AI Agent 執行紀錄補充欄位、分析任務狀態、OpenAI 費用自動計算
-- 只新增欄位與函式，不修改或刪除既有資料。
-- ════════════════════════════════════════════════════════════════════

-- 1. Agent 執行紀錄：快取 token（計費用）、備註（資料不足原因、剔除無依據的發現數、預算停止…）
alter table public.ca_agent_runs add column if not exists tokens_cached int not null default 0;
alter table public.ca_agent_runs add column if not exists note text check (char_length(note) <= 500);

-- 2. ca_get：多回傳最近一次分析任務的狀態與失敗原因（例如超過預算），以及執行紀錄的新欄位
create or replace function public.ca_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p public.ca_projects; v_runs jsonb; v_job jsonb;
begin
  perform public.ca_guard('ai.competitor_view');
  p := public.ca_project_row(p_id);
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'agent', r.agent, 'siteId', r.site_id, 'status', r.status, 'model', r.model,
      'tokensIn', r.tokens_in, 'tokensOut', r.tokens_out, 'tokensCached', r.tokens_cached, 'costUsd', r.cost_usd, 'error', r.error, 'note', r.note,
      'startedAt', public.ca_ms(r.started_at), 'finishedAt', public.ca_ms(r.finished_at)) order by r.started_at nulls last), '[]'::jsonb)
    into v_runs from public.ca_agent_runs r where r.project_id = p_id and r.run_no = p.run_no;
  select jsonb_build_object('status', j.status, 'error', j.error, 'runNo', j.run_no, 'startedAt', public.ca_ms(j.started_at), 'finishedAt', public.ca_ms(j.finished_at))
    into v_job from public.ca_jobs j where j.project_id = p_id and j.kind = 'analyze' order by j.created_at desc limit 1;
  return public.ca_summary_json(p) || jsonb_build_object(
    'settings', p.settings,
    'sites', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'projectId', s.project_id, 'sort', s.sort, 'url', s.url, 'origin', s.origin, 'name', s.name, 'isOwn', s.is_own,
        'status', s.status, 'pagesFound', s.pages_found, 'pagesDone', s.pages_done, 'pagesFailed', s.pages_failed, 'error', s.error) order by s.sort) from public.ca_sites s where s.project_id = p_id), '[]'::jsonb),
    'agentRuns', v_runs,
    'analysisJob', v_job,
    'crawlStartedAt', public.ca_ms(p.crawl_started_at),
    'costUsd', coalesce((select sum(cost_usd) from public.ca_agent_runs where project_id = p_id and run_no = p.run_no), 0),
    'queued', exists (select 1 from public.ca_jobs j where j.project_id = p_id and j.status = 'queued'),
    'running', exists (select 1 from public.ca_jobs j where j.project_id = p_id and j.status = 'running'));
end $$;
revoke all on function public.ca_get(uuid) from public, anon;
grant execute on function public.ca_get(uuid) to authenticated;

-- 3. 平台費用：OpenAI API（競品分析 Agent 依執行紀錄自動估算）
insert into public.cost_services (id, name, category, billing, currency, unit_price, unit_label, auto_source, note) values
  ('openai', 'OpenAI API', 'ai_model', 'usage', 'USD', null, '1M tokens', 'ca_agents', '競品分析 AI Agent；依 Agent 執行紀錄（實際 token × 單價）自動估算，實際金額以 OpenAI 帳單為準')
on conflict (id) do nothing;

-- 同步：Recraft（原有邏輯不變）＋ OpenAI（依台北日期與模型彙總 ca_agent_runs）
create or replace function public.sync_platform_costs() returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare v_svc public.cost_services; v_n int := 0; v_m int := 0;
begin
  perform public.require_system_admin();
  perform set_config('app.cost_sync', 'on', true);
  for v_svc in select * from public.cost_services where active and auto_source = 'recraft_vectorize' loop
    with d as (
      select (u.created_at at time zone 'Asia/Taipei')::date as day, count(*) as n
      from public.ai_vectorize_usage u where u.status = 'success' group by 1
    ), up as (
      insert into public.cost_records (usage_date, service_id, item, model, usage_count, unit_cost, amount, currency, status, source, source_ref, note)
      select d.day, v_svc.id, 'AI 圖片向量化', 'Recraft Vectorize', d.n, v_svc.unit_price, d.n * coalesce(v_svc.unit_price, 0), v_svc.currency, 'estimated', 'auto',
        v_svc.id || ':' || d.day, '依系統使用紀錄估算（成功次數 × 單價），實際金額以 Recraft 帳單為準'
      from d
      on conflict (source_ref) do update set usage_count = excluded.usage_count, unit_cost = excluded.unit_cost, amount = excluded.amount, currency = excluded.currency, updated_at = now()
      returning 1
    ) select v_n + count(*) into v_n from up;
  end loop;
  insert into public.cost_sync_runs (source, status, records, message, ran_by)
  values ('recraft_vectorize', 'success', v_n, '依 AI 向量化使用紀錄估算', (select auth.uid()));

  for v_svc in select * from public.cost_services where active and auto_source = 'ca_agents' loop
    with d as (
      select (coalesce(r.started_at, r.finished_at) at time zone 'Asia/Taipei')::date as day, r.model,
             count(*) as n, sum(r.tokens_in + r.tokens_out) as tokens, sum(r.cost_usd) as amount
      from public.ca_agent_runs r
      where r.model is not null and r.cost_usd > 0 and coalesce(r.started_at, r.finished_at) is not null
      group by 1, 2
    ), up as (
      insert into public.cost_records (usage_date, service_id, item, model, usage_count, tokens, unit_cost, amount, currency, status, source, source_ref, note)
      select d.day, v_svc.id, '競品分析 AI Agent', d.model, d.n, d.tokens, null, round(d.amount, 6), 'USD', 'estimated', 'auto',
        v_svc.id || ':' || d.day || ':' || d.model, '依 Agent 執行紀錄估算（實際 token × 單價），實際金額以 OpenAI 帳單為準'
      from d
      on conflict (source_ref) do update set usage_count = excluded.usage_count, tokens = excluded.tokens, amount = excluded.amount, updated_at = now()
      returning 1
    ) select v_m + count(*) into v_m from up;
  end loop;
  insert into public.cost_sync_runs (source, status, records, message, ran_by)
  values ('ca_agents', 'success', v_m, '依競品分析 Agent 執行紀錄估算', (select auth.uid()));
  return jsonb_build_object('records', v_n + v_m);
end $$;
revoke all on function public.sync_platform_costs() from public, anon;
grant execute on function public.sync_platform_costs() to authenticated;
