-- ════════════════════════════════════════════════════════════════════
-- AI工具 › 競品分析 › 單站分析快取（RAG 第 1 階段）
--   1. 新增 ca_site_cache：同一網站內容未變時沿用單站分析結果（網站架構、功能），不重複呼叫 AI
--      只有 Worker（service role）可讀寫；前端讀不到。到期資料由 Worker 清理程序刪除
--   2. ca_start_analysis 加上 p_no_cache（預設 false）：「不使用快取，全部重新分析」
--      只是多一個選填參數與 payload.noCache，其他檢查與流程不變
--   既有資料表結構不變。
-- ════════════════════════════════════════════════════════════════════

create table if not exists public.ca_site_cache (
  id             uuid primary key default gen_random_uuid(),
  origin         text not null,                 -- 網站網域（小寫、去掉 www.）
  agent          text not null check (agent in ('research', 'function')),
  model          text not null,
  fingerprint    text not null,                 -- 送給 AI 的文字內容＋指令＋輸出格式的雜湊值
  data           jsonb not null,                -- 單站分析結果
  page_paths     jsonb not null default '{}'::jsonb, -- 結果引用的 pageId → 網址路徑（沿用時換成新專案的頁面）
  source_project uuid references public.ca_projects(id) on delete set null,
  source_run     int,
  cost_usd       numeric(10, 4) not null default 0,
  hits           int not null default 0,
  last_hit_at    timestamptz,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null default now() + interval '30 days',
  unique (origin, agent, model, fingerprint)
);
create index if not exists ca_site_cache_expires_idx on public.ca_site_cache (expires_at);

alter table public.ca_site_cache enable row level security;
revoke all on public.ca_site_cache from public, anon, authenticated;
grant select, insert, update, delete on public.ca_site_cache to service_role;

-- 「不使用快取」選項：舊的單一參數版本換成有預設值的兩個參數版本（前端不傳時行為不變）
drop function if exists public.ca_start_analysis(uuid);
create function public.ca_start_analysis(p_id uuid, p_no_cache boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects; v_ai jsonb := public.ca_ai_status(); v_missing text;
begin
  select * into r from public.ca_projects where id = p_id for update;
  if not found then perform public.ca_error(404, '找不到這個分析專案', 'NOT_FOUND'); end if;
  if r.settings->>'mode' = 'shots' then
    if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中', 'CONFLICT'); end if;
    select string_agg(s.name, '、' order by s.sort) into v_missing from public.ca_sites s
    where s.project_id = p_id and not exists (select 1 from public.ca_pages g where g.site_id = s.id and g.source = 'manual' and g.status = 'done');
    if v_missing is not null then perform public.ca_error(409, format('請先為「%s」上傳至少 1 張截圖', v_missing), 'CONFLICT'); end if;
  else
    if r.status not in ('crawled', 'partial', 'completed') then perform public.ca_error(409, '請先完成網站擷取', 'CONFLICT'); end if;
    if not exists (select 1 from public.ca_sites where project_id = p_id and pages_done > 0) then perform public.ca_error(409, '沒有成功擷取的頁面，無法分析', 'CONFLICT'); end if;
  end if;
  if not coalesce((v_ai->'ai'->>'enabled')::boolean, false) then
    perform public.ca_error(409, 'AI 分析尚未啟用：' || coalesce(v_ai->'ai'->>'reason', ''), 'AI_DISABLED');
  end if;
  update public.ca_projects set run_no = run_no + 1, status = 'analyzing', updated_at = now(), updated_by = v_uid where id = p_id returning * into r;
  insert into public.ca_jobs (project_id, kind, run_no, payload) values (p_id, 'analyze', r.run_no, jsonb_build_object('budgetUsd', r.settings->'budgetUsd', 'noCache', coalesce(p_no_cache, false)));
  return public.ca_summary_json(r) || jsonb_build_object('dispatch', true);
end $$;
revoke all on function public.ca_start_analysis(uuid, boolean) from public, anon;
grant execute on function public.ca_start_analysis(uuid, boolean) to authenticated;
