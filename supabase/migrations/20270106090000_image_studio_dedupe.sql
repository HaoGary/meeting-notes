-- AI 圖像工作室：圖片去重（Image Deduplication）
-- - 不新增資料表；RLS 不變（登入者仍只能讀自己的紀錄；寫入只由 Edge Function image-studio 以服務金鑰處理）
-- - image_studio_images 一筆＝一個版本（各自保存提示詞、模型、參數）；多個版本可引用同一個 Storage 檔案
-- - 新檔案路徑：<使用者ID>/h/<sha256>.<副檔名>，由內容決定；Storage 的（bucket, 路徑）唯一約束保證同時上傳也只有一份
-- - 既有檔案、既有紀錄都不搬移、不刪除；舊紀錄的 sha256 由 Edge Function 的 storage_report 補算
-- 可重複執行

-- 1. 內容雜湊（伺服器計算的 SHA-256，64 位小寫十六進位）
alter table public.image_studio_images add column if not exists sha256 text;
alter table public.image_studio_images drop constraint if exists image_studio_images_sha256_check;
alter table public.image_studio_images add constraint image_studio_images_sha256_check check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$');

-- 2. 多個版本可共用同一檔案：移除 storage_path 唯一約束，改為一般索引（計算引用數、刪檔前檢查）
alter table public.image_studio_images drop constraint if exists image_studio_images_storage_path_key;
create index if not exists image_studio_images_path_idx on public.image_studio_images (storage_path);

-- 3. 依（使用者, 雜湊）找既有檔案：去重範圍以使用者為單位，不跨帳號
create index if not exists image_studio_images_user_sha_idx on public.image_studio_images (user_id, sha256) where sha256 is not null;

-- 4. 同一次請求只存一次（取代原本 storage_path 唯一約束防止重複存檔的作用：例如兩次狀態查詢同時完成）
--    以使用紀錄＋類型＋系列序號／層序為唯一；現有資料無重複（已查證）
create unique index if not exists image_studio_images_usage_item_key on public.image_studio_images
  (usage_id, kind, coalesce(series_index, 0), coalesce(layer_index, 0)) where usage_id is not null;

-- 5. 孤立檔案檢查：bucket image-studio 中沒有任何紀錄引用、且建立超過 p_min_age_hours 小時的檔案
--    只開放服務金鑰（Edge Function）呼叫；清除前 Edge Function 會再次確認引用關係，且只自動清除新機制（/h/）的檔案
create or replace function public.image_studio_orphans(p_limit int default 100, p_min_age_hours int default 24)
returns table (name text, bytes bigint, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select o.name, (o.metadata->>'size')::bigint, o.created_at
  from storage.objects o
  where o.bucket_id = 'image-studio'
    and o.created_at < now() - make_interval(hours => greatest(0, coalesce(p_min_age_hours, 24)))
    and not exists (select 1 from public.image_studio_images i where i.storage_path = o.name)
  order by o.created_at
  limit greatest(1, least(coalesce(p_limit, 100), 1000));
$$;
revoke all on function public.image_studio_orphans(int, int) from public, anon, authenticated;
grant execute on function public.image_studio_orphans(int, int) to service_role;

notify pgrst, 'reload schema';
