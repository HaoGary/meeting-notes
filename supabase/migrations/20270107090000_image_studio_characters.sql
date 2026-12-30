-- AI 圖像工作室 第 1 階段：專案（分享單位）、角色庫、特徵鎖定
-- - 專案：擁有者＋成員（編輯者／檢視者）；專案裡的角色成員都能用，角色也可不放專案（只有建立者能用）
-- - 角色：基準圖、參考圖（正面／側面／背面…）、結構化特徵（含色碼）、特徵鎖定、專屬提示詞；圖片只存 image_studio_images 的 ID，檔案仍在 Storage
-- - 讀取：登入者只能讀自己參與的專案、成員與角色；新增、修改、刪除只由 Edge Function image-studio（服務金鑰）處理並檢查權限
-- - 新權限 ai.image_studio「使用 AI 圖像工作室」：系統管理員預設擁有，其他角色在權限管理指派
-- - 使用者上傳的角色圖存成 kind 'reference'、provider 'user'（不列在生成紀錄格子）
-- - 被角色引用的圖片不會被 30 天自動清除，也不能直接刪除（Edge Function 檢查）
-- 前提：已執行 20270106090000_image_studio_dedupe.sql；可重複執行

-- 1. 權限
insert into public.permissions (key, "group", label, description, sort) values
  ('ai.image_studio', 'AI工具', '使用 AI 圖像工作室', '生成圖片、去背、拆圖層、角色庫與專案分享（會產生 AI 費用）', 160)
on conflict (key) do nothing;
insert into public.role_permissions (role_id, permission_key) values ('admin', 'ai.image_studio') on conflict do nothing;

-- 2. 使用者上傳的角色圖
alter table public.image_studio_images drop constraint if exists image_studio_images_kind_check;
alter table public.image_studio_images add constraint image_studio_images_kind_check check (kind in ('generate', 'remove_bg', 'layer', 'reference'));
alter table public.image_studio_images drop constraint if exists image_studio_images_provider_check;
alter table public.image_studio_images add constraint image_studio_images_provider_check check (provider in ('higgsfield', 'recraft', 'google', 'user'));

-- 3. 專案與成員
create table if not exists public.image_studio_projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  description text check (char_length(description) <= 500),
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists image_studio_projects_owner_idx on public.image_studio_projects (owner_id);

create table if not exists public.image_studio_project_members (
  project_id uuid not null references public.image_studio_projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('editor', 'viewer')),
  added_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index if not exists image_studio_project_members_user_idx on public.image_studio_project_members (user_id);

-- 4. 角色
create table if not exists public.image_studio_characters (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.image_studio_projects(id) on delete set null,   -- 刪除專案時角色回到建立者個人
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  category text check (char_length(category) <= 30),
  favorited_by uuid[] not null default '{}',                                          -- 收藏（每人各自）
  base_image_id uuid references public.image_studio_images(id) on delete set null,   -- 基準圖：避免多次生成後偏離原始造型
  ref_ids uuid[] not null default '{}',                                              -- 其他參考圖（設定圖）
  ref_views text[] not null default '{}',                                            -- 與 ref_ids 對應：front／side／back／other
  features jsonb not null default '{}'::jsonb,                                       -- 五官、髮型、比例、輪廓、配色（含色碼）、服裝、配件、材質、畫風
  locks jsonb not null default '{}'::jsonb,                                          -- 各特徵是否鎖定
  prompt text check (char_length(prompt) <= 2000),                                   -- 專屬提示詞
  analysis_sha256 text check (analysis_sha256 is null or analysis_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint image_studio_characters_refs_check check (cardinality(ref_ids) <= 6 and cardinality(ref_views) = cardinality(ref_ids))
);
create index if not exists image_studio_characters_owner_idx on public.image_studio_characters (owner_id);
create index if not exists image_studio_characters_project_idx on public.image_studio_characters (project_id) where project_id is not null;
create index if not exists image_studio_characters_base_idx on public.image_studio_characters (base_image_id) where base_image_id is not null;
create index if not exists image_studio_characters_refs_idx on public.image_studio_characters using gin (ref_ids);

-- 5. 圖片紀錄：用哪個角色生成
alter table public.image_studio_images add column if not exists character_id uuid references public.image_studio_characters(id) on delete set null;
create index if not exists image_studio_images_character_idx on public.image_studio_images (character_id, created_at desc) where character_id is not null;

-- 6. 讀取權限：登入者在專案的身分（owner／editor／viewer，沒有則 null）
create or replace function public.image_studio_project_role(p_project uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.image_studio_projects p where p.id = p_project and p.owner_id = (select auth.uid())) then 'owner'
    else (select m.role from public.image_studio_project_members m where m.project_id = p_project and m.user_id = (select auth.uid()))
  end;
$$;
revoke all on function public.image_studio_project_role(uuid) from public, anon;
grant execute on function public.image_studio_project_role(uuid) to authenticated, service_role;

alter table public.image_studio_projects enable row level security;
alter table public.image_studio_project_members enable row level security;
alter table public.image_studio_characters enable row level security;
revoke all on public.image_studio_projects, public.image_studio_project_members, public.image_studio_characters from anon, authenticated;
grant select on public.image_studio_projects, public.image_studio_project_members, public.image_studio_characters to authenticated;

drop policy if exists image_studio_projects_select on public.image_studio_projects;
create policy image_studio_projects_select on public.image_studio_projects for select to authenticated
  using (public.image_studio_project_role(id) is not null);
drop policy if exists image_studio_project_members_select on public.image_studio_project_members;
create policy image_studio_project_members_select on public.image_studio_project_members for select to authenticated
  using (public.image_studio_project_role(project_id) is not null);
drop policy if exists image_studio_characters_select on public.image_studio_characters;
create policy image_studio_characters_select on public.image_studio_characters for select to authenticated
  using (owner_id = (select auth.uid()) or (project_id is not null and public.image_studio_project_role(project_id) is not null));

notify pgrst, 'reload schema';
