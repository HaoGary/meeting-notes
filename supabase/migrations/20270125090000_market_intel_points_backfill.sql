-- 補扣：AI 市場情報在扣點上線前（20270124090000 執行前）的使用
-- 範圍：沒有預扣紀錄、費用 > 0 的新聞收集（mi_runs，未執行的不算）與深度研究（mi_research）
--   扣點對象與規則同 20270124090000：手動更新與研究扣送出者，排程扣主題建立者
--   金額＝費用（美金）× 目前匯率 × 目前加成倍率（與結算相同的 wallet_twd 四捨五入）
-- 記錄方式：
--   * ai_wallet_holds 建立一筆「已結算」的紀錄（ref＝紀錄 id），AI 使用歷程的扣點欄會顯示金額
--   * 點數明細記為「調整」，備註「補扣：…（扣點上線前的使用）」
--   * 點數不足時不足的部分記為欠款（與結算補扣相同的規則）
-- 可重複執行：已有預扣紀錄的不會重複扣；執行後最後一段會列出本次補扣的明細
-- 2027-01-01 預估：6 筆（新聞收集 5 筆 US$0.3592、深度研究 1 筆 US$1.1029），同一位使用者，約 NT$53
begin;

drop table if exists pg_temp.mi_backfill;
create temporary table mi_backfill (tool_ref text, user_id uuid, usd numeric, twd numeric, note text);

do $$
declare x record; v_rate numeric := public.wallet_rate(); v_markup numeric := coalesce((public.wallet_cfg()->>'markup')::numeric, 1); v_twd numeric; v_alloc jsonb;
begin
  for x in
    select r.id::text as ref, coalesce(r.requested_by, t.owner) as user_id, r.cost_usd as usd,
           '補扣：AI 市場情報新聞收集（' || t.name || case r.trigger when 'manual' then '' else '，排程' end || '，扣點上線前的使用）' as note
    from public.mi_runs r join public.mi_topics t on t.id = r.topic_id
    where r.status in ('done', 'failed') and coalesce(r.cost_usd, 0) > 0
      and not exists (select 1 from public.ai_wallet_holds h where h.tool = 'market_intel' and h.ref = r.id::text)
    union all
    select d.id::text, d.requested_by, d.cost_usd,
           '補扣：AI 市場情報深度研究（' || left(d.question, 30) || '，扣點上線前的使用）'
    from public.mi_research d
    where d.status in ('done', 'failed', 'cancelled') and coalesce(d.cost_usd, 0) > 0
      and not exists (select 1 from public.ai_wallet_holds h where h.tool = 'market_intel' and h.ref = d.id::text)
  loop
    continue when x.user_id is null;
    perform public.wallet_lock(x.user_id);
    perform public.wallet_maintain(x.user_id);
    v_twd := public.wallet_twd(x.usd, v_rate, v_markup);
    v_alloc := public.wallet_take(x.user_id, v_twd);
    insert into public.ai_wallet_holds (user_id, tool, ref, amount, charged, usd_est, usd_actual, rate, markup, allocations, status, finished_at)
    values (x.user_id, 'market_intel', x.ref, v_twd, v_twd, x.usd, x.usd, v_rate, v_markup, v_alloc, 'settled', now());
    perform public.wallet_log(x.user_id, 'adjust', -v_twd, 'market_intel', x.ref, x.usd, v_rate, v_markup, null, x.note, null);
    insert into mi_backfill values (x.ref, x.user_id, x.usd, v_twd, x.note);
  end loop;
end $$;

commit;

-- 本次補扣明細
select (select name from public.profiles p where p.id = b.user_id) as 使用者, b.note as 項目, round(b.usd, 4) as 美金, b.twd as 扣點_NT,
       public.wallet_available(b.user_id) as 目前可用點數
from mi_backfill b order by b.user_id, b.twd desc;
