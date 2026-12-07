-- 競品分析：截圖分析模式（規格見 docs/competitor-shots-spec.md）
-- 上傳截圖並描述需求 → 按「分析」→ 產生結論、比較表、建議（不擷取網站）
-- 1. 設定：mode 允許 'shots'；brief（分析需求）shots 模式必填
-- 2. ca_create_shots：建立截圖分析專案（比較對象 2–5 個，存在 ca_sites，網址欄位為 shots://<id>）
-- 3. ca_add_manual_page：shots 模式每個對象最多 6 張、原始網址不限網域
-- 4. ca_start_analysis：shots 模式不需擷取，每個對象至少 1 張截圖即可分析
-- 5. ca_start_crawl、ca_add_key_pages、ca_update：shots 模式防呆
-- 不新增資料表、不改欄位；可重複執行

-- ── 1. 設定驗證 ─────────────────────────────────────────────────────
create or replace function public.ca_check_settings(p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare v_pages int; v_depth int; v_budget numeric; v_ex text; v_line text; v_mode text; v_tasks jsonb; v_scope boolean; v_brief text;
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
  v_mode := coalesce(nullif(p->>'mode', ''), 'own');
  if v_mode not in ('own', 'market', 'shots') then perform public.ca_error(422, '分析模式不正確', 'VALIDATION', '{"errors":{"settings":{"mode":"分析模式不正確"}}}'); end if;
  v_tasks := coalesce(p->'tasks', '["find","detail","convert"]'::jsonb);
  if jsonb_typeof(v_tasks) <> 'array' or jsonb_array_length(v_tasks) = 0
     or exists (select 1 from jsonb_array_elements_text(v_tasks) d where d not in ('find', 'detail', 'convert', 'member')) then
    perform public.ca_error(422, '至少選擇一個分析任務', 'VALIDATION', '{"errors":{"settings":{"tasks":"至少選擇一個分析任務"}}}');
  end if;
  v_scope := coalesce((p->>'scopePath')::boolean, true);
  -- 截圖分析：分析需求必填（1–1,000 字）
  v_brief := nullif(btrim(coalesce(p->>'brief', '')), '');
  if v_mode = 'shots' and v_brief is null then perform public.ca_error(422, '請描述分析需求', 'VALIDATION', '{"errors":{"settings":{"brief":"請描述分析需求"}}}'); end if;
  if char_length(coalesce(v_brief, '')) > 1000 then perform public.ca_error(422, '分析需求最多 1,000 字', 'VALIDATION', '{"errors":{"settings":{"brief":"分析需求最多 1,000 字"}}}'); end if;
  return jsonb_strip_nulls(jsonb_build_object('maxPages', v_pages, 'maxDepth', v_depth, 'budgetUsd', v_budget,
    'devices', (select jsonb_agg(distinct d) from jsonb_array_elements_text(p->'devices') d),
    'focus', (select jsonb_agg(distinct d) from jsonb_array_elements_text(p->'focus') d),
    'exclude', v_ex, 'mode', v_mode,
    'tasks', (select jsonb_agg(t order by array_position(array['find', 'detail', 'convert', 'member'], t)) from (select distinct t from jsonb_array_elements_text(v_tasks) t) x),
    'scopePath', v_scope, 'brief', v_brief));
end $$;

-- ── 2. 建立截圖分析專案 ─────────────────────────────────────────────
-- p：{ name, description?, settings: {..., mode: 'shots', brief}, targets: [{ name, isOwn? }] }
create or replace function public.ca_create_shots(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); v_name text := btrim(coalesce(p->>'name', '')); v_settings jsonb; v_id uuid; v_n int; v_own int;
  v_errs jsonb := '[]'::jsonb; v_bad boolean := false; v_t jsonb; v_tn text; v_names text[] := '{}';
begin
  if v_name = '' then perform public.ca_error(422, '請輸入專案名稱', 'VALIDATION', '{"errors":{"name":"請輸入專案名稱"}}'); end if;
  if char_length(v_name) > 60 then perform public.ca_error(422, '專案名稱最多 60 字', 'VALIDATION', '{"errors":{"name":"專案名稱最多 60 字"}}'); end if;
  if jsonb_typeof(p->'targets') <> 'array' then perform public.ca_error(422, '請輸入比較對象', 'VALIDATION'); end if;
  v_n := jsonb_array_length(p->'targets');
  if v_n < 2 then perform public.ca_error(422, '請輸入至少 2 個比較對象', 'VALIDATION', '{"errors":{"count":"請輸入至少 2 個比較對象"}}'); end if;
  if v_n > 5 then perform public.ca_error(422, '最多 5 個比較對象', 'VALIDATION', '{"errors":{"count":"最多 5 個比較對象"}}'); end if;
  v_own := (select count(*) from jsonb_array_elements(p->'targets') x where coalesce((x->>'isOwn')::boolean, false));
  if v_own > 1 then perform public.ca_error(422, '只能標記一個「我方」', 'VALIDATION', '{"errors":{"count":"只能標記一個「我方」"}}'); end if;
  for v_t in select * from jsonb_array_elements(p->'targets') loop
    v_tn := btrim(coalesce(v_t->>'name', ''));
    if v_tn = '' then v_errs := v_errs || to_jsonb('請輸入名稱'::text); v_bad := true;
    elsif char_length(v_tn) > 40 then v_errs := v_errs || to_jsonb('名稱最多 40 字'::text); v_bad := true;
    elsif lower(v_tn) = any(v_names) then v_errs := v_errs || to_jsonb('名稱重複'::text); v_bad := true;
    else v_errs := v_errs || 'null'::jsonb;
    end if;
    v_names := v_names || lower(v_tn);
  end loop;
  if v_bad then perform public.ca_error(422, '請修正比較對象名稱', 'VALIDATION', jsonb_build_object('errors', jsonb_build_object('targets', v_errs))); end if;
  v_settings := public.ca_check_settings(public.ca_budget_guard(coalesce(p->'settings', '{}'::jsonb) || '{"mode":"shots"}'::jsonb, null));
  insert into public.ca_projects (name, description, settings, created_by, updated_by)
  values (v_name, left(btrim(coalesce(p->>'description', '')), 200), v_settings, v_uid, v_uid) returning id into v_id;
  insert into public.ca_sites (id, project_id, sort, url, origin, name, is_own)
  select g.id, v_id, g.ord - 1, 'shots://' || g.id::text, 'shots://' || g.id::text, btrim(g.v->>'name'), coalesce((g.v->>'isOwn')::boolean, false)
  from (select gen_random_uuid() id, x.v, x.ord from jsonb_array_elements(p->'targets') with ordinality x(v, ord)) g;
  return public.ca_summary_json(public.ca_project_row(v_id));
end $$;

-- ca_create（網站擷取用）不接受 shots 模式（與 20261211 相同，只加這一個檢查）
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
  if v_settings->>'mode' = 'shots' then perform public.ca_error(422, '截圖分析請用「截圖分析」建立', 'VALIDATION'); end if;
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

-- ── 3. 手動上傳：截圖分析每個對象最多 6 張、原始網址不限網域 ──────────
create or replace function public.ca_add_manual_page(p_site uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); s public.ca_sites; r public.ca_projects; it jsonb;
  v_path text; v_device text; v_cat text; v_note text; v_for text; v_step int; v_id uuid; v_n int := 0; v_have int; v_shots boolean; v_max int;
begin
  select * into s from public.ca_sites where id = p_site;
  if not found then perform public.ca_error(404, '找不到這個網站', 'NOT_FOUND'); end if;
  select * into r from public.ca_projects where id = s.project_id for update;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中，請完成後再上傳', 'CONFLICT'); end if;
  v_shots := r.settings->>'mode' = 'shots'; v_max := case when v_shots then 6 else 10 end;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public.ca_error(422, '請選擇要上傳的截圖', 'VALIDATION'); end if;
  select count(*) into v_have from public.ca_pages where site_id = p_site and source = 'manual';
  if v_have + jsonb_array_length(p_items) > v_max then
    perform public.ca_error(422, format('每個%s最多 %s 張截圖（已有 %s 張）', case when v_shots then '比較對象' else '網站' end, v_max, v_have), 'VALIDATION');
  end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_path := it->>'path'; v_device := coalesce(it->>'device', 'desktop'); v_cat := it->>'category';
    v_note := nullif(btrim(coalesce(it->>'note', '')), ''); v_for := nullif(btrim(coalesce(it->>'forUrl', '')), '');
    begin v_step := nullif(it->>'step', '')::int; exception when others then v_step := null; end;
    if v_path is null or split_part(v_path, '/', 1) <> s.project_id::text or split_part(v_path, '/', 3) <> p_site::text or not public.ca_manual_path_ok(v_path) then
      perform public.ca_error(422, '截圖路徑不正確', 'VALIDATION');
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'competitor-assets' and o.name = v_path) then
      perform public.ca_error(422, '找不到上傳的截圖，請重新上傳', 'VALIDATION');
    end if;
    if v_device not in ('desktop', 'mobile') then perform public.ca_error(422, '請選擇裝置', 'VALIDATION'); end if;
    if v_cat is null or v_cat not in ('home', 'listing', 'detail', 'article', 'about', 'contact', 'form', 'search', 'auth', 'other') then
      perform public.ca_error(422, '請選擇頁面類型', 'VALIDATION');
    end if;
    if char_length(coalesce(v_note, '')) > 200 then perform public.ca_error(422, '說明最多 200 字', 'VALIDATION'); end if;
    if v_for is not null and (v_for !~* '^https?://' or (not v_shots and public.ca_host(v_for) <> public.ca_host(s.url))) then
      perform public.ca_error(422, case when v_shots then '原始網址需以 http:// 或 https:// 開頭' else '原始網址需與網站同網域' end, 'VALIDATION');
    end if;
    v_id := gen_random_uuid();
    insert into public.ca_pages (id, site_id, project_id, url, path, title, category, depth, source, status, text_excerpt, meta, shots, crawled_at)
    values (v_id, p_site, s.project_id, 'manual://' || v_id::text,
      coalesce(nullif(substring(v_for from '^https?://[^/]+(/[^#]*)?'), ''), '/（手動上傳）'),
      coalesce(v_note, '手動上傳截圖') || coalesce('（步驟 ' || v_step || '）', ''), v_cat, 1, 'manual', 'done', null,
      jsonb_strip_nulls(jsonb_build_object('manual', true, 'uploadedBy', v_uid, 'note', v_note, 'forUrl', v_for, 'step', v_step, 'device', v_device, 'textLength', 0)),
      jsonb_build_object(v_device, v_path), now());
    v_n := v_n + 1;
  end loop;
  update public.ca_projects set updated_at = now(), updated_by = v_uid where id = s.project_id;
  return jsonb_build_object('added', v_n, 'total', v_have + v_n);
end $$;

-- ── 4. 開始分析：截圖分析不需擷取 ───────────────────────────────────
create or replace function public.ca_start_analysis(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects; v_ai jsonb := public.ca_ai_status(); v_missing text;
begin
  select * into r from public.ca_projects where id = p_id for update;
  if not found then perform public.ca_error(404, '找不到這個分析專案', 'NOT_FOUND'); end if;
  if r.settings->>'mode' = 'shots' then
    if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中', 'CONFLICT'); end if;
    select string_agg(s.name, '、' order by s.sort) into v_missing from public.ca_sites s
    where s.project_id = p_id and not exists (select 1 from public.ca_pages g where g.site_id = s.id and g.source = 'manual' and g.status = 'done');
    if v_missing is not null then perform public.ca_error(409, format('請先為「%s」上傳至少 1 張截圖', v_missing), 'CONFLICT'); end if;
  else
    if r.status not in ('crawled', 'partial', 'completed') then perform public.ca_error(409, '請先完成網站擷取', 'CONFLICT'); end if;
    if not exists (select 1 from public.ca_sites where project_id = p_id and pages_done > 0) then perform public.ca_error(409, '沒有成功擷取的頁面，無法分析', 'CONFLICT'); end if;
  end if;
  if not coalesce((v_ai->'ai'->>'enabled')::boolean, false) then
    perform public.ca_error(409, 'AI 分析尚未啟用：' || coalesce(v_ai->'ai'->>'reason', ''), 'AI_DISABLED');
  end if;
  update public.ca_projects set run_no = run_no + 1, status = 'analyzing', updated_at = now(), updated_by = v_uid where id = p_id returning * into r;
  insert into public.ca_jobs (project_id, kind, run_no, payload) values (p_id, 'analyze', r.run_no, jsonb_build_object('budgetUsd', r.settings->'budgetUsd'));
  return public.ca_summary_json(r) || jsonb_build_object('dispatch', true);
end $$;

-- ── 5. 防呆：截圖分析不能擷取、不能加關鍵頁面、不能切換模式 ──────────
create or replace function public.ca_start_crawl(p_id uuid, p_retry_failed boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects; v_n int := 0; s record;
begin
  select * into r from public.ca_projects where id = p_id for update;
  if not found then perform public.ca_error(404, '找不到這個分析專案', 'NOT_FOUND'); end if;
  if r.settings->>'mode' = 'shots' then perform public.ca_error(409, '截圖分析不需要擷取網站', 'CONFLICT'); end if;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中', 'CONFLICT'); end if;
  for s in select * from public.ca_sites where project_id = p_id order by sort loop
    if p_retry_failed and not (s.status in ('failed', 'cancelled', 'pending') or s.pages_failed > 0) then continue; end if;
    if not p_retry_failed then
      delete from public.ca_pages where site_id = s.id and source <> 'manual'; -- 手動上傳的截圖保留
      update public.ca_sites set pages_found = 0, pages_done = 0, pages_failed = 0, error = null where id = s.id;
    end if;
    update public.ca_sites set status = 'queued', updated_at = now() where id = s.id;
    insert into public.ca_jobs (project_id, site_id, kind, payload) values (p_id, s.id, 'crawl', jsonb_build_object('retryFailed', p_retry_failed));
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then perform public.ca_error(409, '沒有需要重新擷取的頁面', 'CONFLICT'); end if;
  if not p_retry_failed then insert into public.ca_storage_cleanup (prefix) values (p_id::text || '/pages/') on conflict do nothing; end if;
  update public.ca_projects set status = 'crawling', crawl_started_at = now(), updated_at = now(), updated_by = v_uid where id = p_id;
  return public.ca_summary_json(public.ca_project_row(p_id)) || jsonb_build_object('dispatch', true);
end $$;

create or replace function public.ca_add_key_pages(p_site uuid, p_urls jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); s public.ca_sites; r public.ca_projects; v_list text[];
begin
  select * into s from public.ca_sites where id = p_site;
  if not found then perform public.ca_error(404, '找不到這個網站', 'NOT_FOUND'); end if;
  select * into r from public.ca_projects where id = s.project_id for update;
  if r.settings->>'mode' = 'shots' then perform public.ca_error(409, '截圖分析不需要關鍵頁面，請直接上傳截圖', 'CONFLICT'); end if;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中', 'CONFLICT'); end if;
  v_list := public.ca_check_key_pages(p_urls, s.url);
  if cardinality(v_list) = 0 then perform public.ca_error(422, '請輸入至少一個關鍵頁面網址', 'VALIDATION'); end if;
  v_list := (select array_agg(u) from (select distinct on (u) u, o from unnest(s.key_pages || v_list) with ordinality t(u, o) order by u, o) x);
  if cardinality(v_list) > 5 then perform public.ca_error(422, '關鍵頁面最多 5 個（含已設定的）', 'VALIDATION'); end if;
  update public.ca_sites set key_pages = v_list, status = 'queued', updated_at = now() where id = p_site;
  insert into public.ca_jobs (project_id, site_id, kind, payload) values (s.project_id, p_site, 'crawl', jsonb_build_object('keyOnly', true));
  update public.ca_projects set status = 'crawling', crawl_started_at = now(), updated_at = now(), updated_by = v_uid where id = s.project_id;
  return public.ca_summary_json(public.ca_project_row(s.project_id)) || jsonb_build_object('dispatch', true);
end $$;

create or replace function public.ca_update(p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects := public.ca_project_row(p_id); v_new jsonb; v_shots boolean := r.settings->>'mode' = 'shots';
begin
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '執行中的專案不能修改設定，請先取消', 'CONFLICT'); end if;
  if p ? 'name' then
    if btrim(coalesce(p->>'name', '')) = '' then perform public.ca_error(422, '請輸入專案名稱', 'VALIDATION', '{"errors":{"name":"請輸入專案名稱"}}'); end if;
    update public.ca_projects set name = left(btrim(p->>'name'), 60) where id = p_id;
  end if;
  if p ? 'description' then update public.ca_projects set description = left(btrim(coalesce(p->>'description', '')), 200) where id = p_id; end if;
  if p ? 'settings' then
    v_new := public.ca_check_settings(r.settings || public.ca_budget_guard(p->'settings', r.settings));
    if v_shots <> (v_new->>'mode' = 'shots') then
      perform public.ca_error(422, '截圖分析與網站擷取的專案不能互相切換', 'VALIDATION', '{"errors":{"settings":{"mode":"截圖分析與網站擷取的專案不能互相切換"}}}');
    end if;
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

-- ── 權限 ────────────────────────────────────────────────────────────
revoke all on function public.ca_create_shots(jsonb) from public, anon;
grant execute on function public.ca_create_shots(jsonb) to authenticated;
