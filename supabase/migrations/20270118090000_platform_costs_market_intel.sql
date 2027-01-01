-- 平台費用納入 AI 市場情報（健檢報告「資源共用」第 4 項）
-- - mi_runs 新增 model、tavily_credits、serper_searches（Worker 0.54.3 起分別記錄；只加欄位，不動既有資料表結構以外的內容）
-- - 既有紀錄回補：搜尋金額剛好等於「額度 × Tavily 單價」的（全部是 Tavily），額度記為 Tavily；有 AI 費用的模型記為當時 Worker 回報的快速模型
-- - sync_platform_costs()：原本的同步內容不變，另加市場情報的 AI 分析（OpenAI）、新聞搜尋（Tavily、Serper）
-- - mi_worker_finish()：接受新的三個欄位
-- 可重複執行
begin;

alter table public.mi_runs add column if not exists model text;
alter table public.mi_runs add column if not exists tavily_credits numeric not null default 0;
alter table public.mi_runs add column if not exists serper_searches int not null default 0;

update public.mi_runs set tavily_credits = search_credits
where tavily_credits = 0 and serper_searches = 0 and search_credits > 0 and round(search_usd, 6) = round(search_credits * 0.008, 6);
update public.mi_runs set model = coalesce((select value->'models'->>'fast' from public.app_settings where key = 'ca_worker'), 'gpt-6.1-terra')
where model is null and ai_usd > 0;

create or replace function public.mi_worker_finish(p_id uuid, p_status text, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.mi_runs r set status = p_status, finished_at = now(),
    searches = coalesce((p->>'searches')::int, r.searches), search_credits = coalesce((p->>'searchCredits')::numeric, r.search_credits),
    tavily_credits = coalesce((p->>'tavilyCredits')::numeric, r.tavily_credits), serper_searches = coalesce((p->>'serperSearches')::int, r.serper_searches),
    model = coalesce(nullif(p->>'model', ''), r.model),
    found = coalesce((p->>'found')::int, r.found), new_articles = coalesce((p->>'newArticles')::int, r.new_articles),
    analyzed = coalesce((p->>'analyzed')::int, r.analyzed), items_new = coalesce((p->>'itemsNew')::int, r.items_new),
    items_updated = coalesce((p->>'itemsUpdated')::int, r.items_updated), tokens_in = coalesce((p->>'tokensIn')::int, r.tokens_in),
    tokens_cached = coalesce((p->>'tokensCached')::int, r.tokens_cached), tokens_out = coalesce((p->>'tokensOut')::int, r.tokens_out),
    search_usd = coalesce((p->>'searchUsd')::numeric, r.search_usd), ai_usd = coalesce((p->>'aiUsd')::numeric, r.ai_usd),
    cost_usd = coalesce((p->>'searchUsd')::numeric, r.search_usd) + coalesce((p->>'aiUsd')::numeric, r.ai_usd),
    note = left(p->>'note', 500), error = left(p->>'error', 1000)
  where r.id = p_id;
end $$;
revoke all on function public.mi_worker_finish(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.mi_worker_finish(uuid, text, jsonb) to service_role;

update public.cost_services set note = '市場口碑、威脅預警新聞、AI 市場情報新聞搜尋；依使用額度自動估算，免費方案每月 1,000 額度' where auto_source = 'tavily';
update public.cost_services set note = '競品分析價格來源、AI 市場情報網頁補充（Google 搜尋）；依搜尋次數自動估算，免費額度 2,500 次' where auto_source = 'serper';
update public.cost_services set note = '競品分析 AI Agent、AI 市場情報分析；依執行紀錄（實際 token × 單價）自動估算，實際金額以 OpenAI 帳單為準' where auto_source = 'ca_agents';

create or replace function public.sync_platform_costs() returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare v_svc public.cost_services; v_n int := 0; v_m int := 0; v_s int := 0; v_t int := 0; v_b int := 0; v_h int := 0; v_g int := 0; v_u int := 0; v_mi int := 0;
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
  -- AI 圖像工作室・去背（Recraft，同一個帳號）：完成次數 × Recraft 單價
  for v_svc in select * from public.cost_services where active and auto_source = 'recraft_vectorize' loop
    with d as (
      select (u.created_at at time zone 'Asia/Taipei')::date as day, count(*) as n
      from public.image_studio_usage u where u.kind = 'remove_bg' and u.status = 'completed' group by 1
    ), up as (
      insert into public.cost_records (usage_date, service_id, item, model, usage_count, unit_cost, amount, currency, status, source, source_ref, note)
      select d.day, v_svc.id, 'AI 圖像工作室去背', 'Recraft Remove Background', d.n, v_svc.unit_price, d.n * coalesce(v_svc.unit_price, 0), v_svc.currency, 'estimated', 'auto',
        v_svc.id || ':bg:' || d.day, '依圖像工作室使用紀錄估算（完成次數 × 單價），實際金額以 Recraft 帳單為準'
      from d
      on conflict (source_ref) do update set usage_count = excluded.usage_count, unit_cost = excluded.unit_cost, amount = excluded.amount, currency = excluded.currency, updated_at = now()
      returning 1
    ) select v_b + count(*) into v_b from up;
  end loop;
  insert into public.cost_sync_runs (source, status, records, message, ran_by)
  values ('image_studio_bg', 'success', v_b, '依 AI 圖像工作室去背紀錄估算', (select auth.uid()));

  -- AI 圖像工作室・圖片放大（Recraft Crisp Upscale，同一個帳號）：實際扣點換算金額（沒有時用送出時的預估），依台北日期加總
  for v_svc in select * from public.cost_services where active and auto_source = 'recraft_vectorize' loop
    with d as (
      select (u.created_at at time zone 'Asia/Taipei')::date as day, count(*) as n, sum(coalesce(u.actual_usd, u.est_usd, 0)) as amount
      from public.image_studio_usage u where u.kind = 'upscale' and u.status = 'completed' group by 1
    ), up as (
      insert into public.cost_records (usage_date, service_id, item, model, usage_count, unit_cost, amount, currency, status, source, source_ref, note)
      select d.day, v_svc.id, 'AI 圖像工作室放大', 'Recraft Crisp Upscale', d.n, null, round(d.amount, 6), 'USD', 'estimated', 'auto',
        v_svc.id || ':up:' || d.day, '依圖像工作室使用紀錄（Recraft 回傳的扣點數換算），實際金額以 Recraft 帳單為準'
      from d
      on conflict (source_ref) do update set usage_count = excluded.usage_count, amount = excluded.amount, updated_at = now()
      returning 1
    ) select v_u + count(*) into v_u from up;
  end loop;
  insert into public.cost_sync_runs (source, status, records, message, ran_by)
  values ('image_studio_upscale', 'success', v_u, '依 AI 圖像工作室放大紀錄估算', (select auth.uid()));

  -- Higgsfield（AI 圖像工作室生圖）：已完成請求的預估金額（送出時由 Estimate API 取得），依台北日期與模型加總；失敗、不符規範、取消不收費
  for v_svc in select * from public.cost_services where active and auto_source = 'higgsfield_image' loop
    with d as (
      select (u.created_at at time zone 'Asia/Taipei')::date as day, u.model, count(*) as n, sum(u.images) as imgs, sum(coalesce(u.est_usd, 0)) as amount
      from public.image_studio_usage u where u.kind = 'generate' and u.provider = 'higgsfield' and u.status = 'completed' group by 1, 2
    ), up as (
      insert into public.cost_records (usage_date, service_id, item, model, usage_count, unit_cost, amount, currency, status, source, source_ref, note)
      select d.day, v_svc.id, 'AI 圖像工作室生圖', left(d.model, 80), d.imgs, null, round(d.amount, 6), 'USD', 'estimated', 'auto',
        v_svc.id || ':' || d.day || ':' || d.model, '依生成紀錄估算（送出時的官方預估金額，張數為圖片數），實際金額以 Higgsfield 帳單為準'
      from d
      on conflict (source_ref) do update set usage_count = excluded.usage_count, amount = excluded.amount, updated_at = now()
      returning 1
    ) select v_h + count(*) into v_h from up;
  end loop;
  insert into public.cost_sync_runs (source, status, records, message, ran_by)
  values ('higgsfield_image', 'success', v_h, '依 AI 圖像工作室生成紀錄估算', (select auth.uid()));

  -- Google Gemini API（AI 圖像工作室 Nano Banana 3）：已完成請求的預估金額（官方每張圖片價目，不含思考與輸入 token），依台北日期與模型加總
  for v_svc in select * from public.cost_services where active and auto_source = 'gemini_image' loop
    with d as (
      select (u.created_at at time zone 'Asia/Taipei')::date as day, u.model, sum(u.images) as imgs, sum(coalesce(u.est_usd, 0)) as amount
      from public.image_studio_usage u where u.kind = 'generate' and u.provider = 'google' and u.status = 'completed' group by 1, 2
    ), up as (
      insert into public.cost_records (usage_date, service_id, item, model, usage_count, unit_cost, amount, currency, status, source, source_ref, note)
      select d.day, v_svc.id, 'AI 圖像工作室生圖', left(d.model, 80), d.imgs, null, round(d.amount, 6), 'USD', 'estimated', 'auto',
        v_svc.id || ':' || d.day || ':' || d.model, '依生成紀錄估算（解析度單價，不含思考與輸入 token），實際金額以 Google 帳單為準'
      from d
      on conflict (source_ref) do update set usage_count = excluded.usage_count, amount = excluded.amount, updated_at = now()
      returning 1
    ) select v_g + count(*) into v_g from up;
  end loop;
  insert into public.cost_sync_runs (source, status, records, message, ran_by)
  values ('gemini_image', 'success', v_g, '依 AI 圖像工作室 Nano Banana 3 生成紀錄估算', (select auth.uid()));
  -- AI 市場情報（mi_runs，Worker 0.54.3 起分別記錄）：AI 分析併入 OpenAI、新聞搜尋併入 Tavily／Serper，依台北日期加總；金額為 Worker 依實際用量計算
  for v_svc in select * from public.cost_services where active and auto_source = 'ca_agents' loop
    with d as (
      select (coalesce(r.started_at, r.created_at) at time zone 'Asia/Taipei')::date as day, coalesce(r.model, 'unknown') as model, count(*) as n,
        sum(r.tokens_in + r.tokens_out) as tokens, sum(r.ai_usd) as amount
      from public.mi_runs r where r.status = 'done' and r.ai_usd > 0 group by 1, 2
    ), up as (
      insert into public.cost_records (usage_date, service_id, item, model, usage_count, tokens, unit_cost, amount, currency, status, source, source_ref, note)
      select d.day, v_svc.id, '市場情報 AI 分析', d.model, d.n, d.tokens, null, round(d.amount, 6), 'USD', 'estimated', 'auto',
        v_svc.id || ':mi:' || d.day || ':' || d.model, '依市場情報收集紀錄估算（實際 token × 單價），實際金額以 OpenAI 帳單為準'
      from d
      on conflict (source_ref) do update set usage_count = excluded.usage_count, tokens = excluded.tokens, amount = excluded.amount, note = excluded.note, updated_at = now()
      returning 1
    ) select v_mi + count(*) into v_mi from up;
  end loop;
  for v_svc in select * from public.cost_services where active and auto_source = 'tavily' loop
    with d as (
      select (coalesce(r.started_at, r.created_at) at time zone 'Asia/Taipei')::date as day, sum(r.tavily_credits) as n
      from public.mi_runs r where r.status = 'done' group by 1
    ), up as (
      insert into public.cost_records (usage_date, service_id, item, model, usage_count, unit_cost, amount, currency, status, source, source_ref, note)
      select d.day, v_svc.id, '市場情報新聞搜尋', 'Tavily Search', d.n, v_svc.unit_price, round(d.n * coalesce(v_svc.unit_price, 0), 6), v_svc.currency, 'estimated', 'auto',
        v_svc.id || ':mi:' || d.day, '依市場情報收集紀錄估算（Tavily 回傳的實際額度 × 單價），以 Tavily 帳單為準'
      from d where d.n > 0
      on conflict (source_ref) do update set usage_count = excluded.usage_count, unit_cost = excluded.unit_cost, amount = excluded.amount, currency = excluded.currency, updated_at = now()
      returning 1
    ) select v_mi + count(*) into v_mi from up;
  end loop;
  for v_svc in select * from public.cost_services where active and auto_source = 'serper' loop
    with d as (
      select (coalesce(r.started_at, r.created_at) at time zone 'Asia/Taipei')::date as day, sum(r.serper_searches) as n
      from public.mi_runs r where r.status = 'done' group by 1
    ), up as (
      insert into public.cost_records (usage_date, service_id, item, model, usage_count, unit_cost, amount, currency, status, source, source_ref, note)
      select d.day, v_svc.id, '市場情報網頁搜尋', 'Serper Google Search', d.n, v_svc.unit_price, round(d.n * coalesce(v_svc.unit_price, 0), 6), v_svc.currency, 'estimated', 'auto',
        v_svc.id || ':mi:' || d.day, '依市場情報收集紀錄估算（搜尋次數 × 單價），免費額度內實際為 0；以 Serper 帳單為準'
      from d where d.n > 0
      on conflict (source_ref) do update set usage_count = excluded.usage_count, unit_cost = excluded.unit_cost, amount = excluded.amount, currency = excluded.currency, updated_at = now()
      returning 1
    ) select v_mi + count(*) into v_mi from up;
  end loop;
  insert into public.cost_sync_runs (source, status, records, message, ran_by)
  values ('market_intel', 'success', v_mi, '依市場情報收集紀錄估算（AI 分析、Tavily、Serper）', (select auth.uid()));
  return jsonb_build_object('records', v_n + v_m + v_s + v_t + v_b + v_h + v_g + v_u + v_mi);
end $$;
revoke all on function public.sync_platform_costs() from public, anon;
grant execute on function public.sync_platform_costs() to authenticated;

commit;
