-- ════════════════════════════════════════════════════════════════════
-- 競品分析：刪除專案後保留 AI 費用紀錄
-- 1. 新增 ca_cost_log：Agent 執行紀錄被刪除前，把有費用的紀錄（日期、模型、token、費用、專案名稱）存下來
-- 2. ca_agent_runs 刪除前自動寫入 ca_cost_log（觸發器）
-- 3. ca_delete：先刪執行紀錄（此時專案與網站名稱還查得到），再刪專案；其餘行為不變
-- 4. sync_platform_costs：OpenAI 費用改為加總「現有執行紀錄＋已刪除專案的費用紀錄」；Recraft 部分不變
-- 5. 補回 12/1、12/2 已刪除的測試專案（734fb113…）的 36 筆執行費用（數字取自刪除前查詢的實際紀錄）
-- 分析結果、報告、截圖仍照原本方式刪除；只保留費用。
-- ════════════════════════════════════════════════════════════════════

-- 1. 費用紀錄
create table if not exists public.ca_cost_log (
  run_id        uuid primary key,              -- 原 ca_agent_runs.id
  project_id    uuid not null,                 -- 專案已刪除，不設外鍵
  project_name  text,
  site_name     text,
  agent         text not null,
  run_no        int,
  model         text not null,
  tokens_in     int not null default 0,
  tokens_cached int not null default 0,
  tokens_out    int not null default 0,
  cost_usd      numeric(10, 4) not null,
  started_at    timestamptz,
  finished_at   timestamptz,
  archived_at   timestamptz not null default now()
);
create index if not exists ca_cost_log_day_idx on public.ca_cost_log (coalesce(started_at, finished_at));
alter table public.ca_cost_log enable row level security;
revoke all on public.ca_cost_log from anon, authenticated;

-- 2. 刪除執行紀錄前寫入費用紀錄（只記有費用的；測試模式清除的 0 元紀錄不記）
create or replace function public.ca_archive_agent_run() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.model is not null and old.cost_usd > 0 then
    insert into public.ca_cost_log (run_id, project_id, project_name, site_name, agent, run_no, model, tokens_in, tokens_cached, tokens_out, cost_usd, started_at, finished_at)
    values (old.id, old.project_id,
      (select p.name from public.ca_projects p where p.id = old.project_id),
      (select s.name from public.ca_sites s where s.id = old.site_id),
      old.agent, old.run_no, old.model, old.tokens_in, old.tokens_cached, old.tokens_out, old.cost_usd, old.started_at, old.finished_at)
    on conflict (run_id) do nothing;
  end if;
  return old;
end $$;
revoke all on function public.ca_archive_agent_run() from public, anon, authenticated;
drop trigger if exists ca_agent_runs_archive on public.ca_agent_runs;
create trigger ca_agent_runs_archive before delete on public.ca_agent_runs for each row execute function public.ca_archive_agent_run();

-- 3. 刪除專案：先刪執行紀錄（觸發器記下專案與網站名稱），其餘不變
create or replace function public.ca_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.ca_projects;
begin
  perform public.ca_guard('ai.competitor_manage');
  r := public.ca_project_row(p_id);
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '執行中的專案不能刪除，請先取消', 'CONFLICT'); end if;
  insert into public.ca_storage_cleanup (prefix) values (p_id::text || '/') on conflict do nothing;
  delete from public.ca_agent_runs where project_id = p_id;
  delete from public.ca_projects where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- 4. 費用同步：OpenAI 加總現有執行紀錄＋已刪除專案的費用紀錄（Recraft 部分與原本相同）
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
    with runs as (
      select r.model, r.tokens_in, r.tokens_out, r.cost_usd, coalesce(r.started_at, r.finished_at) as ts
      from public.ca_agent_runs r where r.model is not null and r.cost_usd > 0
      union all
      select l.model, l.tokens_in, l.tokens_out, l.cost_usd, coalesce(l.started_at, l.finished_at)
      from public.ca_cost_log l where not exists (select 1 from public.ca_agent_runs r where r.id = l.run_id)
    ), d as (
      select (ts at time zone 'Asia/Taipei')::date as day, model, count(*) as n, sum(tokens_in + tokens_out) as tokens, sum(cost_usd) as amount
      from runs where ts is not null group by 1, 2
    ), up as (
      insert into public.cost_records (usage_date, service_id, item, model, usage_count, tokens, unit_cost, amount, currency, status, source, source_ref, note)
      select d.day, v_svc.id, '競品分析 AI Agent', d.model, d.n, d.tokens, null, round(d.amount, 6), 'USD', 'estimated', 'auto',
        v_svc.id || ':' || d.day || ':' || d.model, '依 Agent 執行紀錄估算（實際 token × 單價，含已刪除的專案），實際金額以 OpenAI 帳單為準'
      from d
      on conflict (source_ref) do update set usage_count = excluded.usage_count, tokens = excluded.tokens, amount = excluded.amount, note = excluded.note, updated_at = now()
      returning 1
    ) select v_m + count(*) into v_m from up;
  end loop;
  insert into public.cost_sync_runs (source, status, records, message, ran_by)
  values ('ca_agents', 'success', v_m, '依競品分析 Agent 執行紀錄估算（含已刪除的專案）', (select auth.uid()));
  return jsonb_build_object('records', v_n + v_m);
end $$;
revoke all on function public.sync_platform_costs() from public, anon;
grant execute on function public.sync_platform_costs() to authenticated;

-- 5. 補回已刪除測試專案的費用（只在尚未補過時執行）
--    12/1（台北）18 筆：Phase 5.2／5.3 測試；12/2（台北）18 筆：Phase 5.4 完整測試
insert into public.ca_cost_log (run_id, project_id, project_name, site_name, agent, run_no, model, tokens_in, tokens_cached, tokens_out, cost_usd, started_at, finished_at)
select gen_random_uuid(), '734fb113-f620-46f3-ab17-6985dd4190ea', '旅遊測試（已刪除，費用補登）', v.site, v.agent, 0, v.model, v.tin, v.tcached, v.tout, v.cost, v.started::timestamptz, v.finished::timestamptz
from (values
  ('uiux', '喜鴻旅遊', 'gpt-5-mini', 16997, 0, 3171, 0.0106, null, '2026-12-01 13:44:35.931+00'),
  ('uiux', '可樂旅遊', 'gpt-5-mini', 17380, 0, 3556, 0.0115, null, '2026-12-01 13:45:16.242+00'),
  ('uiux', '山富旅遊', 'gpt-5-mini', 18353, 1664, 3396, 0.0110, null, '2026-12-01 13:46:10.508+00'),
  ('research', '喜鴻旅遊', 'gpt-5-mini', 6309, 0, 2291, 0.0062, null, '2026-12-01 14:57:20.946+00'),
  ('research', '可樂旅遊', 'gpt-5-mini', 6058, 0, 2478, 0.0065, null, '2026-12-01 14:57:48.99+00'),
  ('research', '山富旅遊', 'gpt-5-mini', 6796, 0, 2206, 0.0061, null, '2026-12-01 14:58:16.445+00'),
  ('uiux', '喜鴻旅遊', 'gpt-5-mini', 17930, 0, 3281, 0.0110, null, '2026-12-01 14:59:09.765+00'),
  ('uiux', '可樂旅遊', 'gpt-5-mini', 20869, 1664, 4123, 0.0131, null, '2026-12-01 15:00:22.773+00'),
  ('uiux', '山富旅遊', 'gpt-5-mini', 20874, 0, 3736, 0.0127, null, '2026-12-01 15:01:13.387+00'),
  ('function', '喜鴻旅遊', 'gpt-5-mini', 8559, 0, 3059, 0.0083, null, '2026-12-01 15:01:53.59+00'),
  ('function', '可樂旅遊', 'gpt-5-mini', 8294, 0, 4204, 0.0105, null, '2026-12-01 15:02:54.728+00'),
  ('function', '山富旅遊', 'gpt-5-mini', 9150, 0, 4893, 0.0121, null, '2026-12-01 15:04:07.847+00'),
  ('design', '喜鴻旅遊', 'gpt-5-mini', 2158, 0, 1356, 0.0033, null, '2026-12-01 15:04:24.87+00'),
  ('design', '可樂旅遊', 'gpt-5-mini', 2106, 0, 1435, 0.0034, null, '2026-12-01 15:04:43.094+00'),
  ('design', '山富旅遊', 'gpt-5-mini', 2063, 0, 1900, 0.0043, null, '2026-12-01 15:05:05.938+00'),
  ('rwd', '喜鴻旅遊', 'gpt-5-mini', 9472, 0, 2086, 0.0065, null, '2026-12-01 15:05:36.926+00'),
  ('rwd', '可樂旅遊', 'gpt-5-mini', 10849, 0, 1813, 0.0063, null, '2026-12-01 15:06:05.876+00'),
  ('rwd', '山富旅遊', 'gpt-5-mini', 10937, 0, 1724, 0.0062, null, '2026-12-01 15:06:32.05+00'),
  ('research', '喜鴻旅遊', 'gpt-5-mini', 6508, 0, 2270, 0.0062, '2026-12-02 01:53:42.895+00', null),
  ('research', '可樂旅遊', 'gpt-5-mini', 6215, 0, 2466, 0.0065, '2026-12-02 01:53:42.949+00', null),
  ('research', '山富旅遊', 'gpt-5-mini', 6985, 0, 2344, 0.0064, '2026-12-02 01:53:42.951+00', null),
  ('uiux', '喜鴻旅遊', 'gpt-5-mini', 17930, 0, 2798, 0.0101, '2026-12-02 01:54:40.518+00', null),
  ('uiux', '山富旅遊', 'gpt-5-mini', 20874, 0, 2099, 0.0090, '2026-12-02 01:54:40.7+00', null),
  ('uiux', '可樂旅遊', 'gpt-5-mini', 20869, 0, 3219, 0.0113, '2026-12-02 01:54:40.945+00', null),
  ('function', '山富旅遊', 'gpt-5-mini', 9237, 0, 4186, 0.0103, '2026-12-02 01:55:23.295+00', null),
  ('function', '喜鴻旅遊', 'gpt-5-mini', 8650, 0, 3587, 0.0090, '2026-12-02 01:55:23.307+00', null),
  ('function', '可樂旅遊', 'gpt-5-mini', 8385, 0, 3677, 0.0095, '2026-12-02 01:55:23.407+00', null),
  ('design', '喜鴻旅遊', 'gpt-5-mini', 2218, 0, 1319, 0.0032, '2026-12-02 01:56:38.43+00', null),
  ('design', '可樂旅遊', 'gpt-5-mini', 2127, 0, 1566, 0.0034, '2026-12-02 01:56:38.615+00', null),
  ('design', '山富旅遊', 'gpt-5-mini', 2141, 0, 1301, 0.0031, '2026-12-02 01:56:38.616+00', null),
  ('rwd', '喜鴻旅遊', 'gpt-5-mini', 9485, 0, 2004, 0.0064, '2026-12-02 01:57:13.212+00', null),
  ('rwd', '可樂旅遊', 'gpt-5-mini', 10862, 0, 1729, 0.0062, '2026-12-02 01:57:13.353+00', null),
  ('rwd', '山富旅遊', 'gpt-5-mini', 10950, 0, 2080, 0.0069, '2026-12-02 01:57:13.674+00', null),
  ('compare', null, 'gpt-5.5', 10277, 0, 2293, 0.0601, '2026-12-02 01:57:44.974+00', null),
  ('optimize', null, 'gpt-5.5', 10441, 0, 2350, 0.0614, '2026-12-02 01:58:12.644+00', null),
  ('master', null, 'gpt-5.5', 1839, 0, 527, 0.0125, '2026-12-02 01:58:39.833+00', null)
) as v(agent, site, model, tin, tcached, tout, cost, started, finished)
where not exists (select 1 from public.ca_cost_log where project_id = '734fb113-f620-46f3-ab17-6985dd4190ea');

-- 執行後請到「平台費用管理」按「重新同步」，費用會依上述紀錄重新加總。
-- 檢查：select (coalesce(started_at, finished_at) at time zone 'Asia/Taipei')::date day, model, count(*), sum(cost_usd) from public.ca_cost_log group by 1, 2 order by 1, 2;
--   預期 2026-12-01 gpt-5-mini 18 筆 0.1496；2026-12-02 gpt-5-mini 15 筆 0.1075、gpt-5.5 3 筆 0.1340
