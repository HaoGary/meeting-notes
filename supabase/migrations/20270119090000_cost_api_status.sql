-- 平台費用管理 › 使用中的 API：各服務的用量、費用、餘額／額度與加值提示
-- 變更內容（不刪除、不修改既有資料）：
--   1. cost_services 新增欄位
--      billing_url    官方帳單／加值頁面（只接受 https）
--      balance        管理員登錄的預付餘額（原幣別）；balance_at 登錄時間；balance_alert 低於多少時提示加值
--      quota_plan / quota_used / quota_limit / quota_at
--                     服務商官方回報的額度（目前只有 Tavily 有官方 API，由 Worker 0.55.0 每小時最多寫入一次）；
--                     沒有官方 API 的服務只填 quota_limit，已用量依系統紀錄計算：quota_period month＝本月、once＝累計
--                     （Tavily 每月重置、Serper 註冊贈送 2,500 次為一次性）
--   2. 既有服務補上官方帳單頁（只在尚未設定時寫入）與已知的免費額度
--   3. 新增 cost_api_status()：只有系統管理員可呼叫
-- 餘額扣算：登錄日之後（不含登錄當天）的費用紀錄合計；費用紀錄為系統估算，實際以服務商帳單為準
alter table public.cost_services
  add column if not exists billing_url text check (billing_url is null or (billing_url ~ '^https://' and char_length(billing_url) <= 300)),
  add column if not exists balance numeric(14, 4),
  add column if not exists balance_at timestamptz,
  add column if not exists balance_alert numeric(14, 4) check (balance_alert is null or balance_alert >= 0),
  add column if not exists quota_plan text check (quota_plan is null or char_length(quota_plan) <= 60),
  add column if not exists quota_used numeric(14, 2) check (quota_used is null or quota_used >= 0),
  add column if not exists quota_limit numeric(14, 2) check (quota_limit is null or quota_limit >= 0),
  add column if not exists quota_at timestamptz,
  add column if not exists quota_period text check (quota_period is null or quota_period in ('month', 'once'));

-- 官方帳單／加值頁（來源：各服務官方文件）
update public.cost_services s set billing_url = v.url
from (values
  ('openai', 'https://platform.openai.com/settings/organization/billing/overview'),
  ('google-gemini', 'https://aistudio.google.com/billing'),
  ('higgsfield', 'https://cloud.higgsfield.ai'),
  ('recraft', 'https://www.recraft.ai/app/api'),
  ('tavily', 'https://app.tavily.com/billing'),
  ('serper', 'https://serper.dev')
) as v(id, url)
where s.id = v.id and s.billing_url is null;

-- 已知的免費額度：Tavily 每月 1,000（Worker 同步後改用官方數字）、Serper 註冊贈送 2,500 次（一次性）
update public.cost_services set quota_limit = 1000, quota_period = 'month' where id = 'tavily' and quota_limit is null;
update public.cost_services set quota_limit = 2500, quota_period = 'once' where id = 'serper' and quota_limit is null;

create or replace function public.cost_api_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_month date := date_trunc('month', (now() at time zone 'Asia/Taipei'))::date;
begin
  perform public.require_system_admin();
  return coalesce((
    select jsonb_agg(x order by (x->>'monthTwd')::numeric desc nulls last, x->>'name')
    from (
      select jsonb_build_object(
        'id', s.id, 'name', s.name, 'category', s.category, 'billing', s.billing, 'currency', s.currency, 'unitLabel', s.unit_label,
        'billingUrl', s.billing_url, 'autoSource', s.auto_source,
        'monthAmount', coalesce(sum(c.amount) filter (where c.usage_date >= v_month and c.usage_date <= v_today), 0),
        'monthTwd', round(coalesce(sum(c.amount * public.cost_rate(c.currency, c.usage_date)) filter (where c.usage_date >= v_month and c.usage_date <= v_today), 0), 2),
        'monthCount', coalesce(sum(c.usage_count) filter (where c.usage_date >= v_month and c.usage_date <= v_today), 0),
        'monthTokens', coalesce(sum(c.tokens) filter (where c.usage_date >= v_month and c.usage_date <= v_today), 0),
        'totalAmount', coalesce(sum(c.amount), 0),
        'totalTwd', round(coalesce(sum(c.amount * public.cost_rate(c.currency, c.usage_date)), 0), 2),
        'totalCount', coalesce(sum(c.usage_count), 0),
        'totalTokens', coalesce(sum(c.tokens), 0),
        'lastUsed', max(c.usage_date),
        'balance', s.balance, 'balanceAt', public.ca_ms(s.balance_at), 'balanceAlert', s.balance_alert,
        'spentSince', case when s.balance_at is null then null
          else coalesce(sum(c.amount) filter (where c.usage_date > (s.balance_at at time zone 'Asia/Taipei')::date), 0) end,
        'quotaPlan', s.quota_plan, 'quotaLimit', s.quota_limit, 'quotaAt', public.ca_ms(s.quota_at), 'quotaPeriod', s.quota_period,
        -- 有官方回報就用官方已用量；沒有就用系統紀錄（每月重置的只算本月）
        'quotaUsed', case when s.quota_limit is null then null when s.quota_at is not null then s.quota_used
          when s.quota_period = 'month' then coalesce(sum(c.usage_count) filter (where c.usage_date >= v_month and c.usage_date <= v_today), 0)
          else coalesce(sum(c.usage_count), 0) end
      ) as x
      from public.cost_services s
      left join public.cost_records c on c.service_id = s.id
      where s.active and s.billing = 'usage'
      group by s.id
      having count(c.id) > 0 or s.billing_url is not null or s.balance is not null
    ) t
  ), '[]'::jsonb);
end $$;
revoke all on function public.cost_api_status() from public, anon;
grant execute on function public.cost_api_status() to authenticated;
