-- 第 3 階段補強：情報列表回傳 AI 判斷的影響程度（aiImpact）
-- 原因：「機會與風險」矩陣的影響軸原本由重要性推回；AI 判斷影響「中」但只有單一來源的情報，重要性被降為「低」，推回時會被當成影響「低」
--       （正式環境 2027-01-01：23 則中有 9 則）
-- 變更：只重新定義 mi_items_list，多回傳 aiImpact；不改資料表、不改資料、權限與參數不變
create or replace function public.mi_items_list(p_topic uuid, p_days int default 30, p_region text default null, p_importance text default null, p_category text default null, p_hidden boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t public.mi_topics := public.mi_topic_guard(p_topic); v_days int := least(greatest(coalesce(p_days, 30), 1), 730);
begin
  if p_hidden and not public.has_perm('market.manage') then p_hidden := false; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'category', i.category, 'region', i.region, 'fact', i.fact, 'why', i.why,
      'impact', i.impact, 'opportunity', i.opportunity, 'risk', i.risk, 'action', i.action, 'gap', i.gap, 'importance', i.importance, 'stance', i.stance,
      'domains', i.domains, 'confirmed', i.domains >= 2, 'firstSeen', to_char(i.first_seen, 'YYYY-MM-DD'), 'lastSeen', to_char(i.last_seen, 'YYYY-MM-DD'),
      'hidden', i.hidden, 'model', i.model, 'aiImpact', i.ai_impact, 'updatedAt', public.ca_ms(i.updated_at),
      'sources', coalesce((select jsonb_agg(jsonb_build_object('title', a.title, 'url', a.url, 'domain', a.domain, 'date', to_char(a.published_at, 'YYYY-MM-DD')) order by a.published_at desc nulls last)
        from public.mi_articles a where a.id = any(i.article_ids)), '[]'::jsonb))
      order by case i.importance when 'high' then 0 when 'medium' then 1 else 2 end, i.last_seen desc nulls last)
    from public.mi_items i
    where i.topic_id = t.id and i.hidden = coalesce(p_hidden, false)
      and coalesce(i.last_seen, i.created_at::date) >= current_date - v_days
      and (p_region is null or i.region = p_region)
      and (p_importance is null or i.importance = p_importance)
      and (p_category is null or i.category = p_category)), '[]'::jsonb);
end $$;
