// AI 圖像工作室 › 專案與分享（第 1 階段）：專案＝分享單位；擁有者管理成員（編輯者／檢視者），成員可自行退出
// 加入的同事需有「使用 AI 圖像工作室」權限（伺服器同樣檢查）
import { useEffect, useState } from 'react';
import {
  Autocomplete, Avatar, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, Select, Stack, TextField, Typography, useMediaQuery,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import AddIcon from '@mui/icons-material/Add';
import PersonRemoveOutlined from '@mui/icons-material/PersonRemoveOutlined';
import { actionsSx } from './dialogActions';

export const ROLE_LABEL = { owner: '擁有者', editor: '編輯者', viewer: '檢視者' };

export default function ProjectsDialog({ open, onClose, api, toast, onChanged, currentUserId }) {
  const [projects, setProjects] = useState(null);
  const [sel, setSel] = useState(null);
  const [members, setMembers] = useState(null);
  const [people, setPeople] = useState([]);
  const [newName, setNewName] = useState('');
  const [edit, setEdit] = useState({ name: '', description: '' });
  const [add, setAdd] = useState({ person: null, role: 'viewer' });
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState(null); // { kind: 'delete'|'leave' }
  const full = useMediaQuery((t) => t.breakpoints.down('sm'));
  const project = projects?.find((p) => p.id === sel) || null;
  const owner = project?.role === 'owner';

  const load = async (keep = sel) => {
    const list = await api.imageStudio.projects();
    setProjects(list);
    const next = list.find((p) => p.id === keep) ? keep : list[0]?.id || null;
    setSel(next);
    return list;
  };
  useEffect(() => {
    if (!open) return;
    setProjects(null); setMembers(null); setNewName('');
    load(null).catch((e) => toast(e.message, 'error'));
    api.imageStudio.directory().then(setPeople).catch(() => setPeople([]));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || !sel) { setMembers(null); return; }
    const p = projects?.find((x) => x.id === sel);
    setEdit({ name: p?.name || '', description: p?.description || '' }); setAdd({ person: null, role: 'viewer' });
    setMembers(null);
    api.imageStudio.projectMembers(sel).then(setMembers).catch((e) => toast(e.message, 'error'));
  }, [sel, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (key, fn) => { setBusy(key); try { await fn(); onChanged?.(); } catch (e) { toast(e.message, 'error'); } finally { setBusy(''); } };
  const create = () => run('create', async () => {
    const p = await api.imageStudio.projectSave({ name: newName }); setNewName(''); await load(p.id); toast(`已建立專案「${p.name}」`);
  });
  const saveInfo = () => run('info', async () => { await api.imageStudio.projectSave({ id: sel, ...edit }); await load(sel); toast('已儲存專案'); });
  const addMember = () => run('add', async () => {
    setMembers(await api.imageStudio.memberSet(sel, add.person.id, add.role)); setAdd({ person: null, role: 'viewer' }); await load(sel);
  });
  const setRole = (userId, role) => run(`role-${userId}`, async () => { setMembers(await api.imageStudio.memberSet(sel, userId, role)); });
  const removeMember = (userId) => run(`rm-${userId}`, async () => { await api.imageStudio.memberRemove(sel, userId); setMembers((m) => m.filter((x) => x.userId !== userId)); await load(sel); });
  const doConfirm = () => run('confirm', async () => {
    if (confirm.kind === 'delete') { await api.imageStudio.projectDelete(sel); toast('已刪除專案，裡面的角色回到建立者個人'); }
    else { await api.imageStudio.memberRemove(sel, currentUserId); toast('已退出專案'); }
    setConfirm(null); await load(null);
  });
  const candidates = people.filter((p) => !(members || []).some((m) => m.userId === p.id));

  return (
    <>
      <Dialog open={open} onClose={onClose} fullWidth maxWidth="md" fullScreen={full} aria-labelledby="is-proj-title" PaperProps={{ sx: { borderRadius: full ? 0 : 3 } }}>
        <Stack direction="row" alignItems="center" sx={{ px: 2.5, pt: 2, pb: 1 }}>
          <Typography id="is-proj-title" fontSize={17} fontWeight={700} sx={{ mr: 'auto' }}>專案與分享</Typography>
          <IconButton size="small" aria-label="關閉專案與分享" onClick={onClose}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
        <DialogContent sx={{ pt: 0.5 }}>
          <Typography fontSize={13} color="text.secondary" mb={2}>把角色放進專案，專案成員就能用這些角色生成；編輯者可以修改角色。</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '240px minmax(0, 1fr)' }, gap: 3 }}>
            <Stack gap={1}>
              <Stack direction="row" gap={1}>
                <TextField size="small" fullWidth placeholder="新專案名稱" value={newName} onChange={(e) => setNewName(e.target.value.slice(0, 60))} inputProps={{ 'aria-label': '新專案名稱' }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && newName.trim()) create(); }} />
                <Button variant="contained" onClick={create} disabled={!newName.trim() || busy === 'create'} aria-label="建立專案" sx={{ minWidth: 0, px: 1.25 }}><AddIcon /></Button>
              </Stack>
              <Stack gap={0.5} role="list" aria-label="專案" sx={{ mt: 0.5 }}>
                {projects === null ? <CircularProgress size={18} sx={{ m: 1 }} /> : projects.length ? projects.map((p) => (
                  <Box key={p.id} role="listitem">
                    <Box component="button" type="button" onClick={() => setSel(p.id)} aria-current={sel === p.id}
                      sx={{ width: '100%', textAlign: 'left', border: 0, font: 'inherit', cursor: 'pointer', px: 1.5, py: 1, borderRadius: 2, bgcolor: sel === p.id ? (t) => alpha(t.palette.primary.main, 0.08) : 'transparent', '&:hover': { bgcolor: sel === p.id ? (t) => alpha(t.palette.primary.main, 0.12) : 'grey.100' }, '&:focus-visible': { outline: 2, outlineColor: (t) => t.palette.primary.main } }}>
                      <Typography fontSize={14} fontWeight={600} noWrap color={sel === p.id ? 'primary.main' : 'text.primary'}>{p.name}</Typography>
                      <Typography fontSize={12} color="text.secondary">{ROLE_LABEL[p.role]}・{p.members} 人・{p.characters} 個角色</Typography>
                    </Box>
                  </Box>
                )) : <Typography fontSize={13} color="text.disabled" sx={{ px: 1 }}>還沒有專案</Typography>}
              </Stack>
            </Stack>

            {project ? (
              <Stack gap={2} sx={{ minWidth: 0 }} data-testid="is-proj-detail">
                {owner ? (
                  <Stack gap={1.25}>
                    <TextField size="small" label="專案名稱" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value.slice(0, 60) })} />
                    <TextField size="small" label="說明（選填）" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value.slice(0, 500) })} />
                    {(edit.name !== project.name || edit.description !== project.description) && <Button size="small" variant="outlined" onClick={saveInfo} disabled={!edit.name.trim() || busy === 'info'} sx={{ alignSelf: 'flex-start' }}>儲存專案</Button>}
                  </Stack>
                ) : (
                  <Box><Typography fontSize={16} fontWeight={700}>{project.name}</Typography>{project.description && <Typography fontSize={13} color="text.secondary">{project.description}</Typography>}</Box>
                )}
                <Box>
                  <Typography fontSize={14} fontWeight={700} mb={1}>成員</Typography>
                  {owner && (
                    <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} mb={1.5}>
                      <Autocomplete size="small" sx={{ flex: 1 }} options={candidates} value={add.person} onChange={(_, v) => setAdd({ ...add, person: v })} getOptionLabel={(o) => o.name} isOptionEqualToValue={(a, b) => a.id === b.id}
                        renderOption={(props, o) => <li {...props} key={o.id}><Stack><Typography fontSize={14}>{o.name}</Typography>{o.email && <Typography fontSize={12} color="text.secondary">{o.email}</Typography>}</Stack></li>}
                        renderInput={(params) => <TextField {...params} placeholder="加入同事（需有使用權限）" inputProps={{ ...params.inputProps, 'aria-label': '加入同事' }} />} noOptionsText="沒有可加入的同事" />
                      <Select size="small" value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value })} inputProps={{ 'aria-label': '新成員角色' }} sx={{ minWidth: 104 }}>
                        <MenuItem value="viewer">檢視者</MenuItem><MenuItem value="editor">編輯者</MenuItem>
                      </Select>
                      <Button variant="contained" onClick={addMember} disabled={!add.person || busy === 'add'}>加入</Button>
                    </Stack>
                  )}
                  <Stack gap={0.25} data-testid="is-proj-members">
                    {members === null ? <CircularProgress size={18} sx={{ m: 1 }} /> : members.map((m) => (
                      <Stack key={m.userId} direction="row" alignItems="center" gap={1.25} sx={{ py: 0.75 }} data-testid="is-proj-member">
                        <Avatar sx={{ width: 32, height: 32, fontSize: 14, bgcolor: m.color || 'grey.400' }}>{(m.name || '?').slice(0, 1)}</Avatar>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography fontSize={14} noWrap>{m.name}</Typography>
                          {m.email && <Typography fontSize={12} color="text.secondary" noWrap>{m.email}</Typography>}
                        </Box>
                        {owner && m.role !== 'owner' ? (
                          <>
                            <Select size="small" value={m.role} onChange={(e) => setRole(m.userId, e.target.value)} inputProps={{ 'aria-label': `${m.name} 的角色` }} sx={{ fontSize: 13, minWidth: 96 }}>
                              <MenuItem value="viewer">檢視者</MenuItem><MenuItem value="editor">編輯者</MenuItem>
                            </Select>
                            <IconButton size="small" aria-label={`移除${m.name}`} onClick={() => removeMember(m.userId)} disabled={busy === `rm-${m.userId}`}><PersonRemoveOutlined fontSize="small" /></IconButton>
                          </>
                        ) : <Chip size="small" label={ROLE_LABEL[m.role]} variant={m.role === 'owner' ? 'filled' : 'outlined'} />}
                      </Stack>
                    ))}
                  </Stack>
                </Box>
                <Box sx={{ pt: 1, borderTop: 1, borderColor: 'divider' }}>
                  {owner ? <Button color="error" size="small" onClick={() => setConfirm({ kind: 'delete' })}>刪除專案</Button>
                    : <Button color="inherit" size="small" onClick={() => setConfirm({ kind: 'leave' })} disabled={!currentUserId}>退出專案</Button>}
                </Box>
              </Stack>
            ) : projects?.length === 0 ? (
              <Stack alignItems="center" justifyContent="center" sx={{ minHeight: 200, color: 'text.secondary' }}><Typography fontSize={14}>輸入名稱建立第一個專案</Typography></Stack>
            ) : null}
          </Box>
        </DialogContent>
      </Dialog>
      <Dialog open={!!confirm} onClose={() => setConfirm(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{confirm?.kind === 'delete' ? `刪除專案「${project?.name}」？` : `退出專案「${project?.name}」？`}</DialogTitle>
        <DialogContent><Typography fontSize={14}>{confirm?.kind === 'delete' ? '成員會失去存取權；專案裡的角色回到各自建立者個人，不會被刪除。' : '退出後就無法使用這個專案的角色，需請擁有者重新加入。'}</Typography></DialogContent>
        <DialogActions sx={actionsSx}><Button color="inherit" onClick={() => setConfirm(null)}>取消</Button><Button color="error" variant="contained" onClick={doConfirm} disabled={busy === 'confirm'}>{confirm?.kind === 'delete' ? '刪除' : '退出'}</Button></DialogActions>
      </Dialog>
    </>
  );
}
