-- 競品分析設定：保留產品定位、目標客群、測試關鍵字（選填）
-- 只重新定義 ca_check_settings（不改資料表）；其他檢查與原本相同
create or replace function public.ca_check_settings(p jsonb) returns jsonb
language plpgsql immutable set search_path to '' as $function$
declare v_pages int; v_depth int; v_budget numeric; v_ex text; v_line text; v_mode text; v_tasks jsonb; v_scope boolean; v_brief text;
  v_pos text; v_aud text; v_kw text;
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
  -- 產品定位、目標客群（各 150 字內）、測試關鍵字（30 字內），選填
  v_pos := nullif(btrim(coalesce(p->>'positioning', '')), '');
  v_aud := nullif(btrim(coalesce(p->>'audience', '')), '');
  v_kw := nullif(btrim(coalesce(p->>'testKeyword', '')), '');
  if char_length(coalesce(v_pos, '')) > 150 then perform public.ca_error(422, '產品定位最多 150 字', 'VALIDATION', '{"errors":{"settings":{"positioning":"最多 150 字"}}}'); end if;
  if char_length(coalesce(v_aud, '')) > 150 then perform public.ca_error(422, '目標客群最多 150 字', 'VALIDATION', '{"errors":{"settings":{"audience":"最多 150 字"}}}'); end if;
  if char_length(coalesce(v_kw, '')) > 30 then perform public.ca_error(422, '測試關鍵字最多 30 字', 'VALIDATION', '{"errors":{"settings":{"testKeyword":"最多 30 字"}}}'); end if;
  return jsonb_strip_nulls(jsonb_build_object('maxPages', v_pages, 'maxDepth', v_depth, 'budgetUsd', v_budget,
    'devices', (select jsonb_agg(distinct d) from jsonb_array_elements_text(p->'devices') d),
    'focus', (select jsonb_agg(distinct d) from jsonb_array_elements_text(p->'focus') d),
    'exclude', v_ex, 'mode', v_mode,
    'tasks', (select jsonb_agg(t order by array_position(array['find', 'detail', 'convert', 'member'], t)) from (select distinct t from jsonb_array_elements_text(v_tasks) t) x),
    'scopePath', v_scope, 'brief', v_brief, 'positioning', v_pos, 'audience', v_aud, 'testKeyword', v_kw));
end $function$;
