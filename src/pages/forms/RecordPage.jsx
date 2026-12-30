// 表單中心 › 表單資料 › 表單頁：一次呈現一筆資料，依設計器版面動態產生；新增、檢視、編輯，必填與驗證，儲存與取消
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, IconButton, ListItemIcon, Menu, MenuItem, Paper, Stack, Typography } from '@mui/material';
import EditOutlined from '@mui/icons-material/EditOutlined';
import MoreVert from '@mui/icons-material/MoreVert';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import ArrowBack from '@mui/icons-material/ArrowBack';
import PageHeader from '../../components/common/PageHeader';
import { AppDialog, useToast, ConfirmDialog, outlinedIconSx } from '../../components/common/ui';
import { useDevice } from '../../hooks/useDevice';
import FormRenderer from '../../features/forms/FormRenderer';
import ValueView from '../../features/forms/ValueView';
import { fieldItems } from '../../features/forms/schema';
import { initialValues, validateValues } from '../../features/forms/validate';
import { computeVisibility } from '../../features/forms/conditions';
import { fmtDateTime } from '../../features/forms/format';
import { dataForbidden } from './FormDataHomePage';
import { features } from '../../services/config';
import PageError from '../../components/common/PageError';

// 比對是否有修改（檔案物件以名稱與大小比較）
const snapshot = (v) => JSON.stringify(v, (k, x) => (x instanceof Blob ? `${x.name}:${x.size}` : x));

const RecordPage = forwardRef(function RecordPage({ api, formId, recordId, onBack, onHome, onSaved, onDeleted }, ref) {
  const toast = useToast();
  const { isMobile } = useDevice();
  const isNew = recordId === 'new';
  const [ctx, setCtx] = useState(null);
  const [record, setRecord] = useState(null);
  const [mode, setMode] = useState(isNew ? 'new' : 'view');
  const [values, setValues] = useState({});
  const [base, setBase] = useState('');
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [saveError, setSaveError] = useState('');
  const top = useRef(null);

  const attrsById = useMemo(() => Object.fromEntries((ctx?.attributes || []).map((a) => [a.id, a])), [ctx]);
  const editing = mode === 'new' || mode === 'edit';
  const dirty = editing && snapshot(values) !== base;
  useImperativeHandle(ref, () => ({ isDirty: () => dirty, flush: async () => false }), [dirty]);
  useEffect(() => {
    const h = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const startNew = (c) => { const v = initialValues(c.schema, Object.fromEntries(c.attributes.map((a) => [a.id, a]))); setValues(v); setBase(snapshot(v)); setErrors({}); setSaveError(''); };
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const c = await api.forms.records.context(formId);
        if (!alive) return;
        setCtx(c);
        if (isNew) {
          if (!c.canEdit) { setError('沒有「新增與編輯表單資料」權限。'); return; }
          if (c.form.status !== 'active') { setError('這張表單已停用，不能新增資料。'); return; }
          startNew(c);
        } else {
          const r = await api.forms.records.get(formId, recordId);
          if (!alive) return;
          setRecord(r); setValues(r.data); setBase(snapshot(r.data));
        }
      } catch (e) { if (alive) setError(e.status === 404 ? e.message : e.code === 'NOT_PUBLISHED' ? '這張表單尚未發布。' : dataForbidden(e)); }
    })();
    return () => { alive = false; };
  }, [api, formId, recordId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 只把目前版面中的欄位交給表單；其餘（已從版面移除的欄位）另外顯示
  const layoutIds = useMemo(() => new Set(ctx ? fieldItems(ctx.schema).map((it) => it.attributeId) : []), [ctx]);
  const removed = useMemo(() => Object.keys(record?.data || {}).filter((k) => !layoutIds.has(k) && attrsById[k]), [record, layoutIds, attrsById]);

  const focusFirstError = (errs) => {
    const first = fieldItems(ctx.schema).find((it) => Object.keys(errs).some((k) => k === it.attributeId || k.startsWith(`${it.attributeId}.`)));
    if (first) setTimeout(() => {
      const el = document.querySelector(`[data-field="${first.attributeId}"]`);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el?.querySelector('input:not([type=hidden]), textarea, [role=combobox]')?.focus({ preventScroll: true });
    }, 50);
  };
  const save = async ({ next } = {}) => {
    setSaveError('');
    const { errors: errs } = validateValues(ctx.schema, attrsById, values);
    setErrors(errs);
    if (Object.keys(errs).length) { toast(`有 ${Object.keys(errs).length} 個欄位需要修正`, 'error'); focusFirstError(errs); return; }
    setBusy(true);
    try {
      const r = mode === 'new' ? await api.forms.records.create(formId, values) : await api.forms.records.update(formId, record.id, values, { baseUpdatedAt: record.updatedAt });
      toast(mode === 'new' ? '已新增資料' : '已儲存修改');
      if (mode === 'new' && next) { startNew(ctx); top.current?.scrollIntoView({ block: 'start' }); return; }
      setBase(snapshot(values));
      onSaved(r, mode === 'new');
      if (mode === 'edit') { setRecord((x) => ({ ...x, ...r })); setValues(r.data); setBase(snapshot(r.data)); setMode('view'); }
    } catch (e) {
      if (e.data?.fieldErrors) { setErrors(e.data.fieldErrors); focusFirstError(e.data.fieldErrors); }
      setSaveError(e.message);
      if (e.status !== 422) toast(e.message, 'error');
    } finally { setBusy(false); }
  };
  const cancel = () => {
    if (dirty) { setDialog('discard'); return; }
    if (mode === 'new') onBack(); else { setMode('view'); setErrors({}); }
  };
  const discard = () => {
    setDialog(null);
    if (mode === 'new') { setBase(snapshot(values)); setTimeout(onBack, 0); }
    else { setValues(record.data); setBase(snapshot(record.data)); setErrors({}); setSaveError(''); setMode('view'); }
  };
  const remove = async () => {
    try { await api.forms.records.remove(formId, record.id); toast('已刪除資料'); setDialog(null); onDeleted(); } catch (e) { toast(e.message, 'error'); }
  };

  const crumbs = [{ label: '表單中心' }, { label: '表單資料', onClick: onHome }, { label: ctx?.form.name || '…', onClick: onBack }];
  if (error) return <PageError crumbs={crumbs} title="表單資料" message={error} action={<Button color="inherit" onClick={onBack}>回列表</Button>} />;
  if (!ctx || (!isNew && !record)) return <Stack flex={1} alignItems="center" justifyContent="center"><CircularProgress size={28} /></Stack>;

  const title = mode === 'new' ? `新增${ctx.form.name}` : `${ctx.form.name} #${record.seq}`;
  const visible = computeVisibility(ctx.schema, values);
  const canEdit = ctx.canEdit;
  const actions = mode === 'view' ? (
    <>
      {canEdit && <Button variant="contained" startIcon={<EditOutlined />} onClick={() => setMode('edit')}>編輯</Button>}
      {canEdit && <IconButton onClick={(e) => setMenu(e.currentTarget)} aria-label="更多操作" sx={outlinedIconSx}><MoreVert /></IconButton>}
    </>
  ) : null;
  const footer = editing && (
    <Paper elevation={0} sx={{ position: 'sticky', bottom: 0, zIndex: 3, borderTop: 1, borderColor: 'divider', borderRadius: 0, pl: { xs: 1.5, sm: 3 }, pr: { xs: 1.5, sm: features.demoPanel ? 21 : 3 }, py: 1.25, display: 'flex', gap: 1, alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
      {saveError && <Typography fontSize={13} color="error.main" sx={{ mr: 'auto', flexBasis: { xs: '100%', sm: 'auto' } }} role="alert">{saveError}</Typography>}
      {!saveError && dirty && !isMobile && <Typography fontSize={12.5} color="text.disabled" sx={{ mr: 'auto' }}>尚未儲存</Typography>}
      {/* 手機版：取消、儲存滿寬均分（內距相同，文字鈕與實心鈕等寬） */}
      <Button color="inherit" onClick={cancel} disabled={busy} sx={{ flex: { xs: '1 1 0', sm: 'none' }, px: { xs: 1.5 } }}>取消</Button>
      {mode === 'new' && !isMobile && <Button variant="outlined" onClick={() => save({ next: true })} disabled={busy}>儲存並新增下一筆</Button>}
      <Button variant="contained" onClick={() => save()} disabled={busy} sx={{ minWidth: 96, flex: { xs: '1 1 0', sm: 'none' }, px: { xs: 1.5 } }}>{busy ? '儲存中…' : '儲存'}</Button>
    </Paper>
  );

  return (
    <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <Box ref={top} sx={{ flex: 1, overflow: 'auto' }}>
        <PageHeader crumbs={crumbs} title={title} actions={actions}>
          {record && (
            <Typography fontSize={12.5} color="text.disabled" mt={0.25}>
              {record.createdByName || '—'} 建立於 {fmtDateTime(record.createdAt)}・{record.updatedByName || '—'} 更新於 {fmtDateTime(record.updatedAt)}{record.versionNo ? `・以 v${record.versionNo} 填寫` : ''}
            </Typography>
          )}
        </PageHeader>
        <Stack gap={2} sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: editing ? 4 : 12, maxWidth: 1040 }}>
          {mode === 'view' && record?.versionNo && ctx.form.publishedVersion && record.versionNo !== ctx.form.publishedVersion.versionNo && (
            <Alert severity="info">這筆資料以 v{record.versionNo} 填寫，以下依目前的 v{ctx.form.publishedVersion.versionNo} 版面顯示。{removed.length ? '舊版才有的欄位列在下方「已從表單移除的欄位」。' : ''}</Alert>
          )}
          {mode === 'edit' && <Alert severity="info" icon={false} sx={{ py: 0.25 }}>編輯中・修改後按「儲存」。被條件隱藏的欄位不會保存內容。</Alert>}
          <Paper variant="outlined" sx={{ borderRadius: 2, p: { xs: 2, sm: 3 } }}>
            <FormRenderer schema={ctx.schema} attrsById={attrsById} values={values} errors={errors} readOnly={mode === 'view'} idPrefix="rec"
              onChange={(id, v) => { setValues((x) => ({ ...x, [id]: v })); if (errors[id] || Object.keys(errors).some((k) => k.startsWith(`${id}.`))) setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== id && !k.startsWith(`${id}.`)))); }} />
            {mode === 'view' && !fieldItems(ctx.schema).some((it) => visible[it.attributeId] !== false) && <Typography color="text.disabled">沒有可顯示的欄位</Typography>}
          </Paper>
          {removed.length > 0 && (
            <Paper variant="outlined" sx={{ borderRadius: 2, p: { xs: 2, sm: 3 }, bgcolor: '#fafbfc' }} aria-label="已從表單移除的欄位">
              <Typography fontWeight={700} fontSize={15}>已從表單移除的欄位</Typography>
              <Typography fontSize={12.5} color="text.secondary" mb={2}>這些欄位已不在目前的版面中，資料保留供查看，編輯時不會被修改。</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2.5 }}>
                {removed.map((id) => (
                  <Box key={id} sx={{ gridColumn: ['textarea', 'subtable', 'file', 'image'].includes(attrsById[id].type) ? '1 / -1' : undefined }}>
                    <Typography fontSize={12.5} fontWeight={600} color="text.secondary" mb={0.5}>{attrsById[id].name}</Typography>
                    <ValueView attr={attrsById[id]} value={record.data[id]} attrsById={attrsById} />
                  </Box>
                ))}
              </Box>
            </Paper>
          )}
          {mode === 'view' && <Box><Button startIcon={<ArrowBack />} color="inherit" onClick={onBack}>回列表</Button></Box>}
        </Stack>
      </Box>
      {footer}

      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <MenuItem onClick={() => { setMenu(null); setDialog('delete'); }} sx={{ color: 'error.main' }}><ListItemIcon><DeleteOutline fontSize="small" color="error" /></ListItemIcon>刪除這筆資料</MenuItem>
      </Menu>
      <AppDialog open={dialog === 'discard'} title="捨棄修改？" onClose={() => setDialog(null)}
        actions={<><Button color="inherit" onClick={() => setDialog(null)}>繼續編輯</Button><Button variant="contained" color="error" onClick={discard}>捨棄</Button></>}>
        <Typography fontSize={14}>{mode === 'new' ? '填寫的內容尚未儲存，離開後會遺失。' : '尚未儲存的修改會遺失，資料會回到修改前的內容。'}</Typography>
      </AppDialog>
      <ConfirmDialog open={dialog === 'delete'} title="刪除資料" onClose={() => setDialog(null)}
        confirmText="刪除" onConfirm={remove}>
        <Typography fontSize={14}>確定要刪除「{title}」？資料與附件都會刪除，無法復原。</Typography>
      </ConfirmDialog>
    </Box>
  );
});
export default RecordPage;
