-- 刪除 mi_series 中 FinMind 來源的舊資料（FinMind 已移除：免費方案不含商用授權；Worker 0.63.0 起不再寫入）
-- 刪除前正式環境實查：FinMind TaiwanExchangeRate 4,018 筆、FinMind GoldPrice 254 筆，共 4,272 筆（約 300 kB）
-- 只刪 source 以「FinMind」開頭的資料列；其他來源（中央銀行、關務署、EIA、世界銀行、證交所）不受影響
-- 永久刪除、無法復原；可重複執行（第二次刪除 0 筆）。建議先執行 20270128090000_market_data_sources.sql

-- 刪除前：各來源筆數
select source, count(*) from public.mi_series where source like 'FinMind%' group by source order by source;

do $$
declare n int;
begin
  select count(*) into n from public.mi_series where source like 'FinMind%';
  -- 安全檢查：筆數明顯超出預期時停止（避免誤刪），請先確認再調整
  if n > 5000 then raise exception '預期約 4,272 筆，實際 % 筆，已停止刪除', n; end if;
  delete from public.mi_series where source like 'FinMind%';
  raise notice '已刪除 FinMind 舊資料 % 筆', n;
end $$;

-- 刪除後：FinMind 應為 0；其他來源筆數（應與刪除前相同）
select (select count(*) from public.mi_series where source like 'FinMind%') as finmind_rows,
       (select count(*) from public.mi_series where key like 'fx:%') as fx_rows,
       (select count(*) from public.mi_series where key like 'oil:%') as oil_rows,
       (select count(*) from public.mi_series where key = 'gold') as gold_rows,
       (select count(*) from public.mi_series where key like 'rev%') as revenue_rows;
