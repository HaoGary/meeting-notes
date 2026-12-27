-- 競品分析 › 手動價格：可貼上整張價格表
-- - 只修改 ca_manual_prices（價格檢查）：每張截圖最多 50 筆（原 10 筆）；新增最高價 maxPrice（價格區間，如「約 $525–$1,679」，統計時用最低價）
-- - 不修改資料表結構與其他函式
create or replace function public.ca_manual_prices(p_prices jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare e jsonb; v_out jsonb := '[]'::jsonb; v_product text; v_spec text; v_price numeric; v_orig numeric; v_max numeric;
begin
  if p_prices is null or jsonb_typeof(p_prices) = 'null' then return '[]'::jsonb; end if;
  if jsonb_typeof(p_prices) <> 'array' then perform public.ca_error(422, '價格格式不正確', 'VALIDATION'); end if;
  if jsonb_array_length(p_prices) > 50 then perform public.ca_error(422, '價格最多 50 筆', 'VALIDATION'); end if;
  for e in select * from jsonb_array_elements(p_prices) loop
    if jsonb_typeof(e) <> 'object' then perform public.ca_error(422, '價格格式不正確', 'VALIDATION'); end if;
    v_product := nullif(btrim(regexp_replace(coalesce(e->>'product', ''), '[\x01-\x1f\x7f]', '', 'g')), '');
    v_spec := nullif(btrim(regexp_replace(coalesce(e->>'spec', ''), '[\x01-\x1f\x7f]', '', 'g')), '');
    if v_product is null then perform public.ca_error(422, '請填寫商品名稱', 'VALIDATION'); end if;
    if char_length(v_product) > 60 then perform public.ca_error(422, '商品名稱最多 60 字', 'VALIDATION'); end if;
    if char_length(coalesce(v_spec, '')) > 30 then perform public.ca_error(422, '規格最多 30 字', 'VALIDATION'); end if;
    begin v_price := (e->>'price')::numeric; exception when others then v_price := null; end;
    begin v_orig := nullif(e->>'originalPrice', '')::numeric; exception when others then v_orig := -1; end;
    begin v_max := nullif(e->>'maxPrice', '')::numeric; exception when others then v_max := -1; end;
    if v_price is null or v_price < 1 or v_price > 10000000 then perform public.ca_error(422, format('「%s」的價格需介於 1～10,000,000', v_product), 'VALIDATION'); end if;
    if v_max is not null and (v_max < v_price or v_max > 10000000) then perform public.ca_error(422, format('「%s」的最高價需不低於價格', v_product), 'VALIDATION'); end if;
    if v_orig is not null and (v_orig < v_price or v_orig > 10000000) then perform public.ca_error(422, format('「%s」的原價需不低於價格', v_product), 'VALIDATION'); end if;
    v_out := v_out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('product', v_product, 'spec', v_spec, 'price', round(v_price, 2), 'maxPrice', case when v_max > v_price then round(v_max, 2) end, 'originalPrice', round(v_orig, 2))));
  end loop;
  return v_out;
end $$;
