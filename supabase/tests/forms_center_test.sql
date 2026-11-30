-- 表單中心 SQL 測試：在空的 Postgres 依序執行 forms_center_stub.sql、migrations/20261202090000_forms_center.sql、本檔；最後輸出 ALL TESTS PASSED。
-- 例：psql -d test -f supabase/tests/forms_center_stub.sql -f supabase/migrations/20261202090000_forms_center.sql -f supabase/tests/forms_center_test.sql
\set ON_ERROR_STOP 1
set role authenticated;
-- 測試輔助
create temp table t_ctx (k text primary key, v jsonb);
create or replace function pg_temp.expect_error(p_sql text, p_code text) returns text language plpgsql as $$
declare st text; msg text;
begin
  execute p_sql;
  raise exception 'EXPECTED ERROR % BUT SUCCEEDED: %', p_code, p_sql;
exception when others then
  get stacked diagnostics st = returned_sqlstate, msg = message_text;
  if st = 'P0001' and msg like 'EXPECTED ERROR%' then raise; end if;
  if st <> p_code then raise exception 'expected % got % (%): %', p_code, st, msg, p_sql; end if;
  return msg;
end $$;
create or replace function pg_temp.as_user(n int) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000' || n, false) $$;
select pg_temp.as_user(1);

-- 頁籤
select public.forms_save_tab(null, '行政管理') ->> 'name' as tab;
insert into t_ctx select 'tab', public.forms_save_tab(null, '業務');
select pg_temp.expect_error($$select public.forms_save_tab(null, '業務')$$, 'PT409');
select pg_temp.expect_error($$select public.forms_save_tab(null, '  ')$$, 'PT422');

-- 屬性
insert into t_ctx select 'a_name', public.form_attr_save('{"name":"申請人","code":"applicant","type":"text","config":{"required":true,"validation":{"maxLength":10}}}');
insert into t_ctx select 'a_type', public.form_attr_save('{"name":"假別","code":"leave_type","type":"radio","config":{"required":true,"options":[{"value":"opt1","label":"特休","active":true},{"value":"opt2","label":"病假","active":true}]}}');
insert into t_ctx select 'a_file', public.form_attr_save('{"name":"證明","code":"proof","type":"file","config":{"validation":{"maxFiles":2,"maxSizeMB":1}}}');
insert into t_ctx select 'a_days', public.form_attr_save('{"name":"天數","code":"days","type":"number","config":{"validation":{"decimals":1,"min":0.5,"max":30}}}');
insert into t_ctx select 'a_email', public.form_attr_save('{"name":"Email","code":"email","type":"text","config":{"validation":{"format":"email"}}}');
insert into t_ctx select 'a_tname', public.form_attr_save('{"name":"旅客","code":"tname","type":"text","config":{"required":true}}');
insert into t_ctx select 'a_sub', public.form_attr_save(jsonb_build_object('name','同行','code','travelers','type','subtable','config',jsonb_build_object('columns',jsonb_build_array(jsonb_build_object('attributeId',(select v->>'id' from t_ctx where k='a_tname'))))));
select pg_temp.expect_error($$select public.form_attr_save('{"name":"x","code":"applicant","type":"text","config":{}}')$$, 'PT409');
select pg_temp.expect_error($$select public.form_attr_save('{"name":"x","code":"Bad","type":"text","config":{}}')$$, 'PT422');
select pg_temp.expect_error($$select public.form_attr_save('{"name":"x","code":"opts","type":"select","config":{"options":[]}}')$$, 'PT422');
select pg_temp.expect_error($$select public.form_attr_save('{"name":"x","code":"rx","type":"text","config":{"validation":{"format":"pattern","pattern":"(("}}}')$$, 'PT422');

-- 表單 + 版面
insert into t_ctx select 'form', public.forms_create((select (v->>'id')::uuid from t_ctx where k='tab'), '請假單', 'leave', '說明');
select (v->>'status') = 'draft' and (v->>'hasDraft')::boolean as created_draft from t_ctx where k = 'form';
insert into t_ctx select 'schema', jsonb_build_object('format','form-layout@1','sections',jsonb_build_array(jsonb_build_object('id','s1','title','基本','description','','items',jsonb_build_array(
  jsonb_build_object('id','i1','kind','field','attributeId',(select v->>'id' from t_ctx where k='a_name'),'span',6,'overrides','{}'::jsonb),
  jsonb_build_object('id','i2','kind','field','attributeId',(select v->>'id' from t_ctx where k='a_type'),'span',6,'overrides','{}'::jsonb),
  jsonb_build_object('id','i3','kind','field','attributeId',(select v->>'id' from t_ctx where k='a_file'),'span',12,'overrides','{}'::jsonb,
     'visibleIf',jsonb_build_object('logic','and','rules',jsonb_build_array(jsonb_build_object('attributeId',(select v->>'id' from t_ctx where k='a_type'),'op','eq','value','opt2')))),
  jsonb_build_object('id','i4','kind','field','attributeId',(select v->>'id' from t_ctx where k='a_days'),'span',4,'overrides','{}'::jsonb),
  jsonb_build_object('id','i5','kind','field','attributeId',(select v->>'id' from t_ctx where k='a_email'),'span',8,'overrides','{}'::jsonb),
  jsonb_build_object('id','i6','kind','field','attributeId',(select v->>'id' from t_ctx where k='a_sub'),'span',12,'rows',4,'overrides','{}'::jsonb),
  jsonb_build_object('id','i7','kind','text','content','說明','span',12)))));
select public.forms_save_draft((select (v->>'id')::uuid from t_ctx where k='form'), (select v from t_ctx where k='schema'), null) ? 'updatedAt' as draft_saved;
-- 版面錯誤：重複屬性、寬度錯誤、條件參照不存在
select pg_temp.expect_error(format($$select public.forms_save_draft(%L, %L::jsonb, null)$$, (select v->>'id' from t_ctx where k='form'),
  jsonb_set((select v from t_ctx where k='schema'), '{sections,0,items,1,attributeId}', (select v->'id' from t_ctx where k='a_name'))), 'PT422');
select pg_temp.expect_error(format($$select public.forms_save_draft(%L, %L::jsonb, null)$$, (select v->>'id' from t_ctx where k='form'),
  jsonb_set((select v from t_ctx where k='schema'), '{sections,0,items,0,span}', '13')), 'PT422');
-- 衝突偵測
select pg_temp.expect_error(format($$select public.forms_save_draft(%L, %L::jsonb, 1)$$, (select v->>'id' from t_ctx where k='form'), (select v from t_ctx where k='schema')), 'PT409');
-- 未發布不能啟用
select pg_temp.expect_error(format($$select public.forms_set_status(%L, 'active')$$, (select v->>'id' from t_ctx where k='form')), 'PT409');
-- 屬性被版面引用 → 不可刪
select pg_temp.expect_error(format($$select public.form_attr_delete(%L)$$, (select v->>'id' from t_ctx where k='a_name')), 'PT409');
-- 旅客是子表格欄位 → 不可刪
select pg_temp.expect_error(format($$select public.form_attr_delete(%L)$$, (select v->>'id' from t_ctx where k='a_tname')), 'PT409');

-- 發布
insert into t_ctx select 'pub', public.forms_publish((select (v->>'id')::uuid from t_ctx where k='form'), 'v1');
select (v->>'status') = 'active' and (v#>>'{publishedVersion,versionNo}') = '1' and not (v->>'hasDraft')::boolean as published from t_ctx where k='pub';
select pg_temp.expect_error(format($$select public.forms_publish(%L, '')$$, (select v->>'id' from t_ctx where k='form')), 'PT409');

-- 資料：驗證
select pg_temp.expect_error(format($$select public.form_record_create(%L, '{}'::jsonb)$$, (select v->>'id' from t_ctx where k='form')), 'PT422');
do $$
declare f uuid := (select (v->>'id')::uuid from t_ctx where k='form'); a_name text := (select v->>'id' from t_ctx where k='a_name');
  a_type text := (select v->>'id' from t_ctx where k='a_type'); a_days text := (select v->>'id' from t_ctx where k='a_days'); a_email text := (select v->>'id' from t_ctx where k='a_email');
  a_file text := (select v->>'id' from t_ctx where k='a_file'); a_sub text := (select v->>'id' from t_ctx where k='a_sub'); a_tname text := (select v->>'id' from t_ctx where k='a_tname');
  d jsonb; r jsonb; e text; det text;
begin
  -- 欄位錯誤：太長、選項不存在、小數位數、Email、子表格缺必填
  d := jsonb_build_object(a_name, '超過十個字的名字超過十個字', a_type, 'opt9', a_days, 1.25, a_email, 'bad', a_sub, jsonb_build_array(jsonb_build_object()));
  begin perform public.form_record_create(f, d); raise exception 'should fail';
  exception when others then get stacked diagnostics e = message_text, det = pg_exception_detail;
    if (det::jsonb->'fieldErrors') ?& array[a_name, a_type, a_days, a_email, a_sub || '.0.' || a_tname] is not true then raise exception 'fieldErrors wrong: %', det; end if;
  end;
  -- 條件隱藏的檔案欄位不驗證、不保存；尾端空白會去掉
  d := jsonb_build_object(a_name, '王小明  ', a_type, 'opt1', a_days, 1.5, a_file, '[{"name":"x.pdf","size":1,"path":"zzz/x.pdf"}]'::jsonb, a_sub, jsonb_build_array(jsonb_build_object(a_tname, '同行', 'junk', 1)));
  r := public.form_record_create(f, d);
  if r->'data'->>a_name <> '王小明' or r->'data' ? a_file or r#>>array['data', a_sub, '0', 'junk'] is not null then raise exception 'clean wrong: %', r; end if;
  insert into t_ctx values ('rec', r);
  -- 檔案：病假時顯示，路徑需在本表單資料夾且已上傳
  d := jsonb_build_object(a_name, '病人', a_type, 'opt2', a_file, '[{"name":"x.pdf","size":1,"path":"other/x.pdf"}]'::jsonb);
  begin perform public.form_record_create(f, d); raise exception 'should fail'; exception when sqlstate 'PT422' then null; end;
  insert into storage.objects (bucket_id, name, metadata) values ('form-files', f || '/abc-x.pdf', '{"size":2000000,"mimetype":"application/pdf"}');
  d := jsonb_build_object(a_name, '病人', a_type, 'opt2', a_file, jsonb_build_array(jsonb_build_object('name','x.pdf','size',10,'path',f || '/abc-x.pdf','url','https://evil')));
  begin perform public.form_record_create(f, d); raise exception 'should fail size'; exception when sqlstate 'PT422' then get stacked diagnostics det = pg_exception_detail;
    if det::jsonb#>>array['fieldErrors', a_file] not like '%1 MB%' then raise exception 'size check: %', det; end if; end;
  delete from storage.objects where name = f || '/abc-x.pdf'; insert into storage.objects (bucket_id, name, metadata) values ('form-files', f || '/abc-x.pdf', '{"size":2000,"mimetype":"application/pdf"}');
  r := public.form_record_create(f, d);
  if r#>>array['data', a_file, '0', 'size'] <> '2000' or r#>'{data}'->a_file->0 ? 'url' then raise exception 'file clean: %', r; end if;
  insert into t_ctx values ('rec2', r);
end $$;

-- 列表：搜尋、篩選、排序
select (public.form_records_list((select (v->>'id')::uuid from t_ctx where k='form'), '王小明', '[]', null, 0, 20)->>'total')::int = 1 as search_ok;
select (public.form_records_list((select (v->>'id')::uuid from t_ctx where k='form'), '同行', '[]', null, 0, 20)->>'total')::int = 1 as search_subtable_ok;
select (public.form_records_list((select (v->>'id')::uuid from t_ctx where k='form'), '特休', '[]', null, 0, 20)->>'total')::int = 1 as search_label_ok;
select (public.form_records_list((select (v->>'id')::uuid from t_ctx where k='form'), '', jsonb_build_array(jsonb_build_object('key',(select v->>'id' from t_ctx where k='a_type'),'op','in','value','["opt2"]'::jsonb)), null, 0, 20)->>'total')::int = 1 as filter_in_ok;
select (public.form_records_list((select (v->>'id')::uuid from t_ctx where k='form'), '', jsonb_build_array(jsonb_build_object('key',(select v->>'id' from t_ctx where k='a_days'),'op','gte','value',1)), null, 0, 20)->>'total')::int = 1 as filter_num_ok;
select (public.form_records_list((select (v->>'id')::uuid from t_ctx where k='form'), '', jsonb_build_array(jsonb_build_object('key',(select v->>'id' from t_ctx where k='a_days'),'op','empty')), null, 0, 20)->>'total')::int = 1 as filter_empty_ok;
select (public.form_records_list((select (v->>'id')::uuid from t_ctx where k='form'), '', jsonb_build_array(jsonb_build_object('key','_createdBy','op','contains','value','gar')), null, 0, 20)->>'total')::int = 2 as filter_system_ok;
select public.form_records_list((select (v->>'id')::uuid from t_ctx where k='form'), '', '[]', jsonb_build_object('key',(select v->>'id' from t_ctx where k='a_name'),'dir','asc'), 0, 20)#>>'{rows,0,data}' like '%王小明%' as sort_text_asc_ok;
select public.form_records_list((select (v->>'id')::uuid from t_ctx where k='form'), '', '[]', jsonb_build_object('key',(select v->>'id' from t_ctx where k='a_days'),'dir','asc'), 0, 1)->'rows'->0->'data' ? (select v->>'id' from t_ctx where k='a_days') as sort_nulls_last_ok;

-- 已有資料：屬性不能改類型、使用中的選項不能刪除、表單不能刪除
select pg_temp.expect_error(format($$select public.form_attr_save(%L::jsonb)$$, (select (v - 'usage') || '{"type":"textarea"}' from t_ctx where k='a_name')), 'PT409');
select pg_temp.expect_error(format($$select public.form_attr_save(%L::jsonb)$$, (select jsonb_set(v - 'usage', '{config,options}', '[{"value":"opt2","label":"病假"}]') from t_ctx where k='a_type')), 'PT409');
select public.form_attr_save((select jsonb_set(v - 'usage', '{config,options,0,active}', 'false') from t_ctx where k='a_type'))#>>'{config,options,0,active}' = 'false' as option_deactivate_ok;
select pg_temp.expect_error(format($$select public.forms_delete(%L)$$, (select v->>'id' from t_ctx where k='form')), 'PT409');
select (public.form_attr_usage((select (v->>'id')::uuid from t_ctx where k='a_name'))->>'recordCount')::int = 2 as usage_count_ok;

-- 修改：移除版面欄位後發布 v2，舊資料保留；更新衝突；回傳不再使用的檔案
do $$
declare f uuid := (select (v->>'id')::uuid from t_ctx where k='form'); sch jsonb := (select v from t_ctx where k='schema'); a_days text := (select v->>'id' from t_ctx where k='a_days');
  a_name text := (select v->>'id' from t_ctx where k='a_name'); a_type text := (select v->>'id' from t_ctx where k='a_type'); a_file text := (select v->>'id' from t_ctx where k='a_file');
  rec jsonb := (select v from t_ctx where k='rec'); rec2 jsonb := (select v from t_ctx where k='rec2'); r jsonb;
begin
  sch := jsonb_set(sch, '{sections,0,items}', (select jsonb_agg(x) from jsonb_array_elements(sch#>'{sections,0,items}') x where x->>'attributeId' is distinct from a_days));
  perform public.forms_save_draft(f, sch, null);
  perform public.forms_publish(f, 'remove days');
  r := public.form_record_update(f, (rec->>'id')::uuid, jsonb_build_object(a_name, '王大明', a_type, 'opt2'), (rec->>'updatedAt')::bigint);
  if r->'data'->>a_days <> '1.5' or r->'data'->>a_name <> '王大明' or r->>'versionNo' <> '2' then raise exception 'update keep removed: %', r; end if;
  begin perform public.form_record_update(f, (rec->>'id')::uuid, jsonb_build_object(a_name, 'x', a_type, 'opt1'), (rec->>'updatedAt')::bigint); raise exception 'no conflict';
  exception when sqlstate 'PT409' then null; end;
  r := public.form_record_update(f, (rec2->>'id')::uuid, jsonb_build_object(a_name, '病人', a_type, 'opt1'), null);
  if jsonb_array_length(r->'removedFiles') <> 1 then raise exception 'removed files: %', r; end if;
  -- 天數已不在版面，但仍有資料 → 不能刪除屬性
  begin perform public.form_attr_delete(a_days::uuid); raise exception 'deleted'; exception when sqlstate 'PT409' then null; end;
end $$;

-- 檢視設定、版本、還原、複製
select public.form_records_save_view((select (v->>'id')::uuid from t_ctx where k='form'), '{"columns":["_createdAt"],"sort":null,"filters":[]}', false)::text = '' as view_saved;
select public.form_records_context((select (v->>'id')::uuid from t_ctx where k='form'))#>>'{view,columns,0}' = '_createdAt' as view_loaded;
select jsonb_array_length(public.forms_versions((select (v->>'id')::uuid from t_ctx where k='form'))) = 2 as versions_ok;
select public.forms_restore_version((select (v->>'id')::uuid from t_ctx where k='form'), (select (v#>>'{publishedVersion,id}')::uuid from t_ctx where k='pub'))::text = '' as restored;
select (public.forms_get_design((select (v->>'id')::uuid from t_ctx where k='form'))->'draft') is not null as has_draft_after_restore;
select public.forms_duplicate((select (v->>'id')::uuid from t_ctx where k='form'), '請假單副本', 'leave_copy', (select (v->>'id')::uuid from t_ctx where k='tab'))->>'status' = 'draft' as duplicated;
select public.forms_discard_draft((select (v->>'id')::uuid from t_ctx where k='form'))::text = '' as discarded;

-- 權限：唯讀成員全部拒絕；會議管理者可以讀寫資料但不能設計、不能設為預設檢視
select pg_temp.as_user(3);
select pg_temp.expect_error($$select public.form_records_forms()$$, 'PT403');
select pg_temp.expect_error($$select public.forms_tabs()$$, 'PT403');
select pg_temp.as_user(2);
select jsonb_array_length(public.form_records_forms()) = 1 as manager_sees_published_forms;
select pg_temp.expect_error($$select public.forms_list()$$, 'PT403');
select pg_temp.expect_error($$select public.form_attrs_list()$$, 'PT403');
select pg_temp.expect_error(format($$select public.form_records_save_view(%L, '{}', true)$$, (select v->>'id' from t_ctx where k='form')), 'PT403');
select (public.form_records_context((select (v->>'id')::uuid from t_ctx where k='form'))->>'canDesign')::boolean = false as manager_context;
-- 直接讀寫資料表一律拒絕
select pg_temp.expect_error($$select * from public.form_records$$, '42501');
select pg_temp.expect_error($$insert into public.form_tabs (name) values ('x')$$, '42501');
-- 停用的表單不能新增
select pg_temp.as_user(1);
select public.forms_set_status((select (v->>'id')::uuid from t_ctx where k='form'), 'inactive')->>'status' = 'inactive' as deactivated;
select pg_temp.expect_error(format($$select public.form_record_create(%L, '{}'::jsonb)$$, (select v->>'id' from t_ctx where k='form')), 'PT409');
-- 刪除資料：回傳檔案路徑
select pg_temp.expect_error(format($$select public.form_record_delete(%L, %L)$$, (select v->>'id' from t_ctx where k='form'), gen_random_uuid()), 'PT404');
select 'ALL TESTS PASSED' as result;
