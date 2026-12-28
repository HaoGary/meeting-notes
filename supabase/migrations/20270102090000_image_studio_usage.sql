-- AI 圖像工作室使用紀錄＋平台費用自動估算
-- - image_studio_usage：每次生圖（Higgsfield）與去背（Recraft）一筆；只由 Edge Function image-studio 以服務金鑰寫入，前端不能寫
--   系統管理者可讀（之後也作為「生成紀錄」的資料來源）
-- - cost_services 新增 Higgsfield（自動估算 higgsfield_image）
-- - sync_platform_costs：原有 Recraft、OpenAI、Serper、Tavily 邏輯不變；新增「圖像工作室去背」（併入 Recraft）與 Higgsfield 生圖

create table if not exists public.image_studio_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,      -- Dashboard 以服務金鑰測試時為 null
  kind text not null check (kind in ('generate', 'remove_bg')),
  provider text not null check (provider in ('higgsfield', 'recraft')),
  model text not null check (char_length(model) between 1 and 120),     -- Higgsfield endpoint，例如 kling-image/v4.0/edit/series
  request_id text unique check (char_length(request_id) <= 64),         -- Higgsfield request_id；去背為 null
  images int not null default 1 check (images between 1 and 10),        -- 系列模式一次多張
  est_usd numeric(10, 4) check (est_usd >= 0),                          -- 送出時官方 Estimate API 的金額（整個請求）
  status text not null default 'queued' check (status in ('queued', 'in_progress', 'completed', 'failed', 'nsfw', 'canceled', 'error')),
  error text check (char_length(error) <= 300),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists image_studio_usage_created_idx on public.image_studio_usage (created_at desc);
create index if not exists image_studio_usage_pending_idx on public.image_studio_usage (created_at) where status in ('queued', 'in_progress');
alter table public.image_studio_usage enable row level security;
revoke all on public.image_studio_usage from anon, authenticated;
grant select on public.image_studio_usage to authenticated;
drop policy if exists image_studio_usage_select on public.image_studio_usage;
create policy image_studio_usage_select on public.image_studio_usage for select to authenticated using ((select public.is_system_admin()));

insert into public.cost_services (id, name, category, billing, currency, unit_price, unit_label, auto_source, note) values
  ('higgsfield', 'Higgsfield', 'ai_model', 'usage', 'USD', null, '張', 'higgsfield_image', 'AI 圖像工作室生圖（Muse、Grok、Seedream、Kling、Recraft V4.1）；依生成紀錄的官方預估金額自動估算')
on conflict (id) do nothing;

create or replace function public.sync_platform_costs() returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare v_svc public.cost_services; v_n int := 0; v_m int := 0; v_s int := 0; v_t int := 0; v_b int := 0; v_h int := 0;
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

  -- Higgsfield（AI 圖像工作室生圖）：已完成請求的預估金額（送出時由 Estimate API 取得），依台北日期與模型加總；失敗、不符規範、取消不收費
  for v_svc in select * from public.cost_services where active and auto_source = 'higgsfield_image' loop
    with d as (
      select (u.created_at at time zone 'Asia/Taipei')::date as day, u.model, count(*) as n, sum(u.images) as imgs, sum(coalesce(u.est_usd, 0)) as amount
      from public.image_studio_usage u where u.kind = 'generate' and u.status = 'completed' group by 1, 2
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
  return jsonb_build_object('records', v_n + v_m + v_s + v_t + v_b + v_h);
end $$;
revoke all on function public.sync_platform_costs() from public, anon;
grant execute on function public.sync_platform_costs() to authenticated;
