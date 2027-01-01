// 系統設定 › 平台費用管理（僅系統管理員；後端 RLS 與 RPC 也會驗證）
// 版面：資料來源 → 費用總覽 → 篩選 → 圖表 → 費用明細
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Collapse, IconButton, ListItemIcon, Menu, MenuItem, Paper, Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import Add from '@mui/icons-material/Add';
import ExpandMore from '@mui/icons-material/ExpandMore';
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
import VerifiedUserOutlined from '@mui/icons-material/VerifiedUserOutlined';
import PageHeader from '../../components/common/PageHeader';
import TablePager, { DEFAULT_PAGE_SIZE, usePaged } from '../../components/common/TablePager';
import { ConfirmDialog, loadErrorMessage, useToast, outlinedIconSx } from '../../components/common/ui';
import { DateRangeInput } from '../../components/common/pickers';
import { useDevice } from '../../hooks/useDevice';
import { BarTrend, Donut, HBars, useTrendData } from '../../features/costs/Charts';
import ApiStatusPanel from '../../features/costs/ApiStatusPanel';
import { RatesDialog, RecordDialog, ServicesDialog, ImportDialog, HiggsfieldTestDialog } from '../../features/costs/Dialogs';
import { CATEGORIES, CATEGORY, SOURCE, addDays, fmtTime, isoDate, money, num, twd } from '../../features/costs/constants';
import { tableHeadCellSx } from '../../components/common/tableStyles';

const today = () => isoDate();
const monthStart = (d = today()) => `${d.slice(0, 8)}01`;
const PRESETS = [
  ['month', '本月', () => [monthStart(), today()]],
  ['30', '近 30 天', () => [addDays(today(), -29), today()]],
  ['90', '近 90 天', () => [addDays(today(), -89), today()]],
  ['year', '今年', () => [`${today().slice(0, 4)}-01-01`, today()]],
];

// 費用明細的展開內容：次數、Token、單次費用、原幣金額、匯率、備註、更新時間
const twdNum = (n) => Number(n || 0).toLocaleString('zh-TW', { maximumFractionDigits: 2 });
function RecordDetail({ r, compact }) {
  const items = [
    ['使用次數', r.count != null ? num(r.count) : null], ['Token', r.tokens ? num(r.tokens) : null],
    ['單次費用', r.unitCost != null ? `${r.currency} ${money(r.unitCost, r.currency)}` : null],
    ['原幣金額', `${r.currency} ${money(r.amount, r.currency)}`], ['匯率', r.currency !== 'TWD' && r.rate ? String(r.rate) : null],
    ['來源', compact ? SOURCE[r.source] : null], ['備註', r.note || null], ['更新時間', fmtTime(r.updatedAt)],
  ].filter(([, v]) => v);
  return (
    <Box component="dl" sx={{ m: 0, py: 1.5, pl: compact ? 0 : 6, display: 'grid', gridTemplateColumns: compact ? '72px minmax(0, 1fr)' : { sm: '88px minmax(0, 1fr)', lg: 'repeat(2, 88px minmax(0, 1fr))' }, columnGap: 2, rowGap: 0.75 }}>
      {items.flatMap(([k, v]) => [
        <Typography key={`${k}-k`} component="dt" fontSize={12.5} color="text.secondary">{k}</Typography>,
        <Typography key={`${k}-v`} component="dd" fontSize={13} sx={{ m: 0, overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' }}>{v}</Typography>,
      ])}
    </Box>
  );
}

function Kpi({ label, value, sub, loading, hint }) {
  return (
    <Paper variant="outlined" sx={{ borderRadius: 1.5, p: 2, minWidth: 0, height: '100%', boxSizing: 'border-box' }}>
      {/* 標題一行（不換行，窄卡片時以省略號顯示）；「估算」標籤放在下方說明列，避免擠壓標題 */}
      <Stack direction="row" alignItems="center" gap={0.5}>
        <Typography fontSize={13} color="text.secondary" noWrap title={label} sx={{ minWidth: 0 }}>{label}</Typography>
        {hint && <Tooltip title={hint}><InfoOutlined sx={{ fontSize: 15, color: 'text.disabled', flex: 'none' }} /></Tooltip>}
      </Stack>
      {loading ? <Skeleton width="70%" height={36} /> : <Typography fontSize={{ xs: 20, sm: 24 }} fontWeight={700} sx={{ mt: 0.5, fontVariantNumeric: 'tabular-nums' }} noWrap>{value}</Typography>}
      {sub && <Stack direction="row" alignItems="center" gap={0.75} mt={0.25} minWidth={0}>
        <Typography fontSize={12} color="text.disabled" sx={{ minWidth: 0 }}>{loading ? ' ' : sub}</Typography>
      </Stack>}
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
  const [openRow, setOpenRow] = useState(null); // 費用明細展開的列
  // 平台獲取點數：AI 工具向使用者扣的點數（完成依實際結算；失敗已退回）。AI 點數或使用歷程尚未啟用時不顯示
  const [points, setPoints] = useState(undefined);
  const loadPoints = useCallback(() => {
    if (!api.aiUsage) { setPoints(null); return Promise.resolve(); }
    const d = today(); const month = `${d.slice(0, 7)}-01`;
    return Promise.all([api.aiUsage.history({ from: month, to: d, limit: 1 }), api.aiUsage.history({ limit: 1 })])
      .then(([m, a]) => setPoints({ month: Number(m.totals.twd) || 0, all: Number(a.totals.twd) || 0 }))
      .catch(() => setPoints(null));
  }, [api]);
  useEffect(() => { loadPoints(); }, [loadPoints]);
  // 手動加值總額（只算加值、不含調整）；沒有「管理 AI 點數」權限或尚未啟用時不顯示
  const [topups, setTopups] = useState(undefined);
  const loadTopups = useCallback(() => (api.wallet?.topupTotals ? api.wallet.topupTotals().then(setTopups).catch(() => setTopups(null)) : Promise.resolve(setTopups(null))), [api]);
  useEffect(() => { loadTopups(); }, [loadTopups]);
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
  const [rpp, setRpp] = useState(DEFAULT_PAGE_SIZE);
  const [dialog, setDialog] = useState(null); // { type, record }
  const [menu, setMenu] = useState(null);
  const [rowMenu, setRowMenu] = useState(null);
  const [from, to] = range;
  const yearFrom = useMemo(() => { const d = new Date(); d.setMonth(d.getMonth() - 11, 1); return isoDate(d); }, []);
  const fetchFrom = from < yearFrom ? from : yearFrom;
  const fetchTo = to > today() ? to : today();

  const loadOverview = useCallback(() => api.costs.overview().then(setOverview), [api]);
  // 使用中的 API：讀取失敗（例如資料庫尚未更新）只影響這個區塊
  const [apiList, setApiList] = useState(null);
  const [apiErr, setApiErr] = useState('');
  const loadApis = useCallback(() => (api.costs.apiStatus ? api.costs.apiStatus().then((l) => { setApiList(l); setApiErr(''); }).catch((e) => setApiErr(e.message || '讀取失敗')) : Promise.resolve()), [api]);
  const loadRows = useCallback(() => api.costs.list({ from: fetchFrom, to: fetchTo, category, model, status }).then(setRows), [api, fetchFrom, fetchTo, category, model, status]);
  const loadMeta = useCallback(() => Promise.all([api.costs.services().then(setServices), api.costs.models().then(setModels)]), [api]);
  const fail = (e) => setError(loadErrorMessage(e, { forbidden: '只有系統管理員可以查看平台費用。', fallback: '讀取費用資料失敗' }));

  // 進入頁面先同步自動計算的費用（Recraft、OpenAI、Serper、Tavily、Higgsfield），再讀取總覽
  // 圖像工作室：先補查使用者離開頁面時尚未完成的請求（失敗不影響其他費用）
  useEffect(() => {
    let alive = true;
    (async () => {
      try { await api.imageStudio?.reconcile?.(); } catch { /* 略過 */ }
      try { await api.costs.sync(); } catch (e) { if (e.status === 403) { fail(e); return; } }
      if (!alive) return;
      Promise.all([loadOverview(), loadMeta(), loadApis()]).catch(fail);
    })();
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setRows(null); loadRows().catch(fail); setPage(0); }, [loadRows]);  

  const refreshAll = () => Promise.all([loadOverview(), loadRows(), loadMeta(), loadPoints(), loadTopups(), loadApis()]).catch(fail);
  const sync = async () => {
    setSyncing(true);
    try { const r = await api.costs.sync(); toast(`已重新同步，更新 ${r.records} 筆自動計算的費用`); await refreshAll(); } catch (e) { toast(e.message, 'error'); } finally { setSyncing(false); }
  };
  const remove = async (r) => {
    try { await api.costs.deleteRecord(r.id); toast('已刪除費用'); setDialog(null); refreshAll(); } catch (e) { toast(e.message, 'error'); }
  };

  const inRange = useMemo(() => (rows || []).filter((r) => r.date >= from && r.date <= to), [rows, from, to]);
  // 圖表不區分實際／估算（估算併入金額）
  const merge = (list) => list.map((d) => ({ ...d, actual: d.actual + d.estimated, estimated: 0 }));
  const daily = merge(useTrendData(inRange, { from, to, mode: 'day' }));
  const monthly = merge(useTrendData(rows || [], { from: yearFrom, to: today(), mode: 'month' }));
  const byCategory = useMemo(() => CATEGORIES.map((c) => ({ key: c.key, label: c.label, color: c.color, value: inRange.filter((r) => r.category === c.key).reduce((a, r) => a + (r.amountTwd || 0), 0) })).filter((c) => c.value > 0), [inRange]);
  const byModel = useMemo(() => {
    const m = new Map();
    for (const r of inRange) {
      if (!r.model || (r.category !== 'ai_model' && r.category !== 'agents')) continue;
      const x = m.get(r.model) || { key: r.model, label: r.model, value: 0, estimated: 0, tokens: 0 };
      x.value += r.amountTwd || 0; x.tokens += r.tokens || 0;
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
  const actions = (
    <>
      <Button variant="outlined" startIcon={syncing ? <CircularProgress size={16} /> : <SyncOutlined />} onClick={sync} disabled={syncing} sx={{ display: { xs: 'none', sm: 'inline-flex' } }}>重新同步</Button>
      <Button variant="contained" startIcon={<Add />} onClick={() => setDialog({ type: 'record' })}>新增費用</Button>
      <Tooltip title="匯率、服務、匯入"><IconButton onClick={(e) => setMenu(e.currentTarget)} aria-label="更多設定" sx={outlinedIconSx}><MoreHoriz /></IconButton></Tooltip>
    </>
  );

  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={[{ label: '系統設定' }, { label: '平台費用管理' }]} title="平台費用管理" actions={actions} />
      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <MenuItem sx={{ display: { sm: 'none' } }} onClick={() => { setMenu(null); sync(); }}><ListItemIcon><SyncOutlined fontSize="small" /></ListItemIcon>重新同步</MenuItem>
        <MenuItem onClick={() => { setMenu(null); setDialog({ type: 'rates' }); }}><ListItemIcon><CurrencyExchangeOutlined fontSize="small" /></ListItemIcon>匯率設定</MenuItem>
        <MenuItem onClick={() => { setMenu(null); setDialog({ type: 'services' }); }}><ListItemIcon><SettingsOutlined fontSize="small" /></ListItemIcon>服務設定</MenuItem>
        <MenuItem onClick={() => { setMenu(null); setDialog({ type: 'import' }); }}><ListItemIcon><UploadFileOutlined fontSize="small" /></ListItemIcon>匯入 CSV</MenuItem>
        {api.imageStudio && <MenuItem onClick={() => { setMenu(null); setDialog({ type: 'higgsfield' }); }}><ListItemIcon><VerifiedUserOutlined fontSize="small" /></ListItemIcon>Higgsfield 連線測試</MenuItem>}
      </Menu>

      <Stack gap={{ xs: 2, sm: 2.5 }} sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12 }}>
        {o?.missingRates > 0 && <Alert severity="warning">有 {o.missingRates} 筆費用找不到對應匯率，未計入新台幣金額。請到「匯率設定」補上該幣別的匯率。</Alert>}

        {/* 費用總覽 */}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, 1fr)', xl: `repeat(${4 + (points === null ? 0 : 1) + (topups === null ? 0 : 1)}, 1fr)` }, gap: { xs: 1.5, sm: 2 } }} aria-label="費用總覽">
          <Kpi loading={!o} label="本月累計花費" value={twd(o?.month.total)} />
          <Kpi loading={!o} label="今日花費" value={twd(o?.today.total)} />
          <Kpi loading={!o} label="上月花費" value={twd(o?.lastMonth.total)} />
          <Kpi loading={!o} label="累計總花費" value={twd(o?.allTime.total)} />
          {points !== null && <Kpi loading={points === undefined} label="平台獲取點數" value={points ? twd(points.month) : ''} sub={points && `本月・累計 ${twd(points.all)}`}
            hint="AI 工具向使用者扣的點數（1 點＝NT$1）：完成依實際費用結算，失敗已全額退回" />}
          {topups !== null && <Kpi loading={topups === undefined} label="手動加值總額" value={topups ? twd(topups.month) : ''} sub={topups && `本月・累計 ${twd(topups.all)}（${topups.count} 筆）`}
            hint="管理員在帳號管理為使用者加值的金額（不含調整）" />}
        </Box>

        <ApiStatusPanel api={api} list={apiList} error={apiErr} isMobile={isMobile} onChanged={loadApis} />

        {/* 篩選 */}
        <Paper variant="outlined" sx={{ borderRadius: 1.5, p: 1.5 }}>
          <Stack direction="row" flexWrap="wrap" gap={1.25} alignItems="center">
            <ToggleButtonGroup exclusive size="small" value={preset} onChange={(_, v) => { if (!v) return; setPreset(v); setRange(PRESETS.find((p) => p[0] === v)[2]()); }} aria-label="快速期間"
              sx={{ '& .MuiToggleButton-root': { px: 1.5, fontSize: 13, height: 40 } }}>
              {PRESETS.map(([k, l]) => <ToggleButton key={k} value={k}>{l}</ToggleButton>)}
            </ToggleButtonGroup>
            <Box sx={{ width: { xs: '100%', md: 'auto' } }}>
              <DateRangeInput value={[from, to]} onChange={([a, b]) => { setPreset(''); setRange([a, b]); }} width={{ xs: '100%', md: 270 }} ariaLabel="費用期間" />
            </Box>
            <TextField select value={category} onChange={(e) => setCategory(e.target.value)} sx={{ width: { xs: 'calc(50% - 5px)', md: 168 } }} label="服務類型" slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '服務類型' } } }}>
              <MenuItem value="">全部</MenuItem>
              {CATEGORIES.map((c) => <MenuItem key={c.key} value={c.key}>{c.label}</MenuItem>)}
            </TextField>
            <TextField select value={model} onChange={(e) => setModel(e.target.value)} sx={{ width: { xs: 'calc(50% - 5px)', md: 156 } }} label="AI 模型" slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': 'AI 模型' } } }}>
              <MenuItem value="">全部</MenuItem>
              {models.map((m) => <MenuItem key={m} value={m}>{m}</MenuItem>)}
            </TextField>
            {filtered && <Button color="inherit" sx={{ color: 'text.secondary' }} onClick={() => { setCategory(''); setModel(''); setStatus(''); setPreset('month'); setRange(PRESETS[0][2]()); }}>清除篩選</Button>}
          </Stack>
        </Paper>

        {/* 圖表 */}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 3fr) minmax(0, 2fr)' }, gap: { xs: 2, sm: 2.5 } }}>
          <ChartCard title="每日費用趨勢" sub={`${from} – ${to}・合計 ${twd(totals.all)}`}>
            {!rows ? <Skeleton variant="rounded" height={220} /> : inRange.length ? <BarTrend data={daily} /> : <EmptyChart />}
          </ChartCard>
          <ChartCard title="各服務費用占比" sub="依費用分類，篩選期間內">
            {!rows ? <Skeleton variant="rounded" height={180} /> : totals.all > 0 ? <Donut items={byCategory} /> : <EmptyChart />}
          </ChartCard>
          <ChartCard title="每月費用趨勢" sub="近 12 個月（套用服務類型、模型篩選）">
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
            <Typography fontSize={12.5} color="text.secondary">{inRange.length.toLocaleString()} 筆・合計 {twd(totals.all)}{totals.noRate ? `・${totals.noRate} 筆缺匯率` : ''}</Typography>
          </Stack>
          {isMobile ? (
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
              {!rows && [0, 1, 2].map((i) => <Box component="li" key={i} sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}><Skeleton width="60%" /><Skeleton width="80%" /></Box>)}
              {pageRows.map((r) => (
                <Box component="li" key={r.id} sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                  <Stack direction="row" alignItems="flex-start" gap={1}>
                    <Box flex={1} minWidth={0}>
                      <Stack direction="row" alignItems="center" gap={0.75}><Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: CATEGORY[r.category]?.color }} /><Typography fontWeight={600} fontSize={14} noWrap>{r.serviceName}</Typography></Stack>
                      <Typography fontSize={12.5} color="text.secondary" noWrap>{r.date}・{r.item}{r.model ? `・${r.model}` : ''}</Typography>
                      <Button size="small" onClick={() => setOpenRow(openRow === r.id ? null : r.id)} aria-expanded={openRow === r.id} endIcon={<ExpandMore sx={{ transform: openRow === r.id ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />}
                        sx={{ px: 0, minWidth: 0, minHeight: '28px !important', fontWeight: 500, fontSize: 12.5, color: 'text.secondary' }}>{openRow === r.id ? '收合明細' : '查看明細'}</Button>
                    </Box>
                    <Box textAlign="right">
                      <Typography fontWeight={700} fontSize={14} sx={{ fontVariantNumeric: 'tabular-nums' }}>{twd(r.amountTwd)}</Typography>
                      <Typography fontSize={11.5} color="text.disabled">{r.currency} {money(r.amount, r.currency)}</Typography>
                    </Box>
                    <Box sx={{ mr: -1 }}>{r.source === 'auto' ? <Tooltip title="系統自動計算，不可修改"><LockOutlined sx={{ fontSize: 16, color: 'text.disabled', m: 1.5 }} /></Tooltip> : <IconButton onClick={(e) => setRowMenu({ el: e.currentTarget, r })} aria-label={`${r.item} 更多操作`}><MoreVert fontSize="small" /></IconButton>}</Box>
                  </Stack>
                  <Collapse in={openRow === r.id} unmountOnExit><RecordDetail r={r} compact /></Collapse>
                </Box>
              ))}
            </Box>
          ) : (
            <TableContainer>
              <Table sx={{ minWidth: 860, '& th': tableHeadCellSx, '& td': { fontSize: 13.5, py: 1.25 } }}>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ width: 48, px: 1 }} />
                    <TableCell sx={{ width: 110 }}>使用日期</TableCell>
                    <TableCell>服務名稱</TableCell>
                    <TableCell>使用項目</TableCell>
                    <TableCell>使用模型／API</TableCell>
                    <TableCell align="right" sx={{ width: 140 }}>費用（NT$）</TableCell>
                    <TableCell sx={{ width: 96 }}>來源</TableCell>
                    <TableCell sx={{ width: 52 }} />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {!rows && [0, 1, 2, 3].map((i) => <TableRow key={i}>{Array.from({ length: 8 }).map((_, j) => <TableCell key={j}><Skeleton /></TableCell>)}</TableRow>)}
                  {pageRows.map((r) => {
                    const on = openRow === r.id;
                    return [
                      <TableRow key={r.id} hover sx={{ '& > td': { borderBottom: on ? 0 : undefined } }}>
                        <TableCell sx={{ px: 1 }}>
                          <IconButton size="small" onClick={() => setOpenRow(on ? null : r.id)} aria-expanded={on} aria-label={`${on ? '收合' : '展開'}明細：${r.item}`}>
                            <ExpandMore fontSize="small" sx={{ transition: 'transform .2s', transform: on ? 'rotate(180deg)' : 'none' }} />
                          </IconButton>
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{r.date}</TableCell>
                        <TableCell>
                          <Stack direction="row" alignItems="center" gap={1}><Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: CATEGORY[r.category]?.color, flex: 'none' }} /><Typography fontSize={13.5} fontWeight={600} noWrap>{r.serviceName}</Typography></Stack>
                        </TableCell>
                        <TableCell sx={{ maxWidth: 220 }}><Typography fontSize={13.5} noWrap title={r.item}>{r.item}</Typography></TableCell>
                        <TableCell sx={{ maxWidth: 220, color: r.model ? 'text.primary' : 'text.disabled' }}><Typography fontSize={13.5} noWrap title={r.model || ''}>{r.model || '—'}</Typography></TableCell>
                        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {r.amountTwd == null ? <Tooltip title="找不到對應匯率"><Box component="span" sx={{ color: 'warning.main' }}>缺匯率</Box></Tooltip> : twdNum(r.amountTwd)}
                        </TableCell>
                        <TableCell><Typography fontSize={12.5} color="text.secondary" noWrap>{SOURCE[r.source]}</Typography></TableCell>
                        <TableCell align="right">
                          {r.source === 'auto'
                            ? <Tooltip title="系統自動計算，不可修改；要調整請改單價後重新同步"><LockOutlined sx={{ fontSize: 16, color: 'text.disabled', mr: 0.75 }} /></Tooltip>
                            : <IconButton size="small" onClick={(e) => setRowMenu({ el: e.currentTarget, r })} aria-label={`${r.item} 更多操作`}><MoreVert fontSize="small" /></IconButton>}
                        </TableCell>
                      </TableRow>,
                      <TableRow key={`${r.id}-d`}>
                        <TableCell colSpan={8} sx={{ py: 0, borderBottom: on ? undefined : 0 }}>
                          <Collapse in={on} unmountOnExit><RecordDetail r={r} /></Collapse>
                        </TableCell>
                      </TableRow>,
                    ];
                  })}
                  {rows && !inRange.length && <TableRow><TableCell colSpan={8} sx={{ py: 6, textAlign: 'center', color: 'text.disabled' }}>這段期間沒有符合條件的費用</TableCell></TableRow>}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {rows && inRange.length > 0 && <TablePager count={inRange.length} page={curPage} size={rpp} onPage={setPage} onSize={setRpp} />}
        </Paper>
      </Stack>

      <Menu anchorEl={rowMenu?.el} open={!!rowMenu} onClose={() => setRowMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <MenuItem onClick={() => { setDialog({ type: 'record', record: rowMenu.r }); setRowMenu(null); }}><ListItemIcon><EditOutlined fontSize="small" /></ListItemIcon>編輯</MenuItem>
        <MenuItem onClick={() => { setDialog({ type: 'delete', record: rowMenu.r }); setRowMenu(null); }} sx={{ color: 'error.main' }}><ListItemIcon><DeleteOutline fontSize="small" color="error" /></ListItemIcon>刪除</MenuItem>
      </Menu>
      <RecordDialog open={dialog?.type === 'record'} record={dialog?.record} services={services} api={api} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); refreshAll(); }} />
      <RatesDialog open={dialog?.type === 'rates'} api={api} onClose={() => setDialog(null)} onChanged={refreshAll} />
      <ServicesDialog open={dialog?.type === 'services'} api={api} services={services} onClose={() => setDialog(null)} onChanged={() => loadMeta()} />
      <HiggsfieldTestDialog open={dialog?.type === 'higgsfield'} api={api} onClose={() => setDialog(null)} />
      <ImportDialog open={dialog?.type === 'import'} api={api} services={services} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refreshAll(); }} />
      <ConfirmDialog open={dialog?.type === 'delete'} title="刪除費用" onClose={() => setDialog(null)}
        confirmText="刪除" onConfirm={() => remove(dialog.record)}>
        {dialog?.record && <Typography fontSize={14}>確定要刪除 {dialog.record.date}「{dialog.record.serviceName}・{dialog.record.item}」{dialog.record.currency} {money(dialog.record.amount, dialog.record.currency)}？刪除後無法復原。</Typography>}
      </ConfirmDialog>
    </Box>
  );
}
