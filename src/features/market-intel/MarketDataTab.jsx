// 市場數據分頁：只顯示追蹤主題勾選的指標、上市公司與產業
// - 核心結論（最多 3 點）由程式依期間變化計算，不經 AI、不預測
// - 期間比較：與前一個同長度期間對照（虛線）
// - 列表只顯示重點數值，點選展開圖表與來源
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, FormControlLabel, Paper, Stack, Switch, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import LineChart from './LineChart';
import { Panel, Row, Conclusions, SyncSpin, UpdatedAt } from './miUi';
import { CUSTOMS_SOURCE, GOLD_SOURCE, MIN_POINTS, OIL_SOURCE, PERIODS, change, licensedSeries, revenueCompare, syncNotes, digitsOf, fmtNum, fmtPct, fmtRevenue, previousRange, rangeOf, topMoves } from './intel';

const LOW_FREQ = ['wb', 'customs']; // 世界銀行（每月）、關務署（每旬）

export default function MarketDataTab({ api, topic, canManage, industryName = {} }) {
  const [period, setPeriod] = useState('3m');
  const [compare, setCompare] = useState(false);
  const [indicators, setIndicators] = useState([]);
  const [series, setSeries] = useState(null);
  const [prevSeries, setPrevSeries] = useState([]);
  const [wide, setWide] = useState([]); // 近 3 年：月資料（黃金）、旬資料（報關匯率）點數少，固定看長期
  const [revenue, setRevenue] = useState([]);
  const [industryRows, setIndustryRows] = useState([]);
  const [open, setOpen] = useState({});
  const [err, setErr] = useState('');
  const [sync, setSync] = useState(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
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
    ]).then(async ([cur, prev, rev]) => {
      const c = licensedSeries(cur);
      // 近 3 年只補抓低頻指標（月、旬資料，或期間內沒有點的指標），每日指標不重抓（實測 6 個指標 133KB → 只抓需要的）
      const low = period === '3y' ? [] : keys.filter((k) => { const x = c.find((y) => y.key === k); return !x?.points?.length || x.points.some((pt) => LOW_FREQ.includes(pt?.[2]?.src)); });
      const w = low.length ? licensedSeries(await api.intel.series(low, { from: revFrom, to: range.to })) : [];
      if (!alive) return;
      setSeries(c); setPrevSeries(licensedSeries(prev)); setRevenue(licensedSeries(rev)); setWide(period === '3y' ? c : w);
    })
      .catch((e) => alive && setErr(e.message || '讀取失敗'));
    return () => { alive = false; };
  }, [api, topic, range, compare, tick]); // eslint-disable-line react-hooks/exhaustive-deps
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
  // 匯率、原油、黃金的同步若被暫停（FinMind 授權），在更新時間旁顯示警示與原因
  // 指標說明（note）描述的是指標預設來源；改用其他來源（例如美元改用中央銀行）時只顯示實際來源，不附說明
  const fxNote = syncNotes(sync?.runs?.find((r) => r.dataset === 'fx_commodity' && r.status === 'done')?.warning);
  const pending = !!sync?.runs?.some((r) => r.status === 'queued' || r.status === 'running');
  const syncRef = useRef(sync); syncRef.current = sync;
  const requestSync = async () => { setBusy(true); try { await api.intel.requestSync(); setSync(await api.intel.syncStatus()); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  // 同步排隊或執行中：每 5 秒查詢一次，完成後更新時間與數據自動刷新
  // 一直停在「排隊中」（Worker 沒被喚醒）：每 30 秒再喚醒一次，最多 8 次；已在執行就不喚醒（喚醒服務本身 60 秒內不重複啟動）
  useEffect(() => {
    if (!pending) return undefined;
    let tries = 0;
    const w = setInterval(() => {
      const runs = syncRef.current?.runs || [];
      if (tries < 8 && runs.some((r) => r.status === 'queued') && !runs.some((r) => r.status === 'running')) { tries++; api.intel.wake?.(); }
    }, 30_000);
    return () => clearInterval(w);
  }, [pending, api]);
  useEffect(() => {
    if (!pending) return undefined;
    const t = setInterval(() => api.intel.syncStatus().then((s) => { setSync(s); if (!s.runs?.some((r) => r.status === 'queued' || r.status === 'running')) { api.intel.indicators().then(setIndicators).catch(() => {}); setTick((n) => n + 1); } }).catch(() => {}), 5000);
    return () => clearInterval(t);
  }, [pending, api]);

  if (!topic) return null;
  const nothing = !keys.length && !companies.length && !topic.industries.length;
  return (
    <Stack gap={2}>
      <Conclusions loading={!series} items={conclusions} empty={nothing ? '這個主題還沒有選擇指標、上市公司或產業，請編輯追蹤主題。' : '資料不足，尚無法比較期間變化。'} />

      {err && <Alert severity="error">{err}</Alert>}
      <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
      <Stack direction="row" alignItems="center" columnGap={2.5} rowGap={1} flexWrap="wrap" sx={{ px: 2, py: 1.25 }}>
        <ToggleButtonGroup exclusive size="small" value={period} onChange={(_, x) => x && setPeriod(x)} aria-label="期間">
          {PERIODS.map(([k, l]) => <ToggleButton key={k} value={k} sx={{ px: 1.25, py: 0.25, fontSize: 13 }}>{l}</ToggleButton>)}
        </ToggleButtonGroup>
        <FormControlLabel sx={{ m: 0, gap: 0.75 }} control={<Switch size="small" checked={compare} onChange={(e) => setCompare(e.target.checked)} />} label={<Typography fontSize={13}>比較前期</Typography>} />
        <Stack direction="row" alignItems="center" gap={1} sx={{ ml: 'auto' }}>
          <UpdatedAt at={lastRun?.finishedAt} text={busy || pending ? '更新中…' : lastRun ? '' : '尚未更新'} warn={fxNote.warn} detail={fxNote.lines} />
          {canManage && <Button size="small" startIcon={<SyncSpin spin={busy || pending} />} onClick={requestSync} disabled={busy || pending}>更新</Button>}
        </Stack>
      </Stack>

      {!!keys.length && (
        <Panel flat title="匯率與原物料">
          {!series ? <Stack alignItems="center" py={2}><CircularProgress size={20} /></Stack> : keys.map((k) => {
            const ind = byKey[k]; const w = wide.find((x) => x.key === k);
            // 低頻資料（世界銀行每月、關務署每旬）：期間內點數太少，改看近 3 年，漲跌改為「較上月／較上旬」
            const freq = { wb: '月', customs: '旬' }[w?.points?.[w.points.length - 1]?.[2]?.src];
            const s = freq ? w : series.find((x) => x.key === k); const p = freq ? null : prevSeries.find((x) => x.key === k);
            const last = s?.points?.[s.points.length - 1]; const d = last ? digitsOf(last[1]) : 2;
            const c = freq ? change(s.points.slice(-2)) : change(s?.points);
            const when = !last ? '' : freq === '月' ? `${last[0].slice(0, 4)} 年 ${Number(last[0].slice(5, 7))} 月平均` : freq === '旬' ? `${last[2].period.slice(0, 7)} ${last[2].period.slice(7)}` : last[0];
            return (
              <Row key={k} id={`mi-${k}`} open={!!open[k]} onToggle={() => toggle(k)} name={ind?.name || k}
                sub={last ? `${when}・${ind?.unit || ''}${last[2]?.basis === 'cash' ? '・現金賣出' : ''}${freq ? `・每${freq}更新` : ''}` : s?.paused ? '暫停（資料來源未取得商用授權）' : '尚無資料'}
                value={last ? fmtNum(last[1], d) : '—'} delta={c?.pct}
                deltaLabel={c ? (freq ? `較上${freq} ${fmtPct(c.pct)}` : `期間 ${fmtPct(c.pct)}`) : s?.paused ? '' : '資料不足'}>
                {!s?.paused && <LineChart points={s?.points} prev={compare ? p?.points : null} digits={d} label={ind?.name} unit={ind?.unit} />}
                <Typography fontSize={11.5} color="text.hint" mt={0.5}>{s?.paused ? '已暫停同步，暫停前的資料不顯示' : <>來源：{s?.source || ind?.source}{s?.source === CUSTOMS_SOURCE ? '（臺灣銀行賣出匯率，每旬公告一次，點的日期為該旬第一天）' : s?.source === OIL_SOURCE ? '（現貨價，約延遲數個工作天）' : s?.source === GOLD_SOURCE ? '（月平均價，每月初公布上個月；CC BY 4.0）' : ind?.note && (!s?.source || s.source === ind.source) ? `（${ind.note}）` : ''}{freq ? `；每${freq}一筆，圖表固定顯示近 3 年` : compare ? '；虛線為前一期間' : ''}</>}</Typography>
              </Row>
            );
          })}
        </Panel>
      )}

      {!!companies.length && (
        <Panel flat title="上市公司月營收" hint="公司依規定公告的月營收（臺灣證券交易所）；增減率為官方公布值">
          {!series ? <Stack alignItems="center" py={2}><CircularProgress size={20} /></Stack> : companies.map((code) => {
            const s = revenue.find((x) => x.key === `rev:${code}`); const last = s?.points?.[s.points.length - 1]; const meta = last?.[2] || {};
            return (
              <Row key={code} id={`mi-rev-${code}`} open={!!open[code]} onToggle={() => toggle(code)} name={`${meta.name || code}（${code}）`}
                sub={last ? `${last[0].slice(0, 7)}・${meta.industry || ''}` : '尚無月營收資料'} value={last ? fmtRevenue(last[1]) : '—'}
                delta={meta.yoy} deltaLabel={last ? `年增 ${fmtPct(meta.yoy)}・月增 ${fmtPct(meta.mom)}` : ''}>
                {(s?.points?.length || 0) >= MIN_POINTS ? <LineChart points={s?.points?.map((x) => [x[0].slice(0, 7), x[1] / 1e5])} digits={2} label={`${meta.name || code} 月營收`} unit="億元" />
                  : <RevenueBars data={revenueCompare(last)} label={`${meta.name || code} 月營收比較`} />}
                <Typography fontSize={11.5} color="text.hint" mt={0.5}>來源：{s?.source}；單位億元（原始資料為千元）</Typography>
              </Row>
            );
          })}
        </Panel>
      )}

      {!!topic.industries.length && (
        <Panel flat title="產業消費（電子發票）" hint="財政部電子發票開立金額（電子發票口徑，不等於營業額），與競品分析共用">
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
      </Paper>
    </Stack>
  );
}

// 月營收歷史不足 5 個月時（證交所 OpenAPI 只提供最新一期，之後每月累積）：改以長條比較去年同月、上月、本月
function RevenueBars({ data, label }) {
  if (!data) return null;
  const max = Math.max(...data.bars.map((b) => b[1] || 0)) || 1;
  return (
    <Stack gap={0.75} sx={{ py: 1 }} role="img" aria-label={`${label}：${data.bars.map(([k, v]) => `${k} ${v == null ? '無資料' : fmtRevenue(v)}`).join('、')}`}>
      {data.bars.map(([k, v], i) => (
        <Stack key={k} direction="row" alignItems="center" gap={1}>
          <Typography fontSize={12} color="text.secondary" sx={{ width: 132, flexShrink: 0 }}>{k}</Typography>
          <Box sx={{ flex: 1, minWidth: 0, height: 14, bgcolor: 'action.hover', borderRadius: 0.5, overflow: 'hidden' }}>
            {v != null && <Box sx={{ width: `${Math.max(2, (v / max) * 100)}%`, height: '100%', bgcolor: i === 2 ? 'primary.main' : 'text.disabled', borderRadius: 0.5 }} />}
          </Box>
          <Typography fontSize={12.5} sx={{ width: 76, textAlign: 'right', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{v == null ? '—' : fmtRevenue(v)}</Typography>
        </Stack>
      ))}
      <Typography fontSize={11.5} color="text.hint">累積 {MIN_POINTS} 個月後改為折線圖{data.estimated ? '；上月、去年同月依官方增減率推算' : ''}</Typography>
    </Stack>
  );
}
