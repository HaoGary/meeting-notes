-- 品牌與產品定位：AI 執行紀錄與費用記在 ca_agent_runs，agent = 'positioning'；結果存在 ca_results（agent = 'positioning'）
-- 只更新 agent 欄位的允許值（不改資料表結構）
alter table public.ca_agent_runs drop constraint if exists ca_agent_runs_agent_check;
alter table public.ca_agent_runs add constraint ca_agent_runs_agent_check
  check (agent = any (array['master', 'research', 'uiux', 'function', 'design', 'rwd', 'compare', 'optimize', 'market', 'threat', 'news', 'report', 'voc', 'positioning']));
