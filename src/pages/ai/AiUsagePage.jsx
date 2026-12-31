// AI 使用歷程：圖轉向量、AI 圖像工作室、競品分析的使用紀錄與扣點
// - 有「檢視 AI 使用歷程」者：看所有人、依使用者查詢、每人用量彙總、美金成本
// - 其他有 AI 工具權限的人：只看自己的紀錄與扣點
import { useEffect, useMemo, useState } from 'react';
import ExpandMore from '@mui/icons-material/ExpandMore';
import {
  Alert, Box, Button, Chip, Collapse, IconButton, MenuItem, Paper, Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import PageHeader from '../../components/common/PageHeader';
import FilterBar from '../../components/common/FilterBar';
import TablePager, { DEFAULT_PAGE_SIZE } from '../../components/common/TablePager';
import { DateInput } from '../../components/common/pickers';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { UserAvatar } from '../../components/common/ui';
import { useDevice } from '../../hooks/useDevice';
import { fmtTwd, TOOL_LABEL } from '../../features/wallet/wallet';

const STATUS = { completed: ['完成', 'success'], failed: ['失敗', 'error'], error: ['錯誤', 'error'], nsfw: ['內容不符規範', 'warning'], canceled: ['已取消', 'default'], in_progress: ['處理中', 'info'], queued: ['排隊中', 'info'] };
const TOOLS = [['', '所有工具'], ['image_studio', 'AI 圖像工作室'], ['vectorize', '圖轉向量'], ['competitor', '競品分析'], ['fraud', '智慧防詐查詢']];
const RANGES = [['month', '本月'], ['last-month', '上個月'], ['7d', '近 7 天'], ['30d', '近 30 天'], ['all', '全部期間'], ['custom', '自訂期間']];
const tpe = (t = Date.now()) => new Date(t + 8 * 3600e3).toISOString().slice(0, 10);
function rangeOf(key, custom) {
  const today = tpe(); const [y, m] = today.split('-').map(Number);
  const first = (yy, mm) => `${yy}-${String(mm).padStart(2, '0')}-01`;
  if (key === 'month') return { from: first(y, m), to: today };
  if (key === 'last-month') { const py = m === 1 ? y - 1 : y; const pm = m === 1 ? 12 : m - 1; return { from: first(py, pm), to: tpe(Date.parse(`${first(y, m)}T00:00:00+08:00`) - 1) }; }
  if (key === '7d') return { from: tpe(Date.now() - 6 * 864e5), to: today };
  if (key === '30d') return { from: tpe(Date.now() - 29 * 864e5), to: today };
  if (key === 'custom') return { from: custom.from || null, to: custom.to || null };
  return { from: null, to: null };
}
const when = (t) => new Date(t).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
// 表格欄位名稱帶單位（例如「扣點（NT$）」），數值不重複單位
const usdNum = (n) => Number(n || 0).toFixed(4).replace(/(\.\d{2}\d*?)0+$/, '$1');
const twdNum = (n) => Number(n || 0).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyText = (r) => (r.tool === 'image_studio' && r.item !== '圖片辨識' ? `${r.qty} 張` : r.tool === 'competitor' && r.tokens != null ? `${r.tokens.toLocaleString()} tokens` : `${r.qty} 次`);

function Stat({ label, value, hint }) {
  return (
    <Paper variant="outlined" sx={{ borderRadius: 1.5, px: 2, py: 1.5, flex: '1 1 160px', minWidth: 0 }}>
      <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
      <Typography fontSize={20} fontWeight={650} sx={{ fontVariantNumeric: 'tabular-nums' }} noWrap>{value}</Typography>
      {hint && <Typography fontSize={12} color="text.disabled">{hint}</Typography>}
    </Paper>
  );
}

export default function AiUsagePage({ api, users = [] }) {
  const { isMobile } = useDevice();
  const [userId, setUserId] = useState('');
  const [tool, setTool] = useState('');
  const [range, setRange] = useState('month');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(DEFAULT_PAGE_SIZE);
  const [data, setData] = useState(null);
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
  const [openRow, setOpenRow] = useState(null); // 展開明細的列（模型、token、紀錄編號）
  const { from, to } = useMemo(() => rangeOf(range, custom), [range, custom]);
  const all = !!data?.canViewAll;

  useEffect(() => { setPage(0); }, [userId, tool, range, custom]);
  useEffect(() => {
    let live = true; setError('');
    api.aiUsage.history({ userId: userId || null, tool: tool || null, from, to, limit: size, offset: page * size })
      .then((r) => live && setData(r)).catch((e) => live && setError(e.message || '讀取失敗'));
    return () => { live = false; };
  }, [api, userId, tool, from, to, page, size]);
  useEffect(() => {
    if (!all) return undefined;
    let live = true;
    api.aiUsage.summary({ from, to }).then((r) => live && setSummary(r)).catch(() => live && setSummary(null));
    return () => { live = false; };
  }, [api, all, from, to]);

  const userOf = (id, name) => users.find((u) => u.id === id) || { name: name || '（無使用者）', color: '#9ca3af' };
  const people = useMemo(() => {
    const m = new Map(users.map((u) => [u.id, u.name]));
    (summary || []).forEach((s) => { if (s.user_id && !m.has(s.user_id)) m.set(s.user_id, s.user_name); });
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'zh-Hant'));
  }, [users, summary]);
  const t = data?.totals;
  const showUser = all && !userId;

  const filters = [
    ...(all ? [<TextField key="user" select fullWidth value={userId} onChange={(e) => setUserId(e.target.value)} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '使用者篩選' } } }}>
      <MenuItem value="">所有使用者</MenuItem>
      {people.map(([id, name]) => <MenuItem key={id} value={id}>{name}</MenuItem>)}
    </TextField>] : []),
    <TextField key="tool" select fullWidth value={tool} onChange={(e) => setTool(e.target.value)} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '工具篩選' } } }}>
      {TOOLS.map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
    </TextField>,
    <TextField key="range" select fullWidth value={range} onChange={(e) => setRange(e.target.value)} slotProps={{ select: { SelectDisplayProps: { 'aria-label': '期間' } } }}>
      {RANGES.map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
    </TextField>,
    ...(range === 'custom' ? [
      <DateInput key="from" value={custom.from} onChange={(d) => setCustom((c) => ({ ...c, from: d }))} width="100%" label="開始日期" />,
      <DateInput key="to" value={custom.to} onChange={(d) => setCustom((c) => ({ ...c, to: d }))} width="100%" label="結束日期" />,
    ] : []),
  ];
  const statusChip = (s) => { const [l, c] = STATUS[s] || [s, 'default']; return <Chip size="small" variant="outlined" color={c} label={l} sx={{ height: 22, fontSize: 12 }} />; };
  const charge = (r) => (r.twd == null ? <Typography component="span" fontSize={13} color="text.disabled">不扣點</Typography> : fmtTwd(r.twd));

  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={[{ label: 'AI工具' }, { label: 'AI 使用歷程' }]} title="AI 使用歷程"
        subtitle={all ? '所有人的 AI 工具使用紀錄與扣點，可依使用者、工具與期間查詢。競品分析依專案建立者歸屬。' : '你的 AI 工具使用紀錄與扣點。'} />
      <Stack gap={2} sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12 }}>
        {error && <Alert severity="error">{error}</Alert>}
        <Stack direction="row" flexWrap="wrap" gap={1.5} data-testid="usage-stats">
          <Stat label="使用次數" value={t ? t.count.toLocaleString() : '—'} hint={t?.images ? `生成 ${t.images} 張圖` : null} />
          <Stat label="扣點（NT$）" value={t ? twdNum(t.twd) : '—'} hint="完成依實際費用；失敗已退回" />
          {all && <Stat label="美金成本（US$）" value={t ? usdNum(t.usd) : '—'} hint="只計完成的工作" />}
        </Stack>

        {showUser && summary && summary.length > 0 && (
          <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
            <Typography fontWeight={650} fontSize={15} sx={{ px: 2, pt: 1.75, pb: 1 }}>每人用量</Typography>
            <TableContainer>
              <Table size="small" aria-label="每人用量">
                <TableHead><TableRow>
                  <TableCell sx={tableHeadCellSx}>使用者</TableCell>
                  {!isMobile && <TableCell sx={tableHeadCellSx} align="right">圖像工作室</TableCell>}
                  {!isMobile && <TableCell sx={tableHeadCellSx} align="right">圖轉向量</TableCell>}
                  {!isMobile && <TableCell sx={tableHeadCellSx} align="right">競品分析</TableCell>}
                  {!isMobile && <TableCell sx={tableHeadCellSx} align="right">防詐查詢</TableCell>}
                  <TableCell sx={tableHeadCellSx} align="right">扣點（NT$）</TableCell>
                  {!isMobile && <TableCell sx={tableHeadCellSx} align="right">美金成本（US$）</TableCell>}
                </TableRow></TableHead>
                <TableBody>
                  {summary.map((s) => {
                    const u = userOf(s.user_id, s.user_name);
                    return (
                      <TableRow key={s.user_id || 'none'} hover sx={{ cursor: s.user_id ? 'pointer' : 'default' }} onClick={() => s.user_id && setUserId(s.user_id)}>
                        <TableCell><Stack direction="row" alignItems="center" gap={1}><UserAvatar user={u} size={24} />
                          <Box minWidth={0}><Typography fontSize={13.5} fontWeight={500} noWrap>{u.name}</Typography>
                            {isMobile && <Typography fontSize={12} color="text.secondary">{s.count} 次</Typography>}</Box></Stack></TableCell>
                        {!isMobile && <TableCell align="right">{s.image_studio}</TableCell>}
                        {!isMobile && <TableCell align="right">{s.vectorize}</TableCell>}
                        {!isMobile && <TableCell align="right">{s.competitor}</TableCell>}
                        {!isMobile && <TableCell align="right">{s.fraud ?? 0}</TableCell>}
                        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{twdNum(s.twd)}</TableCell>
                        {!isMobile && <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', color: 'text.secondary' }}>{usdNum(s.usd)}</TableCell>}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        )}

        <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
          <FilterBar filters={filters} activeCount={(userId ? 1 : 0) + (tool ? 1 : 0) + (range !== 'month' ? 1 : 0)}
            action={(userId || tool || range !== 'month') ? <Button color="inherit" onClick={() => { setUserId(''); setTool(''); setRange('month'); }}>清除條件</Button> : null} />
          {isMobile ? (
            <Box component="ul" aria-label="使用紀錄" sx={{ listStyle: 'none', m: 0, p: 0, borderTop: 1, borderColor: 'divider' }}>
              {!data && [0, 1, 2].map((i) => <Box component="li" key={i} sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}><Skeleton width="60%" /><Skeleton width="40%" /></Box>)}
              {data?.rows.map((r) => (
                <Box component="li" key={`${r.tool}-${r.ref}`} sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                  <Stack direction="row" justifyContent="space-between" gap={1.5}>
                    <Box minWidth={0}>
                      <Typography fontSize={14} fontWeight={500} sx={{ overflowWrap: 'anywhere' }}>{TOOL_LABEL[r.tool]}・{r.item}</Typography>
                      <Typography fontSize={12.5} color="text.secondary">{[when(r.at), showUser && (r.user_name || '（無使用者）'), qtyText(r)].filter(Boolean).join('・')}</Typography>
                    </Box>
                    <Box textAlign="right" flex="none">
                      <Typography fontSize={14} fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>{charge(r)}</Typography>
                      <Box mt={0.5}>{statusChip(r.status)}</Box>
                    </Box>
                  </Stack>
                </Box>
              ))}
              {data && !data.rows.length && <Box component="li" sx={{ py: 6, textAlign: 'center', color: 'text.disabled' }}>這段期間沒有使用紀錄</Box>}
            </Box>
          ) : (
            <TableContainer>
              <Table aria-label="使用紀錄">
                <TableHead><TableRow>
                  <TableCell sx={{ ...tableHeadCellSx, width: 48, px: 1 }} />
                  <TableCell sx={{ ...tableHeadCellSx, width: 120 }}>時間</TableCell>
                  {showUser && <TableCell sx={{ ...tableHeadCellSx, width: 160 }}>使用者</TableCell>}
                  <TableCell sx={{ ...tableHeadCellSx, width: 130 }}>工具</TableCell>
                  <TableCell sx={{ ...tableHeadCellSx, minWidth: 140 }}>項目</TableCell>
                  <TableCell sx={{ ...tableHeadCellSx, width: 120 }} align="right">數量</TableCell>
                  <TableCell sx={{ ...tableHeadCellSx, width: 120 }}>狀態</TableCell>
                  <TableCell sx={{ ...tableHeadCellSx, width: 120 }} align="right">扣點（NT$）</TableCell>
                  {all && <TableCell sx={{ ...tableHeadCellSx, width: 140 }} align="right">美金成本（US$）</TableCell>}
                </TableRow></TableHead>
                <TableBody>
                  {!data && [0, 1, 2].map((i) => <TableRow key={i}><TableCell colSpan={9}><Skeleton /></TableCell></TableRow>)}
                  {data?.rows.map((r) => {
                    const u = userOf(r.user_id, r.user_name);
                    const key = `${r.tool}-${r.ref}`; const on = openRow === key;
                    const span = 6 + (showUser ? 1 : 0) + (all ? 1 : 0) + 1;
                    return [
                      <TableRow key={key} hover sx={{ '& > td': { borderBottom: on ? 0 : undefined } }}>
                        <TableCell sx={{ px: 1 }}>
                          <IconButton size="small" onClick={() => setOpenRow(on ? null : key)} aria-expanded={on} aria-label={`${on ? '收合' : '展開'}明細：${r.item}`}>
                            <ExpandMore fontSize="small" sx={{ transition: 'transform .2s', transform: on ? 'rotate(180deg)' : 'none' }} />
                          </IconButton>
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap', color: 'text.secondary', fontSize: 13.5 }}>{when(r.at)}</TableCell>
                        {showUser && <TableCell><Stack direction="row" alignItems="center" gap={1}><UserAvatar user={u} size={24} /><Typography fontSize={13.5} noWrap>{u.name}</Typography></Stack></TableCell>}
                        <TableCell sx={{ fontSize: 13.5, whiteSpace: 'nowrap' }}>{TOOL_LABEL[r.tool]}</TableCell>
                        <TableCell sx={{ fontSize: 13.5 }}>{r.item}</TableCell>
                        <TableCell align="right" sx={{ fontSize: 13.5, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{qtyText(r)}</TableCell>
                        <TableCell>{statusChip(r.status)}</TableCell>
                        <TableCell align="right" sx={{ fontSize: 13.5, fontWeight: 600, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{r.twd == null ? <Typography component="span" fontSize={13} color="text.disabled">不扣點</Typography> : twdNum(r.twd)}</TableCell>
                        {all && <TableCell align="right" sx={{ fontSize: 13, color: 'text.secondary', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{r.usd == null ? '—' : usdNum(r.usd)}</TableCell>}
                      </TableRow>,
                      <TableRow key={`${key}-d`}>
                        <TableCell colSpan={span} sx={{ py: 0, borderBottom: on ? undefined : 0 }}>
                          <Collapse in={on} unmountOnExit>
                            <Box component="dl" sx={{ m: 0, py: 1.5, pl: 6, display: 'grid', gridTemplateColumns: '96px minmax(0, 1fr)', columnGap: 2, rowGap: 0.75, fontSize: 13 }}>
                              {[['模型', r.model], ['Token', r.tokens != null ? r.tokens.toLocaleString() : null], ['完整時間', new Date(r.at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })], ['紀錄編號', r.ref]]
                                .filter(([, v]) => v).flatMap(([k, v]) => [
                                  <Typography key={`${k}-k`} component="dt" fontSize={13} color="text.secondary">{k}</Typography>,
                                  <Typography key={`${k}-v`} component="dd" fontSize={13} sx={{ m: 0, overflowWrap: 'anywhere', fontFamily: k === '模型' || k === '紀錄編號' ? 'ui-monospace,Menlo,monospace' : undefined }}>{v}</Typography>,
                                ])}
                            </Box>
                          </Collapse>
                        </TableCell>
                      </TableRow>,
                    ];
                  })}
                  {data && !data.rows.length && <TableRow><TableCell colSpan={9} sx={{ py: 6, textAlign: 'center', color: 'text.disabled' }}>這段期間沒有使用紀錄</TableCell></TableRow>}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {data && <TablePager count={data.total} page={page} size={size} onPage={setPage} onSize={(n) => { setSize(n); setPage(0); }} />}
        </Paper>
      </Stack>
    </Box>
  );
}
