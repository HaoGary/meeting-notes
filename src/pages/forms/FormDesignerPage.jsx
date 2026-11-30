// 表單中心 › 表單設計器（需 forms.design）：三欄式（工具箱／畫布／設定面板），自動儲存草稿、復原重做、預覽、發布版本
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, closestCenter, pointerWithin, useSensor, useSensors } from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import {
  Alert, Box, Button, Chip, CircularProgress, Divider, IconButton, ListItemIcon, Menu, MenuItem, Paper, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import ArrowBack from '@mui/icons-material/ArrowBack';
import Undo from '@mui/icons-material/Undo';
import Redo from '@mui/icons-material/Redo';
import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import MoreHoriz from '@mui/icons-material/MoreHoriz';
import RestoreOutlined from '@mui/icons-material/RestoreOutlined';
import PublishOutlined from '@mui/icons-material/PublishOutlined';
import DesktopWindowsOutlined from '@mui/icons-material/DesktopWindowsOutlined';
import { AppDialog, SaveStatus, useToast, ConfirmDialog } from '../../components/common/ui';
import { useDevice } from '../../hooks/useDevice';
import { FIELD_TYPE, defaultConfig } from '../../features/forms/fieldTypes';
import { fieldItems, newId } from '../../features/forms/schema';
import { publishProblems } from '../../features/forms/schemaCheck';
import useHistory from '../../features/forms/designer/useHistory';
import * as ops from '../../features/forms/designer/ops';
import Toolbox from '../../features/forms/designer/Toolbox';
import Canvas from '../../features/forms/designer/Canvas';
import Inspector from '../../features/forms/designer/Inspector';
import PreviewDialog from '../../features/forms/PreviewDialog';
import { fmtDateTime } from '../../features/forms/format';
import { forbiddenMessage } from './FormsPage';

const STATUS_LABEL = { draft: ['草稿', '#6b7280', '#f3f4f6'], active: ['啟用中', '#047857', '#ecfdf5'], inactive: ['已停用', '#b45309', '#fffbeb'] };
const SAVE_DELAY = 800;

// 拖拉判定：工具箱／屬性庫只看指標實際停留的位置；區塊只和區塊比較；欄位優先對準其他欄位
function collision(args) {
  const src = args.active.data.current?.source;
  if (src === 'section') return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => c.data.current?.source === 'section') });
  const cands = args.droppableContainers.filter((c) => c.data.current?.source !== 'section');
  const hits = pointerWithin({ ...args, droppableContainers: cands });
  if (hits.length) {
    const items = hits.filter((h) => h.data?.droppableContainer?.data.current?.source === 'item' || cands.find((c) => c.id === h.id)?.data.current?.source === 'item');
    return items.length ? items : hits;
  }
  if (src === 'new' || src === 'attr') return args.pointerCoordinates ? [] : closestCenter({ ...args, droppableContainers: cands });
  return closestCenter({ ...args, droppableContainers: cands });
}

function uniqueName(base, attributes) {
  const names = new Set(attributes.map((a) => a.name));
  if (!names.has(base)) return base;
  let n = 2; while (names.has(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
}
function uniqueCode(type, attributes) {
  const codes = new Set(attributes.map((a) => a.code));
  let n = 1; while (codes.has(`${type}_${n}`)) n += 1;
  return `${type}_${n}`;
}

const FormDesignerPage = forwardRef(function FormDesignerPage({ api, formId, onBack }, ref) {
  const toast = useToast();
  const { isDesktop } = useDevice();
  const [design, setDesign] = useState(null); // { form, draft, published, recordAttributeIds }
  const [attributes, setAttributes] = useState([]);
  const [error, setError] = useState('');
  const history = useHistory(null);
  const { schema } = history;
  const [selected, setSelected] = useState(null);
  const [save, setSave] = useState({ status: 'saved', at: null, error: null });
  const [active, setActive] = useState(null); // 拖拉中的項目資料
  const [dropTarget, setDropTarget] = useState(null); // { sectionId, itemId }
  const [dialog, setDialog] = useState(null);
  const [menu, setMenu] = useState(null);
  const [attrDirty, setAttrDirty] = useState(false);
  const loaded = useRef(false);
  const base = useRef(undefined); // 草稿的 updatedAt（衝突偵測）
  const timer = useRef(null);
  const saving = useRef(Promise.resolve());
  const latest = useRef(null);

  const attrsById = useMemo(() => Object.fromEntries(attributes.map((a) => [a.id, a])), [attributes]);
  const usedIds = useMemo(() => new Set(schema ? fieldItems(schema).map((it) => it.attributeId) : []), [schema]);
  const loadAttributes = useCallback(() => api.forms.attributes.list().then(setAttributes), [api]);

  useEffect(() => {
    let alive = true;
    Promise.all([api.forms.getDesign(formId), api.forms.attributes.list()]).then(([d, attrs]) => {
      if (!alive) return;
      setDesign(d); setAttributes(attrs); history.reset(d.schema);
      base.current = d.draft ? d.draft.updatedAt : undefined;
      setSave({ status: 'saved', at: d.draft?.updatedAt || null, error: null });
      latest.current = d.schema;
      setTimeout(() => { loaded.current = true; }, 0);
    }).catch((e) => setError(e.status === 404 ? '找不到這張表單，可能已被刪除。' : forbiddenMessage(e)));
    return () => { alive = false; };
  }, [api, formId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── 自動儲存草稿 ──
  const doSave = useCallback(() => {
    clearTimeout(timer.current); timer.current = null;
    const snapshot = latest.current;
    saving.current = saving.current.then(async () => {
      setSave((s) => ({ ...s, status: 'saving' }));
      try {
        const r = await api.forms.saveDraft(formId, snapshot, { baseUpdatedAt: base.current });
        base.current = r.updatedAt;
        setDesign((d) => ({ ...d, draft: { updatedAt: r.updatedAt } }));
        setSave({ status: latest.current === snapshot ? 'saved' : 'dirty', at: r.updatedAt, error: null });
        return true;
      } catch (e) {
        setSave({ status: e.status === 409 ? 'conflict' : 'error', at: null, error: e });
        if (e.status === 422) toast(e.message, 'error');
        return false;
      }
    });
    return saving.current;
  }, [api, formId, toast]);
  useEffect(() => {
    if (!schema || !loaded.current || schema === latest.current) return;
    latest.current = schema;
    if (save.status === 'conflict') return;
    setSave((s) => ({ ...s, status: 'dirty' }));
    clearTimeout(timer.current);
    timer.current = setTimeout(doSave, SAVE_DELAY);
  }, [schema]); // eslint-disable-line react-hooks/exhaustive-deps
  const flush = useCallback(() => (timer.current ? doSave() : saving.current), [doSave]);
  // 離開頁面前（App 的離開確認）：先存完草稿；共用屬性有未儲存的修改則需要使用者確認
  const saveFailed = save.status === 'error' || save.status === 'conflict';
  useImperativeHandle(ref, () => ({
    isDirty: () => attrDirty || !!timer.current || save.status === 'saving' || saveFailed,
    flush: async () => { if (attrDirty) return false; return (await flush()) !== false; },
    unsavedMessage: () => (attrDirty ? '「共用屬性」有尚未儲存的修改，離開後會遺失。' : null),
  }), [attrDirty, flush, save.status, saveFailed]);
  useEffect(() => {
    const warn = (e) => { if (timer.current || save.status === 'saving' || attrDirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [save.status, attrDirty]);
  useEffect(() => () => { if (timer.current) doSave(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── 選取（共用屬性有未儲存修改時先確認） ──
  const select = useCallback((sel) => {
    if (attrDirty && JSON.stringify(sel) !== JSON.stringify(selected)) { setDialog({ type: 'attrDirty', next: sel }); return; }
    setSelected(sel);
  }, [attrDirty, selected]);

  // ── 版面操作 ──
  const insertSeq = useRef(0);
  const insertAt = useCallback(async (src, target) => {
    const seq = ++insertSeq.current;
    // target: { sectionId, index }；沒有指定時加到選取位置之後，或最後一個區塊
    let t = target;
    if (!t) {
      if (selected?.kind === 'item') { const f = ops.findItem(schema, selected.id); if (f) t = { sectionId: f.section.id, index: f.index + 1 }; }
      else if (selected?.kind === 'section') t = { sectionId: selected.id, index: null };
      else t = { sectionId: schema.sections[schema.sections.length - 1].id, index: null };
    }
    let item;
    if (src.source === 'new' && src.type === 'description') {
      item = { id: newId('i'), kind: 'text', span: 12, content: '' };
    } else if (src.source === 'new') {
      const t2 = FIELD_TYPE[src.type];
      try {
        const attr = await api.forms.attributes.save({ name: uniqueName(t2.label, attributes), code: uniqueCode(src.type, attributes), type: src.type, description: '', config: defaultConfig(src.type) });
        setAttributes((list) => [attr, ...list]);
        item = { id: newId('i'), kind: 'field', attributeId: attr.id, span: t2.span, ...(t2.rows ? { rows: t2.rows } : {}), overrides: {} };
      } catch (e) { toast(e.message, 'error'); return; }
    } else {
      const a = attrsById[src.attrId];
      if (!a || usedIds.has(a.id)) { toast('這個屬性已在表單中', 'error'); return; }
      const t2 = FIELD_TYPE[a.type];
      item = { id: newId('i'), kind: 'field', attributeId: a.id, span: t2.span, ...(t2.rows ? { rows: t2.rows } : {}), overrides: {} };
    }
    history.set((s) => ops.insertItem(s, t.sectionId, t.index, item));
    // 連續新增時，只選取最後一次操作的欄位
    if (seq === insertSeq.current) setSelected({ kind: 'item', id: item.id });
    setTimeout(() => document.querySelector(`[data-item="${item.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60);
  }, [api, attributes, attrsById, history, schema, selected, toast, usedIds]);

  const removeItem = useCallback((id) => {
    const f = ops.findItem(schema, id); if (!f) return;
    const attrId = f.item.attributeId;
    history.set((s) => (attrId ? ops.dropConditionRefs(ops.removeItem(s, id), attrId) : ops.removeItem(s, id)));
    if (selected?.id === id) setSelected(null);
    if (attrId) {
      const name = f.item.overrides?.label || attrsById[attrId]?.name;
      toast(design.recordAttributeIds.includes(attrId) ? `已從表單移除「${name}」，既有資料保留（可按 Ctrl+Z 復原）` : `已從表單移除「${name}」，屬性仍保留在屬性庫`);
    }
  }, [attrsById, design, history, schema, selected, toast]);

  const duplicateItem = useCallback(async (id) => {
    const f = ops.findItem(schema, id); if (!f) return;
    let copy = { ...structuredClone(f.item), id: newId('i') };
    if (f.item.kind === 'field') {
      // 同一張表單的屬性不能重複 → 複製屬性
      try {
        const a = await api.forms.attributes.duplicate(f.item.attributeId);
        setAttributes((list) => [a, ...list]);
        copy = { ...copy, attributeId: a.id, overrides: { ...copy.overrides, label: undefined } };
        delete copy.visibleIf;
      } catch (e) { toast(e.message, 'error'); return; }
    }
    history.set((s) => ops.insertItem(s, f.section.id, f.index + 1, copy));
    setSelected({ kind: 'item', id: copy.id });
  }, [api, history, schema, toast]);

  const addSection = () => {
    const after = selected?.kind === 'section' ? selected.id : selected?.kind === 'item' ? ops.sectionOf(schema, selected.id)?.id : null;
    const { schema: next, section } = ops.addSection(schema, after);
    history.set(next); setSelected({ kind: 'section', id: section.id });
  };
  const removeSection = (id) => {
    const sec = schema.sections.find((s) => s.id === id);
    if (sec.items.length) setDialog({ type: 'removeSection', sec });
    else { history.set((s) => ops.removeSection(s, id)); setSelected(null); }
  };
  // 傳給畫布的操作保持同一個函式參照（實際呼叫最新版本），畫布欄位才能略過不必要的重繪
  const latestOps = useRef({});
  latestOps.current = { select, duplicateItem, removeItem, history };
  const canvasOps = useMemo(() => ({
    onSelect: (sel) => latestOps.current.select(sel),
    onDuplicate: (id) => latestOps.current.duplicateItem(id),
    onRemove: (id) => latestOps.current.removeItem(id),
    onResize: {
      begin: () => latestOps.current.history.begin(),
      preview: (id, patch) => latestOps.current.history.preview((s) => ops.updateItem(s, id, patch)),
      commit: () => latestOps.current.history.commit(),
    },
  }), []);

  // ── 快速鍵 ──
  const overlayOpen = useRef(false);
  overlayOpen.current = !!dialog || !!menu;
  useEffect(() => {
    const onKey = (e) => {
      const typing = e.target.closest?.('input, textarea, [contenteditable=true], [role=combobox], [role=listbox]');
      // 預覽、對話框、選單開著時不處理，避免操作到背後的畫布
      if (typing || overlayOpen.current || e.target.closest?.('[role=menu]')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) history.redo(); else history.undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); history.redo(); }
      else if (mod && e.key.toLowerCase() === 'd' && selected?.kind === 'item') { e.preventDefault(); duplicateItem(selected.id); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selected?.kind === 'item') { e.preventDefault(); removeItem(selected.id); }
      else if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [history, selected, duplicateItem, removeItem]);

  // ── 拖拉 ──
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragStart = ({ active: a }) => {
    if (a.data.current?.source === 'item') {
      const f = ops.findItem(schema, a.id);
      setActive({ ...a.data.current, label: f?.item.kind === 'text' ? '說明文字' : f?.item.overrides?.label || attrsById[f?.item.attributeId]?.name });
    } else setActive(a.data.current);
    if (a.data.current?.source === 'item' || a.data.current?.source === 'section') history.begin();
    if (a.data.current?.source === 'item') setSelected({ kind: 'item', id: a.id });
  };
  // 放下位置：指向的欄位之前或之後（同一列看左右，不同列看上下）；指向區塊空白處則加到最後
  const targetOf = (active, over) => {
    if (!over) return null;
    const d = over.data.current;
    if (d?.source === 'body') return { sectionId: d.sectionId, itemId: null, index: null };
    if (d?.source !== 'item') return null;
    const f = ops.findItem(history.schema, over.id); if (!f) return null;
    const r = active.rect.current.translated; const o = over.rect;
    let after = false;
    if (r && o) {
      const cx = r.left + r.width / 2; const cy = r.top + Math.min(r.height, 60) / 2;
      after = cy > o.top && cy < o.top + o.height ? cx > o.left + o.width / 2 : cy > o.top + o.height / 2;
    }
    return { sectionId: f.section.id, itemId: over.id, index: f.index + (after ? 1 : 0), after };
  };
  const onDragMove = ({ active: a, over }) => {
    const t = targetOf(a, over);
    if (a.data.current?.source === 'section') return;
    if (t?.itemId === a.id) { setDropTarget(null); return; }
    setDropTarget((p) => (p?.itemId === t?.itemId && p?.sectionId === t?.sectionId && p?.after === t?.after ? p : t));
  };
  const onDragEnd = ({ active: a, over }) => {
    const src = a.data.current?.source;
    const t = src === 'section' ? null : targetOf(a, over);
    setActive(null); setDropTarget(null);
    if (src === 'new' || src === 'attr') { if (t) insertAt(a.data.current, { sectionId: t.sectionId, index: t.index }); return; }
    if (src === 'section') {
      if (over && over.id !== a.id) {
        const from = schema.sections.findIndex((s) => `sec:${s.id}` === a.id); const to = schema.sections.findIndex((s) => `sec:${s.id}` === over.id);
        if (from >= 0 && to >= 0) history.preview((s) => ops.moveSection(s, from, to));
      }
      history.commit(); return;
    }
    if (src === 'item') {
      if (t && t.itemId !== a.id) {
        history.preview((s) => {
          const f = ops.findItem(s, a.id); if (!f) return s;
          let index = t.index;
          if (index != null && f.section.id === t.sectionId && f.index < index) index -= 1;
          return ops.moveItem(s, a.id, t.sectionId, index ?? undefined);
        });
      }
      history.commit();
    }
  };
  const onDragCancel = () => { setActive(null); setDropTarget(null); history.cancel(); };

  // ── 發布 ──
  const unpublished = !!schema && (!design?.published || JSON.stringify(schema) !== JSON.stringify(design.published.schema));
  const openPublish = async () => { await flush(); setDialog({ type: 'publish', note: '' }); };
  const publish = async () => {
    try {
      await flush();
      const form = await api.forms.publish(formId, { note: dialog.note });
      setDesign((d) => ({ ...d, form, draft: null, published: { id: form.publishedVersion.id, versionNo: form.publishedVersion.versionNo, publishedAt: form.publishedVersion.publishedAt, schema: structuredClone(latest.current) } }));
      base.current = undefined;
      toast(`已發布 v${form.publishedVersion.versionNo}${design.form.status === 'draft' ? '，表單已啟用' : ''}`);
      setDialog(null);
    } catch (e) { toast(e.message, 'error'); }
  };
  const discard = async () => {
    try {
      clearTimeout(timer.current); timer.current = null; await saving.current;
      await api.forms.discardDraft(formId);
      const d = await api.forms.getDesign(formId);
      setDesign(d); loaded.current = false; latest.current = d.schema; history.reset(d.schema); base.current = undefined;
      setSave({ status: 'saved', at: null, error: null }); setSelected(null); setDialog(null);
      setTimeout(() => { loaded.current = true; }, 0);
      toast('已捨棄草稿，回到已發布的版本');
    } catch (e) { toast(e.message, 'error'); }
  };
  const back = async () => { await flush(); onBack(); };

  if (error) return <Box sx={{ p: 3 }}><Alert severity="error" action={<Button color="inherit" onClick={onBack}>回表單管理</Button>}>{error}</Alert></Box>;
  if (!design || !schema) return <Stack flex={1} alignItems="center" justifyContent="center"><CircularProgress size={28} /></Stack>;

  const st = STATUS_LABEL[design.form.status];
  const previewSources = [
    { key: 'current', label: '目前編輯中', schema },
    ...(design.published && unpublished ? [{ key: 'published', label: `已發布 v${design.published.versionNo}`, schema: design.published.schema }] : []),
  ];
  const topBar = (
    <Stack direction="row" alignItems="center" gap={1} sx={{ px: 1.5, height: 60, borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper', flex: 'none' }}>
      <Tooltip title="回表單管理"><IconButton onClick={back} aria-label="回表單管理"><ArrowBack /></IconButton></Tooltip>
      <Box minWidth={0} sx={{ mr: 1 }}>
        <Typography fontSize={12} color="text.disabled" noWrap>{design.form.tabName}・表單設計</Typography>
        <Stack direction="row" alignItems="center" gap={1}>
          <Typography component="h1" fontWeight={700} fontSize={16} noWrap>{design.form.name}</Typography>
          <Chip size="small" label={st[0]} sx={{ height: 20, fontSize: 11.5, fontWeight: 600, color: st[1], bgcolor: st[2] }} />
          <Typography fontSize={12} color="text.disabled" noWrap sx={{ display: { xs: 'none', xl: 'block' } }}>
            {design.published ? `已發布 v${design.published.versionNo}・${fmtDateTime(design.published.publishedAt)}` : '尚未發布'}{unpublished && design.published ? '・有未發布的變更' : ''}
          </Typography>
        </Stack>
      </Box>
      {isDesktop && <SaveStatus status={save.status} savedAt={save.at} error={save.error} onRetry={doSave} />}
      <Box flex={1} />
      {isDesktop && (<>
        <Tooltip title="復原（Ctrl+Z）"><span><IconButton onClick={history.undo} disabled={!history.canUndo} aria-label="復原"><Undo /></IconButton></span></Tooltip>
        <Tooltip title="重做（Ctrl+Shift+Z）"><span><IconButton onClick={history.redo} disabled={!history.canRedo} aria-label="重做"><Redo /></IconButton></span></Tooltip>
        <Divider orientation="vertical" flexItem sx={{ mx: 0.5, my: 1.5 }} />
      </>)}
      <Button variant="outlined" startIcon={<VisibilityOutlined />} onClick={() => setDialog({ type: 'preview' })}>預覽</Button>
      {isDesktop && <Tooltip title="更多"><IconButton onClick={(e) => setMenu(e.currentTarget)} aria-label="更多操作"><MoreHoriz /></IconButton></Tooltip>}
      {isDesktop && (
        <Tooltip title={unpublished ? '' : '沒有需要發布的變更'}>
          <span><Button variant="contained" startIcon={<PublishOutlined />} onClick={openPublish} disabled={!unpublished || save.status === 'conflict'}>發布</Button></span>
        </Tooltip>
      )}
    </Stack>
  );
  const preview = <PreviewDialog open={dialog?.type === 'preview'} onClose={() => setDialog(null)} title={design.form.name} sources={previewSources} attrsById={attrsById} />;

  if (!isDesktop) {
    return (
      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        {topBar}
        <Stack flex={1} alignItems="center" justifyContent="center" gap={1.5} sx={{ p: 3, textAlign: 'center' }}>
          <DesktopWindowsOutlined sx={{ fontSize: 40, color: 'text.disabled' }} />
          <Typography variant="h6">請在電腦上設計表單</Typography>
          <Typography color="text.secondary" fontSize={14}>表單設計器需要寬度 1200 以上的螢幕。你仍然可以預覽表單。</Typography>
          <Button variant="contained" startIcon={<VisibilityOutlined />} onClick={() => setDialog({ type: 'preview' })}>預覽表單</Button>
        </Stack>
        {preview}
      </Box>
    );
  }

  const problems = dialog?.type === 'publish' ? publishProblems(schema, attrsById) : [];
  const pubIds = new Set(design.published ? fieldItems(design.published.schema).map((it) => it.attributeId) : []);
  const added = fieldItems(schema).filter((it) => !pubIds.has(it.attributeId));
  const removed = [...pubIds].filter((id) => !usedIds.has(id));
  const overlayLabel = active?.source === 'new' ? `＋ ${FIELD_TYPE[active.type]?.label}` : active?.source === 'attr' ? `＋ ${attrsById[active.attrId]?.name}` : active?.source === 'item' ? active.label : null;

  return (
    <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
      {topBar}
      {save.status === 'conflict' && <Alert severity="error" sx={{ borderRadius: 0 }} action={<Button color="inherit" onClick={() => location.reload()}>重新整理</Button>}>{save.error?.message}</Alert>}
      <DndContext sensors={sensors} collisionDetection={collision} onDragStart={onDragStart} onDragMove={onDragMove} onDragEnd={onDragEnd} onDragCancel={onDragCancel}
        accessibility={{ screenReaderInstructions: { draggable: '按空白鍵拿起，用方向鍵移動，再按空白鍵放下；按 Esc 取消。' } }}>
        <Box sx={{ flex: 1, display: 'grid', gridTemplateColumns: '240px minmax(0, 1fr) 320px', minHeight: 0 }}>
          <Box component="aside" aria-label="欄位工具箱" sx={{ borderRight: 1, borderColor: 'divider', bgcolor: 'background.paper', minHeight: 0 }}>
            <Toolbox attributes={attributes} usedIds={usedIds} onAdd={(src) => insertAt(src)} />
          </Box>
          <Box component="main" aria-label="表單編輯畫布" onClick={() => select(null)} sx={{ overflow: 'auto', bgcolor: '#f3f4f6', px: 3, py: 3, minHeight: 0 }}>
            <Canvas schema={schema} attrsById={attrsById} selected={selected} onSelect={canvasOps.onSelect} dropTarget={dropTarget}
              onAddSection={addSection} onRemoveSection={removeSection} onDuplicate={canvasOps.onDuplicate} onRemove={canvasOps.onRemove} onResize={canvasOps.onResize} />
          </Box>
          <Box component="aside" aria-label="設定面板" sx={{ borderLeft: 1, borderColor: 'divider', bgcolor: 'background.paper', minHeight: 0 }}>
            <Inspector schema={schema} selected={selected} attrsById={attrsById} attributes={attributes} api={api} form={design.form}
              onPatchItem={(id, patch, key) => history.set((s) => ops.updateItem(s, id, patch), { key })}
              onPatchSection={(id, patch, key) => history.set((s) => ops.updateSection(s, id, patch), { key })}
              onRemove={removeItem} onDuplicate={duplicateItem} onRemoveSection={removeSection} onDirtyChange={setAttrDirty}
              onAttributeSaved={(a) => { setAttrDirty(false); setAttributes((list) => list.map((x) => (x.id === a.id ? a : x))); loadAttributes(); }} />
          </Box>
        </Box>
        <DragOverlay dropAnimation={null}>
          {overlayLabel && <Paper elevation={6} sx={{ px: 1.5, py: 1, borderRadius: 1.5, fontSize: 13.5, display: 'inline-flex', gap: 1, alignItems: 'center', border: 1, borderColor: 'primary.main', color: 'primary.main', cursor: 'grabbing' }}>{overlayLabel}</Paper>}
        </DragOverlay>
      </DndContext>

      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <MenuItem disabled={!design.published || !unpublished} onClick={() => { setMenu(null); setDialog({ type: 'discard' }); }}><ListItemIcon><RestoreOutlined fontSize="small" /></ListItemIcon>捨棄草稿，回到已發布版本</MenuItem>
      </Menu>
      {preview}
      <AppDialog open={dialog?.type === 'publish'} title={design.published ? `發布 v${design.published.versionNo + 1}` : '發布第一個版本'} onClose={() => setDialog(null)} maxWidth="sm"
        actions={<><Button color="inherit" onClick={() => setDialog(null)}>取消</Button><Button variant="contained" onClick={publish} disabled={problems.length > 0}>發布</Button></>}>
        {problems.length > 0 ? (
          <Alert severity="error" sx={{ mb: 2 }}><Typography fontSize={13.5} fontWeight={600} mb={0.5}>請先修正以下問題：</Typography><Box component="ul" sx={{ m: 0, pl: 2.5, fontSize: 13.5 }}>{problems.map((p) => <li key={p}>{p}</li>)}</Box></Alert>
        ) : (
          <Typography fontSize={14} mb={2}>發布後，新填寫的資料會使用這個版本。既有資料保留原本的內容，不受影響。{design.form.status === 'draft' && '第一次發布後表單會自動啟用。'}</Typography>
        )}
        {design.published && (
          <Box sx={{ bgcolor: '#f9fafb', borderRadius: 1.5, p: 1.5, mb: 2, fontSize: 13.5 }}>
            <Typography fontSize={13} fontWeight={600} mb={0.5}>與 v{design.published.versionNo} 相比</Typography>
            <Box>新增欄位：{added.length ? added.map((it) => it.overrides?.label || attrsById[it.attributeId]?.name).join('、') : '無'}</Box>
            <Box>移除欄位：{removed.length ? removed.map((id) => attrsById[id]?.name || '（已刪除）').join('、') : '無'}{removed.some((id) => design.recordAttributeIds.includes(id)) && <Box component="span" sx={{ color: 'text.secondary' }}>（既有資料保留）</Box>}</Box>
          </Box>
        )}
        <TextField fullWidth multiline minRows={2} label="版本說明（選填）" value={dialog?.note || ''} onChange={(e) => setDialog({ ...dialog, note: e.target.value })} placeholder="例如：新增緊急聯絡人欄位" slotProps={{ htmlInput: { maxLength: 200 } }} />
      </AppDialog>
      <ConfirmDialog open={dialog?.type === 'discard'} title="捨棄草稿" onClose={() => setDialog(null)}
        confirmText="捨棄" onConfirm={discard}>
        <Typography fontSize={14}>所有尚未發布的版面修改都會捨棄，回到 v{design.published?.versionNo}。屬性的修改已經儲存，不會還原。此動作無法復原。</Typography>
      </ConfirmDialog>
      <ConfirmDialog open={dialog?.type === 'removeSection'} title="刪除區塊" onClose={() => setDialog(null)}
        confirmText="刪除區塊" onConfirm={() => {
          const sec = dialog.sec; let next = ops.removeSection(schema, sec.id);
          for (const it of sec.items) if (it.attributeId) next = ops.dropConditionRefs(next, it.attributeId);
          history.set(next); setSelected(null); setDialog(null); toast(`已刪除區塊（可按 Ctrl+Z 復原）`);
        }}>
        <Typography fontSize={14}>「{dialog?.sec?.title || '未命名區塊'}」內的 {dialog?.sec?.items.length} 個項目會一併從表單移除。屬性與既有資料都會保留。</Typography>
      </ConfirmDialog>
      <AppDialog open={dialog?.type === 'attrDirty'} title="共用屬性尚未儲存" onClose={() => setDialog(null)}
        actions={<><Button color="inherit" onClick={() => setDialog(null)}>繼續編輯</Button><Button variant="contained" color="error" onClick={() => { setAttrDirty(false); setSelected(dialog.next); setDialog(null); }}>捨棄修改</Button></>}>
        <Typography fontSize={14}>「共用屬性」分頁有尚未儲存的修改。要捨棄這些修改嗎？</Typography>
      </AppDialog>
    </Box>
  );
});
export default FormDesignerPage;
