-- 表單中心：收回內部輔助函式的執行權限
-- Supabase 預設會把新函式的 EXECUTE 授權給 authenticated，20261202090000 只收回了 public、anon，
-- 導致 form_json、form_validate、form_user_name、form_attr_usage_json 等內部函式（security definer、不檢查權限）
-- 可以被任何登入者透過 /rest/v1/rpc 直接呼叫。這裡只保留前端使用的 RPC 與檔案上傳規則需要的函式。
-- RPC 本身是 security definer，內部呼叫這些函式不受影響。
do $$
declare fn text;
begin
  for fn in
    select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like 'form\_%' or p.proname like 'forms\_%')
      and p.proname not in (
        'forms_tabs', 'forms_save_tab', 'forms_reorder_tabs', 'forms_delete_tab',
        'forms_list', 'forms_create', 'forms_update', 'forms_duplicate', 'forms_set_status', 'forms_delete', 'forms_versions',
        'forms_get_design', 'forms_save_draft', 'forms_discard_draft', 'forms_publish', 'forms_restore_version',
        'form_attrs_list', 'form_attr_usage', 'form_attr_save', 'form_attr_duplicate', 'form_attr_set_status', 'form_attr_delete',
        'form_records_forms', 'form_records_context', 'form_records_list', 'form_record_get',
        'form_record_create', 'form_record_update', 'form_record_delete', 'form_records_save_view',
        'form_storage_folder_ok')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
  end loop;
end $$;
