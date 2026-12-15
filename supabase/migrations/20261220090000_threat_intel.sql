-- ════════════════════════════════════════════════════════════════════
-- AI工具 › 競品分析 › 競品威脅分析與預警（Competitive Threat Intelligence）P0
--   1. ca_agent_runs 的 Agent 類型加上 threat（威脅 Agent 的執行紀錄與費用）；只放寬限制，不改既有資料
--   2. 新增資料表：ti_sources（資料來源登錄）、ti_runs（每次威脅分析）、ti_events（變動事件＝證據單位）、
--      ti_threats（威脅本體，跨期同一個 ID）、ti_threat_versions（每期評估結果）
--      前端不能直接讀寫（RLS 開啟、未授權 anon／authenticated）；Worker（service role）寫入；前端透過 RPC 讀取
--   3. RPC：ca_start_threat_analysis（沿用分析任務，payload.agents = ['threat']）、ca_threats、ca_threat_history
--   刪除專案時，事件、威脅與評估一併刪除；既有資料表結構不變
-- ════════════════════════════════════════════════════════════════════

-- ── 1. Agent 類型 ──
alter table public.ca_agent_runs drop constraint if exists ca_agent_runs_agent_check;
alter table public.ca_agent_runs add constraint ca_agent_runs_agent_check
  check (agent in ('master', 'research', 'uiux', 'function', 'design', 'rwd', 'compare', 'optimize', 'market', 'threat'));

-- ── 2. 資料表 ──
-- 資料來源登錄（跨國家、跨產業）：country = 'ALL' 表示不限國家；industries 空陣列表示不限產業
create table public.ti_sources (
  key         text primary key check (key ~ '^[a-z0-9_]{2,40}$'),
  name        text not null check (char_length(btrim(name)) between 1 and 80),
  country     text not null default 'ALL' check (country ~ '^([A-Z]{2}|ALL)$'),
  industries  text[] not null default '{}',
  kind        text not null check (kind in ('crawl', 'run_diff', 'gov', 'search')),
  tier        smallint not null check (tier between 1 and 5), -- 證據可信度等級（5 最高）
  method      text not null default '',
  update_freq text not null default '',
  license     text not null default '',
  url         text,
  enabled     boolean not null default true,
  sort        int not null default 0
);
insert into public.ti_sources (key, name, country, kind, tier, method, update_freq, license, url, sort) values
  ('run_diff', '歷次分析比對（功能檢核）', 'ALL', 'run_diff', 5, '比對同一專案前後兩次 AI 分析的功能檢核結果（依據為自行擷取的頁面與截圖）', '每次分析', '自有資料', null, 1),
  ('einvoice', '消費通路發票統計', 'TW', 'gov', 5, '財政部電子發票開放資料：同業電子發票金額年增率（電子發票口徑，不等於營業額）', '每月', '政府資料開放授權條款', 'https://www.einvoice.nat.gov.tw/portal/ods/ODS318E/einvoice_open_data', 2),
  ('tax_registry', '全國營業（稅籍）登記資料集', 'TW', 'gov', 5, '財政部稅籍登記：營業中家數（系統每月取快照）', '每月', '政府資料開放授權條款', 'https://data.gov.tw/dataset/9400', 3);

create table public.ti_runs (
  id               uuid primary key default gen_random_uuid(),
  project_id       uuid not null references public.ca_projects(id) on delete cascade,
  run_no           int not null check (run_no >= 1),
  analysis_run_no  int,                    -- 依據的競品分析次數
  trigger          text not null default 'manual' check (trigger in ('manual', 'scheduled')),
  status           text not null default 'running' check (status in ('running', 'done', 'failed')),
  event_count      int not null default 0,
  threat_count     int not null default 0,
  new_count        int not null default 0,
  upgraded_count   int not null default 0,
  cost_usd         numeric(10, 4) not null default 0,
  error            text,
  started_at       timestamptz not null default now(),
  finished_at      timestamptz,
  unique (project_id, run_no)
);

create table public.ti_events (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null references public.ca_projects(id) on delete cascade,
  site_id         uuid references public.ca_sites(id) on delete set null,
  source_key      text not null references public.ti_sources(key),
  kind            text not null check (kind in ('feature_added', 'feature_upgraded', 'feature_removed', 'page_added', 'price_changed', 'promotion',
                    'market_decline', 'new_registrations', 'closures', 'regulation', 'news', 'other')),
  subject         text not null default '',   -- 事件主體：功能名稱、行業代碼等（用於對應威脅）
  title           text not null check (char_length(btrim(title)) between 1 and 200),
  before_value    text,
  after_value     text,
  detail          jsonb not null default '{}'::jsonb,
  occurred_at     date,                        -- 事件日期（推估時為最晚可能日期）
  occurred_from   date,                        -- 推估區間的起點（例如上一次分析的日期）
  date_estimated  boolean not null default false,
  status          text not null default 'potential' check (status in ('confirmed', 'potential')),
  evidence        jsonb not null default '[]'::jsonb, -- [{ type, label, url, pageId, path, device, publishedAt, fetchedAt, tier }]
  fingerprint     text not null,
  detected_at     timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (project_id, fingerprint)
);
create index ti_events_project_idx on public.ti_events (project_id, occurred_at desc);

create table public.ti_threats (
  id                uuid primary key default gen_random_uuid(),
  project_id        uuid not null references public.ca_projects(id) on delete cascade,
  key               text not null,             -- 程式依事件主體產生的識別碼（跨期對應同一威脅）
  name              text not null check (char_length(btrim(name)) between 1 and 120),
  category          text not null check (category in ('new_feature', 'new_entrant', 'pricing', 'exposure', 'user_needs', 'industry_trend',
                      'technology', 'regulation', 'expansion', 'supply_chain')),
  force             text not null check (force in ('rivalry', 'new_entrants', 'substitutes', 'supplier', 'buyer', 'environment')),
  status            text not null check (status in ('confirmed', 'potential', 'inferred')),
  site_ids          uuid[] not null default '{}',
  markets           jsonb not null default '[]'::jsonb, -- [{ country, industry, name }]
  first_detected_at timestamptz not null default now(),
  latest_event_at   date,
  resolved_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (project_id, key)
);
create index ti_threats_project_idx on public.ti_threats (project_id);

create table public.ti_threat_versions (
  id                  uuid primary key default gen_random_uuid(),
  threat_id           uuid not null references public.ti_threats(id) on delete cascade,
  run_id              uuid not null references public.ti_runs(id) on delete cascade,
  likelihood          smallint not null check (likelihood between 1 and 5),
  impact              smallint not null check (impact between 1 and 5),
  credibility         smallint not null check (credibility between 1 and 5),
  score               smallint not null check (score between 1 and 25),
  level               text not null check (level in ('high', 'medium', 'low')),
  needs_verification  boolean not null default false,
  change              text not null default 'unchanged' check (change in ('new', 'upgraded', 'downgraded', 'unchanged')),
  basis               jsonb not null default '[]'::jsonb, -- 計分依據（套用的規則）
  impact_text         text not null default '',
  strategy            text not null default '',
  features            jsonb not null default '[]'::jsonb,
  validation          text not null default '',
  event_ids           uuid[] not null default '{}',
  created_at          timestamptz not null default now(),
  unique (threat_id, run_id)
);
create index ti_threat_versions_run_idx on public.ti_threat_versions (run_id);

alter table public.ti_sources enable row level security;
alter table public.ti_runs enable row level security;
alter table public.ti_events enable row level security;
alter table public.ti_threats enable row level security;
alter table public.ti_threat_versions enable row level security;
revoke all on public.ti_sources, public.ti_runs, public.ti_events, public.ti_threats, public.ti_threat_versions from anon, authenticated;
grant all on public.ti_sources, public.ti_runs, public.ti_events, public.ti_threats, public.ti_threat_versions to service_role;

-- ── 3. RPC ──
-- 只執行威脅分析：沿用目前的分析次數與結果（不新增一次競品分析）
create or replace function public.ca_start_threat_analysis(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects; v_ai jsonb := public.ca_ai_status();
begin
  select * into r from public.ca_projects where id = p_id for update;
  if not found then perform public.ca_error(404, '找不到這個分析專案', 'NOT_FOUND'); end if;
  if r.settings->>'mode' = 'shots' then perform public.ca_error(409, '截圖分析專案不提供威脅分析', 'CONFLICT'); end if;
  if r.status in ('crawling', 'analyzing') then perform public.ca_error(409, '專案正在執行中', 'CONFLICT'); end if;
  if r.run_no < 1 or not exists (select 1 from public.ca_results x where x.project_id = p_id and x.run_no = r.run_no) then
    perform public.ca_error(409, '請先完成 AI 分析', 'CONFLICT');
  end if;
  if not coalesce((v_ai->'ai'->>'enabled')::boolean, false) then
    perform public.ca_error(409, 'AI 分析尚未啟用：' || coalesce(v_ai->'ai'->>'reason', ''), 'AI_DISABLED');
  end if;
  update public.ca_projects set status = 'analyzing', updated_at = now(), updated_by = v_uid where id = p_id returning * into r;
  insert into public.ca_jobs (project_id, kind, run_no, payload)
  values (p_id, 'analyze', r.run_no, jsonb_build_object('budgetUsd', r.settings->'budgetUsd', 'agents', jsonb_build_array('threat')));
  return public.ca_summary_json(r) || jsonb_build_object('dispatch', true);
end $$;

-- 威脅清單（最新一期評估＋上一期分數）、事件與證據、最近一次執行
create or replace function public.ca_threats(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_run public.ti_runs;
begin
  perform public.ca_guard('ai.competitor_view');
  if not exists (select 1 from public.ca_projects where id = p_id) then perform public.ca_error(404, '找不到這個分析專案', 'NOT_FOUND'); end if;
  select * into v_run from public.ti_runs where project_id = p_id and status = 'done' order by run_no desc limit 1;
  return jsonb_build_object(
    'run', case when v_run.id is null then null else jsonb_build_object('id', v_run.id, 'runNo', v_run.run_no, 'analysisRunNo', v_run.analysis_run_no,
      'trigger', v_run.trigger, 'eventCount', v_run.event_count, 'threatCount', v_run.threat_count, 'newCount', v_run.new_count,
      'upgradedCount', v_run.upgraded_count, 'costUsd', v_run.cost_usd, 'finishedAt', v_run.finished_at) end,
    'lastRun', (select jsonb_build_object('runNo', x.run_no, 'status', x.status, 'error', x.error, 'startedAt', x.started_at, 'finishedAt', x.finished_at)
      from public.ti_runs x where x.project_id = p_id order by x.run_no desc limit 1),
    'threats', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'key', t.key, 'name', t.name, 'category', t.category, 'force', t.force, 'status', t.status,
        'siteIds', to_jsonb(t.site_ids), 'markets', t.markets, 'firstDetectedAt', t.first_detected_at,
        'latestEventAt', t.latest_event_at, 'resolvedAt', t.resolved_at,
        'likelihood', v.likelihood, 'impact', v.impact, 'credibility', v.credibility, 'score', v.score, 'level', v.level,
        'needsVerification', v.needs_verification, 'change', v.change, 'basis', v.basis, 'impactText', v.impact_text,
        'strategy', v.strategy, 'features', v.features, 'validation', v.validation, 'eventIds', to_jsonb(v.event_ids),
        'previous', (select jsonb_build_object('score', pv.score, 'level', pv.level, 'runNo', pr.run_no)
          from public.ti_threat_versions pv join public.ti_runs pr on pr.id = pv.run_id
          where pv.threat_id = t.id and pr.run_no < v_run.run_no order by pr.run_no desc limit 1)
      ) order by v.score desc, t.latest_event_at desc nulls last, t.name)
      from public.ti_threats t join public.ti_threat_versions v on v.threat_id = t.id and v.run_id = v_run.id
      where t.project_id = p_id
    ), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'siteId', e.site_id, 'source', e.source_key, 'kind', e.kind, 'subject', e.subject, 'title', e.title,
        'before', e.before_value, 'after', e.after_value, 'detail', e.detail, 'occurredAt', e.occurred_at, 'occurredFrom', e.occurred_from,
        'dateEstimated', e.date_estimated, 'status', e.status, 'evidence', e.evidence, 'detectedAt', e.detected_at
      ) order by e.occurred_at desc nulls last, e.detected_at desc)
      from (select * from public.ti_events where project_id = p_id order by occurred_at desc nulls last, detected_at desc limit 500) e
    ), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('key', s.key, 'name', s.name, 'kind', s.kind, 'tier', s.tier, 'url', s.url, 'license', s.license, 'method', s.method) order by s.sort)
      from public.ti_sources s where s.enabled), '[]'::jsonb)
  );
end $$;

-- 各期的高／中／低數量（歷史趨勢）
create or replace function public.ca_threat_history(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ca_guard('ai.competitor_view');
  if not exists (select 1 from public.ca_projects where id = p_id) then perform public.ca_error(404, '找不到這個分析專案', 'NOT_FOUND'); end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('runNo', r.run_no, 'finishedAt', r.finished_at,
      'high', (select count(*) from public.ti_threat_versions v where v.run_id = r.id and v.level = 'high'),
      'medium', (select count(*) from public.ti_threat_versions v where v.run_id = r.id and v.level = 'medium'),
      'low', (select count(*) from public.ti_threat_versions v where v.run_id = r.id and v.level = 'low')
    ) order by r.run_no)
    from public.ti_runs r where r.project_id = p_id and r.status = 'done'
  ), '[]'::jsonb);
end $$;

revoke all on function public.ca_start_threat_analysis(uuid), public.ca_threats(uuid), public.ca_threat_history(uuid) from public, anon;
grant execute on function public.ca_start_threat_analysis(uuid), public.ca_threats(uuid), public.ca_threat_history(uuid) to authenticated;
