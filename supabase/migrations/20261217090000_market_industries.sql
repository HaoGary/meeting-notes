-- ════════════════════════════════════════════════════════════════════
-- AI工具 › 競品分析 › 市場數據（第二階段：產業辨識與確認）
--   ca_projects.industries：使用者確認的產業（null = 尚未確認，市場數據不顯示）
--     { "codes": ["79"], "confirmedBy": "<uid>", "confirmedAt": "<ISO>" }
--   辨識結果（稅籍登記／AI 推薦）由 Worker 寫在 Master 的分析結果 data.industries，不另建資料表：
--     { "sites": [{ "siteId", "ban", "codes": [{ "code", "name" }] }], "suggested": [{ "code", "name", "source": "registry"|"ai", "reason" }] }
--   ca_industries(專案)：已確認的產業＋最新一次分析的辨識結果（檢視權限）
--   ca_set_industries(專案, 代碼)：確認產業（建立與執行權限）；最多 5 個、必須有消費資料，細類與 45／46、47／48 自動換成消費資料代碼
-- 既有欄位、ca_check_settings、ca_get 都不變。
-- ════════════════════════════════════════════════════════════════════

alter table public.ca_projects add column if not exists industries jsonb;

-- 產業代碼 → 名稱等資訊（沒有對應時名稱為 null）
create or replace function public.ca_industry_items(p_codes text[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', c, 'name', i.name, 'hasConsumption', coalesce(i.has_consumption, false)) order by o), '[]'::jsonb)
  from unnest(coalesce(p_codes, '{}')) with ordinality u(c, o)
  left join public.mk_industries i on i.code = c
$$;

create or replace function public.ca_industries(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r public.ca_projects; v_rec jsonb; v_run int;
begin
  perform public.ca_guard('ai.competitor_view');
  r := public.ca_project_row(p_id);
  select x.run_no, x.data->'industries' into v_run, v_rec from public.ca_results x
  where x.project_id = p_id and x.agent = 'master' and x.site_id is null and x.run_no > 0 and x.data ? 'industries'
  order by x.run_no desc limit 1;
  return jsonb_build_object(
    'confirmed', case when r.industries is null then null else jsonb_build_object(
      'items', public.ca_industry_items(array(select jsonb_array_elements_text(r.industries->'codes'))),
      'confirmedAt', r.industries->>'confirmedAt',
      'confirmedBy', (select p.name from public.profiles p where p.id::text = r.industries->>'confirmedBy')) end,
    'recognized', case when v_rec is null then null else v_rec || jsonb_build_object('runNo', v_run) end,
    'canEdit', public.has_perm('ai.competitor_manage')
  );
end $$;

create or replace function public.ca_set_industries(p_id uuid, p_codes text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.ca_guard('ai.competitor_manage'); r public.ca_projects := public.ca_project_row(p_id); v_codes text[]; v_bad text;
begin
  -- 細類（6 碼）與 45／46、47／48 換成消費資料代碼；去除重複、保留順序
  select coalesce(array_agg(c order by o), '{}') into v_codes from (
    select public.mk_consumption_code_of(btrim(x)) c, min(o) o
    from unnest(coalesce(p_codes, '{}')) with ordinality u(x, o) where nullif(btrim(x), '') is not null group by 1
  ) s;
  if cardinality(v_codes) = 0 then perform public.ca_error(422, '請至少選擇一個產業', 'VALIDATION', '{"errors":{"industries":"請至少選擇一個產業"}}'); end if;
  if cardinality(v_codes) > 5 then perform public.ca_error(422, '最多選擇 5 個產業', 'VALIDATION', '{"errors":{"industries":"最多選擇 5 個產業"}}'); end if;
  select c into v_bad from unnest(v_codes) c where not exists (select 1 from public.mk_industries i where i.code = c and i.has_consumption) limit 1;
  if v_bad is not null then
    perform public.ca_error(422, format('「%s」沒有電子發票消費資料，無法選擇', coalesce((select name from public.mk_industries where code = v_bad), v_bad)), 'VALIDATION',
      jsonb_build_object('errors', jsonb_build_object('industries', '所選產業沒有電子發票消費資料')));
  end if;
  update public.ca_projects set industries = jsonb_build_object('codes', to_jsonb(v_codes), 'confirmedBy', v_uid, 'confirmedAt', to_jsonb(now()))
  where id = p_id;
  return public.ca_industries(p_id);
end $$;

revoke all on function public.ca_industry_items(text[]) from public, anon, authenticated;
revoke all on function public.ca_industries(uuid) from public, anon;
revoke all on function public.ca_set_industries(uuid, text[]) from public, anon;
grant execute on function public.ca_industries(uuid), public.ca_set_industries(uuid, text[]) to authenticated;
-- Worker 讀取可選產業（service role 已可讀 mk_industries；這裡不需額外授權）
