// 表單中心 › 屬性管理（需 forms.design）：建立可在多張表單重複使用的欄位定義
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, IconButton, InputAdornment, Link, ListItemIcon, Menu, MenuItem, Paper, Skeleton, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import Add from '@mui/icons-material/Add';
import Search from '@mui/icons-material/Search';
import MoreVert from '@mui/icons-material/MoreVert';
import EditOutlined from '@mui/icons-material/EditOutlined';
import ContentCopy from '@mui/icons-material/ContentCopy';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import BlockOutlined from '@mui/icons-material/BlockOutlined';
import CheckCircleOutline from '@mui/icons-material/CheckCircleOutline';
import PageHeader from '../../components/common/PageHeader';
import FilterBar from '../../components/common/FilterBar';
import TablePager, { usePaged } from '../../components/common/TablePager';
import { AppDialog, fmtRel, useToast } from '../../components/common/ui';
import { useDevice } from '../../hooks/useDevice';
import AttributeEditor, { TypeBadge } from '../../features/forms/AttributeEditor';
import { ATTRIBUTE_TYPES, configSummary } from '../../features/forms/fieldTypes';
import { forbiddenMessage } from './FormsPage';

const CRUMBS = [{ label: '表單中心' }, { label: '屬性管理' }];

function UsageText({ a, onClick }) {
  const n = a.usage.forms.length + a.usage.subtables.length;
  if (!n && !a.usage.recordCount) return <Typography fontSize={13} color="text.disabled">未使用</Typography>;
  return (
    <Link component="button" underline="hover" onClick={onClick} sx={{ fontSize: 13.5, textAlign: 'left' }} aria-label={`查看「${a.name}」的使用情形`}>
      {a.usage.forms.length ? `${a.usage.forms.length} 張表單` : ''}{a.usage.forms.length && a.usage.subtables.length ? '・' : ''}{a.usage.subtables.length ? `${a.usage.subtables.length} 個子表格` : ''}
      {!n && `${a.usage.recordCount} 筆資料`}
    </Link>
  );
}

export default function AttributesPage({ api }) {
  const toast = useToast();
  const { isMobile } = useDevice();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(20);
  const [menu, setMenu] = useState(null);
  const [editor, setEditor] = useState(null); // { attribute|null }
  const [dialog, setDialog] = useState(null); // { type: 'usage'|'delete'|'blocked', a }

  const load = useCallback(() => api.forms.attributes.list().then(setList).catch((e) => setError(forbiddenMessage(e))), [api]);
  useEffect(() => { load(); }, [load]);
  const byId = useMemo(() => Object.fromEntries((list || []).map((a) => [a.id, a])), [list]);
  const filtered = useMemo(() => {
    const k = q.trim().toLowerCase();
    return (list || []).filter((a) => (!k || a.name.toLowerCase().includes(k) || a.code.includes(k) || (a.description || '').toLowerCase().includes(k))
      && (!type || a.type === type) && (!status || (status === 'unused' ? !a.usage.forms.length && !a.usage.subtables.length : a.status === status)));
  }, [list, q, type, status]);
  const { pageRows, page: curPage } = usePaged(filtered, page, size);
  useEffect(() => setPage(0), [q, type, status]);

  const run = async (fn, msg) => { try { await fn(); if (msg) toast(msg); await load(); return true; } catch (e) { toast(e.message, 'error'); return false; } };
  const askDelete = (a) => {
    setMenu(null);
    const blocked = a.usage.forms.length || a.usage.subtables.length || a.usage.recordCount;
    setDialog({ type: blocked ? 'blocked' : 'delete', a });
  };
  const remove = async (a) => {
    try { await api.forms.attributes.remove(a.id); toast(`已刪除「${a.name}」`); setDialog(null); load(); }
    catch (e) { if (e.data?.usage) setDialog({ type: 'blocked', a: { ...a, usage: e.data.usage } }); else toast(e.message, 'error'); }
  };

  if (error) return <Box sx={{ flex: 1 }}><PageHeader crumbs={CRUMBS} title="屬性管理" /><Box px={{ xs: 2, md: 3 }}><Alert severity="error">{error}</Alert></Box></Box>;

  const statusCell = (a) => (
    <Stack direction="row" alignItems="center" gap={0.5}>
      <Switch size="small" checked={a.status === 'active'} onChange={() => run(() => api.forms.attributes.setStatus(a.id, a.status === 'active' ? 'inactive' : 'active'), a.status === 'active' ? `已停用「${a.name}」` : `已啟用「${a.name}」`)}
        slotProps={{ input: { 'aria-label': `${a.name} 啟用狀態` } }} />
      <Typography fontSize={12.5} color={a.status === 'active' ? 'success.main' : 'text.disabled'}>{a.status === 'active' ? '啟用' : '停用'}</Typography>
    </Stack>
  );
  const nameCell = (a) => (
    <Box sx={{ minWidth: 0 }}>
      <Link component="button" underline="hover" color="text.primary" onClick={() => setEditor({ attribute: a })} sx={{ fontSize: 14, fontWeight: 600, textAlign: 'left' }}>{a.name}</Link>
      <Typography fontSize={12} color="text.disabled" sx={{ fontFamily: 'ui-monospace, SFMono-Regular, monospace' }} noWrap>{a.code}</Typography>
    </Box>
  );
  const menuBtn = (a) => <IconButton size="small" aria-label={`${a.name} 更多操作`} onClick={(e) => setMenu({ el: e.currentTarget, a })}><MoreVert fontSize="small" /></IconButton>;

  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={CRUMBS} title="屬性管理" subtitle="屬性是可重複使用的欄位定義。同一個屬性可以放進多張表單，修改名稱、選項或驗證規則會同步套用。" />
      <Box sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12 }}>
        <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
          <FilterBar activeCount={(type ? 1 : 0) + (status ? 1 : 0)}
            search={<TextField fullWidth placeholder="搜尋名稱、代碼或說明" value={q} onChange={(e) => setQ(e.target.value)}
              slotProps={{ input: { startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }, htmlInput: { 'aria-label': '搜尋屬性' } }} />}
            filters={[
              <TextField key="type" select fullWidth value={type} onChange={(e) => setType(e.target.value)} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '類型篩選' } } }}>
                <MenuItem value="">所有類型</MenuItem>
                {ATTRIBUTE_TYPES.map((t) => <MenuItem key={t.type} value={t.type}>{t.label}</MenuItem>)}
              </TextField>,
              <TextField key="status" select fullWidth value={status} onChange={(e) => setStatus(e.target.value)} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '狀態篩選' } } }}>
                <MenuItem value="">所有狀態</MenuItem><MenuItem value="active">啟用</MenuItem><MenuItem value="inactive">停用</MenuItem><MenuItem value="unused">未被表單使用</MenuItem>
              </TextField>,
            ]}
            action={<Button variant="contained" startIcon={<Add />} onClick={() => setEditor({ attribute: null })} fullWidth={isMobile}>新增屬性</Button>} />

          {isMobile ? (
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, borderTop: 1, borderColor: 'divider' }}>
              {!list && [0, 1, 2].map((i) => <Box component="li" key={i} sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}><Skeleton width="50%" /><Skeleton width="80%" /></Box>)}
              {pageRows.map((a) => (
                <Box component="li" key={a.id} sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                  <Stack direction="row" gap={1} alignItems="flex-start">
                    <Box flex={1} minWidth={0} sx={{ opacity: a.status === 'active' ? 1 : 0.55 }}>{nameCell(a)}</Box>
                    <Box sx={{ mr: -1, mt: -0.5 }}>{menuBtn(a)}</Box>
                  </Stack>
                  <Box sx={{ display: 'grid', gridTemplateColumns: '64px 1fr', alignItems: 'center', columnGap: 1.5, rowGap: 1, mt: 1 }}>
                    <Typography fontSize={12.5} color="text.disabled">類型</Typography><TypeBadge type={a.type} size="sm" />
                    <Typography fontSize={12.5} color="text.disabled">使用</Typography><Box><UsageText a={a} onClick={() => setDialog({ type: 'usage', a })} /></Box>
                    <Typography fontSize={12.5} color="text.disabled">狀態</Typography>{statusCell(a)}
                  </Box>
                </Box>
              ))}
              {list && !filtered.length && <Box component="li" sx={{ py: 6, textAlign: 'center', color: 'text.disabled' }}>沒有符合條件的屬性</Box>}
            </Box>
          ) : (
            <TableContainer>
              <Table sx={{ minWidth: 900, tableLayout: 'fixed', '& th': { bgcolor: '#f9fafb', color: 'text.secondary', fontSize: 12, fontWeight: 600, lineHeight: '18px', py: '13px', whiteSpace: 'nowrap' } }}>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ width: 220 }}>屬性名稱／代碼</TableCell>
                    <TableCell sx={{ width: 140 }}>類型</TableCell>
                    <TableCell>設定</TableCell>
                    <TableCell sx={{ width: 160 }}>使用情形</TableCell>
                    <TableCell sx={{ width: 120 }}>狀態</TableCell>
                    <TableCell sx={{ width: 120 }}>更新時間</TableCell>
                    <TableCell sx={{ width: 60 }} />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {!list && [0, 1, 2, 3].map((i) => <TableRow key={i}>{[0, 1, 2, 3, 4, 5, 6].map((j) => <TableCell key={j}><Skeleton /></TableCell>)}</TableRow>)}
                  {pageRows.map((a) => (
                    <TableRow key={a.id} hover sx={{ '& td': { opacity: a.status === 'active' ? 1 : 0.55 }, '& td:nth-of-type(5), & td:last-child': { opacity: 1 }, '&:last-child td': { borderBottom: 0 } }}>
                      <TableCell>{nameCell(a)}</TableCell>
                      <TableCell><TypeBadge type={a.type} /></TableCell>
                      <TableCell>
                        <Typography fontSize={13} color="text.secondary" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{configSummary(a, byId) || '—'}</Typography>
                        {a.description && <Typography fontSize={12} color="text.disabled" noWrap title={a.description}>{a.description}</Typography>}
                      </TableCell>
                      <TableCell><UsageText a={a} onClick={() => setDialog({ type: 'usage', a })} /></TableCell>
                      <TableCell>{statusCell(a)}</TableCell>
                      <TableCell sx={{ color: 'text.secondary', fontSize: 13.5, whiteSpace: 'nowrap' }}>{fmtRel(a.updatedAt)}</TableCell>
                      <TableCell align="right">{menuBtn(a)}</TableCell>
                    </TableRow>
                  ))}
                  {list && !filtered.length && <TableRow><TableCell colSpan={7} sx={{ py: 6, textAlign: 'center', color: 'text.disabled' }}>沒有符合條件的屬性</TableCell></TableRow>}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {list && <TablePager count={filtered.length} page={curPage} size={size} onPage={setPage} onSize={setSize} sizes={[20, 50, 100]} />}
        </Paper>
      </Box>

      <Menu anchorEl={menu?.el} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        {menu && [
          <MenuItem key="edit" onClick={() => { setEditor({ attribute: menu.a }); setMenu(null); }}><ListItemIcon><EditOutlined fontSize="small" /></ListItemIcon>編輯</MenuItem>,
          <MenuItem key="dup" onClick={() => { const a = menu.a; setMenu(null); run(() => api.forms.attributes.duplicate(a.id), `已複製「${a.name}」`); }}><ListItemIcon><ContentCopy fontSize="small" /></ListItemIcon>複製</MenuItem>,
          <MenuItem key="status" onClick={() => { const a = menu.a; setMenu(null); run(() => api.forms.attributes.setStatus(a.id, a.status === 'active' ? 'inactive' : 'active'), a.status === 'active' ? `已停用「${a.name}」` : `已啟用「${a.name}」`); }}>
            <ListItemIcon>{menu.a.status === 'active' ? <BlockOutlined fontSize="small" /> : <CheckCircleOutline fontSize="small" />}</ListItemIcon>{menu.a.status === 'active' ? '停用' : '啟用'}
          </MenuItem>,
          <MenuItem key="del" onClick={() => askDelete(menu.a)} sx={{ color: 'error.main' }}><ListItemIcon><DeleteOutline fontSize="small" color="error" /></ListItemIcon>刪除</MenuItem>,
        ]}
      </Menu>

      <AttributeEditor open={!!editor} attribute={editor?.attribute} attributes={list || []} api={api} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); load(); }} />

      <AppDialog open={dialog?.type === 'usage'} title={`「${dialog?.a?.name}」的使用情形`} onClose={() => setDialog(null)} maxWidth="sm"
        actions={<Button variant="contained" onClick={() => setDialog(null)}>關閉</Button>}>
        {dialog?.a && <UsageDetail usage={dialog.a.usage} />}
      </AppDialog>
      <AppDialog open={dialog?.type === 'blocked'} title="無法刪除屬性" onClose={() => setDialog(null)} maxWidth="sm"
        actions={<>
          <Button color="inherit" onClick={() => setDialog(null)}>關閉</Button>
          {dialog?.a?.status === 'active' && <Button variant="contained" onClick={() => { const a = dialog.a; setDialog(null); run(() => api.forms.attributes.setStatus(a.id, 'inactive'), `已停用「${a.name}」`); }}>改為停用</Button>}
        </>}>
        {dialog?.a && <>
          <Typography fontSize={14} mb={2}>「{dialog.a.name}」還在使用中，刪除會讓表單或既有資料失去欄位定義。請先從下列表單移除此欄位，或改為停用（停用後不能再加入新表單，既有表單與資料不受影響）。</Typography>
          <UsageDetail usage={dialog.a.usage} />
        </>}
      </AppDialog>
      <AppDialog open={dialog?.type === 'delete'} title="刪除屬性" onClose={() => setDialog(null)}
        actions={<><Button color="inherit" onClick={() => setDialog(null)}>取消</Button><Button variant="contained" color="error" onClick={() => remove(dialog.a)}>刪除</Button></>}>
        <Typography fontSize={14}>確定要刪除「{dialog?.a?.name}」（{dialog?.a?.code}）？此屬性沒有被任何表單使用，也沒有資料。刪除後無法復原。</Typography>
      </AppDialog>
    </Box>
  );
}

function UsageDetail({ usage }) {
  return (
    <Stack gap={2}>
      <Box>
        <Typography fontSize={13} fontWeight={600} mb={0.75}>使用的表單（{usage.forms.length}）</Typography>
        {usage.forms.length ? (
          <Stack component="ul" gap={0.75} sx={{ m: 0, p: 0, listStyle: 'none' }}>
            {usage.forms.map((f) => (
              <Stack component="li" key={f.id} direction="row" alignItems="center" gap={1}>
                <Typography fontSize={14} flex={1}>{f.name}</Typography>
                {f.inPublished && <Chip size="small" label="已發布版本" sx={{ height: 22, fontSize: 12 }} />}
                {f.inDraft && <Chip size="small" label="草稿" variant="outlined" sx={{ height: 22, fontSize: 12 }} />}
              </Stack>
            ))}
          </Stack>
        ) : <Typography fontSize={13} color="text.disabled">沒有</Typography>}
      </Box>
      {usage.subtables.length > 0 && (
        <Box>
          <Typography fontSize={13} fontWeight={600} mb={0.75}>使用的子表格（{usage.subtables.length}）</Typography>
          <Typography fontSize={14}>{usage.subtables.map((s) => s.name).join('、')}</Typography>
        </Box>
      )}
      <Box>
        <Typography fontSize={13} fontWeight={600} mb={0.5}>已保存的資料</Typography>
        <Typography fontSize={14} color={usage.recordCount ? 'text.primary' : 'text.disabled'}>{usage.recordCount ? `${usage.recordCount} 筆資料有填寫此欄位` : '沒有'}</Typography>
      </Box>
    </Stack>
  );
}
