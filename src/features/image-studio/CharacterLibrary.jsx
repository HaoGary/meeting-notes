// AI 圖像工作室 › 角色庫（第 1 階段）：角色列表（縮圖為主）、角色編輯（基準圖、設定圖、特徵、特徵鎖定）
// - 選角色後回到生成：伺服器自動帶入基準圖與設定圖，前端提示詞寫入鎖定條件
// - 權限：檢視者只能使用；編輯者、擁有者可修改；更換基準圖需確認（伺服器回 CONFIRM_BASE）
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Button, Chip, CircularProgress, Collapse, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, InputBase, MenuItem, Select, Skeleton, Stack, TextField, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import SearchIcon from '@mui/icons-material/Search';
import AddIcon from '@mui/icons-material/Add';
import EditOutlined from '@mui/icons-material/EditOutlined';
import FavoriteIcon from '@mui/icons-material/Favorite';
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder';
import FolderSharedOutlined from '@mui/icons-material/FolderSharedOutlined';
import LockOutlined from '@mui/icons-material/LockOutlined';
import LockOpenOutlined from '@mui/icons-material/LockOpenOutlined';
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import AddPhotoAlternateOutlined from '@mui/icons-material/AddPhotoAlternateOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import { LOCK_ITEMS, DEFAULT_LOCKS, FREE_CHANGES, lockedCount, prepareImage } from './models';
import { colorsFromUrl } from './palette';
import ImagePreview from './ImagePreview';
import { actionsSx } from './dialogActions';

const FIELD_LABEL = { face: '五官', hair: '髮型', proportions: '比例', silhouette: '輪廓', palette: '配色', materials: '材質', style: '畫風', outfit: '服裝', accessories: '配件' };
export const VIEW_LABEL = { front: '正面', side: '側面', back: '背面', other: '其他' };
const checker = { backgroundColor: '#f4f4f5', backgroundImage: 'linear-gradient(45deg,#e4e4e7 25%,transparent 25%),linear-gradient(-45deg,#e4e4e7 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#e4e4e7 75%),linear-gradient(-45deg,transparent 75%,#e4e4e7 75%)', backgroundSize: '16px 16px', backgroundPosition: '0 0,0 8px,8px -8px,-8px 0' };

// ── 角色庫列表 ──
export function CharacterLibraryDialog({ open, onClose, characters, loading, projects, selectedId, onPick, onEdit, onNew, onFavorite, onProjects }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const full = useMediaQuery((t) => t.breakpoints.down('sm'));
  const list = useMemo(() => (characters || []).filter((c) => {
    if (filter === 'fav' && !c.favorite) return false;
    if (filter === 'mine' && c.projectId) return false;
    if (!['all', 'fav', 'mine'].includes(filter) && c.projectId !== filter) return false;
    const t = q.trim().toLowerCase();
    return !t || `${c.name} ${c.category}`.toLowerCase().includes(t);
  }), [characters, q, filter]);
  const projectName = (id) => projects.find((p) => p.id === id)?.name;
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md" fullScreen={full} aria-labelledby="is-lib-title" PaperProps={{ sx: { borderRadius: full ? 0 : 3 } }}>
      <Stack direction="row" alignItems="center" gap={1} sx={{ px: 2.5, pt: 2, pb: 1 }}>
        <Typography id="is-lib-title" fontSize={17} fontWeight={700} sx={{ mr: 'auto' }}>角色庫</Typography>
        <Button size="small" color="inherit" startIcon={<FolderSharedOutlined />} onClick={onProjects} sx={{ color: 'text.secondary' }}>專案與分享</Button>
        <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={onNew}>新增角色</Button>
        <IconButton size="small" aria-label="關閉角色庫" onClick={onClose}><CloseIcon fontSize="small" /></IconButton>
      </Stack>
      <Stack direction="row" alignItems="center" gap={1} sx={{ px: 2.5, pb: 1.5, flexWrap: 'wrap' }}>
        <Stack direction="row" alignItems="center" sx={{ flex: '1 1 200px', minWidth: 0, bgcolor: 'grey.100', borderRadius: 2, px: 1.25, height: 36 }}>
          <SearchIcon fontSize="small" sx={{ color: 'text.disabled', mr: 0.75 }} />
          <InputBase value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋名稱或分類" inputProps={{ 'aria-label': '搜尋角色' }} sx={{ flex: 1, fontSize: 14 }} />
        </Stack>
        <Stack direction="row" gap={0.75} sx={{ overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' }, maxWidth: '100%' }} role="group" aria-label="篩選角色">
          {[['all', '全部'], ['fav', '收藏'], ['mine', '個人'], ...projects.map((p) => [p.id, p.name])].map(([k, label]) => (
            <Chip key={k} label={label} size="small" clickable onClick={() => setFilter(k)} color={filter === k ? 'primary' : 'default'} variant={filter === k ? 'filled' : 'outlined'} aria-pressed={filter === k} sx={{ flexShrink: 0 }} />
          ))}
        </Stack>
      </Stack>
      <DialogContent sx={{ pt: 0.5, minHeight: 320 }}>
        {loading && !characters ? (
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 1.5 }}>{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} variant="rectangular" sx={{ aspectRatio: '1', height: 'auto', borderRadius: 2 }} />)}</Box>
        ) : list.length ? (
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 1.5 }} data-testid="is-char-grid">
            {list.map((c) => (
              <Box key={c.id} data-testid="is-char-card" sx={{ minWidth: 0 }}>
                <Box role="button" tabIndex={0} aria-label={`使用角色：${c.name}`} aria-pressed={selectedId === c.id} onClick={() => onPick(c)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(c); } }}
                  sx={{ position: 'relative', aspectRatio: '1', borderRadius: 2, overflow: 'hidden', cursor: 'pointer', ...checker, outline: 2, outlineOffset: -2, outlineColor: selectedId === c.id ? (t) => t.palette.primary.main : 'transparent',
                    '&:hover .is-char-actions, &:focus-within .is-char-actions': { opacity: 1 }, '&:focus-visible': { outlineColor: (t) => t.palette.primary.main } }}>
                  {c.baseUrl ? <Box component="img" src={c.baseUrl} alt="" loading="lazy" decoding="async" sx={{ width: '100%', height: '100%', objectFit: 'contain' }} /> : null}
                  <IconButton size="small" aria-label={c.favorite ? `取消收藏${c.name}` : `收藏${c.name}`} aria-pressed={c.favorite} onClick={(e) => { e.stopPropagation(); onFavorite(c); }}
                    sx={{ position: 'absolute', top: 6, right: 6, width: 30, height: 30, color: '#fff', bgcolor: 'rgba(17,24,39,.55)', '&:hover': { bgcolor: 'rgba(17,24,39,.75)' } }}>
                    {c.favorite ? <FavoriteIcon sx={{ fontSize: 16, color: '#ff5a7a' }} /> : <FavoriteBorderIcon sx={{ fontSize: 16 }} />}
                  </IconButton>
                  <Tooltip title={c.canEdit ? '編輯角色' : '檢視角色'}>
                    <IconButton className="is-char-actions" size="small" aria-label={`${c.canEdit ? '編輯' : '檢視'}${c.name}`} onClick={(e) => { e.stopPropagation(); onEdit(c); }}
                      sx={{ position: 'absolute', bottom: 6, right: 6, width: 30, height: 30, opacity: { xs: 1, md: 0 }, transition: 'opacity .15s', bgcolor: 'rgba(255,255,255,.94)', boxShadow: 1, '&:hover': { bgcolor: '#fff' } }}>
                      <EditOutlined sx={{ fontSize: 16 }} />
                    </IconButton>
                  </Tooltip>
                </Box>
                <Typography fontSize={13.5} fontWeight={600} noWrap mt={0.75}>{c.name}</Typography>
                <Typography fontSize={12} color="text.secondary" noWrap>{[c.category, c.projectId ? projectName(c.projectId) : '個人', c.role === 'viewer' ? '檢視' : null].filter(Boolean).join('・')}</Typography>
              </Box>
            ))}
          </Box>
        ) : (
          <Stack alignItems="center" justifyContent="center" gap={1.5} sx={{ minHeight: 280, color: 'text.secondary' }}>
            <Typography fontSize={14}>{characters?.length ? '沒有符合的角色' : '還沒有角色'}</Typography>
            {!characters?.length && <Button variant="outlined" startIcon={<AddIcon />} onClick={onNew}>新增第一個角色</Button>}
          </Stack>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ── 角色編輯 ──
const emptyForm = (init = {}) => ({
  id: init.id || null, name: init.name || '', category: init.category || '', projectId: init.projectId || '', baseImageId: init.baseImageId || null, baseUrl: init.baseUrl || null,
  refs: (init.refs || []).map((r) => ({ ...r })), features: { colors: [], ...(init.features || {}) }, locks: { ...DEFAULT_LOCKS, ...(init.locks || {}) }, prompt: init.prompt || '', analysisSha256: null,
});

export function CharacterEditorDialog({ open, initial, api, projects, toast, onClose, onSaved, onDeleted, onUse }) {
  const [form, setForm] = useState(emptyForm());
  const [busy, setBusy] = useState(''); // save | analyze | upload | delete
  const [analysis, setAnalysis] = useState(null); // { cached, usd } | { error }
  const [confirmBase, setConfirmBase] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [previewIdx, setPreviewIdx] = useState(null); // 放大預覽：0＝基準圖，其後為設定圖
  const baseInput = useRef(null); const refInput = useRef(null);
  const full = useMediaQuery((t) => t.breakpoints.down('sm'));
  const readOnly = !!initial?.id && initial.canEdit === false;
  const isNew = !form.id;
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setFeature = (k, v) => setForm((f) => ({ ...f, features: { ...f.features, [k]: v.slice(0, 200) } }));
  const editableProjects = projects.filter((p) => p.role === 'owner' || p.role === 'editor');

  const analyze = async (url = form.baseUrl, auto = false) => {
    if (!url) return;
    setBusy('analyze'); setAnalysis(null);
    try {
      const r = await api.imageStudio.characterAnalyze(url.startsWith('data:') ? { dataUrl: url } : { imageUrl: url });
      setForm((f) => ({ ...f, name: f.name || r.name || '', category: f.category || r.category || '', features: { ...f.features, ...r.features, colors: f.features.colors }, analysisSha256: r.sha256 || null }));
      setAnalysis({ cached: r.cached, usd: r.usd });
    } catch (e) { setAnalysis({ error: e.message }); if (!auto) toast(`AI 分析失敗：${e.message}`, 'error'); } finally { setBusy(''); }
  };
  const pickColors = async (url) => { const colors = await colorsFromUrl(url); if (colors.length) setForm((f) => ({ ...f, features: { ...f.features, colors } })); };

  useEffect(() => {
    if (!open) return;
    const f = emptyForm(initial || {});
    setForm(f); setAnalysis(null); setConfirmBase(false); setConfirmDelete(false); setAdvanced(false);
    // 從圖片建立新角色：自動計算色碼、AI 分析特徵（同一張圖不重複扣款）；儲存前可修改
    if (!f.id && f.baseUrl) { pickColors(f.baseUrl); analyze(f.baseUrl, true); }
  }, [open, initial]); // eslint-disable-line react-hooks/exhaustive-deps

  const upload = async (file) => {
    const img = await prepareImage(file);
    const r = await api.imageStudio.referenceUpload(img.dataUrl);
    return { id: r.id, url: r.url || img.dataUrl };
  };
  const changeBase = async (file) => {
    if (!file) return;
    setBusy('upload');
    try { const r = await upload(file); set({ baseImageId: r.id, baseUrl: r.url }); pickColors(r.url); if (isNew) analyze(r.url, true); }
    catch (e) { toast(`上傳失敗：${e.message}`, 'error'); } finally { setBusy(''); }
  };
  const addRefs = async (files) => {
    const list = [...(files || [])].slice(0, Math.max(0, 6 - form.refs.length));
    if (!list.length) { toast('設定圖最多 6 張', 'warning'); return; }
    setBusy('upload');
    try {
      for (const f of list) { const r = await upload(f); setForm((x) => ({ ...x, refs: [...x.refs, { id: r.id, url: r.url, view: ['front', 'side', 'back'][x.refs.length] || 'other' }] })); }
    } catch (e) { toast(`上傳失敗：${e.message}`, 'error'); } finally { setBusy(''); }
  };

  const save = async (withConfirm = false) => {
    if (!form.name.trim()) { toast('請輸入角色名稱', 'warning'); return; }
    if (!form.baseImageId) { toast('請先指定基準圖', 'warning'); return; }
    setBusy('save');
    try {
      const c = await api.imageStudio.characterSave({ id: form.id || undefined, name: form.name, category: form.category, projectId: form.projectId || null, baseImageId: form.baseImageId,
        refs: form.refs.map((r) => ({ id: r.id, view: r.view })), features: form.features, locks: form.locks, prompt: form.prompt, analysisSha256: form.analysisSha256, confirmBase: withConfirm || undefined });
      setConfirmBase(false); toast(isNew ? `已建立角色「${c.name}」` : '已儲存角色'); onSaved(c);
    } catch (e) {
      if (e.code === 'CONFIRM_BASE') setConfirmBase(true); else toast(e.message, 'error');
    } finally { setBusy(''); }
  };
  const remove = async () => {
    setBusy('delete');
    try { await api.imageStudio.characterDelete(form.id); toast('已刪除角色'); setConfirmDelete(false); onDeleted(form.id); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(''); }
  };

  const thumb = (url, size, onClick) => <Box component="img" src={url} alt="" onClick={onClick} sx={{ width: size, height: size, objectFit: 'contain', borderRadius: 1.5, ...checker, display: 'block', cursor: onClick ? 'zoom-in' : 'default' }} />;
  const previewList = [...(form.baseUrl ? [{ key: 'base', src: form.baseUrl, caption: `${form.name || '角色'}・基準圖` }] : []), ...form.refs.filter((r) => r.url).map((r) => ({ key: r.id, src: r.url, caption: `${form.name || '角色'}・${VIEW_LABEL[r.view] || '設定圖'}` }))];
  const canDelete = !isNew && (initial?.role === 'owner' || projects.find((p) => p.id === initial?.projectId)?.role === 'owner');
  return (
    <>
      <Dialog open={open} onClose={busy ? undefined : onClose} disableEscapeKeyDown={previewIdx !== null} disableEnforceFocus={previewIdx !== null} fullWidth maxWidth="md" fullScreen={full} aria-labelledby="is-char-title" PaperProps={{ sx: { borderRadius: full ? 0 : 3 } }}>
        <Stack direction="row" alignItems="center" gap={1} sx={{ px: 2.5, pt: 2, pb: 1 }}>
          <Typography id="is-char-title" fontSize={17} fontWeight={700} sx={{ mr: 'auto' }}>{isNew ? '新增角色' : readOnly ? form.name : `編輯「${form.name || '角色'}」`}</Typography>
          {readOnly && <Chip size="small" label="檢視者：只能使用" />}
          <IconButton size="small" aria-label="關閉角色編輯" onClick={onClose} disabled={!!busy}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
        <DialogContent sx={{ pt: 1 }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '232px minmax(0, 1fr)' }, gap: 3 }}>
            {/* 左：基準圖＋設定圖 */}
            <Stack gap={1.5}>
              <Box sx={{ position: 'relative' }}>
                {form.baseUrl ? <Box component="img" src={form.baseUrl} alt="角色基準圖" onClick={() => setPreviewIdx(0)} sx={{ width: '100%', aspectRatio: '1', objectFit: 'contain', borderRadius: 2, ...checker, display: 'block', cursor: 'zoom-in' }} />
                  : <Button fullWidth variant="outlined" onClick={() => baseInput.current?.click()} disabled={readOnly || !!busy} sx={{ aspectRatio: '1', borderStyle: 'dashed', borderRadius: 2, flexDirection: 'column', gap: 1, color: 'text.secondary' }}><AddPhotoAlternateOutlined />上傳角色圖</Button>}
                {form.baseUrl && <Chip size="small" label="基準圖" sx={{ position: 'absolute', top: 8, left: 8, bgcolor: 'rgba(255,255,255,.94)', fontWeight: 600 }} />}
                {form.baseUrl && !readOnly && <Button size="small" variant="contained" color="inherit" onClick={() => baseInput.current?.click()} disabled={!!busy} sx={{ position: 'absolute', bottom: 8, right: 8, bgcolor: 'rgba(255,255,255,.94)', boxShadow: 1 }}>更換</Button>}
              </Box>
              <Box>
                <Typography fontSize={12.5} color="text.secondary" mb={0.75}>設定圖（正面、側面、背面，最多 6 張）</Typography>
                <Stack direction="row" gap={1} flexWrap="wrap" data-testid="is-char-refs">
                  {form.refs.map((r, i) => (
                    <Stack key={r.id} gap={0.5} sx={{ width: 64 }}>
                      <Box sx={{ position: 'relative' }}>
                        {thumb(r.url, 64, () => setPreviewIdx((form.baseUrl ? 1 : 0) + form.refs.filter((x) => x.url).findIndex((x) => x.id === r.id)))}
                        {!readOnly && <IconButton size="small" aria-label={`移除設定圖 ${i + 1}`} onClick={() => set({ refs: form.refs.filter((x) => x.id !== r.id) })} sx={{ position: 'absolute', top: 2, right: 2, p: 0.25, bgcolor: 'rgba(255,255,255,.94)' }}><CloseIcon sx={{ fontSize: 13 }} /></IconButton>}
                      </Box>
                      <Select size="small" value={r.view} disabled={readOnly} onChange={(e) => set({ refs: form.refs.map((x) => (x.id === r.id ? { ...x, view: e.target.value } : x)) })} inputProps={{ 'aria-label': `設定圖 ${i + 1} 視角` }}
                        sx={{ fontSize: 12, '& .MuiSelect-select': { py: 0.25, pl: 0.75 } }}>
                        {Object.entries(VIEW_LABEL).map(([k, v]) => <MenuItem key={k} value={k} sx={{ fontSize: 13 }}>{v}</MenuItem>)}
                      </Select>
                    </Stack>
                  ))}
                  {!readOnly && form.refs.length < 6 && (
                    <Button variant="outlined" aria-label="新增設定圖" onClick={() => refInput.current?.click()} disabled={!!busy} sx={{ width: 64, height: 64, minWidth: 0, borderStyle: 'dashed', borderRadius: 1.5, color: 'text.secondary' }}><AddIcon /></Button>
                  )}
                </Stack>
              </Box>
              <input ref={baseInput} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => { changeBase(e.target.files?.[0]); e.target.value = ''; }} />
              <input ref={refInput} type="file" hidden multiple accept="image/png,image/jpeg,image/webp" onChange={(e) => { addRefs(e.target.files); e.target.value = ''; }} />
            </Stack>

            {/* 右：基本資料、特徵與鎖定 */}
            <Stack gap={2} sx={{ minWidth: 0 }}>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1.4fr 1fr 1.2fr' }, gap: 1.5 }}>
                <TextField size="small" label="名稱" required value={form.name} onChange={(e) => set({ name: e.target.value.slice(0, 40) })} disabled={readOnly} />
                <TextField size="small" label="分類" value={form.category} onChange={(e) => set({ category: e.target.value.slice(0, 30) })} disabled={readOnly} placeholder="例：吉祥物" />
                <TextField size="small" select label="專案" value={form.projectId} onChange={(e) => set({ projectId: e.target.value })} disabled={readOnly || (!isNew && initial?.role !== 'owner' && projects.find((p) => p.id === initial?.projectId)?.role !== 'owner')}
                  SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} inputProps={{ 'aria-label': '專案' }}>
                  <MenuItem value="">個人（只有自己）</MenuItem>
                  {(readOnly ? projects : editableProjects).map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
                </TextField>
              </Box>

              <Stack direction="row" alignItems="center" gap={1.25} flexWrap="wrap">
                <Typography fontSize={14} fontWeight={700} sx={{ mr: 'auto' }}>特徵與鎖定</Typography>
                <Typography fontSize={12} color="text.secondary" data-testid="is-char-analysis">
                  {busy === 'analyze' ? 'AI 分析中…' : analysis?.error ? `分析失敗：${analysis.error}` : analysis ? (analysis.cached ? '已分析過，未重新扣款' : `已帶入 AI 分析（約 US$${Number(analysis.usd).toFixed(4)}）`) : ''}
                </Typography>
                {!readOnly && <Button size="small" variant="outlined" startIcon={busy === 'analyze' ? <CircularProgress size={14} /> : <AutoAwesomeOutlined />} disabled={!form.baseUrl || !!busy} onClick={() => analyze()}>AI 分析特徵</Button>}
              </Stack>
              <Typography fontSize={12.5} color="text.secondary" mt={-1}>鎖定的特徵每次生成都會保持；{FREE_CHANGES.join('、')}永遠可以改。已鎖定 {lockedCount(form.locks)} 項。</Typography>

              <Stack gap={1} data-testid="is-char-locks">
                {LOCK_ITEMS.map(([k, label, fields]) => {
                  const on = !!form.locks[k];
                  return (
                    <Box key={k} sx={{ display: 'grid', gridTemplateColumns: '112px minmax(0, 1fr)', gap: 1, alignItems: 'start' }}>
                      <Button size="small" onClick={() => set({ locks: { ...form.locks, [k]: !on } })} disabled={readOnly} aria-pressed={on} aria-label={`${on ? '解除鎖定' : '鎖定'}${label}`}
                        startIcon={on ? <LockOutlined sx={{ fontSize: '16px !important' }} /> : <LockOpenOutlined sx={{ fontSize: '16px !important' }} />}
                        sx={{ justifyContent: 'flex-start', height: 36, px: 1.25, borderRadius: 2, fontSize: 13, fontWeight: 600, color: on ? 'primary.main' : 'text.secondary', bgcolor: on ? (t) => alpha(t.palette.primary.main, 0.08) : 'grey.100', '&:hover': { bgcolor: on ? (t) => alpha(t.palette.primary.main, 0.14) : 'grey.200' } }}>{label}</Button>
                      <Stack gap={0.75} sx={{ minWidth: 0 }}>
                        <Box sx={{ display: 'grid', gridTemplateColumns: fields.length > 1 ? { xs: '1fr', sm: '1fr 1fr' } : '1fr', gap: 0.75 }}>
                          {fields.map((fk) => (
                            <InputBase key={fk} value={form.features[fk] || ''} onChange={(e) => setFeature(fk, e.target.value)} disabled={readOnly} multiline maxRows={3} placeholder={FIELD_LABEL[fk]} inputProps={{ 'aria-label': FIELD_LABEL[fk] }}
                              sx={{ fontSize: 13.5, px: 1.25, py: 0.75, minHeight: 36, borderRadius: 2, border: 1, borderColor: 'divider', '&.Mui-focused': { borderColor: 'primary.main' } }} />
                          ))}
                        </Box>
                        {k === 'palette' && (
                          <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap" data-testid="is-char-colors">
                            {(form.features.colors || []).map((c) => (
                              <Tooltip key={c} title={readOnly ? c : `${c}（點一下移除）`}>
                                <Box component="button" type="button" disabled={readOnly} onClick={() => setForm((f) => ({ ...f, features: { ...f.features, colors: f.features.colors.filter((x) => x !== c) } }))} aria-label={`色碼 ${c}`}
                                  sx={{ width: 26, height: 26, borderRadius: '50%', bgcolor: c, border: 1, borderColor: 'divider', cursor: readOnly ? 'default' : 'pointer', p: 0 }} />
                              </Tooltip>
                            ))}
                            {!readOnly && (form.features.colors || []).length < 8 && (
                              <Tooltip title="新增色碼"><Box component="label" sx={{ width: 26, height: 26, borderRadius: '50%', border: 1, borderStyle: 'dashed', borderColor: 'grey.400', display: 'grid', placeItems: 'center', cursor: 'pointer', color: 'text.secondary', position: 'relative' }}>
                                <AddIcon sx={{ fontSize: 15 }} />
                                <input type="color" aria-label="新增色碼" style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }} onChange={(e) => setForm((f) => ({ ...f, features: { ...f.features, colors: [...new Set([...(f.features.colors || []), e.target.value.toLowerCase()])].slice(0, 8) } }))} />
                              </Box></Tooltip>
                            )}
                            <Typography fontSize={11.5} color="text.disabled">色碼由基準圖自動計算</Typography>
                          </Stack>
                        )}
                      </Stack>
                    </Box>
                  );
                })}
              </Stack>

              <Box>
                <Button size="small" color="inherit" onClick={() => setAdvanced((v) => !v)} endIcon={<KeyboardArrowDownIcon sx={{ transform: advanced ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />} aria-expanded={advanced} sx={{ color: 'text.secondary', px: 0.5 }}>進階設定</Button>
                <Collapse in={advanced}>
                  <Stack gap={1.5} mt={1}>
                    <TextField size="small" label="一句話描述" value={form.features.summary || ''} onChange={(e) => setFeature('summary', e.target.value)} disabled={readOnly} />
                    <TextField size="small" label="專屬提示詞" multiline minRows={2} value={form.prompt} onChange={(e) => set({ prompt: e.target.value.slice(0, 2000) })} disabled={readOnly} helperText="每次用這個角色生成都會帶入，例：永遠戴紅色圍巾、左眼下有星形胎記" />
                  </Stack>
                </Collapse>
              </Box>
            </Stack>
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 2.5, pb: 2, ...actionsSx }}>
          {canDelete && <Button color="error" onClick={() => setConfirmDelete(true)} disabled={!!busy} sx={{ mr: 'auto' }}>刪除角色</Button>}
          {readOnly ? (
            <><Button color="inherit" onClick={onClose}>關閉</Button><Button variant="contained" onClick={() => onUse(initial)}>用這個角色生成</Button></>
          ) : (
            <><Button color="inherit" onClick={onClose} disabled={!!busy}>取消</Button>
              <Button variant="contained" onClick={() => save(false)} disabled={!!busy || busy === 'upload'} startIcon={busy === 'save' ? <CircularProgress size={14} color="inherit" /> : null}>{isNew ? '建立角色' : '儲存'}</Button></>
          )}
        </DialogActions>
      </Dialog>
      <ImagePreview open={previewIdx !== null && previewList.length > 0} images={previewList} index={Math.min(previewIdx ?? 0, Math.max(0, previewList.length - 1))} onClose={() => setPreviewIdx(null)} onIndexChange={setPreviewIdx} />
      <Dialog open={confirmBase} onClose={() => setConfirmBase(false)} maxWidth="xs" fullWidth>
        <DialogTitle>更換角色基準圖？</DialogTitle>
        <DialogContent><Typography fontSize={14}>之後用這個角色生成，都會以新的基準圖為準。</Typography></DialogContent>
        <DialogActions sx={actionsSx}><Button color="inherit" onClick={() => setConfirmBase(false)}>取消</Button><Button variant="contained" onClick={() => save(true)} disabled={busy === 'save'}>確定更換</Button></DialogActions>
      </Dialog>
      <Dialog open={confirmDelete} onClose={() => setConfirmDelete(false)} maxWidth="xs" fullWidth>
        <DialogTitle>刪除角色「{form.name}」？</DialogTitle>
        <DialogContent><Typography fontSize={14}>角色設定會刪除；已生成的圖片仍保留在各自的生成紀錄。</Typography></DialogContent>
        <DialogActions sx={actionsSx}><Button color="inherit" onClick={() => setConfirmDelete(false)}>取消</Button><Button color="error" variant="contained" onClick={remove} disabled={busy === 'delete'}>刪除</Button></DialogActions>
      </Dialog>
    </>
  );
}
