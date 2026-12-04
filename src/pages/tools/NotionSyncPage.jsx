// 文件工具 › Notion 文件同步：帳號連線、同步任務列表
// 第一階段：Notion → Google 文件單向同步；定時同步（每 5 分鐘檢查到期任務）＋手動同步
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, FormControlLabel, IconButton, InputAdornment, Link, ListItemIcon, Menu, MenuItem, Paper,
  Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import Add from '@mui/icons-material/Add';
import Search from '@mui/icons-material/Search';
import MoreVert from '@mui/icons-material/MoreVert';
import SyncOutlined from '@mui/icons-material/SyncOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import PauseCircleOutline from '@mui/icons-material/PauseCircleOutline';
import PlayCircleOutline from '@mui/icons-material/PlayCircleOutline';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import ArticleOutlined from '@mui/icons-material/ArticleOutlined';
import AddToDriveOutlined from '@mui/icons-material/AddToDriveOutlined';
import CloudSyncOutlined from '@mui/icons-material/CloudSyncOutlined';
import EditNoteOutlined from '@mui/icons-material/EditNoteOutlined';
import PageHeader from '../../components/common/PageHeader';
import PageError from '../../components/common/PageError';
import FilterBar from '../../components/common/FilterBar';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { AppDialog, ConfirmDialog, fmtRel, loadErrorMessage, useToast } from '../../components/common/ui';
import { useDevice } from '../../hooks/useDevice';
import { IS_SUPABASE } from '../../services/config';
import { TASK_STATUS, fmtUntil, scheduleLabel, taskState } from '../../features/notion-sync/constants';
import { StateChip, TaskDetailDialog, TaskDialog } from '../../features/notion-sync/dialogs';

const CRUMBS = [{ label: '文件工具' }, { label: 'Notion 文件同步' }];
const POLL_MS = 2500;
const PROVIDERS = [
  { key: 'notion', name: 'Notion', icon: ArticleOutlined, desc: '讀取你分享給本系統整合的頁面（唯讀）' },
  { key: 'google', name: 'Google 雲端硬碟', icon: AddToDriveOutlined, desc: '只能存取你選擇的資料夾與本系統建立的文件' },
];
const AUTH_RESULT = {
  notion_ok: ['已連結 Notion', 'success'], google_ok: ['已連結 Google', 'success'],
  notion_denied: ['已取消 Notion 授權', 'info'], google_denied: ['已取消 Google 授權', 'info'],
  notion_failed: ['Notion 授權失敗，請再試一次', 'error'], google_failed: ['Google 授權失敗，請再試一次', 'error'],
  google_scope: ['請在 Google 授權畫面勾選「查看、編輯、建立及刪除這個應用程式使用的 Google 雲端硬碟檔案」', 'error'],
};

function ConnectionCard({ p, conn, busy, onConnect, onDisconnect }) {
  const Icon = p.icon;
  const ok = conn?.status === 'ok';
  const invalid = conn && !ok;
  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 1.5, flex: 1, minWidth: 0, display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
      <Box sx={{ width: 40, height: 40, borderRadius: 2, bgcolor: '#f3f4f6', display: 'grid', placeItems: 'center', flex: 'none' }}><Icon sx={{ color: 'text.secondary' }} /></Box>
      <Box flex={1} minWidth={0}>
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
          <Typography fontWeight={700} fontSize={15}>{p.name}</Typography>
          <Chip size="small" label={ok ? '已連結' : invalid ? '授權失效' : '未連結'} sx={{ height: 20, fontSize: 11.5, fontWeight: 600, borderRadius: 1,
            color: ok ? '#047857' : invalid ? '#b91c1c' : 'text.secondary', bgcolor: ok ? '#ecfdf5' : invalid ? '#fef2f2' : '#f3f4f6' }} />
        </Stack>
        <Typography fontSize={13} color={conn ? 'text.primary' : 'text.secondary'} noWrap title={conn?.label}>{conn ? conn.label : p.desc}</Typography>
        {conn && <Typography fontSize={12} color="text.disabled">{p.desc}</Typography>}
      </Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={0.75} sx={{ flex: 'none' }}>
        {(!conn || invalid) && <Button variant="contained" size="small" onClick={onConnect} disabled={busy}>{busy ? <CircularProgress size={16} color="inherit" /> : invalid ? '重新連結' : '連結'}</Button>}
        {conn && <Button size="small" color="inherit" onClick={onDisconnect} disabled={busy} sx={{ color: 'text.secondary' }}>中斷連結</Button>}
      </Stack>
    </Paper>
  );
}

export default function NotionSyncPage({ api }) {
  const toast = useToast();
  const { isMobile } = useDevice();
  const [status, setStatus] = useState(null);
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState('');
  const [editor, setEditor] = useState(null);       // { task } | { task: null }
  const [detail, setDetail] = useState(null);       // taskId
  const [menu, setMenu] = useState(null);
  const [del, setDel] = useState(null);
  const [trashDoc, setTrashDoc] = useState(false);
  const [disc, setDisc] = useState(null);
  const [tick, setTick] = useState(0);

  const loadStatus = useCallback(() => api.notionSync.status().then(setStatus), [api]);
  const load = useCallback(() => api.notionSync.list().then(setList), [api]);
  useEffect(() => {
    Promise.all([loadStatus(), load()]).catch((e) => setError(loadErrorMessage(e, { forbidden: '沒有「Notion 文件同步」權限' })));
  }, [load, loadStatus]);
  // 授權完成後導回：?ns_auth=notion_ok 等，顯示結果後從網址移除
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const r = AUTH_RESULT[params.get('ns_auth')];
    if (!r) return;
    toast(r[0], r[1]);
    params.delete('ns_auth');
    const qs = params.toString();
    history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
  }, [toast]);
  // 有同步中或等待執行的任務時定期更新
  const active = list?.some((t) => t.running || t.runRequested);
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => { load().catch(() => {}); }, POLL_MS);
    return () => clearInterval(timer);
  }, [active, load]);

  const conns = status?.connections || {};
  const ready = ['notion', 'google'].every((k) => conns[k]?.status === 'ok');
  const filtered = useMemo(() => {
    const k = q.trim().toLowerCase();
    return (list || []).filter((t) => (!filter || taskState(t) === filter)
      && (!k || t.name.toLowerCase().includes(k) || (t.notionTitle || '').toLowerCase().includes(k) || (t.folderName || '').toLowerCase().includes(k)));
  }, [list, q, filter]);

  const act = async (fn, okMsg) => {
    try { const r = await fn(); if (okMsg) toast(okMsg); await load(); return r; } catch (e) { toast(e.message, 'error'); return null; }
  };
  const connect = async (provider) => {
    setBusy(provider);
    try { await api.notionSync.connect(provider); await loadStatus(); if (!IS_SUPABASE) toast(`已連結 ${provider === 'notion' ? 'Notion' : 'Google'}（模擬）`); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(''); }
  };
  const disconnect = async () => {
    const provider = disc; setDisc(null); setBusy(provider);
    try { setStatus(await api.notionSync.disconnect(provider)); toast('已中斷連結'); } catch (e) { toast(e.message, 'error'); } finally { setBusy(''); }
  };
  const runNow = (t) => act(async () => { const r = await api.notionSync.runNow(t.id); if (r?.queued) toast('已排入同步，5 分鐘內執行'); return r; }, null);
  const remove = async () => {
    const t = del; setDel(null);
    const r = await act(() => api.notionSync.remove(t.id, { trashDoc }), null);
    if (r) toast(r.trashed ? `已刪除任務，Google 文件已移到垃圾桶` : `已刪除任務「${t.name}」，Google 文件已保留`);
  };

  if (error) return <PageError crumbs={CRUMBS} title="Notion 文件同步" message={error} />;

  const docCell = (t) => (t.docUrl
    ? <Link href={t.docUrl} target="_blank" rel="noreferrer" fontSize={13.5} underline="hover">開啟文件</Link>
    : <Typography fontSize={13} color="text.disabled">首次同步後建立</Typography>);
  const nameCell = (t) => (
    <Box minWidth={0}>
      <Stack direction="row" gap={1} alignItems="center">
        <Link component="button" underline="hover" color="text.primary" onClick={() => setDetail(t.id)} sx={{ fontSize: 14, fontWeight: 600, textAlign: 'left' }}>{t.name}</Link>
        {t.demo && <Typography component="span" fontSize={11} fontWeight={600} sx={{ px: 0.75, borderRadius: 1, bgcolor: '#f3f4f6', color: 'text.secondary' }}>示範</Typography>}
      </Stack>
      <Typography fontSize={12} color="text.disabled" noWrap title={`Notion：${t.notionTitle}・資料夾：${t.folderName}`}>Notion：{t.notionTitle || '—'}・{t.folderName || '資料夾'}</Typography>
    </Box>
  );
  const stateCell = (t) => (
    <Box minWidth={0}>
      <StateChip task={t} />
      {t.lastError && taskState(t) !== 'running' && <Typography fontSize={12} color={t.status === 'error' ? 'error.main' : 'warning.dark'} sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>{t.lastError}</Typography>}
    </Box>
  );
  const lastCell = (t) => (
    <Box>
      <Typography fontSize={13.5}>{t.lastSuccessAt ? fmtRel(t.lastSuccessAt) : '—'}</Typography>
      {t.status === 'active' && t.nextRunAt && taskState(t) !== 'running' && <Typography fontSize={12} color="text.disabled">下次：{fmtUntil(t.nextRunAt)}</Typography>}
    </Box>
  );
  const actions = (t) => (
    <Stack direction="row" gap={0.25} justifyContent="flex-end">
      <Tooltip title={taskState(t) === 'running' ? '同步中' : '立即同步'}>
        <span><IconButton size="small" aria-label={`立即同步：${t.name}`} disabled={taskState(t) === 'running' || !ready} onClick={() => runNow(t)}><SyncOutlined fontSize="small" /></IconButton></span>
      </Tooltip>
      <IconButton size="small" aria-label={`${t.name} 更多操作`} onClick={(e) => setMenu({ el: e.currentTarget, t })}><MoreVert fontSize="small" /></IconButton>
    </Stack>
  );

  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={CRUMBS} title="Notion 文件同步" subtitle="把 Notion 頁面同步成 Google 文件；Notion 內容有變更時，自動更新同一份文件。" />
      <Stack gap={2} sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12 }}>
        {!IS_SUPABASE && <Alert severity="warning" sx={{ '& .MuiAlert-message': { fontSize: 13 } }}><b>預覽模式</b>・不會連線到 Notion 與 Google，授權、資料夾選擇與同步都是模擬流程。「示範」任務為範例資料。</Alert>}

        <Box>
          <Typography fontWeight={700} fontSize={15} mb={1}>帳號連結</Typography>
          <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5}>
            {PROVIDERS.map((p) => status
              ? <ConnectionCard key={p.key} p={p} conn={conns[p.key]} busy={busy === p.key} onConnect={() => connect(p.key)} onDisconnect={() => setDisc(p.key)} />
              : <Skeleton key={p.key} variant="rounded" height={76} sx={{ flex: 1 }} />)}
          </Stack>
          {status && !ready && <Typography fontSize={12.5} color="text.secondary" mt={1}>兩個帳號都連結後才能建立同步任務。授權憑證加密存放在系統後端，不會出現在瀏覽器。</Typography>}
        </Box>

        <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
          <FilterBar activeCount={filter ? 1 : 0}
            search={<TextField fullWidth placeholder="搜尋任務、Notion 頁面或資料夾" value={q} onChange={(e) => setQ(e.target.value)}
              slotProps={{ input: { startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }, htmlInput: { 'aria-label': '搜尋同步任務' } }} />}
            filters={[
              <TextField key="s" select fullWidth value={filter} onChange={(e) => setFilter(e.target.value)} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '狀態篩選' } } }}>
                <MenuItem value="">所有狀態</MenuItem>
                {Object.entries(TASK_STATUS).map(([k, s]) => <MenuItem key={k} value={k}>{s.label}</MenuItem>)}
              </TextField>,
            ]}
            action={(
              <Tooltip title={ready ? '' : '請先連結 Notion 與 Google 帳號'}>
                <span><Button variant="contained" startIcon={<Add />} disabled={!ready} onClick={() => setEditor({ task: null })}>新增同步任務</Button></span>
              </Tooltip>
            )} />

          {list && !list.length ? (
            <Stack alignItems="center" textAlign="center" gap={1} sx={{ py: 7, px: 2, borderTop: 1, borderColor: 'divider' }}>
              <CloudSyncOutlined sx={{ fontSize: 40, color: 'text.disabled' }} />
              <Typography fontWeight={700} fontSize={16}>還沒有同步任務</Typography>
              <Typography fontSize={13.5} color="text.secondary" maxWidth={480}>{ready ? '新增任務後，輸入 Notion 頁面網址並選擇 Google Drive 資料夾，系統會建立 Google 文件並定時更新。' : '先在上方連結 Notion 與 Google 帳號。'}</Typography>
            </Stack>
          ) : isMobile ? (
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, borderTop: 1, borderColor: 'divider' }}>
              {!list && [0, 1].map((i) => <Box component="li" key={i} sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}><Skeleton width="50%" /><Skeleton width="80%" /></Box>)}
              {filtered.map((t) => (
                <Box component="li" key={t.id} sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                  <Stack direction="row" gap={1} alignItems="flex-start"><Box flex={1} minWidth={0}>{nameCell(t)}</Box><Box sx={{ mr: -1, mt: -0.5 }}>{actions(t)}</Box></Stack>
                  <Box sx={{ display: 'grid', gridTemplateColumns: '72px 1fr', alignItems: 'center', columnGap: 1.5, rowGap: 1, mt: 1 }}>
                    <Typography fontSize={12.5} color="text.disabled">狀態</Typography>{stateCell(t)}
                    <Typography fontSize={12.5} color="text.disabled">頻率</Typography><Typography fontSize={13.5}>{scheduleLabel(t.schedule)}</Typography>
                    <Typography fontSize={12.5} color="text.disabled">最後同步</Typography>{lastCell(t)}
                    <Typography fontSize={12.5} color="text.disabled">文件</Typography>{docCell(t)}
                  </Box>
                </Box>
              ))}
              {list && !filtered.length && <Box component="li" sx={{ py: 6, textAlign: 'center', color: 'text.disabled' }}>沒有符合條件的任務</Box>}
            </Box>
          ) : (
            <TableContainer>
              <Table sx={{ minWidth: 900, tableLayout: 'fixed', '& th': tableHeadCellSx }}>
                <TableHead>
                  <TableRow>
                    <TableCell>任務</TableCell>
                    <TableCell sx={{ width: 120 }}>Google 文件</TableCell>
                    <TableCell sx={{ width: 120 }}>同步頻率</TableCell>
                    <TableCell sx={{ width: 220 }}>狀態</TableCell>
                    <TableCell sx={{ width: 130 }}>最後同步</TableCell>
                    <TableCell sx={{ width: 88 }} />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {!list && [0, 1].map((i) => <TableRow key={i}>{[0, 1, 2, 3, 4, 5].map((c) => <TableCell key={c}><Skeleton /></TableCell>)}</TableRow>)}
                  {filtered.map((t) => (
                    <TableRow key={t.id} hover>
                      <TableCell>{nameCell(t)}</TableCell>
                      <TableCell>{docCell(t)}</TableCell>
                      <TableCell sx={{ fontSize: 13.5 }}>{scheduleLabel(t.schedule)}</TableCell>
                      <TableCell>{stateCell(t)}</TableCell>
                      <TableCell>{lastCell(t)}</TableCell>
                      <TableCell align="right">{actions(t)}</TableCell>
                    </TableRow>
                  ))}
                  {list && !filtered.length && <TableRow><TableCell colSpan={6} sx={{ py: 6, textAlign: 'center', color: 'text.disabled' }}>沒有符合條件的任務</TableCell></TableRow>}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Paper>
        <Typography fontSize={12.5} color="text.disabled">同步是單向的（Notion → Google 文件）。Google 文件裡的修改會在下次同步時被覆蓋；Notion 內容沒有變更時不會更新文件。</Typography>
      </Stack>

      <Menu anchorEl={menu?.el} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem onClick={() => { setDetail(menu.t.id); setMenu(null); }}><ListItemIcon><HistoryOutlined fontSize="small" /></ListItemIcon>執行紀錄</MenuItem>
        <MenuItem onClick={() => { setEditor({ task: menu.t }); setMenu(null); }}><ListItemIcon><EditOutlined fontSize="small" /></ListItemIcon>編輯</MenuItem>
        {menu?.t.status === 'paused'
          ? <MenuItem onClick={() => { const t = menu.t; setMenu(null); act(() => api.notionSync.setPaused(t.id, false), '已繼續同步'); }}><ListItemIcon><PlayCircleOutline fontSize="small" /></ListItemIcon>繼續同步</MenuItem>
          : <MenuItem onClick={() => { const t = menu.t; setMenu(null); act(() => api.notionSync.setPaused(t.id, true), '已暫停同步'); }}><ListItemIcon><PauseCircleOutline fontSize="small" /></ListItemIcon>{menu?.t.status === 'error' ? '暫停' : '暫停同步'}</MenuItem>}
        {menu?.t.status === 'error' && <MenuItem onClick={() => { const t = menu.t; setMenu(null); act(() => api.notionSync.setPaused(t.id, false), '已重新啟用排程'); }}><ListItemIcon><PlayCircleOutline fontSize="small" /></ListItemIcon>重新啟用排程</MenuItem>}
        {api.notionSync.simulateEdit && <MenuItem onClick={() => { const t = menu.t; setMenu(null); act(() => api.notionSync.simulateEdit(t.id), '已模擬 Notion 內容異動，下次同步會更新文件'); }}><ListItemIcon><EditNoteOutlined fontSize="small" /></ListItemIcon>模擬 Notion 內容異動（預覽）</MenuItem>}
        <MenuItem disabled={menu ? taskState(menu.t) === 'running' : false} onClick={() => { setDel(menu.t); setTrashDoc(false); setMenu(null); }} sx={{ color: 'error.main' }}>
          <ListItemIcon><DeleteOutline fontSize="small" color="error" /></ListItemIcon>刪除
        </MenuItem>
      </Menu>

      <ConfirmDialog open={!!del} title="刪除同步任務" onClose={() => setDel(null)} onConfirm={remove}>
        <Typography fontSize={14} color="text.primary">確定要刪除「{del?.name}」？刪除後不會再同步，執行紀錄也會刪除。</Typography>
        {del?.docId && (
          <>
            <Typography fontSize={13.5} mt={1}>Google 文件預設保留在原資料夾。</Typography>
            <FormControlLabel sx={{ mt: 0.5 }} control={<Checkbox size="small" checked={trashDoc} onChange={(e) => setTrashDoc(e.target.checked)} />}
              label={<Typography fontSize={13.5}>同時把 Google 文件移到垃圾桶（30 天內可從垃圾桶還原）</Typography>} />
          </>
        )}
      </ConfirmDialog>
      <AppDialog open={!!disc} title={`中斷連結 ${disc === 'notion' ? 'Notion' : 'Google'}`} onClose={() => setDisc(null)}
        actions={<><Button color="inherit" onClick={() => setDisc(null)}>取消</Button><Button variant="contained" color="error" onClick={disconnect}>中斷連結</Button></>}>
        <Typography fontSize={14}>中斷後系統會刪除保存的授權憑證，所有同步任務都會暫時無法執行（已建立的 Google 文件不受影響）。之後重新連結即可恢復。</Typography>
      </AppDialog>
      <TaskDialog open={!!editor} api={api} task={editor?.task || null} onClose={() => setEditor(null)}
        onSaved={(t, created) => { setEditor(null); toast(created ? `已建立「${t.name}」` : '已儲存'); load(); setTick((x) => x + 1); }} />
      <TaskDetailDialog open={!!detail} api={api} taskId={detail} version={tick} onClose={() => setDetail(null)} />
    </Box>
  );
}
