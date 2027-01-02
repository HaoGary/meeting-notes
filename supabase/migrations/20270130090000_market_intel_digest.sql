-- AI 市場情報：每週 AI 綜合分析（Worker 0.64.0；news 收集時每個主題每週最多產生一次）
-- 1. mi_topics 新增 digest（最新一次綜合分析，jsonb）、digest_at（產生時間）；可為空值，既有資料不受影響
-- 2. mi_topic_json 回傳 digest、digestAt（函式名稱、參數、權限不變）
-- Worker 以 service_role 寫入；前端只讀（沿用主題的既有權限）。可重複執行

alter table public.mi_topics add column if not exists digest jsonb;
alter table public.mi_topics add column if not exists digest_at timestamptz;

create or replace function public.mi_topic_json(t public.mi_topics) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'name', t.name, 'shared', t.shared, 'industries', t.industries, 'regions', t.regions, 'brands', t.brands,
    'products', t.products, 'keywords', t.keywords, 'excludes', t.excludes, 'sources', t.sources, 'frequency', t.frequency, 'alerts', t.alerts,
    'indicators', t.indicators, 'companies', t.companies, 'projectId', t.project_id, 'active', t.active,
    'mine', t.owner = auth.uid(), 'ownerName', (select name from public.profiles p where p.id = t.owner),
    'createdAt', public.ca_ms(t.created_at), 'updatedAt', public.ca_ms(t.updated_at),
    'digest', t.digest, 'digestAt', public.ca_ms(t.digest_at))
$$;

-- 檢查：兩個欄位都存在（應為 2）
select count(*) as digest_columns from information_schema.columns
 where table_schema = 'public' and table_name = 'mi_topics' and column_name in ('digest', 'digest_at');
