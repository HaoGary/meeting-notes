-- ════════════════════════════════════════════════════════════════════
-- 表單中心（動態表單設計器）
--   頁籤 form_tabs → 表單 forms → 版本 form_versions（版面 JSON）
--   屬性 form_attributes（共用欄位定義）
--   資料 form_records（data 以屬性 ID 為鍵，與版面分開儲存）
-- 所有讀寫都經過 security definer RPC，並在 RPC 內檢查權限與驗證資料；
-- 資料表開啟 RLS、不開放直接存取（anon、authenticated 都沒有表格權限）。
-- 驗證規則與前端 src/features/forms/{schemaCheck,validate,records}.js 相同。
-- ════════════════════════════════════════════════════════════════════

-- ── 權限 ────────────────────────────────────────────────────────────
insert into public.permissions (key, "group", label, description, sort) values
  ('forms.design',    '表單中心', '表單設計',           '管理頁籤、表單、屬性與表單版面', 110),
  ('forms.data_view', '表單中心', '檢視表單資料',       '查看各表單已填寫的資料', 120),
  ('forms.data_edit', '表單中心', '新增與編輯表單資料', '在啟用中的表單新增、修改資料', 130)
on conflict (key) do nothing;

insert into public.role_permissions (role_id, permission_key)
select 'admin', k from unnest(array['forms.design', 'forms.data_view', 'forms.data_edit']) k
union all
select 'manager', k from unnest(array['forms.data_view', 'forms.data_edit']) k
on conflict do nothing;

-- ── 資料表 ──────────────────────────────────────────────────────────
create table public.form_tabs (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (char_length(btrim(name)) between 1 and 20),
  sort       int  not null default 100,
  created_at timestamptz not null default now()
);

create table public.form_attributes (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  name        text not null check (char_length(btrim(name)) between 1 and 40),
  type        text not null check (type in ('text', 'textarea', 'number', 'currency', 'date', 'time', 'radio', 'checkbox', 'select', 'file', 'image', 'subtable')),
  description text not null default '' check (char_length(description) <= 200),
  config      jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object'),
  status      text not null default 'active' check (status in ('active', 'inactive')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references public.profiles(id) on delete set null
);

create table public.forms (
  id                   uuid primary key default gen_random_uuid(),
  tab_id               uuid not null references public.form_tabs(id) on delete restrict,
  name                 text not null check (char_length(btrim(name)) between 1 and 40),
  code                 text not null unique check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  description          text not null default '' check (char_length(description) <= 200),
  status               text not null default 'draft' check (status in ('draft', 'active', 'inactive')),
  published_version_id uuid,
  draft_version_id     uuid,
  list_config          jsonb,
  created_at           timestamptz not null default now(),
  created_by           uuid references public.profiles(id) on delete set null,
  updated_at           timestamptz not null default now(),
  updated_by           uuid references public.profiles(id) on delete set null
);
create index forms_tab_id_idx on public.forms (tab_id);

create table public.form_versions (
  id           uuid primary key default gen_random_uuid(),
  form_id      uuid not null references public.forms(id) on delete cascade,
  version_no   int check (version_no > 0),
  status       text not null check (status in ('draft', 'published')),
  schema       jsonb not null,
  note         text not null default '' check (char_length(note) <= 200),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  published_at timestamptz,
  published_by uuid references public.profiles(id) on delete set null,
  unique (form_id, version_no),
  check ((status = 'published') = (version_no is not null))
);
create index form_versions_form_id_idx on public.form_versions (form_id);
alter table public.forms
  add constraint forms_published_version_fk foreign key (published_version_id) references public.form_versions(id) on delete set null,
  add constraint forms_draft_version_fk foreign key (draft_version_id) references public.form_versions(id) on delete set null;

-- 版本引用的屬性（由觸發器維護）：資料庫層阻止刪除仍被版面使用的屬性
create table public.form_version_fields (
  version_id   uuid not null references public.form_versions(id) on delete cascade,
  attribute_id uuid not null references public.form_attributes(id) on delete restrict,
  primary key (version_id, attribute_id)
);
create index form_version_fields_attribute_idx on public.form_version_fields (attribute_id);

create table public.form_records (
  id         uuid primary key default gen_random_uuid(),
  form_id    uuid not null references public.forms(id) on delete restrict,
  version_id uuid not null references public.form_versions(id) on delete restrict,
  data       jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index form_records_form_created_idx on public.form_records (form_id, created_at desc);
create index form_records_version_idx on public.form_records (version_id);
create index form_records_data_idx on public.form_records using gin (data);

-- 每位使用者的列表檢視（顯示欄位、排序、篩選）
create table public.form_list_prefs (
  user_id uuid not null references public.profiles(id) on delete cascade,
  form_id uuid not null references public.forms(id) on delete cascade,
  view    jsonb not null,
  primary key (user_id, form_id)
);
create index form_list_prefs_form_idx on public.form_list_prefs (form_id);

do $$
declare t text;
begin
  foreach t in array array['form_tabs', 'form_attributes', 'forms', 'form_versions', 'form_version_fields', 'form_records', 'form_list_prefs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ── 共用函式 ────────────────────────────────────────────────────────
-- 錯誤：detail 帶 JSON（欄位錯誤、使用情形等），前端會合併到錯誤資料
create or replace function public.form_error(p_status int, p_message text, p_code text default null, p_detail jsonb default null)
returns void language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'PT' || p_status::text, message = p_message, hint = coalesce(p_code, ''), detail = coalesce(p_detail::text, '');
end $$;

create or replace function public.form_guard(p_perm text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then perform public.api_error(401, '請先登入', 'LOGIN_REQUIRED'); end if;
  if not public.is_active_user() or not public.has_perm(p_perm) then
    perform public.api_error(403, case p_perm when 'forms.design' then '沒有「表單設計」權限' when 'forms.data_edit' then '沒有「新增與編輯表單資料」權限' else '沒有「檢視表單資料」權限' end, 'FORBIDDEN');
  end if;
  return auth.uid();
end $$;

create or replace function public.form_ms(t timestamptz) returns bigint language sql immutable set search_path = '' as $$
  select (extract(epoch from t) * 1000)::bigint
$$;
create or replace function public.form_now() returns timestamptz language sql stable set search_path = '' as $$
  select date_trunc('milliseconds', now())
$$;
create or replace function public.form_user_name(p uuid) returns text language sql stable security definer set search_path = '' as $$
  select name from public.profiles where id = p
$$;
create or replace function public.form_is_empty(v jsonb) returns boolean language sql immutable set search_path = '' as $$
  select v is null or v = 'null'::jsonb or v = '""'::jsonb or v = '[]'::jsonb
$$;

-- 版面中的欄位項目、引用的屬性 ID
create or replace function public.form_field_items(p_schema jsonb) returns setof jsonb language sql immutable set search_path = '' as $$
  select it from jsonb_array_elements(coalesce(p_schema->'sections', '[]'::jsonb)) s, jsonb_array_elements(coalesce(s->'items', '[]'::jsonb)) it
  where it->>'kind' = 'field'
$$;
create or replace function public.form_layout_ids(p_schema jsonb) returns uuid[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg((it->>'attributeId')::uuid), '{}') from public.form_field_items(p_schema) it
  where it->>'attributeId' ~ '^[0-9a-fA-F-]{36}$'
$$;
create or replace function public.form_field_count(p_schema jsonb) returns int language sql immutable set search_path = '' as $$
  select count(*)::int from public.form_field_items(p_schema)
$$;

-- 版本引用的屬性（含子表格欄位）→ form_version_fields
create or replace function public.form_versions_sync_fields() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.form_version_fields where version_id = new.id;
  insert into public.form_version_fields (version_id, attribute_id)
  select distinct new.id, x from (
    select unnest(public.form_layout_ids(new.schema)) x
    union
    select (c->>'attributeId')::uuid from public.form_attributes a, jsonb_array_elements(coalesce(a.config->'columns', '[]'::jsonb)) c
    where a.id = any(public.form_layout_ids(new.schema)) and a.type = 'subtable'
  ) t where exists (select 1 from public.form_attributes where id = t.x);
  return new;
end $$;
create trigger form_versions_sync_fields after insert or update of schema on public.form_versions
  for each row execute function public.form_versions_sync_fields();

-- ── JSON 輸出（欄位名稱與前端相同：camelCase，時間為毫秒） ──────────
create or replace function public.form_json(f public.forms) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', f.id, 'tabId', f.tab_id, 'tabName', (select name from public.form_tabs where id = f.tab_id),
    'name', f.name, 'code', f.code, 'description', f.description, 'status', f.status,
    'publishedVersion', (select jsonb_build_object('id', v.id, 'versionNo', v.version_no, 'publishedAt', public.form_ms(v.published_at)) from public.form_versions v where v.id = f.published_version_id),
    'hasDraft', f.draft_version_id is not null,
    'draftUpdatedAt', (select public.form_ms(v.updated_at) from public.form_versions v where v.id = f.draft_version_id),
    'fieldCount', coalesce((select public.form_field_count(v.schema) from public.form_versions v where v.id = coalesce(f.draft_version_id, f.published_version_id)), 0),
    'recordCount', (select count(*) from public.form_records r where r.form_id = f.id),
    'updatedAt', public.form_ms(f.updated_at), 'updatedByName', public.form_user_name(f.updated_by)
  )
$$;

-- 資料是否使用某屬性（含子表格內）
create or replace function public.form_record_uses(p_data jsonb, p_attr text) returns boolean language sql immutable set search_path = '' as $$
  select (p_data ? p_attr and not public.form_is_empty(p_data->p_attr))
      or exists (select 1 from jsonb_each(p_data) e, jsonb_array_elements(case when jsonb_typeof(e.value) = 'array' then e.value else '[]'::jsonb end) x
                 where jsonb_typeof(x) = 'object' and x ? p_attr and not public.form_is_empty(x->p_attr))
$$;

create or replace function public.form_attr_usage_json(p_id uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'forms', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'status', f.status,
        'inPublished', exists (select 1 from public.form_version_fields vf where vf.version_id = f.published_version_id and vf.attribute_id = p_id),
        'inDraft', exists (select 1 from public.form_version_fields vf where vf.version_id = f.draft_version_id and vf.attribute_id = p_id)) order by f.name)
      from public.forms f
      where exists (select 1 from public.form_version_fields vf where vf.attribute_id = p_id and vf.version_id in (f.published_version_id, f.draft_version_id))
    ), '[]'::jsonb),
    'subtables', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'code', a.code) order by a.name) from public.form_attributes a
      where a.type = 'subtable' and exists (select 1 from jsonb_array_elements(coalesce(a.config->'columns', '[]'::jsonb)) c where c->>'attributeId' = p_id::text)
    ), '[]'::jsonb),
    'recordCount', (select count(*) from public.form_records r where public.form_record_uses(r.data, p_id::text))
  )
$$;

create or replace function public.form_attr_json(a public.form_attributes, p_usage boolean default true) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', a.id, 'code', a.code, 'name', a.name, 'type', a.type, 'description', a.description, 'config', a.config, 'status', a.status,
    'createdAt', public.form_ms(a.created_at), 'updatedAt', public.form_ms(a.updated_at), 'updatedBy', a.updated_by, 'updatedByName', public.form_user_name(a.updated_by))
    || case when p_usage then jsonb_build_object('usage', public.form_attr_usage_json(a.id)) else '{}'::jsonb end
$$;

create or replace function public.form_record_json(r public.form_records) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'formId', r.form_id, 'data', r.data, 'versionId', r.version_id,
    'versionNo', (select version_no from public.form_versions where id = r.version_id),
    'createdAt', public.form_ms(r.created_at), 'createdBy', r.created_by, 'createdByName', public.form_user_name(r.created_by),
    'updatedAt', public.form_ms(r.updated_at), 'updatedBy', r.updated_by, 'updatedByName', public.form_user_name(r.updated_by))
$$;

-- ── 版面檢查（同 schemaCheck.js） ────────────────────────────────────
create or replace function public.form_schema_check(p_schema jsonb) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  sec jsonb; it jsonb; r jsonb; ids text[] := '{}'; attrs text[] := '{}'; n int := 0; a public.form_attributes;
begin
  if p_schema is null or p_schema->>'format' is distinct from 'form-layout@1' or jsonb_typeof(p_schema->'sections') is distinct from 'array' then return '版面格式不正確'; end if;
  if jsonb_array_length(p_schema->'sections') = 0 then return '表單至少需要 1 個區塊'; end if;
  if jsonb_array_length(p_schema->'sections') > 30 then return '區塊最多 30 個'; end if;
  for sec in select * from jsonb_array_elements(p_schema->'sections') loop
    if coalesce(sec->>'id', '') = '' or (sec->>'id') = any(ids) then return '區塊 ID 重複'; end if;
    ids := ids || (sec->>'id');
    if char_length(coalesce(sec->>'title', '')) > 60 then return '區塊標題最多 60 字'; end if;
    if char_length(coalesce(sec->>'description', '')) > 300 then return '區塊說明最多 300 字'; end if;
    if jsonb_typeof(sec->'items') is distinct from 'array' then return '版面格式不正確'; end if;
    for it in select * from jsonb_array_elements(sec->'items') loop
      n := n + 1;
      if coalesce(it->>'id', '') = '' or (it->>'id') = any(ids) then return '欄位 ID 重複'; end if;
      ids := ids || (it->>'id');
      if jsonb_typeof(it->'span') is distinct from 'number' or (it->>'span')::numeric not in (1,2,3,4,5,6,7,8,9,10,11,12) then return '欄位寬度需為 1–12'; end if;
      if it ? 'rows' and it->'rows' <> 'null'::jsonb and (jsonb_typeof(it->'rows') <> 'number' or (it->>'rows')::numeric not between 1 and 20 or (it->>'rows')::numeric % 1 <> 0) then return '欄位高度需為 1–20'; end if;
      if it->>'kind' = 'text' then
        if char_length(coalesce(it->>'content', '')) > 2000 then return '說明文字最多 2000 字'; end if;
      elsif it->>'kind' = 'field' then
        if coalesce(it->>'attributeId', '') !~ '^[0-9a-fA-F-]{36}$' then return '版面中有不存在的屬性'; end if;
        select * into a from public.form_attributes where id = (it->>'attributeId')::uuid;
        if not found then return '版面中有不存在的屬性'; end if;
        if (it->>'attributeId') = any(attrs) then return format('「%s」在表單中重複出現', a.name); end if;
        attrs := attrs || (it->>'attributeId');
        if char_length(coalesce(it#>>'{overrides,label}', '')) > 60 then return '顯示名稱最多 60 字'; end if;
        if char_length(coalesce(it#>>'{overrides,placeholder}', '')) > 80 then return '提示文字最多 80 字'; end if;
      else return '版面格式不正確';
      end if;
    end loop;
  end loop;
  if n > 200 then return '欄位最多 200 個'; end if;
  for it in select * from public.form_field_items(p_schema) loop
    for r in select * from jsonb_array_elements(coalesce(it#>'{visibleIf,rules}', '[]'::jsonb)) loop
      if not ((r->>'attributeId') = any(attrs)) or r->>'attributeId' = it->>'attributeId' then
        return format('「%s」的顯示條件參照了表單中沒有的欄位', (select name from public.form_attributes where id = (it->>'attributeId')::uuid));
      end if;
      if coalesce(r->>'op', '') not in ('eq', 'neq', 'contains', 'gt', 'lt', 'filled', 'empty') then return '顯示條件的比較方式不正確'; end if;
    end loop;
  end loop;
  return null;
end $$;

create or replace function public.form_publish_problems(p_schema jsonb) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare out text[] := '{}'; it jsonb; a public.form_attributes; r jsonb;
begin
  if public.form_field_count(p_schema) = 0 then out := out || '表單至少需要 1 個欄位才能發布'::text; end if;
  for it in select * from public.form_field_items(p_schema) loop
    select * into a from public.form_attributes where id = (it->>'attributeId')::uuid;
    if a.type = 'subtable' and jsonb_array_length(coalesce(a.config->'columns', '[]'::jsonb)) = 0 then out := out || format('子表格「%s」還沒有設定欄位', a.name); end if;
    for r in select * from jsonb_array_elements(coalesce(it#>'{visibleIf,rules}', '[]'::jsonb)) loop
      if r->>'op' in ('eq', 'neq', 'contains', 'gt', 'lt') and public.form_is_empty(r->'value') then
        out := out || format('「%s」的顯示條件缺少比較值', coalesce(nullif(it#>>'{overrides,label}', ''), a.name));
      end if;
    end loop;
  end loop;
  return out;
end $$;

-- ── 顯示條件（同 conditions.js） ─────────────────────────────────────
create or replace function public.form_cond_test(p_rule jsonb, v jsonb) returns boolean language plpgsql immutable set search_path = '' as $$
declare want jsonb := p_rule->'value'; vt text := v #>> '{}'; wt text := want #>> '{}';
begin
  case p_rule->>'op'
    when 'filled' then return not public.form_is_empty(v);
    when 'empty' then return public.form_is_empty(v);
    when 'eq' then return not public.form_is_empty(v) and vt = coalesce(wt, '');
    when 'neq' then return coalesce(vt, '') <> coalesce(wt, '');
    when 'contains' then
      if jsonb_typeof(v) = 'array' then return v @> jsonb_build_array(want); end if;
      return position(coalesce(wt, '') in coalesce(vt, '')) > 0;
    when 'gt', 'lt' then
      if public.form_is_empty(v) then return false; end if;
      if jsonb_typeof(v) = 'number' then
        begin
          return case p_rule->>'op' when 'gt' then vt::numeric > wt::numeric else vt::numeric < wt::numeric end;
        exception when others then return false; end;
      end if;
      return case p_rule->>'op' when 'gt' then vt > coalesce(wt, '') else vt < coalesce(wt, '') end;
    else return true;
  end case;
end $$;

create or replace function public.form_visibility(p_schema jsonb, p_data jsonb) returns jsonb language plpgsql immutable set search_path = '' as $$
declare vis jsonb := '{}'::jsonb; it jsonb; r jsonb; changed boolean; show boolean; res boolean[]; pass int := 0; v jsonb;
begin
  loop
    changed := false; pass := pass + 1;
    for it in select * from public.form_field_items(p_schema) loop
      show := true;
      if jsonb_array_length(coalesce(it#>'{visibleIf,rules}', '[]'::jsonb)) > 0 then
        res := '{}';
        for r in select * from jsonb_array_elements(it#>'{visibleIf,rules}') loop
          v := case when vis->>(r->>'attributeId') = 'false' then null else p_data->(r->>'attributeId') end;
          res := res || public.form_cond_test(r, v);
        end loop;
        show := case when it#>>'{visibleIf,logic}' = 'or' then true = any(res) else not (false = any(res)) end;
      end if;
      if (vis->(it->>'attributeId')) is distinct from to_jsonb(show) then vis := vis || jsonb_build_object(it->>'attributeId', show); changed := true; end if;
    end loop;
    exit when not changed or pass >= 5;
  end loop;
  return vis;
end $$;

-- ── 欄位驗證（同 validate.js） ───────────────────────────────────────
create or replace function public.form_valid_tw_id(v text) returns boolean language plpgsql immutable set search_path = '' as $$
declare codes text := 'ABCDEFGHJKLMNPQRSTUVXYWZIO'; n int; d int[]; w int[] := array[1,9,8,7,6,5,4,3,2,1,1]; s int := 0; i int;
begin
  if v !~ '^[A-Z][12][0-9]{8}$' then return false; end if;
  n := position(substr(v, 1, 1) in codes) + 9;
  d := array[n / 10, n % 10];
  for i in 2..10 loop d := d || substr(v, i, 1)::int; end loop;
  for i in 1..11 loop s := s + d[i] * w[i]; end loop;
  return s % 10 = 0;
end $$;

-- p_required：表單內的有效必填設定；回傳錯誤訊息或 null
create or replace function public.form_validate_field(a public.form_attributes, p_required boolean, v jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare val jsonb := coalesce(a.config->'validation', '{}'::jsonb); t text := v #>> '{}'; n numeric; f jsonb; ok boolean; fmt text := val->>'format';
begin
  if public.form_is_empty(v) then
    if p_required then return case when a.type in ('file', 'image') then '請上傳檔案' when a.type in ('radio', 'select', 'checkbox') then '請選擇' else '此欄位為必填' end; end if;
    return null;
  end if;
  case a.type
    when 'text', 'textarea' then
      if jsonb_typeof(v) <> 'string' then return '格式不正確'; end if;
      if (val->>'minLength')::int > 0 and char_length(t) < (val->>'minLength')::int then return format('至少需要 %s 個字', val->>'minLength'); end if;
      if (val->>'maxLength')::int > 0 and char_length(t) > (val->>'maxLength')::int then return format('最多 %s 個字', val->>'maxLength'); end if;
      if char_length(t) > 20000 then return '內容太長'; end if;
      if a.type = 'text' and coalesce(fmt, '') <> '' then
        if fmt = 'email' and t !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then return 'Email 格式不正確'; end if;
        if fmt = 'phone' and t !~ '^[0-9+()#[:space:]-]{6,20}$' then return '電話號碼格式不正確'; end if;
        if fmt = 'url' and t !~ '^https?://[^[:space:]]+\.[^[:space:]]+$' then return '網址需以 http:// 或 https:// 開頭'; end if;
        if fmt = 'id_tw' and not public.form_valid_tw_id(upper(t)) then return '身分證字號格式不正確'; end if;
        if fmt = 'pattern' and coalesce(val->>'pattern', '') <> '' then
          begin ok := t ~ (val->>'pattern'); exception when others then ok := true; end;
          if not ok then return coalesce(nullif(val->>'patternMessage', ''), '格式不正確'); end if;
        end if;
      end if;
    when 'number', 'currency' then
      if jsonb_typeof(v) <> 'number' then return '請輸入數字'; end if;
      n := t::numeric;
      if val ? 'min' and val->'min' <> 'null'::jsonb and n < (val->>'min')::numeric then return format('不可小於 %s', val->>'min'); end if;
      if val ? 'max' and val->'max' <> 'null'::jsonb and n > (val->>'max')::numeric then return format('不可大於 %s', val->>'max'); end if;
      if scale(n) > coalesce((val->>'decimals')::int, 0) and n <> trunc(n, coalesce((val->>'decimals')::int, 0)) then
        return case when coalesce((val->>'decimals')::int, 0) > 0 then format('最多 %s 位小數', val->>'decimals') else '請輸入整數' end;
      end if;
    when 'date' then
      if jsonb_typeof(v) <> 'string' or t !~ '^\d{4}-\d{2}-\d{2}$' then return '日期格式不正確'; end if;
      begin perform t::date; exception when others then return '日期格式不正確'; end;
      if (val->>'noPast')::boolean and t::date < (now() at time zone 'Asia/Taipei')::date then return '不可早於今天'; end if;
      if (val->>'noFuture')::boolean and t::date > (now() at time zone 'Asia/Taipei')::date then return '不可晚於今天'; end if;
    when 'time' then
      if jsonb_typeof(v) <> 'string' or t !~ '^([01]\d|2[0-3]):[0-5]\d$' then return '時間格式不正確'; end if;
      if coalesce(val->>'minTime', '') <> '' and t < val->>'minTime' then return format('不可早於 %s', val->>'minTime'); end if;
      if coalesce(val->>'maxTime', '') <> '' and t > val->>'maxTime' then return format('不可晚於 %s', val->>'maxTime'); end if;
    when 'radio', 'select' then
      if jsonb_typeof(v) <> 'string' or not exists (select 1 from jsonb_array_elements(coalesce(a.config->'options', '[]'::jsonb)) o where o->>'value' = t) then return '選項不存在'; end if;
    when 'checkbox' then
      if jsonb_typeof(v) <> 'array' then return '格式不正確'; end if;
      if exists (select 1 from jsonb_array_elements(v) x where not exists (select 1 from jsonb_array_elements(coalesce(a.config->'options', '[]'::jsonb)) o where o->'value' = x)) then return '選項不存在'; end if;
      if (val->>'minSelect')::int > 0 and jsonb_array_length(v) < (val->>'minSelect')::int then return format('至少選 %s 項', val->>'minSelect'); end if;
      if (val->>'maxSelect')::int > 0 and jsonb_array_length(v) > (val->>'maxSelect')::int then return format('最多選 %s 項', val->>'maxSelect'); end if;
    when 'file', 'image' then
      if jsonb_typeof(v) <> 'array' then return '格式不正確'; end if;
      if (val->>'maxFiles')::int > 0 and jsonb_array_length(v) > (val->>'maxFiles')::int then return format('最多 %s 個檔案', val->>'maxFiles'); end if;
      for f in select * from jsonb_array_elements(v) loop
        if jsonb_typeof(f) <> 'object' or coalesce(f->>'path', '') = '' then return '檔案尚未上傳完成'; end if;
        if (val->>'maxSizeMB')::numeric > 0 and coalesce((f->>'size')::numeric, 0) > (val->>'maxSizeMB')::numeric * 1048576 then return format('每個檔案不可超過 %s MB', val->>'maxSizeMB'); end if;
        if a.type = 'image' and coalesce(f->>'type', '') !~ '^image/' then return '只能上傳圖片'; end if;
      end loop;
    else null;
  end case;
  return null;
end $$;

-- 整份資料驗證：回傳 { errors, visible }（隱藏欄位不驗證；子表格錯誤鍵為 attrId.row.colAttrId）
create or replace function public.form_validate(p_schema jsonb, p_data jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  errs jsonb := '{}'::jsonb; vis jsonb := public.form_visibility(p_schema, p_data); it jsonb; a public.form_attributes; ca public.form_attributes;
  req boolean; v jsonb; e text; rw jsonb; i int; c jsonb; val jsonb;
begin
  for it in select * from public.form_field_items(p_schema) loop
    select * into a from public.form_attributes where id = (it->>'attributeId')::uuid;
    if not found or vis->>(a.id::text) = 'false' then continue; end if;
    req := coalesce((it#>>'{overrides,required}')::boolean, (a.config->>'required')::boolean, false);
    v := p_data->(a.id::text);
    if a.type = 'subtable' then
      val := coalesce(a.config->'validation', '{}'::jsonb);
      if v is not null and v <> 'null'::jsonb and jsonb_typeof(v) <> 'array' then errs := errs || jsonb_build_object(a.id::text, '格式不正確'); continue; end if;
      v := coalesce(nullif(v, 'null'::jsonb), '[]'::jsonb);
      if req and jsonb_array_length(v) = 0 then errs := errs || jsonb_build_object(a.id::text, '請至少新增 1 列');
      elsif (val->>'minRows')::int > 0 and jsonb_array_length(v) < (val->>'minRows')::int then errs := errs || jsonb_build_object(a.id::text, format('至少需要 %s 列', val->>'minRows'));
      elsif (val->>'maxRows')::int > 0 and jsonb_array_length(v) > (val->>'maxRows')::int then errs := errs || jsonb_build_object(a.id::text, format('最多 %s 列', val->>'maxRows'));
      end if;
      i := 0;
      for rw in select * from jsonb_array_elements(v) loop
        for c in select * from jsonb_array_elements(coalesce(a.config->'columns', '[]'::jsonb)) loop
          select * into ca from public.form_attributes where id = (c->>'attributeId')::uuid;
          if not found then continue; end if;
          e := public.form_validate_field(ca, coalesce((ca.config->>'required')::boolean, false), case when jsonb_typeof(rw) = 'object' then rw->(ca.id::text) end);
          if e is not null then errs := errs || jsonb_build_object(format('%s.%s.%s', a.id, i, ca.id), e); end if;
        end loop;
        i := i + 1;
      end loop;
      continue;
    end if;
    e := public.form_validate_field(a, req, v);
    if e is not null then errs := errs || jsonb_build_object(a.id::text, e); end if;
  end loop;
  return jsonb_build_object('errors', errs, 'visible', vis);
end $$;

-- 儲存前整理（同 records.js cleanRecordData）：只保留顯示中的版面欄位；已從版面移除的欄位保留原值；檔案只留 name、size、type、path
create or replace function public.form_clean_file(f jsonb) returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('name', left(coalesce(f->>'name', ''), 200), 'size', coalesce((f->>'size')::bigint, 0), 'type', left(coalesce(f->>'type', ''), 100), 'path', f->>'path')
$$;
create or replace function public.form_clean_data(p_schema jsonb, p_data jsonb, p_prev jsonb, p_visible jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare out jsonb := '{}'::jsonb; ids uuid[] := public.form_layout_ids(p_schema); k text; a public.form_attributes; v jsonb; rows jsonb; rw jsonb; nr jsonb; c jsonb;
begin
  for k in select jsonb_object_keys(coalesce(p_prev, '{}'::jsonb)) loop
    if not (k ~ '^[0-9a-fA-F-]{36}$' and k::uuid = any(ids)) then out := out || jsonb_build_object(k, p_prev->k); end if;
  end loop;
  for a in select * from public.form_attributes where id = any(ids) loop
    if p_visible->>(a.id::text) = 'false' then continue; end if;
    v := p_data->(a.id::text);
    if jsonb_typeof(v) = 'string' then v := to_jsonb(rtrim(v #>> '{}', E' \t\r\n')); end if;
    if a.type in ('file', 'image') and jsonb_typeof(v) = 'array' then
      select coalesce(jsonb_agg(public.form_clean_file(x)), '[]'::jsonb) into v from jsonb_array_elements(v) x;
    elsif a.type = 'subtable' and jsonb_typeof(v) = 'array' then
      rows := '[]'::jsonb;
      for rw in select * from jsonb_array_elements(v) loop
        nr := '{}'::jsonb;
        for c in select * from jsonb_array_elements(coalesce(a.config->'columns', '[]'::jsonb)) loop
          if jsonb_typeof(rw) = 'object' and not public.form_is_empty(rw->(c->>'attributeId')) then
            nr := nr || jsonb_build_object(c->>'attributeId', case when jsonb_typeof(rw->(c->>'attributeId')) = 'string' then to_jsonb(rtrim(rw->>(c->>'attributeId'), E' \t\r\n')) else rw->(c->>'attributeId') end);
          end if;
        end loop;
        if nr <> '{}'::jsonb then rows := rows || jsonb_build_array(nr); end if;
      end loop;
      v := rows;
    end if;
    if not public.form_is_empty(v) then out := out || jsonb_build_object(a.id::text, v); end if;
  end loop;
  return out;
end $$;

-- ── 屬性檢查（同 mockForms.js checkAttr） ───────────────────────────
create or replace function public.form_attr_check(p jsonb, p_prev public.form_attributes) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  c jsonb := coalesce(p->'config', '{}'::jsonb); v jsonb := coalesce(c->'validation', '{}'::jsonb); t text := p->>'type';
  labels text[]; n int; col jsonb; ca public.form_attributes; usage jsonb; removed jsonb; in_use jsonb;
begin
  if coalesce(btrim(p->>'name'), '') = '' then perform public.form_error(422, '請輸入屬性名稱', 'VALIDATION', '{"field":"name"}'); end if;
  if char_length(btrim(p->>'name')) > 40 then perform public.form_error(422, '屬性名稱最多 40 字', 'VALIDATION', '{"field":"name"}'); end if;
  if coalesce(p->>'code', '') !~ '^[a-z][a-z0-9_]{1,39}$' then perform public.form_error(422, '屬性代碼格式不正確', 'VALIDATION', '{"field":"code"}'); end if;
  if exists (select 1 from public.form_attributes where code = p->>'code' and id is distinct from p_prev.id) then
    perform public.form_error(409, format('屬性代碼「%s」已被使用', p->>'code'), 'DUPLICATE', '{"field":"code"}');
  end if;
  if coalesce(t, '') not in ('text', 'textarea', 'number', 'currency', 'date', 'time', 'radio', 'checkbox', 'select', 'file', 'image', 'subtable') then
    perform public.form_error(422, '請選擇欄位類型', 'VALIDATION', '{"field":"type"}');
  end if;
  if jsonb_typeof(c) <> 'object' or char_length(c::text) > 50000 then perform public.form_error(422, '屬性設定格式不正確', 'VALIDATION'); end if;
  if t in ('radio', 'checkbox', 'select') then
    if jsonb_typeof(c->'options') is distinct from 'array' or not exists (select 1 from jsonb_array_elements(c->'options') o where coalesce((o->>'active')::boolean, true)) then
      perform public.form_error(422, '至少需要 1 個啟用中的選項', 'VALIDATION', '{"field":"options"}');
    end if;
    select array_agg(btrim(coalesce(o->>'label', ''))), count(distinct o->>'value') into labels, n from jsonb_array_elements(c->'options') o;
    if '' = any(labels) then perform public.form_error(422, '選項名稱不可空白', 'VALIDATION', '{"field":"options"}'); end if;
    if (select count(distinct x) from unnest(labels) x) <> cardinality(labels) then perform public.form_error(422, '選項名稱不可重複', 'VALIDATION', '{"field":"options"}'); end if;
    if n <> cardinality(labels) or exists (select 1 from jsonb_array_elements(c->'options') o where coalesce(o->>'value', '') = '') then
      perform public.form_error(422, '選項值重複', 'VALIDATION', '{"field":"options"}');
    end if;
  end if;
  if v ? 'min' and v ? 'max' and jsonb_typeof(v->'min') = 'number' and jsonb_typeof(v->'max') = 'number' and (v->>'min')::numeric > (v->>'max')::numeric then
    perform public.form_error(422, '最小值不可大於最大值', 'VALIDATION', '{"field":"validation"}');
  end if;
  if jsonb_typeof(v->'minLength') = 'number' and jsonb_typeof(v->'maxLength') = 'number' and (v->>'minLength')::numeric > (v->>'maxLength')::numeric then
    perform public.form_error(422, '最少字數不可大於最多字數', 'VALIDATION', '{"field":"validation"}');
  end if;
  if v->>'format' = 'pattern' then
    if coalesce(v->>'pattern', '') = '' then perform public.form_error(422, '請輸入自訂規則', 'VALIDATION', '{"field":"validation"}'); end if;
    begin perform '' ~ (v->>'pattern'); exception when others then perform public.form_error(422, '自訂規則不是有效的正規表示式', 'VALIDATION', '{"field":"validation"}'); end;
  end if;
  if t = 'subtable' then
    if jsonb_typeof(coalesce(c->'columns', '[]'::jsonb)) <> 'array' then perform public.form_error(422, '子表格欄位格式不正確', 'VALIDATION', '{"field":"columns"}'); end if;
    if (select count(distinct x->>'attributeId') from jsonb_array_elements(coalesce(c->'columns', '[]'::jsonb)) x) <> jsonb_array_length(coalesce(c->'columns', '[]'::jsonb)) then
      perform public.form_error(422, '子表格欄位不可重複', 'VALIDATION', '{"field":"columns"}');
    end if;
    for col in select * from jsonb_array_elements(coalesce(c->'columns', '[]'::jsonb)) loop
      select * into ca from public.form_attributes where id::text = col->>'attributeId';
      if not found or ca.id = p_prev.id then perform public.form_error(422, '子表格欄位不存在', 'VALIDATION', '{"field":"columns"}'); end if;
      if ca.type not in ('text', 'textarea', 'number', 'currency', 'date', 'time', 'radio', 'checkbox', 'select') then
        perform public.form_error(422, format('「%s」的類型不能放在子表格', ca.name), 'VALIDATION', '{"field":"columns"}');
      end if;
    end loop;
  end if;
  if p_prev.id is not null then
    usage := public.form_attr_usage_json(p_prev.id);
    if p_prev.type <> t then
      if (usage->>'recordCount')::int > 0 then
        perform public.form_error(409, format('已有 %s 筆資料使用此屬性，不能變更類型。若需要不同類型，請另外建立新屬性。', usage->>'recordCount'), 'TYPE_LOCKED', '{"field":"type"}');
      end if;
      if jsonb_array_length(usage->'subtables') > 0 and t not in ('text', 'textarea', 'number', 'currency', 'date', 'time', 'radio', 'checkbox', 'select') then
        perform public.form_error(409, '此屬性是子表格的欄位，不能改成這個類型', 'TYPE_LOCKED', '{"field":"type"}');
      end if;
    end if;
    -- 移除仍有資料使用的選項 → 阻止，建議改為停用
    if p_prev.type in ('radio', 'checkbox', 'select') and t in ('radio', 'checkbox', 'select') then
      select coalesce(jsonb_agg(o), '[]'::jsonb) into removed from jsonb_array_elements(coalesce(p_prev.config->'options', '[]'::jsonb)) o
      where not exists (select 1 from jsonb_array_elements(c->'options') x where x->>'value' = o->>'value');
      if jsonb_array_length(removed) > 0 then
        select coalesce(jsonb_agg(o), '[]'::jsonb) into in_use from jsonb_array_elements(removed) o
        where exists (
          select 1 from public.form_records r,
            lateral (select r.data->(p_prev.id::text) as v
                     union all
                     select x->(p_prev.id::text) from jsonb_each(r.data) e, jsonb_array_elements(case when jsonb_typeof(e.value) = 'array' then e.value else '[]'::jsonb end) x where jsonb_typeof(x) = 'object') vals
          where vals.v = o->'value' or (jsonb_typeof(vals.v) = 'array' and vals.v @> jsonb_build_array(o->'value'))
        );
        if jsonb_array_length(in_use) > 0 then
          perform public.form_error(409, format('選項「%s」已有資料使用，不能刪除，請改為停用', (select string_agg(o->>'label', '、') from jsonb_array_elements(in_use) o)),
            'OPTION_IN_USE', jsonb_build_object('field', 'options', 'options', (select jsonb_agg(o->'value') from jsonb_array_elements(in_use) o)));
        end if;
      end if;
    end if;
  end if;
end $$;

-- 整理後寫入的屬性設定
create or replace function public.form_attr_clean_config(p jsonb) returns jsonb language sql immutable set search_path = '' as $$
  select (coalesce(p->'config', '{}'::jsonb) - 'options' - 'columns')
    || case when p->>'type' in ('radio', 'checkbox', 'select') then jsonb_build_object('options',
         (select jsonb_agg(jsonb_build_object('value', o->>'value', 'label', btrim(o->>'label'), 'active', coalesce((o->>'active')::boolean, true))) from jsonb_array_elements(p->'config'->'options') o))
       else '{}'::jsonb end
    || case when p->>'type' = 'subtable' then jsonb_build_object('columns',
         coalesce((select jsonb_agg(jsonb_build_object('attributeId', x->>'attributeId')) from jsonb_array_elements(coalesce(p->'config'->'columns', '[]'::jsonb)) x), '[]'::jsonb))
       else '{}'::jsonb end
$$;

-- ════════════════════════════════════════════════════════════════════
-- RPC：頁籤
-- ════════════════════════════════════════════════════════════════════
create or replace function public.forms_tabs() returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.form_guard('forms.design');
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'sort', t.sort, 'formCount', (select count(*) from public.forms f where f.tab_id = t.id)) order by t.sort, t.created_at)
                   from public.form_tabs t), '[]'::jsonb);
end $$;

create or replace function public.forms_save_tab(p_id uuid, p_name text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare n text := btrim(coalesce(p_name, '')); t public.form_tabs;
begin
  perform public.form_guard('forms.design');
  if n = '' then perform public.form_error(422, '請輸入頁籤名稱', 'VALIDATION'); end if;
  if char_length(n) > 20 then perform public.form_error(422, '頁籤名稱最多 20 字', 'VALIDATION'); end if;
  if exists (select 1 from public.form_tabs where name = n and id is distinct from p_id) then perform public.form_error(409, format('已有名為「%s」的頁籤', n), 'DUPLICATE'); end if;
  if p_id is not null then
    update public.form_tabs set name = n where id = p_id returning * into t;
    if not found then perform public.form_error(404, '找不到頁籤', 'NOT_FOUND'); end if;
  else
    insert into public.form_tabs (name, sort) values (n, coalesce((select max(sort) from public.form_tabs), 0) + 1) returning * into t;
  end if;
  return jsonb_build_object('id', t.id, 'name', t.name, 'sort', t.sort);
end $$;

create or replace function public.forms_reorder_tabs(p_ids uuid[]) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.form_guard('forms.design');
  update public.form_tabs t set sort = x.i from unnest(p_ids) with ordinality x(id, i) where t.id = x.id;
end $$;

create or replace function public.forms_delete_tab(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform public.form_guard('forms.design');
  select count(*) into n from public.forms where tab_id = p_id;
  if n > 0 then perform public.form_error(409, format('頁籤內還有 %s 張表單，請先移到其他頁籤或刪除', n), 'IN_USE'); end if;
  delete from public.form_tabs where id = p_id;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- RPC：表單
-- ════════════════════════════════════════════════════════════════════
create or replace function public.form_check_info(p_name text, p_code text, p_tab uuid, p_self uuid) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(btrim(p_name), '') = '' then perform public.form_error(422, '請輸入表單名稱', 'VALIDATION', '{"field":"name"}'); end if;
  if char_length(btrim(p_name)) > 40 then perform public.form_error(422, '表單名稱最多 40 字', 'VALIDATION', '{"field":"name"}'); end if;
  if coalesce(p_code, '') !~ '^[a-z][a-z0-9_]{1,39}$' then perform public.form_error(422, '表單代碼格式不正確', 'VALIDATION', '{"field":"code"}'); end if;
  if exists (select 1 from public.forms where code = p_code and id is distinct from p_self) then perform public.form_error(409, format('表單代碼「%s」已被使用', p_code), 'DUPLICATE', '{"field":"code"}'); end if;
  if p_tab is null or not exists (select 1 from public.form_tabs where id = p_tab) then perform public.form_error(422, '請選擇頁籤', 'VALIDATION', '{"field":"tabId"}'); end if;
end $$;

create or replace function public.forms_list() returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.form_guard('forms.design');
  return coalesce((select jsonb_agg(public.form_json(f) order by f.updated_at desc) from public.forms f), '[]'::jsonb);
end $$;

create or replace function public.forms_create(p_tab uuid, p_name text, p_code text, p_description text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.design'); f public.forms; v uuid;
begin
  perform public.form_check_info(p_name, p_code, p_tab, null);
  insert into public.forms (tab_id, name, code, description, status, created_by, updated_by, created_at, updated_at)
  values (p_tab, btrim(p_name), p_code, left(btrim(coalesce(p_description, '')), 200), 'draft', u, u, public.form_now(), public.form_now()) returning * into f;
  insert into public.form_versions (form_id, status, schema, created_at, updated_at)
  values (f.id, 'draft', jsonb_build_object('format', 'form-layout@1', 'sections', jsonb_build_array(jsonb_build_object('id', 's' || substr(md5(random()::text), 1, 7), 'title', '', 'description', '', 'items', '[]'::jsonb))), public.form_now(), public.form_now())
  returning id into v;
  update public.forms set draft_version_id = v where id = f.id returning * into f;
  return public.form_json(f);
end $$;

create or replace function public.forms_update(p_id uuid, p_patch jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.design'); f public.forms;
begin
  select * into f from public.forms where id = p_id for update;
  if not found then perform public.form_error(404, '找不到表單', 'NOT_FOUND'); end if;
  perform public.form_check_info(coalesce(p_patch->>'name', f.name), coalesce(p_patch->>'code', f.code), coalesce((p_patch->>'tabId')::uuid, f.tab_id), p_id);
  update public.forms set name = btrim(coalesce(p_patch->>'name', name)), code = coalesce(p_patch->>'code', code), tab_id = coalesce((p_patch->>'tabId')::uuid, tab_id),
    description = left(btrim(coalesce(p_patch->>'description', description)), 200), updated_at = public.form_now(), updated_by = u
  where id = p_id returning * into f;
  return public.form_json(f);
end $$;

-- 複製：以目前版面（草稿優先）建立新表單的草稿；不複製資料與版本歷程
create or replace function public.forms_duplicate(p_id uuid, p_name text, p_code text, p_tab uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.design'); src public.forms; f public.forms; sch jsonb; v uuid;
begin
  select * into src from public.forms where id = p_id;
  if not found then perform public.form_error(404, '找不到表單', 'NOT_FOUND'); end if;
  perform public.form_check_info(p_name, p_code, p_tab, null);
  select schema into sch from public.form_versions where id = coalesce(src.draft_version_id, src.published_version_id);
  -- 重新產生區塊與項目 ID
  select jsonb_set(sch, '{sections}', coalesce((
    select jsonb_agg(s || jsonb_build_object('id', 's' || substr(md5(random()::text || s::text), 1, 7), 'items', coalesce((
      select jsonb_agg(it || jsonb_build_object('id', 'i' || substr(md5(random()::text || it::text), 1, 7)) order by io) from jsonb_array_elements(s->'items') with ordinality x(it, io)), '[]'::jsonb)) order by so)
    from jsonb_array_elements(sch->'sections') with ordinality y(s, so)), '[]'::jsonb)) into sch;
  insert into public.forms (tab_id, name, code, description, status, list_config, created_by, updated_by, created_at, updated_at)
  values (p_tab, btrim(p_name), p_code, src.description, 'draft', src.list_config, u, u, public.form_now(), public.form_now()) returning * into f;
  insert into public.form_versions (form_id, status, schema, note, created_at, updated_at) values (f.id, 'draft', sch, left(format('複製自「%s」', src.name), 200), public.form_now(), public.form_now()) returning id into v;
  update public.forms set draft_version_id = v where id = f.id returning * into f;
  return public.form_json(f);
end $$;

create or replace function public.forms_set_status(p_id uuid, p_status text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.design'); f public.forms;
begin
  if p_status not in ('active', 'inactive') then perform public.form_error(422, '狀態不正確', 'VALIDATION'); end if;
  select * into f from public.forms where id = p_id for update;
  if not found then perform public.form_error(404, '找不到表單', 'NOT_FOUND'); end if;
  if p_status = 'active' and f.published_version_id is null then perform public.form_error(409, '表單尚未發布任何版本，請先在設計器中發布', 'NOT_PUBLISHED'); end if;
  update public.forms set status = p_status, updated_at = public.form_now(), updated_by = u where id = p_id returning * into f;
  return public.form_json(f);
end $$;

create or replace function public.forms_delete(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform public.form_guard('forms.design');
  select count(*) into n from public.form_records where form_id = p_id;
  if n > 0 then perform public.form_error(409, format('表單已有 %s 筆資料，不能刪除。若不再使用，請改為停用。', n), 'HAS_RECORDS'); end if;
  update public.forms set published_version_id = null, draft_version_id = null where id = p_id;
  delete from public.forms where id = p_id;
  if not found then perform public.form_error(404, '找不到表單', 'NOT_FOUND'); end if;
end $$;

create or replace function public.forms_versions(p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare f public.forms;
begin
  perform public.form_guard('forms.design');
  select * into f from public.forms where id = p_id;
  if not found then perform public.form_error(404, '找不到表單', 'NOT_FOUND'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'versionNo', v.version_no, 'status', v.status, 'note', v.note,
      'createdAt', public.form_ms(v.created_at), 'publishedAt', public.form_ms(v.published_at), 'publishedByName', public.form_user_name(v.published_by),
      'fieldCount', public.form_field_count(v.schema), 'recordCount', (select count(*) from public.form_records r where r.version_id = v.id), 'current', v.id = f.published_version_id)
    order by v.version_no desc nulls first) from public.form_versions v where v.form_id = p_id), '[]'::jsonb);
end $$;

-- ════════════════════════════════════════════════════════════════════
-- RPC：表單設計（草稿、發布、還原）
-- ════════════════════════════════════════════════════════════════════
create or replace function public.forms_get_design(p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare f public.forms; pub public.form_versions; dr public.form_versions;
begin
  perform public.form_guard('forms.design');
  select * into f from public.forms where id = p_id;
  if not found then perform public.form_error(404, '找不到表單', 'NOT_FOUND'); end if;
  select * into pub from public.form_versions where id = f.published_version_id;
  select * into dr from public.form_versions where id = f.draft_version_id;
  return jsonb_build_object(
    'form', public.form_json(f),
    'schema', coalesce(dr.schema, pub.schema),
    'draft', case when dr.id is not null then jsonb_build_object('updatedAt', public.form_ms(dr.updated_at)) end,
    'published', case when pub.id is not null then jsonb_build_object('id', pub.id, 'versionNo', pub.version_no, 'publishedAt', public.form_ms(pub.published_at), 'schema', pub.schema) end,
    'recordAttributeIds', coalesce((select jsonb_agg(distinct k) from public.form_records r, jsonb_object_keys(r.data) k where r.form_id = p_id), '[]'::jsonb)
  );
end $$;

create or replace function public.forms_save_draft(p_id uuid, p_schema jsonb, p_base bigint default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.design'); f public.forms; dr public.form_versions; problem text; t timestamptz := public.form_now();
begin
  select * into f from public.forms where id = p_id for update;
  if not found then perform public.form_error(404, '找不到表單', 'NOT_FOUND'); end if;
  if char_length(p_schema::text) > 500000 then perform public.form_error(413, '版面太大', 'TOO_LARGE'); end if;
  problem := public.form_schema_check(p_schema);
  if problem is not null then perform public.form_error(422, problem, 'VALIDATION'); end if;
  select * into dr from public.form_versions where id = f.draft_version_id;
  if dr.id is not null and p_base is not null and public.form_ms(dr.updated_at) <> p_base then
    perform public.form_error(409, '其他人剛修改了這張表單的草稿，請重新整理後再編輯', 'CONFLICT');
  end if;
  if dr.id is null then
    insert into public.form_versions (form_id, status, schema, created_at, updated_at) values (p_id, 'draft', p_schema, t, t) returning * into dr;
    update public.forms set draft_version_id = dr.id where id = p_id;
  else
    update public.form_versions set schema = p_schema, updated_at = t where id = dr.id;
  end if;
  update public.forms set updated_at = t, updated_by = u where id = p_id;
  return jsonb_build_object('updatedAt', public.form_ms(t));
end $$;

create or replace function public.forms_discard_draft(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.design'); f public.forms;
begin
  select * into f from public.forms where id = p_id for update;
  if not found then perform public.form_error(404, '找不到表單', 'NOT_FOUND'); end if;
  if f.published_version_id is null then perform public.form_error(409, '表單還沒有發布過的版本，無法捨棄草稿', 'NOT_PUBLISHED'); end if;
  update public.forms set draft_version_id = null, updated_at = public.form_now(), updated_by = u where id = p_id;
  delete from public.form_versions where id = f.draft_version_id;
end $$;

-- 發布：草稿成為新版本（之後不再變動）；第一次發布的表單同時啟用
create or replace function public.forms_publish(p_id uuid, p_note text default '') returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.design'); f public.forms; dr public.form_versions; problems text[]; problem text; no int; t timestamptz := public.form_now();
begin
  select * into f from public.forms where id = p_id for update;
  if not found then perform public.form_error(404, '找不到表單', 'NOT_FOUND'); end if;
  select * into dr from public.form_versions where id = f.draft_version_id;
  if dr.id is null then perform public.form_error(409, '沒有需要發布的變更', 'NO_DRAFT'); end if;
  problem := public.form_schema_check(dr.schema);
  if problem is not null then perform public.form_error(422, problem, 'VALIDATION'); end if;
  problems := public.form_publish_problems(dr.schema);
  if cardinality(problems) > 0 then perform public.form_error(422, problems[1], 'VALIDATION', jsonb_build_object('problems', to_jsonb(problems))); end if;
  select coalesce(max(version_no), 0) + 1 into no from public.form_versions where form_id = p_id;
  update public.form_versions set version_no = no, status = 'published', published_at = t, published_by = u, note = left(btrim(coalesce(p_note, '')), 200), updated_at = t where id = dr.id;
  update public.forms set published_version_id = dr.id, draft_version_id = null, status = case when status = 'draft' then 'active' else status end, updated_at = t, updated_by = u
  where id = p_id returning * into f;
  return public.form_json(f);
end $$;

-- 以舊版本內容建立草稿（覆蓋目前草稿）；已刪除的屬性從版面移除
create or replace function public.forms_restore_version(p_id uuid, p_version uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.design'); f public.forms; v public.form_versions; sch jsonb; t timestamptz := public.form_now();
begin
  select * into f from public.forms where id = p_id for update;
  select * into v from public.form_versions where id = p_version and form_id = p_id and status = 'published';
  if f.id is null or v.id is null then perform public.form_error(404, '找不到版本', 'NOT_FOUND'); end if;
  select jsonb_set(v.schema, '{sections}', coalesce((select jsonb_agg(s || jsonb_build_object('items', coalesce((
      select jsonb_agg(it order by io) from jsonb_array_elements(s->'items') with ordinality x(it, io)
      where it->>'kind' <> 'field' or exists (select 1 from public.form_attributes a where a.id::text = it->>'attributeId')), '[]'::jsonb)) order by so)
    from jsonb_array_elements(v.schema->'sections') with ordinality y(s, so)), '[]'::jsonb)) into sch;
  if f.draft_version_id is null then
    insert into public.form_versions (form_id, status, schema, note, created_at, updated_at) values (p_id, 'draft', sch, format('由 v%s 還原', v.version_no), t, t) returning id into f.draft_version_id;
    update public.forms set draft_version_id = f.draft_version_id where id = p_id;
  else
    update public.form_versions set schema = sch, note = format('由 v%s 還原', v.version_no), updated_at = t where id = f.draft_version_id;
  end if;
  update public.forms set updated_at = t, updated_by = u where id = p_id;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- RPC：屬性
-- ════════════════════════════════════════════════════════════════════
create or replace function public.form_attrs_list() returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.form_guard('forms.design');
  return coalesce((select jsonb_agg(public.form_attr_json(a) order by a.updated_at desc) from public.form_attributes a), '[]'::jsonb);
end $$;

create or replace function public.form_attr_usage(p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.form_guard('forms.design');
  if not exists (select 1 from public.form_attributes where id = p_id) then perform public.form_error(404, '找不到屬性', 'NOT_FOUND'); end if;
  return public.form_attr_usage_json(p_id);
end $$;

create or replace function public.form_attr_save(p_attr jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.design'); prev public.form_attributes; a public.form_attributes;
begin
  if p_attr ? 'id' and p_attr->>'id' is not null then
    select * into prev from public.form_attributes where id::text = p_attr->>'id' for update;
    if not found then perform public.form_error(404, '找不到屬性', 'NOT_FOUND'); end if;
  end if;
  perform public.form_attr_check(p_attr, prev);
  if prev.id is not null then
    update public.form_attributes set code = p_attr->>'code', name = btrim(p_attr->>'name'), type = p_attr->>'type', description = left(btrim(coalesce(p_attr->>'description', '')), 200),
      config = public.form_attr_clean_config(p_attr), updated_at = public.form_now(), updated_by = u
    where id = prev.id returning * into a;
  else
    insert into public.form_attributes (code, name, type, description, config, updated_by, created_at, updated_at)
    values (p_attr->>'code', btrim(p_attr->>'name'), p_attr->>'type', left(btrim(coalesce(p_attr->>'description', '')), 200), public.form_attr_clean_config(p_attr), u, public.form_now(), public.form_now())
    returning * into a;
  end if;
  return public.form_attr_json(a);
end $$;

create or replace function public.form_attr_duplicate(p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.design'); src public.form_attributes; a public.form_attributes; c text; n int := 2;
begin
  select * into src from public.form_attributes where id = p_id;
  if not found then perform public.form_error(404, '找不到屬性', 'NOT_FOUND'); end if;
  c := left(src.code || '_copy', 40);
  while exists (select 1 from public.form_attributes where code = c) loop c := left(src.code || '_copy' || n, 40); n := n + 1; end loop;
  insert into public.form_attributes (code, name, type, description, config, status, updated_by, created_at, updated_at)
  values (c, left(src.name || '（副本）', 40), src.type, src.description, src.config, 'active', u, public.form_now(), public.form_now()) returning * into a;
  return public.form_attr_json(a);
end $$;

create or replace function public.form_attr_set_status(p_id uuid, p_status text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.design'); a public.form_attributes;
begin
  if p_status not in ('active', 'inactive') then perform public.form_error(422, '狀態不正確', 'VALIDATION'); end if;
  update public.form_attributes set status = p_status, updated_at = public.form_now(), updated_by = u where id = p_id returning * into a;
  if not found then perform public.form_error(404, '找不到屬性', 'NOT_FOUND'); end if;
  return public.form_attr_json(a);
end $$;

-- 安全刪除：被表單目前的版面引用、被子表格使用、或已有資料時一律阻止
create or replace function public.form_attr_delete(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare a public.form_attributes; usage jsonb; why text[] := '{}';
begin
  perform public.form_guard('forms.design');
  select * into a from public.form_attributes where id = p_id for update;
  if not found then perform public.form_error(404, '找不到屬性', 'NOT_FOUND'); end if;
  usage := public.form_attr_usage_json(p_id);
  if jsonb_array_length(usage->'forms') > 0 then why := why || format('被 %s 張表單使用', jsonb_array_length(usage->'forms')); end if;
  if jsonb_array_length(usage->'subtables') > 0 then why := why || format('是 %s 個子表格的欄位', jsonb_array_length(usage->'subtables')); end if;
  if (usage->>'recordCount')::int > 0 then why := why || format('有 %s 筆資料保存了此欄位的值', usage->>'recordCount'); end if;
  if cardinality(why) > 0 then
    perform public.form_error(409, format('「%s」%s，不能刪除。可改為停用。', a.name, array_to_string(why, '、')), 'IN_USE', jsonb_build_object('usage', usage));
  end if;
  -- 只剩歷史版本引用：解除引用後刪除（舊版本還原時會略過已刪除的屬性）
  delete from public.form_version_fields where attribute_id = p_id;
  delete from public.form_attributes where id = p_id;
end $$;

-- ════════════════════════════════════════════════════════════════════
-- 表單資料：搜尋、篩選、排序（同 records.js）
-- ════════════════════════════════════════════════════════════════════
create or replace function public.form_num_text(n numeric, d int) returns text language sql immutable set search_path = '' as $$
  select case when d > 0 then to_char(n, 'FM999,999,999,999,990.' || repeat('0', d)) else to_char(round(n), 'FM999,999,999,999,990') end
$$;

-- 欄位值的顯示文字
create or replace function public.form_value_text(a public.form_attributes, v jsonb) returns text
language plpgsql stable security definer set search_path = '' as $$
declare t text := v #>> '{}'; d int := coalesce((a.config#>>'{validation,decimals}')::int, 0); out text; ca public.form_attributes;
begin
  if a.id is null or public.form_is_empty(v) then return ''; end if;
  case a.type
    when 'radio', 'select' then return coalesce((select o->>'label' from jsonb_array_elements(coalesce(a.config->'options', '[]'::jsonb)) o where o->'value' = v limit 1), t);
    when 'checkbox' then
      return (select string_agg(coalesce((select o->>'label' from jsonb_array_elements(coalesce(a.config->'options', '[]'::jsonb)) o where o->'value' = x limit 1), x #>> '{}'), '、' order by i)
              from jsonb_array_elements(case when jsonb_typeof(v) = 'array' then v else jsonb_build_array(v) end) with ordinality y(x, i));
    when 'number' then return case when jsonb_typeof(v) = 'number' then public.form_num_text(t::numeric, d) else t end;
    when 'currency' then return coalesce(a.config#>>'{validation,currency}', 'TWD') || ' ' || case when jsonb_typeof(v) = 'number' then public.form_num_text(t::numeric, d) else t end;
    when 'file', 'image' then return (select string_agg(x->>'name', '、') from jsonb_array_elements(v) x);
    when 'subtable' then
      select * into ca from public.form_attributes where id::text = a.config#>>'{columns,0,attributeId}';
      out := jsonb_array_length(v) || ' 列';
      if ca.id is not null then
        out := out || '：' || coalesce((select string_agg(public.form_value_text(ca, r->(ca.id::text)), '、') from (select r from jsonb_array_elements(v) with ordinality z(r, i) order by i limit 3) q where not public.form_is_empty(r->(ca.id::text))), '')
          || case when jsonb_array_length(v) > 3 then '…' else '' end;
      end if;
      return out;
    else return t;
  end case;
end $$;

-- 搜尋用文字：所有欄位（含子表格每一列）與建立者、更新者
create or replace function public.form_record_text(r public.form_records) returns text language sql stable security definer set search_path = '' as $$
  select lower(concat_ws(' ', public.form_user_name(r.created_by), public.form_user_name(r.updated_by),
    (select string_agg(public.form_value_text(a, e.value), ' ') from jsonb_each(r.data) e join public.form_attributes a on a.id::text = e.key),
    (select string_agg(public.form_value_text(a, x.value), ' ') from jsonb_each(r.data) e, jsonb_array_elements(case when jsonb_typeof(e.value) = 'array' then e.value else '[]'::jsonb end) row,
       jsonb_each(case when jsonb_typeof(row) = 'object' then row else '{}'::jsonb end) x join public.form_attributes a on a.id::text = x.key)))
$$;

-- 系統欄位的值
create or replace function public.form_system_value(r public.form_records, p_key text) returns jsonb language sql stable security definer set search_path = '' as $$
  select case p_key
    when '_createdAt' then to_jsonb(to_char(r.created_at at time zone 'Asia/Taipei', 'YYYY-MM-DD'))
    when '_updatedAt' then to_jsonb(to_char(r.updated_at at time zone 'Asia/Taipei', 'YYYY-MM-DD'))
    when '_createdBy' then to_jsonb(public.form_user_name(r.created_by))
    when '_updatedBy' then to_jsonb(public.form_user_name(r.updated_by))
    when '_version' then (select to_jsonb(version_no) from public.form_versions where id = r.version_id)
  end
$$;

-- 單一篩選條件 { key, op, value }
create or replace function public.form_filter_match(r public.form_records, f jsonb) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare k text := f->>'key'; op text := f->>'op'; want jsonb := f->'value'; a public.form_attributes; v jsonb; typ text; txt text; w text := coalesce(f->'value' #>> '{}', '');
begin
  if k like '\_%' then
    v := public.form_system_value(r, k);
    typ := case k when '_createdAt' then 'datetime' when '_updatedAt' then 'datetime' when '_version' then 'version' else 'user' end;
    txt := v #>> '{}';
  else
    select * into a from public.form_attributes where id::text = k;
    if not found then return true; end if;
    v := r.data->k; typ := a.type; txt := public.form_value_text(a, v);
  end if;
  if op = 'filled' then return not public.form_is_empty(v); end if;
  if op = 'empty' then return public.form_is_empty(v); end if;
  if public.form_is_empty(v) then return op in ('neq', 'ncontains'); end if;
  if op = 'in' then
    return case when jsonb_typeof(v) = 'array' then exists (select 1 from jsonb_array_elements(case when jsonb_typeof(want) = 'array' then want else jsonb_build_array(want) end) x where v @> jsonb_build_array(x))
                else (case when jsonb_typeof(want) = 'array' then want else jsonb_build_array(want) end) @> jsonb_build_array(v) end;
  end if;
  if typ = 'checkbox' and op = 'contains' then return v @> jsonb_build_array(want); end if;
  if typ in ('number', 'currency', 'version') then
    begin
      return case op when 'eq' then (v #>> '{}')::numeric = w::numeric when 'neq' then (v #>> '{}')::numeric <> w::numeric
        when 'gt' then (v #>> '{}')::numeric > w::numeric when 'gte' then (v #>> '{}')::numeric >= w::numeric
        when 'lt' then (v #>> '{}')::numeric < w::numeric when 'lte' then (v #>> '{}')::numeric <= w::numeric else true end;
    exception when others then return false; end;
  end if;
  case op
    when 'contains' then return position(lower(w) in lower(coalesce(txt, ''))) > 0;
    when 'ncontains' then return position(lower(w) in lower(coalesce(txt, ''))) = 0;
    when 'eq' then return (v #>> '{}') = w or txt = w;
    when 'neq' then return (v #>> '{}') <> w and txt <> w;
    when 'gt' then return (v #>> '{}') > w;
    when 'gte' then return (v #>> '{}') >= w;
    when 'lt' then return (v #>> '{}') < w;
    when 'lte' then return (v #>> '{}') <= w;
    else return true;
  end case;
end $$;

create or replace function public.form_sort_num(r public.form_records, p_key text) returns numeric language plpgsql stable security definer set search_path = '' as $$
declare a public.form_attributes; v jsonb;
begin
  if p_key = '_createdAt' then return extract(epoch from r.created_at); end if;
  if p_key = '_updatedAt' then return extract(epoch from r.updated_at); end if;
  if p_key = '_version' then return (select version_no from public.form_versions where id = r.version_id); end if;
  if p_key like '\_%' then return null; end if;
  select * into a from public.form_attributes where id::text = p_key;
  v := r.data->p_key;
  if not found or public.form_is_empty(v) then return null; end if;
  if a.type in ('number', 'currency') and jsonb_typeof(v) = 'number' then return (v #>> '{}')::numeric; end if;
  if a.type in ('radio', 'select') then return (select i - 1 from jsonb_array_elements(coalesce(a.config->'options', '[]'::jsonb)) with ordinality o(x, i) where x->'value' = v limit 1); end if;
  if a.type in ('checkbox', 'file', 'image', 'subtable') and jsonb_typeof(v) = 'array' then return jsonb_array_length(v); end if;
  return null;
end $$;
create or replace function public.form_sort_text(r public.form_records, p_key text) returns text language sql stable security definer set search_path = '' as $$
  select case when p_key in ('_createdBy', '_updatedBy') then public.form_system_value(r, p_key) #>> '{}'
              when p_key like '\_%' then null
              when jsonb_typeof(r.data->p_key) = 'string' then nullif(r.data->>p_key, '') end
$$;

-- ════════════════════════════════════════════════════════════════════
-- RPC：表單資料
-- ════════════════════════════════════════════════════════════════════
create or replace function public.form_records_forms() returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.form_guard('forms.data_view');
  return coalesce((select jsonb_agg(public.form_json(f) order by f.name) from public.forms f where f.published_version_id is not null), '[]'::jsonb);
end $$;

create or replace function public.form_records_context(p_form uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.data_view'); f public.forms; pub public.form_versions; ids uuid[];
begin
  select * into f from public.forms where id = p_form;
  if not found then perform public.form_error(404, '找不到表單', 'NOT_FOUND'); end if;
  select * into pub from public.form_versions where id = f.published_version_id;
  if pub.id is null then perform public.form_error(409, '表單尚未發布，還沒有資料頁', 'NOT_PUBLISHED'); end if;
  -- 版面欄位、資料中出現過的欄位（已從版面移除），以及子表格欄位
  select array_agg(distinct x) into ids from (
    select unnest(public.form_layout_ids(pub.schema)) x
    union select k::uuid from public.form_records r, jsonb_object_keys(r.data) k where r.form_id = p_form and k ~ '^[0-9a-fA-F-]{36}$'
  ) t;
  ids := coalesce(ids, '{}') || coalesce((select array_agg((c->>'attributeId')::uuid) from public.form_attributes a, jsonb_array_elements(coalesce(a.config->'columns', '[]'::jsonb)) c where a.id = any(ids) and a.type = 'subtable'), '{}');
  return jsonb_build_object(
    'form', public.form_json(f), 'schema', pub.schema,
    'attributes', coalesce((select jsonb_agg(public.form_attr_json(a, false)) from public.form_attributes a where a.id = any(ids)), '[]'::jsonb),
    'versions', coalesce((select jsonb_object_agg(v.id, v.version_no) from public.form_versions v where v.form_id = p_form and v.version_no is not null), '{}'::jsonb),
    'canEdit', public.has_perm('forms.data_edit'), 'canDesign', public.has_perm('forms.design'),
    'view', coalesce((select view from public.form_list_prefs where user_id = u and form_id = p_form), f.list_config),
    'defaultView', f.list_config
  );
end $$;

create or replace function public.form_records_list(p_form uuid, p_q text default '', p_filters jsonb default '[]'::jsonb, p_sort jsonb default null, p_page int default 0, p_size int default 20)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare words text[]; sk text := coalesce(p_sort->>'key', '_createdAt'); asc_ boolean := coalesce(p_sort->>'dir', 'desc') = 'asc'; total int; rows jsonb; flt jsonb;
begin
  perform public.form_guard('forms.data_view');
  if not exists (select 1 from public.forms where id = p_form) then perform public.form_error(404, '找不到表單', 'NOT_FOUND'); end if;
  p_size := least(greatest(coalesce(p_size, 20), 1), 200); p_page := greatest(coalesce(p_page, 0), 0);
  words := array_remove(regexp_split_to_array(lower(btrim(coalesce(p_q, ''))), '\s+'), '');
  -- 只保留完整的條件（有值，或不需要值的有填寫／未填寫）
  select coalesce(jsonb_agg(x), '[]'::jsonb) into flt from jsonb_array_elements(case when jsonb_typeof(p_filters) = 'array' then p_filters else '[]'::jsonb end) x
  where coalesce(x->>'key', '') <> '' and (x->>'op' in ('filled', 'empty') or not public.form_is_empty(x->'value'));
  with m as (
    select r, public.form_sort_num(r, sk) n, public.form_sort_text(r, sk) t from public.form_records r
    where r.form_id = p_form
      and (cardinality(words) = 0 or (select bool_and(position(w in public.form_record_text(r)) > 0) from unnest(words) w))
      and not exists (select 1 from jsonb_array_elements(flt) f where not public.form_filter_match(r, f))
  )
  select count(*)::int,
    coalesce((select jsonb_agg(public.form_record_json(q.r)) from (
      select m2.r from m m2
      order by case when asc_ then m2.n end asc nulls last, case when not asc_ then m2.n end desc nulls last,
               case when asc_ then m2.t end asc nulls last, case when not asc_ then m2.t end desc nulls last, (m2.r).created_at desc
      offset p_page * p_size limit p_size) q), '[]'::jsonb)
  into total, rows from m;
  return jsonb_build_object('total', total, 'rows', rows);
end $$;

create or replace function public.form_record_get(p_form uuid, p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.form_records;
begin
  perform public.form_guard('forms.data_view');
  select * into r from public.form_records where id = p_id and form_id = p_form;
  if not found then perform public.form_error(404, '找不到這筆資料，可能已被刪除', 'NOT_FOUND'); end if;
  return public.form_record_json(r) || jsonb_build_object('seq', (select count(*) from public.form_records x where x.form_id = p_form and (x.created_at, x.id) <= (r.created_at, r.id)));
end $$;

-- 檔案：只能引用這張表單資料夾內、已上傳到 form-files 的檔案；大小以儲存空間的實際大小為準
create or replace function public.form_resolve_files(p_form uuid, p_schema jsonb, p_data jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare out jsonb := p_data; a public.form_attributes; items jsonb; f jsonb; obj record; vis jsonb := public.form_visibility(p_schema, p_data);
begin
  for a in select * from public.form_attributes where id = any(public.form_layout_ids(p_schema)) and type in ('file', 'image') loop
    -- 被條件隱藏的欄位不檢查（儲存時會清空）
    if jsonb_typeof(p_data->(a.id::text)) is distinct from 'array' or vis->>(a.id::text) = 'false' then continue; end if;
    items := '[]'::jsonb;
    for f in select * from jsonb_array_elements(p_data->(a.id::text)) loop
      if jsonb_typeof(f) <> 'object' or coalesce(f->>'path', '') = '' or split_part(f->>'path', '/', 1) <> p_form::text then
        perform public.form_error(422, '檔案尚未上傳完成，請重新選擇檔案', 'VALIDATION', jsonb_build_object('fieldErrors', jsonb_build_object(a.id::text, '檔案尚未上傳完成')));
      end if;
      select o.metadata into obj from storage.objects o where o.bucket_id = 'form-files' and o.name = f->>'path';
      if not found then
        perform public.form_error(422, format('找不到檔案「%s」，請重新上傳', f->>'name'), 'VALIDATION', jsonb_build_object('fieldErrors', jsonb_build_object(a.id::text, '找不到檔案，請重新上傳')));
      end if;
      items := items || jsonb_build_array(f || jsonb_build_object('size', coalesce((obj.metadata->>'size')::bigint, (f->>'size')::bigint, 0),
        'type', coalesce(nullif(obj.metadata->>'mimetype', ''), f->>'type', '')));
    end loop;
    out := out || jsonb_build_object(a.id::text, items);
  end loop;
  return out;
end $$;

create or replace function public.form_file_paths(p_data jsonb) returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct x->>'path'), '{}') from jsonb_each(coalesce(p_data, '{}'::jsonb)) e,
    jsonb_array_elements(case when jsonb_typeof(e.value) = 'array' then e.value else '[]'::jsonb end) x
  where jsonb_typeof(x) = 'object' and x ? 'path' and x ? 'size'
$$;

-- 驗證並整理資料（後端驗證；規則同前端）
create or replace function public.form_prepare_data(p_form uuid, p_schema jsonb, p_data jsonb, p_prev jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare d jsonb; res jsonb;
begin
  if jsonb_typeof(p_data) is distinct from 'object' then perform public.form_error(422, '資料格式不正確', 'VALIDATION'); end if;
  if char_length(p_data::text) > 1000000 then perform public.form_error(413, '資料太大', 'TOO_LARGE'); end if;
  d := public.form_resolve_files(p_form, p_schema, p_data);
  res := public.form_validate(p_schema, d);
  if res->'errors' <> '{}'::jsonb then
    perform public.form_error(422, format('有 %s 個欄位需要修正', (select count(*) from jsonb_object_keys(res->'errors'))), 'VALIDATION', jsonb_build_object('fieldErrors', res->'errors'));
  end if;
  return public.form_clean_data(p_schema, d, p_prev, res->'visible');
end $$;

create or replace function public.form_record_create(p_form uuid, p_data jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.data_edit'); f public.forms; pub public.form_versions; r public.form_records; t timestamptz := public.form_now();
begin
  perform public.form_guard('forms.data_view');
  select * into f from public.forms where id = p_form;
  if not found then perform public.form_error(404, '找不到表單', 'NOT_FOUND'); end if;
  if f.status <> 'active' then perform public.form_error(409, '表單已停用，不能新增資料', 'FORM_INACTIVE'); end if;
  select * into pub from public.form_versions where id = f.published_version_id;
  insert into public.form_records (form_id, version_id, data, created_by, created_at, updated_by, updated_at)
  values (p_form, pub.id, public.form_prepare_data(p_form, pub.schema, p_data, '{}'::jsonb), u, t, u, t) returning * into r;
  return public.form_record_json(r);
end $$;

-- 修改：只更新目前版面中的欄位；已從版面移除的欄位保留原值。回傳 removedFiles 讓前端刪除不再使用的檔案
create or replace function public.form_record_update(p_form uuid, p_id uuid, p_data jsonb, p_base bigint default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.data_edit'); f public.forms; pub public.form_versions; r public.form_records; prev jsonb;
begin
  perform public.form_guard('forms.data_view');
  select * into f from public.forms where id = p_form;
  select * into r from public.form_records where id = p_id and form_id = p_form for update;
  if f.id is null or r.id is null then perform public.form_error(404, '找不到這筆資料，可能已被刪除', 'NOT_FOUND'); end if;
  if p_base is not null and public.form_ms(r.updated_at) <> p_base then
    perform public.form_error(409, format('%s剛修改了這筆資料，請重新整理後再編輯', coalesce(public.form_user_name(r.updated_by), '其他人')), 'CONFLICT');
  end if;
  select * into pub from public.form_versions where id = f.published_version_id;
  prev := r.data;
  update public.form_records set data = public.form_prepare_data(p_form, pub.schema, p_data, prev), version_id = pub.id, updated_by = u, updated_at = public.form_now()
  where id = p_id returning * into r;
  return public.form_record_json(r) || jsonb_build_object('removedFiles', to_jsonb(array(select unnest(public.form_file_paths(prev)) except select unnest(public.form_file_paths(r.data)))));
end $$;

create or replace function public.form_record_delete(p_form uuid, p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.form_records;
begin
  perform public.form_guard('forms.data_view');
  perform public.form_guard('forms.data_edit');
  delete from public.form_records where id = p_id and form_id = p_form returning * into r;
  if not found then perform public.form_error(404, '找不到這筆資料', 'NOT_FOUND'); end if;
  return jsonb_build_object('removedFiles', to_jsonb(public.form_file_paths(r.data)));
end $$;

-- 列表檢視：存成自己的設定；有表單設計權限可設為所有人的預設
create or replace function public.form_records_save_view(p_form uuid, p_view jsonb, p_default boolean default false) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := public.form_guard('forms.data_view'); v jsonb;
begin
  if not exists (select 1 from public.forms where id = p_form) then perform public.form_error(404, '找不到表單', 'NOT_FOUND'); end if;
  if p_view is not null and jsonb_typeof(p_view) = 'object' then
    if char_length(p_view::text) > 20000 then perform public.form_error(413, '檢視設定太大', 'TOO_LARGE'); end if;
    v := jsonb_build_object('columns', coalesce(p_view->'columns', '[]'::jsonb), 'sort', p_view->'sort', 'filters', coalesce(p_view->'filters', '[]'::jsonb));
  end if;
  if p_default then
    if not public.has_perm('forms.design') then perform public.form_error(403, '需要「表單設計」權限才能設定所有人的預設檢視', 'FORBIDDEN'); end if;
    update public.forms set list_config = v where id = p_form;
    delete from public.form_list_prefs where user_id = u and form_id = p_form;
  elsif v is null then
    delete from public.form_list_prefs where user_id = u and form_id = p_form;
  else
    insert into public.form_list_prefs (user_id, form_id, view) values (u, p_form, v)
    on conflict (user_id, form_id) do update set view = excluded.view;
  end if;
end $$;

-- ── 檔案儲存（私有 bucket；路徑 {form_id}/{uuid}-{檔名}） ──────────────
insert into storage.buckets (id, name, public, file_size_limit)
values ('form-files', 'form-files', false, 20971520)
on conflict (id) do nothing;

-- 上傳路徑的第一層必須是存在的表單 ID
create or replace function public.form_storage_folder_ok(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.forms f where f.id::text = (storage.foldername(p_name))[1])
$$;
create policy "表單資料：可編輯者上傳檔案" on storage.objects for insert to authenticated
  with check (bucket_id = 'form-files' and (select public.has_perm('forms.data_edit')) and public.form_storage_folder_ok(name));
create policy "表單資料：可檢視者讀取檔案" on storage.objects for select to authenticated
  using (bucket_id = 'form-files' and (select public.has_perm('forms.data_view')));
create policy "表單資料：可編輯者刪除檔案" on storage.objects for delete to authenticated
  using (bucket_id = 'form-files' and (select public.has_perm('forms.data_edit')));

-- ── 函式權限：只開放 RPC 給登入使用者 ───────────────────────────────
do $$
declare fn text;
begin
  for fn in
    select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like 'form\_%' or p.proname like 'forms\_%')
  loop
    execute format('revoke all on function %s from public, anon', fn);
  end loop;
end $$;
grant execute on function
  public.forms_tabs(), public.forms_save_tab(uuid, text), public.forms_reorder_tabs(uuid[]), public.forms_delete_tab(uuid),
  public.forms_list(), public.forms_create(uuid, text, text, text), public.forms_update(uuid, jsonb), public.forms_duplicate(uuid, text, text, uuid),
  public.forms_set_status(uuid, text), public.forms_delete(uuid), public.forms_versions(uuid),
  public.forms_get_design(uuid), public.forms_save_draft(uuid, jsonb, bigint), public.forms_discard_draft(uuid), public.forms_publish(uuid, text), public.forms_restore_version(uuid, uuid),
  public.form_attrs_list(), public.form_attr_usage(uuid), public.form_attr_save(jsonb), public.form_attr_duplicate(uuid), public.form_attr_set_status(uuid, text), public.form_attr_delete(uuid),
  public.form_records_forms(), public.form_records_context(uuid), public.form_records_list(uuid, text, jsonb, jsonb, int, int), public.form_record_get(uuid, uuid),
  public.form_storage_folder_ok(text), public.form_record_create(uuid, jsonb), public.form_record_update(uuid, uuid, jsonb, bigint), public.form_record_delete(uuid, uuid), public.form_records_save_view(uuid, jsonb, boolean)
to authenticated;
