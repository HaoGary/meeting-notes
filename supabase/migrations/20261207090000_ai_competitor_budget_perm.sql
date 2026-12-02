-- ════════════════════════════════════════════════════════════════════
-- 競品分析：「AI 分析預算上限」改由權限控制
-- 1. 新增權限 ai.competitor_budget「設定 AI 分析預算」（AI工具），預設只給系統管理員
-- 2. 沒有此權限：新增專案一律套用系統預設預算（競品分析設定的 defaults.budgetUsd，沒有則 US$2）；
--    編輯專案時保留原本預算（送來的預算會被忽略）
-- 3. ca_config 多回傳 canBudget，前端據此顯示／隱藏預算欄位
-- 只新增權限與函式，不修改既有資料；ca_create、ca_update 只改「預算」這一行，其餘與原本相同。
-- ════════════════════════════════════════════════════════════════════

-- 1. 權限
insert into public.permissions (key, "group", label, description, sort) values
  ('ai.competitor_budget', 'AI工具', '設定 AI 分析預算', '新增或修改分析專案時設定 AI 分析預算上限；沒有此權限時套用系統預設預算', 155)
on conflict (key) do nothing;
insert into public.role_permissions (role_id, permission_key) values ('admin', 'ai.competitor_budget')
on conflict do nothing;

-- 2. 預算檢查：沒有權限時，新增用預設預算、編輯沿用原本預算
create or replace function public.ca_budget_guard(p_settings jsonb, p_current jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_default numeric;
begin
  if public.has_perm('ai.competitor_budget') then return coalesce(p_settings, '{}'::jsonb); end if;
  if p_current is not null then
    return coalesce(p_settings, '{}'::jsonb) - 'budgetUsd' || jsonb_build_object('budgetUsd', p_current->'budgetUsd');
  end if;
  select coalesce((value->'defaults'->>'budgetUsd')::numeric, 2) into v_default from public.app_settings where key = 'ca_config';
  return coalesce(p_settings, '{}'::jsonb) || jsonb_build_object('budgetUsd', coalesce(v_default, 2));
end $$;
revoke all on function public.ca_budget_guard(jsonb, jsonb) from public, anon, authenticated;

-- 3. 設定：多回傳 canBudget
create or replace function public.ca_config() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_cfg jsonb;
begin
  perform public.ca_guard('ai.competitor_view');
  select value into v_cfg from public.app_settings where key = 'ca_config';
  return coalesce(v_cfg, '{}'::jsonb) || public.ca_ai_status()
    || jsonb_build_object('canConfigure', public.has_perm('system.permissions'), 'canManage', public.has_perm('ai.competitor_manage'),
                          'canBudget', public.has_perm('ai.competitor_budget'));
end $$;

-- 4. 新增專案（只改預算一行）
create or replace function public.ca_create(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); v_name text := btrim(coalesce(p->>'name', '')); v_settings jsonb;
  v_id uuid; v_n int; v_row jsonb; v_url text; v_host text; v_hosts text[] := '{}'; v_errs jsonb := '[]'::jsonb; v_i int := 0; v_bad boolean := false;
begin
  if v_name = '' then perform public.ca_error(422, '請輸入專案名稱', 'VALIDATION', '{"errors":{"name":"請輸入專案名稱"}}'); end if;
  if char_length(v_name) > 60 then perform public.ca_error(422, '專案名稱最多 60 字', 'VALIDATION', '{"errors":{"name":"專案名稱最多 60 字"}}'); end if;
  if jsonb_typeof(p->'urls') <> 'array' then perform public.ca_error(422, '請輸入網站網址', 'VALIDATION'); end if;
  v_n := jsonb_array_length(p->'urls');
  if v_n < 3 then perform public.ca_error(422, '請輸入至少 3 個網站', 'VALIDATION', '{"errors":{"count":"請輸入至少 3 個網站"}}'); end if;
  if v_n > 5 then perform public.ca_error(422, '最多 5 個網站', 'VALIDATION', '{"errors":{"count":"最多 5 個網站"}}'); end if;
  if (select count(*) from jsonb_array_elements(p->'urls') x where coalesce((x->>'isOwn')::boolean, false)) > 1 then
    perform public.ca_error(422, '只能標記一個「我方網站」', 'VALIDATION', '{"errors":{"count":"只能標記一個「我方網站」"}}');
  end if;
  for v_row in select * from jsonb_array_elements(p->'urls') loop
    v_url := btrim(coalesce(v_row->>'url', ''));
    v_host := public.ca_host(v_url);
    if v_url !~* '^https?://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}(:[0-9]{1,5})?(/[^\s]*)?$' or char_length(v_url) > 500 then
      v_errs := v_errs || to_jsonb('網址格式不正確，例如 https://www.example.com'::text); v_bad := true;
    elsif v_host ~ '^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)' then
      v_errs := v_errs || to_jsonb('不支援內部網路位址'::text); v_bad := true;
    elsif v_host = any(v_hosts) then
      v_errs := v_errs || to_jsonb(format('與第 %s 個網址是同一個網站', array_position(v_hosts, v_host))); v_bad := true;
    else v_errs := v_errs || 'null'::jsonb;
    end if;
    v_hosts := v_hosts || v_host;
    v_i := v_i + 1;
  end loop;
  if v_bad then perform public.ca_error(422, '請修正網址欄位', 'VALIDATION', jsonb_build_object('errors', jsonb_build_object('urls', v_errs))); end if;
  v_settings := public.ca_check_settings(public.ca_budget_guard(p->'settings', null));

  insert into public.ca_projects (name, description, settings, created_by, updated_by)
  values (v_name, left(btrim(coalesce(p->>'description', '')), 200), v_settings, v_uid, v_uid) returning id into v_id;
  insert into public.ca_sites (project_id, sort, url, origin, name, is_own)
  select v_id, x.ord - 1, btrim(x.v->>'url'), substring(btrim(x.v->>'url') from '^(https?://[^/?#]+)'),
         left(coalesce(nullif(btrim(x.v->>'name'), ''), public.ca_host(x.v->>'url')), 40), coalesce((x.v->>'isOwn')::boolean, false)
  from jsonb_array_elements(p->'urls') with ordinality x(v, ord);
  return public.ca_summary_json(public.ca_project_row(v_id));
end $$;

-- 5. 修改專案（只改預算一行）
create or replace function public.ca_update(p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects := public.ca_project_row(p_id);
begin
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '執行中的專案不能修改設定，請先取消', 'CONFLICT'); end if;
  if p ? 'name' then
    if btrim(coalesce(p->>'name', '')) = '' then perform public.ca_error(422, '請輸入專案名稱', 'VALIDATION', '{"errors":{"name":"請輸入專案名稱"}}'); end if;
    update public.ca_projects set name = left(btrim(p->>'name'), 60) where id = p_id;
  end if;
  if p ? 'description' then update public.ca_projects set description = left(btrim(coalesce(p->>'description', '')), 200) where id = p_id; end if;
  if p ? 'settings' then update public.ca_projects set settings = public.ca_check_settings(r.settings || public.ca_budget_guard(p->'settings', r.settings)) where id = p_id; end if;
  update public.ca_projects set updated_at = now(), updated_by = v_uid where id = p_id;
  return public.ca_summary_json(public.ca_project_row(p_id));
end $$;
