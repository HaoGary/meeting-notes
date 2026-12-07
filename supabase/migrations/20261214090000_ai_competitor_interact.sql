-- 競品分析：安全互動探索（方案 2）
-- ca_pages 多回傳 via：頁面是否由互動取得（search = 送出搜尋表單、expand = 展開／分頁籤、more = 載入更多）
-- 只改函式回傳內容，不改資料表；其餘欄位與 20261212 定義相同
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
      'note', x.meta->>'note', 'forUrl', x.meta->>'forUrl', 'via', x.meta->>'via')
    order by x.depth, x.path) from public.ca_pages x where x.project_id = p_id and (p_site is null or x.site_id = p_site)), '[]'::jsonb);
end $$;
