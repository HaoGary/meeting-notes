// 角色權限：角色 × 權限矩陣。變更先暫存，確認後一次送出（權限屬敏感操作）。
import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, IconButton, MenuItem, Paper, Skeleton, Slide, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import Add from '@mui/icons-material/Add';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import { PERMISSIONS as ALL_PERMISSIONS } from '../../services/seed';
import { features } from '../../services/config';

// 表單中心的權限在資料庫串接完成前不顯示（正式資料庫還沒有這些權限）
const PERMISSIONS = ALL_PERMISSIONS.filter((p) => (features.formsCenter || !p.key.startsWith('forms.')) && (features.aiCompetitor || !p.key.startsWith('ai.')));
import { AppDialog, useToast, ConfirmDialog } from '../../components/common/ui';

const GROUPS = [...new Set(PERMISSIONS.map((p) => p.group))];
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

export default function RolesTab({ api, onChanged }) {
  const toast = useToast();
  const [roles, setRoles] = useState(null);
  const [draft, setDraft] = useState({}); // roleId -> perms[]
  const [saving, setSaving] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [form, setForm] = useState({ name: '', desc: '', copyFrom: 'member' });
  const [delRole, setDelRole] = useState(null);

  const load = () => api.admin.listRoles().then((r) => { setRoles(r); setDraft({}); }).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); }, []); // eslint-disable-line

  const permsOf = (r) => draft[r.id] ?? r.permissions;
  const changes = useMemo(() => roles ? Object.entries(draft).filter(([id, p]) => !same(p, roles.find((r) => r.id === id).permissions)) : [], [draft, roles]);
  const changeCount = changes.reduce((n, [id, p]) => {
    const orig = roles.find((r) => r.id === id).permissions;
    return n + p.filter((x) => !orig.includes(x)).length + orig.filter((x) => !p.includes(x)).length;
  }, 0);

  const toggle = (r, key) => {
    const cur = permsOf(r);
    setDraft((d) => ({ ...d, [r.id]: cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key] }));
  };
  const save = async () => {
    setSaving(true);
    try {
      await api.admin.saveRolePermissions(Object.fromEntries(changes));
      toast('已更新角色權限');
      await load(); onChanged?.();
    } catch (e) { toast(e.message, 'error'); }
    setSaving(false);
  };
  const create = async () => {
    try {
      await api.admin.createRole(form);
      toast(`已新增角色「${form.name}」`);
      setNewOpen(false); setForm({ name: '', desc: '', copyFrom: 'member' }); load();
    } catch (e) { toast(e.message, 'error'); }
  };
  const remove = async () => {
    try { await api.admin.deleteRole(delRole.id); toast('已刪除角色'); load(); } catch (e) { toast(e.message, 'error'); }
    setDelRole(null);
  };

  if (!roles) return <Box p={3}>{[0, 1, 2, 3].map((i) => <Skeleton key={i} height={44} />)}</Box>;

  return (
    <Box>
      {/* 工具列：與帳號管理、會議紀錄一致，主要按鈕固定在右側 */}
      <Stack direction="row" flexWrap="wrap" gap={1.25} alignItems="center" sx={{ p: 1.5 }}>
        <Button variant="contained" startIcon={<Add />} onClick={() => setNewOpen(true)} sx={{ height: { xs: 44, sm: 40 }, flex: { xs: '1 1 100%', sm: 'none' }, ml: 'auto' }}>新增角色</Button>
      </Stack>

      {/* 權限矩陣：所有角色欄都保留；空間不足時左右捲動，第一欄（權限項目）固定在左側 */}
      <TableContainer sx={{ borderTop: 1, borderColor: 'divider' }}>
        <Table sx={{ minWidth: { xs: 140 + roles.length * 112, sm: 640 }, '& td, & th': { borderColor: 'divider', px: { xs: 1.5, sm: 2 } },
          '& td:first-of-type:not(.group-cell), & th:first-of-type': { position: 'sticky', left: 0, zIndex: 1, bgcolor: 'background.paper', boxShadow: { xs: 'inset -1px 0 0 #e5e7eb', lg: 'none' } },
          '& tbody tr:hover td:first-of-type:not(.group-cell)': { bgcolor: '#f5f5f5' } }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ bgcolor: '#f9fafb !important', width: { xs: 140, sm: 200 }, minWidth: { xs: 140, sm: 180 }, fontSize: { xs: 13, sm: 12 }, color: 'text.secondary', fontWeight: 600 }}>權限項目</TableCell>
              {roles.map((r) => (
                <TableCell key={r.id} align="center" sx={{ position: 'relative', bgcolor: '#f9fafb', width: { xs: 112, sm: 200 }, minWidth: { xs: 112, sm: 120 }, maxWidth: { xs: 140, sm: 200 }, verticalAlign: 'top', py: 1.25, px: { xs: '10px !important', sm: '16px !important' } }}>
                  {/* 角色名稱置中、單行（過長以 … 省略，滑過看全名）；刪除鈕放在名稱旁邊 */}
                  {/* 名稱置中；刪除鈕緊貼名稱右側，不佔排版空間（名稱與人數維持置中對齊） */}
                  <Box sx={{ position: 'relative', display: 'inline-block', maxWidth: 'calc(100% - 22px)', verticalAlign: 'top' }}>
                    <Typography fontWeight={650} fontSize={{ xs: 13, sm: 14 }} lineHeight={1.5} noWrap title={r.name}>{r.name}</Typography>
                    {!r.locked && !['manager', 'member', 'viewer'].includes(r.id) && (
                      <Tooltip title="刪除角色">
                        <IconButton size="small" aria-label={`刪除角色「${r.name}」`} onClick={() => setDelRole(r)}
                          sx={{ position: 'absolute', left: '100%', top: '50%', transform: 'translateY(-50%)', ml: 0.25, p: 0.5, minWidth: '0 !important', minHeight: '0 !important', color: 'text.disabled', '&:hover': { color: 'error.main', bgcolor: 'transparent' } }}>
                          <DeleteOutline sx={{ fontSize: 16 }} />
                        </IconButton>
                      </Tooltip>
                    )}
                  </Box>
                  <Typography fontSize={{ xs: 11.5, sm: 12 }} lineHeight={1.5} color="text.disabled" noWrap>{r.userCount} 位</Typography>
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {GROUPS.map((g) => (
              <Fragment key={g}>
                <TableRow>
                  <TableCell className="group-cell" colSpan={roles.length + 1} sx={{ py: '6px', bgcolor: '#fcfcfd', fontSize: 12, fontWeight: 600, color: 'text.disabled', letterSpacing: '.04em' }}>
                    {/* 分組標題固定在左側，左右滑動時不會跟著移動 */}
                    <Box component="span" sx={{ position: 'sticky', left: { xs: 12, sm: 16 }, display: 'inline-block' }}>{g}</Box>
                  </TableCell>
                </TableRow>
                {PERMISSIONS.filter((p) => p.group === g).map((p) => (
                  <TableRow key={p.key} hover>
                    <TableCell sx={{ py: 1 }}>
                      {/* 說明不直接顯示，滑過名稱可查看 */}
                      <Tooltip title={p.desc || ''} placement="right"><Typography component="span" fontSize={{ xs: 13.5, sm: 14 }} fontWeight={500} sx={{ wordBreak: 'break-word' }}>{p.label}</Typography></Tooltip>
                    </TableCell>
                    {roles.map((r) => {
                      const on = permsOf(r).includes(p.key);
                      const changed = draft[r.id] && on !== r.permissions.includes(p.key);
                      return (
                        <TableCell key={r.id} align="center" sx={{ py: 0.5, bgcolor: changed ? '#fffbeb' : undefined }}>
                          <Checkbox checked={on} disabled={r.locked} onChange={() => toggle(r, p.key)}
                            slotProps={{ input: { 'aria-label': `${r.name}：${p.label}` } }} />
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </TableContainer>

      {/* 未儲存變更列 */}
      <Slide direction="up" in={changeCount > 0} mountOnEnter unmountOnExit>
        <Paper elevation={10} sx={{ position: 'fixed', zIndex: 1200, bottom: { xs: 12, sm: 24 }, left: { xs: 12, sm: '50%' }, right: { xs: 12, sm: 'auto' },
          transform: { sm: 'translateX(-50%) !important' }, px: 2, py: 1.25, borderRadius: 3, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: { xs: 1, sm: 2 }, bgcolor: '#111827', color: '#fff' }}>
          <Typography fontSize={14} sx={{ flex: { xs: '1 1 100%', sm: 'none' } }}>有 <b>{changeCount}</b> 項權限變更尚未儲存</Typography>
          <Button size="small" sx={{ color: '#d1d5db', ml: { xs: 'auto', sm: 0 } }} onClick={() => setDraft({})} disabled={saving}>捨棄</Button>
          <Button size="small" variant="contained" onClick={save} disabled={saving}>{saving ? '儲存中…' : '儲存變更'}</Button>
        </Paper>
      </Slide>

      <AppDialog open={newOpen} title="新增角色" onClose={() => setNewOpen(false)}
        actions={<><Button color="inherit" onClick={() => setNewOpen(false)}>取消</Button><Button variant="contained" onClick={create} disabled={!form.name.trim()}>建立</Button></>}>
        <Stack gap={2} pt={1}>
          <TextField autoFocus label="角色名稱" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例：部門主管" />
          <TextField label="說明（選填）" value={form.desc} onChange={(e) => setForm({ ...form, desc: e.target.value })} />
          <TextField select label="複製權限自" value={form.copyFrom} onChange={(e) => setForm({ ...form, copyFrom: e.target.value })}>
            <MenuItem value="">不複製（無任何權限）</MenuItem>
            {roles.filter((r) => !r.locked).map((r) => <MenuItem key={r.id} value={r.id}>{r.name}</MenuItem>)}
          </TextField>
        </Stack>
      </AppDialog>

      <ConfirmDialog open={!!delRole} title="刪除角色" onClose={() => setDelRole(null)}
        confirmText="刪除" onConfirm={remove}>
        <Typography>確定要刪除角色「{delRole?.name}」嗎？{delRole?.userCount ? <>目前仍有 <b>{delRole.userCount}</b> 位使用者屬於此角色，需先變更他們的角色。</> : ''}</Typography>
      </ConfirmDialog>
    </Box>
  );
}

