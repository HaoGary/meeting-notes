// 動態表單：依版面（schema）與屬性定義產生欄位，不寫死任何欄位
// 用於設計器畫布（design）、表單預覽、第 3 輪的資料新增／編輯頁
import { useMemo, useRef, useState } from 'react';
import {
  Box, Button, Checkbox, Collapse, FormControlLabel, IconButton, InputAdornment, MenuItem, Radio, RadioGroup, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import Add from '@mui/icons-material/Add';
import Close from '@mui/icons-material/Close';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import ExpandMore from '@mui/icons-material/ExpandMore';
import UploadFileOutlined from '@mui/icons-material/UploadFileOutlined';
import AddPhotoAlternateOutlined from '@mui/icons-material/AddPhotoAlternateOutlined';
import InsertDriveFileOutlined from '@mui/icons-material/InsertDriveFileOutlined';
import { DateInput, TimeInput } from '../../components/common/pickers';
import { NumberField } from './AttributeEditor';
import { computeVisibility } from './conditions';
import { emptyRow, fieldMeta } from './validate';
import { fmtBytes } from './format';
import ValueView from './ValueView';
import SubtableRows, { shouldCollapse } from './SubtableRows';
import { useDevice } from '../../hooks/useDevice';

// 12 欄格線；容器寬度小於 480px（手機或預覽的手機模式）時每個欄位滿版
export const gridSx = {
  display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', columnGap: 2, rowGap: 2.5,
  '@container form (max-width: 480px)': { '& > .fr-item': { gridColumn: '1 / -1 !important' } },
};
export const itemGridColumn = (it) => (it.newRow ? `1 / span ${it.span}` : `span ${it.span}`);
const ROW_PX = 24; // 高度單位：多行文字、子表格、說明文字

export function FieldLabel({ label, required, htmlFor, size }) {
  return (
    <Typography component={htmlFor ? 'label' : 'div'} htmlFor={htmlFor} fontSize={size === 'small' ? 12.5 : 13} fontWeight={600} color="text.primary" sx={{ display: 'block', mb: '6px', wordBreak: 'break-word' }}>
      {label}{required && <Box component="span" sx={{ color: 'error.main', ml: 0.25 }} aria-hidden>*</Box>}
    </Typography>
  );
}
export const FieldError = ({ children }) => (children ? <Typography fontSize={12} color="error.main" mt={0.5} role="alert">{children}</Typography> : null);

const optionList = (attr, value) => (attr.config.options || []).filter((o) => o.active !== false || (Array.isArray(value) ? value.includes(o.value) : value === o.value));

function FileInput({ attr, value = [], onChange, disabled, label }) {
  const ref = useRef(null);
  const image = attr.type === 'image';
  const v = attr.config.validation || {};
  const add = (files) => {
    // file：尚未上傳的檔案（儲存時由後端上傳）；url：預覽或已上傳的位址
    const list = [...files].map((f) => ({ name: f.name, size: f.size, type: f.type, url: URL.createObjectURL(f), file: f }));
    onChange([...(value || []), ...list]);
  };
  return (
    <Box>
      <Box onClick={() => !disabled && ref.current?.click()} onDragOver={(e) => { e.preventDefault(); }} onDrop={(e) => { e.preventDefault(); if (!disabled) add(e.dataTransfer.files); }}
        sx={{ border: '1.5px dashed', borderColor: 'divider', borderRadius: 1.5, px: 2, py: 1.5, display: 'flex', alignItems: 'center', gap: 1.25, cursor: disabled ? 'default' : 'pointer', bgcolor: '#fafbfc', '&:hover': disabled ? {} : { borderColor: 'primary.main', bgcolor: '#f5f7ff' } }}>
        {image ? <AddPhotoAlternateOutlined sx={{ color: 'text.secondary' }} /> : <UploadFileOutlined sx={{ color: 'text.secondary' }} />}
        <Box minWidth={0}>
          <Typography fontSize={13.5} color="text.secondary">{image ? '點擊或拖曳圖片到這裡' : '點擊或拖曳檔案到這裡'}</Typography>
          <Typography fontSize={12} color="text.disabled">最多 {v.maxFiles || 1} 個，每個 {v.maxSizeMB || 10} MB 以內</Typography>
        </Box>
        <input ref={ref} type="file" hidden multiple={(v.maxFiles || 1) > 1} accept={image ? 'image/*' : v.accept || undefined} aria-label={label}
          onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </Box>
      {value?.length > 0 && (
        image ? (
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(88px, 1fr))', gap: 1, mt: 1 }}>
            {value.map((f, i) => (
              <Box key={i} sx={{ position: 'relative', aspectRatio: '1', borderRadius: 1, overflow: 'hidden', border: 1, borderColor: 'divider', bgcolor: '#f3f4f6' }}>
                {f.url && <Box component="img" src={f.url} alt={f.name} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
                {!disabled && <IconButton size="small" onClick={() => onChange(value.filter((_, k) => k !== i))} aria-label={`移除 ${f.name}`}
                  sx={{ position: 'absolute', top: 2, right: 2, bgcolor: 'rgba(0,0,0,.55)', color: '#fff', p: 0.25, '&:hover': { bgcolor: 'rgba(0,0,0,.7)' } }}><Close sx={{ fontSize: 14 }} /></IconButton>}
              </Box>
            ))}
          </Box>
        ) : (
          <Stack gap={0.5} mt={1}>
            {value.map((f, i) => (
              <Stack key={i} direction="row" alignItems="center" gap={1} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, px: 1.25, py: 0.5 }}>
                <InsertDriveFileOutlined sx={{ fontSize: 18, color: 'text.secondary' }} />
                <Typography fontSize={13.5} noWrap flex={1}>{f.name}</Typography>
                <Typography fontSize={12} color="text.disabled">{fmtBytes(f.size)}</Typography>
                {!disabled && <IconButton size="small" onClick={() => onChange(value.filter((_, k) => k !== i))} aria-label={`移除 ${f.name}`}><Close sx={{ fontSize: 16 }} /></IconButton>}
              </Stack>
            ))}
          </Stack>
        )
      )}
    </Box>
  );
}

function SubtableInput({ attr, attrsById, value = [], onChange, errors = {}, disabled, rows }) {
  const cols = (attr.config.columns || []).map((c) => attrsById[c.attributeId]).filter(Boolean);
  const rowsVal = Array.isArray(value) ? value : [];
  const setCell = (i, colId, v) => onChange(rowsVal.map((r, k) => (k === i ? { ...r, [colId]: v } : r)));
  const max = attr.config.validation?.maxRows;
  const { isMobile } = useDevice();
  const addBtn = !disabled && <Button size="small" startIcon={<Add />} sx={{ mt: 0.75 }} disabled={max != null && rowsVal.length >= max} onClick={() => onChange([...rowsVal, emptyRow(attr, attrsById)])}>新增一列</Button>;
  // 欄位多或手機版：收合列（展開後編輯該列全部欄位）
  if (cols.length && shouldCollapse(cols, isMobile)) {
    const errorRows = rowsVal.map((_, i) => i).filter((i) => cols.some((c) => errors[`${attr.id}.${i}.${c.id}`]));
    return (
      <Box>
        <SubtableRows cols={cols} rows={rowsVal} attrsById={attrsById} isNarrow={isMobile} label={attr.name} errorRows={errorRows}
          onRemove={(i) => onChange(rowsVal.filter((_, k) => k !== i))}
          renderInput={disabled ? null : (r, i, c) => (
            <>
              <Typography component="div" fontSize={13} fontWeight={600} sx={{ display: 'block', mb: 0.5 }}>{c.name}{c.config.required && <Box component="span" sx={{ color: 'error.main' }}> *</Box>}</Typography>
              <FieldInput attr={c} meta={{ label: c.name, placeholder: c.config.placeholder, required: !!c.config.required }} value={r[c.id]} onChange={(v) => setCell(i, c.id, v)}
                disabled={disabled} compact ariaLabel={`第 ${i + 1} 列 ${c.name}`} />
              <FieldError>{errors[`${attr.id}.${i}.${c.id}`]}</FieldError>
            </>
          )} />
        {addBtn}
      </Box>
    );
  }
  if (!cols.length) return <Box sx={{ border: '1.5px dashed', borderColor: 'divider', borderRadius: 1.5, p: 2, textAlign: 'center' }}><Typography fontSize={13} color="text.disabled">子表格還沒有欄位，請在右側「共用屬性」加入欄位</Typography></Box>;
  return (
    <Box>
      <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, minHeight: rows ? rows * ROW_PX : undefined }}>
        <Table size="small" sx={{ minWidth: cols.length * 150 + 48, '& th': { bgcolor: '#f9fafb', fontSize: 12, fontWeight: 600, color: 'text.secondary', whiteSpace: 'nowrap', py: 1 }, '& td': { py: 0.75, px: 1, verticalAlign: 'top' } }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ width: 36, px: 1 }}>#</TableCell>
              {cols.map((c) => <TableCell key={c.id}>{c.name}{c.config.required && <Box component="span" sx={{ color: 'error.main' }}> *</Box>}</TableCell>)}
              <TableCell sx={{ width: 44 }} />
            </TableRow>
          </TableHead>
          <TableBody>
            {rowsVal.map((r, i) => (
              <TableRow key={i}>
                <TableCell sx={{ color: 'text.disabled', fontSize: 12.5, pt: '14px !important' }}>{i + 1}</TableCell>
                {cols.map((c) => (
                  <TableCell key={c.id} sx={{ minWidth: 140 }}>
                    <FieldInput attr={c} meta={{ label: c.name, placeholder: c.config.placeholder, required: !!c.config.required }} value={r[c.id]} onChange={(v) => setCell(i, c.id, v)}
                      disabled={disabled} compact ariaLabel={`第 ${i + 1} 列 ${c.name}`} />
                    <FieldError>{errors[`${attr.id}.${i}.${c.id}`]}</FieldError>
                  </TableCell>
                ))}
                <TableCell>{!disabled && <IconButton size="small" onClick={() => onChange(rowsVal.filter((_, k) => k !== i))} aria-label={`刪除第 ${i + 1} 列`}><DeleteOutline fontSize="small" /></IconButton>}</TableCell>
              </TableRow>
            ))}
            {!rowsVal.length && <TableRow><TableCell colSpan={cols.length + 2} sx={{ textAlign: 'center', color: 'text.disabled', fontSize: 13, py: '16px !important' }}>尚無資料</TableCell></TableRow>}
          </TableBody>
        </Table>
      </TableContainer>
      {addBtn}
    </Box>
  );
}

// 單一欄位輸入元件
export function FieldInput({ attr, meta, value, onChange, error, disabled, compact, rows, attrsById, errors, id, ariaLabel }) {
  const v = attr.config.validation || {};
  const common = { fullWidth: true, disabled, error: !!error, size: compact ? 'small' : undefined };
  const html = { id, 'aria-label': ariaLabel || meta.label, 'aria-required': meta.required || undefined };
  switch (attr.type) {
    case 'text': {
      const type = v.format === 'email' ? 'email' : v.format === 'phone' ? 'tel' : v.format === 'url' ? 'url' : 'text';
      return <TextField {...common} value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={meta.placeholder} slotProps={{ htmlInput: { ...html, type, maxLength: v.maxLength || 500 } }} />;
    }
    case 'textarea':
      return <TextField {...common} multiline minRows={compact ? 1 : rows || 3} value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={meta.placeholder} slotProps={{ htmlInput: { ...html, maxLength: v.maxLength || 5000 } }} />;
    case 'number': case 'currency':
      return <NumberField {...common} value={value ?? null} onChange={onChange} label={html['aria-label']} placeholder={meta.placeholder} decimals={(v.decimals ?? 0) > 0} min={v.min}
        slotProps={{ htmlInput: html, input: attr.type === 'currency' ? { startAdornment: <InputAdornment position="start"><Typography fontSize={12.5} color="text.secondary">{v.currency || 'TWD'}</Typography></InputAdornment> } : undefined }} />;
    case 'date':
      return <DateInput value={value || null} onChange={(d) => onChange(d || null)} disabled={disabled} error={!!error} width="100%" id={id} />;
    case 'time':
      return <TimeInput value={value || ''} onChange={(t) => onChange(t || null)} disabled={disabled} error={!!error} width="100%" id={id} />;
    case 'select':
      return (
        <TextField {...common} select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}
          slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': html['aria-label'], id }, renderValue: (x) => optionList(attr, value).find((o) => o.value === x)?.label || <Box component="span" sx={{ color: 'text.disabled' }}>{meta.placeholder || '請選擇'}</Box> } }}>
          <MenuItem value="">{meta.placeholder || '請選擇'}</MenuItem>
          {optionList(attr, value).map((o) => <MenuItem key={o.value} value={o.value} disabled={o.active === false}>{o.label}</MenuItem>)}
        </TextField>
      );
    case 'radio':
      return (
        <RadioGroup row value={value ?? ''} onChange={(e) => onChange(e.target.value)} aria-label={html['aria-label']} sx={{ columnGap: 1, minHeight: compact ? 32 : 40 }}>
          {optionList(attr, value).map((o) => <FormControlLabel key={o.value} value={o.value} disabled={disabled || o.active === false} control={<Radio size="small" />} label={<Typography fontSize={14}>{o.label}</Typography>} sx={{ mr: 1 }} />)}
        </RadioGroup>
      );
    case 'checkbox': {
      const arr = Array.isArray(value) ? value : [];
      return (
        <Box role="group" aria-label={html['aria-label']} sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1, minHeight: compact ? 32 : 40, alignItems: 'center' }}>
          {optionList(attr, value).map((o) => (
            <FormControlLabel key={o.value} disabled={disabled || (o.active === false && !arr.includes(o.value))} sx={{ mr: 1 }}
              control={<Checkbox size="small" checked={arr.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...arr, o.value] : arr.filter((x) => x !== o.value))} />}
              label={<Typography fontSize={14}>{o.label}</Typography>} />
          ))}
        </Box>
      );
    }
    case 'file': case 'image':
      return <FileInput attr={attr} value={value || []} onChange={onChange} disabled={disabled} label={html['aria-label']} />;
    case 'subtable':
      return <SubtableInput attr={attr} attrsById={attrsById} value={value} onChange={onChange} errors={errors} disabled={disabled} rows={rows} />;
    default:
      return null;
  }
}

// 版面中的一個項目（欄位或說明文字）
export function ItemView({ item, attr, attrsById, value, onChange, error, errors, disabled, readOnly, idPrefix = 'f' }) {
  if (item.kind === 'text') {
    return <Typography fontSize={14} color="text.secondary" sx={{ whiteSpace: 'pre-wrap', minHeight: item.rows ? item.rows * ROW_PX : undefined, wordBreak: 'break-word' }}>{item.content || <Box component="span" sx={{ color: 'text.disabled' }}>（說明文字）</Box>}</Typography>;
  }
  if (!attr) return <Typography fontSize={13} color="error.main">此欄位的屬性已被刪除</Typography>;
  const meta = fieldMeta(item, attr);
  const id = `${idPrefix}-${attr.code}`;
  if (readOnly) {
    return (
      <Box data-field={attr.id}>
        <Typography fontSize={12.5} fontWeight={600} color="text.secondary" sx={{ mb: 0.5 }}>{meta.label}</Typography>
        <ValueView attr={attr} value={value} attrsById={attrsById} />
      </Box>
    );
  }
  const labelFor = ['text', 'textarea', 'number', 'currency'].includes(attr.type) ? id : undefined;
  return (
    <Box data-field={attr.id}>
      <FieldLabel label={meta.label} required={meta.required} htmlFor={labelFor} />
      <FieldInput attr={attr} meta={meta} value={value} onChange={onChange} error={error} errors={errors} disabled={disabled} rows={item.rows} attrsById={attrsById} id={id} />
      <FieldError>{error}</FieldError>
    </Box>
  );
}

function SectionView({ section, children, collapsible }) {
  const [open, setOpen] = useState(true);
  const hasHead = section.title || section.description;
  return (
    <Box component="section" aria-label={section.title || undefined}>
      {hasHead && (
        <Stack direction="row" alignItems="flex-start" gap={1} sx={{ mb: 2, pb: 1.25, borderBottom: 1, borderColor: 'divider' }}>
          <Box flex={1} minWidth={0}>
            {section.title && <Typography component="h3" fontSize={16} fontWeight={700}>{section.title}</Typography>}
            {section.description && <Typography fontSize={13} color="text.secondary" mt={0.25} sx={{ whiteSpace: 'pre-wrap' }}>{section.description}</Typography>}
          </Box>
          {collapsible && section.collapsible && (
            <Tooltip title={open ? '收合' : '展開'}><IconButton size="small" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`${open ? '收合' : '展開'}「${section.title}」`}>
              <ExpandMore sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />
            </IconButton></Tooltip>
          )}
        </Stack>
      )}
      <Collapse in={open}>{children}</Collapse>
    </Box>
  );
}

// 整份表單（填寫／預覽）
export default function FormRenderer({ schema, attrsById, values, onChange, errors = {}, disabled, readOnly, idPrefix }) {
  const visible = useMemo(() => computeVisibility(schema, values), [schema, values]);
  return (
    <Box sx={{ containerType: 'inline-size', containerName: 'form' }}>
      <Stack gap={4}>
        {schema.sections.map((sec) => {
          const items = sec.items.filter((it) => it.kind !== 'field' || visible[it.attributeId] !== false);
          if (!items.length && !sec.title) return null;
          return (
            <SectionView key={sec.id} section={sec} collapsible>
              <Box sx={gridSx}>
                {items.map((it) => (
                  <Box key={it.id} className="fr-item" sx={{ gridColumn: itemGridColumn(it), minWidth: 0 }}>
                    <ItemView item={it} attr={attrsById[it.attributeId]} attrsById={attrsById} value={values[it.attributeId]} onChange={(v) => onChange(it.attributeId, v)}
                      error={errors[it.attributeId]} errors={errors} disabled={disabled} readOnly={readOnly} idPrefix={idPrefix} />
                  </Box>
                ))}
              </Box>
            </SectionView>
          );
        })}
      </Stack>
    </Box>
  );
}
