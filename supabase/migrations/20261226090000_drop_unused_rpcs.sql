-- 移除沒有任何地方呼叫的 RPC（效能優化第 4 批，2026/12/22 經確認）
--   ca_request_pdf：報告 PDF 匯出已依需求移除（前端 API、Worker 產生程式都已刪除）
--   mk_request_sync：前端、Worker、Edge Function、排程都沒有呼叫（市場資料仍由 mk_worker_enqueue_due 排程同步）
-- 不改資料表：ca_reports.pdf_path、ca_jobs 的 report_pdf 種類與已產生的 PDF 檔都保留
-- 回滾：supabase/rollback/20261226090000_drop_unused_rpcs.sql
drop function if exists public.ca_request_pdf(uuid, integer);
drop function if exists public.mk_request_sync(text);
