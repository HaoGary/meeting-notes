-- 威脅預警：新聞事件來源（Tavily 搜尋）
-- 變更內容（只新增或放寬，不改既有資料）：
--   1. ti_sources 新增 tavily_news（新聞，可信度等級 3）
--   2. ca_agent_runs 的 Agent 類型加上 news（新聞篩選的 AI 執行紀錄與費用）
--   3. ti_runs 新增 news_queries（每次威脅分析的新聞搜尋次數，用於追蹤 Tavily 額度）
-- 新聞版權屬原媒體：只保存標題、200 字以內摘要、連結與發布日期，不保存全文
insert into public.ti_sources (key, name, country, kind, tier, method, update_freq, license, url, sort) values
  ('tavily_news', '新聞（Tavily 搜尋）', 'TW', 'search', 3,
   '以競品名稱與產業組合關鍵字搜尋近一個月台灣新聞，由 AI 判斷是否與競品或產業直接相關並分類；單一媒體報導列為潛在',
   '每次威脅分析', 'Tavily API 服務條款；新聞版權屬原媒體，只保存標題、摘要與連結', 'https://tavily.com', 4)
on conflict (key) do nothing;

alter table public.ca_agent_runs drop constraint if exists ca_agent_runs_agent_check;
alter table public.ca_agent_runs add constraint ca_agent_runs_agent_check
  check (agent in ('master', 'research', 'uiux', 'function', 'design', 'rwd', 'compare', 'optimize', 'market', 'threat', 'news'));

alter table public.ti_runs add column if not exists news_queries int not null default 0 check (news_queries >= 0);
