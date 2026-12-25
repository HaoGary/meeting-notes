-- 移除「從瀏覽器擷取」（書籤小工具）的資料庫函式：前端已不再呼叫
-- - 只刪除 20261228090000_browser_capture.sql 建立的 3 個函式；其他函式都沒有引用它們（已查 pg_proc 確認）
-- - 不刪資料：已擷取的頁面（ca_pages 中 meta.capture = 'browser'）保留，分析照常使用
drop function if exists public.ca_add_browser_page(uuid, jsonb);
drop function if exists public.ca_clean_list(jsonb, int, int);
drop function if exists public.ca_clean_text(text, int);
