-- AI 圖像工作室：排程補查未完成的生成請求
-- 問題：使用者送出生圖後關閉頁面，結果要等有人再開圖像工作室或平台費用頁才會補查；
--       7 天內都沒人開，AI 點數的預扣會被自動退回，但 Higgsfield 已經收費，平台吸收這筆費用，圖片也不會存進生成紀錄
-- 做法：pg_cron 每 10 分鐘檢查一次，有送出超過 2 分鐘仍未完成的請求才呼叫 Edge Function image-studio（action: reconcile），
--       完成的圖片存進生成紀錄並結算點數，失敗、取消的退回點數
-- - 呼叫密鑰自動產生並加密存在 Vault（is_cron_secret），Edge Function 以 is_cron_ok() 比對；密鑰只能執行補查
-- - 需要 pg_cron、pg_net（Notion 文件同步已啟用）；可重複執行
begin;

create extension if not exists pg_cron;
create extension if not exists pg_net;

create index if not exists image_studio_usage_pending_idx on public.image_studio_usage (created_at) where status in ('queued', 'in_progress');

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'is_cron_secret', 'AI 圖像工作室：排程呼叫 image-studio 補查的密鑰')
where not exists (select 1 from vault.secrets where name = 'is_cron_secret');

create or replace function public.is_cron_ok(p_secret text) returns boolean
  language sql stable security definer set search_path = '' as $$
  select coalesce(p_secret, '') <> '' and exists (select 1 from vault.decrypted_secrets where name = 'is_cron_secret' and decrypted_secret = p_secret)
$$;
revoke all on function public.is_cron_ok(text) from public, anon, authenticated;
grant execute on function public.is_cron_ok(text) to service_role;

select cron.unschedule('image-studio-reconcile') where exists (select 1 from cron.job where jobname = 'image-studio-reconcile');
select cron.schedule('image-studio-reconcile', '*/10 * * * *', $cron$
  select net.http_post(
    url := 'https://lvfpljcpyajhkdpzxcde.supabase.co/functions/v1/image-studio',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'X-Cron-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'is_cron_secret')),
    body := '{"action":"reconcile"}'::jsonb, timeout_milliseconds := 10000)
  where exists (select 1 from public.image_studio_usage
                where status in ('queued', 'in_progress') and request_id is not null
                  and created_at < now() - interval '2 minutes' and created_at > now() - interval '7 days');
$cron$);

commit;
