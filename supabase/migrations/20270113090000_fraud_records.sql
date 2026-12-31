-- 智慧防詐查詢：取消通報審核，改為「送出即計分＋留存紀錄」
-- 需先執行 20270112090000_fraud_check.sql
-- - 通報與申訴送出後直接計入風險評分（同一人只算一次、通報最多 +40 分、申訴可扣分；30 天內同號碼 1 次、每人每日 10 次維持不變）
-- - 通報紀錄：查詢號碼時列出該號碼的紀錄（不顯示通報人）；「通報紀錄」分頁看自己送過的；系統管理員可看全部並顯示通報人
-- - 移除審核函式與「審核防詐通報」權限

update public.fraud_reports set status = 'approved' where status = 'pending';
alter table public.fraud_reports alter column status set default 'approved';

drop function if exists public.fraud_review_list(text, int);
drop function if exists public.fraud_review_decide(uuid, text, text);
delete from public.role_permissions where permission_key = 'tools.fraud_review';
delete from public.permissions where key = 'tools.fraud_review';

create or replace function public.fraud_report_submit(p_e164 text, p_kind text, p_category text, p_note text) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_id uuid; v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_uid is null or not public.is_active_user() then perform public.api_error(401, '請先登入', 'NOT_LOGGED_IN'); end if;
  if not public.has_perm('tools.fraud_check') then perform public.api_error(403, '沒有「智慧防詐查詢」權限', 'FORBIDDEN'); end if;
  if p_e164 is null or p_e164 !~ '^\+[1-9][0-9]{6,14}$' then perform public.api_error(422, '號碼格式不正確', 'BAD_NUMBER'); end if;
  if p_kind not in ('report', 'dispute') then perform public.api_error(422, '類型不正確', 'BAD_KIND'); end if;
  if p_kind = 'report' and (p_category is null or p_category not in ('impersonation', 'investment', 'shopping', 'loan', 'romance', 'phishing', 'harassment', 'other')) then
    perform public.api_error(422, '請選擇詐騙類型', 'BAD_CATEGORY'); end if;
  if p_kind = 'dispute' and v_note is null then perform public.api_error(422, '請說明為什麼這筆紀錄有誤', 'NEED_NOTE'); end if;
  if char_length(coalesce(v_note, '')) > 300 then perform public.api_error(422, '說明最多 300 字', 'NOTE_TOO_LONG'); end if;
  perform pg_advisory_xact_lock(hashtext('fraud-report:' || v_uid::text));
  if exists (select 1 from public.fraud_reports where reporter = v_uid and e164 = p_e164 and kind = p_kind and status <> 'rejected' and created_at > now() - interval '30 days') then
    perform public.api_error(409, case when p_kind = 'report' then '你已通報過這個號碼（30 天內只能通報 1 次）' else '你已申訴過這個號碼（30 天內只能申訴 1 次）' end, 'DUPLICATE');
  end if;
  if (select count(*) from public.fraud_reports where reporter = v_uid and created_at > now() - interval '1 day') >= 10 then
    perform public.api_error(429, '今天的通報次數已達上限（每人每日 10 次）', 'RATE_DAY');
  end if;
  insert into public.fraud_reports (e164, kind, category, note, reporter, status) values (p_e164, p_kind, case when p_kind = 'report' then p_category end, v_note, v_uid, 'approved') returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'status', 'approved');
end $$;

-- 通報紀錄：p_e164＝某號碼的紀錄（需查詢權限）；未指定號碼時 p_scope＝mine（自己的）或 all（只有系統管理員）
-- 通報人姓名只回傳給系統管理員；一般使用者只看得到「是不是我」
create or replace function public.fraud_report_list(p_e164 text default null, p_scope text default 'mine', p_limit int default 50) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_admin boolean := public.is_system_admin();
begin
  if v_uid is null or not public.is_active_user() then perform public.api_error(401, '請先登入', 'NOT_LOGGED_IN'); end if;
  if not public.has_perm('tools.fraud_check') then perform public.api_error(403, '沒有「智慧防詐查詢」權限', 'FORBIDDEN'); end if;
  if p_e164 is null and p_scope = 'all' and not v_admin then perform public.api_error(403, '只有系統管理員可以查看全部通報', 'FORBIDDEN'); end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
    select r.id, r.e164, r.kind, r.category, r.note, r.created_at, r.reporter = v_uid as mine,
           case when v_admin then (select name from public.profiles p where p.id = r.reporter) end as reporter_name
    from public.fraud_reports r
    where r.status <> 'rejected'
      and (case when p_e164 is not null then r.e164 = p_e164 when p_scope = 'all' then true else r.reporter = v_uid end)
    order by r.created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb);
end $$;

revoke all on function public.fraud_report_list(text, text, int) from public, anon;
grant execute on function public.fraud_report_list(text, text, int) to authenticated;
