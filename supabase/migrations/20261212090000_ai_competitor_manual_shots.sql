-- 競品分析：手動上傳截圖（P1-M，規格見 docs/competitor-p0-spec.md）
-- 覆蓋率顯示「未擷取」或頁面擷取失敗（被擋、需登入、動態載入）時，使用者可自行上傳截圖補上
-- 1. ca_pages.source 允許 'manual'；手動頁面的 url 為 manual://<id>，原始網址放 meta.forUrl
-- 2. 全部重新擷取時保留手動頁面；網站擷取數不計入手動頁面
-- 3. Storage：有「建立與執行競品分析」權限者可上傳／刪除 <專案>/manual/<網站>/<uuid>.png|jpg|jpeg|webp
-- 4. RPC：ca_add_manual_page（登記上傳的截圖）、ca_remove_manual_page（刪除手動頁面，檔案交給清理工作）
-- 5. ca_pages 回傳 note、forUrl
-- 可重複執行

-- ── 1. 來源 ─────────────────────────────────────────────────────────
alter table public.ca_pages drop constraint if exists ca_pages_source_check;
alter table public.ca_pages add constraint ca_pages_source_check check (source in ('sitemap', 'link', 'start', 'key', 'manual'));

-- ── 2. 重新擷取保留手動頁面；擷取數不含手動頁面 ──────────────────────
create or replace function public.ca_start_crawl(p_id uuid, p_retry_failed boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects; v_n int := 0; s record;
begin
  select * into r from public.ca_projects where id = p_id for update;
  if not found then perform public.ca_error(404, '找不到這個分析專案', 'NOT_FOUND'); end if;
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

create or replace function public.ca_worker_site_counts(p_site uuid) returns void
language sql security definer set search_path = '' as $$
  update public.ca_sites s set pages_done = c.done, pages_failed = c.failed, pages_found = greatest(s.pages_found, c.total), updated_at = now()
  from (select count(*) filter (where status = 'done') done, count(*) filter (where status = 'failed') failed, count(*) total
        from public.ca_pages where site_id = p_site and source <> 'manual') c
  where s.id = p_site
$$;

-- ── 3. Storage 權限 ─────────────────────────────────────────────────
-- 路徑：<專案 id>/manual/<網站 id>/<uuid>.<png|jpg|jpeg|webp>，且網站必須屬於該專案
create or replace function public.ca_manual_path_ok(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/manual/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|webp)$'
    and exists (select 1 from public.ca_sites s where s.id::text = split_part(p_name, '/', 3) and s.project_id::text = split_part(p_name, '/', 1))
$$;

drop policy if exists "競品分析：上傳手動截圖" on storage.objects;
create policy "競品分析：上傳手動截圖" on storage.objects for insert to authenticated
  with check (bucket_id = 'competitor-assets' and (select public.is_active_user()) and (select public.has_perm('ai.competitor_manage')) and public.ca_manual_path_ok(name));
drop policy if exists "競品分析：刪除手動截圖" on storage.objects;
create policy "競品分析：刪除手動截圖" on storage.objects for delete to authenticated
  using (bucket_id = 'competitor-assets' and (select public.is_active_user()) and (select public.has_perm('ai.competitor_manage')) and public.ca_manual_path_ok(name));

-- ── 4. 登記與刪除 ───────────────────────────────────────────────────
-- p_items：[{ path, device: desktop|mobile, category, note?, forUrl?, step? }]；每個網站最多 10 張
create or replace function public.ca_add_manual_page(p_site uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); s public.ca_sites; r public.ca_projects; it jsonb;
  v_path text; v_device text; v_cat text; v_note text; v_for text; v_step int; v_id uuid; v_n int := 0; v_have int;
begin
  select * into s from public.ca_sites where id = p_site;
  if not found then perform public.ca_error(404, '找不到這個網站', 'NOT_FOUND'); end if;
  select * into r from public.ca_projects where id = s.project_id for update;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中，請完成後再上傳', 'CONFLICT'); end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public.ca_error(422, '請選擇要上傳的截圖', 'VALIDATION'); end if;
  select count(*) into v_have from public.ca_pages where site_id = p_site and source = 'manual';
  if v_have + jsonb_array_length(p_items) > 10 then
    perform public.ca_error(422, format('每個網站最多 10 張手動截圖（已有 %s 張）', v_have), 'VALIDATION');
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
    if v_for is not null and (v_for !~* '^https?://' or public.ca_host(v_for) <> public.ca_host(s.url)) then
      perform public.ca_error(422, '原始網址需與網站同網域', 'VALIDATION');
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

create or replace function public.ca_remove_manual_page(p_page uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); g public.ca_pages; r public.ca_projects;
begin
  select * into g from public.ca_pages where id = p_page;
  if not found then perform public.ca_error(404, '找不到這個頁面', 'NOT_FOUND'); end if;
  if g.source <> 'manual' then perform public.ca_error(422, '只能刪除手動上傳的截圖', 'VALIDATION'); end if;
  select * into r from public.ca_projects where id = g.project_id for update;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中', 'CONFLICT'); end if;
  delete from public.ca_pages where id = p_page;
  -- 檔案由 Worker 清理工作刪除（只刪除已不被 ca_pages 使用的檔案）
  insert into public.ca_storage_cleanup (prefix) values (g.project_id::text || '/manual/' || g.site_id::text || '/') on conflict do nothing;
  update public.ca_projects set updated_at = now(), updated_by = v_uid where id = g.project_id;
  return jsonb_build_object('ok', true);
end $$;

-- ── 5. 頁面清單：加上手動截圖的說明與原始網址 ───────────────────────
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
      'note', x.meta->>'note', 'forUrl', x.meta->>'forUrl')
    order by x.depth, x.path) from public.ca_pages x where x.project_id = p_id and (p_site is null or x.site_id = p_site)), '[]'::jsonb);
end $$;

-- ── 權限 ────────────────────────────────────────────────────────────
revoke all on function public.ca_manual_path_ok(text), public.ca_add_manual_page(uuid, jsonb), public.ca_remove_manual_page(uuid) from public, anon;
grant execute on function public.ca_manual_path_ok(text), public.ca_add_manual_page(uuid, jsonb), public.ca_remove_manual_page(uuid) to authenticated;
