-- 綜合報告（報告 Agent）：整合各分析模組結果做二次分析，結果存在 ca_results（agent = 'report'）
-- 變更內容（只新增或放寬，不改既有資料）：
--   1. ca_agent_runs 的 Agent 類型加上 report（報告 Agent 的執行紀錄與費用）
--   2. 新增 ca_start_report(p_id)：只重新產生報告（不重新擷取、不重跑其他分析），需要競品分析管理權限
alter table public.ca_agent_runs drop constraint if exists ca_agent_runs_agent_check;
alter table public.ca_agent_runs add constraint ca_agent_runs_agent_check
  check (agent in ('master', 'research', 'uiux', 'function', 'design', 'rwd', 'compare', 'optimize', 'market', 'threat', 'news', 'report'));

create or replace function public.ca_start_report(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects; v_ai jsonb := public.ca_ai_status();
begin
  select * into r from public.ca_projects where id = p_id for update;
  if not found then perform public.ca_error(404, '找不到這個分析專案', 'NOT_FOUND'); end if;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中', 'CONFLICT'); end if;
  if r.run_no < 1 or not exists (select 1 from public.ca_results x where x.project_id = p_id and x.run_no = r.run_no) then
    perform public.ca_error(409, '請先完成 AI 分析', 'CONFLICT');
  end if;
  if not coalesce((v_ai->'ai'->>'enabled')::boolean, false) then
    perform public.ca_error(409, 'AI 分析尚未啟用：' || coalesce(v_ai->'ai'->>'reason', ''), 'AI_DISABLED');
  end if;
  update public.ca_projects set status = 'analyzing', updated_at = now(), updated_by = v_uid where id = p_id returning * into r;
  insert into public.ca_jobs (project_id, kind, run_no, payload)
  values (p_id, 'analyze', r.run_no, jsonb_build_object('budgetUsd', r.settings->'budgetUsd', 'agents', jsonb_build_array('report')));
  return public.ca_summary_json(r) || jsonb_build_object('dispatch', true);
end $$;
revoke all on function public.ca_start_report(uuid) from public, anon;
grant execute on function public.ca_start_report(uuid) to authenticated;
