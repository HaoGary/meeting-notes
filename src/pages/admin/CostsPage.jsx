// 系統設定 › 平台費用管理（僅系統管理員；後端 RLS 與 RPC 也會驗證）
// 版面：資料來源 → 費用總覽 → 篩選 → 圖表 → 費用明細
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, IconButton, ListItemIcon, Menu, MenuItem, Paper, Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import Add from '@mui/icons-material/Add';
import SyncOutlined from '@mui/icons-material/SyncOutlined';
import MoreVert from '@mui/icons-material/MoreVert';
import MoreHoriz from '@mui/icons-material/MoreHoriz';
import CurrencyExchangeOutlined from '@mui/icons-material/CurrencyExchangeOutlined';
import SettingsOutlined from '@mui/icons-material/SettingsOutlined';
import UploadFileOutlined from '@mui/icons-material/UploadFileOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import LockOutlined from '@mui/icons-material/LockOutlined';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import PageHeader from '../../components/common/PageHeader';
import TablePager, { usePaged } from '../../components/common/TablePager';
import { AppDialog, useToast } from '../../components/common/ui';
import { DateInput } from '../../components/common/pickers';
import { useDevice } from '../../hooks/useDevice';
import { BarTrend, Donut, HBars, Legend, TREND_LEGEND, useTrendData } from '../../features/costs/Charts';
import { RatesDialog, RecordDialog, ServicesDialog, ImportDialog } from '../../features/costs/Dialogs';
import { CATEGORIES, CATEGORY, SOURCE, STATUS, SYNC_SOURCE, addDays, fmtTime, isoDate, money, num, twd } from '../../features/costs/constants';

const today = () => isoDate();
const monthStart = (d = today()) => `${d.slice(0, 8)}01`;
const PRESETS = [
  ['month', '本月', () => [monthStart(), today()]],
  ['30', '近 30 天', () => [addDays(today(), -29), today()]],
  ['90', '近 90 天', () => [addDays(today(), -89), today()]],
  ['year', '今年', () => [`${today().slice(0, 4)}-01-01`, today()]],
];

function StatusChip({ status }) {
  const est = status === 'estimated';
  return (
    <Tooltip title={STATUS[status].hint}>
      <Chip size="small" label={STATUS[status].label} variant="outlined"
        sx={{ height: 22, fontSize: 12, fontWeight: 600, borderStyle: est ? 'dashed' : 'solid', borderColor: est ? '#d97706' : '#059669', color: est ? '#b45309' : '#047857', bgcolor: est ? '#fffbeb' : '#ecfdf5' }} />
    </Tooltip>
  );
}

function Kpi({ label, value, sub, estimated, loading, hint }) {
  return (
    <Paper variant="outlined" sx={{ borderRadius: 1.5, p: 2, minWidth: 0 }}>
      <Stack direction="row" alignItems="center" gap={0.75}>
        <Typography fontSize={13} color="text.secondary" sx={{ minWidth: 0 }}>{label}</Typography>
        {estimated && <Chip size="small" label="估算" sx={{ height: 18, fontSize: 11, fontWeight: 600, bgcolor: '#fffbeb', color: '#b45309' }} />}
        {hint && <Tooltip title={hint}><InfoOutlined sx={{ fontSize: 15, color: 'text.disabled' }} /></Tooltip>}
      </Stack>
      {loading ? <Skeleton width="70%" height={36} /> : <Typography fontSize={{ xs: 20, sm: 24 }} fontWeight={700} sx={{ mt: 0.5, fontVariantNumeric: 'tabular-nums' }} noWrap>{value}</Typography>}
      <Typography fontSize={12} color="text.disabled" mt={0.25} noWrap>{loading ? ' ' : sub}</Typography>
    </Paper>
  );
}

function ChartCard({ title, sub, action, children, legend }) {
  return (
    <Paper variant="outlined" sx={{ borderRadius: 1.5, p: { xs: 2, sm: 2.5 }, minWidth: 0 }}>
      <Stack direction="row" alignItems="flex-start" gap={1} mb={1.5}>
        <Box flex={1} minWidth={0}>
          <Typography fontWeight={650} fontSize={15}>{title}</Typography>
          {sub && <Typography fontSize={12} color="text.disabled">{sub}</Typography>}
        </Box>
        {action}
      </Stack>
      {legend && <Box mb={1}>{legend}</Box>}
      {children}
    </Paper>
  );
}
const EmptyChart = ({ text = '這段期間沒有費用資料' }) => <Typography fontSize={13} color="text.disabled" sx={{ py: 6, textAlign: 'center' }}>{text}</Typography>;

export default function CostsPage({ api }) {
  const toast = useToast();
  const { isMobile } = useDevice();
  const [overview, setOverview] = useState(null);
  const [rows, setRows] = useState(null); // 涵蓋篩選區間與近 12 個月的資料
  const [services, setServices] = useState([]);
  const [models, setModels] = useState([]);
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [range, setRange] = useState(() => PRESETS[0][2]());
  const [preset, setPreset] = useState('month');
  const [category, setCategory] = useState('');
  const [model, setModel] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [rpp, setRpp] = useState(20);
  const [dialog, setDialog] = useState(null); // { type, record }
  const [menu, setMenu] = useState(null);
  const [rowMenu, setRowMenu] = useState(null);
  const [from, to] = range;
  const yearFrom = useMemo(() => { const d = new Date(); d.setMonth(d.getMonth() - 11, 1); return isoDate(d); }, []);
  const fetchFrom = from < yearFrom ? from : yearFrom;
  const fetchTo = to > today() ? to : today();

  const loadOverview = useCallback(() => api.costs.overview().then(setOverview), [api]);
  const loadRows = useCallback(() => api.costs.list({ from: fetchFrom, to: fetchTo, category, model, status }).then(setRows), [api, fetchFrom, fetchTo, category, model, status]);
  const loadMeta = useCallback(() => Promise.all([api.costs.services().then(setServices), api.costs.models().then(setModels)]), [api]);
  const fail = (e) => setError(e.status === 403 ? '只有系統管理員可以查看平台費用。' : e.message || '讀取費用資料失敗');

  // 進入頁面先同步自動計算的費用（Recraft），再讀取總覽
  useEffect(() => {
    let alive = true;
    (async () => {
      try { await api.costs.sync(); } catch (e) { if (e.status === 403) { fail(e); return; } }
      if (!alive) return;
      Promise.all([loadOverview(), loadMeta()]).catch(fail);
    })();
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setRows(null); loadRows().catch(fail); setPage(0); }, [loadRows]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshAll = () => Promise.all([loadOverview(), loadRows(), loadMeta()]).catch(fail);
  const sync = async () => {
    setSyncing(true);
    try { const r = await api.costs.sync(); toast(`已重新同步，更新 ${r.records} 筆自動計算的費用`); await refreshAll(); } catch (e) { toast(e.message, 'error'); } finally { setSyncing(false); }
  };
  const remove = async (r) => {
    try { await api.costs.deleteRecord(r.id); toast('已刪除費用'); setDialog(null); refreshAll(); } catch (e) { toast(e.message, 'error'); }
  };

  const inRange = useMemo(() => (rows || []).filter((r) => r.date >= from && r.date <= to), [rows, from, to]);
  const daily = useTrendData(inRange, { from, to, mode: 'day' });
  const monthly = useTrendData(rows || [], { from: yearFrom, to: today(), mode: 'month' });
  const byCategory = useMemo(() => CATEGORIES.map((c) => ({ key: c.key, label: c.label, color: c.color, value: inRange.filter((r) => r.category === c.key).reduce((a, r) => a + (r.amountTwd || 0), 0) })).filter((c) => c.value > 0), [inRange]);
  const byModel = useMemo(() => {
    const m = new Map();
    for (const r of inRange) {
      if (!r.model || (r.category !== 'ai_model' && r.category !== 'agents')) continue;
      const x = m.get(r.model) || { key: r.model, label: r.model, value: 0, estimated: 0, tokens: 0 };
      x.value += r.amountTwd || 0; if (r.status === 'estimated') x.estimated += r.amountTwd || 0; x.tokens += r.tokens || 0;
      m.set(r.model, x);
    }
    return [...m.values()].sort((a, b) => b.value - a.value).slice(0, 8).map((x) => ({ ...x, sub: x.tokens ? `${(x.tokens / 1e6).toFixed(1)}M tokens` : null }));
  }, [inRange]);
  const totals = useMemo(() => inRange.reduce((a, r) => { a.all += r.amountTwd || 0; if (r.status === 'estimated') a.est += r.amountTwd || 0; if (r.amountTwd == null) a.noRate += 1; return a; }, { all: 0, est: 0, noRate: 0 }), [inRange]);
  const { pageRows, page: curPage } = usePaged(inRange, page, rpp);
  const filtered = category || model || status || preset !== 'month';

  if (error) {
    return (
      <Box sx={{ flex: 1, overflow: 'auto' }}>
        <PageHeader crumbs={[{ label: '系統設定' }, { label: '平台費用管理' }]} title="平台費用管理" />
        <Box sx={{ px: { xs: 1.5, sm: 2, md: 3 } }}><Alert severity="error" icon={<LockOutlined />}>{error}</Alert></Box>
      </Box>
    );
  }
  const o = overview;
  const lastSync = o?.sources?.find((s) => s.source === 'recraft_vectorize');
  const mom = o && o.lastMonth.total > 0 ? (o.forecast.total - o.lastMonth.total) / o.lastMonth.total : null;
  const actions = (
    <>
      <Button variant="outlined" startIcon={syncing ? <CircularProgress size={16} /> : <SyncOutlined />} onClick={sync} disabled={syncing} sx={{ display: { xs: 'none', sm: 'inline-flex' } }}>重新同步</Button>
      <Tooltip title="匯率、服務、匯入"><IconButton onClick={(e) => setMenu(e.currentTarget)} aria-label="更多設定" sx={{ border: 1, borderColor: 'divider', borderRadius: 2 }}><MoreHoriz /></IconButton></Tooltip>
      <Button variant="contained" startIcon={<Add />} onClick={() => setDialog({ type: 'record' })}>新增費用</Button>
    </>
  );

  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={[{ label: '系統設定' }, { label: '平台費用管理' }]} title="平台費用管理"
        subtitle={isMobile ? undefined : '統計與追蹤平台各項服務及 API 費用。金額統一換算為新台幣；標示「估算」的金額依使用量推算，不是帳單金額。'} actions={actions} />
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <MenuItem sx={{ display: { sm: 'none' } }} onClick={() => { setMenu(null); sync(); }}><ListItemIcon><SyncOutlined fontSize="small" /></ListItemIcon>重新同步</MenuItem>
        <MenuItem onClick={() => { setMenu(null); setDialog({ type: 'rates' }); }}><ListItemIcon><CurrencyExchangeOutlined fontSize="small" /></ListItemIcon>匯率設定</MenuItem>
        <MenuItem onClick={() => { setMenu(null); setDialog({ type: 'services' }); }}><ListItemIcon><SettingsOutlined fontSize="small" /></ListItemIcon>服務設定</MenuItem>
        <MenuItem onClick={() => { setMenu(null); setDialog({ type: 'import' }); }}><ListItemIcon><UploadFileOutlined fontSize="small" /></ListItemIcon>匯入 CSV</MenuItem>
      </Menu>

      <Stack gap={{ xs: 2, sm: 2.5 }} sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12 }}>
        {/* 資料來源與更新時間 */}
        <Paper variant="outlined" sx={{ borderRadius: 1.5, px: 2, py: 1.25 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} gap={{ xs: 0.75, md: 3 }} sx={{ fontSize: 12.5, color: 'text.secondary' }}>
            <Typography fontSize={12.5} fontWeight={600} color="text.primary" sx={{ flex: 'none' }}>資料來源</Typography>
            <Box>{SYNC_SOURCE.recraft_vectorize}：自動估算・更新於 {o ? fmtTime(lastSync?.ranAt) : '…'}</Box>
            <Box>手動登錄／CSV 匯入：最後更新 {o ? fmtTime(o.manualUpdatedAt) : '…'}</Box>
            <Box>匯率：依使用日期換算為新台幣（可於「匯率設定」維護）</Box>
            {isMobile && <Box sx={{ color: '#b45309' }}>標示「估算」的金額依使用量推算，不是帳單金額。</Box>}
          </Stack>
        </Paper>
        {o?.missingRates > 0 && <Alert severity="warning">有 {o.missingRates} 筆費用找不到對應匯率，未計入新台幣金額。請到「匯率設定」補上該幣別的匯率。</Alert>}

        {/* 費用總覽 */}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, 1fr)', lg: 'repeat(5, 1fr)' }, gap: { xs: 1.5, sm: 2 } }} aria-label="費用總覽">
          <Kpi loading={!o} label="本月累計花費" value={twd(o?.month.total)} sub={o && `其中估算 ${twd(o.month.estimated)}`} />
          <Kpi loading={!o} label="今日花費" value={twd(o?.today.total)} sub={o && `其中估算 ${twd(o.today.estimated)}`} />
          <Kpi loading={!o} label="上月花費" value={twd(o?.lastMonth.total)} sub={o && `其中估算 ${twd(o.lastMonth.estimated)}`} />
          <Kpi loading={!o} label="預估本月總花費" estimated value={twd(o?.forecast.total)} hint="已發生費用 + 按量計費服務的日平均 × 本月剩餘天數 + 尚未入帳的月費（以上月金額估算）"
            sub={o && (mom == null ? '依本月日平均推算' : `較上月 ${mom >= 0 ? '+' : ''}${Math.round(mom * 100)}%`)} />
          <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
            <Kpi loading={!o} label="累計總花費" value={twd(o?.allTime.total)} sub={o && `其中估算 ${twd(o.allTime.estimated)}`} />
          </Box>
        </Box>

        {/* 篩選 */}
        <Paper variant="outlined" sx={{ borderRadius: 1.5, p: 1.5 }}>
          <Stack direction="row" flexWrap="wrap" gap={1.25} alignItems="center">
            <ToggleButtonGroup exclusive size="small" value={preset} onChange={(_, v) => { if (!v) return; setPreset(v); setRange(PRESETS.find((p) => p[0] === v)[2]()); }} aria-label="快速期間"
              sx={{ '& .MuiToggleButton-root': { px: 1.5, fontSize: 13, height: 40 } }}>
              {PRESETS.map(([k, l]) => <ToggleButton key={k} value={k}>{l}</ToggleButton>)}
            </ToggleButtonGroup>
            <Stack direction="row" alignItems="center" gap={0.75} sx={{ width: { xs: '100%', md: 'auto' } }}>
              <Box sx={{ flex: 1, width: { md: 158 } }}><DateInput value={from} onChange={(d) => { setPreset(''); setRange([d, d > to ? d : to]); }} /></Box>
              <Typography color="text.disabled">–</Typography>
              <Box sx={{ flex: 1, width: { md: 158 } }}><DateInput value={to} onChange={(d) => { setPreset(''); setRange([d < from ? d : from, d]); }} /></Box>
            </Stack>
            <TextField select value={category} onChange={(e) => setCategory(e.target.value)} sx={{ width: { xs: 'calc(50% - 5px)', md: 168 } }} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '服務類型' } } }}>
              <MenuItem value="">所有服務類型</MenuItem>
              {CATEGORIES.map((c) => <MenuItem key={c.key} value={c.key}>{c.label}</MenuItem>)}
            </TextField>
            <TextField select value={model} onChange={(e) => setModel(e.target.value)} sx={{ width: { xs: 'calc(50% - 5px)', md: 156 } }} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': 'AI 模型' } } }}>
              <MenuItem value="">所有模型／API</MenuItem>
              {models.map((m) => <MenuItem key={m} value={m}>{m}</MenuItem>)}
            </TextField>
            <TextField select value={status} onChange={(e) => setStatus(e.target.value)} sx={{ width: { xs: 'calc(50% - 5px)', md: 130 } }} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '使用狀態' } } }}>
              <MenuItem value="">實際＋估算</MenuItem>
              <MenuItem value="actual">只看實際</MenuItem>
              <MenuItem value="estimated">只看估算</MenuItem>
            </TextField>
            {filtered && <Button color="inherit" sx={{ color: 'text.secondary' }} onClick={() => { setCategory(''); setModel(''); setStatus(''); setPreset('month'); setRange(PRESETS[0][2]()); }}>清除篩選</Button>}
          </Stack>
        </Paper>

        {/* 圖表 */}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 3fr) minmax(0, 2fr)' }, gap: { xs: 2, sm: 2.5 } }}>
          <ChartCard title="每日費用趨勢" sub={`${from} – ${to}・合計 ${twd(totals.all)}（估算 ${twd(totals.est)}）`} legend={<Legend items={TREND_LEGEND} />}>
            {!rows ? <Skeleton variant="rounded" height={220} /> : inRange.length ? <BarTrend data={daily} /> : <EmptyChart />}
          </ChartCard>
          <ChartCard title="各服務費用占比" sub="依費用分類，篩選期間內">
            {!rows ? <Skeleton variant="rounded" height={180} /> : totals.all > 0 ? <Donut items={byCategory} /> : <EmptyChart />}
          </ChartCard>
          <ChartCard title="每月費用趨勢" sub="近 12 個月（套用服務類型、模型、狀態篩選）" legend={<Legend items={TREND_LEGEND} />}>
            {!rows ? <Skeleton variant="rounded" height={220} /> : <BarTrend data={monthly} />}
          </ChartCard>
          <ChartCard title="各 AI 模型費用比較" sub="AI 模型 API 與 Agents，篩選期間內">
            {!rows ? <Skeleton variant="rounded" height={180} /> : byModel.length ? <HBars items={byModel} /> : <EmptyChart text="這段期間沒有 AI 模型費用" />}
          </ChartCard>
        </Box>

        {/* 費用明細 */}
        <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} gap={0.5} sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider' }}>
            <Typography fontWeight={650} fontSize={15} flex={1}>費用明細</Typography>
            <Typography fontSize={12.5} color="text.secondary">{inRange.length.toLocaleString()} 筆・合計 {twd(totals.all)}・其中估算 {twd(totals.est)}{totals.noRate ? `・${totals.noRate} 筆缺匯率` : ''}</Typography>
          </Stack>
          {isMobile ? (
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
              {!rows && [0, 1, 2].map((i) => <Box component="li" key={i} sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}><Skeleton width="60%" /><Skeleton width="80%" /></Box>)}
              {pageRows.map((r) => (
                <Box component="li" key={r.id} sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                  <Stack direction="row" alignItems="flex-start" gap={1}>
                    <Box flex={1} minWidth={0}>
                      <Stack direction="row" alignItems="center" gap={0.75}><Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: CATEGORY[r.category]?.color }} /><Typography fontWeight={600} fontSize={14} noWrap>{r.serviceName}</Typography><StatusChip status={r.status} /></Stack>
                      <Typography fontSize={12.5} color="text.secondary" noWrap>{r.date}・{r.item}{r.model ? `・${r.model}` : ''}</Typography>
                      <Typography fontSize={12} color="text.disabled">{r.count != null ? `${num(r.count)} 次` : ''}{r.tokens ? `・${num(r.tokens)} tokens` : ''}{r.unitCost != null ? `・單次 ${r.currency} ${money(r.unitCost, r.currency)}` : ''}</Typography>
                    </Box>
                    <Box textAlign="right">
                      <Typography fontWeight={700} fontSize={14} sx={{ fontVariantNumeric: 'tabular-nums' }}>{twd(r.amountTwd)}</Typography>
                      <Typography fontSize={11.5} color="text.disabled">{r.currency} {money(r.amount, r.currency)}</Typography>
                    </Box>
                    <Box sx={{ mr: -1 }}>{r.source === 'auto' ? <Tooltip title="系統自動計算，不可修改"><LockOutlined sx={{ fontSize: 16, color: 'text.disabled', m: 1.5 }} /></Tooltip> : <IconButton onClick={(e) => setRowMenu({ el: e.currentTarget, r })} aria-label={`${r.item} 更多操作`}><MoreVert fontSize="small" /></IconButton>}</Box>
                  </Stack>
                </Box>
              ))}
            </Box>
          ) : (
            <TableContainer>
              <Table sx={{ minWidth: 1080, '& th': { bgcolor: '#f9fafb', color: 'text.secondary', fontSize: 12, fontWeight: 600, lineHeight: '18px', py: '13px', whiteSpace: 'nowrap' }, '& td': { fontSize: 13.5, py: 1.25 } }}>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ width: 104 }}>使用日期</TableCell>
                    <TableCell>服務名稱</TableCell>
                    <TableCell>使用項目</TableCell>
                    <TableCell>使用模型／API</TableCell>
                    <TableCell align="right">使用次數</TableCell>
                    <TableCell align="right">Token</TableCell>
                    <TableCell align="right">單次費用</TableCell>
                    <TableCell align="right">累計費用</TableCell>
                    <TableCell>幣別</TableCell>
                    <TableCell align="right">換算 TWD</TableCell>
                    <TableCell>狀態</TableCell>
                    <TableCell>來源</TableCell>
                    <TableCell sx={{ width: 52 }} />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {!rows && [0, 1, 2, 3].map((i) => <TableRow key={i}>{Array.from({ length: 13 }).map((_, j) => <TableCell key={j}><Skeleton /></TableCell>)}</TableRow>)}
                  {pageRows.map((r) => (
                    <TableRow key={r.id} hover sx={{ '&:last-child td': { borderBottom: 0 } }}>
                      <TableCell sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{r.date}</TableCell>
                      <TableCell>
                        <Stack direction="row" alignItems="center" gap={1}><Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: CATEGORY[r.category]?.color, flex: 'none' }} /><Box><Typography fontSize={13.5} fontWeight={600} noWrap>{r.serviceName}</Typography><Typography fontSize={11.5} color="text.disabled" noWrap>{CATEGORY[r.category]?.label}</Typography></Box></Stack>
                      </TableCell>
                      <TableCell sx={{ maxWidth: 200 }}><Typography fontSize={13.5} noWrap title={r.note || r.item}>{r.item}</Typography></TableCell>
                      <TableCell sx={{ color: r.model ? 'text.primary' : 'text.disabled' }}>{r.model || '—'}</TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{num(r.count)}</TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', color: r.tokens ? 'text.primary' : 'text.disabled' }}>{r.tokens ? num(r.tokens) : '—'}</TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.unitCost != null ? money(r.unitCost, r.currency) : '—'}</TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{money(r.amount, r.currency)}</TableCell>
                      <TableCell>{r.currency}</TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {r.amountTwd == null ? <Tooltip title="找不到對應匯率"><Box component="span" sx={{ color: 'warning.main' }}>缺匯率</Box></Tooltip>
                          : <Tooltip title={r.currency === 'TWD' ? '' : `匯率 ${r.rate}`}><span>{twd(r.amountTwd)}</span></Tooltip>}
                      </TableCell>
                      <TableCell><StatusChip status={r.status} /></TableCell>
                      <TableCell><Tooltip title={`更新於 ${fmtTime(r.updatedAt)}${r.note ? `・${r.note}` : ''}`}><Typography fontSize={12.5} color="text.secondary" noWrap>{SOURCE[r.source]}</Typography></Tooltip></TableCell>
                      <TableCell align="right">
                        {r.source === 'auto'
                          ? <Tooltip title="系統自動計算，不可修改；要調整請改單價後重新同步"><LockOutlined sx={{ fontSize: 16, color: 'text.disabled', mr: 0.75 }} /></Tooltip>
                          : <IconButton size="small" onClick={(e) => setRowMenu({ el: e.currentTarget, r })} aria-label={`${r.item} 更多操作`}><MoreVert fontSize="small" /></IconButton>}
                      </TableCell>
                    </TableRow>
                  ))}
                  {rows && !inRange.length && <TableRow><TableCell colSpan={13} sx={{ py: 6, textAlign: 'center', color: 'text.disabled' }}>這段期間沒有符合條件的費用</TableCell></TableRow>}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {rows && inRange.length > 0 && <TablePager count={inRange.length} page={curPage} size={rpp} onPage={setPage} onSize={setRpp} sizes={[20, 50, 100]} />}
        </Paper>
      </Stack>

      <Menu anchorEl={rowMenu?.el} open={!!rowMenu} onClose={() => setRowMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <MenuItem onClick={() => { setDialog({ type: 'record', record: rowMenu.r }); setRowMenu(null); }}><ListItemIcon><EditOutlined fontSize="small" /></ListItemIcon>編輯</MenuItem>
        <MenuItem onClick={() => { setDialog({ type: 'delete', record: rowMenu.r }); setRowMenu(null); }} sx={{ color: 'error.main' }}><ListItemIcon><DeleteOutline fontSize="small" color="error" /></ListItemIcon>刪除</MenuItem>
      </Menu>
      <RecordDialog open={dialog?.type === 'record'} record={dialog?.record} services={services} api={api} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); refreshAll(); }} />
      <RatesDialog open={dialog?.type === 'rates'} api={api} onClose={() => setDialog(null)} onChanged={refreshAll} />
      <ServicesDialog open={dialog?.type === 'services'} api={api} services={services} onClose={() => setDialog(null)} onChanged={() => loadMeta()} />
      <ImportDialog open={dialog?.type === 'import'} api={api} services={services} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refreshAll(); }} />
      <AppDialog open={dialog?.type === 'delete'} title="刪除費用" onClose={() => setDialog(null)}
        actions={<><Button color="inherit" onClick={() => setDialog(null)}>取消</Button><Button variant="contained" color="error" onClick={() => remove(dialog.record)}>刪除</Button></>}>
        {dialog?.record && <Typography fontSize={14}>確定要刪除 {dialog.record.date}「{dialog.record.serviceName}・{dialog.record.item}」{dialog.record.currency} {money(dialog.record.amount, dialog.record.currency)}？刪除後無法復原。</Typography>}
      </AppDialog>
    </Box>
  );
}
