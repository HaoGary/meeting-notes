-- 匯率資訊：臺灣銀行牌告匯率（唯一來源：https://rate.bot.com.tw/xrt/flcsv/0/day 官方 CSV）
-- 架構（沿用既有資源，不新增資料表）：
--   * 資料：mi_series（key = bot:<幣別>，每日一列＝當日最後一次有效牌告；value＝即期賣出，沒有即期時用現金賣出）
--           extra = { cb 現金買入, cs 現金賣出, sb 即期買入, ss 即期賣出, at 掛牌時間（ms，來源有提供時）}；無報價為 null，不填 0
--   * 同步狀態：app_settings（key = fx_bot_sync）
--   * 同步：Edge Function fx-rates；pg_cron 平日 09:00–16:00（台北）每 30 分鐘，以 Vault 密鑰呼叫
--   * 讀取：所有登入者（fx_rates_latest、fx_rates_history）；手動重新整理限「管理市場情報」權限，60 秒內只同步一次
-- 需要 pg_cron、pg_net、supabase_vault（Notion 文件同步已啟用）；可重複執行
begin;

create extension if not exists pg_cron;

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'fx_cron_secret', '匯率資訊：排程呼叫 fx-rates 的密鑰')
where not exists (select 1 from vault.secrets where name = 'fx_cron_secret');

create or replace function public.fx_cron_ok(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p_secret, '') <> '' and exists (select 1 from vault.decrypted_secrets where name = 'fx_cron_secret' and decrypted_secret = p_secret)
$$;

create or replace function public.fx_guard() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_active_user() then perform public.api_error(401, '請先登入', 'LOGIN_REQUIRED'); end if;
  return auth.uid();
end $$;

create or replace function public.fx_status_json() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select value from public.app_settings where key = 'fx_bot_sync'), '{}'::jsonb) - 'noData'
    || jsonb_build_object('canRefresh', public.has_perm('market.manage'))
$$;

-- 最新牌告：每個幣別最新一天與前一個有資料的日子（前一營業日），漲跌由前端以程式計算
create or replace function public.fx_rates_latest() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.fx_guard();
  return jsonb_build_object(
    'rates', coalesce((select jsonb_agg(jsonb_build_object('code', substr(l.key, 5), 'date', to_char(l.date, 'YYYY-MM-DD'), 'rate', l.extra,
        'prevDate', to_char(p.date, 'YYYY-MM-DD'), 'prev', p.extra) order by l.key)
      from (select distinct on (key) key, date, extra from public.mi_series where key like 'bot:%' order by key, date desc) l
      left join lateral (select s.date, s.extra from public.mi_series s where s.key = l.key and s.date < l.date order by s.date desc limit 1) p on true), '[]'::jsonb),
    'status', public.fx_status_json());
end $$;

-- 歷史走勢：單一幣別，最多 400 天；只回傳實際有牌告的日子（不補值）
create or replace function public.fx_rates_history(p_code text, p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_days int := least(greatest(coalesce(p_days, 30), 1), 400);
begin
  perform public.fx_guard();
  if p_code !~ '^[A-Z]{3}$' then perform public.api_error(422, '幣別代碼不正確', 'VALIDATION'); end if;
  return coalesce((select jsonb_agg(jsonb_build_array(to_char(s.date, 'YYYY-MM-DD'), s.extra) order by s.date)
    from public.mi_series s where s.key = 'bot:' || p_code and s.date >= (now() at time zone 'Asia/Taipei')::date - v_days), '[]'::jsonb);
end $$;

-- 手動重新整理：檢查權限與頻率（60 秒內只同步一次）；通過後由 Edge Function 以服務身分同步
create or replace function public.fx_refresh_check() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_at bigint := coalesce((select (value->>'at')::bigint from public.app_settings where key = 'fx_bot_sync'), 0);
begin
  perform public.fx_guard();
  if not public.has_perm('market.manage') then perform public.api_error(403, '沒有「管理市場情報」權限，無法手動更新匯率', 'FORBIDDEN'); end if;
  if extract(epoch from now()) * 1000 - v_at < 60000 then
    return jsonb_build_object('ok', false, 'reason', 'recent', 'status', public.fx_status_json()); end if;
  return jsonb_build_object('ok', true);
end $$;

do $$ declare f text; begin
  foreach f in array array['fx_cron_ok(text)', 'fx_guard()', 'fx_status_json()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f); end loop;
  execute 'grant execute on function public.fx_cron_ok(text) to service_role';
  foreach f in array array['fx_rates_latest()', 'fx_rates_history(text, int)', 'fx_refresh_check()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f); end loop;
end $$;

-- 排程：平日 09:00–16:00（台北＝UTC 01:00–08:00），每 30 分鐘
select cron.unschedule('fx-rates-sync') where exists (select 1 from cron.job where jobname = 'fx-rates-sync');
select cron.schedule('fx-rates-sync', '0,30 1-7 * * 1-5', $cron$
  select net.http_post(
    url := 'https://lvfpljcpyajhkdpzxcde.supabase.co/functions/v1/fx-rates',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'X-Cron-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'fx_cron_secret')),
    body := '{"action":"sync"}'::jsonb, timeout_milliseconds := 30000);
$cron$);
select cron.unschedule('fx-rates-sync-close') where exists (select 1 from cron.job where jobname = 'fx-rates-sync-close');
select cron.schedule('fx-rates-sync-close', '0 8 * * 1-5', $cron$
  select net.http_post(
    url := 'https://lvfpljcpyajhkdpzxcde.supabase.co/functions/v1/fx-rates',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'X-Cron-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'fx_cron_secret')),
    body := '{"action":"sync"}'::jsonb, timeout_milliseconds := 30000);
$cron$);

commit;
