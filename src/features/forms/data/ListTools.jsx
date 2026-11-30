// 資料列表工具：顯示欄位設定（勾選＋拖拉排序）、篩選條件編輯
import { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, Chip, Divider, FormControlLabel, IconButton, MenuItem, Popover, Stack, TextField, Typography,
} from '@mui/material';
import Add from '@mui/icons-material/Add';
import Close from '@mui/icons-material/Close';
import { AppDialog } from '../../../components/common/ui';
import { DateInput, TimeInput } from '../../../components/common/pickers';
import SortableList from '../Sortable';
import { NumberField } from '../AttributeEditor';
import { FIELD_TYPE } from '../fieldTypes';
import { FILTER_OPS, NO_VALUE_OPS, SYSTEM, SYSTEM_COLUMNS, filterOpsFor } from '../records';

// 可用欄位：版面中的欄位、已從版面移除但仍有資料的欄位、系統欄位
export function useColumnCatalog(ctx, layoutIds) {
  return useMemo(() => {
    if (!ctx) return [];
    const byId = Object.fromEntries(ctx.attributes.map((a) => [a.id, a]));
    // 欄位名稱使用表單內的顯示名稱（設計器「此表單」可覆寫）
    const labels = Object.fromEntries(ctx.schema.sections.flatMap((s) => s.items).filter((it) => it.kind === 'field').map((it) => [it.attributeId, it.overrides?.label]));
    const out = layoutIds.map((id) => byId[id]).filter(Boolean).map((a) => ({ key: a.id, label: labels[a.id] || a.name, type: a.type, attr: a }));
    const subCols = new Set(ctx.attributes.filter((a) => a.type === 'subtable').flatMap((a) => (a.config.columns || []).map((c) => c.attributeId)));
    for (const a of ctx.attributes) if (!layoutIds.includes(a.id) && !subCols.has(a.id)) out.push({ key: a.id, label: `${a.name}（已移除）`, type: a.type, attr: a, removed: true });
    return [...out, ...SYSTEM_COLUMNS.map((c) => ({ ...c, system: true }))];
  }, [ctx, layoutIds]);
}

export function ColumnsDialog({ open, catalog, columns, defaultColumns, onClose, onApply }) {
  const [sel, setSel] = useState(columns);
  useEffect(() => { if (open) setSel(columns); }, [open, columns]);
  const byKey = Object.fromEntries(catalog.map((c) => [c.key, c]));
  const rest = catalog.filter((c) => !sel.includes(c.key));
  return (
    <AppDialog open={open} title="顯示欄位" onClose={onClose} maxWidth="sm"
      actions={<>
        <Button color="inherit" onClick={() => setSel(defaultColumns)} sx={{ mr: 'auto' }}>重設為預設</Button>
        <Button color="inherit" onClick={onClose}>取消</Button>
        <Button variant="contained" disabled={!sel.length} onClick={() => onApply(sel)}>套用</Button>
      </>}>
      <Typography fontSize={13} color="text.secondary" mb={1.5}>勾選要在列表顯示的欄位，拖拉調整左右順序。</Typography>
      <Typography fontSize={12.5} fontWeight={600} color="text.secondary" mb={0.75}>已顯示（{sel.length}）</Typography>
      <Stack gap={0.5} sx={{ mb: 2 }}>
        <SortableList items={sel.map((k) => ({ id: k }))} onReorder={(l) => setSel(l.map((x) => x.id))}
          renderItem={(it, handle) => (
            <Stack direction="row" alignItems="center" gap={0.5} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, pr: 0.5, bgcolor: 'background.paper' }}>
              {handle(`拖拉排序：${byKey[it.id]?.label}`)}
              <Typography fontSize={14} flex={1} noWrap>{byKey[it.id]?.label || it.id}</Typography>
              <Typography fontSize={12} color="text.disabled" sx={{ mr: 0.5 }}>{byKey[it.id]?.system ? '系統' : FIELD_TYPE[byKey[it.id]?.type]?.label}</Typography>
              <IconButton size="small" onClick={() => setSel(sel.filter((k) => k !== it.id))} aria-label={`隱藏 ${byKey[it.id]?.label}`}><Close fontSize="small" /></IconButton>
            </Stack>
          )} />
      </Stack>
      {rest.length > 0 && (<>
        <Divider sx={{ mb: 1.5 }} />
        <Typography fontSize={12.5} fontWeight={600} color="text.secondary" mb={0.5}>未顯示</Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          {rest.map((c) => (
            <FormControlLabel key={c.key} control={<Checkbox size="small" checked={false} onChange={() => setSel([...sel, c.key])} />}
              label={<Typography fontSize={14} color={c.removed ? 'text.secondary' : 'text.primary'}>{c.label}</Typography>} />
          ))}
        </Box>
      </>)}
    </AppDialog>
  );
}

function FilterValue({ col, op, value, onChange }) {
  if (NO_VALUE_OPS.includes(op)) return null;
  const type = col?.type;
  if (col?.attr && ['radio', 'select', 'checkbox'].includes(type)) {
    const multi = op === 'in';
    const opts = col.attr.config.options || [];
    const v = multi ? (Array.isArray(value) ? value : value ? [value] : []) : value ?? '';
    return (
      <TextField select size="small" fullWidth value={v} onChange={(e) => onChange(e.target.value)}
        slotProps={{ select: { multiple: multi, displayEmpty: true, renderValue: (x) => (multi ? (x.length ? x.map((k) => opts.find((o) => o.value === k)?.label).join('、') : '選擇選項') : opts.find((o) => o.value === x)?.label || '選擇選項'), SelectDisplayProps: { 'aria-label': '篩選值' } } }}>
        {opts.map((o) => <MenuItem key={o.value} value={o.value}>{multi && <Checkbox size="small" checked={v.includes(o.value)} sx={{ p: 0, mr: 1 }} />}{o.label}</MenuItem>)}
      </TextField>
    );
  }
  if (['number', 'currency', 'version'].includes(type)) return <NumberField size="small" value={value ?? null} onChange={onChange} label="篩選值" placeholder="數值" />;
  if (type === 'date' || type === 'datetime') return <DateInput value={value || null} onChange={onChange} width="100%" />;
  if (type === 'time') return <TimeInput value={value || ''} onChange={onChange} width="100%" />;
  return <TextField size="small" fullWidth value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder="輸入文字" slotProps={{ htmlInput: { 'aria-label': '篩選值', maxLength: 100 } }} />;
}

// 篩選條件（全部符合）
export function FilterPopover({ anchorEl, onClose, catalog, filters, onChange }) {
  const byKey = Object.fromEntries(catalog.map((c) => [c.key, c]));
  const usable = catalog.filter((c) => c.type !== 'description');
  const set = (i, patch) => onChange(filters.map((f, k) => (k === i ? { ...f, ...patch } : f)));
  const add = () => { const c = usable[0]; onChange([...filters, { key: c.key, op: filterOpsFor(c.type)[0], value: null }]); };
  return (
    <Popover open={!!anchorEl} anchorEl={anchorEl} onClose={onClose} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      slotProps={{ paper: { sx: { width: { xs: 'calc(100vw - 24px)', sm: 560 }, p: 2, borderRadius: 2, mt: 0.75 }, role: 'dialog', 'aria-label': '篩選條件' } }}>
      <Stack direction="row" alignItems="center" mb={1.5}>
        <Typography fontWeight={700} fontSize={15} flex={1}>篩選條件</Typography>
        {filters.length > 0 && <Button size="small" color="inherit" onClick={() => onChange([])}>全部清除</Button>}
      </Stack>
      {!filters.length && <Typography fontSize={13} color="text.disabled" mb={1}>尚未設定條件。可依任一欄位篩選，多個條件需全部符合。</Typography>}
      <Stack gap={1.25}>
        {filters.map((f, i) => {
          const col = byKey[f.key] || usable[0];
          const ops = filterOpsFor(col.type);
          return (
            <Stack key={i} direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }} sx={{ p: { xs: 1.25, sm: 0 }, border: { xs: 1, sm: 0 }, borderColor: 'divider', borderRadius: 1.5 }}>
              <TextField select size="small" value={col.key} onChange={(e) => { const c = byKey[e.target.value]; set(i, { key: c.key, op: filterOpsFor(c.type)[0], value: null }); }} sx={{ width: { sm: 170 }, flex: 'none' }}
                slotProps={{ select: { SelectDisplayProps: { 'aria-label': `條件 ${i + 1} 欄位` }, MenuProps: { slotProps: { paper: { sx: { maxHeight: 320 } } } } } }}>
                {usable.map((c) => <MenuItem key={c.key} value={c.key}>{c.label}</MenuItem>)}
              </TextField>
              <TextField select size="small" value={ops.includes(f.op) ? f.op : ops[0]} onChange={(e) => set(i, { op: e.target.value, value: e.target.value === 'in' && !Array.isArray(f.value) ? (f.value ? [f.value] : []) : e.target.value !== 'in' && Array.isArray(f.value) ? f.value[0] ?? null : f.value })}
                sx={{ width: { sm: 120 }, flex: 'none' }} slotProps={{ select: { SelectDisplayProps: { 'aria-label': `條件 ${i + 1} 比較方式` } } }}>
                {ops.map((op) => <MenuItem key={op} value={op}>{FILTER_OPS[op]}</MenuItem>)}
              </TextField>
              <Box flex={1} minWidth={0}><FilterValue col={col} op={f.op} value={f.value} onChange={(v) => set(i, { value: v })} /></Box>
              <IconButton size="small" onClick={() => onChange(filters.filter((_, k) => k !== i))} aria-label={`刪除條件 ${i + 1}`} sx={{ alignSelf: { xs: 'flex-end', sm: 'center' } }}><Close fontSize="small" /></IconButton>
            </Stack>
          );
        })}
      </Stack>
      <Stack direction="row" mt={1.5}>
        <Button size="small" startIcon={<Add />} onClick={add} disabled={filters.length >= 10}>新增條件</Button>
        <Box flex={1} />
        <Button size="small" variant="contained" onClick={onClose}>完成</Button>
      </Stack>
    </Popover>
  );
}

// 篩選條件摘要（列表上方的小標籤）
export function filterLabel(f, byKey) {
  const col = byKey[f.key]; if (!col) return '';
  const label = (x) => (col.attr?.config?.options || []).find((o) => o.value === x)?.label ?? x;
  const v = NO_VALUE_OPS.includes(f.op) ? '' : Array.isArray(f.value) ? f.value.map(label).join('、') : label(f.value ?? '');
  return `${col.label} ${FILTER_OPS[f.op]}${v !== '' ? ` ${v}` : ''}`;
}
export const FilterChip = ({ label, onDelete }) => <Chip size="small" label={label} onDelete={onDelete} sx={{ height: 26, bgcolor: '#eef2ff', color: 'primary.dark', '& .MuiChip-deleteIcon': { color: 'primary.light' } }} />;
export { SYSTEM };
