-- ════════════════════════════════════════════════════════════════════
-- Notion 文件同步：例外處理強化（程式碼審查後修正）
--
-- 1. 執行被中斷（逾時、記憶體不足等，ns_finish 沒有被呼叫）時：
--    下次領取同一任務前，把殘留的「同步中」紀錄改為失敗（INTERRUPTED），並計入連續失敗次數；
--    連續失敗 3 次 → 任務狀態「同步失敗」，停止排程（與一般失敗相同規則），避免每 10 分鐘無限重跑。
-- 2. 連結紀錄被刪除時（中斷連結、帳號刪除連帶刪除），一併刪除 Vault 中的加密授權憑證；
--    並清除先前已遺留、沒有被任何連結使用的憑證。
--
-- 只修改 ns_claim 函式並新增一個觸發器；不修改資料表結構、不影響其他功能。
-- 執行方式：Supabase Dashboard → SQL Editor 貼上執行（可重複執行）。
-- ════════════════════════════════════════════════════════════════════

-- ── 1. 領取任務：先處理被中斷的執行 ──────────────────────
create or replace function public.ns_claim(p_task uuid default null, p_limit int default 5) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare out jsonb := '[]'::jsonb; t public.ns_tasks; v_run bigint; v_lock uuid; v_trigger text; v_stale int; v_fail int;
begin
  for t in
    select * from public.ns_tasks
    where (lock_until is null or lock_until < now())
      and case when p_task is not null then id = p_task and run_requested
               else (status = 'active' and next_run_at <= now()) or run_requested end
    order by run_requested desc, next_run_at nulls last
    limit least(greatest(coalesce(p_limit, 5), 1), 20)
    for update skip locked
  loop
    -- 上次執行沒有結束（鎖已過期）：紀錄改為失敗並計入連續失敗次數
    update public.ns_runs set result = 'failed', finished_at = now(), error_code = 'INTERRUPTED',
      message = '執行中斷（可能逾時或內容過大），已重新排入'
    where task_id = t.id and result = 'running';
    get diagnostics v_stale = row_count;
    if v_stale > 0 then
      v_fail := t.failures + 1;
      if v_fail >= 3 and not t.run_requested then
        update public.ns_tasks set failures = v_fail, status = 'error', next_run_at = null,
          last_error = '連續 3 次執行中斷（可能逾時或內容過大），已停止排程；請縮小頁面內容後按「重新啟用排程」',
          lock_token = null, lock_until = null, updated_at = now()
        where id = t.id;
        continue;
      end if;
      update public.ns_tasks set failures = v_fail, last_error = '上次執行中斷（可能逾時或內容過大）', updated_at = now()
      where id = t.id;
      t.failures := v_fail;
    end if;

    v_lock := gen_random_uuid();
    v_trigger := case when t.run_requested then 'manual' when t.failures > 0 then 'retry' else 'schedule' end;
    update public.ns_tasks set lock_token = v_lock, lock_until = now() + interval '10 minutes', run_requested = false, last_run_at = now()
    where id = t.id;
    insert into public.ns_runs (task_id, trigger) values (t.id, v_trigger) returning id into v_run;
    out := out || jsonb_build_object('runId', v_run, 'lockToken', v_lock, 'trigger', v_trigger, 'taskId', t.id, 'ownerId', t.owner_id,
      'name', t.name, 'notionPageId', t.notion_page_id, 'folderId', t.folder_id, 'docId', t.doc_id, 'syncedName', t.synced_name,
      'contentHash', t.content_hash, 'notionEditedAt', t.notion_edited_at);
  end loop;
  return out;
end $$;

revoke execute on function public.ns_claim(uuid, int) from public, anon, authenticated;
grant execute on function public.ns_claim(uuid, int) to service_role;

-- ── 2. 刪除連結時一併刪除 Vault 憑證 ─────────────────────
create or replace function public.ns_connections_drop_secret() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return old;
end $$;
revoke execute on function public.ns_connections_drop_secret() from public, anon, authenticated;

drop trigger if exists ns_connections_drop_secret on public.ns_connections;
create trigger ns_connections_drop_secret after delete on public.ns_connections
  for each row execute function public.ns_connections_drop_secret();

-- 清除已遺留的憑證（名稱為 ns_notion_<使用者 ID>／ns_google_<使用者 ID>，且沒有連結使用）
delete from vault.secrets s
where s.name ~ '^ns_(notion|google)_[0-9a-f-]{36}$'
  and not exists (select 1 from public.ns_connections c where c.secret_id = s.id);
