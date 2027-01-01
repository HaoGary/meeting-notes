-- AI 深度研究：修正平台費用寫入，並救回因此失敗的研究
-- 問題：Worker 0.56.0 研究完成後直接寫入 cost_records（source = auto），被 cost_records_guard 擋下（自動計算的費用只能由系統同步產生），
--       寫入失敗又讓整件研究被標記失敗，報告沒有存下來（Google 端的研究其實已完成）
-- 修正：
--   1. 新增 mi_research_record_cost(p_id)：只有 service role（Worker 0.56.1）可呼叫，比照 sync_platform_costs 以 app.cost_sync 通過保護，
--      依 mi_research.cost_usd 寫入或更新一筆平台費用（source_ref = mi_research:<id>，Google Gemini API）
--   2. 因這個錯誤失敗、且已有 Google 研究編號的研究改回「排隊中」，Worker 會依研究編號直接取回已完成的結果（不會重新研究、不會重複計費）
-- 不改資料表結構；只更新符合條件的研究紀錄
begin;

create or replace function public.mi_research_record_cost(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.mi_research; n int;
begin
  select * into r from public.mi_research where id = p_id;
  if r.id is null or coalesce(r.cost_usd, 0) <= 0 then return; end if;
  perform set_config('app.cost_sync', 'on', true);
  insert into public.cost_records (usage_date, service_id, item, model, usage_count, tokens, unit_cost, amount, currency, status, source, source_ref, note)
  values ((coalesce(r.finished_at, now()) at time zone 'Asia/Taipei')::date, 'google-gemini', 'AI 市場情報深度研究', r.agent, 1,
    nullif(coalesce((r.usage->>'total_input_tokens')::bigint, 0) + coalesce((r.usage->>'total_output_tokens')::bigint, 0) + coalesce((r.usage->>'total_thought_tokens')::bigint, 0), 0),
    r.cost_usd, r.cost_usd, 'USD', 'estimated', 'auto', 'mi_research:' || r.id,
    '依 token 用量 × Gemini 3.1 Pro 單價估算，未含 Google 搜尋次數')
  on conflict (source_ref) do update set usage_date = excluded.usage_date, tokens = excluded.tokens, unit_cost = excluded.unit_cost, amount = excluded.amount, updated_at = now();
  perform set_config('app.cost_sync', 'off', true);
end $$;
revoke all on function public.mi_research_record_cost(uuid) from public, anon, authenticated;
grant execute on function public.mi_research_record_cost(uuid) to service_role;

update public.mi_research
set status = 'queued', error = null, finished_at = null, heartbeat_at = null, attempts = 0, worker = null
where status = 'failed' and interaction_id is not null and error like 'cost_records research%';

commit;
