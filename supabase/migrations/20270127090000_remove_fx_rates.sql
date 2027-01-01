-- 移除「匯率資訊」獨立頁的資料庫物件（20270126090000_fx_rates.sql 已執行過；功能改由 Worker 0.58.0 寫入市場數據的 fx:<幣別>）
-- 只刪除該 SQL 建立的物件；mi_series、市場情報其他函式與資料不受影響。可重複執行。
do $$ begin
  perform cron.unschedule(jobname) from cron.job where jobname in ('fx-rates-sync', 'fx-rates-sync-close');
end $$;

drop function if exists public.fx_refresh_check();
drop function if exists public.fx_rates_history(text, integer);
drop function if exists public.fx_rates_latest();
drop function if exists public.fx_status_json();
drop function if exists public.fx_guard();
drop function if exists public.fx_cron_ok(text);

delete from vault.secrets where name = 'fx_cron_secret';
delete from public.app_settings where key = 'fx_bot_sync';
delete from public.mi_series where key like 'bot:%'; -- 舊頁面格式的資料（目前 0 筆）

-- 檢查：應全部為 0
select (select count(*) from cron.job where jobname like 'fx-rates%') as jobs,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'fx\_%') as funcs,
       (select count(*) from vault.secrets where name = 'fx_cron_secret') as secret,
       (select count(*) from public.app_settings where key = 'fx_bot_sync') as setting;
