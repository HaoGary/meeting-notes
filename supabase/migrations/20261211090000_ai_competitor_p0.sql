-- ════════════════════════════════════════════════════════════════════
-- 競品分析 P0（階段 A）：擷取覆蓋關鍵旅程、我方網站必填／市場研究模式
-- 規格：docs/competitor-p0-spec.md
--
-- 1. 設定新增 mode（own 比較我方／market 市場研究）、tasks（分析任務）、scopePath（限制在起始路徑，Worker 自動判斷）
-- 2. ca_sites 新增 key_pages（每站最多 5 個關鍵頁面網址，同網站）
-- 3. ca_pages.source 允許 'key'（關鍵頁面）
-- 4. ca_create：接受 keyPages；mode=own 必須剛好 1 個我方網站，mode=market 不可標記我方
-- 5. ca_update：切換為 own 時必須已有我方網站
-- 6. 新增 ca_add_key_pages：補上關鍵頁面，只擷取這幾頁
-- 7. ca_get：網站多回傳 keyPages 與各頁面類型的已擷取頁數（覆蓋率檢查用）
-- 8. 既有專案補值：有我方網站 → own，沒有 → market；tasks、scopePath 補預設值
--
-- 只新增欄位、放寬限制、更新函式；不刪除或修改既有資料（除了上述設定補值）。
-- 執行方式：Supabase Dashboard → SQL Editor 貼上執行（可重複執行）。
-- ════════════════════════════════════════════════════════════════════

-- ── 1. 設定驗證：新增 mode、tasks、scopePath（未提供時用預設值，舊設定仍有效）──
create or replace function public.ca_check_settings(p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare v_pages int; v_depth int; v_budget numeric; v_ex text; v_line text; v_mode text; v_tasks jsonb; v_scope boolean;
begin
  if p is null or jsonb_typeof(p) <> 'object' then perform public.ca_error(422, '分析範圍設定不正確', 'VALIDATION'); end if;
  begin
    v_pages := (p->>'maxPages')::int; v_depth := (p->>'maxDepth')::int; v_budget := (p->>'budgetUsd')::numeric;
  exception when others then perform public.ca_error(422, '分析範圍設定不正確', 'VALIDATION');
  end;
  if v_pages is null or v_pages not in (10, 20, 30, 50) then perform public.ca_error(422, '請選擇頁數上限', 'VALIDATION', '{"errors":{"settings":{"maxPages":"請選擇頁數上限"}}}'); end if;
  if v_depth is null or v_depth not between 1 and 4 then perform public.ca_error(422, '請選擇探索深度', 'VALIDATION', '{"errors":{"settings":{"maxDepth":"請選擇探索深度"}}}'); end if;
  if jsonb_typeof(p->'devices') <> 'array' or jsonb_array_length(p->'devices') = 0
     or exists (select 1 from jsonb_array_elements_text(p->'devices') d where d not in ('desktop', 'mobile')) then
    perform public.ca_error(422, '至少選擇一種裝置', 'VALIDATION', '{"errors":{"settings":{"devices":"至少選擇一種裝置"}}}');
  end if;
  if jsonb_typeof(p->'focus') <> 'array' or jsonb_array_length(p->'focus') = 0
     or exists (select 1 from jsonb_array_elements_text(p->'focus') d where d not in ('uiux', 'function', 'design', 'rwd')) then
    perform public.ca_error(422, '至少選擇一個分析重點', 'VALIDATION', '{"errors":{"settings":{"focus":"至少選擇一個分析重點"}}}');
  end if;
  if v_budget is null or v_budget < 0.5 or v_budget > 20 then perform public.ca_error(422, '預算需介於 US$0.5～20', 'VALIDATION', '{"errors":{"settings":{"budgetUsd":"預算需介於 US$0.5～20"}}}'); end if;
  v_ex := coalesce(p->>'exclude', '');
  if char_length(v_ex) > 1000 then perform public.ca_error(422, '排除路徑太長', 'VALIDATION'); end if;
  foreach v_line in array string_to_array(v_ex, E'\n') loop
    if btrim(v_line) <> '' and left(btrim(v_line), 1) <> '/' then
      perform public.ca_error(422, format('「%s」需以 / 開頭', btrim(v_line)), 'VALIDATION', jsonb_build_object('errors', jsonb_build_object('settings', jsonb_build_object('exclude', format('「%s」需以 / 開頭', btrim(v_line))))));
    end if;
  end loop;
  -- 新增：模式、分析任務、起始路徑限制
  v_mode := coalesce(nullif(p->>'mode', ''), 'own');
  if v_mode not in ('own', 'market') then perform public.ca_error(422, '分析模式不正確', 'VALIDATION', '{"errors":{"settings":{"mode":"分析模式不正確"}}}'); end if;
  v_tasks := coalesce(p->'tasks', '["find","detail","convert"]'::jsonb);
  if jsonb_typeof(v_tasks) <> 'array' or jsonb_array_length(v_tasks) = 0
     or exists (select 1 from jsonb_array_elements_text(v_tasks) d where d not in ('find', 'detail', 'convert', 'member')) then
    perform public.ca_error(422, '至少選擇一個分析任務', 'VALIDATION', '{"errors":{"settings":{"tasks":"至少選擇一個分析任務"}}}');
  end if;
  v_scope := coalesce((p->>'scopePath')::boolean, true);
  return jsonb_build_object('maxPages', v_pages, 'maxDepth', v_depth, 'budgetUsd', v_budget,
    'devices', (select jsonb_agg(distinct d) from jsonb_array_elements_text(p->'devices') d),
    'focus', (select jsonb_agg(distinct d) from jsonb_array_elements_text(p->'focus') d),
    'exclude', v_ex, 'mode', v_mode,
    'tasks', (select jsonb_agg(t order by array_position(array['find', 'detail', 'convert', 'member'], t)) from (select distinct t from jsonb_array_elements_text(v_tasks) t) x),
    'scopePath', v_scope);
end $$;

-- ── 2. 關鍵頁面欄位 ──
alter table public.ca_sites add column if not exists key_pages text[] not null default '{}';

-- ── 3. 頁面來源允許 'key' ──
alter table public.ca_pages drop constraint if exists ca_pages_source_check;
alter table public.ca_pages add constraint ca_pages_source_check check (source in ('sitemap', 'link', 'start', 'key'));

-- 關鍵頁面驗證：http(s)、與網站同網域、最多 5 個、去除重複；回傳正規化後的陣列
create or replace function public.ca_check_key_pages(p_urls jsonb, p_site_url text, p_label text default '') returns text[]
language plpgsql immutable set search_path = '' as $$
declare v_out text[] := '{}'; v_u text; v_host text := public.ca_host(p_site_url);
begin
  if p_urls is null or jsonb_typeof(p_urls) = 'null' then return v_out; end if;
  if jsonb_typeof(p_urls) <> 'array' then perform public.ca_error(422, '關鍵頁面格式不正確', 'VALIDATION'); end if;
  for v_u in select btrim(x) from jsonb_array_elements_text(p_urls) x loop
    continue when v_u = '';
    if v_u !~* '^https?://[^\s/?#]+(/[^\s]*)?$' or char_length(v_u) > 500 then
      perform public.ca_error(422, format('%s關鍵頁面網址格式不正確：%s', p_label, left(v_u, 80)), 'VALIDATION');
    end if;
    if public.ca_host(v_u) <> v_host then
      perform public.ca_error(422, format('%s關鍵頁面必須是同一個網站：%s', p_label, left(v_u, 80)), 'VALIDATION');
    end if;
    if not v_u = any(v_out) then v_out := v_out || v_u; end if;
  end loop;
  if cardinality(v_out) > 5 then perform public.ca_error(422, format('%s關鍵頁面最多 5 個', p_label), 'VALIDATION'); end if;
  return v_out;
end $$;
revoke all on function public.ca_check_key_pages(jsonb, text, text) from public, anon, authenticated;

-- ── 4. 建立專案（與 20261207 相同，另加：關鍵頁面、模式與我方規則）──
create or replace function public.ca_create(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); v_name text := btrim(coalesce(p->>'name', '')); v_settings jsonb;
  v_id uuid; v_n int; v_row jsonb; v_url text; v_host text; v_hosts text[] := '{}'; v_errs jsonb := '[]'::jsonb; v_i int := 0; v_bad boolean := false; v_own int;
begin
  if v_name = '' then perform public.ca_error(422, '請輸入專案名稱', 'VALIDATION', '{"errors":{"name":"請輸入專案名稱"}}'); end if;
  if char_length(v_name) > 60 then perform public.ca_error(422, '專案名稱最多 60 字', 'VALIDATION', '{"errors":{"name":"專案名稱最多 60 字"}}'); end if;
  if jsonb_typeof(p->'urls') <> 'array' then perform public.ca_error(422, '請輸入網站網址', 'VALIDATION'); end if;
  v_n := jsonb_array_length(p->'urls');
  if v_n < 3 then perform public.ca_error(422, '請輸入至少 3 個網站', 'VALIDATION', '{"errors":{"count":"請輸入至少 3 個網站"}}'); end if;
  if v_n > 5 then perform public.ca_error(422, '最多 5 個網站', 'VALIDATION', '{"errors":{"count":"最多 5 個網站"}}'); end if;
  v_own := (select count(*) from jsonb_array_elements(p->'urls') x where coalesce((x->>'isOwn')::boolean, false));
  if v_own > 1 then
    perform public.ca_error(422, '只能標記一個「我方網站」', 'VALIDATION', '{"errors":{"count":"只能標記一個「我方網站」"}}');
  end if;
  for v_row in select * from jsonb_array_elements(p->'urls') loop
    v_url := btrim(coalesce(v_row->>'url', ''));
    v_host := public.ca_host(v_url);
    if v_url !~* '^https?://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}(:[0-9]{1,5})?(/[^\s]*)?$' or char_length(v_url) > 500 then
      v_errs := v_errs || to_jsonb('網址格式不正確，例如 https://www.example.com'::text); v_bad := true;
    elsif v_host ~ '^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' then
      v_errs := v_errs || to_jsonb('不支援內部網路位址'::text); v_bad := true;
    elsif v_host = any(v_hosts) then
      v_errs := v_errs || to_jsonb(format('與第 %s 個網址是同一個網站', array_position(v_hosts, v_host))); v_bad := true;
    else v_errs := v_errs || 'null'::jsonb;
    end if;
    v_hosts := v_hosts || v_host;
    v_i := v_i + 1;
  end loop;
  if v_bad then perform public.ca_error(422, '請修正網址欄位', 'VALIDATION', jsonb_build_object('errors', jsonb_build_object('urls', v_errs))); end if;
  v_settings := public.ca_check_settings(public.ca_budget_guard(p->'settings', null));
  if v_settings->>'mode' = 'own' and v_own <> 1 then
    perform public.ca_error(422, '請選擇一個我方網站，或改用市場研究模式', 'VALIDATION', '{"errors":{"count":"請選擇一個我方網站，或改用市場研究模式"}}');
  end if;
  if v_settings->>'mode' = 'market' and v_own > 0 then
    perform public.ca_error(422, '市場研究模式不標記我方網站', 'VALIDATION', '{"errors":{"count":"市場研究模式不標記我方網站"}}');
  end if;
  -- 關鍵頁面先驗證（錯誤時不建立任何資料）
  for v_row in select v from jsonb_array_elements(p->'urls') with ordinality x(v, ord) loop
    perform public.ca_check_key_pages(v_row->'keyPages', btrim(v_row->>'url'));
  end loop;

  insert into public.ca_projects (name, description, settings, created_by, updated_by)
  values (v_name, left(btrim(coalesce(p->>'description', '')), 200), v_settings, v_uid, v_uid) returning id into v_id;
  insert into public.ca_sites (project_id, sort, url, origin, name, is_own, key_pages)
  select v_id, x.ord - 1, btrim(x.v->>'url'), substring(btrim(x.v->>'url') from '^(https?://[^/?#]+)'),
         left(coalesce(nullif(btrim(x.v->>'name'), ''), public.ca_host(x.v->>'url')), 40), coalesce((x.v->>'isOwn')::boolean, false),
         public.ca_check_key_pages(x.v->'keyPages', btrim(x.v->>'url'))
  from jsonb_array_elements(p->'urls') with ordinality x(v, ord);
  return public.ca_summary_json(public.ca_project_row(v_id));
end $$;

-- ── 5. 修改專案（與 20261207 相同，另加：切換為 own 時必須已有我方網站）──
create or replace function public.ca_update(p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects := public.ca_project_row(p_id); v_new jsonb;
begin
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '執行中的專案不能修改設定，請先取消', 'CONFLICT'); end if;
  if p ? 'name' then
    if btrim(coalesce(p->>'name', '')) = '' then perform public.ca_error(422, '請輸入專案名稱', 'VALIDATION', '{"errors":{"name":"請輸入專案名稱"}}'); end if;
    update public.ca_projects set name = left(btrim(p->>'name'), 60) where id = p_id;
  end if;
  if p ? 'description' then update public.ca_projects set description = left(btrim(coalesce(p->>'description', '')), 200) where id = p_id; end if;
  if p ? 'settings' then
    v_new := public.ca_check_settings(r.settings || public.ca_budget_guard(p->'settings', r.settings));
    if v_new->>'mode' = 'own' and not exists (select 1 from public.ca_sites where project_id = p_id and is_own) then
      perform public.ca_error(422, '這個專案沒有我方網站，只能使用市場研究模式', 'VALIDATION', '{"errors":{"settings":{"mode":"這個專案沒有我方網站，只能使用市場研究模式"}}}');
    end if;
    if v_new->>'mode' = 'market' and exists (select 1 from public.ca_sites where project_id = p_id and is_own) then
      perform public.ca_error(422, '這個專案有我方網站，請使用比較我方模式', 'VALIDATION', '{"errors":{"settings":{"mode":"這個專案有我方網站，請使用比較我方模式"}}}');
    end if;
    update public.ca_projects set settings = v_new where id = p_id;
  end if;
  update public.ca_projects set updated_at = now(), updated_by = v_uid where id = p_id;
  return public.ca_summary_json(public.ca_project_row(p_id));
end $$;

-- ── 6. 補上關鍵頁面：存入網站並建立「只擷取關鍵頁面」的擷取工作 ──
create or replace function public.ca_add_key_pages(p_site uuid, p_urls jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); s public.ca_sites; r public.ca_projects; v_list text[];
begin
  select * into s from public.ca_sites where id = p_site;
  if not found then perform public.ca_error(404, '找不到這個網站', 'NOT_FOUND'); end if;
  select * into r from public.ca_projects where id = s.project_id for update;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中', 'CONFLICT'); end if;
  v_list := public.ca_check_key_pages(p_urls, s.url);
  if cardinality(v_list) = 0 then perform public.ca_error(422, '請輸入至少一個關鍵頁面網址', 'VALIDATION'); end if;
  -- 與既有關鍵頁面合併（最多 5 個）
  v_list := (select array_agg(u) from (select distinct on (u) u, o from unnest(s.key_pages || v_list) with ordinality t(u, o) order by u, o) x);
  if cardinality(v_list) > 5 then perform public.ca_error(422, '關鍵頁面最多 5 個（含已設定的）', 'VALIDATION'); end if;
  update public.ca_sites set key_pages = v_list, status = 'queued', updated_at = now() where id = p_site;
  insert into public.ca_jobs (project_id, site_id, kind, payload) values (s.project_id, p_site, 'crawl', jsonb_build_object('keyOnly', true));
  update public.ca_projects set status = 'crawling', crawl_started_at = now(), updated_at = now(), updated_by = v_uid where id = s.project_id;
  return public.ca_summary_json(public.ca_project_row(s.project_id)) || jsonb_build_object('dispatch', true);
end $$;
revoke all on function public.ca_add_key_pages(uuid, jsonb) from public, anon;
grant execute on function public.ca_add_key_pages(uuid, jsonb) to authenticated;

-- ── 7. 專案詳細（與 20261205 相同，另加：keyPages、各頁面類型的已擷取頁數）──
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
        'status', s.status, 'pagesFound', s.pages_found, 'pagesDone', s.pages_done, 'pagesFailed', s.pages_failed, 'error', s.error,
        'keyPages', to_jsonb(s.key_pages),
        'categories', coalesce((select jsonb_object_agg(c.category, c.n) from (select g.category, count(*) n from public.ca_pages g where g.site_id = s.id and g.status = 'done' group by g.category) c), '{}'::jsonb))
        order by s.sort) from public.ca_sites s where s.project_id = p_id), '[]'::jsonb),
    'agentRuns', v_runs,
    'analysisJob', v_job,
    'crawlStartedAt', public.ca_ms(p.crawl_started_at),
    'costUsd', coalesce((select sum(cost_usd) from public.ca_agent_runs where project_id = p_id and run_no = p.run_no), 0),
    'queued', exists (select 1 from public.ca_jobs j where j.project_id = p_id and j.status = 'queued'),
    'running', exists (select 1 from public.ca_jobs j where j.project_id = p_id and j.status = 'running'));
end $$;
revoke all on function public.ca_get(uuid) from public, anon;
grant execute on function public.ca_get(uuid) to authenticated;

-- ── 8. 既有專案補值（只補缺少的設定）──
update public.ca_projects p set settings = p.settings
  || jsonb_build_object('mode', case when exists (select 1 from public.ca_sites s where s.project_id = p.id and s.is_own) then 'own' else 'market' end)
  || case when p.settings ? 'tasks' then '{}'::jsonb else '{"tasks":["find","detail","convert"]}'::jsonb end
  || case when p.settings ? 'scopePath' then '{}'::jsonb else '{"scopePath":true}'::jsonb end
where not (p.settings ? 'mode');

-- 預設值也帶入系統設定的「新專案預設」（只影響建立精靈的初始值）
-- （ca_config.defaults 只存頁數、深度、預算，不需調整）
