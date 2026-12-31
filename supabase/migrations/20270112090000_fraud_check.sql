-- 智慧防詐查詢（MVP）
-- 需先執行 20270109090000_ai_wallet.sql、20270110090000_ai_usage_history.sql
-- - 查詢由 Edge Function fraud-check 處理（libphonenumber 統一格式 → 快取 → Tavily → 必要時 Gemini 分類 → 規則計分）
-- - 三張表都啟用 RLS 且不開放前端直接存取；前端只能透過下列 RPC（各自檢查權限）或 Edge Function
-- - 不保存電話持有人姓名、地址；外部證據只存標題、網域、日期、AI 判斷原因；查詢紀錄的號碼只存雜湊、保存 30 天
-- - 未快取的查詢扣 AI 點數（tool = 'fraud'）；快取命中不扣點

-- 1. 權限
insert into public.permissions (key, "group", label, description, sort) values
  ('tools.fraud_check', 'AI工具', '智慧防詐查詢', '查詢電話號碼的公開涉詐資訊、通報可疑號碼、申訴錯誤紀錄（未快取的查詢會扣 AI 點數）', 180),
  ('tools.fraud_review', 'AI工具', '審核防詐通報', '審核使用者的詐騙通報與錯誤紀錄申訴，只有通過的才計入風險評分', 190)
on conflict (key) do nothing;
insert into public.role_permissions (role_id, permission_key) values
  ('admin', 'tools.fraud_check'), ('admin', 'tools.fraud_review'), ('manager', 'tools.fraud_check')
on conflict do nothing;

-- 2. 資料表
-- 號碼快取：外部搜尋證據與 AI 分類（到期後重新搜尋）
create table if not exists public.fraud_lookups (
  e164 text primary key check (e164 ~ '^\+[1-9][0-9]{6,14}$'),
  country text, line_type text,
  evidence jsonb not null default '[]'::jsonb,       -- [{ url, domain, title, date, category: official|third_party, fraud, type, reason }]
  ai jsonb,                                          -- { summary, advice, used }
  provider jsonb,                                    -- 第三方信譽 API（預留；未設定時為 null）
  searched_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table public.fraud_lookups enable row level security;
revoke all on public.fraud_lookups from anon, authenticated;

-- 使用者通報與錯誤紀錄申訴（審核通過才計分）
create table if not exists public.fraud_reports (
  id uuid primary key default gen_random_uuid(),
  e164 text not null check (e164 ~ '^\+[1-9][0-9]{6,14}$'),
  kind text not null check (kind in ('report', 'dispute')),
  category text check (category in ('impersonation', 'investment', 'shopping', 'loan', 'romance', 'phishing', 'harassment', 'other')),
  note text check (char_length(note) <= 300),
  reporter uuid references public.profiles(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  review_note text check (char_length(review_note) <= 200),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists fraud_reports_e164_idx on public.fraud_reports (e164, status);
create index if not exists fraud_reports_pending_idx on public.fraud_reports (created_at) where status = 'pending';
create index if not exists fraud_reports_reporter_idx on public.fraud_reports (reporter, created_at desc);
alter table public.fraud_reports enable row level security;
revoke all on public.fraud_reports from anon, authenticated;

-- 查詢紀錄：限流與用量（號碼只存雜湊；30 天後刪除）
create table if not exists public.fraud_query_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  num_hash text not null,
  cached boolean not null default false,
  ai_used boolean not null default false,
  status text not null default 'in_progress' check (status in ('in_progress', 'completed', 'failed')),
  usd numeric(10, 4),
  created_at timestamptz not null default now()
);
create index if not exists fraud_query_log_user_idx on public.fraud_query_log (user_id, created_at desc);
alter table public.fraud_query_log enable row level security;
revoke all on public.fraud_query_log from anon, authenticated;

-- 3. AI 點數：新增工具 fraud
alter table public.ai_wallet_holds drop constraint if exists ai_wallet_holds_tool_check;
alter table public.ai_wallet_holds add constraint ai_wallet_holds_tool_check check (tool in ('vectorize', 'image_studio', 'competitor', 'fraud'));

-- 4. 限流（Edge Function 以服務金鑰呼叫）：每人每分鐘 10 次、每天 50 次；加鎖避免並行超過
create or replace function public.fraud_reserve(p_user uuid, p_hash text, p_cached boolean) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare v_min int; v_day int; v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('fraud:' || p_user::text));
  delete from public.fraud_query_log where created_at < now() - interval '30 days';
  select count(*) filter (where created_at > now() - interval '1 minute'), count(*) filter (where created_at > now() - interval '1 day')
    into v_min, v_day from public.fraud_query_log where user_id = p_user and created_at > now() - interval '1 day';
  if v_min >= 10 then return jsonb_build_object('ok', false, 'code', 'RATE_MINUTE', 'message', '查詢太頻繁，請 1 分鐘後再試'); end if;
  if v_day >= 50 then return jsonb_build_object('ok', false, 'code', 'RATE_DAY', 'message', '今天的查詢次數已達上限（每人每日 50 次），請明天再試'); end if;
  insert into public.fraud_query_log (user_id, num_hash, cached, status) values (p_user, p_hash, p_cached, case when p_cached then 'completed' else 'in_progress' end) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;
revoke all on function public.fraud_reserve(uuid, text, boolean) from public, anon, authenticated;

-- 5. 通報與申訴（前端）：需「智慧防詐查詢」；同一人同號碼同類型 30 天內 1 次；每人每天最多 10 次（防止大量惡意檢舉）
create or replace function public.fraud_report_submit(p_e164 text, p_kind text, p_category text, p_note text) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_id uuid; v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_uid is null or not public.is_active_user() then perform public.api_error(401, '請先登入', 'NOT_LOGGED_IN'); end if;
  if not public.has_perm('tools.fraud_check') then perform public.api_error(403, '沒有「智慧防詐查詢」權限', 'FORBIDDEN'); end if;
  if p_e164 is null or p_e164 !~ '^\+[1-9][0-9]{6,14}$' then perform public.api_error(422, '號碼格式不正確', 'BAD_NUMBER'); end if;
  if p_kind not in ('report', 'dispute') then perform public.api_error(422, '類型不正確', 'BAD_KIND'); end if;
  if p_kind = 'report' and (p_category is null or p_category not in ('impersonation', 'investment', 'shopping', 'loan', 'romance', 'phishing', 'harassment', 'other')) then
    perform public.api_error(422, '請選擇詐騙類型', 'BAD_CATEGORY'); end if;
  if p_kind = 'dispute' and v_note is null then perform public.api_error(422, '請說明為什麼這筆紀錄有誤', 'NEED_NOTE'); end if;
  if char_length(coalesce(v_note, '')) > 300 then perform public.api_error(422, '說明最多 300 字', 'NOTE_TOO_LONG'); end if;
  perform pg_advisory_xact_lock(hashtext('fraud-report:' || v_uid::text));
  if exists (select 1 from public.fraud_reports where reporter = v_uid and e164 = p_e164 and kind = p_kind and status <> 'rejected' and created_at > now() - interval '30 days') then
    perform public.api_error(409, case when p_kind = 'report' then '你已通報過這個號碼（30 天內只能通報 1 次）' else '你已申訴過這個號碼，審核中' end, 'DUPLICATE');
  end if;
  if (select count(*) from public.fraud_reports where reporter = v_uid and created_at > now() - interval '1 day') >= 10 then
    perform public.api_error(429, '今天的通報次數已達上限（每人每日 10 次）', 'RATE_DAY');
  end if;
  insert into public.fraud_reports (e164, kind, category, note, reporter) values (p_e164, p_kind, case when p_kind = 'report' then p_category end, v_note, v_uid) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'status', 'pending');
end $$;

-- 6. 審核（前端）：需「審核防詐通報」；不能審核自己的通報
create or replace function public.fraud_review_list(p_status text default 'pending', p_limit int default 50) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_perm('tools.fraud_review') then perform public.api_error(403, '沒有「審核防詐通報」權限', 'FORBIDDEN'); end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
    select r.id, r.e164, r.kind, r.category, r.note, r.status, r.review_note, r.created_at, r.reviewed_at,
           (select name from public.profiles p where p.id = r.reporter) as reporter_name,
           (select name from public.profiles p where p.id = r.reviewed_by) as reviewer_name,
           r.reporter = (select auth.uid()) as mine,
           (select count(*) from public.fraud_reports o where o.e164 = r.e164 and o.kind = 'report' and o.status = 'approved') as approved_reports
    from public.fraud_reports r where p_status is null or r.status = p_status
    order by r.created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb);
end $$;

create or replace function public.fraud_review_decide(p_id uuid, p_status text, p_note text default null) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare r public.fraud_reports;
begin
  if not public.has_perm('tools.fraud_review') then perform public.api_error(403, '沒有「審核防詐通報」權限', 'FORBIDDEN'); end if;
  if p_status not in ('approved', 'rejected') then perform public.api_error(422, '審核結果不正確', 'BAD_STATUS'); end if;
  select * into r from public.fraud_reports where id = p_id for update;
  if not found then perform public.api_error(404, '找不到這筆通報', 'NOT_FOUND'); end if;
  if r.reporter = (select auth.uid()) then perform public.api_error(403, '不能審核自己提出的通報', 'OWN_REPORT'); end if;
  if r.status <> 'pending' then perform public.api_error(409, '這筆通報已審核過', 'ALREADY_REVIEWED'); end if;
  update public.fraud_reports set status = p_status, review_note = left(nullif(btrim(coalesce(p_note, '')), ''), 200), reviewed_by = (select auth.uid()), reviewed_at = now() where id = p_id;
  -- 每次查詢都即時統計通報，審核結果下次查詢就會反映（外部證據沿用快取，不重新扣點）
  return jsonb_build_object('ok', true, 'status', p_status);
end $$;

revoke all on function public.fraud_report_submit(text, text, text, text), public.fraud_review_list(text, int), public.fraud_review_decide(uuid, text, text) from public, anon;
grant execute on function public.fraud_report_submit(text, text, text, text), public.fraud_review_list(text, int), public.fraud_review_decide(uuid, text, text) to authenticated;

-- 7. AI 使用歷程：加入智慧防詐查詢（只列未快取、會產生費用的查詢）
create or replace function public.ai_usage_union(p_user uuid, p_all boolean, p_from timestamptz, p_to timestamptz)
  returns table (tool text, ref text, user_id uuid, at timestamptz, item text, model text, qty int, tokens int, status text, usd numeric, twd numeric)
  language sql stable security definer set search_path = '' as $$
  with base as (
    select 'vectorize'::text as tool, v.id::text as ref, v.user_id, v.created_at as at, 'AI 圖片向量化'::text as item, 'recraft/vectorize'::text as model,
           1 as qty, null::int as tokens,
           case v.status when 'success' then 'completed' when 'failed' then 'failed' else 'in_progress' end as status,
           case when v.credits is null then null else v.credits / 1000.0 end as usd
    from public.ai_vectorize_usage v
    union all
    select 'image_studio', u.id::text, u.user_id, u.created_at,
           case when u.kind = 'remove_bg' then '去背' when u.model like '%upscale%' then '放大' when u.model like '%/layers' then '拆圖層'
                when u.model like '%analyze' then '圖片辨識' else '生成圖片' end,
           u.model, u.images, case when u.input_tokens is null then null else u.input_tokens + coalesce(u.output_tokens, 0) end,
           u.status, coalesce(u.actual_usd, u.est_usd)
    from public.image_studio_usage u
    union all
    select 'competitor', r.id::text, p.created_by, coalesce(r.started_at, r.finished_at, p.created_at),
           concat_ws('・', p.name, r.agent), r.model, 1, r.tokens_in + r.tokens_out,
           case r.status when 'done' then 'completed' when 'failed' then 'failed' when 'skipped' then 'canceled' else 'in_progress' end, r.cost_usd
    from public.ca_agent_runs r join public.ca_projects p on p.id = r.project_id
    union all
    select 'competitor', l.run_id::text, null::uuid, coalesce(l.started_at, l.finished_at, l.archived_at),
           concat_ws('・', coalesce(l.project_name, '已刪除專案'), l.agent), l.model, 1, l.tokens_in + l.tokens_out, 'completed', l.cost_usd
    from public.ca_cost_log l
    where p_all and p_user is null
    union all
    select 'fraud', q.id::text, q.user_id, q.created_at, '智慧防詐查詢', 'tavily-search' || case when q.ai_used then '＋gemini-3.5-flash-lite' else '' end,
           1, null::int, q.status, q.usd
    from public.fraud_query_log q where not q.cached
  )
  select b.tool, b.ref, b.user_id, b.at, b.item, b.model, b.qty, b.tokens, b.status, b.usd,
         case h.status when 'settled' then h.charged when 'held' then h.amount when 'released' then 0 end as twd
  from base b
  left join public.ai_wallet_holds h on h.tool = b.tool and h.ref = b.ref
  where (p_user is null or b.user_id = p_user)
    and (p_from is null or b.at >= p_from) and (p_to is null or b.at < p_to)
$$;
revoke all on function public.ai_usage_union(uuid, boolean, timestamptz, timestamptz) from public, anon, authenticated;
