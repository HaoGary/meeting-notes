-- 市場數據查詢加速（效能優化第 2 批）：只新增索引，不改資料表、資料與函式內容，查詢結果不變
--   mk_new_entrants 平均 1.7 秒、mk_overview 平均 0.4 秒，主要時間花在：
--   1. max(stat_date) 全表掃描 mk_business_setups（約 10 萬列）
--   2. 以 mk_consumption_code_of(industry_code) 篩選行業時用不到索引，每列都要計算
--   mk_consumption_code_of 是 IMMUTABLE，可以建立運算式索引，現有函式不必修改就會使用
-- 回滾：drop index if exists public.mk_business_setups_stat_date_idx, public.mk_business_setups_code_month_idx, public.mk_business_counts_date_code_idx;

create index if not exists mk_business_setups_stat_date_idx
  on public.mk_business_setups (stat_date);
create index if not exists mk_business_setups_code_month_idx
  on public.mk_business_setups (public.mk_consumption_code_of(industry_code), setup_month) include (businesses, city_name);
create index if not exists mk_business_counts_date_code_idx
  on public.mk_business_counts (stat_date, public.mk_consumption_code_of(industry_code)) include (businesses);

analyze public.mk_business_setups;
analyze public.mk_business_counts;
