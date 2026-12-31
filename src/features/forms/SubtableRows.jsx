// 子表格收合列：欄位多（超過 3 欄）或手機版時，每一列只顯示前幾欄摘要，展開後顯示全部欄位
// - 檢視：展開後為「欄位名稱｜值」
// - 編輯：展開後為欄位輸入框；新增的列、有錯誤的列自動展開
import { useEffect, useState } from 'react';
import { Box, Button, Collapse, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import RemoveCircleOutline from '@mui/icons-material/RemoveCircleOutline';
import { valueText } from './records';

export const SUMMARY_COLS = 3;
// 何時改用收合列
export const shouldCollapse = (cols, isNarrow) => isNarrow || cols.length > SUMMARY_COLS;

export default function SubtableRows({ cols, rows, attrsById, renderInput, onRemove, errorRows = [], isNarrow = false, label = '' }) {
  const n = isNarrow ? 2 : SUMMARY_COLS;
  const head = cols.slice(0, n);
  const editing = !!renderInput;
  const [open, setOpen] = useState(() => new Set());
  // 新增的列自動展開；有錯誤的列自動展開
  const [count, setCount] = useState(rows.length);
  useEffect(() => {
    if (editing && rows.length > count) setOpen((s) => new Set([...s, rows.length - 1]));
    setCount(rows.length);
  }, [rows.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (errorRows.length) setOpen((s) => new Set([...s, ...errorRows])); }, [errorRows.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (i) => setOpen((s) => { const x = new Set(s); if (x.has(i)) x.delete(i); else x.add(i); return x; });
  const allOpen = rows.length > 0 && rows.every((_, i) => open.has(i));
  const text = (c, v) => valueText(c, v, attrsById);

  if (!rows.length) return <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, py: 2, textAlign: 'center' }}><Typography fontSize={13} color="text.disabled">尚無資料</Typography></Box>;
  return (
    <Box>
      {rows.length > 1 && (
        <Stack direction="row" justifyContent="flex-end" mb={0.5}>
          <Button size="small" color="inherit" sx={{ color: 'text.secondary', fontWeight: 500 }} onClick={() => setOpen(allOpen ? new Set() : new Set(rows.map((_, i) => i)))}>{allOpen ? '全部收合' : '全部展開'}</Button>
        </Stack>
      )}
      <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, overflow: 'hidden', bgcolor: 'background.paper' }}>
      {/* 摘要欄位名稱 */}
      <Stack direction="row" alignItems="center" aria-hidden sx={{ bgcolor: '#f9fafb', borderBottom: 1, borderColor: 'divider', pl: '44px', pr: 5, py: 0.75 }}>
        <Box sx={{ flex: 1, minWidth: 0, display: 'grid', gridTemplateColumns: `repeat(${head.length}, minmax(0, 1fr))`, columnGap: 2 }}>
          {head.map((c) => <Typography key={c.id} fontSize={12} fontWeight={600} color="text.secondary" noWrap>{c.name}</Typography>)}
        </Box>
      </Stack>
      <Box component="ul" aria-label={label} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {rows.map((row, i) => {
          const on = open.has(i);
          const bad = errorRows.includes(i);
          const panelId = `${label}-row-${i}`;
          return (
            <Box component="li" key={i} sx={{ borderTop: i ? 1 : 0, borderColor: 'divider' }}>
              <Stack direction="row" alignItems="center" sx={{ minHeight: 52, pl: editing ? 0.5 : 2, pr: 0.5 }}>
                {editing
                  ? <Tooltip title="刪除這一列"><IconButton size="small" onClick={() => onRemove(i)} aria-label={`刪除第 ${i + 1} 列`} sx={{ color: 'text.secondary', mr: 0.5 }}><RemoveCircleOutline fontSize="small" /></IconButton></Tooltip>
                  : <Typography fontSize={12.5} color="text.disabled" sx={{ width: 24, flex: 'none' }}>{i + 1}</Typography>}
                <Box component="button" type="button" onClick={() => toggle(i)} aria-expanded={on} aria-controls={panelId} aria-label={`第 ${i + 1} 列${on ? '，收合' : '，展開'}`}
                  sx={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 2, border: 0, bgcolor: 'transparent', font: 'inherit', textAlign: 'left', cursor: 'pointer', py: 1.25, px: 0.5, borderRadius: 1, color: 'text.primary',
                    '&:focus-visible': { outline: 2, outlineColor: 'primary.main', outlineOffset: -2 } }}>
                  <Box sx={{ flex: 1, minWidth: 0, display: 'grid', gridTemplateColumns: `repeat(${head.length}, minmax(0, 1fr))`, columnGap: 2 }}>
                    {head.map((c) => {
                      const t = text(c, row[c.id]);
                      return <Typography key={c.id} fontSize={14} noWrap title={t || undefined} color={t ? 'text.primary' : 'text.disabled'}>{t || '—'}</Typography>;
                    })}
                  </Box>
                  {bad && <Typography fontSize={12} color="error.main" flex="none">有欄位需修正</Typography>}
                  <ExpandMore sx={{ flex: 'none', color: 'text.secondary', transition: 'transform .2s', transform: on ? 'rotate(180deg)' : 'none', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }} />
                </Box>
              </Stack>
              <Collapse in={on} unmountOnExit>
                <Box id={panelId} sx={{ borderTop: 1, borderColor: 'divider', bgcolor: editing ? 'grey.50' : 'background.paper', px: 2, py: 1.5 }}>
                  {editing ? (
                    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1.5 }}>
                      {cols.map((c) => <Box key={c.id} sx={{ minWidth: 0 }}>{renderInput(row, i, c)}</Box>)}
                    </Box>
                  ) : (
                    <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: { xs: '88px minmax(0, 1fr)', sm: '120px minmax(0, 1fr)' }, columnGap: 2, rowGap: 1.25 }}>
                      {cols.slice(n).map((c) => {
                        const t = text(c, row[c.id]);
                        return [
                          <Typography key={`${c.id}-k`} component="dt" fontSize={13.5} color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{c.name}</Typography>,
                          <Typography key={`${c.id}-v`} component="dd" fontSize={14} sx={{ m: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }} color={t ? 'text.primary' : 'text.disabled'}>{t || '—'}</Typography>,
                        ];
                      })}
                      {cols.length <= n && <Typography fontSize={13} color="text.disabled" sx={{ gridColumn: '1 / -1' }}>沒有其他欄位</Typography>}
                    </Box>
                  )}
                </Box>
              </Collapse>
            </Box>
          );
        })}
      </Box>
      </Box>
    </Box>
  );
}
