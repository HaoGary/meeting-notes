-- ════════════════════════════════════════════════════════════════════
-- AI 點數（第 1 階段）：每位使用者一個錢包，以新台幣計（1 點 = NT$1）
-- - 加值：管理員手動加值（權限 ai.wallet_topup「管理 AI 點數」），每筆效期為加值日起 1 個月（到期日當天結束前可用）
-- - 扣款：AI 工具送出前依預估金額「預扣」，完成後依實際金額「結算」（退回或補扣差額），失敗「退回」
-- - 換算：扣款（NT$）= 美金成本 × 匯率 × 加成倍率；匯率沿用平台費用的 exchange_rates（預扣當下鎖定），倍率在 app_settings.ai_wallet
-- - 先扣最早到期的那筆；到期未用完的部分失效、不退款；預扣中的金額不算到期
-- - 結算超過預扣（少見）時先扣剩餘點數，不足的記為欠款，下次加值先抵扣；有欠款或餘額為 0 時不能再預扣
-- - 到期與逾時未結算的預扣（7 天）在每次查詢或扣款時處理，不需要排程
-- 只新增資料表、函式、設定、權限與一筆匯率；不修改既有資料。可重複執行。
-- ════════════════════════════════════════════════════════════════════

-- 1. 權限與設定
insert into public.permissions (key, "group", label, description, sort) values
  ('ai.wallet_topup', 'AI工具', '管理 AI 點數', '為使用者加值或調整 AI 點數、查看所有人的點數紀錄', 160)
on conflict (key) do nothing;
insert into public.role_permissions (role_id, permission_key) values ('admin', 'ai.wallet_topup')
on conflict do nothing;

insert into public.app_settings (key, value) values ('ai_wallet', jsonb_build_object(
  'markup', 1.1,          -- 加成倍率：成本多 10%，緩衝匯率波動與海外刷卡手續費
  'lowBalance', 20,       -- 餘額低於 NT$20 時提醒
  'validMonths', 1,       -- 每筆加值效期（月）
  'noticeDays', 7,        -- 到期前幾天提醒
  'holdDays', 7           -- 預扣超過幾天沒結算就自動退回（例如非同步生圖一直沒有結果）
)) on conflict (key) do nothing;

-- 臺灣銀行 2026/12/30 16:01 牌告美金即期賣出
insert into public.exchange_rates (currency, rate_to_twd, effective_date, note)
values ('USD', 33.11, '2026-12-30', '臺灣銀行 2026/12/30 牌告即期賣出')
on conflict (currency, effective_date) do nothing;

-- 2. 資料表（前端不能直接讀寫，一律透過下方函式）
create table if not exists public.ai_wallets (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  debt numeric(12, 2) not null default 0 check (debt >= 0),          -- 欠款：結算超過預扣且點數不足的部分
  updated_at timestamptz not null default now()
);
create table if not exists public.ai_wallet_lots (                  -- 每筆加值（含正數調整）
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount numeric(12, 2) not null check (amount > 0),
  remaining numeric(12, 2) not null check (remaining >= 0 and remaining <= amount),
  expires_at timestamptz not null,
  kind text not null default 'topup' check (kind in ('topup', 'adjust')),
  note text check (char_length(note) <= 200),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ai_wallet_lots_open_idx on public.ai_wallet_lots (user_id, expires_at) where remaining > 0;
create table if not exists public.ai_wallet_holds (                 -- 每筆 AI 工作的預扣
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  tool text not null check (tool in ('vectorize', 'image_studio', 'competitor')),
  ref text not null check (char_length(ref) between 1 and 80),        -- 該工具的使用紀錄 id
  amount numeric(12, 2) not null check (amount >= 0),                 -- 預扣（NT$）
  charged numeric(12, 2) check (charged >= 0),                        -- 結算後實扣（NT$）
  usd_est numeric(10, 4), usd_actual numeric(10, 4),
  rate numeric(14, 6) not null, markup numeric(6, 3) not null,        -- 預扣當下鎖定
  allocations jsonb not null default '[]'::jsonb,                     -- 從哪幾筆加值扣的 [{lot, amount}]
  status text not null default 'held' check (status in ('held', 'settled', 'released')),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (tool, ref)
);
create index if not exists ai_wallet_holds_open_idx on public.ai_wallet_holds (user_id, created_at) where status = 'held';
create table if not exists public.ai_wallet_ledger (                -- 點數明細（只新增，不修改）
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('topup', 'hold', 'settle', 'release', 'adjust', 'expire')),
  amount numeric(12, 2) not null,                                     -- 可用點數的變動（正＝增加、負＝減少）
  balance_after numeric(12, 2) not null,
  tool text, ref text, usd numeric(10, 4), rate numeric(14, 6), markup numeric(6, 3),
  lot_id uuid, note text check (char_length(note) <= 200),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ai_wallet_ledger_user_idx on public.ai_wallet_ledger (user_id, created_at desc, id desc);
alter table public.ai_wallets enable row level security;
alter table public.ai_wallet_lots enable row level security;
alter table public.ai_wallet_holds enable row level security;
alter table public.ai_wallet_ledger enable row level security;
revoke all on public.ai_wallets, public.ai_wallet_lots, public.ai_wallet_holds, public.ai_wallet_ledger from anon, authenticated;

-- 3. 內部函式（不開放給前端）
create or replace function public.wallet_cfg() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select value from public.app_settings where key = 'ai_wallet'), '{}'::jsonb)
$$;

-- 美金 → 新台幣（四捨五入到 NT$0.01；有成本時至少 NT$0.01）；匯率缺少時報錯
create or replace function public.wallet_rate() returns numeric language plpgsql stable security definer set search_path = '' as $$
declare v numeric;
begin
  v := public.cost_rate('USD', (now() at time zone 'Asia/Taipei')::date);
  if v is null then perform public.api_error(503, '尚未設定美金匯率，請管理員在「平台費用 › 匯率設定」新增', 'NO_RATE'); end if;
  return v;
end $$;
create or replace function public.wallet_twd(p_usd numeric, p_rate numeric, p_markup numeric) returns numeric
  language sql immutable set search_path = '' as $$
  select case when coalesce(p_usd, 0) <= 0 then 0::numeric else greatest(0.01, round(p_usd * p_rate * p_markup, 2)) end
$$;

-- 到期日：加值日（台北）起 n 個月，當天結束前可用
create or replace function public.wallet_expiry(p_months int) returns timestamptz language sql stable set search_path = '' as $$
  select ((date_trunc('day', now() at time zone 'Asia/Taipei') + make_interval(months => p_months, days => 1)) at time zone 'Asia/Taipei')
$$;

create or replace function public.wallet_available(p_user uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(remaining) from public.ai_wallet_lots where user_id = p_user and remaining > 0 and expires_at > now()), 0)
       - coalesce((select debt from public.ai_wallets where user_id = p_user), 0)
$$;

-- 鎖定錢包（同一位使用者的加值、預扣、結算依序處理）
create or replace function public.wallet_lock(p_user uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.ai_wallets (user_id) values (p_user) on conflict (user_id) do nothing;
  perform 1 from public.ai_wallets where user_id = p_user for update;
end $$;

-- 從最早到期的加值扣 p_amount；不足的部分記為欠款（只在結算補扣時發生）
create or replace function public.wallet_take(p_user uuid, p_amount numeric) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_left numeric := p_amount; v_alloc jsonb := '[]'::jsonb; r record; v_use numeric;
begin
  if p_amount <= 0 then return v_alloc; end if;
  for r in select id, remaining from public.ai_wallet_lots where user_id = p_user and remaining > 0 and expires_at > now()
           order by expires_at, created_at for update loop
    exit when v_left <= 0;
    v_use := least(r.remaining, v_left);
    update public.ai_wallet_lots set remaining = remaining - v_use where id = r.id;
    v_alloc := v_alloc || jsonb_build_object('lot', r.id, 'amount', v_use);
    v_left := v_left - v_use;
  end loop;
  if v_left > 0 then
    update public.ai_wallets set debt = debt + v_left, updated_at = now() where user_id = p_user;
    v_alloc := v_alloc || jsonb_build_object('lot', null, 'amount', v_left);
  end if;
  return v_alloc;
end $$;

-- 退回 p_amount 到原本扣的加值（先還欠款，再依原順序的反向退回；已到期的加值會在下次處理時失效）
create or replace function public.wallet_give(p_user uuid, p_alloc jsonb, p_amount numeric) returns void language plpgsql security definer set search_path = '' as $$
declare v_left numeric := p_amount; a jsonb; v_back numeric;
begin
  if p_amount <= 0 then return; end if;
  for a in select x from jsonb_array_elements(p_alloc) with ordinality t(x, n) order by (x->>'lot' is not null), n desc loop
    exit when v_left <= 0;
    v_back := least((a->>'amount')::numeric, v_left);
    if a->>'lot' is null then
      update public.ai_wallets set debt = greatest(0, debt - v_back), updated_at = now() where user_id = p_user;
    else
      update public.ai_wallet_lots set remaining = least(amount, remaining + v_back) where id = (a->>'lot')::uuid;
    end if;
    v_left := v_left - v_back;
  end loop;
end $$;

create or replace function public.wallet_log(p_user uuid, p_kind text, p_amount numeric, p_tool text, p_ref text, p_usd numeric, p_rate numeric, p_markup numeric, p_lot uuid, p_note text, p_by uuid)
  returns void language sql security definer set search_path = '' as $$
  insert into public.ai_wallet_ledger (user_id, kind, amount, balance_after, tool, ref, usd, rate, markup, lot_id, note, created_by)
  values (p_user, p_kind, p_amount, public.wallet_available(p_user), p_tool, p_ref, p_usd, p_rate, p_markup, p_lot, left(p_note, 200), p_by)
$$;

-- 退回一筆預扣（內部；呼叫前已鎖定錢包）
create or replace function public.wallet_release_hold(p_hold public.ai_wallet_holds, p_note text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.wallet_give(p_hold.user_id, p_hold.allocations, p_hold.amount);
  update public.ai_wallet_holds set status = 'released', charged = 0, finished_at = now() where id = p_hold.id;
  perform public.wallet_log(p_hold.user_id, 'release', p_hold.amount, p_hold.tool, p_hold.ref, p_hold.usd_est, p_hold.rate, p_hold.markup, null, p_note, null);
end $$;

-- 維護（呼叫前已鎖定錢包）：逾時預扣退回、到期加值失效
create or replace function public.wallet_maintain(p_user uuid) returns void language plpgsql security definer set search_path = '' as $$
declare h public.ai_wallet_holds; l record; v_days int := coalesce((public.wallet_cfg()->>'holdDays')::int, 7);
begin
  for h in select * from public.ai_wallet_holds where user_id = p_user and status = 'held' and created_at < now() - make_interval(days => v_days) for update loop
    perform public.wallet_release_hold(h, '逾時未完成，自動退回');
  end loop;
  for l in select id, remaining from public.ai_wallet_lots where user_id = p_user and remaining > 0 and expires_at <= now() for update loop
    update public.ai_wallet_lots set remaining = 0 where id = l.id;
    perform public.wallet_log(p_user, 'expire', -l.remaining, null, null, null, null, null, l.id, '加值到期，未使用的點數失效', null);
  end loop;
end $$;

-- 4. 預扣、結算、退回（只給 Edge Function 以服務金鑰呼叫）
-- p_usd：預估美金成本（未知時 null＝預扣 0，但餘額需大於 0）
create or replace function public.wallet_hold(p_user uuid, p_tool text, p_ref text, p_usd numeric) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare h public.ai_wallet_holds; v_rate numeric; v_markup numeric; v_twd numeric; v_avail numeric; v_alloc jsonb;
begin
  perform public.wallet_lock(p_user);
  perform public.wallet_maintain(p_user);
  select * into h from public.ai_wallet_holds where tool = p_tool and ref = p_ref;
  if found then return jsonb_build_object('ok', true, 'id', h.id, 'amount', h.amount, 'balance', public.wallet_available(p_user), 'repeat', true); end if;
  v_rate := public.wallet_rate();
  v_markup := coalesce((public.wallet_cfg()->>'markup')::numeric, 1);
  v_twd := public.wallet_twd(p_usd, v_rate, v_markup);
  v_avail := public.wallet_available(p_user);
  if v_avail <= 0 or v_avail < v_twd then
    return jsonb_build_object('ok', false, 'code', 'INSUFFICIENT', 'balance', v_avail, 'need', v_twd);
  end if;
  v_alloc := public.wallet_take(p_user, v_twd);
  insert into public.ai_wallet_holds (user_id, tool, ref, amount, usd_est, rate, markup, allocations)
  values (p_user, p_tool, p_ref, v_twd, p_usd, v_rate, v_markup, v_alloc) returning * into h;
  perform public.wallet_log(p_user, 'hold', -v_twd, p_tool, p_ref, p_usd, v_rate, v_markup, null, null, null);
  return jsonb_build_object('ok', true, 'id', h.id, 'amount', v_twd, 'balance', public.wallet_available(p_user));
end $$;

-- p_usd：實際美金成本（null＝照預扣金額）；匯率與倍率用預扣當下的；重複呼叫只生效一次
create or replace function public.wallet_settle(p_tool text, p_ref text, p_usd numeric) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare h public.ai_wallet_holds; v_actual numeric; v_diff numeric; v_more jsonb;
begin
  select * into h from public.ai_wallet_holds where tool = p_tool and ref = p_ref;
  if not found then return jsonb_build_object('ok', false, 'code', 'NO_HOLD'); end if;
  perform public.wallet_lock(h.user_id);
  select * into h from public.ai_wallet_holds where id = h.id for update;
  if h.status <> 'held' then return jsonb_build_object('ok', true, 'status', h.status, 'charged', h.charged, 'repeat', true); end if;
  v_actual := case when p_usd is null then h.amount else public.wallet_twd(p_usd, h.rate, h.markup) end;
  v_diff := h.amount - v_actual;
  if v_diff > 0 then perform public.wallet_give(h.user_id, h.allocations, v_diff);
  elsif v_diff < 0 then v_more := public.wallet_take(h.user_id, -v_diff); h.allocations := h.allocations || v_more;
  end if;
  update public.ai_wallet_holds set status = 'settled', charged = v_actual, usd_actual = p_usd, allocations = h.allocations, finished_at = now() where id = h.id;
  perform public.wallet_log(h.user_id, 'settle', v_diff, h.tool, h.ref, coalesce(p_usd, h.usd_est), h.rate, h.markup, null,
    case when v_diff > 0 then '實扣 NT$' || v_actual || '，退回差額' when v_diff < 0 then '實扣 NT$' || v_actual || '，補扣差額' else '實扣 NT$' || v_actual end, null);
  perform public.wallet_maintain(h.user_id);
  return jsonb_build_object('ok', true, 'charged', v_actual, 'balance', public.wallet_available(h.user_id));
end $$;

create or replace function public.wallet_release(p_tool text, p_ref text) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare h public.ai_wallet_holds;
begin
  select * into h from public.ai_wallet_holds where tool = p_tool and ref = p_ref;
  if not found then return jsonb_build_object('ok', false, 'code', 'NO_HOLD'); end if;
  perform public.wallet_lock(h.user_id);
  select * into h from public.ai_wallet_holds where id = h.id for update;
  if h.status <> 'held' then return jsonb_build_object('ok', true, 'status', h.status, 'repeat', true); end if;
  perform public.wallet_release_hold(h, '未完成，全額退回');
  perform public.wallet_maintain(h.user_id);
  return jsonb_build_object('ok', true, 'balance', public.wallet_available(h.user_id));
end $$;

-- 摘要（內部）：可用、預扣中、欠款、最近到期、匯率、倍率
create or replace function public.wallet_summary_of(p_user uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'balance', public.wallet_available(p_user),
    'held', coalesce((select sum(amount) from public.ai_wallet_holds where user_id = p_user and status = 'held'), 0),
    'debt', coalesce((select debt from public.ai_wallets where user_id = p_user), 0),
    'nextExpiry', (select jsonb_build_object('amount', sum(remaining), 'at', min(expires_at)) from public.ai_wallet_lots
                   where user_id = p_user and remaining > 0 and expires_at > now()
                     and expires_at = (select min(expires_at) from public.ai_wallet_lots where user_id = p_user and remaining > 0 and expires_at > now())),
    'rate', public.cost_rate('USD', (now() at time zone 'Asia/Taipei')::date),
    'markup', coalesce((public.wallet_cfg()->>'markup')::numeric, 1),
    'lowBalance', coalesce((public.wallet_cfg()->>'lowBalance')::numeric, 20),
    'noticeDays', coalesce((public.wallet_cfg()->>'noticeDays')::int, 7))
$$;

-- 5. 前端呼叫（登入者）
create or replace function public.my_wallet() returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null or not public.is_active_user() then perform public.api_error(401, '請先登入', 'NOT_LOGGED_IN'); end if;
  perform public.wallet_lock(v_uid);
  perform public.wallet_maintain(v_uid);
  return public.wallet_summary_of(v_uid);
end $$;

-- 點數明細（自己的；管理員可指定使用者）
create or replace function public.wallet_ledger(p_user uuid default null, p_before bigint default null, p_limit int default 50) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_target uuid := coalesce(p_user, v_uid);
begin
  if v_uid is null or not public.is_active_user() then perform public.api_error(401, '請先登入', 'NOT_LOGGED_IN'); end if;
  if v_target <> v_uid and not public.has_perm('ai.wallet_topup') then perform public.api_error(403, '沒有「管理 AI 點數」權限', 'FORBIDDEN'); end if;
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.id desc) from (
    select id, kind, amount, balance_after, tool, ref, note, created_at,
           (select name from public.profiles p where p.id = l.created_by) as created_by_name
    from public.ai_wallet_ledger l where user_id = v_target and (p_before is null or id < p_before)
    order by id desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) t), '[]'::jsonb);
end $$;

-- 管理員：所有人的點數（帳號管理頁）
create or replace function public.wallet_admin_list() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_perm('ai.wallet_topup') then perform public.api_error(403, '沒有「管理 AI 點數」權限', 'FORBIDDEN'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('userId', p.id) || public.wallet_summary_of(p.id)) from public.profiles p), '[]'::jsonb);
end $$;

-- 管理員：加值（金額 1–100,000；效期依設定；先抵扣欠款）
create or replace function public.wallet_topup(p_user uuid, p_amount numeric, p_note text default null) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare v_debt numeric; v_pay numeric; v_lot uuid; v_months int := coalesce((public.wallet_cfg()->>'validMonths')::int, 1);
begin
  if not public.has_perm('ai.wallet_topup') then perform public.api_error(403, '沒有「管理 AI 點數」權限', 'FORBIDDEN'); end if;
  if p_amount is null or p_amount < 1 or p_amount > 100000 or p_amount <> round(p_amount, 2) then perform public.api_error(422, '加值金額需為 NT$1–100,000（最多小數 2 位）', 'BAD_AMOUNT'); end if;
  if not exists (select 1 from public.profiles where id = p_user) then perform public.api_error(404, '找不到這位使用者', 'NOT_FOUND'); end if;
  perform public.wallet_lock(p_user);
  perform public.wallet_maintain(p_user);
  select debt into v_debt from public.ai_wallets where user_id = p_user;
  v_pay := least(coalesce(v_debt, 0), p_amount);
  if v_pay > 0 then update public.ai_wallets set debt = debt - v_pay, updated_at = now() where user_id = p_user; end if;
  insert into public.ai_wallet_lots (user_id, amount, remaining, expires_at, kind, note, created_by)
  values (p_user, p_amount, p_amount - v_pay, public.wallet_expiry(v_months), 'topup', nullif(btrim(p_note), ''), (select auth.uid())) returning id into v_lot;
  perform public.wallet_log(p_user, 'topup', p_amount, null, null, null, null, null, v_lot,
    concat_ws('；', nullif(btrim(p_note), ''), case when v_pay > 0 then '先抵扣欠款 NT$' || v_pay end), (select auth.uid()));
  return public.wallet_summary_of(p_user);
end $$;

-- 管理員：調整（正數＝補點數，效期同加值；負數＝扣回，不可超過可用點數）；需填原因
create or replace function public.wallet_adjust(p_user uuid, p_amount numeric, p_note text) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare v_lot uuid; v_months int := coalesce((public.wallet_cfg()->>'validMonths')::int, 1);
begin
  if not public.has_perm('ai.wallet_topup') then perform public.api_error(403, '沒有「管理 AI 點數」權限', 'FORBIDDEN'); end if;
  if coalesce(btrim(p_note), '') = '' then perform public.api_error(422, '請填寫調整原因', 'NEED_NOTE'); end if;
  if p_amount is null or p_amount = 0 or abs(p_amount) > 100000 or p_amount <> round(p_amount, 2) then perform public.api_error(422, '調整金額需為 ±NT$0.01–100,000', 'BAD_AMOUNT'); end if;
  perform public.wallet_lock(p_user);
  perform public.wallet_maintain(p_user);
  if p_amount > 0 then
    insert into public.ai_wallet_lots (user_id, amount, remaining, expires_at, kind, note, created_by)
    values (p_user, p_amount, p_amount, public.wallet_expiry(v_months), 'adjust', btrim(p_note), (select auth.uid())) returning id into v_lot;
  else
    if public.wallet_available(p_user) < -p_amount then perform public.api_error(422, '扣回金額不可超過可用點數', 'TOO_MUCH'); end if;
    perform public.wallet_take(p_user, -p_amount);
  end if;
  perform public.wallet_log(p_user, 'adjust', p_amount, null, null, null, null, null, v_lot, btrim(p_note), (select auth.uid()));
  return public.wallet_summary_of(p_user);
end $$;

-- 系統管理者：加成倍率（1–3）、低餘額提醒（NT$0–10,000）；效期與到期提醒天數維持設定值
create or replace function public.wallet_settings_save(p_markup numeric, p_low_balance numeric) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_system_admin() then perform public.api_error(403, '只有系統管理員可以修改 AI 點數設定', 'FORBIDDEN'); end if;
  if p_markup is null or p_markup < 1 or p_markup > 3 then perform public.api_error(422, '加成倍率需為 1–3', 'BAD_SETTING'); end if;
  if p_low_balance is null or p_low_balance < 0 or p_low_balance > 10000 then perform public.api_error(422, '低餘額提醒需為 NT$0–10,000', 'BAD_SETTING'); end if;
  update public.app_settings set value = value || jsonb_build_object('markup', round(p_markup, 3), 'lowBalance', round(p_low_balance, 2)),
    updated_at = now(), updated_by = (select auth.uid()) where key = 'ai_wallet';
  return public.wallet_cfg();
end $$;

-- 6. 權限：內部函式只給伺服器；前端只能呼叫 my_wallet、wallet_ledger、wallet_admin_list、wallet_topup、wallet_adjust、wallet_settings_save（各自檢查身分與權限）
revoke all on function public.wallet_cfg(), public.wallet_rate(), public.wallet_twd(numeric, numeric, numeric), public.wallet_expiry(int),
  public.wallet_available(uuid), public.wallet_lock(uuid), public.wallet_take(uuid, numeric), public.wallet_give(uuid, jsonb, numeric),
  public.wallet_log(uuid, text, numeric, text, text, numeric, numeric, numeric, uuid, text, uuid), public.wallet_release_hold(public.ai_wallet_holds, text),
  public.wallet_maintain(uuid), public.wallet_hold(uuid, text, text, numeric), public.wallet_settle(text, text, numeric),
  public.wallet_release(text, text), public.wallet_summary_of(uuid) from public, anon, authenticated;
revoke all on function public.my_wallet(), public.wallet_ledger(uuid, bigint, int), public.wallet_admin_list(),
  public.wallet_topup(uuid, numeric, text), public.wallet_adjust(uuid, numeric, text), public.wallet_settings_save(numeric, numeric) from public, anon;
grant execute on function public.my_wallet(), public.wallet_ledger(uuid, bigint, int), public.wallet_admin_list(),
  public.wallet_topup(uuid, numeric, text), public.wallet_adjust(uuid, numeric, text), public.wallet_settings_save(numeric, numeric) to authenticated;
