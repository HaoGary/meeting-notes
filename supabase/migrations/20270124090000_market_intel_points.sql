-- AI 市場情報扣 AI 點數（沿用 AI 圖像工作室的預扣／結算：費用＝美金成本 × 匯率 × 加成倍率）
-- 規則（2027-01-01 確認）：
--   * 深度研究：送出者；送出時預扣 US$3 等值點數，結束後依估算費用（mi_research.cost_usd）多退少補；排隊中取消全額退回
--   * 新聞收集：手動「更新」扣按的人；排程扣主題建立者（共用主題也是）；預扣 US$0.2，結束後依 mi_runs.cost_usd 結算；沒有費用（未執行、失敗且未呼叫）全額退回
--   * 點數不足：手動與研究直接擋下並說明；排程當次略過，更新紀錄標示「AI 點數不足」
--   * 預扣編號（ai_wallet_holds.ref）＝研究或收集紀錄的 id，AI 使用歷程的扣點欄會自動對應
-- 前提：20270109090000_ai_wallet.sql、20270117090000、20270118090000、20270121090000、20270123090000 已執行
-- 變更：ai_wallet_holds 工具類型加入 market_intel；重新定義下列函式（參數與權限不變）；不改既有資料
begin;

alter table public.ai_wallet_holds drop constraint if exists ai_wallet_holds_tool_check;
alter table public.ai_wallet_holds add constraint ai_wallet_holds_tool_check check (tool in ('vectorize', 'image_studio', 'competitor', 'fraud', 'market_intel'));

-- 內部：預扣（失敗時回傳說明，不丟錯，排程用）
create or replace function public.mi_points_hold(p_user uuid, p_ref text, p_usd numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare h jsonb;
begin
  if p_user is null then return jsonb_build_object('ok', false, 'msg', '找不到扣點對象'); end if;
  begin
    h := public.wallet_hold(p_user, 'market_intel', p_ref, p_usd);
  exception when others then
    return jsonb_build_object('ok', false, 'msg', left(sqlerrm, 200));
  end;
  if not coalesce((h->>'ok')::boolean, false) then
    return h || jsonb_build_object('msg', format('AI 點數不足（餘額 NT$%s，這次需要預扣 NT$%s），請洽管理員加值', to_char(coalesce((h->>'balance')::numeric, 0), 'FM999,999,990.00'), to_char(coalesce((h->>'need')::numeric, 0), 'FM999,999,990.00')));
  end if;
  return h;
end $$;

-- 內部：結算（有費用依實際多退少補；沒有費用全額退回；沒有預扣的舊紀錄略過）
create or replace function public.mi_points_settle(p_ref text, p_usd numeric) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_usd, 0) > 0 then perform public.wallet_settle('market_intel', p_ref, p_usd);
  else perform public.wallet_release('market_intel', p_ref); end if;
end $$;

-- 手動更新：扣按的人
create or replace function public.mi_request_collect(p_topic uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.mi_guard('market.manage'); t public.mi_topics := public.mi_topic_guard(p_topic); v_id uuid := gen_random_uuid(); h jsonb;
begin
  if exists (select 1 from public.mi_runs where topic_id = t.id and status in ('queued', 'running')) then
    perform public.api_error(409, '這個主題已在更新中', 'PENDING'); end if;
  h := public.mi_points_hold(uid, v_id::text, 0.2);
  if not coalesce((h->>'ok')::boolean, false) then perform public.api_error(402, h->>'msg', 'INSUFFICIENT_BALANCE'); end if;
  insert into public.mi_runs (id, topic_id, trigger, requested_by) values (v_id, t.id, 'manual', uid);
  return jsonb_build_object('id', v_id);
end $$;

-- 排程：扣主題建立者；點數不足時當次略過並標示
create or replace function public.mi_worker_enqueue_due() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t record; v_id uuid; h jsonb; n int := 0; s int := 0;
begin
  for t in select x.id, x.owner from public.mi_topics x
    where x.active and x.frequency in ('daily', 'weekly') and ('news' = any(x.sources) or 'web' = any(x.sources))
      and not exists (select 1 from public.mi_runs r where r.topic_id = x.id and r.status in ('queued', 'running'))
      and coalesce((select max(r.created_at) from public.mi_runs r where r.topic_id = x.id and r.status in ('done', 'skipped')), '-infinity')
          < now() - case x.frequency when 'daily' then interval '20 hours' else interval '156 hours' end
  loop
    v_id := gen_random_uuid();
    h := public.mi_points_hold(t.owner, v_id::text, 0.2);
    if coalesce((h->>'ok')::boolean, false) then
      insert into public.mi_runs (id, topic_id, trigger) values (v_id, t.id, 'schedule'); n := n + 1;
    else
      insert into public.mi_runs (id, topic_id, trigger, status, finished_at, note) values (v_id, t.id, 'schedule', 'skipped', now(), left('排程略過：' || coalesce(h->>'msg', '無法預扣 AI 點數'), 500)); s := s + 1;
    end if;
  end loop;
  return jsonb_build_object('queued', n, 'skipped', s);
end $$;

-- Worker 領取：重試 3 次仍失敗的紀錄一併退回預扣
create or replace function public.mi_worker_claim(p_worker text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.mi_runs; f record;
begin
  for f in update public.mi_runs set status = 'failed', error = '重試 3 次仍失敗', finished_at = now()
    where status in ('queued', 'running') and attempts >= 3 and coalesce(heartbeat_at, created_at) < now() - interval '15 minutes' returning id, cost_usd
  loop perform public.mi_points_settle(f.id::text, f.cost_usd); end loop;
  select * into r from public.mi_runs
  where (status = 'queued' or (status = 'running' and heartbeat_at < now() - interval '15 minutes')) and attempts < 3
  order by created_at for update skip locked limit 1;
  if r.id is null then return null; end if;
  update public.mi_runs set status = 'running', worker = p_worker, attempts = attempts + 1, started_at = now(), heartbeat_at = now() where id = r.id returning * into r;
  return to_jsonb(r);
end $$;

-- Worker 結束：寫回結果後結算點數
create or replace function public.mi_worker_finish(p_id uuid, p_status text, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_cost numeric;
begin
  update public.mi_runs r set status = p_status, finished_at = now(),
    searches = coalesce((p->>'searches')::int, r.searches), search_credits = coalesce((p->>'searchCredits')::numeric, r.search_credits),
    tavily_credits = coalesce((p->>'tavilyCredits')::numeric, r.tavily_credits), serper_searches = coalesce((p->>'serperSearches')::int, r.serper_searches),
    model = coalesce(nullif(p->>'model', ''), r.model),
    found = coalesce((p->>'found')::int, r.found), new_articles = coalesce((p->>'newArticles')::int, r.new_articles),
    analyzed = coalesce((p->>'analyzed')::int, r.analyzed), items_new = coalesce((p->>'itemsNew')::int, r.items_new),
    items_updated = coalesce((p->>'itemsUpdated')::int, r.items_updated), tokens_in = coalesce((p->>'tokensIn')::int, r.tokens_in),
    tokens_cached = coalesce((p->>'tokensCached')::int, r.tokens_cached), tokens_out = coalesce((p->>'tokensOut')::int, r.tokens_out),
    search_usd = coalesce((p->>'searchUsd')::numeric, r.search_usd), ai_usd = coalesce((p->>'aiUsd')::numeric, r.ai_usd),
    cost_usd = coalesce((p->>'searchUsd')::numeric, r.search_usd) + coalesce((p->>'aiUsd')::numeric, r.ai_usd),
    note = left(p->>'note', 500), error = left(p->>'error', 1000)
  where r.id = p_id returning r.cost_usd into v_cost;
  if found and p_status in ('done', 'failed', 'skipped') then perform public.mi_points_settle(p_id::text, v_cost); end if;
end $$;

-- 深度研究送出：先預扣 US$3，不足直接擋下（整筆交易復原，研究不會建立）
create or replace function public.mi_research_request(p_topic uuid, p_question text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.mi_guard('market.manage'); t public.mi_topics := public.mi_topic_guard(p_topic); u jsonb; v_id uuid := gen_random_uuid(); h jsonb; q text := btrim(coalesce(p_question, ''));
begin
  if char_length(q) < 10 or char_length(q) > 1000 then perform public.api_error(422, '研究問題需為 10–1000 個字', 'VALIDATION'); end if;
  u := public.mi_research_usage_json();
  if (u->>'pending')::int >= 2 then perform public.api_error(409, '已有 2 件研究在進行中，請等完成後再送出', 'PENDING'); end if;
  if (u->>'monthCostUsd')::numeric + ((u->>'pending')::int + 1) * 3 > (u->>'monthlyCapUsd')::numeric then
    perform public.api_error(422, format('本月研究費用已接近上限（已用約 US$%s／上限 US$%s），請調整上限或下個月再試', round((u->>'monthCostUsd')::numeric, 2), u->>'monthlyCapUsd'), 'OVER_CAP'); end if;
  h := public.mi_points_hold(uid, v_id::text, 3);
  if not coalesce((h->>'ok')::boolean, false) then perform public.api_error(402, h->>'msg', 'INSUFFICIENT_BALANCE'); end if;
  insert into public.mi_research (id, topic_id, question, requested_by) values (v_id, t.id, q, uid);
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.mi_research_cancel(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.mi_guard('market.manage'); r public.mi_research;
begin
  select * into r from public.mi_research where id = p_id for update;
  if r.id is null then perform public.api_error(404, '找不到研究', 'NOT_FOUND'); end if;
  perform public.mi_topic_guard(r.topic_id);
  if r.status = 'queued' then
    update public.mi_research set status = 'cancelled', finished_at = now(), cost_usd = 0 where id = p_id;
    perform public.mi_points_settle(p_id::text, 0);
  elsif r.status = 'running' then update public.mi_research set cancel_requested = true where id = p_id;
  else perform public.api_error(409, '這份研究已結束', 'DONE'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- 深度研究結束（Worker 0.57.1 起每件結束都呼叫）：記平台費用＋結算點數
create or replace function public.mi_research_record_cost(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.mi_research;
begin
  select * into r from public.mi_research where id = p_id;
  if r.id is null or r.status not in ('done', 'failed', 'cancelled') then return; end if;
  perform public.mi_points_settle(r.id::text, r.cost_usd);
  if coalesce(r.cost_usd, 0) <= 0 then return; end if;
  perform set_config('app.cost_sync', 'on', true);
  insert into public.cost_records (usage_date, service_id, item, model, usage_count, tokens, unit_cost, amount, currency, status, source, source_ref, note)
  values ((coalesce(r.finished_at, now()) at time zone 'Asia/Taipei')::date, 'google-gemini', 'AI 市場情報深度研究', r.agent, 1,
    nullif(coalesce((r.usage->>'total_input_tokens')::bigint, 0) + coalesce((r.usage->>'total_tool_use_tokens')::bigint, 0) + coalesce((r.usage->>'total_output_tokens')::bigint, 0) + coalesce((r.usage->>'total_thought_tokens')::bigint, 0), 0),
    r.cost_usd, r.cost_usd, 'USD', 'estimated', 'auto', 'mi_research:' || r.id,
    '依 token 用量（含讀取網頁）× Gemini 3.1 Pro 單價估算，未含 Google 搜尋次數')
  on conflict (source_ref) do update set usage_date = excluded.usage_date, tokens = excluded.tokens, unit_cost = excluded.unit_cost, amount = excluded.amount, updated_at = now();
  perform set_config('app.cost_sync', 'off', true);
end $$;

-- 研究領取：重試 3 次仍失敗的退回預扣
create or replace function public.mi_research_claim(p_worker text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.mi_research; f record;
begin
  for f in update public.mi_research set status = 'failed', error = '重試 3 次仍失敗', finished_at = now()
    where status in ('queued', 'running') and attempts >= 3 and coalesce(heartbeat_at, created_at) < now() - interval '3 minutes' returning id, cost_usd
  loop perform public.mi_points_settle(f.id::text, f.cost_usd); end loop;
  select * into r from public.mi_research
  where (status = 'queued' or (status = 'running' and coalesce(heartbeat_at, started_at) < now() - interval '3 minutes')) and attempts < 3
  order by created_at for update skip locked limit 1;
  if r.id is null then return null; end if;
  update public.mi_research set status = 'running', worker = p_worker, attempts = attempts + 1, started_at = coalesce(started_at, now()), heartbeat_at = now()
  where id = r.id returning * into r;
  return to_jsonb(r) || jsonb_build_object('topic', (select to_jsonb(t) - 'owner' from public.mi_topics t where t.id = r.topic_id));
end $$;

revoke all on function public.mi_points_hold(uuid, text, numeric), public.mi_points_settle(text, numeric) from public, anon, authenticated;

commit;
