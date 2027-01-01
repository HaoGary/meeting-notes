// AI工具 › 競品分析：專案列表
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, IconButton, InputAdornment, Link, ListItemIcon, Menu, MenuItem, Paper, Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import Add from '@mui/icons-material/Add';
import Search from '@mui/icons-material/Search';
import MoreVert from '@mui/icons-material/MoreVert';
import SettingsOutlined from '@mui/icons-material/SettingsOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import OpenInNew from '@mui/icons-material/OpenInNew';
import TravelExploreOutlined from '@mui/icons-material/TravelExploreOutlined';
import PageHeader from '../../components/common/PageHeader';
import PageError from '../../components/common/PageError';
import FilterBar from '../../components/common/FilterBar';
import TablePager, { usePaged } from '../../components/common/TablePager';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { ConfirmDialog, fmtRel, loadErrorMessage, useToast, outlinedIconSx } from '../../components/common/ui';
import { useDevice } from '../../hooks/useDevice';
import { IS_SUPABASE } from '../../services/config';
import { PROJECT_STATUS, isBusy } from '../../features/competitor/constants';
import { Empty, Progress, ProjectStatusChip, shortHost } from '../../features/competitor/common';
import { NewProjectDialog, SettingsDialog } from '../../features/competitor/dialogs';
import { isHidden } from '../../utils/device';

const CRUMBS = [{ label: 'AI工具' }, { label: '競品分析' }];
const POLL_MS = 2000;

export default function CompetitorProjectsPage({ api, canManage, onOpen }) {
  const toast = useToast();
  const { isMobile } = useDevice();
  const [list, setList] = useState(null);
  const [config, setConfig] = useState(null);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(20);
  const [newOpen, setNewOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [menu, setMenu] = useState(null);
  const [del, setDel] = useState(null);

  const load = useCallback(() => api.competitor.list().then(setList), [api]);
  const loadConfig = useCallback(() => api.competitor.config().then(setConfig), [api]);
  useEffect(() => {
    Promise.all([load(), loadConfig()]).catch((e) => setError(loadErrorMessage(e, { forbidden: '沒有「檢視競品分析」權限' })));
  }, [load, loadConfig]);
  // 有執行中的專案時定期更新進度
  const busy = list?.some((p) => isBusy(p.status));
  useEffect(() => {
    if (!busy) return undefined;
    const t = setInterval(() => { if (!isHidden()) load().catch(() => {}); }, POLL_MS); // 分頁在背景時不發請求
    return () => clearInterval(t);
  }, [busy, load]);

  const filtered = useMemo(() => {
    const k = q.trim().toLowerCase();
    return (list || []).filter((p) => (!status || p.status === status)
      && (!k || p.name.toLowerCase().includes(k) || (p.description || '').toLowerCase().includes(k) || p.sites.some((s) => shortHost(s).includes(k) || s.name.toLowerCase().includes(k))));
  }, [list, q, status]);
  const { pageRows, page: curPage } = usePaged(filtered, page, size);
  useEffect(() => setPage(0), [q, status]);

  const remove = async () => {
    try { await api.competitor.remove(del.id); toast(`已刪除「${del.name}」`); setDel(null); load(); } catch (e) { toast(e.message, 'error'); }
  };

  if (error) return <PageError crumbs={CRUMBS} title="競品分析" message={error} />;

  const nameCell = (p) => (
    <Box minWidth={0}>
      <Stack direction="row" alignItems="center" gap={1}>
        <Link component="button" underline="hover" color="text.primary" onClick={() => onOpen(p.id)} sx={{ fontSize: 14.5, fontWeight: 600, textAlign: 'left' }}>{p.name}</Link>
        {p.demo && <Typography component="span" fontSize={11.5} fontWeight={600} sx={{ px: 0.75, borderRadius: 1, bgcolor: '#f3f4f6', color: 'text.secondary' }}>示範</Typography>}
      </Stack>
      {p.description && <Typography fontSize={12.5} color="text.disabled" noWrap title={p.description}>{p.description}</Typography>}
    </Box>
  );
  const sitesCell = (p) => (
    <Stack direction="row" gap={0.5} flexWrap="wrap">
      {p.sites.map((s) => (
        <Typography key={s.id} component="span" fontSize={12.5} sx={{ px: 0.75, py: 0.25, borderRadius: 1, border: 1, borderColor: s.isOwn ? 'primary.light' : 'divider', color: s.isOwn ? 'primary.main' : 'text.secondary', whiteSpace: 'nowrap' }}>{shortHost(s)}</Typography>
      ))}
    </Stack>
  );
  const statusCell = (p) => (
    <Box>
      <ProjectStatusChip status={p.status} />
      {p.status === 'crawling' && <Box mt={0.75} maxWidth={180}><Progress done={p.progress.done} found={p.progress.found} failed={p.progress.failed} /></Box>}
    </Box>
  );
  const menuBtn = (p) => <IconButton size="small" aria-label={`${p.name} 更多操作`} onClick={(e) => setMenu({ el: e.currentTarget, p })}><MoreVert fontSize="small" /></IconButton>;

  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={CRUMBS} title="競品分析" subtitle="輸入 3～5 個競品網址，自動擷取網站、分析 UI/UX、功能流程與響應式設計，產出比較與改善建議。"
        actions={<Tooltip title="設定"><IconButton onClick={() => setSettingsOpen(true)} aria-label="競品分析設定" sx={outlinedIconSx}><SettingsOutlined /></IconButton></Tooltip>} />
      <Stack gap={2} sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12 }}>
        {!IS_SUPABASE && <Alert severity="warning" sx={{ '& .MuiAlert-message': { fontSize: 13.5 } }}><b>預覽模式</b>・網站擷取為模擬流程（不會連線到外部網站），AI 分析不會執行。「示範」專案的分析結果是範例資料。</Alert>}
        {IS_SUPABASE && config && !config.ai.enabled && (
          <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => setSettingsOpen(true)}>查看狀態</Button>} sx={{ '& .MuiAlert-message': { fontSize: 13.5 } }}>
            AI 分析尚未啟用：{config.ai.reason} 網站擷取可以先使用。
          </Alert>
        )}
        <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
          <FilterBar activeCount={status ? 1 : 0}
            search={<TextField fullWidth placeholder="搜尋專案名稱、說明或網址" value={q} onChange={(e) => setQ(e.target.value)}
              slotProps={{ input: { startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }, htmlInput: { 'aria-label': '搜尋分析專案' } }} />}
            filters={[
              <TextField key="s" select fullWidth value={status} onChange={(e) => setStatus(e.target.value)} label="狀態" slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '狀態篩選' } } }}>
                <MenuItem value="">全部</MenuItem>
                {Object.entries(PROJECT_STATUS).map(([k, s]) => <MenuItem key={k} value={k}>{s.label}</MenuItem>)}
              </TextField>,
            ]}
            action={canManage && <Button variant="contained" startIcon={<Add />} onClick={() => setNewOpen(true)}>新增專案</Button>} />

          {list && !list.length ? (
            <Empty icon={TravelExploreOutlined} title="還沒有分析專案">
              建立專案後輸入 3～5 個競品網址，系統會擷取網站並產出分析報告。
            </Empty>
          ) : isMobile ? (
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, borderTop: 1, borderColor: 'divider' }}>
              {!list && [0, 1, 2].map((i) => <Box component="li" key={i} sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}><Skeleton width="50%" /><Skeleton width="80%" /></Box>)}
              {pageRows.map((p) => (
                <Box component="li" key={p.id} sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                  <Stack direction="row" gap={1} alignItems="flex-start"><Box flex={1} minWidth={0}>{nameCell(p)}</Box><Box sx={{ mr: -1, mt: -0.5 }}>{menuBtn(p)}</Box></Stack>
                  <Box sx={{ display: 'grid', gridTemplateColumns: '64px 1fr', alignItems: 'center', columnGap: 1.5, rowGap: 1, mt: 1 }}>
                    <Typography fontSize={12.5} color="text.disabled">狀態</Typography>{statusCell(p)}
                    <Typography fontSize={12.5} color="text.disabled">網站</Typography>{sitesCell(p)}
                    <Typography fontSize={12.5} color="text.disabled">更新</Typography><Typography fontSize={13.5} color="text.secondary">{fmtRel(p.updatedAt)}</Typography>
                  </Box>
                </Box>
              ))}
              {list && !filtered.length && <Box component="li" sx={{ py: 6, textAlign: 'center', color: 'text.disabled' }}>沒有符合條件的專案</Box>}
            </Box>
          ) : (
            <TableContainer>
              <Table sx={{ minWidth: 880, tableLayout: 'fixed', '& th': tableHeadCellSx }}>
                <TableHead>
                  <TableRow>
                    <TableCell>專案名稱</TableCell>
                    <TableCell sx={{ width: 300 }}>網站</TableCell>
                    <TableCell sx={{ width: 200 }}>狀態</TableCell>
                    <TableCell sx={{ width: 90 }} align="right">已擷取</TableCell>
                    <TableCell sx={{ width: 140 }}>更新</TableCell>
                    <TableCell sx={{ width: 52 }} />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {!list && [0, 1, 2].map((i) => <TableRow key={i}>{[0, 1, 2, 3, 4, 5].map((j) => <TableCell key={j}><Skeleton /></TableCell>)}</TableRow>)}
                  {pageRows.map((p) => (
                    <TableRow key={p.id} hover sx={{ '&:last-child td': { borderBottom: 0 } }}>
                      <TableCell>{nameCell(p)}</TableCell>
                      <TableCell>{sitesCell(p)}</TableCell>
                      <TableCell>{statusCell(p)}</TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{p.progress.done} 頁</TableCell>
                      <TableCell>
                        <Typography fontSize={13.5} color="text.secondary" noWrap>{fmtRel(p.updatedAt)}</Typography>
                        {p.createdByName && <Typography fontSize={12.5} color="text.disabled" noWrap>{p.createdByName}</Typography>}
                      </TableCell>
                      <TableCell align="right">{menuBtn(p)}</TableCell>
                    </TableRow>
                  ))}
                  {list && !filtered.length && <TableRow><TableCell colSpan={6} sx={{ py: 6, textAlign: 'center', color: 'text.disabled' }}>沒有符合條件的專案</TableCell></TableRow>}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {filtered.length > 0 && <TablePager count={filtered.length} page={curPage} size={size} onPage={setPage} onSize={(n) => { setSize(n); setPage(0); }} />}
        </Paper>
      </Stack>

      <Menu anchorEl={menu?.el} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem onClick={() => { onOpen(menu.p.id); setMenu(null); }}><ListItemIcon><OpenInNew fontSize="small" /></ListItemIcon>開啟</MenuItem>
        {canManage && (
          <MenuItem disabled={isBusy(menu?.p.status)} onClick={() => { setDel(menu.p); setMenu(null); }} sx={{ color: 'error.main' }}>
            <ListItemIcon><DeleteOutline fontSize="small" color="error" /></ListItemIcon>{isBusy(menu?.p.status) ? '執行中無法刪除' : '刪除'}
          </MenuItem>
        )}
      </Menu>
      <ConfirmDialog open={!!del} title="刪除分析專案" onClose={() => setDel(null)} onConfirm={remove}>
        <Typography fontSize={13.5} lineHeight={1.7}>刪除「{del?.name}」的頁面、截圖、分析結果與報告，無法復原。AI 費用紀錄保留在「平台費用管理」。</Typography>
      </ConfirmDialog>
      <NewProjectDialog open={newOpen} api={api} defaults={config?.defaults} aiEnabled={!!config?.ai.enabled} canBudget={!!config?.canBudget} onClose={() => setNewOpen(false)}
        onCreated={(p) => { setNewOpen(false); onOpen(p.id); }} />
      <SettingsDialog open={settingsOpen} api={api} config={config} onClose={() => setSettingsOpen(false)} onSaved={() => { setSettingsOpen(false); loadConfig(); }} />
    </Box>
  );
}
