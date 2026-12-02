-- ════════════════════════════════════════════════════════════════════
-- AI 圖片向量化：「每人每日上限」改由權限控制
-- 1. 新增權限 tools.vectorize_limit「調整 AI 向量化每日上限」（文件工具），預設只給系統管理員
-- 2. ai_vectorize_quota 的 canConfigure、set_ai_vectorize_limit 的檢查改用新權限（原本是 system.permissions）
-- 只新增權限、改兩個函式的權限判斷，其餘邏輯與原本相同；不修改既有資料。
-- ════════════════════════════════════════════════════════════════════

insert into public.permissions (key, "group", label, description, sort)
values ('tools.vectorize_limit', '文件工具', '調整 AI 向量化每日上限', '設定每人每日可使用 AI 圖片向量化的次數（設為 0 即暫停使用）', 101)
on conflict (key) do nothing;
insert into public.role_permissions (role_id, permission_key) values ('admin', 'tools.vectorize_limit')
on conflict do nothing;

create or replace function public.ai_vectorize_quota() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare v_limit int := public.ai_vectorize_limit(); v_used int;
begin
  if not public.is_active_user() then perform public.api_error(401, '請先登入', 'NOT_LOGGED_IN'); end if;
  v_used := public.ai_vectorize_used_today((select auth.uid()));
  return jsonb_build_object('allowed', public.has_perm('tools.vectorize_ai'), 'limit', v_limit, 'used', v_used,
    'remaining', greatest(v_limit - v_used, 0), 'canConfigure', public.has_perm('tools.vectorize_limit'));
end $$;

create or replace function public.set_ai_vectorize_limit(p_limit int) returns jsonb
  language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_perm('tools.vectorize_limit') then perform public.api_error(403, '沒有「調整 AI 向量化每日上限」權限', 'FORBIDDEN'); end if;
  if p_limit is null or p_limit < 0 or p_limit > 1000 then perform public.api_error(422, '每日上限需為 0–1000', 'VALIDATION'); end if;
  insert into public.app_settings (key, value, updated_at, updated_by)
  values ('ai_vectorize_daily_limit', to_jsonb(p_limit), now(), (select auth.uid()))
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by;
  return public.ai_vectorize_quota();
end $$;
