-- 競品分析：已取消的舊分析任務較晚結束時，不可改寫專案狀態
-- 問題：取消分析後立刻重新分析，舊任務（前一次 run_no）結束時把專案從「分析中」改成「分析完成」，新的分析其實還在執行
-- 修正：分析任務結束時，只有任務的 run_no 等於專案目前的 run_no 才更新專案狀態；其餘邏輯與 20261203 定義相同
create or replace function public.ca_worker_finish(p_job uuid, p_status text, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.ca_jobs; v_site public.ca_sites;
begin
  update public.ca_jobs set status = p_status, error = p_error, finished_at = now(), locked_by = null where id = p_job returning * into j;
  if not found then return; end if;
  if j.kind = 'crawl' and j.site_id is not null then
    perform public.ca_worker_site_counts(j.site_id);
    select * into v_site from public.ca_sites where id = j.site_id;
    update public.ca_sites set status = case
        when j.cancel_requested then 'cancelled'
        when v_site.pages_done = 0 then 'failed'
        when v_site.pages_failed > 0 then 'partial' else 'done' end,
      error = case when v_site.pages_done = 0 then coalesce(p_error, v_site.error, '無法擷取任何頁面') else null end, updated_at = now()
    where id = j.site_id;
    perform public.ca_refresh_status(j.project_id);
  elsif j.kind = 'analyze' then
    update public.ca_projects set status = case when p_status = 'done' or exists (select 1 from public.ca_reports t where t.project_id = j.project_id) then 'completed' else 'crawled' end, updated_at = now()
    where id = j.project_id and status = 'analyzing' and run_no is not distinct from j.run_no;
  end if;
end $$;
