-- 維修公告：系統管理員在「權限管理」開啟後，選定的頁面會跳出公告並擋住操作（系統管理員不擋，只顯示提醒條）
-- - 設定存在 app_settings（key = maintenance_notice），不新增資料表
-- - maintenance_notice()：登入者讀取；maintenance_notice_save()：只有系統管理員能儲存
-- - pages：受影響的頁面代碼（例如 meetings、image-studio）；空陣列＝全部頁面

insert into public.app_settings (key, value) values
  ('maintenance_notice', jsonb_build_object('enabled', false, 'title', '系統維修中', 'message', '系統正在進行維修，暫時無法使用，造成不便敬請見諒。', 'pages', '[]'::jsonb))
on conflict (key) do nothing;

create or replace function public.maintenance_notice() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  if (select auth.uid()) is null or not public.is_active_user() then perform public.api_error(401, '請先登入', 'NOT_LOGGED_IN'); end if;
  select s.value || jsonb_build_object('updatedAt', s.updated_at, 'updatedBy', (select name from public.profiles p where p.id = s.updated_by))
    into v from public.app_settings s where s.key = 'maintenance_notice';
  return coalesce(v, jsonb_build_object('enabled', false, 'pages', '[]'::jsonb));
end $$;

create or replace function public.maintenance_notice_save(p_enabled boolean, p_title text, p_message text, p_pages text[]) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare v_title text := btrim(coalesce(p_title, '')); v_msg text := btrim(coalesce(p_message, '')); v_pages text[] := coalesce(p_pages, '{}');
begin
  if not public.is_system_admin() then perform public.api_error(403, '只有系統管理員可以設定維修公告', 'FORBIDDEN'); end if;
  if char_length(v_title) not between 1 and 60 then perform public.api_error(422, '標題需為 1–60 字', 'BAD_TITLE'); end if;
  if char_length(v_msg) not between 1 and 1000 then perform public.api_error(422, '公告內容需為 1–1000 字', 'BAD_MESSAGE'); end if;
  if array_length(v_pages, 1) > 50 or exists (select 1 from unnest(v_pages) x where x !~ '^[a-z][a-z-]{1,30}$') then
    perform public.api_error(422, '影響頁面格式不正確', 'BAD_PAGES');
  end if;
  insert into public.app_settings (key, value, updated_at, updated_by)
  values ('maintenance_notice', jsonb_build_object('enabled', coalesce(p_enabled, false), 'title', v_title, 'message', v_msg, 'pages', to_jsonb(v_pages)), now(), (select auth.uid()))
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  return public.maintenance_notice();
end $$;

revoke all on function public.maintenance_notice(), public.maintenance_notice_save(boolean, text, text, text[]) from public, anon;
grant execute on function public.maintenance_notice(), public.maintenance_notice_save(boolean, text, text, text[]) to authenticated;
