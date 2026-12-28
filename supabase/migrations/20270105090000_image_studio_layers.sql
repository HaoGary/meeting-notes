-- AI 圖像工作室：圖層拆分（Nano Banana 3 layer decomposition）結果存進生成紀錄
-- - image_studio_images.kind 新增 'layer'；layer_index：第幾層（0＝補畫後的背景，1 以上＝前景元素）；source_id 指向原圖
-- - 圖層不列在生成紀錄格子裡，選取原圖時再載入；原圖加星號／刪除時，Edge Function 一併處理它的圖層
-- - 費用：記在 image_studio_usage（provider google、model google/gemini-nano-banana-3/layers），沿用既有的 Google Gemini 自動估算，不需改同步函式

alter table public.image_studio_images drop constraint if exists image_studio_images_kind_check;
alter table public.image_studio_images add constraint image_studio_images_kind_check check (kind in ('generate', 'remove_bg', 'layer'));
alter table public.image_studio_images add column if not exists layer_index int;
alter table public.image_studio_images drop constraint if exists image_studio_images_layer_index_check;
alter table public.image_studio_images add constraint image_studio_images_layer_index_check check (layer_index is null or layer_index between 0 and 9);
create index if not exists image_studio_images_source_idx on public.image_studio_images (source_id) where source_id is not null;
