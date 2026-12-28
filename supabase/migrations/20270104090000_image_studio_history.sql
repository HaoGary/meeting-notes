-- AI 圖像工作室：保存生成紀錄（生成結果＋去背結果），30 天後自動刪除（加星號保留的除外）
-- - image_studio_images：一張圖一筆；登入者只能讀自己的；新增、加星號、刪除只由 Edge Function image-studio（服務金鑰）處理
-- - image_studio_usage 新增 input（提示詞與參數）、mode：Higgsfield 完成時伺服器據此寫入生成紀錄
-- - Storage bucket image-studio：不公開、只收 PNG／JPG／WEBP、單檔 25 MB；前端不直接存取，只拿 Edge Function 產生的簽名網址
-- - 過期清除：Edge Function 在有人使用圖像工作室時順便清除（不在資料庫放排程，避免把服務金鑰存進資料庫）

alter table public.image_studio_usage add column if not exists input jsonb;
alter table public.image_studio_usage add column if not exists mode text;
alter table public.image_studio_usage drop constraint if exists image_studio_usage_mode_check;
alter table public.image_studio_usage add constraint image_studio_usage_mode_check check (mode is null or mode in ('character', 'text'));

create table if not exists public.image_studio_images (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  usage_id uuid references public.image_studio_usage(id) on delete set null,
  kind text not null check (kind in ('generate', 'remove_bg')),
  source_id uuid references public.image_studio_images(id) on delete set null,   -- 去背圖對應的原圖
  provider text not null check (provider in ('higgsfield', 'recraft', 'google')),
  model text not null check (char_length(model) between 1 and 120),
  mode text check (mode is null or mode in ('character', 'text')),
  prompt text check (char_length(prompt) <= 5000),
  params jsonb not null default '{}'::jsonb,                                     -- 解析度、比例等；參考圖只記張數
  storage_path text not null unique check (char_length(storage_path) between 1 and 300),
  mime text not null check (mime in ('image/png', 'image/jpeg', 'image/webp')),
  bytes int check (bytes >= 0),
  series_index int check (series_index between 1 and 10),
  series_total int check (series_total between 1 and 10),
  pinned boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists image_studio_images_user_idx on public.image_studio_images (user_id, created_at desc);
create index if not exists image_studio_images_expire_idx on public.image_studio_images (created_at) where not pinned;

alter table public.image_studio_images enable row level security;
revoke all on public.image_studio_images from anon, authenticated;
grant select on public.image_studio_images to authenticated;
drop policy if exists image_studio_images_select_own on public.image_studio_images;
create policy image_studio_images_select_own on public.image_studio_images for select to authenticated using (user_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('image-studio', 'image-studio', false, 26214400, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
