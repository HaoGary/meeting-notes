-- 回滾 20261226090000_drop_unused_rpcs.sql：還原兩個函式（內容與權限取自 2026/12/22 正式環境）
CREATE OR REPLACE FUNCTION public.ca_request_pdf(p_id uuid, p_run integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.ca_projects; t public.ca_reports;
begin
  perform public.ca_guard('ai.competitor_view');
  r := public.ca_project_row(p_id);
  select * into t from public.ca_reports where project_id = p_id and run_no = coalesce(p_run, r.run_no);
  if not found then perform public.ca_error(404, '這次分析還沒有報告', 'NOT_FOUND'); end if;
  if t.pdf_path is not null then return jsonb_build_object('path', t.pdf_path); end if;
  if not exists (select 1 from public.ca_jobs where project_id = p_id and kind = 'report_pdf' and run_no = t.run_no and status in ('queued', 'running')) then
    insert into public.ca_jobs (project_id, kind, run_no) values (p_id, 'report_pdf', t.run_no);
  end if;
  return jsonb_build_object('queued', true, 'dispatch', true);
end $function$;

CREATE OR REPLACE FUNCTION public.mk_request_sync(p_dataset text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid; d text; added text[] := '{}';
begin
  uid := public.ca_guard('ai.competitor_manage');
  if p_dataset is not null and p_dataset not in ('industries', 'consumption', 'business_counts', 'population') then
    perform public.api_error(400, '不支援的資料集', 'MK_BAD_DATASET');
  end if;
  foreach d in array case when p_dataset is null then array['industries', 'consumption', 'business_counts', 'population'] else array[p_dataset] end loop
    if not exists (select 1 from public.mk_sync_runs where dataset = d and status in ('queued', 'running')) then
      insert into public.mk_sync_runs (dataset, trigger, requested_by) values (d, 'manual', uid);
      added := added || d;
    end if;
  end loop;
  return jsonb_build_object('queued', to_jsonb(added));
end $function$;

revoke all on function public.ca_request_pdf(uuid, integer), public.mk_request_sync(text) from public, anon;
grant execute on function public.ca_request_pdf(uuid, integer), public.mk_request_sync(text) to authenticated, service_role;
