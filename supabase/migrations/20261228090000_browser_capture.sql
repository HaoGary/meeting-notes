-- 瀏覽器擷取（競品分析 › 書籤小工具）：使用者在自己的瀏覽器開好頁面後送出頁面文字與結構，可附一張截圖
-- - 新增函式 ca_add_browser_page，不修改既有的 ca_add_manual_page（手動上傳流程不受影響）；不改資料表結構
-- - 存成手動頁面（source = 'manual'）：沿用移除、每站上限、截圖檢視；meta.capture = 'browser' 標示來源
-- - 所有文字在資料庫端截斷長度、移除控制字元；網址必須與網站同網域

-- 文字清理：移除控制字元、合併空白、截斷長度
create or replace function public.ca_clean_text(p_text text, p_max int) returns text
language sql immutable set search_path = '' as $$
  select nullif(left(btrim(regexp_replace(regexp_replace(coalesce(p_text, ''), '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]', '', 'g'), '[ \t]+', ' ', 'g')), p_max), '')
$$;

-- 字串陣列清理：只保留字串、每項截斷、最多 p_items 項
create or replace function public.ca_clean_list(p_list jsonb, p_items int, p_len int) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(v order by n), '[]'::jsonb) from (
    select public.ca_clean_text(e #>> '{}', p_len) as v, n
    from jsonb_array_elements(case when jsonb_typeof(p_list) = 'array' then p_list else '[]'::jsonb end) with ordinality as t(e, n)
    where jsonb_typeof(e) = 'string'
  ) x where v is not null and n <= p_items
$$;

create or replace function public.ca_add_browser_page(p_site uuid, p_item jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); s public.ca_sites; r public.ca_projects;
  v_url text; v_path text; v_device text; v_cat text; v_title text; v_text text; v_note text; v_have int; v_max int; v_shots boolean;
  v_m jsonb; v_headings jsonb; v_id uuid;
begin
  select * into s from public.ca_sites where id = p_site;
  if not found then perform public.ca_error(404, '找不到這個網站', 'NOT_FOUND'); end if;
  select * into r from public.ca_projects where id = s.project_id for update;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中，請完成後再新增', 'CONFLICT'); end if;
  if p_item is null or jsonb_typeof(p_item) <> 'object' then perform public.ca_error(422, '沒有擷取到頁面內容', 'VALIDATION'); end if;
  v_shots := coalesce(r.settings->>'mode', '') = 'shots'; v_max := case when v_shots then 6 else 10 end; -- coalesce：沒有 mode 的舊專案不能讓網域檢查變成 null 而被略過
  select count(*) into v_have from public.ca_pages where site_id = p_site and source = 'manual';
  if v_have >= v_max then
    perform public.ca_error(422, format('每個%s最多 %s 筆手動頁面（已有 %s 筆）', case when v_shots then '比較對象' else '網站' end, v_max, v_have), 'VALIDATION');
  end if;

  v_url := left(btrim(coalesce(p_item->>'url', '')), 2000);
  if v_url !~* '^https?://' then perform public.ca_error(422, '頁面網址需以 http:// 或 https:// 開頭', 'VALIDATION'); end if;
  if not v_shots and public.ca_host(v_url) <> public.ca_host(s.url) then perform public.ca_error(422, '頁面網址需與網站同網域', 'VALIDATION'); end if;
  v_device := coalesce(p_item->>'device', 'desktop');
  if v_device not in ('desktop', 'mobile') then perform public.ca_error(422, '請選擇裝置', 'VALIDATION'); end if;
  v_cat := p_item->>'category';
  if v_cat is null or v_cat not in ('home', 'listing', 'detail', 'article', 'about', 'contact', 'form', 'search', 'auth', 'other') then
    perform public.ca_error(422, '請選擇頁面類型', 'VALIDATION');
  end if;
  v_title := public.ca_clean_text(p_item->>'title', 200);
  v_text := public.ca_clean_text(p_item->>'text', 8000);
  if v_text is null then perform public.ca_error(422, '沒有擷取到頁面文字，請等頁面載入完成後再試，或改用手動上傳截圖', 'VALIDATION'); end if;
  v_note := public.ca_clean_text(p_item->>'note', 200);

  -- 截圖（選填）：與手動上傳相同的路徑規則與存在檢查
  v_path := nullif(btrim(coalesce(p_item->>'path', '')), '');
  if v_path is not null then
    if split_part(v_path, '/', 1) <> s.project_id::text or split_part(v_path, '/', 3) <> p_site::text or not public.ca_manual_path_ok(v_path) then
      perform public.ca_error(422, '截圖路徑不正確', 'VALIDATION');
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'competitor-assets' and o.name = v_path) then
      perform public.ca_error(422, '找不到上傳的截圖，請重新上傳', 'VALIDATION');
    end if;
  end if;

  -- 頁面結構：標題結構 {level, text}、導覽、按鈕、描述、表單數、是否有價格
  v_m := coalesce(p_item->'meta', '{}'::jsonb);
  select coalesce(jsonb_agg(jsonb_build_object('level', lv, 'text', tx) order by n), '[]'::jsonb) into v_headings from (
    select least(6, greatest(1, coalesce(nullif(e->>'level', '')::int, 2))) as lv, public.ca_clean_text(e->>'text', 120) as tx, n
    from jsonb_array_elements(case when jsonb_typeof(v_m->'headings') = 'array' then v_m->'headings' else '[]'::jsonb end) with ordinality as t(e, n)
    where jsonb_typeof(e) = 'object' and (e->>'level') ~ '^[1-6]$'
  ) h where tx is not null and n <= 30;

  v_id := gen_random_uuid();
  insert into public.ca_pages (id, site_id, project_id, url, path, title, category, depth, source, status, text_excerpt, meta, shots, crawled_at)
  values (v_id, p_site, s.project_id, 'manual://' || v_id::text,
    coalesce(nullif(substring(v_url from '^https?://[^/]+(/[^#]*)?'), ''), '/'),
    coalesce(v_title, v_note, '瀏覽器擷取頁面'), v_cat, 1, 'manual', 'done', v_text,
    jsonb_strip_nulls(jsonb_build_object(
      'manual', true, 'capture', 'browser', 'capturedBy', v_uid, 'capturedAt', now(), 'uploadedBy', v_uid,
      'note', v_note, 'forUrl', v_url, 'device', v_device, 'textLength', char_length(v_text),
      'description', public.ca_clean_text(v_m->>'description', 300),
      'headings', v_headings,
      'nav', public.ca_clean_list(v_m->'nav', 30, 40),
      'ctas', public.ca_clean_list(v_m->'ctas', 20, 24),
      'forms', case when (v_m->>'forms') ~ '^\d{1,3}$' then (v_m->>'forms')::int end,
      'priceLike', case when jsonb_typeof(v_m->'priceLike') = 'boolean' then (v_m->>'priceLike')::boolean end)),
    case when v_path is null then '{}'::jsonb else jsonb_build_object(v_device, v_path) end, now());
  update public.ca_projects set updated_at = now(), updated_by = v_uid where id = s.project_id;
  return jsonb_build_object('id', v_id, 'total', v_have + 1);
end $$;

revoke all on function public.ca_clean_text(text, int), public.ca_clean_list(jsonb, int, int), public.ca_add_browser_page(uuid, jsonb) from public, anon;
grant execute on function public.ca_add_browser_page(uuid, jsonb) to authenticated;
