// 文件工具 › Notion 文件同步：新增／編輯任務、任務詳細與執行紀錄
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton,
  Link, MenuItem, Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import CheckCircle from '@mui/icons-material/CheckCircle';
import FolderOutlined from '@mui/icons-material/FolderOutlined';
import OpenInNew from '@mui/icons-material/OpenInNew';
import Field from '../../components/common/Field';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { fmtDateTime } from '../forms/format';
import { useDevice } from '../../hooks/useDevice';
import {
  DEFAULT_SCHEDULE, INTERVALS, RUN_RESULT, RUN_TRIGGER, TASK_STATUS, WEEKDAYS, folderUrl, parseDriveFolderUrl, parseNotionUrl,
  scheduleLabel, taskState, validateTask,
} from './constants';
import { isHidden } from '../../utils/device';

export function StateChip({ task }) {
  const s = TASK_STATUS[taskState(task)];
  return <Chip size="small" label={s.label} sx={{ height: 22, fontSize: 12, fontWeight: 600, color: s.color, bgcolor: s.bg, borderRadius: 1 }}
    icon={taskState(task) === 'running' ? <CircularProgress size={11} sx={{ color: `${s.color} !important`, ml: '6px !important' }} /> : undefined} />;
}

function Verified({ children, href }) {
  return (
    <Stack direction="row" gap={0.75} alignItems="center" mt={0.75}>
      <CheckCircle sx={{ fontSize: 16, color: 'success.main' }} />
      <Typography fontSize={13} noWrap sx={{ minWidth: 0 }}>{children}</Typography>
      {href && <IconButton size="small" component="a" href={href} target="_blank" rel="noreferrer" aria-label="在新分頁開啟"><OpenInNew sx={{ fontSize: 15 }} /></IconButton>}
    </Stack>
  );
}

const SCHEDULE_OPTIONS = [['manual', '只手動同步'], ...INTERVALS.map((m) => [`i${m}`, m < 60 ? `每 ${m} 分鐘` : `每 ${m / 60} 小時`]), ['daily', '每天'], ['weekly', '每週']];
const scheduleKey = (s) => (s.type === 'interval' ? `i${s.minutes}` : s.type);

// 新增／編輯：task 為 null 時是新增
export function TaskDialog({ open, api, task, onClose, onSaved }) {
  const { isMobile } = useDevice();
  const locked = !!task?.docId; // 已建立文件：不能更換頁面與資料夾
  const [v, setV] = useState({});
  const [notionInput, setNotionInput] = useState('');
  const [folderInput, setFolderInput] = useState('');
  const [errors, setErrors] = useState({});
  const [checking, setChecking] = useState('');
  const [busy, setBusy] = useState(false);
  const [runNow, setRunNow] = useState(true);
  const [nameTouched, setNameTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    const t = task || {};
    setV({ name: t.name || '', notionPageId: t.notionPageId || null, notionUrl: t.notionUrl || '', notionTitle: t.notionTitle || '',
      folderId: t.folderId || null, folderName: t.folderName || '', schedule: t.schedule || DEFAULT_SCHEDULE });
    setNotionInput(t.notionUrl || ''); setFolderInput(t.folderId ? folderUrl(t.folderId) : '');
    setErrors({}); setChecking(''); setBusy(false); setRunNow(true); setNameTouched(!!task);
  }, [open, task]);

  const set = (patch) => setV((x) => ({ ...x, ...patch }));
  const checkNotion = async () => {
    const r = parseNotionUrl(notionInput);
    if (r.error) { setErrors((e) => ({ ...e, notion: r.error })); return; }
    if (r.pageId === v.notionPageId && v.notionTitle) return;
    setChecking('notion'); setErrors((e) => ({ ...e, notion: null }));
    try {
      const p = await api.notionSync.checkNotion(notionInput.trim());
      set({ notionPageId: p.pageId, notionUrl: notionInput.trim(), notionTitle: p.title, ...(nameTouched ? {} : { name: p.title }) });
    } catch (e) { set({ notionPageId: null, notionTitle: '' }); setErrors((x) => ({ ...x, notion: e.message })); } finally { setChecking(''); }
  };
  // 選擇資料夾：正式版開啟 Google 選擇器（drive.file 只能存取選過的資料夾），再向後端驗證可新增檔案
  const pickFolder = async () => {
    let initial = null;
    if (folderInput.trim()) {
      const r = parseDriveFolderUrl(folderInput);
      if (r.error) { setErrors((e) => ({ ...e, folder: r.error })); return; }
      initial = r.folderId;
    }
    setChecking('folder'); setErrors((e) => ({ ...e, folder: null }));
    try {
      const picked = await api.notionSync.pickFolder(initial);
      if (!picked) return;
      const f = await api.notionSync.checkFolder(picked.folderId);
      set({ folderId: f.folderId, folderName: f.name });
      setFolderInput(folderUrl(f.folderId));
    } catch (e) { set({ folderId: null, folderName: '' }); setErrors((x) => ({ ...x, folder: e.message })); } finally { setChecking(''); }
  };
  const setSchedule = (key) => {
    const cur = v.schedule || {};
    if (key === 'manual') set({ schedule: { type: 'manual' } });
    else if (key.startsWith('i')) set({ schedule: { type: 'interval', minutes: Number(key.slice(1)) } });
    else set({ schedule: { type: key, time: cur.time || '09:00', ...(key === 'weekly' ? { weekday: cur.weekday || 1 } : {}) } });
  };

  const save = async () => {
    const e = validateTask(v);
    if (locked) { delete e.notion; delete e.folder; }
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const saved = task ? await api.notionSync.update(task.id, v) : await api.notionSync.create(v);
      if (!task && runNow) await api.notionSync.runNow(saved.id).catch(() => {});
      onSaved(saved, !task);
    } catch (err) { setErrors(err.data?.fields ? { ...err.data.fields } : { form: err.message }); } finally { setBusy(false); }
  };

  const s = v.schedule || DEFAULT_SCHEDULE;
  return (
    <Dialog open={!!open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth fullScreen={isMobile} disableEnforceFocus={checking === 'folder'} aria-labelledby="ns-task-title">
      <DialogTitle id="ns-task-title" sx={{ pr: 6, fontSize: 17 }}>
        {task ? '編輯同步任務' : '新增同步'}
        <IconButton aria-label="關閉" onClick={onClose} disabled={busy} sx={{ position: 'absolute', right: 10, top: 10 }}><CloseIcon fontSize="small" /></IconButton>
      </DialogTitle>
      <DialogContent sx={{ pt: '4px !important' }}>
        <Stack gap={2.25}>
          {errors.form && <Alert severity="error">{errors.form}</Alert>}
          <Field label="1. Notion 頁面網址" htmlFor="ns-notion" error={errors.notion}
            hint={locked ? '已建立 Google 文件，不能更換頁面（要更換請建立新任務）' : 'Notion 頁面右上角「分享 → 複製連結」。頁面要先在「⋯ → 連線」加入本系統的整合。'}>
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
              <TextField id="ns-notion" fullWidth value={notionInput} disabled={locked} placeholder="https://www.notion.so/…"
                onChange={(e) => { setNotionInput(e.target.value); if (v.notionPageId) set({ notionPageId: null, notionTitle: '' }); }}
                onBlur={() => { if (notionInput.trim() && !v.notionPageId) checkNotion(); }}
                error={!!errors.notion} slotProps={{ htmlInput: { inputMode: 'url', spellCheck: false } }} />
              {!locked && <Button variant="outlined" onClick={checkNotion} disabled={!!checking || !notionInput.trim()} sx={{ flex: 'none', minWidth: 88 }}>
                {checking === 'notion' ? <CircularProgress size={18} /> : '驗證'}
              </Button>}
            </Stack>
            {v.notionPageId && v.notionTitle && <Verified href={v.notionUrl}>{v.notionTitle}</Verified>}
          </Field>

          <Field label="2. Google Drive 資料夾" htmlFor="ns-folder" error={errors.folder}
            hint={locked ? '已建立 Google 文件，不能更換資料夾' : '可以先貼上資料夾網址，再按「選擇資料夾」在 Google 選擇器中確認（系統只能存取你選過的資料夾）。'}>
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
              <TextField id="ns-folder" fullWidth value={folderInput} disabled={locked} placeholder="https://drive.google.com/drive/folders/…（選填）"
                onChange={(e) => { setFolderInput(e.target.value); if (v.folderId) set({ folderId: null, folderName: '' }); }}
                error={!!errors.folder} slotProps={{ htmlInput: { inputMode: 'url', spellCheck: false } }} />
              {!locked && <Button variant="outlined" startIcon={checking === 'folder' ? <CircularProgress size={16} /> : <FolderOutlined />} onClick={pickFolder}
                disabled={!!checking} sx={{ flex: 'none', whiteSpace: 'nowrap' }}>選擇資料夾</Button>}
            </Stack>
            {v.folderId && v.folderName && <Verified href={folderUrl(v.folderId)}>{v.folderName}</Verified>}
          </Field>

          <Field label="3. Google 文件名稱" htmlFor="ns-name" error={errors.name} hint="預設為 Notion 頁面標題；修改後，下次同步會一併更新文件名稱">
            <TextField id="ns-name" fullWidth value={v.name || ''} onChange={(e) => { setNameTouched(true); set({ name: e.target.value }); }}
              error={!!errors.name} slotProps={{ htmlInput: { maxLength: 200 } }} />
          </Field>

          <Field label="4. 同步頻率" error={errors.schedule}>
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
              <TextField select fullWidth value={scheduleKey(s)} onChange={(e) => setSchedule(e.target.value)} slotProps={{ select: { SelectDisplayProps: { 'aria-label': '同步頻率' } } }}>
                {SCHEDULE_OPTIONS.map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
              </TextField>
              {s.type === 'weekly' && (
                <TextField select value={s.weekday || 1} onChange={(e) => set({ schedule: { ...s, weekday: Number(e.target.value) } })} sx={{ minWidth: { sm: 120 } }}
                  slotProps={{ select: { SelectDisplayProps: { 'aria-label': '星期' } } }}>
                  {WEEKDAYS.map((d, i) => <MenuItem key={d} value={i + 1}>星期{d}</MenuItem>)}
                </TextField>
              )}
              {(s.type === 'daily' || s.type === 'weekly') && (
                <TextField type="time" value={s.time || '09:00'} onChange={(e) => set({ schedule: { ...s, time: e.target.value } })} sx={{ minWidth: { sm: 140 } }}
                  slotProps={{ htmlInput: { 'aria-label': '同步時間', step: 300 } }} />
              )}
            </Stack>
          </Field>

          <Alert severity="info" sx={{ '& .MuiAlert-message': { fontSize: 13 } }}>
            同步是單向的：以 Notion 為準，<b>Google 文件裡的修改會在下次同步時被覆蓋</b>。Notion 內容沒有變更時不會更新文件；文件網址固定不變。
          </Alert>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, gap: 1, flexWrap: 'wrap' }}>
        {!task && <FormControlLabel control={<Checkbox size="small" checked={runNow} onChange={(e) => setRunNow(e.target.checked)} />} label={<Typography fontSize={13.5}>建立後立即同步</Typography>} sx={{ mr: 'auto' }} />}
        <Button color="inherit" onClick={onClose} disabled={busy}>取消</Button>
        <Button variant="contained" onClick={save} disabled={busy || !!checking}>{busy ? '儲存中…' : task ? '儲存' : '建立任務'}</Button>
      </DialogActions>
    </Dialog>
  );
}

// 任務詳細與執行紀錄
export function TaskDetailDialog({ open, api, taskId, onClose, version }) {
  const { isMobile } = useDevice();
  const [t, setT] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!open || !taskId) return undefined;
    let alive = true;
    const load = () => api.notionSync.get(taskId).then((x) => { if (alive) setT(x); }).catch((e) => { if (alive) setError(e.message); });
    setT(null); setError(null); load();
    const timer = setInterval(() => { if (!isHidden()) load(); }, 2500); // 分頁在背景時不發請求
    return () => { alive = false; clearInterval(timer); };
  }, [open, taskId, api, version]);

  const rows = t ? [
    ['Notion 頁面', <Link key="n" href={t.notionUrl} target="_blank" rel="noreferrer" fontSize={13.5}>{t.notionTitle || t.notionUrl}</Link>],
    ['Google 文件', t.docUrl ? <Link key="d" href={t.docUrl} target="_blank" rel="noreferrer" fontSize={13.5}>{t.name}</Link> : <Typography key="d" fontSize={13.5} color="text.disabled">第一次同步後建立</Typography>],
    ['資料夾', <Link key="f" href={folderUrl(t.folderId)} target="_blank" rel="noreferrer" fontSize={13.5}>{t.folderName || t.folderId}</Link>],
    ['同步頻率', scheduleLabel(t.schedule)],
    ['下次同步', t.status === 'paused' ? '已暫停' : t.nextRunAt ? fmtDateTime(t.nextRunAt) : '—'],
    ['最後成功', t.lastSuccessAt ? fmtDateTime(t.lastSuccessAt) : '—'],
    ['文件最後更新', t.lastChangedAt ? fmtDateTime(t.lastChangedAt) : '—'],
  ] : [];
  return (
    <Dialog open={!!open} onClose={onClose} maxWidth="md" fullWidth fullScreen={isMobile} aria-labelledby="ns-detail-title">
      <DialogTitle id="ns-detail-title" sx={{ pr: 6, fontSize: 17 }}>
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">{t?.name || '同步任務'}{t && <StateChip task={t} />}</Stack>
        <IconButton aria-label="關閉" onClick={onClose} sx={{ position: 'absolute', right: 10, top: 10 }}><CloseIcon fontSize="small" /></IconButton>
      </DialogTitle>
      <DialogContent>
        {error && <Alert severity="error">{error}</Alert>}
        {!t && !error && <Stack gap={1}>{[0, 1, 2, 3].map((i) => <Skeleton key={i} />)}</Stack>}
        {t && (
          <Stack gap={2}>
            {t.lastError && <Alert severity={t.status === 'error' ? 'error' : 'warning'}>{t.status === 'error' ? '同步已停止：' : `第 ${t.failures} 次失敗，稍後自動重試：`}{t.lastError}</Alert>}
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '96px 1fr', sm: '112px 1fr' }, rowGap: 1, columnGap: 2, alignItems: 'center' }}>
              {rows.map(([k, val]) => [<Typography key={`${k}k`} fontSize={13} color="text.secondary">{k}</Typography>, <Box key={`${k}v`} sx={{ minWidth: 0, fontSize: 13.5, overflowWrap: 'anywhere' }}>{val}</Box>])}
            </Box>
            <Box>
              <Typography fontWeight={700} fontSize={15} mb={1}>執行紀錄</Typography>
              {!t.runs.length ? <Typography fontSize={13} color="text.disabled">還沒有執行紀錄</Typography> : (
                <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5 }}>
                  <Table size="small" sx={{ minWidth: 560, '& th': tableHeadCellSx }}>
                    <TableHead><TableRow><TableCell sx={{ width: 150 }}>時間</TableCell><TableCell sx={{ width: 80 }}>觸發</TableCell><TableCell sx={{ width: 140 }}>結果</TableCell><TableCell sx={{ width: 90 }} align="right">區塊／圖片</TableCell><TableCell>說明</TableCell></TableRow></TableHead>
                    <TableBody>
                      {t.runs.map((r) => {
                        const res = RUN_RESULT[r.result] || RUN_RESULT.failed;
                        const secs = r.finishedAt ? Math.max(1, Math.round((r.finishedAt - r.startedAt) / 1000)) : null;
                        return (
                          <TableRow key={r.id}>
                            <TableCell sx={{ whiteSpace: 'nowrap', fontSize: 13 }}>{fmtDateTime(r.startedAt)}</TableCell>
                            <TableCell sx={{ fontSize: 13 }}>{RUN_TRIGGER[r.trigger] || r.trigger}</TableCell>
                            <TableCell sx={{ fontSize: 13, color: res.color, fontWeight: 600, whiteSpace: 'nowrap' }}>{res.label}{secs ? <Typography component="span" fontSize={12} color="text.disabled" fontWeight={400}>・{secs} 秒</Typography> : null}</TableCell>
                            <TableCell align="right" sx={{ fontSize: 13, whiteSpace: 'nowrap' }}>{r.blocks != null ? `${r.blocks}／${r.images ?? 0}` : '—'}</TableCell>
                            <TableCell sx={{ fontSize: 13, color: 'text.secondary' }}>{r.message || '—'}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
              <Typography fontSize={12} color="text.disabled" mt={0.75}>保留最近 200 筆、90 天內的紀錄。</Typography>
            </Box>
          </Stack>
        )}
      </DialogContent>
    </Dialog>
  );
}

