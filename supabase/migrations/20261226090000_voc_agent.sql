-- 市場口碑（VOC）：AI 分類的執行紀錄與費用記在 ca_agent_runs，agent = 'voc'
-- 只更新 agent 欄位的允許值（不改資料表結構）
alter table public.ca_agent_runs drop constraint if exists ca_agent_runs_agent_check;
alter table public.ca_agent_runs add constraint ca_agent_runs_agent_check
  check (agent = any (array['master', 'research', 'uiux', 'function', 'design', 'rwd', 'compare', 'optimize', 'market', 'threat', 'news', 'report', 'voc']));
