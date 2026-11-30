// 設計器右側：設定面板。依選取的項目顯示「欄位（此表單／共用屬性）」「說明文字」「區塊」或表單概要
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Divider, FormControlLabel, IconButton, MenuItem, Slider, Stack, Switch, Tab, Tabs, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import Add from '@mui/icons-material/Add';
import Close from '@mui/icons-material/Close';
import ContentCopy from '@mui/icons-material/ContentCopy';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import { useToast } from '../../../components/common/ui';
import { DateInput, TimeInput } from '../../../components/common/pickers';
import { AttributeFields, DefaultValueInput, Field, NumberField, SectionTitle, TypeBadge, editableAttribute, localAttributeErrors } from '../AttributeEditor';
import { CONDITION_OPS, CONDITION_SOURCE_TYPES, opsFor } from '../conditions';
import { isChoice } from '../fieldTypes';
import { SPANS, spanLabel } from '../format';
import { fieldItems } from '../schema';

const PLACEHOLDER_TYPES = ['text', 'textarea', 'number', 'currency', 'select'];

function WidthControl({ span, onChange }) {
  return (
    <Field label="欄位寬度" hint={`目前 ${spanLabel(span)}（12 欄格線）；也可以在畫布上拖拉欄位右緣調整。手機一律整列顯示。`}>
      <ToggleButtonGroup exclusive size="small" value={SPANS.some(([k]) => k === span) ? span : null} onChange={(_, v) => v && onChange(v)} aria-label="欄位寬度" sx={{ display: 'flex', '& .MuiToggleButton-root': { flex: 1, px: 0, fontSize: 12.5, height: 34 } }}>
        {SPANS.map(([k, l]) => <ToggleButton key={k} value={k} aria-label={`寬度 ${l}`}>{l}</ToggleButton>)}
      </ToggleButtonGroup>
    </Field>
  );
}
function HeightControl({ rows, onChange, label = '欄位高度' }) {
  return (
    <Field label={label} hint="也可以在畫布上拖拉欄位下緣調整">
      <Stack direction="row" alignItems="center" gap={2} sx={{ px: 1 }}>
        <Slider size="small" min={1} max={20} value={rows} onChange={(_, v) => onChange(v)} aria-label={label} valueLabelDisplay="auto" />
        <Typography fontSize={13} color="text.secondary" sx={{ width: 40, flex: 'none' }}>{rows} 行</Typography>
      </Stack>
    </Field>
  );
}
const NewRowSwitch = ({ checked, onChange }) => (
  <FormControlLabel sx={{ ml: -0.5 }} control={<Switch size="small" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />}
    label={<Box><Typography fontSize={14}>從新的一列開始</Typography><Typography fontSize={12} color="text.disabled">不和前一個欄位並排</Typography></Box>} />
);

function ConditionValue({ attr, value, onChange }) {
  if (isChoice(attr.type)) {
    return (
      <TextField select size="small" fullWidth value={value ?? ''} onChange={(e) => onChange(e.target.value)} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '條件值' } } }}>
        <MenuItem value="" disabled>選擇選項</MenuItem>
        {(attr.config.options || []).map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
      </TextField>
    );
  }
  if (attr.type === 'number' || attr.type === 'currency') return <NumberField size="small" value={value ?? null} onChange={onChange} label="條件值" placeholder="數值" />;
  if (attr.type === 'date') return <DateInput value={value || null} onChange={onChange} width="100%" />;
  if (attr.type === 'time') return <TimeInput value={value || ''} onChange={onChange} width="100%" />;
  return <TextField size="small" fullWidth value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder="文字" slotProps={{ htmlInput: { 'aria-label': '條件值', maxLength: 100 } }} />;
}

// 顯示條件：全部符合（且）／任一符合（或）
function ConditionEditor({ value, onChange, sources }) {
  const enabled = !!value?.rules?.length;
  const rules = value?.rules || [];
  const set = (patch) => onChange({ logic: value?.logic || 'and', rules, ...patch });
  const setRule = (i, patch) => set({ rules: rules.map((r, k) => (k === i ? { ...r, ...patch } : r)) });
  const first = sources[0];
  const newRule = () => ({ attributeId: first.attr.id, op: opsFor(first.attr.type)[0], value: null });
  return (
    <Box>
      <FormControlLabel sx={{ ml: -0.5 }} disabled={!sources.length}
        control={<Switch size="small" checked={enabled} onChange={(e) => onChange(e.target.checked ? { logic: 'and', rules: [newRule()] } : null)} />}
        label={<Box><Typography fontSize={14}>依條件顯示</Typography><Typography fontSize={12} color="text.disabled">{sources.length ? '符合條件時才顯示此欄位；隱藏時不檢查必填' : '表單內沒有可作為條件的其他欄位'}</Typography></Box>} />
      {enabled && (
        <Stack gap={1.25} mt={1.5}>
          {rules.length > 1 && (
            <TextField select size="small" value={value.logic || 'and'} onChange={(e) => set({ logic: e.target.value })} slotProps={{ select: { SelectDisplayProps: { 'aria-label': '條件組合' } } }}>
              <MenuItem value="and">符合全部條件時顯示</MenuItem>
              <MenuItem value="or">符合任一條件時顯示</MenuItem>
            </TextField>
          )}
          {rules.map((r, i) => {
            const src = sources.find((s) => s.attr.id === r.attributeId) || first;
            const ops = opsFor(src.attr.type);
            return (
              <Box key={i} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, p: 1.25, bgcolor: '#fafbfc' }}>
                <Stack direction="row" gap={1} alignItems="center">
                  <Typography fontSize={12.5} color="text.disabled" sx={{ width: 20 }}>{i === 0 ? '當' : value.logic === 'or' ? '或' : '且'}</Typography>
                  <TextField select size="small" fullWidth value={src.attr.id} onChange={(e) => { const s = sources.find((x) => x.attr.id === e.target.value); setRule(i, { attributeId: s.attr.id, op: opsFor(s.attr.type)[0], value: null }); }}
                    slotProps={{ select: { SelectDisplayProps: { 'aria-label': `條件 ${i + 1} 欄位` } } }}>
                    {sources.map((s) => <MenuItem key={s.attr.id} value={s.attr.id}>{s.label}</MenuItem>)}
                  </TextField>
                  <IconButton size="small" onClick={() => { const next = rules.filter((_, k) => k !== i); onChange(next.length ? { ...value, rules: next } : null); }} aria-label={`刪除條件 ${i + 1}`}><Close fontSize="small" /></IconButton>
                </Stack>
                <Stack direction="row" gap={1} mt={1} sx={{ pl: '28px', pr: '34px' }}>
                  <TextField select size="small" value={ops.includes(r.op) ? r.op : ops[0]} onChange={(e) => setRule(i, { op: e.target.value })} sx={{ width: 104, flex: 'none' }}
                    slotProps={{ select: { SelectDisplayProps: { 'aria-label': `條件 ${i + 1} 比較方式` } } }}>
                    {ops.map((op) => <MenuItem key={op} value={op}>{CONDITION_OPS[op].label}</MenuItem>)}
                  </TextField>
                  {CONDITION_OPS[r.op]?.needsValue && <Box flex={1} minWidth={0}><ConditionValue attr={src.attr} value={r.value} onChange={(v) => setRule(i, { value: v })} /></Box>}
                </Stack>
              </Box>
            );
          })}
          <Button size="small" startIcon={<Add />} onClick={() => set({ rules: [...rules, newRule()] })} sx={{ alignSelf: 'flex-start' }}>新增條件</Button>
        </Stack>
      )}
    </Box>
  );
}

// 共用屬性分頁：修改後需按「儲存屬性」，會套用到所有使用的表單
function SharedAttributeTab({ attr, attributes, api, onSaved, onDirtyChange, formId }) {
  const toast = useToast();
  const [v, setV] = useState(() => editableAttribute(attr));
  const [error, setError] = useState(null);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const base = useMemo(() => JSON.stringify(editableAttribute(attr)), [attr]);
  const dirty = JSON.stringify(v) !== base;
  useEffect(() => { setV(editableAttribute(attr)); setError(null); setTouched(false); }, [attr]);
  useEffect(() => { onDirtyChange(dirty); }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onDirtyChange(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  const others = (attr.usage?.forms || []).filter((f) => f.id !== formId).length;
  const save = async () => {
    setTouched(true); setError(null);
    const local = localAttributeErrors(v); if (local.name || local.code) return;
    setBusy(true);
    try { const saved = await api.forms.attributes.save(v); toast(`已儲存屬性「${saved.name}」`); onSaved(saved); }
    catch (e) { setError({ message: e.message, field: e.data?.field, options: e.data?.options || [] }); } finally { setBusy(false); }
  };
  return (
    <Box>
      <Box sx={{ position: 'sticky', top: -16, zIndex: 2, mx: -2, mt: -2, mb: 2, px: 2, py: 1.25, bgcolor: 'background.paper', borderBottom: 1, borderColor: 'divider', display: 'flex', gap: 1, alignItems: 'center' }}>
        <Typography fontSize={12.5} color={dirty ? 'warning.dark' : 'text.disabled'} flex={1}>{dirty ? '有未儲存的修改' : '立即生效，不需發布'}</Typography>
        <Button size="small" color="inherit" disabled={!dirty || busy} onClick={() => { setV(editableAttribute(attr)); setError(null); }}>還原</Button>
        <Button size="small" variant="contained" disabled={!dirty || busy} onClick={save}>{busy ? '儲存中…' : '儲存屬性'}</Button>
      </Box>
      {others > 0 && <Alert severity="warning" sx={{ mb: 2, '& .MuiAlert-message': { fontSize: 12.5 } }}>這個屬性也用在其他 {others} 張表單（{attr.usage.forms.filter((f) => f.id !== formId).map((f) => f.name).join('、')}），儲存後會一起套用。</Alert>}
      <AttributeFields value={v} onChange={setV} usage={attr.usage} attributes={attributes} error={error} touched={touched} compact showUsage={false} />
    </Box>
  );
}

function FieldPanel({ item, attr, schema, attrsById, attributes, api, onPatch, onAttributeSaved, onDirtyChange, formId }) {
  const [tab, setTab] = useState('form');
  useEffect(() => { setTab('form'); }, [item.id]);
  const o = item.overrides || {};
  const setO = (patch, key) => {
    const next = { ...o, ...patch };
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    onPatch({ overrides: next }, key);
  };
  const sources = fieldItems(schema).filter((it) => it.id !== item.id && CONDITION_SOURCE_TYPES.includes(attrsById[it.attributeId]?.type))
    .map((it) => ({ attr: attrsById[it.attributeId], label: it.overrides?.label || attrsById[it.attributeId].name }));
  const reqValue = o.required === undefined ? 'inherit' : o.required ? 'yes' : 'no';
  return (
    <Box>
      <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 1 }}>
        <TypeBadge type={attr.type} size="sm" />
        <Box flex={1} />
        <Typography fontSize={12} color="text.disabled" sx={{ fontFamily: 'ui-monospace, monospace' }} noWrap>{attr.code}</Typography>
      </Stack>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="fullWidth" sx={{ mx: -2, borderBottom: 1, borderColor: 'divider', minHeight: 40, mb: 2, '& .MuiTab-root': { minHeight: 40, fontSize: 13.5 } }}>
        <Tab value="form" label="此表單" />
        <Tab value="attr" label="共用屬性" />
      </Tabs>
      {tab === 'form' ? (
        <Stack gap={2.25}>
          <Field label="欄位名稱" htmlFor="insp-label" hint={`留空則使用屬性名稱「${attr.name}」`}>
            <TextField fullWidth id="insp-label" value={o.label ?? ''} placeholder={attr.name} onChange={(e) => setO({ label: e.target.value || undefined }, `label:${item.id}`)} slotProps={{ htmlInput: { maxLength: 60 } }} />
          </Field>
          <Field label="是否必填">
            <TextField select fullWidth value={reqValue} onChange={(e) => setO({ required: e.target.value === 'inherit' ? undefined : e.target.value === 'yes' })} slotProps={{ select: { SelectDisplayProps: { 'aria-label': '是否必填' } } }}>
              <MenuItem value="inherit">跟隨屬性（{attr.config.required ? '必填' : '選填'}）</MenuItem>
              <MenuItem value="yes">必填</MenuItem>
              <MenuItem value="no">選填</MenuItem>
            </TextField>
          </Field>
          {PLACEHOLDER_TYPES.includes(attr.type) && (
            <Field label="提示文字" htmlFor="insp-ph" hint="留空則使用屬性設定">
              <TextField fullWidth id="insp-ph" value={o.placeholder ?? ''} placeholder={attr.config.placeholder || '（無）'} onChange={(e) => setO({ placeholder: e.target.value || undefined }, `ph:${item.id}`)} slotProps={{ htmlInput: { maxLength: 80 } }} />
            </Field>
          )}
          {!['file', 'image', 'subtable'].includes(attr.type) && (
            <Box>
              <FormControlLabel sx={{ ml: -0.5 }} control={<Switch size="small" checked={o.default !== undefined} onChange={(e) => setO({ default: e.target.checked ? attr.config.default ?? (attr.type === 'checkbox' ? [] : null) : undefined })} />}
                label={<Box><Typography fontSize={14}>此表單使用不同的預設值</Typography><Typography fontSize={12} color="text.disabled">關閉時使用屬性的預設值</Typography></Box>} />
              {o.default !== undefined && <Box mt={1.25}><DefaultValueInput type={attr.type} config={attr.config} value={o.default} onChange={(d) => setO({ default: d }, `def:${item.id}`)} /></Box>}
            </Box>
          )}
          <Divider />
          <SectionTitle>版面</SectionTitle>
          <WidthControl span={item.span} onChange={(span) => onPatch({ span })} />
          {['textarea', 'subtable'].includes(attr.type) && <HeightControl rows={item.rows || (attr.type === 'subtable' ? 4 : 3)} onChange={(rows) => onPatch({ rows }, `rows:${item.id}`)} />}
          <NewRowSwitch checked={item.newRow} onChange={(newRow) => onPatch({ newRow: newRow || undefined })} />
          <Divider />
          <SectionTitle>顯示條件</SectionTitle>
          <ConditionEditor value={item.visibleIf} sources={sources} onChange={(visibleIf) => onPatch({ visibleIf: visibleIf || undefined }, `cond:${item.id}`)} />
        </Stack>
      ) : (
        <SharedAttributeTab attr={attr} attributes={attributes} api={api} onSaved={onAttributeSaved} onDirtyChange={onDirtyChange} formId={formId} />
      )}
    </Box>
  );
}

const Panel = ({ title, actions, children }) => (
  <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
    <Stack direction="row" alignItems="center" gap={0.5} sx={{ px: 2, height: 52, borderBottom: 1, borderColor: 'divider', flex: 'none' }}>
      <Typography fontWeight={700} fontSize={15} flex={1} noWrap>{title}</Typography>{actions}
    </Stack>
    <Box sx={{ flex: 1, overflow: 'auto', p: 2 }}>{children}</Box>
  </Box>
);

export default function Inspector({ schema, selected, attrsById, attributes, api, form, onPatchItem, onPatchSection, onRemove, onDuplicate, onRemoveSection, onAttributeSaved, onDirtyChange }) {
  const sec = selected?.kind === 'section' ? schema.sections.find((s) => s.id === selected.id) : null;
  const item = selected?.kind === 'item' ? schema.sections.flatMap((s) => s.items).find((it) => it.id === selected.id) : null;
  const itemActions = item && (
    <>
      <Tooltip title="複製（Ctrl+D）"><IconButton size="small" onClick={() => onDuplicate(item.id)} aria-label="複製欄位"><ContentCopy sx={{ fontSize: 17 }} /></IconButton></Tooltip>
      <Tooltip title="從表單移除（Delete）"><IconButton size="small" onClick={() => onRemove(item.id)} aria-label="從表單移除"><DeleteOutline sx={{ fontSize: 19 }} /></IconButton></Tooltip>
    </>
  );
  if (item?.kind === 'field') {
    const attr = attrsById[item.attributeId];
    return (
      <Panel title={item.overrides?.label || attr?.name || '欄位設定'} actions={itemActions}>
        {attr ? <FieldPanel key={item.id} item={item} attr={attr} schema={schema} attrsById={attrsById} attributes={attributes} api={api} onPatch={(p, key) => onPatchItem(item.id, p, key)} onAttributeSaved={onAttributeSaved} onDirtyChange={onDirtyChange} formId={form.id} />
          : <Alert severity="error">此欄位的屬性已被刪除，請從表單移除。</Alert>}
      </Panel>
    );
  }
  if (item?.kind === 'text') {
    return (
      <Panel title="說明文字" actions={itemActions}>
        <Stack gap={2.25}>
          <Field label="內容" htmlFor="insp-text" hint="填寫時顯示的說明，可換行">
            <TextField fullWidth multiline minRows={4} id="insp-text" value={item.content || ''} onChange={(e) => onPatchItem(item.id, { content: e.target.value }, `text:${item.id}`)} slotProps={{ htmlInput: { maxLength: 2000 } }} />
          </Field>
          <WidthControl span={item.span} onChange={(span) => onPatchItem(item.id, { span })} />
          <HeightControl rows={item.rows || 1} label="最小高度" onChange={(rows) => onPatchItem(item.id, { rows }, `rows:${item.id}`)} />
          <NewRowSwitch checked={item.newRow} onChange={(newRow) => onPatchItem(item.id, { newRow: newRow || undefined })} />
        </Stack>
      </Panel>
    );
  }
  if (sec) {
    return (
      <Panel title="區塊設定" actions={schema.sections.length > 1 && <Tooltip title="刪除區塊"><IconButton size="small" onClick={() => onRemoveSection(sec.id)} aria-label="刪除區塊"><DeleteOutline sx={{ fontSize: 19 }} /></IconButton></Tooltip>}>
        <Stack gap={2.25}>
          <Field label="區塊標題" htmlFor="insp-sec-title" hint="留空則填寫時不顯示標題">
            <TextField fullWidth id="insp-sec-title" value={sec.title || ''} onChange={(e) => onPatchSection(sec.id, { title: e.target.value }, `st:${sec.id}`)} placeholder="例如：聯絡資料" slotProps={{ htmlInput: { maxLength: 60 } }} />
          </Field>
          <Field label="區塊說明" htmlFor="insp-sec-desc">
            <TextField fullWidth multiline minRows={2} id="insp-sec-desc" value={sec.description || ''} onChange={(e) => onPatchSection(sec.id, { description: e.target.value }, `sd:${sec.id}`)} placeholder="選填" slotProps={{ htmlInput: { maxLength: 300 } }} />
          </Field>
          <FormControlLabel sx={{ ml: -0.5 }} control={<Switch size="small" checked={!!sec.collapsible} onChange={(e) => onPatchSection(sec.id, { collapsible: e.target.checked || undefined })} />}
            label={<Box><Typography fontSize={14}>填寫時可收合</Typography><Typography fontSize={12} color="text.disabled">需要有區塊標題</Typography></Box>} />
          <Typography fontSize={13} color="text.secondary">此區塊有 {sec.items.length} 個項目。</Typography>
        </Stack>
      </Panel>
    );
  }
  const fields = fieldItems(schema);
  return (
    <Panel title="表單設定">
      <Stack gap={2}>
        <Box>
          <Typography fontSize={15} fontWeight={600}>{form.name}</Typography>
          <Typography fontSize={12.5} color="text.disabled" sx={{ fontFamily: 'ui-monospace, monospace' }}>{form.code}</Typography>
        </Box>
        <Typography fontSize={13.5} color="text.secondary">{schema.sections.length} 個區塊・{fields.length} 個欄位・{fields.filter((f) => f.visibleIf?.rules?.length).length} 個條件欄位</Typography>
        <Divider />
        <Typography fontSize={13} fontWeight={600}>操作方式</Typography>
        <Box component="ul" sx={{ m: 0, pl: 2.25, color: 'text.secondary', fontSize: 13, lineHeight: 1.9 }}>
          <li>從左側拖拉欄位到畫布，或點一下加到選取位置</li>
          <li>拖拉欄位可調整順序、移到其他區塊、左右並排</li>
          <li>拖拉欄位右緣調整寬度，下緣調整高度</li>
          <li>點選欄位或區塊，在這裡修改設定</li>
          <li>修改會自動儲存為草稿，按「發布」後才會套用到填寫頁</li>
        </Box>
        <Typography fontSize={13} fontWeight={600}>快速鍵</Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1.5, rowGap: 0.75, fontSize: 13, color: 'text.secondary', '& kbd': { fontFamily: 'inherit', fontSize: 12, border: 1, borderColor: 'divider', borderRadius: 0.75, px: 0.75, bgcolor: '#f9fafb', whiteSpace: 'nowrap' } }}>
          <Box><kbd>Ctrl</kbd> + <kbd>Z</kbd></Box><Box>復原</Box>
          <Box><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd></Box><Box>重做</Box>
          <Box><kbd>Ctrl</kbd> + <kbd>D</kbd></Box><Box>複製選取的欄位</Box>
          <Box><kbd>Delete</kbd></Box><Box>移除選取的欄位</Box>
          <Box><kbd>空白鍵</kbd> + 方向鍵</Box><Box>用鍵盤移動欄位</Box>
        </Box>
      </Stack>
    </Panel>
  );
}
