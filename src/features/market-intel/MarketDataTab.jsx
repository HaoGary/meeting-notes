// 市場數據分頁：只顯示追蹤主題勾選的指標、上市公司與產業
// - 核心結論（最多 3 點）由程式依期間變化計算，不經 AI、不預測
// - 期間比較：與前一個同長度期間對照（虛線）
// - 列表只顯示重點數值，點選展開圖表與來源
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, ButtonBase, Chip, CircularProgress, Collapse, FormControlLabel, Stack, Switch, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown';
import SyncIcon from '@mui/icons-material/Sync';
import LineChart from './LineChart';
import { PERIODS, change, digitsOf, fmtNum, fmtPct, fmtRevenue, previousRange, rangeOf, topMoves } from './intel';
import { fmtTpe } from '../../utils/format';

const tone = (v) => (v == null ? 'text.secondary' : v > 0 ? 'success.main' : v < 0 ? 'error.main' : 'text.secondary');
const Panel = ({ title, hint, children, action }) => (
  <Box component="section" aria-label={title} sx={{ bgcolor: 'background.paper', borderRadius: 2, border: 1, borderColor: 'divider', overflow: 'hidden' }}>
    <Stack direction="row" alignItems="center" gap={1} sx={{ px: 2, pt: 1.75, pb: hint ? 0.25 : 1 }}>
      <Typography fontWeight={650} fontSize={15} flex={1}>{title}</Typography>{action}
    </Stack>
    {hint && <Typography fontSize={12} color="text.hint" sx={{ px: 2, pb: 1 }}>{hint}</Typography>}
    {children}
  </Box>
);
// 可展開的一列：名稱、主要數值、變化；展開顯示圖表
function Row({ id, open, onToggle, name, sub, value, delta, deltaLabel, children }) {
  return (
    <Box sx={{ borderTop: 1, borderColor: 'divider' }}>
      <ButtonBase onClick={onToggle} aria-expanded={open} aria-controls={`${id}-detail`} sx={{ width: '100%', textAlign: 'left', px: 2, py: 1.25, display: 'flex', gap: 1.5, alignItems: 'center', '&:hover': { bgcolor: 'action.hover' } }}>
        <Box flex={1} minWidth={0}>
          <Typography fontSize={14} fontWeight={600} noWrap>{name}</Typography>
          {sub && <Typography fontSize={12} color="text.hint" noWrap>{sub}</Typography>}
        </Box>
        <Box textAlign="right">
          <Typography fontSize={14} fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
          <Typography fontSize={12} sx={{ color: tone(delta), fontVariantNumeric: 'tabular-nums' }}>{deltaLabel}</Typography>
        </Box>
        <KeyboardArrowDown fontSize="small" sx={{ color: 'text.hint', transition: 'transform .2s', transform: open ? 'rotate(180deg)' : 'none' }} />
      </ButtonBase>
      <Collapse in={open} unmountOnExit id={`${id}-detail`}><Box sx={{ px: 2, pb: 1.5 }}>{children}</Box></Collapse>
    </Box>
  );
}

export default function MarketDataTab({ api, topic, canManage, industryName = {} }) {
  const [period, setPeriod] = useState('3m');
  const [compare, setCompare] = useState(false);
  const [indicators, setIndicators] = useState([]);
  const [series, setSeries] = useState(null);
  const [prevSeries, setPrevSeries] = useState([]);
  const [revenue, setRevenue] = useState([]);
  const [industryRows, setIndustryRows] = useState([]);
  const [open, setOpen] = useState({});
  const [err, setErr] = useState('');
  const [sync, setSync] = useState(null);
  const range = useMemo(() => rangeOf(period), [period]);
  const keys = topic?.indicators || [];
  const companies = topic?.companies || [];

  useEffect(() => { api.intel.indicators().then(setIndicators).catch(() => {}); api.intel.syncStatus().then(setSync).catch(() => {}); }, [api]);
  useEffect(() => {
    if (!topic) return;
    let alive = true; setSeries(null); setErr('');
    const revKeys = companies.map((c) => `rev:${c}`);
    const revFrom = rangeOf('3y').from; // 月營收至少看 3 年（每月一筆）
    Promise.all([
      keys.length ? api.intel.series(keys, range) : [],
      compare && keys.length ? api.intel.series(keys, previousRange(range)) : [],
      revKeys.length ? api.intel.series(revKeys, { from: revFrom, to: range.to }) : [],
    ]).then(([cur, prev, rev]) => { if (!alive) return; setSeries(cur); setPrevSeries(prev); setRevenue(rev); })
      .catch((e) => alive && setErr(e.message || '讀取失敗'));
    return () => { alive = false; };
  }, [api, topic, range, compare]); // eslint-disable-line react-hooks/exhaustive-deps
  // 產業消費（政府電子發票，與競品分析共用 mk_*）：每個產業近 24 個月
  useEffect(() => {
    if (!topic?.industries?.length) { setIndustryRows([]); return undefined; }
    let alive = true;
    Promise.all(topic.industries.map((c) => api.market.trend([c], {}).then((r) => ({ code: c, ...r })).catch(() => null)))
      .then((list) => alive && setIndustryRows(list.filter((x) => x?.rows?.length)));
    return () => { alive = false; };
  }, [api, topic]);

  const byKey = Object.fromEntries(indicators.map((i) => [i.key, i]));
  const moves = topMoves(series || [], indicators);
  const revLatest = revenue.map((s) => ({ key: s.key, last: s.points[s.points.length - 1] })).filter((x) => x.last);
  const bigRev = [...revLatest].filter((x) => x.last[2]?.yoy != null).sort((a, b) => Math.abs(b.last[2].yoy) - Math.abs(a.last[2].yoy))[0];
  const conclusions = [
    ...moves.slice(0, bigRev ? 2 : 3).map((m) => `${m.name}近 ${PERIODS.find((p) => p[0] === period)[1]}${m.pct >= 0 ? '上升' : '下降'} ${Math.abs(m.pct).toFixed(1)}%（${fmtNum(m.first, digitsOf(m.first))} → ${fmtNum(m.last, digitsOf(m.last))}）`),
    ...(bigRev ? [`${bigRev.last[2].name} ${bigRev.last[0].slice(0, 7)} 月營收年${bigRev.last[2].yoy >= 0 ? '增' : '減'} ${Math.abs(bigRev.last[2].yoy).toFixed(1)}%（公司公告）`] : []),
  ];
  const toggle = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const lastRun = sync?.runs?.find((r) => r.status === 'done');
  const requestSync = async () => { try { await api.intel.requestSync(); setSync(await api.intel.syncStatus()); } catch (e) { setErr(e.message); } };

  if (!topic) return null;
  const nothing = !keys.length && !companies.length && !topic.industries.length;
  return (
    <Stack gap={2}>
      <Box component="section" aria-label="核心結論" sx={{ bgcolor: 'primary.light', borderRadius: 2, px: 2, py: 1.5 }}>
        <Typography fontSize={13} fontWeight={650} color="primary.dark" mb={0.5}>核心結論</Typography>
        {!series ? <CircularProgress size={16} /> : conclusions.length ? (
          <Box component="ol" sx={{ m: 0, pl: 2.5, '& li': { fontSize: 14, lineHeight: 1.7 } }}>{conclusions.map((c) => <li key={c}>{c}</li>)}</Box>
        ) : <Typography fontSize={14} color="text.secondary">{nothing ? '這個主題還沒有選擇指標、上市公司或產業，請編輯追蹤主題。' : '資料不足，尚無法比較期間變化。'}</Typography>}
        <Typography fontSize={11.5} color="text.hint" mt={0.5}>依實際數值計算的期間變化，不含預測。</Typography>
      </Box>

      <Stack direction="row" alignItems="center" gap={1.5} flexWrap="wrap">
        <ToggleButtonGroup exclusive size="small" value={period} onChange={(_, x) => x && setPeriod(x)} aria-label="期間">
          {PERIODS.map(([k, l]) => <ToggleButton key={k} value={k} sx={{ px: 1.25, py: 0.25, fontSize: 13 }}>{l}</ToggleButton>)}
        </ToggleButtonGroup>
        <FormControlLabel control={<Switch size="small" checked={compare} onChange={(e) => setCompare(e.target.checked)} />} label={<Typography fontSize={13}>與前一期間比較</Typography>} />
        <Box flex={1} />
        <Typography fontSize={12} color="text.hint">{lastRun ? `指標更新：${fmtTpe(lastRun.finishedAt)}` : '指標尚未同步'}</Typography>
        {canManage && <Button size="small" startIcon={<SyncIcon />} onClick={requestSync}>同步</Button>}
      </Stack>
      {err && <Alert severity="error">{err}</Alert>}

      {!!keys.length && (
        <Panel title="匯率與原物料" hint="匯率為臺灣銀行即期賣出價；原油為現貨價（約延遲一週）">
          {!series ? <Stack alignItems="center" py={2}><CircularProgress size={20} /></Stack> : keys.map((k) => {
            const s = series.find((x) => x.key === k); const p = prevSeries.find((x) => x.key === k); const ind = byKey[k];
            const c = change(s?.points); const last = s?.points?.[s.points.length - 1]; const d = last ? digitsOf(last[1]) : 2;
            return (
              <Row key={k} id={`mi-${k}`} open={!!open[k]} onToggle={() => toggle(k)} name={ind?.name || k} sub={last ? `${last[0]}・${ind?.unit || ''}` : '尚無資料'}
                value={last ? fmtNum(last[1], d) : '—'} delta={c?.pct} deltaLabel={c ? `期間 ${fmtPct(c.pct)}` : '資料不足'}>
                <LineChart points={s?.points} prev={compare ? p?.points : null} digits={d} label={ind?.name} unit={ind?.unit} />
                <Typography fontSize={11.5} color="text.hint" mt={0.5}>來源：{s?.source || ind?.source}{ind?.note ? `（${ind.note}）` : ''}{compare ? '；虛線為前一期間' : ''}</Typography>
              </Row>
            );
          })}
        </Panel>
      )}

      {!!companies.length && (
        <Panel title="上市公司月營收" hint="公司依規定公告的月營收（臺灣證券交易所）；增減率為官方公布值">
          {!series ? <Stack alignItems="center" py={2}><CircularProgress size={20} /></Stack> : companies.map((code) => {
            const s = revenue.find((x) => x.key === `rev:${code}`); const last = s?.points?.[s.points.length - 1]; const meta = last?.[2] || {};
            return (
              <Row key={code} id={`mi-rev-${code}`} open={!!open[code]} onToggle={() => toggle(code)} name={`${meta.name || code}（${code}）`}
                sub={last ? `${last[0].slice(0, 7)}・${meta.industry || ''}` : '尚無月營收資料'} value={last ? fmtRevenue(last[1]) : '—'}
                delta={meta.yoy} deltaLabel={last ? `年增 ${fmtPct(meta.yoy)}・月增 ${fmtPct(meta.mom)}` : ''}>
                <LineChart points={s?.points?.map((x) => [x[0].slice(0, 7), x[1] / 1e5])} digits={2} label={`${meta.name || code} 月營收`} unit="億元" />
                <Typography fontSize={11.5} color="text.hint" mt={0.5}>來源：{s?.source}；單位億元（原始資料為千元）</Typography>
              </Row>
            );
          })}
        </Panel>
      )}

      {!!topic.industries.length && (
        <Panel title="產業消費（電子發票）" hint="財政部電子發票開立金額（電子發票口徑，不等於營業額），與競品分析共用">
          {!industryRows.length ? <Typography fontSize={13} color="text.hint" sx={{ px: 2, pb: 1.5 }}>所選產業沒有電子發票消費資料，或尚未同步。</Typography> : industryRows.map((r) => {
            const last = r.rows[r.rows.length - 1];
            return (
              <Fragment key={r.code}>
                <Row id={`mi-ind-${r.code}`} open={!!open[`i${r.code}`]} onToggle={() => toggle(`i${r.code}`)} name={industryName[r.code] ? `${industryName[r.code]}（${r.code}）` : `產業 ${r.code}`} sub={`最新 ${last.month}`}
                  value={`${(last.amount / 1e8).toLocaleString('zh-TW', { maximumFractionDigits: 1 })} 億`} delta={last.yoy} deltaLabel={`年增 ${fmtPct(last.yoy == null ? null : last.yoy * 100)}`}>
                  <LineChart points={r.rows.map((x) => [x.month, x.amount / 1e8])} digits={1} label={`${industryName[r.code] || r.code} 電子發票金額`} unit="億元" />
                  <Typography fontSize={11.5} color="text.hint" mt={0.5}>來源：{r.sources?.[0]?.name || '消費通路發票統計'}（{r.sources?.[0]?.agency || '財政部'}）</Typography>
                </Row>
              </Fragment>
            );
          })}
        </Panel>
      )}
      {sync?.preview && <Chip size="small" variant="outlined" label="預覽模式：數值為示範資料（非真實數值）" sx={{ alignSelf: 'flex-start' }} />}
    </Stack>
  );
}
