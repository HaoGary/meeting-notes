// 匯率資訊：臺灣銀行牌告匯率（唯一來源：rate.bot.com.tw 官方 CSV，由 Edge Function fx-rates 同步到資料庫）
// - 開啟頁面只讀資料庫快取，不直接連線臺灣銀行；所有使用者共用同一份資料
// - 現金／即期切換；銀行買入＝外幣換台幣、銀行賣出＝台幣換外幣；漲跌與走勢以銀行賣出價計算
// - 換算、漲跌全部由程式計算；歷史資料只顯示實際有牌告的日子，不補值
import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, ButtonBase, Link, MenuItem, Paper, Skeleton, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import PageHeader from '../../components/common/PageHeader';
import { useToast } from '../../components/common/ui';
import { IS_SUPABASE } from '../../services/config';
import LineChart from '../../features/market-intel/LineChart';
import { SyncSpin, UpdatedAt } from '../../features/market-intel/miUi';
import { BOT_NAMES, DEFAULT_CODES, PERIODS, SOURCE_URL, changeOf, convert, digitsOf, fmtRate, quoteOf, seriesOf } from '../../features/fx/fx';

const PREF_KEY = 'fx.codes';
const loadCodes = () => { try { const v = JSON.parse(localStorage.getItem(PREF_KEY)); return Array.isArray(v) && v.length ? v : DEFAULT_CODES; } catch { return DEFAULT_CODES; } };
const saveCodes = (v) => { try { localStorage.setItem(PREF_KEY, JSON.stringify(v)); } catch { /* 無法儲存時只影響下次預設 */ } };
const name = (c) => `${BOT_NAMES[c] || c}（${c}）`;

// 迷你走勢（純 SVG）
function Spark({ points, up }) {
  const v = points.map((p) => p[1]);
  if (v.length < 2) return <Box sx={{ height: 28 }} />;
  const lo = Math.min(...v); const hi = Math.max(...v); const span = hi - lo || 1;
  const d = v.map((x, i) => `${i ? 'L' : 'M'}${((i / (v.length - 1)) * 100).toFixed(1)},${(26 - ((x - lo) / span) * 24).toFixed(1)}`).join('');
  return <svg viewBox="0 0 100 28" preserveAspectRatio="none" width="100%" height="28" aria-hidden="true"><path d={d} fill="none" stroke={up == null ? '#9ca3af' : up ? '#dc2626' : '#059669'} strokeWidth="1.6" vectorEffect="non-scaling-stroke" /></svg>;
}

function Change({ c }) {
  if (!c) return <Typography fontSize={12} color="text.hint">無前日資料</Typography>;
  const color = c.pct > 0 ? 'error.main' : c.pct < 0 ? 'success.main' : 'text.secondary';
  return <Typography fontSize={12.5} fontWeight={600} color={color} sx={{ fontVariantNumeric: 'tabular-nums' }}>{c.pct > 0 ? '▲' : c.pct < 0 ? '▼' : ''}{Math.abs(c.pct).toFixed(2)}%</Typography>;
}

export default function FxRatesPage({ api }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [mode, setMode] = useState('spot');
  const [codes, setCodes] = useState(loadCodes);
  const [active, setActive] = useState(() => loadCodes()[0]);
  const [period, setPeriod] = useState(30);
  const [spark, setSpark] = useState({});
  const [hist, setHist] = useState(null);
  const [busy, setBusy] = useState(false);
  const [conv, setConv] = useState({ dir: 'twd2fx', amount: '10000', code: 'USD' });

  const load = () => api.fx.latest().then((d) => { setData(d); setErr(''); }).catch((e) => setErr(e.message || '讀取失敗'));
  useEffect(() => { load(); }, [api]); // eslint-disable-line react-hooks/exhaustive-deps
  const byCode = useMemo(() => Object.fromEntries((data?.rates || []).map((r) => [r.code, r])), [data]);
  const shown = codes.filter((c) => byCode[c]);
  const others = (data?.rates || []).map((r) => r.code).filter((c) => !codes.includes(c));
  // 迷你走勢：顯示中的幣別各取 30 日
  useEffect(() => {
    if (!data) return;
    let alive = true;
    Promise.all(shown.map((c) => api.fx.history(c, 30).then((p) => [c, p]).catch(() => [c, []]))).then((l) => alive && setSpark(Object.fromEntries(l)));
    return () => { alive = false; };
  }, [data, codes.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!active) return undefined;
    let alive = true; setHist(null);
    api.fx.history(active, period).then((p) => alive && setHist(p)).catch(() => alive && setHist([]));
    return () => { alive = false; };
  }, [api, active, period]);

  const setList = (v) => { setCodes(v); saveCodes(v); if (!v.includes(active)) setActive(v[0]); };
  const refresh = async () => {
    setBusy(true);
    try { const r = await api.fx.refresh(); toast(r?.synced ? (r.status?.ok === false ? `更新失敗：${r.status.error}，顯示最後一次有效資料` : '已更新匯率') : '剛更新過，顯示目前資料'); await load(); } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };

  const st = data?.status || {};
  const date = data?.rates?.[0]?.date;
  const stDetail = [st.quotedAt && `臺灣銀行掛牌時間：${new Date(st.quotedAt).toLocaleString('zh-TW', { hour12: false })}`, date && `牌告日期：${date}`,
    st.lastOkAt && `最後成功同步：${new Date(st.lastOkAt).toLocaleString('zh-TW', { hour12: false })}`, st.ok === false && `最近一次更新失敗：${st.error || ''}（顯示最後一次有效資料）`].filter(Boolean);
  const actions = (
    <Stack direction="row" alignItems="center" gap={1}>
      {data && <UpdatedAt at={st.at || null} text={data.rates.length ? '' : '尚無資料'} warn={st.ok === false} detail={stDetail} />}
      {st.canRefresh && <Button size="small" startIcon={<SyncSpin spin={busy} />} onClick={refresh} disabled={busy}>更新</Button>}
    </Stack>
  );
  const cr = byCode[conv.code]; const result = cr ? convert(conv.amount, conv.dir, cr.rate, mode) : null;
  const act = byCode[active]; const pts = seriesOf(hist, mode);

  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={[{ label: 'AI工具' }, { label: '匯率資訊' }]} title="匯率資訊" actions={actions} />
      <Stack gap={2} sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12 }}>
        {!IS_SUPABASE && <Alert severity="warning" sx={{ '& .MuiAlert-message': { fontSize: 13.5 } }}><b>預覽模式</b>・匯率為示範數值，不是臺灣銀行實際牌告。</Alert>}
        {err && <Alert severity={/資料庫尚未更新/.test(err) ? 'warning' : 'error'}>{err}</Alert>}
        {st.ok === false && <Alert severity="warning">最近一次更新失敗（{st.error}），目前顯示最後一次有效資料。</Alert>}
        {data && !data.rates.length && <Alert severity="info">尚未取得臺灣銀行牌告匯率，平日 09:00–16:00 每 30 分鐘自動更新。</Alert>}

        <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
          <ToggleButtonGroup exclusive size="small" value={mode} onChange={(_, v) => v && setMode(v)} aria-label="匯率種類" sx={{ '& .MuiToggleButton-root': { px: 2, height: 36 } }}>
            <ToggleButton value="spot">即期</ToggleButton><ToggleButton value="cash">現金</ToggleButton>
          </ToggleButtonGroup>
          <Typography fontSize={12.5} color="text.secondary" sx={{ ml: { sm: 1 } }}>銀行買入＝外幣換台幣・銀行賣出＝台幣換外幣・漲跌以銀行賣出價和前一營業日比較</Typography>
        </Stack>

        {/* 幣別卡片 */}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(5, minmax(0, 1fr))' }, gap: { xs: 1, sm: 1.5 } }} aria-label="幣別">
          {!data && [0, 1, 2, 3, 4].map((i) => <Skeleton key={i} variant="rounded" height={132} />)}
          {shown.map((c) => {
            const r = byCode[c]; const q = quoteOf(r.rate, mode); const ch = changeOf(r.rate, r.prev, mode); const on = c === active;
            return (
              <Paper key={c} variant="outlined" sx={{ borderRadius: 1.5, position: 'relative', borderColor: on ? 'primary.main' : 'divider', boxShadow: on ? (t) => `0 0 0 1px ${t.palette.primary.main}` : 'none' }}>
                <ButtonBase onClick={() => setActive(c)} aria-pressed={on} aria-label={`${name(c)} 走勢`} sx={{ display: 'block', width: '100%', textAlign: 'left', p: 1.5, borderRadius: 1.5 }}>
                  <Stack direction="row" alignItems="center" gap={1} pr={2.5}>
                    <Typography fontWeight={650} fontSize={14} noWrap flex={1} minWidth={0}>{BOT_NAMES[c] || c}<Box component="span" sx={{ color: 'text.secondary', fontWeight: 500, fontSize: 12, ml: 0.5 }}>{c}</Box></Typography>
                    <Change c={ch} />
                  </Stack>
                  <Stack direction="row" gap={1} mt={1}>
                    <Box flex={1} minWidth={0}><Typography fontSize={11.5} color="text.secondary">銀行買入</Typography><Typography fontSize={{ xs: 14.5, sm: 16 }} fontWeight={700} noWrap sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtRate(q.buy)}</Typography></Box>
                    <Box flex={1} minWidth={0}><Typography fontSize={11.5} color="text.secondary">銀行賣出</Typography><Typography fontSize={{ xs: 14.5, sm: 16 }} fontWeight={700} noWrap sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtRate(q.sell)}</Typography></Box>
                  </Stack>
                  <Box mt={0.75}><Spark points={seriesOf(spark[c], mode)} up={ch ? (ch.pct > 0 ? true : ch.pct < 0 ? false : null) : null} /></Box>
                  {q.buy == null && q.sell == null && <Typography fontSize={11.5} color="text.hint">臺灣銀行沒有{mode === 'cash' ? '現金' : '即期'}報價</Typography>}
                </ButtonBase>
                {codes.length > 1 && <Tooltip title="移除"><ButtonBase onClick={() => setList(codes.filter((x) => x !== c))} aria-label={`移除 ${name(c)}`} sx={{ position: 'absolute', top: 8, right: 6, p: 0.25, borderRadius: 1, color: 'text.disabled' }}><CloseIcon sx={{ fontSize: 16 }} /></ButtonBase></Tooltip>}
              </Paper>
            );
          })}
          {data && others.length > 0 && (
            <TextField select size="small" value="" label="新增幣別" onChange={(e) => { const v = [...codes, e.target.value]; setList(v); setActive(e.target.value); }}
              slotProps={{ select: { IconComponent: AddIcon } }} sx={{ alignSelf: 'start' }}>
              {others.map((c) => <MenuItem key={c} value={c}>{name(c)}</MenuItem>)}
            </TextField>
          )}
        </Box>

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 2fr) minmax(0, 1fr)' }, gap: 2 }}>
          {/* 走勢 */}
          <Paper variant="outlined" sx={{ borderRadius: 1.5, p: 2 }} component="section" aria-label="匯率走勢">
            <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" mb={1}>
              <Typography fontWeight={650} fontSize={15} flex={1}>{active ? `${name(active)}・銀行賣出（${mode === 'cash' ? '現金' : '即期'}）` : '走勢'}</Typography>
              <ToggleButtonGroup exclusive size="small" value={period} onChange={(_, v) => v && setPeriod(v)} aria-label="期間" sx={{ '& .MuiToggleButton-root': { px: 1.25, height: 32, fontSize: 13 } }}>
                {PERIODS.map(([k, l]) => <ToggleButton key={k} value={k}>{l}</ToggleButton>)}
              </ToggleButtonGroup>
            </Stack>
            {!hist ? <Skeleton variant="rounded" height={180} /> : <LineChart points={pts} digits={digitsOf(pts[0]?.[1])} label={active ? name(active) : ''} unit="TWD" />}
            {hist && hist.length > 0 && <Typography fontSize={12} color="text.hint" mt={0.5}>{pts.length} 個營業日・{pts[0]?.[0]} ～ {pts[pts.length - 1]?.[0]}{act ? `・最新 ${act.date}` : ''}</Typography>}
          </Paper>

          {/* 換算 */}
          <Paper variant="outlined" sx={{ borderRadius: 1.5, p: 2 }} component="section" aria-label="匯率換算">
            <Typography fontWeight={650} fontSize={15} mb={1.5}>換算</Typography>
            <Stack gap={1.5}>
              <TextField select size="small" label="外幣" value={conv.code} onChange={(e) => setConv((x) => ({ ...x, code: e.target.value }))}>
                {(data?.rates || []).map((r) => <MenuItem key={r.code} value={r.code}>{name(r.code)}</MenuItem>)}
              </TextField>
              <Stack direction="row" alignItems="center" gap={1}>
                <TextField size="small" type="number" label={conv.dir === 'twd2fx' ? '台幣金額' : `${BOT_NAMES[conv.code] || conv.code}金額`} value={conv.amount}
                  onChange={(e) => setConv((x) => ({ ...x, amount: e.target.value }))} inputProps={{ min: 0, step: 'any' }} fullWidth />
                <Tooltip title="對調方向"><ButtonBase onClick={() => setConv((x) => ({ ...x, dir: x.dir === 'twd2fx' ? 'fx2twd' : 'twd2fx' }))} aria-label="對調換算方向"
                  sx={{ p: 1, borderRadius: 1, border: 1, borderColor: 'divider' }}><SwapHorizIcon fontSize="small" /></ButtonBase></Tooltip>
              </Stack>
              <Box sx={{ bgcolor: 'action.hover', borderRadius: 1, p: 1.5 }} aria-live="polite">
                <Typography fontSize={12.5} color="text.secondary">{conv.dir === 'twd2fx' ? `可換到 ${BOT_NAMES[conv.code] || conv.code}` : '可換到台幣'}</Typography>
                <Typography fontSize={22} fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }} data-testid="fx-result">
                  {result?.value != null ? result.value.toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}
                </Typography>
                <Typography fontSize={12} color="text.hint">
                  {result?.rate != null ? `以${mode === 'cash' ? '現金' : '即期'}${result.side === 'sell' ? '銀行賣出' : '銀行買入'} ${fmtRate(result.rate)} 計算` : `臺灣銀行沒有${mode === 'cash' ? '現金' : '即期'}報價`}
                </Typography>
              </Box>
            </Stack>
          </Paper>
        </Box>

        <Typography fontSize={12} color="text.hint">
          資料來源：<Link href={SOURCE_URL} target="_blank" rel="noopener noreferrer">臺灣銀行牌告匯率</Link>・平日 09:00–16:00 每 30 分鐘更新・僅供參考，實際交易以銀行交易時的匯率為準。
        </Typography>
      </Stack>
    </Box>
  );
}
