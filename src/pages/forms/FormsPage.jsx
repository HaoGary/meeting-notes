// 表單中心 › 表單管理（需 forms.design）：頁籤分類、表單新增／編輯／複製／刪除、啟用停用、版本紀錄
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, IconButton, InputAdornment, Link, ListItemIcon, Menu, MenuItem, Paper, Skeleton, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import Add from '@mui/icons-material/Add';
import Search from '@mui/icons-material/Search';
import MoreVert from '@mui/icons-material/MoreVert';
import MoreHoriz from '@mui/icons-material/MoreHoriz';
import EditOutlined from '@mui/icons-material/EditOutlined';
import ContentCopy from '@mui/icons-material/ContentCopy';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import BlockOutlined from '@mui/icons-material/BlockOutlined';
import CheckCircleOutline from '@mui/icons-material/CheckCircleOutline';
import FolderOutlined from '@mui/icons-material/FolderOutlined';
import FolderCopyOutlined from '@mui/icons-material/FolderCopyOutlined';
import TableViewOutlined from '@mui/icons-material/TableViewOutlined';
import DesignServicesOutlined from '@mui/icons-material/DesignServicesOutlined';
import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import RestoreOutlined from '@mui/icons-material/RestoreOutlined';
import PageHeader from '../../components/common/PageHeader';
import FilterBar from '../../components/common/FilterBar';
import TablePager, { usePaged } from '../../components/common/TablePager';
import PreviewDialog from '../../features/forms/PreviewDialog';
import { AppDialog, fmtRel, useToast } from '../../components/common/ui';
import { useDevice } from '../../hooks/useDevice';
import SortableList from '../../features/forms/Sortable';
import { Field } from '../../features/forms/AttributeEditor';
import { CODE_HINT, CODE_RE } from '../../features/forms/fieldTypes';

const CRUMBS = [{ label: '表單中心' }, { label: '表單管理' }];
export const forbiddenMessage = (e) => (e.status === 403 ? '需要「表單設計」權限才能使用，請聯絡系統管理員。' : e.message || '讀取資料失敗');
const STATUS = {
  draft: { label: '草稿', color: '#6b7280', bg: '#f3f4f6', hint: '尚未發布任何版本，無法填寫' },
  active: { label: '啟用中', color: '#047857', bg: '#ecfdf5', hint: '使用者可以填寫' },
  inactive: { label: '已停用', color: '#b45309', bg: '#fffbeb', hint: '不能新增資料，既有資料保留' },
};
const mono = { fontFamily: 'ui-monospace, SFMono-Regular, monospace' };
const fmtDateTime = (ms) => (ms ? new Date(ms).toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '—');

// ── 頁籤清單（桌機左側面板；手機在對話框內） ──
function TabsPanel({ tabs, forms, value, onChange, api, onChanged, compact }) {
  const toast = useToast();
  const [menu, setMenu] = useState(null);
  const [edit, setEdit] = useState(null); // { id?, name }
  const [del, setDel] = useState(null);
  const [err, setErr] = useState('');
  const [order, setOrder] = useState(tabs || []);
  useEffect(() => setOrder(tabs || []), [tabs]);
  const save = async () => {
    setErr('');
    try { await api.forms.saveTab(edit); toast(edit.id ? '已重新命名頁籤' : `已新增頁籤「${edit.name.trim()}」`); setEdit(null); onChanged(); } catch (e) { setErr(e.message); }
  };
  const reorder = async (list) => {
    setOrder(list);
    try { await api.forms.reorderTabs(list.map((x) => x.id)); onChanged(); } catch (e) { toast(e.message, 'error'); setOrder(tabs); }
  };
  const item = (key, label, count, icon, extra) => {
    const active = value === key;
    return (
      <Stack direction="row" alignItems="center" onClick={() => onChange(key)} role="button" tabIndex={0} aria-label={`${label}（${count}）`} aria-current={active ? 'true' : undefined}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChange(key); } }}
        sx={{ height: 40, pl: extra ? 0 : 1.5, pr: 0.5, borderRadius: 2, cursor: 'pointer', gap: 1, bgcolor: active ? '#eef2ff' : 'transparent', color: active ? 'primary.main' : 'text.primary',
          '&:hover': { bgcolor: active ? '#eef2ff' : '#f5f6f8' }, '&:hover .tab-more, &:focus-within .tab-more': { opacity: 1 }, outline: 'none', '&:focus-visible': { boxShadow: (t) => `0 0 0 2px ${t.palette.primary.main}` } }}>
        {extra?.handle}
        {icon}
        <Typography fontSize={14} fontWeight={active ? 600 : 500} noWrap flex={1}>{label}</Typography>
        <Typography fontSize={12.5} color={active ? 'primary.main' : 'text.disabled'} sx={{ mr: extra ? 0 : 1 }}>{count}</Typography>
        {extra?.more}
      </Stack>
    );
  };
  return (
    <Box>
      {!compact && <Typography fontSize={12} fontWeight={600} color="text.disabled" sx={{ px: 1.5, pb: 1 }}>頁籤</Typography>}
      {item('', '全部表單', forms?.length ?? '', <FolderCopyOutlined sx={{ fontSize: 18 }} />)}
      {!tabs && [0, 1, 2].map((i) => <Skeleton key={i} height={40} sx={{ mx: 1.5 }} />)}
      <SortableList items={order} onReorder={reorder}
        renderItem={(t, handle) => item(t.id, t.name, t.formCount, <FolderOutlined sx={{ fontSize: 18, color: value === t.id ? 'primary.main' : 'text.secondary' }} />, {
          handle: <Box onClick={(e) => e.stopPropagation()} sx={{ display: 'flex' }}>{handle(`拖拉排序：${t.name}`)}</Box>,
          more: <IconButton className="tab-more" size="small" aria-label={`頁籤「${t.name}」更多操作`} sx={{ opacity: compact ? 1 : { xs: 1, md: 0 } }}
            onClick={(e) => { e.stopPropagation(); setMenu({ el: e.currentTarget, t }); }}><MoreHoriz fontSize="small" /></IconButton>,
        })} />
      <Button size="small" startIcon={<Add />} onClick={() => { setErr(''); setEdit({ name: '' }); }} sx={{ mt: 0.5, ml: 0.5 }}>新增頁籤</Button>

      <Menu anchorEl={menu?.el} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem onClick={() => { setErr(''); setEdit({ id: menu.t.id, name: menu.t.name }); setMenu(null); }}><ListItemIcon><EditOutlined fontSize="small" /></ListItemIcon>重新命名</MenuItem>
        <MenuItem onClick={() => { setDel(menu.t); setMenu(null); }} sx={{ color: 'error.main' }}><ListItemIcon><DeleteOutline fontSize="small" color="error" /></ListItemIcon>刪除</MenuItem>
      </Menu>
      <AppDialog open={!!edit} title={edit?.id ? '重新命名頁籤' : '新增頁籤'} onClose={() => setEdit(null)}
        actions={<><Button color="inherit" onClick={() => setEdit(null)}>取消</Button><Button variant="contained" onClick={save}>{edit?.id ? '儲存' : '新增'}</Button></>}>
        <Field label="頁籤名稱" htmlFor="tab-name" error={err}>
          <TextField fullWidth autoFocus id="tab-name" value={edit?.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} error={!!err} placeholder="例如：人事管理"
            onKeyDown={(e) => { if (e.key === 'Enter') save(); }} slotProps={{ htmlInput: { maxLength: 20 } }} />
        </Field>
      </AppDialog>
      <AppDialog open={!!del} title="刪除頁籤" onClose={() => setDel(null)}
        actions={del?.formCount ? <Button variant="contained" onClick={() => setDel(null)}>知道了</Button>
          : <><Button color="inherit" onClick={() => setDel(null)}>取消</Button><Button variant="contained" color="error" onClick={async () => {
            const t = del; setDel(null);
            try { await api.forms.deleteTab(t.id); toast(`已刪除頁籤「${t.name}」`); if (value === t.id) onChange(''); onChanged(); } catch (e) { toast(e.message, 'error'); }
          }}>刪除</Button></>}>
        <Typography fontSize={14}>{del?.formCount ? `「${del.name}」內還有 ${del.formCount} 張表單，請先把表單移到其他頁籤（表單選單 › 編輯資訊）或刪除後，才能刪除頁籤。` : `確定要刪除頁籤「${del?.name}」？`}</Typography>
      </AppDialog>
    </Box>
  );
}

// ── 新增／編輯資訊／複製 ──
function FormInfoDialog({ mode, form, tabs, defaultTab, api, onClose, onSaved }) {
  const toast = useToast();
  const [v, setV] = useState({ name: '', code: '', tabId: '', description: '' });
  const [err, setErr] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!mode) return;
    setErr({});
    if (mode === 'create') setV({ name: '', code: '', tabId: defaultTab || tabs?.[0]?.id || '', description: '' });
    else if (mode === 'edit') setV({ name: form.name, code: form.code, tabId: form.tabId, description: form.description || '' });
    else setV({ name: `${form.name}（副本）`.slice(0, 40), code: `${form.code}_copy`.slice(0, 40), tabId: form.tabId, description: form.description || '' });
  }, [mode, form]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    const e = {};
    if (!v.name.trim()) e.name = '請輸入表單名稱';
    if (!CODE_RE.test(v.code)) e.code = v.code ? CODE_HINT : '請輸入表單代碼';
    if (!v.tabId) e.tabId = '請選擇頁籤';
    setErr(e); if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const saved = mode === 'create' ? await api.forms.create(v) : mode === 'edit' ? await api.forms.update(form.id, v) : await api.forms.duplicate(form.id, v);
      toast({ create: `已建立「${saved.name}」`, edit: '已更新表單資訊', duplicate: `已複製為「${saved.name}」` }[mode]);
      onSaved(saved);
    } catch (ex) { setErr({ [ex.data?.field || 'form']: ex.message }); } finally { setBusy(false); }
  };
  const title = { create: '新增表單', edit: '編輯表單資訊', duplicate: `複製「${form?.name}」` }[mode];
  return (
    <AppDialog open={!!mode} title={title} onClose={onClose} maxWidth="sm"
      actions={<><Button color="inherit" onClick={onClose}>取消</Button><Button variant="contained" onClick={save} disabled={busy}>{busy ? '儲存中…' : mode === 'create' ? '建立' : mode === 'duplicate' ? '複製' : '儲存'}</Button></>}>
      <Stack gap={2} pt={0.5}>
        {err.form && <Alert severity="error">{err.form}</Alert>}
        {mode === 'duplicate' && <Alert severity="info" sx={{ '& .MuiAlert-message': { fontSize: 13 } }}>會複製目前的版面（含未發布的草稿）成為新表單的草稿。不會複製資料與版本紀錄。</Alert>}
        {!tabs?.length && <Alert severity="warning">還沒有頁籤，請先在左側新增頁籤。</Alert>}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
          <Field label="表單名稱" htmlFor="form-name" error={err.name}>
            <TextField fullWidth autoFocus id="form-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} error={!!err.name} placeholder="例如：請假申請單" slotProps={{ htmlInput: { maxLength: 40 } }} />
          </Field>
          <Field label="表單代碼" htmlFor="form-code" error={err.code} hint={err.code ? null : '建立後仍可修改，作為 API 與匯出名稱'}>
            <TextField fullWidth id="form-code" value={v.code} onChange={(e) => setV({ ...v, code: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })} error={!!err.code} placeholder="leave_request"
              slotProps={{ htmlInput: { maxLength: 40, spellCheck: false, style: { ...mono, fontSize: 14 } } }} />
          </Field>
        </Box>
        <Field label="頁籤" error={err.tabId}>
          <TextField select fullWidth value={v.tabId} onChange={(e) => setV({ ...v, tabId: e.target.value })} error={!!err.tabId} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '頁籤' } } }}>
            <MenuItem value="" disabled>選擇頁籤</MenuItem>
            {(tabs || []).map((t) => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
          </TextField>
        </Field>
        <Field label="說明">
          <TextField fullWidth multiline minRows={2} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} placeholder="選填，這張表單的用途" slotProps={{ htmlInput: { maxLength: 200, 'aria-label': '說明' } }} />
        </Field>
      </Stack>
    </AppDialog>
  );
}

function VersionsDialog({ form, api, onClose, onRestored }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState(null);
  const restore = async (v) => {
    try { await api.forms.restoreVersion(form.id, v.id); toast(`已用 v${v.versionNo} 建立草稿`); setConfirm(null); onRestored(form); } catch (e) { toast(e.message, 'error'); }
  };
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { if (!form) return; setList(null); setErr(''); api.forms.versions(form.id).then(setList).catch((e) => setErr(e.message)); }, [form, api]);
  return (
    <AppDialog open={!!form} title={`「${form?.name}」的版本紀錄`} onClose={onClose} maxWidth="md" actions={<Button variant="contained" onClick={onClose}>關閉</Button>}>
      <Typography fontSize={13} color="text.secondary" mb={1.5}>每次發布會產生新版本且不再變動；資料會記錄填寫時的版本，修改版面不影響既有資料。</Typography>
      {err && <Alert severity="error">{err}</Alert>}
      <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5 }}>
        <Table size="small" sx={{ minWidth: 560, '& th': { bgcolor: '#f9fafb', color: 'text.secondary', fontSize: 12, fontWeight: 600, py: 1.25, whiteSpace: 'nowrap' }, '& td': { fontSize: 13.5, py: 1.25 } }}>
          <TableHead><TableRow><TableCell>版本</TableCell><TableCell>欄位數</TableCell><TableCell>資料筆數</TableCell><TableCell>發布</TableCell><TableCell>說明</TableCell><TableCell /></TableRow></TableHead>
          <TableBody>
            {!list && !err && [0, 1].map((i) => <TableRow key={i}>{[0, 1, 2, 3, 4, 5].map((j) => <TableCell key={j}><Skeleton /></TableCell>)}</TableRow>)}
            {list?.map((v) => (
              <TableRow key={v.id}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Stack direction="row" gap={0.75} alignItems="center">
                    <Typography fontSize={13.5} fontWeight={600}>{v.versionNo ? `v${v.versionNo}` : '草稿'}</Typography>
                    {v.current && <Chip size="small" label="目前版本" color="primary" sx={{ height: 20, fontSize: 11.5 }} />}
                    {!v.versionNo && <Chip size="small" label="未發布" variant="outlined" sx={{ height: 20, fontSize: 11.5 }} />}
                  </Stack>
                </TableCell>
                <TableCell>{v.fieldCount}</TableCell>
                <TableCell>{v.versionNo ? v.recordCount : '—'}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', color: 'text.secondary' }}>{v.publishedAt ? `${fmtDateTime(v.publishedAt)}・${v.publishedByName || ''}` : `建立於 ${fmtDateTime(v.createdAt)}`}</TableCell>
                <TableCell sx={{ color: v.note ? 'text.primary' : 'text.disabled' }}>{v.note || '—'}</TableCell>
                <TableCell align="right">{v.versionNo && (
                  <Tooltip describeChild title="以這個版本的版面建立草稿，可再修改後發布"><Button size="small" startIcon={<RestoreOutlined />} onClick={() => (form.hasDraft ? setConfirm(v) : restore(v))} sx={{ whiteSpace: 'nowrap' }}>還原為草稿</Button></Tooltip>
                )}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <AppDialog open={!!confirm} title="覆蓋目前草稿？" onClose={() => setConfirm(null)}
        actions={<><Button color="inherit" onClick={() => setConfirm(null)}>取消</Button><Button variant="contained" color="error" onClick={() => restore(confirm)}>覆蓋草稿</Button></>}>
        <Typography fontSize={14}>「{form?.name}」有尚未發布的草稿。用 v{confirm?.versionNo} 建立草稿會覆蓋目前草稿的版面，無法復原。</Typography>
      </AppDialog>
    </AppDialog>
  );
}

export default function FormsPage({ api, onDesign, canViewData, onData }) {
  const toast = useToast();
  const { isMobile, isDesktop } = useDevice();
  const [tabs, setTabs] = useState(null);
  const [forms, setForms] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(20);
  const [menu, setMenu] = useState(null);
  const [info, setInfo] = useState(null); // { mode, form }
  const [versions, setVersions] = useState(null);
  const [del, setDel] = useState(null);
  const [tabsOpen, setTabsOpen] = useState(false);
  const [preview, setPreview] = useState(null); // { title, sources, attrsById }

  const load = useCallback(() => Promise.all([api.forms.tabs().then(setTabs), api.forms.list().then(setForms)]).catch((e) => setError(forbiddenMessage(e))), [api]);
  useEffect(() => { load(); }, [load]);
  const filtered = useMemo(() => {
    const k = q.trim().toLowerCase();
    return (forms || []).filter((f) => (!tab || f.tabId === tab) && (!status || f.status === status)
      && (!k || f.name.toLowerCase().includes(k) || f.code.includes(k) || (f.description || '').toLowerCase().includes(k)));
  }, [forms, tab, q, status]);
  const { pageRows, page: curPage } = usePaged(filtered, page, size);
  useEffect(() => setPage(0), [tab, q, status]);
  const tabName = tabs?.find((t) => t.id === tab)?.name;

  const run = async (fn, msg) => { try { await fn(); if (msg) toast(msg); await load(); } catch (e) { toast(e.message, 'error'); } };
  const openPreview = async (f) => {
    try {
      const [d, attrs] = await Promise.all([api.forms.getDesign(f.id), api.forms.attributes.list()]);
      const sources = [];
      if (d.published) sources.push({ key: 'pub', label: `已發布 v${d.published.versionNo}`, schema: d.published.schema });
      if (d.draft) sources.push({ key: 'draft', label: '草稿', schema: d.schema });
      setPreview({ title: f.name, sources, attrsById: Object.fromEntries(attrs.map((a) => [a.id, a])) });
    } catch (e) { toast(e.message, 'error'); }
  };
  const toggle = (f) => run(() => api.forms.setStatus(f.id, f.status === 'active' ? 'inactive' : 'active'), f.status === 'active' ? `已停用「${f.name}」` : `已啟用「${f.name}」`);

  if (error) return <Box sx={{ flex: 1 }}><PageHeader crumbs={CRUMBS} title="表單管理" /><Box px={{ xs: 2, md: 3 }}><Alert severity="error">{error}</Alert></Box></Box>;

  const statusCell = (f) => {
    const s = STATUS[f.status];
    if (f.status === 'draft') return <Tooltip title={s.hint}><Chip size="small" label={s.label} sx={{ height: 22, fontSize: 12, fontWeight: 600, color: s.color, bgcolor: s.bg }} /></Tooltip>;
    return (
      <Tooltip title={s.hint}>
        <Stack direction="row" alignItems="center" gap={0.5}>
          <Switch size="small" checked={f.status === 'active'} onChange={() => toggle(f)} slotProps={{ input: { 'aria-label': `${f.name} 啟用狀態` } }} />
          <Typography fontSize={12.5} noWrap color={f.status === 'active' ? 'success.main' : 'warning.dark'}>{s.label}</Typography>
        </Stack>
      </Tooltip>
    );
  };
  const versionCell = (f) => (
    <Stack direction="row" alignItems="center" gap={0.75} flexWrap="wrap">
      <Typography fontSize={13.5} color={f.publishedVersion ? 'text.primary' : 'text.disabled'}>{f.publishedVersion ? `v${f.publishedVersion.versionNo}` : '未發布'}</Typography>
      {f.hasDraft && f.publishedVersion && <Tooltip title={`草稿更新於 ${fmtDateTime(f.draftUpdatedAt)}`}><Chip size="small" label="有未發布變更" variant="outlined" sx={{ height: 20, fontSize: 11.5, borderStyle: 'dashed' }} /></Tooltip>}
    </Stack>
  );
  const nameCell = (f) => (
    <Box sx={{ minWidth: 0 }}>
      <Link component="button" underline="hover" color="text.primary" onClick={() => onDesign(f.id)} title="開啟表單設計器" sx={{ fontSize: 14, fontWeight: 600, textAlign: 'left' }}>{f.name}</Link>
      <Typography fontSize={12} color="text.disabled" noWrap><Box component="span" sx={mono}>{f.code}</Box>{f.description ? `・${f.description}` : ''}</Typography>
    </Box>
  );
  const menuBtn = (f) => <IconButton size="small" aria-label={`${f.name} 更多操作`} onClick={(e) => setMenu({ el: e.currentTarget, f })}><MoreVert fontSize="small" /></IconButton>;
  const tabsPanel = (compact) => <TabsPanel tabs={tabs} forms={forms} value={tab} onChange={(k) => { setTab(k); setTabsOpen(false); }} api={api} onChanged={load} compact={compact} />;

  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={CRUMBS} title="表單管理" subtitle="依頁籤分類管理表單。表單由屬性組成，版面調整後需發布新版本，既有資料不受影響。" />
      <Stack direction="row" gap={2} alignItems="flex-start" sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12 }}>
        {isDesktop && (
          <Paper variant="outlined" sx={{ width: 240, flex: 'none', borderRadius: 1.5, p: 1, position: 'sticky', top: 0 }} aria-label="頁籤">{tabsPanel(false)}</Paper>
        )}
        <Paper variant="outlined" sx={{ flex: 1, minWidth: 0, borderRadius: 1.5, overflow: 'hidden' }}>
          {!isDesktop && (
            <Stack direction="row" alignItems="center" gap={1} sx={{ px: 1.5, pt: 1.5 }}>
              <Box sx={{ display: 'flex', gap: 0.75, overflowX: 'auto', flex: 1, pb: 0.25, '&::-webkit-scrollbar': { display: 'none' } }} role="tablist" aria-label="頁籤">
                {[{ id: '', name: '全部' }, ...(tabs || [])].map((t) => (
                  <Chip key={t.id} label={t.id ? `${t.name} ${t.formCount}` : `全部 ${forms?.length ?? ''}`} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
                    color={tab === t.id ? 'primary' : 'default'} variant={tab === t.id ? 'filled' : 'outlined'} sx={{ flex: 'none', height: 32, fontSize: 13 }} />
                ))}
              </Box>
              <Tooltip title="管理頁籤"><IconButton onClick={() => setTabsOpen(true)} aria-label="管理頁籤" sx={{ border: 1, borderColor: 'divider', borderRadius: 2, flex: 'none' }}><FolderOutlined fontSize="small" /></IconButton></Tooltip>
            </Stack>
          )}
          <FilterBar activeCount={status ? 1 : 0}
            search={<TextField fullWidth placeholder={tabName ? `在「${tabName}」中搜尋` : '搜尋表單名稱、代碼或說明'} value={q} onChange={(e) => setQ(e.target.value)}
              slotProps={{ input: { startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }, htmlInput: { 'aria-label': '搜尋表單' } }} />}
            filters={[
              <TextField key="status" select fullWidth value={status} onChange={(e) => setStatus(e.target.value)} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '狀態篩選' } } }}>
                <MenuItem value="">所有狀態</MenuItem>
                {Object.entries(STATUS).map(([k, s]) => <MenuItem key={k} value={k}>{s.label}</MenuItem>)}
              </TextField>,
            ]}
            action={<Button variant="contained" startIcon={<Add />} onClick={() => setInfo({ mode: 'create' })} fullWidth={isMobile}>新增表單</Button>} />

          {isMobile ? (
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, borderTop: 1, borderColor: 'divider' }}>
              {!forms && [0, 1, 2].map((i) => <Box component="li" key={i} sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}><Skeleton width="50%" /><Skeleton width="80%" /></Box>)}
              {pageRows.map((f) => (
                <Box component="li" key={f.id} sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                  <Stack direction="row" gap={1} alignItems="flex-start">
                    <Box flex={1} minWidth={0}>{nameCell(f)}</Box>
                    <Box sx={{ mr: -1, mt: -0.5 }}>{menuBtn(f)}</Box>
                  </Stack>
                  <Box sx={{ display: 'grid', gridTemplateColumns: '64px 1fr', alignItems: 'center', columnGap: 1.5, rowGap: 1, mt: 1 }}>
                    {!tab && <><Typography fontSize={12.5} color="text.disabled">頁籤</Typography><Typography fontSize={13.5}>{f.tabName}</Typography></>}
                    <Typography fontSize={12.5} color="text.disabled">狀態</Typography><Box>{statusCell(f)}</Box>
                    <Typography fontSize={12.5} color="text.disabled">版本</Typography>{versionCell(f)}
                    <Typography fontSize={12.5} color="text.disabled">內容</Typography><Typography fontSize={13.5} color="text.secondary">{f.fieldCount} 個欄位・{f.recordCount} 筆資料</Typography>
                  </Box>
                </Box>
              ))}
              {forms && !filtered.length && <Box component="li" sx={{ py: 6, textAlign: 'center', color: 'text.disabled' }}>{forms.length ? '沒有符合條件的表單' : '還沒有表單，按「新增表單」開始建立'}</Box>}
            </Box>
          ) : (
            <TableContainer>
              <Table sx={{ minWidth: 940, tableLayout: 'fixed', '& th': { bgcolor: '#f9fafb', color: 'text.secondary', fontSize: 12, fontWeight: 600, lineHeight: '18px', py: '13px', whiteSpace: 'nowrap' } }}>
                <TableHead>
                  <TableRow>
                    <TableCell>表單名稱</TableCell>
                    {!tab && <TableCell sx={{ width: 104 }}>頁籤</TableCell>}
                    <TableCell sx={{ width: 124 }}>狀態</TableCell>
                    <TableCell sx={{ width: 150 }}>版本</TableCell>
                    <TableCell sx={{ width: 60 }} align="right">欄位</TableCell>
                    <TableCell sx={{ width: 84 }} align="right">資料筆數</TableCell>
                    <TableCell sx={{ width: 140 }}>更新</TableCell>
                    <TableCell sx={{ width: 52 }} />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {!forms && [0, 1, 2].map((i) => <TableRow key={i}>{Array.from({ length: tab ? 7 : 8 }).map((_, j) => <TableCell key={j}><Skeleton /></TableCell>)}</TableRow>)}
                  {pageRows.map((f) => (
                    <TableRow key={f.id} hover sx={{ '&:last-child td': { borderBottom: 0 } }}>
                      <TableCell>{nameCell(f)}</TableCell>
                      {!tab && <TableCell sx={{ fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.tabName}</TableCell>}
                      <TableCell>{statusCell(f)}</TableCell>
                      <TableCell>{versionCell(f)}</TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{f.fieldCount}</TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{canViewData && f.publishedVersion
                        ? <Link component="button" underline="hover" onClick={() => onData(f.id)} aria-label={`查看「${f.name}」的 ${f.recordCount} 筆資料`} sx={{ fontSize: 14 }}>{f.recordCount.toLocaleString()}</Link>
                        : f.recordCount.toLocaleString()}</TableCell>
                      <TableCell>
                        <Typography fontSize={13.5} color="text.secondary" noWrap>{fmtRel(f.updatedAt)}</Typography>
                        {f.updatedByName && <Typography fontSize={12} color="text.disabled" noWrap>{f.updatedByName}</Typography>}
                      </TableCell>
                      <TableCell align="right">{menuBtn(f)}</TableCell>
                    </TableRow>
                  ))}
                  {forms && !filtered.length && <TableRow><TableCell colSpan={8} sx={{ py: 6, textAlign: 'center', color: 'text.disabled' }}>{forms.length ? '沒有符合條件的表單' : '還沒有表單，按「新增表單」開始建立'}</TableCell></TableRow>}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {forms && <TablePager count={filtered.length} page={curPage} size={size} onPage={setPage} onSize={setSize} />}
        </Paper>
      </Stack>

      <Menu anchorEl={menu?.el} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        {menu && [
          <MenuItem key="design" onClick={() => { const f = menu.f; setMenu(null); onDesign(f.id); }}><ListItemIcon><DesignServicesOutlined fontSize="small" /></ListItemIcon>設計表單</MenuItem>,
          canViewData && menu.f.publishedVersion && <MenuItem key="data" onClick={() => { const f = menu.f; setMenu(null); onData(f.id); }}><ListItemIcon><TableViewOutlined fontSize="small" /></ListItemIcon>查看資料</MenuItem>,
          <MenuItem key="preview" onClick={() => { const f = menu.f; setMenu(null); openPreview(f); }}><ListItemIcon><VisibilityOutlined fontSize="small" /></ListItemIcon>預覽</MenuItem>,
          <MenuItem key="edit" onClick={() => { setInfo({ mode: 'edit', form: menu.f }); setMenu(null); }}><ListItemIcon><EditOutlined fontSize="small" /></ListItemIcon>編輯資訊</MenuItem>,
          <MenuItem key="dup" onClick={() => { setInfo({ mode: 'duplicate', form: menu.f }); setMenu(null); }}><ListItemIcon><ContentCopy fontSize="small" /></ListItemIcon>複製表單</MenuItem>,
          menu.f.status !== 'draft' && <MenuItem key="status" onClick={() => { const f = menu.f; setMenu(null); toggle(f); }}>
            <ListItemIcon>{menu.f.status === 'active' ? <BlockOutlined fontSize="small" /> : <CheckCircleOutline fontSize="small" />}</ListItemIcon>{menu.f.status === 'active' ? '停用' : '啟用'}
          </MenuItem>,
          <MenuItem key="ver" onClick={() => { setVersions(menu.f); setMenu(null); }}><ListItemIcon><HistoryOutlined fontSize="small" /></ListItemIcon>版本紀錄</MenuItem>,
          <MenuItem key="del" onClick={() => { setDel(menu.f); setMenu(null); }} sx={{ color: 'error.main' }}><ListItemIcon><DeleteOutline fontSize="small" color="error" /></ListItemIcon>刪除</MenuItem>,
        ].filter(Boolean)}
      </Menu>

      <FormInfoDialog mode={info?.mode} form={info?.form} tabs={tabs} defaultTab={tab} api={api} onClose={() => setInfo(null)} onSaved={() => { setInfo(null); load(); }} />
      <VersionsDialog form={versions} api={api} onClose={() => setVersions(null)} onRestored={(f) => { setVersions(null); load(); onDesign(f.id); }} />
      {preview && <PreviewDialog open onClose={() => setPreview(null)} title={preview.title} sources={preview.sources} attrsById={preview.attrsById} />}
      <AppDialog open={!!tabsOpen} title="管理頁籤" onClose={() => setTabsOpen(false)} actions={<Button variant="contained" onClick={() => setTabsOpen(false)}>完成</Button>}>
        {tabsPanel(true)}
      </AppDialog>
      <AppDialog open={!!del} title={del?.recordCount ? '無法刪除表單' : '刪除表單'} onClose={() => setDel(null)}
        actions={del?.recordCount ? <>
          <Button color="inherit" onClick={() => setDel(null)}>關閉</Button>
          {del.status === 'active' && <Button variant="contained" onClick={() => { const f = del; setDel(null); toggle(f); }}>改為停用</Button>}
        </> : <><Button color="inherit" onClick={() => setDel(null)}>取消</Button><Button variant="contained" color="error" onClick={async () => {
          const f = del; setDel(null); await run(() => api.forms.remove(f.id), `已刪除「${f.name}」`);
        }}>刪除</Button></>}>
        <Typography fontSize={14}>{del?.recordCount
          ? `「${del.name}」已有 ${del.recordCount} 筆資料，刪除會一併失去這些資料，因此不允許刪除。若不再使用，請改為停用：停用後不能新增資料，既有資料保留。`
          : `確定要刪除「${del?.name}」？表單設定與所有版本紀錄都會刪除，無法復原。表單使用的屬性會保留在屬性管理中。`}</Typography>
      </AppDialog>
    </Box>
  );
}
