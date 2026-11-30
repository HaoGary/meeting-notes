-- 本機測試用的最小 Supabase 環境（auth.uid、storage、profiles、權限函式）。只用於 supabase/tests，不要在正式資料庫執行。
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
end $$;
create schema auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated, anon;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, metadata jsonb);
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'),1)-1] $$;
grant usage on schema storage to authenticated;
grant select, insert, delete on storage.objects to authenticated;
create table public.permissions (key text primary key, "group" text not null, label text not null, description text not null default '', sort int not null default 0);
create table public.roles (id text primary key, name text, locked boolean default false);
create table public.role_permissions (role_id text references public.roles(id), permission_key text references public.permissions(key), primary key (role_id, permission_key));
create table public.profiles (id uuid primary key, name text, role_id text not null references public.roles(id), active boolean not null default true, must_change_password boolean not null default false);
insert into public.roles values ('admin','系統管理員',true),('manager','會議管理者',false),('viewer','唯讀',false);
insert into public.profiles values ('00000000-0000-0000-0000-000000000001','Gary','admin',true,false),('00000000-0000-0000-0000-000000000002','怡君','manager',true,false),('00000000-0000-0000-0000-000000000003','小華','viewer',true,false);
create or replace function public.api_error(p_status int, p_message text, p_code text default null) returns void language plpgsql set search_path = '' as $$
begin raise exception using errcode = 'PT' || p_status::text, message = p_message, hint = coalesce(p_code, ''); end $$;
create or replace function public.has_perm(p_key text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p join public.role_permissions rp on rp.role_id = p.role_id where p.id = (select auth.uid()) and p.active and not p.must_change_password and rp.permission_key = p_key) $$;
create or replace function public.is_active_user() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.active and not p.must_change_password) $$;
grant usage on schema public to authenticated;
grant execute on function public.has_perm(text) to authenticated;
