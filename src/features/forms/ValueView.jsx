// 欄位值的唯讀顯示（資料檢視頁與列表）
import { Box, Chip, Link, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import InsertDriveFileOutlined from '@mui/icons-material/InsertDriveFileOutlined';
import { isEmptyValue } from './conditions';
import { valueText } from './records';
import { fmtBytes } from './format';
import SubtableRows, { shouldCollapse } from './SubtableRows';
import { useDevice } from '../../hooks/useDevice';

const Empty = () => <Typography component="span" fontSize={14} color="text.disabled">—</Typography>;

export function FileList({ files, compact }) {
  const images = files.filter((f) => f.type?.startsWith('image/'));
  const others = files.filter((f) => !f.type?.startsWith('image/'));
  return (
    <Stack gap={1}>
      {images.length > 0 && (
        <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${compact ? 40 : 96}px, 1fr))`, gap: 1, maxWidth: compact ? 140 : undefined }}>
          {images.map((f, i) => (
            <Link key={i} href={f.url || undefined} target="_blank" rel="noopener" download={f.name} title={f.name}
              sx={{ display: 'block', aspectRatio: '1', borderRadius: 1, overflow: 'hidden', border: 1, borderColor: 'divider', bgcolor: '#f3f4f6' }}>
              {f.url && <Box component="img" src={f.url} alt={f.name} sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
            </Link>
          ))}
        </Box>
      )}
      {others.map((f, i) => (
        <Stack key={i} direction="row" alignItems="center" gap={1} sx={{ border: compact ? 0 : 1, borderColor: 'divider', borderRadius: 1, px: compact ? 0 : 1.25, py: compact ? 0 : 0.75, maxWidth: 480 }}>
          <InsertDriveFileOutlined sx={{ fontSize: 18, color: 'text.secondary' }} />
          {f.url ? <Link href={f.url} download={f.name} underline="hover" fontSize={14} noWrap sx={{ flex: 1, minWidth: 0 }}>{f.name}</Link> : <Typography fontSize={14} noWrap flex={1}>{f.name}</Typography>}
          {!compact && <Typography fontSize={12} color="text.disabled">{fmtBytes(f.size || 0)}</Typography>}
        </Stack>
      ))}
    </Stack>
  );
}

export default function ValueView({ attr, value, attrsById }) {
  if (!attr) return <Empty />;
  if (isEmptyValue(value)) return <Empty />;
  const label = (x) => (attr.config.options || []).find((o) => o.value === x)?.label ?? x;
  switch (attr.type) {
    case 'textarea': return <Typography fontSize={14} sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{value}</Typography>;
    case 'radio': case 'select': return <Typography fontSize={14}>{label(value)}</Typography>;
    case 'checkbox': return <Stack direction="row" flexWrap="wrap" gap={0.75}>{value.map((x) => <Chip key={x} size="small" label={label(x)} sx={{ height: 24 }} />)}</Stack>;
    case 'file': case 'image': return <FileList files={value} />;
    case 'subtable': return <SubtableView attr={attr} value={value} attrsById={attrsById} />;
    default: return <Typography fontSize={14} sx={{ wordBreak: 'break-word' }}>{valueText(attr, value, attrsById)}</Typography>;
  }
}

// 子表格：欄位少用表格；欄位多或手機版改為收合列
function SubtableView({ attr, value, attrsById }) {
  const { isMobile } = useDevice();
  const cols = (attr.config.columns || []).map((c) => attrsById[c.attributeId]).filter(Boolean);
  if (shouldCollapse(cols, isMobile)) return <SubtableRows cols={cols} rows={value} attrsById={attrsById} isNarrow={isMobile} label={attr.name} />;
  return (
        <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, overflowX: 'auto' }}>
          <Table size="small" sx={{ minWidth: cols.length * 120 + 40, '& th': { bgcolor: '#f9fafb', fontSize: 12, fontWeight: 600, color: 'text.secondary', whiteSpace: 'nowrap' }, '& td': { fontSize: 13.5 }, '& tr:last-child td': { borderBottom: 0 } }}>
            <TableHead><TableRow><TableCell sx={{ width: 36 }}>#</TableCell>{cols.map((c) => <TableCell key={c.id}>{c.name}</TableCell>)}</TableRow></TableHead>
            <TableBody>
              {value.map((row, i) => (
                <TableRow key={i}>
                  <TableCell sx={{ color: 'text.disabled' }}>{i + 1}</TableCell>
                  {cols.map((c) => <TableCell key={c.id}>{valueText(c, row[c.id], attrsById) || <Box component="span" sx={{ color: 'text.disabled' }}>—</Box>}</TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
  );
}
