// 表單中心 › 表單資料 › 列表頁（需 forms.data_view）：表格呈現多筆資料，自訂顯示欄位與順序、搜尋、篩選、排序，點選進入表單頁
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Badge, Box, Button, Chip, InputAdornment, Paper, Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TableSortLabel, TextField, Tooltip, Typography,
} from '@mui/material';
import Add from '@mui/icons-material/Add';
import Search from '@mui/icons-material/Search';
import FilterListOutlined from '@mui/icons-material/FilterListOutlined';
import ViewColumnOutlined from '@mui/icons-material/ViewColumnOutlined';
import PageHeader from '../../components/common/PageHeader';
import TablePager from '../../components/common/TablePager';
import { useToast } from '../../components/common/ui';
import { useDevice } from '../../hooks/useDevice';
import { fieldItems } from '../../features/forms/schema';
import { NO_VALUE_OPS, defaultColumns, systemValue, valueText } from '../../features/forms/records';
import { fmtDateTime } from '../../features/forms/format';
import { FileList } from '../../features/forms/ValueView';
import { ColumnsDialog, FilterChip, FilterPopover, filterLabel, useColumnCatalog } from '../../features/forms/data/ListTools';
import { dataForbidden } from './FormDataHomePage';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import PageError from '../../components/common/PageError';

const sameView = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);

function Cell({ col, row, attrsById }) {
  if (col.system) {
    const v = systemValue(row, col.key);
    if (col.type === 'datetime') return <Typography fontSize={13.5} color="text.secondary" noWrap>{fmtDateTime(v)}</Typography>;
    if (col.type === 'version') return <Typography fontSize={13.5} color="text.secondary">{v ? `v${v}` : '—'}</Typography>;
    return <Typography fontSize={13.5} noWrap>{v || '—'}</Typography>;
  }
  const v = row.data?.[col.key];
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return <Typography component="span" fontSize={13.5} color="text.disabled">—</Typography>;
  if (col.type === 'image') return <FileList files={v} compact />;
  if (col.type === 'checkbox') {
    const opts = col.attr.config.options || [];
    return <Stack direction="row" gap={0.5} flexWrap="wrap">{v.map((x) => <Chip key={x} size="small" label={opts.find((o) => o.value === x)?.label ?? x} sx={{ height: 22, fontSize: 12 }} />)}</Stack>;
  }
  const text = valueText(col.attr, v, attrsById);
  const num = col.type === 'number' || col.type === 'currency';
  return <Typography fontSize={13.5} noWrap={!num} title={text} sx={{ fontVariantNumeric: num ? 'tabular-nums' : undefined, maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis' }}>{text}</Typography>;
}

export default function RecordListPage({ api, formId, onOpenRecord, onNew, onHome }) {
  const toast = useToast();
  const { isMobile } = useDevice();
  const [ctx, setCtx] = useState(null);
  const [error, setError] = useState('');
  const [view, setView] = useState(null); // { columns, sort, filters }
  const [saved, setSaved] = useState(null);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [appliedFilters, setAppliedFilters] = useState(null); // 篩選條件停止輸入 0.3 秒後才查詢
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(20);
  const [data, setData] = useState(null); // { rows, total }
  const [colsOpen, setColsOpen] = useState(false);
  const [filterEl, setFilterEl] = useState(null);
  const reqId = useRef(0);

  useEffect(() => {
    api.forms.records.context(formId).then((c) => {
      setCtx(c);
      const base = { columns: defaultColumns(c.schema, Object.fromEntries(c.attributes.map((a) => [a.id, a]))), sort: { key: '_createdAt', dir: 'desc' }, filters: [] };
      const v = { ...base, ...(c.view || {}) };
      setView(v); setSaved(v); setAppliedFilters(v.filters);
    }).catch((e) => setError(e.status === 404 ? '找不到這張表單，可能已被刪除。' : e.code === 'NOT_PUBLISHED' ? '這張表單尚未發布，還沒有資料頁。' : dataForbidden(e)));
  }, [api, formId]);
  useEffect(() => { const t = setTimeout(() => { setQuery(q); setPage(0); }, 300); return () => clearTimeout(t); }, [q]);
  const filters = view?.filters;
  useEffect(() => { if (!filters) return undefined; const t = setTimeout(() => setAppliedFilters(filters), 300); return () => clearTimeout(t); }, [filters]);

  const attrsById = useMemo(() => Object.fromEntries((ctx?.attributes || []).map((a) => [a.id, a])), [ctx]);
  const layoutIds = useMemo(() => (ctx ? fieldItems(ctx.schema).map((it) => it.attributeId) : []), [ctx]);
  const catalog = useColumnCatalog(ctx, layoutIds);
  const byKey = useMemo(() => Object.fromEntries(catalog.map((c) => [c.key, c])), [catalog]);
  const columns = (view?.columns || []).map((k) => byKey[k]).filter(Boolean);
  const defaults = useMemo(() => (ctx ? defaultColumns(ctx.schema, attrsById) : []), [ctx, attrsById]);

  const load = useCallback(() => {
    if (!view || !appliedFilters) return;
    const id = ++reqId.current;
    setData((d) => (d ? { ...d, loading: true } : d));
    api.forms.records.list(formId, { q: query, filters: appliedFilters || [], sort: view.sort, page, size })
      .then((r) => { if (id === reqId.current) setData(r); })
      .catch((e) => { if (id === reqId.current) toast(e.message, 'error'); });
  }, [api, formId, query, view?.sort, appliedFilters, page, size, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  const patchView = (patch) => { setView((v) => ({ ...v, ...patch })); setPage(0); };
  const toggleSort = (key) => patchView({ sort: view.sort?.key === key ? { key, dir: view.sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' } });
  const saveView = async (asDefault) => {
    try { await api.forms.records.saveView(formId, view, { asDefault }); setSaved(view); toast(asDefault ? '已設為所有人的預設檢視' : '已儲存為我的檢視'); }
    catch (e) { toast(e.message, 'error'); }
  };

  const crumbs = [{ label: '表單中心' }, { label: '表單資料', onClick: onHome }, { label: ctx?.form.name || '…' }];
  if (error) return <PageError crumbs={crumbs} title="表單資料" message={error} />;
  const inactive = ctx?.form.status === 'inactive';
  const validFilters = (view?.filters || []).filter((f) => byKey[f.key] && (NO_VALUE_OPS.includes(f.op) || !(f.value == null || f.value === '' || (Array.isArray(f.value) && !f.value.length))));
  const viewChanged = view && saved && !sameView(view, saved);
  const newBtn = ctx?.canEdit && (
    <Tooltip title={inactive ? '表單已停用，不能新增資料' : ''}>
      <span><Button variant="contained" startIcon={<Add />} onClick={onNew} disabled={inactive} fullWidth={isMobile}>新增資料</Button></span>
    </Tooltip>
  );

  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={crumbs} title={ctx?.form.name || ' '} subtitle={ctx?.form.description} actions={!isMobile && newBtn} />
      <Stack gap={1.5} sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12 }}>
        {inactive && <Alert severity="warning">這張表單已停用：不能新增資料，既有資料仍可檢視{ctx.canEdit ? '與修改' : ''}。</Alert>}
        <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
          <Stack direction="row" flexWrap="wrap" gap={1} alignItems="center" sx={{ p: 1.5 }}>
            <TextField placeholder="搜尋所有欄位" value={q} onChange={(e) => setQ(e.target.value)} sx={{ flex: { xs: '1 1 100%', sm: '0 1 320px' } }}
              slotProps={{ input: { startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }, htmlInput: { 'aria-label': '搜尋資料' } }} />
            <Button variant="outlined" color="inherit" onClick={(e) => setFilterEl(e.currentTarget)} sx={{ borderColor: 'divider', color: 'text.secondary', height: 40 }}
              startIcon={<Badge color="primary" badgeContent={validFilters.length} invisible={!validFilters.length}><FilterListOutlined fontSize="small" /></Badge>}>篩選</Button>
            <Button variant="outlined" color="inherit" onClick={() => setColsOpen(true)} sx={{ borderColor: 'divider', color: 'text.secondary', height: 40 }} startIcon={<ViewColumnOutlined fontSize="small" />}>顯示欄位</Button>
            {isMobile && newBtn && <Box sx={{ flex: '1 1 100%' }}>{newBtn}</Box>}
          </Stack>
          {(validFilters.length > 0 || viewChanged) && (
            <Stack direction="row" flexWrap="wrap" gap={0.75} alignItems="center" sx={{ px: 1.5, pb: 1.5, mt: -0.5 }}>
              {validFilters.map((f) => <FilterChip key={`${f.key}-${view.filters.indexOf(f)}`} label={filterLabel(f, byKey)} onDelete={() => patchView({ filters: view.filters.filter((x) => x !== f) })} />)}
              {viewChanged && (
                <Stack direction="row" gap={0.5} alignItems="center" sx={{ ml: 'auto' }}>
                  <Typography fontSize={12.5} color="text.secondary" sx={{ mr: 0.5 }}>檢視已變更</Typography>
                  <Button size="small" color="inherit" onClick={() => { setView(saved); setPage(0); }}>還原</Button>
                  <Button size="small" onClick={() => saveView(false)}>儲存為我的檢視</Button>
                  {ctx.canDesign && <Button size="small" onClick={() => saveView(true)}>設為所有人的預設</Button>}
                </Stack>
              )}
            </Stack>
          )}

          {isMobile ? (
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, borderTop: 1, borderColor: 'divider' }}>
              {!data && [0, 1, 2].map((i) => <Box component="li" key={i} sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}><Skeleton width="50%" /><Skeleton width="80%" /></Box>)}
              {data?.rows.map((r) => (
                <Box component="li" key={r.id} role="button" tabIndex={0} onClick={() => onOpenRecord(r.id)} onKeyDown={(e) => { if (e.key === 'Enter') onOpenRecord(r.id); }}
                  sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider', cursor: 'pointer', '&:last-child': { borderBottom: 0 }, '&:active': { bgcolor: '#f5f6f8' } }}>
                  {columns[0] && <Box sx={{ fontWeight: 600, '& p': { fontWeight: 600, fontSize: 15 } }}><Cell col={columns[0]} row={r} attrsById={attrsById} /></Box>}
                  <Box sx={{ display: 'grid', gridTemplateColumns: '84px 1fr', columnGap: 1.5, rowGap: 0.5, mt: 0.75 }}>
                    {columns.slice(1, 5).map((c) => [
                      <Typography key={`${c.key}l`} fontSize={12.5} color="text.disabled" noWrap>{c.label}</Typography>,
                      <Box key={c.key} minWidth={0}><Cell col={c} row={r} attrsById={attrsById} /></Box>,
                    ])}
                  </Box>
                </Box>
              ))}
            </Box>
          ) : (
            <TableContainer sx={{ opacity: data?.loading ? 0.6 : 1, transition: 'opacity .15s' }}>
              <Table sx={{ minWidth: Math.max(640, columns.length * 150), '& th': tableHeadCellSx, '& td': { py: 1.25, verticalAlign: 'top' } }}>
                <TableHead>
                  <TableRow>
                    {columns.map((c) => (
                      <TableCell key={c.key} align={c.type === 'number' || c.type === 'currency' ? 'right' : 'left'} sortDirection={view.sort?.key === c.key ? view.sort.dir : false}>
                        {c.type === 'description' ? c.label : (
                          <TableSortLabel active={view.sort?.key === c.key} direction={view.sort?.key === c.key ? view.sort.dir : 'asc'} onClick={() => toggleSort(c.key)}>{c.label}</TableSortLabel>
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {!data && [0, 1, 2, 3].map((i) => <TableRow key={i}>{columns.map((c) => <TableCell key={c.key}><Skeleton /></TableCell>)}</TableRow>)}
                  {data?.rows.map((r) => (
                    <TableRow key={r.id} hover tabIndex={0} onClick={() => onOpenRecord(r.id)} onKeyDown={(e) => { if (e.key === 'Enter') onOpenRecord(r.id); }} aria-label="開啟資料"
                      sx={{ cursor: 'pointer', '&:last-child td': { borderBottom: 0 }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
                      {columns.map((c) => <TableCell key={c.key} align={c.type === 'number' || c.type === 'currency' ? 'right' : 'left'}><Cell col={c} row={r} attrsById={attrsById} /></TableCell>)}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {data && !data.rows.length && (
            <Box sx={{ py: 6, textAlign: 'center', borderTop: isMobile ? 0 : 1, borderColor: 'divider' }}>
              <Typography color="text.disabled">{query || validFilters.length ? '沒有符合條件的資料' : '還沒有資料'}</Typography>
              {!query && !validFilters.length && ctx?.canEdit && !inactive && <Button startIcon={<Add />} onClick={onNew} sx={{ mt: 1 }}>新增第一筆資料</Button>}
            </Box>
          )}
          {data && data.total > 0 && <TablePager count={data.total} page={page} size={size} onPage={setPage} onSize={(n) => { setSize(n); setPage(0); }} sizes={[20, 50, 100]} />}
        </Paper>
      </Stack>

      <ColumnsDialog open={colsOpen} catalog={catalog} columns={view?.columns || []} defaultColumns={defaults} onClose={() => setColsOpen(false)}
        onApply={(cols) => { patchView({ columns: cols }); setColsOpen(false); }} />
      <FilterPopover anchorEl={filterEl} onClose={() => setFilterEl(null)} catalog={catalog} filters={view?.filters || []} onChange={(filters) => patchView({ filters })} />
    </Box>
  );
}
