// 設計器中間：表單編輯畫布。顯示實際表單樣式；欄位可拖拉移動、跨區塊、左右排列、拖拉右緣調整寬度、拖拉下緣調整高度
import { memo, useMemo, useRef, useState } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Box, Button, Chip, IconButton, Paper, Stack, Tooltip, Typography } from '@mui/material';
import Add from '@mui/icons-material/Add';
import DragIndicator from '@mui/icons-material/DragIndicator';
import ContentCopy from '@mui/icons-material/ContentCopy';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import { ItemView, gridSx, itemGridColumn } from '../FormRenderer';
import { FIELD_TYPE } from '../fieldTypes';
import { spanLabel } from '../format';
import { defaultValueFor } from '../validate';

const HEIGHT_TYPES = ['textarea', 'subtable'];
const ROW_PX = 24;

function ResizeHandles({ item, canHeight, onResize }) {
  const [live, setLive] = useState(null);
  const start = (axis) => (e) => {
    e.stopPropagation(); e.preventDefault();
    const el = e.currentTarget.closest('[data-item]'); const grid = el.parentElement;
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
    const step = (grid.clientWidth - gap * 11) / 12 + gap;
    const x0 = e.clientX; const y0 = e.clientY; const span0 = item.span; const rows0 = item.rows || 3;
    onResize.begin();
    const move = (ev) => {
      if (axis === 'x') {
        const span = Math.max(2, Math.min(12, Math.round(span0 + (ev.clientX - x0) / step)));
        setLive(spanLabel(span)); onResize.preview(item.id, { span });
      } else {
        const rows = Math.max(1, Math.min(20, Math.round(rows0 + (ev.clientY - y0) / ROW_PX)));
        setLive(`高度 ${rows}`); onResize.preview(item.id, { rows });
      }
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setLive(null); onResize.commit(); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const bar = { position: 'absolute', bgcolor: 'primary.main', borderRadius: 2, opacity: 0, transition: 'opacity .15s', '.dz-item:hover &, .dz-item.sel &': { opacity: 0.9 } };
  return (
    <>
      <Box className="dz-resize" onPointerDown={start('x')} aria-hidden title="拖拉調整寬度"
        sx={{ position: 'absolute', top: 0, bottom: 0, right: -9, width: 14, cursor: 'ew-resize', zIndex: 3, '&::after': { content: '""', ...bar, top: '50%', left: 5, width: 4, height: 28, mt: '-14px' } }} />
      {canHeight && (
        <Box className="dz-resize" onPointerDown={start('y')} aria-hidden title="拖拉調整高度"
          sx={{ position: 'absolute', left: 0, right: 0, bottom: -9, height: 14, cursor: 'ns-resize', zIndex: 3, '&::after': { content: '""', ...bar, left: '50%', top: 5, height: 4, width: 28, ml: '-14px' } }} />
      )}
      {live && <Chip label={live} size="small" color="primary" sx={{ position: 'absolute', top: -12, right: 8, zIndex: 4, height: 22, fontSize: 12 }} />}
    </>
  );
}

// 欄位寬度不一，拖拉時其他欄位不移動，改用插入線標示放下的位置
const noShift = () => null;

// 欄位的實際樣式（輸入框、日期元件…較耗效能）：只有這個欄位或屬性改變時才重繪。
// 外層 CanvasItem 會因拖拉套件的狀態更新而重繪，但成本很低。
const noop = () => {};
const ItemPreview = memo(function ItemPreview({ item, attr, attrsById }) {
  return (
    <Box sx={{ pointerEvents: 'none', userSelect: 'none' }} inert="">
      <ItemView item={item} attr={attr} attrsById={attrsById} value={attr ? defaultValueFor(item, attr) : undefined} onChange={noop} idPrefix={`cv-${item.id}`} />
    </Box>
  );
});

const CanvasItem = memo(function CanvasItem({ item, sectionId, attrsById, selected, onSelect, onDuplicate, onRemove, onResize, dropSide }) {
  const { attributes, listeners, setNodeRef, isDragging } = useSortable({ id: item.id, data: { source: 'item', sectionId } });
  const attr = attrsById[item.attributeId];
  const label = item.kind === 'text' ? '說明文字' : item.overrides?.label || attr?.name || '欄位';
  const canHeight = item.kind === 'text' || HEIGHT_TYPES.includes(attr?.type);
  const stop = (e) => e.stopPropagation();
  return (
    <Box ref={setNodeRef} data-item={item.id} className={`fr-item dz-item${selected ? ' sel' : ''}`} {...attributes} {...listeners}
      aria-label={`${label}（${item.kind === 'text' ? '說明文字' : FIELD_TYPE[attr?.type]?.label || ''}，寬度 ${spanLabel(item.span)}）`} aria-pressed={selected}
      onClick={(e) => { e.stopPropagation(); onSelect({ kind: 'item', id: item.id }); }}
      onFocus={(e) => { if (e.target === e.currentTarget) onSelect({ kind: 'item', id: item.id }); }}
      sx={{
        gridColumn: itemGridColumn(item), minWidth: 0, position: 'relative', p: 1.25, m: -1.25, borderRadius: 1.5, cursor: 'grab', outline: 'none',
        border: '1.5px solid', borderColor: selected ? 'primary.main' : 'transparent', bgcolor: selected ? 'rgba(79,70,229,.04)' : 'transparent',
        opacity: isDragging ? 0.35 : 1, zIndex: selected ? 2 : 1,
        '&:hover': { borderColor: selected ? 'primary.main' : '#c7cbe0', borderStyle: selected ? 'solid' : 'dashed' },
        '&:focus-visible': { boxShadow: (t) => `0 0 0 3px ${t.palette.primary.main}40` },
        '&::before': dropSide ? { content: '""', position: 'absolute', [dropSide === 'after' ? 'right' : 'left']: -7, top: 4, bottom: 4, width: 4, borderRadius: 2, bgcolor: 'primary.main', boxShadow: '0 0 0 2px #fff' } : undefined,
      }}>
      {(item.visibleIf?.rules?.length > 0) && (
        <Tooltip title="依條件顯示"><VisibilityOutlined sx={{ position: 'absolute', top: 10, right: 10, fontSize: 15, color: 'warning.main' }} /></Tooltip>
      )}
      {selected && (
        <Paper elevation={2} onPointerDown={stop} onClick={stop} sx={{ position: 'absolute', top: -16, right: 10, zIndex: 5, display: 'flex', borderRadius: 2, px: 0.25 }}>
          <Tooltip title="拖拉移動"><DragIndicator sx={{ fontSize: 18, m: '6px', color: 'text.disabled' }} /></Tooltip>
          <Tooltip title="複製（Ctrl+D）"><IconButton size="small" onClick={() => onDuplicate(item.id)} aria-label={`複製「${label}」`}><ContentCopy sx={{ fontSize: 16 }} /></IconButton></Tooltip>
          <Tooltip title="從表單移除（Delete）"><IconButton size="small" onClick={() => onRemove(item.id)} aria-label={`移除「${label}」`}><DeleteOutline sx={{ fontSize: 17 }} /></IconButton></Tooltip>
        </Paper>
      )}
      <ItemPreview item={item} attr={attr} attrsById={attrsById} />
      <ResizeHandles item={item} canHeight={canHeight} onResize={onResize} />
    </Box>
  );
});

function CanvasSection({ section, index, count, attrsById, selected, onSelect, onRemoveSection, dropTarget, ...rest }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: `sec:${section.id}`, data: { source: 'section' } });
  const { setNodeRef: setBodyRef } = useDroppable({ id: `drop:${section.id}`, data: { source: 'body', sectionId: section.id } });
  const secSelected = selected?.kind === 'section' && selected.id === section.id;
  const bodyActive = dropTarget?.sectionId === section.id && !dropTarget.itemId;
  // 欄位順序沒變時沿用同一個陣列，避免拖拉狀態更新讓所有欄位重繪
  const idKey = section.items.map((it) => it.id).join('|');
  const itemIds = useMemo(() => idKey.split('|').filter(Boolean), [idKey]);
  return (
    <Paper ref={setNodeRef} variant="outlined" component="section" aria-label={`區塊：${section.title || `未命名區塊 ${index + 1}`}`}
      sx={{ borderRadius: 2, transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.5 : 1, borderColor: secSelected ? 'primary.main' : 'divider', borderWidth: secSelected ? 1.5 : 1 }}>
      <Stack direction="row" alignItems="flex-start" gap={0.5} onClick={(e) => { e.stopPropagation(); onSelect({ kind: 'section', id: section.id }); }}
        sx={{ px: 1, pt: 1.25, pb: 1, cursor: 'pointer', borderBottom: 1, borderColor: 'divider', '&:hover .sec-tools': { opacity: 1 } }}>
        <Tooltip title={count > 1 ? '拖拉調整區塊順序' : ''}>
          <IconButton ref={setActivatorNodeRef} size="small" {...attributes} {...listeners} aria-label={`拖拉排序區塊：${section.title || index + 1}`} disabled={count < 2}
            sx={{ cursor: 'grab', touchAction: 'none', color: 'text.disabled', mt: 0.25 }}><DragIndicator fontSize="small" /></IconButton>
        </Tooltip>
        <Box flex={1} minWidth={0} sx={{ py: 0.5 }}>
          <Typography fontSize={16} fontWeight={700} color={section.title ? 'text.primary' : 'text.disabled'}>{section.title || '未命名區塊（填寫時不顯示標題）'}</Typography>
          {section.description && <Typography fontSize={13} color="text.secondary" sx={{ whiteSpace: 'pre-wrap' }}>{section.description}</Typography>}
        </Box>
        {section.collapsible && <Chip size="small" label="可收合" sx={{ height: 22, fontSize: 11.5, mt: 0.5 }} />}
        <Tooltip title={count < 2 ? '表單至少需要 1 個區塊' : '刪除區塊'}>
          <span className="sec-tools" style={{ opacity: secSelected ? 1 : undefined }}>
            <IconButton size="small" disabled={count < 2} onClick={(e) => { e.stopPropagation(); onRemoveSection(section.id); }} aria-label={`刪除區塊：${section.title || index + 1}`}><DeleteOutline fontSize="small" /></IconButton>
          </span>
        </Tooltip>
      </Stack>
      <Box ref={setBodyRef} sx={{ p: 2.5, minHeight: 96, borderRadius: '0 0 8px 8px', transition: 'background-color .15s', bgcolor: bodyActive ? 'rgba(79,70,229,.06)' : 'transparent', outline: bodyActive ? '2px dashed' : 'none', outlineColor: 'primary.light', outlineOffset: -6 }}>
        <SortableContext items={itemIds} strategy={noShift}>
          {section.items.length ? (
            <Box sx={{ ...gridSx, rowGap: 3 }}>
              {section.items.map((it) => (
                <CanvasItem key={it.id} item={it} sectionId={section.id} attrsById={attrsById} selected={selected?.kind === 'item' && selected.id === it.id} onSelect={onSelect}
                  dropSide={dropTarget?.itemId === it.id ? (dropTarget.after ? 'after' : 'before') : null} {...rest} />
              ))}
            </Box>
          ) : (
            <Stack alignItems="center" justifyContent="center" sx={{ minHeight: 56, border: '1.5px dashed', borderColor: 'divider', borderRadius: 1.5 }}>
              <Typography fontSize={13} color="text.disabled">從左側拖拉欄位到這裡，或點選欄位類型加入</Typography>
            </Stack>
          )}
        </SortableContext>
      </Box>
    </Paper>
  );
}

export default function Canvas({ schema, onAddSection, onSelect, ...rest }) {
  const ref = useRef(null);
  const secKey = schema.sections.map((s) => s.id).join('|');
  const sectionIds = useMemo(() => secKey.split('|').map((id) => `sec:${id}`), [secKey]);
  return (
    <Box ref={ref} onClick={() => onSelect(null)} sx={{ maxWidth: 960, mx: 'auto', containerType: 'inline-size', containerName: 'form' }}>
      <SortableContext items={sectionIds} strategy={verticalListSortingStrategy}>
        <Stack gap={2}>
          {schema.sections.map((sec, i) => <CanvasSection key={sec.id} section={sec} index={i} count={schema.sections.length} onSelect={onSelect} {...rest} />)}
        </Stack>
      </SortableContext>
      <Button startIcon={<Add />} onClick={(e) => { e.stopPropagation(); onAddSection(); }} sx={{ mt: 1.5, width: '100%', border: '1.5px dashed', borderColor: 'divider', color: 'text.secondary', height: 44, '&:hover': { borderColor: 'primary.main', color: 'primary.main' } }}>新增區塊</Button>
    </Box>
  );
}
