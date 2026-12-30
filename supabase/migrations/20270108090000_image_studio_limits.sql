-- ════════════════════════════════════════════════════════════════════
-- AI 圖像工作室：生成資源與成本控制
-- 1. app_settings 新增 image_studio_limits：預設值、單次上限、每人／全公司每日與每月的張數與預算、參考圖上限、
--    80% 提醒門檻、可用解析度、重試次數、各服務單價（原本寫死在程式裡，改由管理員調整）
-- 2. image_studio_usage 新增：實際 token、實際費用、費用來源（estimate／actual）、生成耗時、參數指紋；類型新增 upscale（Recraft Crisp Upscale）
--    image_studio_images 類型新增 upscale
-- 3. image_studio_reserve：送出前在資料庫內加鎖檢查用量，未超過才建立使用紀錄（並行請求依序檢查，不會一起超額）
--    image_studio_quota：目前用量與上限（前端顯示、80% 提醒）
-- 4. sync_platform_costs：新增「圖像工作室放大」（併入 Recraft）；其他邏輯不變
-- 只新增設定、欄位、函式；不修改、不刪除既有資料。可重複執行。
-- ════════════════════════════════════════════════════════════════════

-- 1. 設定（null 代表不限制）
insert into public.app_settings (key, value) values ('image_studio_limits', jsonb_build_object(
  'defaults', jsonb_build_object('count', 1, 'tier', 'draft', 'refs', 1),
  'counts', jsonb_build_array(1, 2, 4),
  'maxPerRequest', 4,
  'maxRefs', 5,                                                   -- 參考圖上限（含角色圖、姿勢圖）；建議 3 張以內，超過時提示可能增加費用
  'recommendRefs', 3,
  'tiers', jsonb_build_array('draft', 'standard', 'high', 'ultra'),
  'retry', 1,
  'warnRatio', 0.8,
  -- 只限制張數；金額上限不設定（null＝不限制，仍可由資料庫設定）
  'user', jsonb_build_object('dailyImages', 30, 'monthlyImages', 300, 'dailyUsd', null, 'monthlyUsd', null),
  'org', jsonb_build_object('dailyImages', 300, 'monthlyImages', 3000, 'dailyUsd', null, 'monthlyUsd', null),
  'prices', jsonb_build_object(
    'google', jsonb_build_object('1K', 0.0336, '2K', 0.0504, '4K', 0.113),            -- Nano Banana 3 每張輸出圖片（官方價目，Standard）
    'flashLite', jsonb_build_object('input', 0.30, 'output', 2.50),                   -- Gemini 3.5 Flash-Lite 每百萬 token（AI 分析）
    'recraft', jsonb_build_object('upscale', 0.004, 'remove_bg', 0.01))               -- Recraft Crisp Upscale、Remove Background 每次
)) on conflict (key) do nothing;

-- 2. 使用紀錄欄位
alter table public.image_studio_usage add column if not exists input_tokens int check (input_tokens >= 0);
alter table public.image_studio_usage add column if not exists output_tokens int check (output_tokens >= 0);
alter table public.image_studio_usage add column if not exists actual_usd numeric(10, 4) check (actual_usd >= 0);
alter table public.image_studio_usage add column if not exists cost_source text check (cost_source in ('estimate', 'actual'));
alter table public.image_studio_usage add column if not exists duration_ms int check (duration_ms >= 0);
alter table public.image_studio_usage add column if not exists params_hash text check (char_length(params_hash) = 64);
alter table public.image_studio_usage add column if not exists retries int not null default 0 check (retries between 0 and 5);
alter table public.image_studio_usage drop constraint if exists image_studio_usage_kind_check;
alter table public.image_studio_usage add constraint image_studio_usage_kind_check check (kind in ('generate', 'remove_bg', 'upscale'));
create index if not exists image_studio_usage_user_created_idx on public.image_studio_usage (user_id, created_at desc);
create index if not exists image_studio_usage_params_idx on public.image_studio_usage (user_id, params_hash) where params_hash is not null;
alter table public.image_studio_images drop constraint if exists image_studio_images_kind_check;
alter table public.image_studio_images add constraint image_studio_images_kind_check check (kind in ('generate', 'remove_bg', 'layer', 'reference', 'upscale'));

-- 3. 用量計算（台北時區的今日、本月）：失敗、不符規範、取消、錯誤不計；進行中的請求以預估金額佔用額度
--    張數只算生成圖片（不含圖層拆分、AI 分析、去背、放大）；金額全部計入
create or replace function public.image_studio_totals(p_user uuid) returns jsonb
  language sql stable security definer set search_path = '' as $$
  with b as (
    select date_trunc('day', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei' as d0,
           date_trunc('month', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei' as m0
  ), u as (
    select x.user_id, x.created_at, coalesce(x.actual_usd, x.est_usd, 0) as usd,
           case when x.kind = 'generate' and x.model not like '%/layers' and x.model not like '%analyze' then x.images else 0 end as imgs
    from public.image_studio_usage x, b
    where x.created_at >= b.m0 and x.status not in ('failed', 'nsfw', 'canceled', 'error')
  )
  select jsonb_build_object(
    'user', jsonb_build_object(
      'dailyImages', coalesce(sum(imgs) filter (where user_id = p_user and created_at >= (select d0 from b)), 0),
      'monthlyImages', coalesce(sum(imgs) filter (where user_id = p_user), 0),
      'dailyUsd', round(coalesce(sum(usd) filter (where user_id = p_user and created_at >= (select d0 from b)), 0), 4),
      'monthlyUsd', round(coalesce(sum(usd) filter (where user_id = p_user), 0), 4)),
    'org', jsonb_build_object(
      'dailyImages', coalesce(sum(imgs) filter (where created_at >= (select d0 from b)), 0),
      'monthlyImages', coalesce(sum(imgs), 0),
      'dailyUsd', round(coalesce(sum(usd) filter (where created_at >= (select d0 from b)), 0), 4),
      'monthlyUsd', round(coalesce(sum(usd), 0), 4)))
  from u
$$;
revoke all on function public.image_studio_totals(uuid) from public, anon, authenticated;

create or replace function public.image_studio_quota(p_user uuid) returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('used', public.image_studio_totals(p_user),
    'limits', coalesce((select value from public.app_settings where key = 'image_studio_limits'), '{}'::jsonb))
$$;
revoke all on function public.image_studio_quota(uuid) from public, anon, authenticated;

-- 送出前預留：p_images 本次生成張數（非生圖填 0）、p_usd 本次預估金額、p_row 使用紀錄欄位
-- 回傳 { ok: true, id, used, warn } 或 { ok: false, code, scope, period, used, limit }
create or replace function public.image_studio_reserve(p_user uuid, p_images int, p_usd numeric, p_row jsonb) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare
  v_cfg jsonb; v_used jsonb; v_id uuid; v_warn boolean := false; v_ratio numeric;
  v_scope text; v_key text; v_add numeric; v_lim numeric; v_cur numeric;
begin
  -- 全部預留依序執行：並行請求不會同時通過檢查
  perform pg_advisory_xact_lock(hashtext('image_studio_reserve'));
  select coalesce(value, '{}'::jsonb) into v_cfg from public.app_settings where key = 'image_studio_limits';
  v_cfg := coalesce(v_cfg, '{}'::jsonb);
  if p_images > 0 and (v_cfg->>'maxPerRequest') is not null and p_images > (v_cfg->>'maxPerRequest')::int then
    return jsonb_build_object('ok', false, 'code', 'OVER_REQUEST', 'scope', 'request', 'period', 'request', 'used', 0, 'limit', (v_cfg->>'maxPerRequest')::int);
  end if;
  v_used := public.image_studio_totals(p_user);
  v_ratio := coalesce((v_cfg->>'warnRatio')::numeric, 0.8);
  foreach v_scope in array array['user', 'org'] loop
    foreach v_key in array array['dailyImages', 'monthlyImages', 'dailyUsd', 'monthlyUsd'] loop
      v_lim := (v_cfg->v_scope->>v_key)::numeric;
      continue when v_lim is null;
      v_cur := (v_used->v_scope->>v_key)::numeric;
      v_add := case when v_key like '%Images' then greatest(p_images, 0) else greatest(coalesce(p_usd, 0), 0) end;
      -- 會增加用量的工作：加上後超過上限就擋下；不增加這項用量的（例如 0 張的分析）只在已用完時擋下
      if (v_add > 0 and v_cur + v_add > v_lim) or (v_add = 0 and v_cur >= v_lim) then
        return jsonb_build_object('ok', false, 'code', 'OVER_LIMIT', 'scope', v_scope, 'period', case when v_key like 'daily%' then 'daily' else 'monthly' end,
          'metric', case when v_key like '%Images' then 'images' else 'usd' end, 'used', v_cur, 'limit', v_lim, 'adding', v_add);
      end if;
      if v_lim > 0 and (v_cur + v_add) >= v_lim * v_ratio then v_warn := true; end if;
    end loop;
  end loop;
  insert into public.image_studio_usage (user_id, kind, provider, model, images, est_usd, status, input, mode, params_hash, cost_source)
  select p_user, r.kind, r.provider, r.model, coalesce(r.images, 1), p_usd, 'queued', r.input, r.mode, r.params_hash, 'estimate'
  from jsonb_populate_record(null::public.image_studio_usage, p_row) r
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'warn', v_warn, 'used', public.image_studio_totals(p_user));
end $$;
revoke all on function public.image_studio_reserve(uuid, int, numeric, jsonb) from public, anon, authenticated;

-- 4. 平台費用同步：新增圖像工作室放大
create or replace function public.sync_platform_costs() returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare v_svc public.cost_services; v_n int := 0; v_m int := 0; v_s int := 0; v_t int := 0; v_b int := 0; v_h int := 0; v_g int := 0; v_u int := 0;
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
  return jsonb_build_object('records', v_n + v_m + v_s + v_t + v_b + v_h + v_g + v_u);
end $$;
revoke all on function public.sync_platform_costs() from public, anon;
grant execute on function public.sync_platform_costs() to authenticated;
