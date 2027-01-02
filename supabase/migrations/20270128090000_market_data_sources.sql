-- AI 市場情報 › 市場數據：資料來源整理（Worker 0.62.0 之後）
-- 1. mi_series_get、mi_indicator_list 不再回傳 FinMind 來源的舊資料
--    （FinMind 免費方案不含商用授權；原本由前端過濾，改在資料庫端排除，也減少傳輸量：實測旅遊業主題近 3 年低頻指標 82KB → 34KB）
--    舊資料仍保留在 mi_series，不刪除；函式名稱、參數、權限與回傳格式都不變
-- 2. 指標清單（mi_indicators）的來源、說明改為目前實際使用的來源（只改 11 筆的 source、note 兩個文字欄位）
-- 可重複執行。回復方式見檔案最後（取得 FinMind 商用授權、設定 FINMIND_ENABLED=1 時使用）

-- 1-1 指標目錄（含最新值與日期）：最新值不取 FinMind
create or replace function public.mi_indicator_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.mi_guard();
  return coalesce((select jsonb_agg(jsonb_build_object('key', i.key, 'category', i.category, 'name', i.name, 'unit', i.unit, 'source', i.source, 'note', i.note,
      'latest', l.value, 'latestDate', to_char(l.date, 'YYYY-MM-DD')) order by i.sort)
    from public.mi_indicators i
    left join lateral (select s.value, s.date from public.mi_series s where s.key = i.key and s.source not like 'FinMind%' order by s.date desc limit 1) l on true), '[]'::jsonb);
end $$;

-- 1-2 時間序列：最多 20 個指標、最長 5 年；不回傳 FinMind 來源的資料點
create or replace function public.mi_series_get(p_keys text[], p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_to date := coalesce(p_to, current_date); v_from date := coalesce(p_from, coalesce(p_to, current_date) - 365);
begin
  perform public.mi_guard();
  if cardinality(coalesce(p_keys, '{}')) = 0 then return '[]'::jsonb; end if;
  if cardinality(p_keys) > 20 then perform public.api_error(422, '一次最多 20 個指標', 'TOO_MANY'); end if;
  if v_from > v_to then perform public.api_error(422, '開始日期不能晚於結束日期', 'BAD_RANGE'); end if;
  if v_to - v_from > 1830 then v_from := v_to - 1830; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', k,
      'source', (select max(source) from public.mi_series s where s.key = k and s.date between v_from and v_to and s.source not like 'FinMind%'),
      'points', coalesce((select jsonb_agg(jsonb_build_array(to_char(s.date, 'YYYY-MM-DD'), s.value, nullif(s.extra, '{}'::jsonb)) order by s.date)
        from public.mi_series s where s.key = k and s.date between v_from and v_to and s.source not like 'FinMind%'), '[]'::jsonb)))
    from unnest(p_keys) k), '[]'::jsonb);
end $$;

-- 2 指標來源與說明
update public.mi_indicators set source = '中央銀行 銀行間收盤匯率', note = '每日收盤匯率' where key = 'fx:USD';
update public.mi_indicators set source = '關務署 每旬報關匯率', note = '臺灣銀行賣出匯率，每旬一筆'
  where key in ('fx:JPY', 'fx:CNY', 'fx:EUR', 'fx:KRW', 'fx:HKD', 'fx:THB', 'fx:SGD');
update public.mi_indicators set source = '美國能源資訊署 EIA（經 FRED）', note = '現貨價，約延遲數個工作天' where key in ('oil:Brent', 'oil:WTI');
update public.mi_indicators set source = '世界銀行 商品價格（Pink Sheet）', note = '月平均價，CC BY 4.0' where key = 'gold';

-- 檢查：FinMind 以外的來源筆數（應全部大於 0）、指標清單已沒有 FinMind
select (select count(*) from public.mi_indicators where source like 'FinMind%') as indicators_finmind,
       (select count(*) from public.mi_series where key like 'fx:%' and source not like 'FinMind%') as fx_rows,
       (select count(*) from public.mi_series where key like 'oil:%' and source not like 'FinMind%') as oil_rows,
       (select count(*) from public.mi_series where key = 'gold' and source not like 'FinMind%') as gold_rows;

-- ── 回復方式（取得 FinMind 商用授權後）：執行 20270116100000_market_intel.sql 中 mi_indicator_list、mi_series_get 的原始定義，
--    並把 mi_indicators 的 source、note 改回（fx:* → 'FinMind TaiwanExchangeRate'／'臺灣銀行即期賣出匯率'；
--    oil:* → 'FinMind CrudeOilPrices'／'現貨價，約延遲一週'；gold → 'FinMind GoldPrice'／'取每日最後一筆報價'）
