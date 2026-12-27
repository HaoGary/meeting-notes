-- 競品分析 › 手動輸入價格、截圖編輯／更換／刪除
-- - 手動價格存在既有的 ca_pages.meta.prices（不修改資料表結構）；每頁最多 10 筆：商品、規格、價格、原價
-- - 新增 4 個函式：ca_manual_prices（價格檢查）、ca_update_manual_page（編輯手動頁面、價格、更換截圖）、
--   ca_replace_page_shot（更換系統擷取頁面的截圖）、ca_remove_page（刪除系統擷取的頁面）
-- - 修改 2 個函式：ca_add_manual_page（可帶價格；其他規則不變）、ca_pages（回傳價格、裝置、已更換截圖）
-- - 舊檔案由 Worker 清理工作刪除（只刪除已不被 ca_pages 使用的檔案）

-- 價格檢查：商品必填（≤60 字）、規格選填（≤30 字）、價格 1～10,000,000、原價選填且不低於價格；最多 10 筆
create or replace function public.ca_manual_prices(p_prices jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare e jsonb; v_out jsonb := '[]'::jsonb; v_product text; v_spec text; v_price numeric; v_orig numeric;
begin
  if p_prices is null or jsonb_typeof(p_prices) = 'null' then return '[]'::jsonb; end if;
  if jsonb_typeof(p_prices) <> 'array' then perform public.ca_error(422, '價格格式不正確', 'VALIDATION'); end if;
  if jsonb_array_length(p_prices) > 10 then perform public.ca_error(422, '價格最多 10 筆', 'VALIDATION'); end if;
  for e in select * from jsonb_array_elements(p_prices) loop
    if jsonb_typeof(e) <> 'object' then perform public.ca_error(422, '價格格式不正確', 'VALIDATION'); end if;
    v_product := nullif(btrim(regexp_replace(coalesce(e->>'product', ''), '[\x01-\x1f\x7f]', '', 'g')), '');
    v_spec := nullif(btrim(regexp_replace(coalesce(e->>'spec', ''), '[\x01-\x1f\x7f]', '', 'g')), '');
    if v_product is null then perform public.ca_error(422, '請填寫商品名稱', 'VALIDATION'); end if;
    if char_length(v_product) > 60 then perform public.ca_error(422, '商品名稱最多 60 字', 'VALIDATION'); end if;
    if char_length(coalesce(v_spec, '')) > 30 then perform public.ca_error(422, '規格最多 30 字', 'VALIDATION'); end if;
    begin v_price := (e->>'price')::numeric; exception when others then v_price := null; end;
    begin v_orig := nullif(e->>'originalPrice', '')::numeric; exception when others then v_orig := -1; end;
    if v_price is null or v_price < 1 or v_price > 10000000 then perform public.ca_error(422, format('「%s」的價格需介於 1～10,000,000', v_product), 'VALIDATION'); end if;
    if v_orig is not null and (v_orig < v_price or v_orig > 10000000) then perform public.ca_error(422, format('「%s」的原價需不低於價格', v_product), 'VALIDATION'); end if;
    v_out := v_out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('product', v_product, 'spec', v_spec, 'price', round(v_price, 2), 'originalPrice', round(v_orig, 2))));
  end loop;
  return v_out;
end $$;

-- 手動上傳：可帶價格（其他規則與原本相同）
create or replace function public.ca_add_manual_page(p_site uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); s public.ca_sites; r public.ca_projects; it jsonb;
  v_path text; v_device text; v_cat text; v_note text; v_for text; v_step int; v_id uuid; v_n int := 0; v_have int; v_shots boolean; v_max int; v_prices jsonb;
begin
  select * into s from public.ca_sites where id = p_site;
  if not found then perform public.ca_error(404, '找不到這個網站', 'NOT_FOUND'); end if;
  select * into r from public.ca_projects where id = s.project_id for update;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中，請完成後再上傳', 'CONFLICT'); end if;
  v_shots := coalesce(r.settings->>'mode', '') = 'shots'; v_max := case when v_shots then 6 else 10 end;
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
    v_prices := public.ca_manual_prices(it->'prices');
    v_id := gen_random_uuid();
    insert into public.ca_pages (id, site_id, project_id, url, path, title, category, depth, source, status, text_excerpt, meta, shots, crawled_at)
    values (v_id, p_site, s.project_id, 'manual://' || v_id::text,
      coalesce(nullif(substring(v_for from '^https?://[^/]+(/[^#]*)?'), ''), '/（手動上傳）'),
      coalesce(v_note, '手動上傳截圖') || coalesce('（步驟 ' || v_step || '）', ''), v_cat, 1, 'manual', 'done', null,
      jsonb_strip_nulls(jsonb_build_object('manual', true, 'uploadedBy', v_uid, 'note', v_note, 'forUrl', v_for, 'step', v_step, 'device', v_device, 'textLength', 0,
        'prices', case when jsonb_array_length(v_prices) > 0 then v_prices end, 'pricesBy', case when jsonb_array_length(v_prices) > 0 then v_uid end)),
      jsonb_build_object(v_device, v_path), now());
    v_n := v_n + 1;
  end loop;
  update public.ca_projects set updated_at = now(), updated_by = v_uid where id = s.project_id;
  return jsonb_build_object('added', v_n, 'total', v_have + v_n);
end $$;

-- 編輯手動頁面：頁面類型、裝置、說明、原始網址、價格；可更換截圖（p_patch.path：新上傳的檔案）
create or replace function public.ca_update_manual_page(p_page uuid, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); g public.ca_pages; s public.ca_sites; r public.ca_projects;
  v_m jsonb; v_device text; v_cat text; v_note text; v_for text; v_path text; v_shots boolean; v_step text; v_prices jsonb;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then perform public.ca_error(422, '沒有要更新的內容', 'VALIDATION'); end if;
  select * into g from public.ca_pages where id = p_page;
  if not found then perform public.ca_error(404, '找不到這個頁面', 'NOT_FOUND'); end if;
  if g.source <> 'manual' then perform public.ca_error(422, '只能編輯手動上傳的截圖', 'VALIDATION'); end if;
  select * into s from public.ca_sites where id = g.site_id;
  select * into r from public.ca_projects where id = g.project_id for update;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中，請完成後再編輯', 'CONFLICT'); end if;
  v_shots := coalesce(r.settings->>'mode', '') = 'shots';
  v_m := coalesce(g.meta, '{}'::jsonb);
  v_device := case when p_patch ? 'device' then p_patch->>'device' else coalesce(v_m->>'device', (select k from jsonb_object_keys(g.shots) k limit 1), 'desktop') end;
  if v_device not in ('desktop', 'mobile') then perform public.ca_error(422, '請選擇裝置', 'VALIDATION'); end if;
  v_cat := case when p_patch ? 'category' then p_patch->>'category' else g.category end;
  if v_cat is null or v_cat not in ('home', 'listing', 'detail', 'article', 'about', 'contact', 'form', 'search', 'auth', 'other') then perform public.ca_error(422, '請選擇頁面類型', 'VALIDATION'); end if;
  v_note := case when p_patch ? 'note' then nullif(btrim(coalesce(p_patch->>'note', '')), '') else v_m->>'note' end;
  if char_length(coalesce(v_note, '')) > 200 then perform public.ca_error(422, '說明最多 200 字', 'VALIDATION'); end if;
  v_for := case when p_patch ? 'forUrl' then nullif(btrim(coalesce(p_patch->>'forUrl', '')), '') else v_m->>'forUrl' end;
  if v_for is not null and (v_for !~* '^https?://' or (not v_shots and public.ca_host(v_for) <> public.ca_host(s.url))) then
    perform public.ca_error(422, case when v_shots then '原始網址需以 http:// 或 https:// 開頭' else '原始網址需與網站同網域' end, 'VALIDATION');
  end if;
  v_prices := case when p_patch ? 'prices' then public.ca_manual_prices(p_patch->'prices') else coalesce(v_m->'prices', '[]'::jsonb) end;
  -- 截圖：更換時檢查路徑與檔案；只改裝置時沿用原檔
  v_path := nullif(btrim(coalesce(p_patch->>'path', '')), '');
  if v_path is not null then
    if split_part(v_path, '/', 1) <> g.project_id::text or split_part(v_path, '/', 3) <> g.site_id::text or not public.ca_manual_path_ok(v_path) then perform public.ca_error(422, '截圖路徑不正確', 'VALIDATION'); end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'competitor-assets' and o.name = v_path) then perform public.ca_error(422, '找不到上傳的截圖，請重新上傳', 'VALIDATION'); end if;
  else
    v_path := (select value #>> '{}' from jsonb_each(g.shots) limit 1);
  end if;
  v_step := v_m->>'step';
  update public.ca_pages set
    category = v_cat,
    path = coalesce(nullif(substring(v_for from '^https?://[^/]+(/[^#]*)?'), ''), '/（手動上傳）'),
    title = coalesce(v_note, '手動上傳截圖') || coalesce('（步驟 ' || v_step || '）', ''),
    shots = case when v_path is null then '{}'::jsonb else jsonb_build_object(v_device, v_path) end,
    meta = jsonb_strip_nulls((v_m - 'note' - 'forUrl' - 'device' - 'prices' - 'pricesBy') || jsonb_build_object('note', v_note, 'forUrl', v_for, 'device', v_device,
      'prices', case when jsonb_array_length(v_prices) > 0 then v_prices end, 'pricesBy', case when jsonb_array_length(v_prices) > 0 then v_uid end,
      'editedBy', v_uid, 'editedAt', now())),
    crawled_at = case when p_patch ? 'path' then now() else crawled_at end
  where id = p_page;
  if p_patch ? 'path' then insert into public.ca_storage_cleanup (prefix) values (g.project_id::text || '/manual/' || g.site_id::text || '/') on conflict do nothing; end if;
  update public.ca_projects set updated_at = now(), updated_by = v_uid where id = g.project_id;
  return jsonb_build_object('ok', true);
end $$;

-- 更換系統擷取頁面的截圖（例如被彈窗遮住）：只換指定裝置的截圖，頁面文字不變；標示「已更換截圖」
create or replace function public.ca_replace_page_shot(p_page uuid, p_device text, p_path text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); g public.ca_pages; r public.ca_projects; v_rep jsonb;
begin
  select * into g from public.ca_pages where id = p_page;
  if not found then perform public.ca_error(404, '找不到這個頁面', 'NOT_FOUND'); end if;
  if g.source = 'manual' then perform public.ca_error(422, '手動上傳的截圖請用編輯更換', 'VALIDATION'); end if;
  if g.status <> 'done' then perform public.ca_error(422, '擷取失敗的頁面請用手動上傳', 'VALIDATION'); end if;
  select * into r from public.ca_projects where id = g.project_id for update;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中，請完成後再更換', 'CONFLICT'); end if;
  if p_device is null or p_device not in ('desktop', 'mobile') then perform public.ca_error(422, '請選擇裝置', 'VALIDATION'); end if;
  if p_path is null or split_part(p_path, '/', 1) <> g.project_id::text or split_part(p_path, '/', 3) <> g.site_id::text or not public.ca_manual_path_ok(p_path) then perform public.ca_error(422, '截圖路徑不正確', 'VALIDATION'); end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'competitor-assets' and o.name = p_path) then perform public.ca_error(422, '找不到上傳的截圖，請重新上傳', 'VALIDATION'); end if;
  v_rep := coalesce(g.meta->'replacedShots', '{}'::jsonb) || jsonb_build_object(p_device, jsonb_build_object('by', v_uid, 'at', now()));
  update public.ca_pages set shots = coalesce(shots, '{}'::jsonb) || jsonb_build_object(p_device, p_path), meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('replacedShots', v_rep) where id = p_page;
  insert into public.ca_storage_cleanup (prefix) values (g.project_id::text || '/pages/' || g.site_id::text || '/') on conflict do nothing;
  update public.ca_projects set updated_at = now(), updated_by = v_uid where id = g.project_id;
  return jsonb_build_object('ok', true);
end $$;

-- 刪除系統擷取的頁面（含截圖）；網站頁數重新計算。之後重新擷取時可能再次擷取到
create or replace function public.ca_remove_page(p_page uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); g public.ca_pages; r public.ca_projects;
begin
  select * into g from public.ca_pages where id = p_page;
  if not found then perform public.ca_error(404, '找不到這個頁面', 'NOT_FOUND'); end if;
  if g.source = 'manual' then perform public.ca_error(422, '手動上傳的截圖請用刪除截圖', 'VALIDATION'); end if;
  select * into r from public.ca_projects where id = g.project_id for update;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中', 'CONFLICT'); end if;
  delete from public.ca_pages where id = p_page;
  update public.ca_sites s set pages_done = c.done, pages_failed = c.failed, updated_at = now()
  from (select count(*) filter (where status = 'done') done, count(*) filter (where status = 'failed') failed from public.ca_pages where site_id = g.site_id and source <> 'manual') c
  where s.id = g.site_id;
  insert into public.ca_storage_cleanup (prefix) values (g.project_id::text || '/pages/' || g.site_id::text || '/') on conflict do nothing;
  update public.ca_projects set updated_at = now(), updated_by = v_uid where id = g.project_id;
  return jsonb_build_object('ok', true);
end $$;

-- 頁面清單：加上手動價格、手動截圖的裝置、已更換截圖的裝置
create or replace function public.ca_pages(p_id uuid, p_site uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ca_guard('ai.competitor_view');
  perform public.ca_project_row(p_id);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', x.id, 'siteId', x.site_id, 'projectId', x.project_id, 'url', x.url, 'path', x.path, 'title', x.title, 'category', x.category, 'depth', x.depth,
      'source', x.source, 'status', x.status, 'httpStatus', x.http_status, 'error', x.error,
      'textLength', coalesce((x.meta->>'textLength')::int, 0), 'links', coalesce((x.meta->>'links')::int, 0), 'images', coalesce((x.meta->>'images')::int, 0), 'forms', coalesce((x.meta->>'forms')::int, 0),
      'shots', (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from jsonb_object_keys(x.shots) k), 'shotPaths', x.shots, 'crawledAt', public.ca_ms(x.crawled_at),
      'note', x.meta->>'note', 'forUrl', x.meta->>'forUrl', 'via', x.meta->>'via',
      'prices', coalesce(x.meta->'prices', '[]'::jsonb),
      'replaced', (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from jsonb_object_keys(coalesce(x.meta->'replacedShots', '{}'::jsonb)) k))
    order by x.depth, x.path) from public.ca_pages x where x.project_id = p_id and (p_site is null or x.site_id = p_site)), '[]'::jsonb);
end $$;

revoke all on function public.ca_manual_prices(jsonb), public.ca_update_manual_page(uuid, jsonb), public.ca_replace_page_shot(uuid, text, text), public.ca_remove_page(uuid) from public, anon;
grant execute on function public.ca_update_manual_page(uuid, jsonb), public.ca_replace_page_shot(uuid, text, text), public.ca_remove_page(uuid) to authenticated;
