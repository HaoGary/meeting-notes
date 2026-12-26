-- 競品分析 › 價格來源（Serper.dev）：費用納入平台費用管理；同時補上 Tavily
-- - 價格快照存在既有的 ca_results（agent = 'pricing'，每次分析一筆），不新增資料表、不修改既有資料表結構
-- - 新增 2 個費用服務：Serper（每次搜尋 US$0.001，US$50／5 萬次）、Tavily（每個額度 US$0.008）；單價可在「平台費用管理」修改
-- - sync_platform_costs：原有 Recraft、OpenAI 邏輯不變，新增 Serper 與 Tavily 的自動估算
insert into public.cost_services (id, name, category, billing, currency, unit_price, unit_label, auto_source, note) values
  ('serper', 'Serper', 'third_party', 'usage', 'USD', 0.001, '次', 'serper', '競品分析價格來源（Google 搜尋）；依搜尋次數自動估算，免費額度 2,500 次'),
  ('tavily', 'Tavily', 'third_party', 'usage', 'USD', 0.008, '額度', 'tavily', '市場口碑與威脅預警新聞搜尋；依使用額度自動估算，免費方案每月 1,000 額度')
on conflict (id) do nothing;

create or replace function public.sync_platform_costs() returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare v_svc public.cost_services; v_n int := 0; v_m int := 0; v_s int := 0; v_t int := 0;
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

  -- Serper（競品分析 › 價格來源）：每次分析的搜尋次數（含同一次分析重跑前已用的次數），依台北日期加總
  for v_svc in select * from public.cost_services where active and auto_source = 'serper' loop
    with d as (
      select (x.created_at at time zone 'Asia/Taipei')::date as day,
        sum(coalesce((x.data->'serper'->>'searches')::int, 0) + coalesce((x.data->'serper'->>'carried')::int, 0)) as n
      from public.ca_results x where x.agent = 'pricing' and x.site_id is null group by 1
    ), up as (
      insert into public.cost_records (usage_date, service_id, item, model, usage_count, unit_cost, amount, currency, status, source, source_ref, note)
      select d.day, v_svc.id, '競品分析價格搜尋', 'Serper Google Search', d.n, v_svc.unit_price, round(d.n * coalesce(v_svc.unit_price, 0), 6), v_svc.currency, 'estimated', 'auto',
        v_svc.id || ':' || d.day, '依分析紀錄估算（搜尋次數 × 單價），免費額度內實際為 0；以 Serper 帳單為準'
      from d where d.n > 0
      on conflict (source_ref) do update set usage_count = excluded.usage_count, unit_cost = excluded.unit_cost, amount = excluded.amount, currency = excluded.currency, updated_at = now()
      returning 1
    ) select v_s + count(*) into v_s from up;
  end loop;
  insert into public.cost_sync_runs (source, status, records, message, ran_by)
  values ('serper', 'success', v_s, '依競品分析價格搜尋次數估算', (select auth.uid()));

  -- Tavily（市場口碑、威脅預警新聞）：口碑搜尋次數＋補內文（每 5 個網址 1 次，沿用快取時不計）＋新聞搜尋次數
  for v_svc in select * from public.cost_services where active and auto_source = 'tavily' loop
    with u as (
      select x.created_at as ts, coalesce((x.data->'voc'->>'searches')::int, 0) + ceil(coalesce((x.data->'voc'->>'extracted')::int, 0) / 5.0)::int as n
      from public.ca_results x where x.agent = 'market' and x.site_id is null and x.data ? 'voc' and coalesce((x.data->'voc'->>'cached')::boolean, false) = false
      union all
      select coalesce(r.started_at, r.finished_at), coalesce(r.news_queries, 0) from public.ti_runs r
    ), d as (
      select (ts at time zone 'Asia/Taipei')::date as day, sum(n) as n from u where ts is not null group by 1
    ), up as (
      insert into public.cost_records (usage_date, service_id, item, model, usage_count, unit_cost, amount, currency, status, source, source_ref, note)
      select d.day, v_svc.id, '市場口碑與新聞搜尋', 'Tavily Search', d.n, v_svc.unit_price, round(d.n * coalesce(v_svc.unit_price, 0), 6), v_svc.currency, 'estimated', 'auto',
        v_svc.id || ':' || d.day, '依分析紀錄估算（額度 × 單價），免費方案額度內實際為 0；以 Tavily 帳單為準'
      from d where d.n > 0
      on conflict (source_ref) do update set usage_count = excluded.usage_count, unit_cost = excluded.unit_cost, amount = excluded.amount, currency = excluded.currency, updated_at = now()
      returning 1
    ) select v_t + count(*) into v_t from up;
  end loop;
  insert into public.cost_sync_runs (source, status, records, message, ran_by)
  values ('tavily', 'success', v_t, '依市場口碑與新聞搜尋次數估算', (select auth.uid()));
  return jsonb_build_object('records', v_n + v_m + v_s + v_t);
end $$;
revoke all on function public.sync_platform_costs() from public, anon;
grant execute on function public.sync_platform_costs() to authenticated;
