// 市場數據（競品分析 › 市場數據 第三階段）
// 數值全部來自資料庫 RPC（mk_*）計算，前端只格式化與呈現；資料庫沒有的期間或產業一律顯示「資料不足」，不推估。
// 口徑：電子發票開立金額與張數（不等於產業營業額）；縣市為商家所在地。
import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Link, MenuItem, Paper, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import CalendarMonthOutlined from '@mui/icons-material/CalendarMonthOutlined';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import TrendingUp from '@mui/icons-material/TrendingUp';
import LightbulbOutlined from '@mui/icons-material/LightbulbOutlined';
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded';
import InsightsOutlined from '@mui/icons-material/InsightsOutlined';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { useDevice } from '../../hooks/useDevice';
import { Section } from './OverviewTab';
import { Empty } from './common';
import { SourceChip } from './IndustryField';
import { DOC_TABLE_SX } from './doc';
import MarketInsight, { MetricChip, sameCodes } from './MarketInsight';
import { VocBrands, VocNeeds } from './VocSection';
import PositioningSection from './PositioningSection';
import { PriceRangeChart } from './PricingBlocks';
import PopulationSection, { AGE_PRESETS, presetFromAudience } from './PopulationSection';
import { isMarketMode } from './constants';
import { cachedMarket } from './marketCache';
import { ENTRANT_INDEX, UNDERCOUNT } from './marketConstants.js';
import { Card, useChartWidth } from './ui';

export { ENTRANT_INDEX, UNDERCOUNT };

const PERIODS = [['12', '近 12 個月'], ['36', '近 36 個月'], ['all', '全部']];
const INK = '#4f46e5'; // 本期（品牌主色）
const REF = '#6b7280'; // 去年同月（參考線，虛線＋直接標示）

export const fmtMoney = (n) => {
  if (n == null) return '—';
  const a = Math.abs(n);
  if (a >= 1e8) return `${(n / 1e8).toLocaleString('zh-TW', { maximumFractionDigits: a >= 1e10 ? 0 : 1 })} 億`;
  if (a >= 1e4) return `${(n / 1e4).toLocaleString('zh-TW', { maximumFractionDigits: a >= 1e6 ? 0 : 1 })} 萬`;
  return Math.round(n).toLocaleString('zh-TW');
};
const fmtCount = (n) => (n == null ? '—' : n >= 1e8 ? `${(n / 1e8).toFixed(1)} 億` : n >= 1e4 ? `${Math.round(n / 1e4).toLocaleString('zh-TW')} 萬` : n.toLocaleString('zh-TW'));
export const fmtPct = (x, sign = true) => (x == null ? '—' : `${sign && x > 0 ? '+' : ''}${(x * 100).toFixed(1)}%`);
const ymLabel = (s) => (s ? `${s.slice(0, 4)}/${s.slice(5, 7)}` : '—');
const addMonths = (s, n) => { const [y, m] = s.split('-').map(Number); const t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const Pct = ({ x }) => <Box component="span" sx={{ color: x == null ? 'text.disabled' : x >= 0 ? '#047857' : '#b91c1c', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{fmtPct(x)}</Box>;

// 總覽一行品牌口碑摘要（完整比較在競爭態勢）
export function brandBrief(voc) {
  const b = voc?.brands || [];
  if (!b.length) return null;
  return `品牌口碑：${b.map((x) => `${x.name} 消費者來源 ${x.consumer}${x.sufficient ? `（負面 ${x.negative}）` : '・樣本不足'}`).join('、')}`;
}
export const MARKET_TABS = [['overview', '市場總覽'], ['positioning', '品牌定位'], ['needs', '消費需求'], ['people', '客群分布'], ['competition', '競爭態勢']];
// AI 市場洞察卡片的一句結論（程式依數據產生，不經 AI）：發票趨勢、新進業者、消費者最常提到的負面主題
export function marketBrief(o, entrants, voc) {
  const parts = [];
  if (o?.yoyPeriod != null) parts.push(o.yoyPeriod > 0 ? '產業發票金額比去年同期成長' : o.yoyPeriod < 0 ? '產業發票金額比去年同期減少' : '產業發票金額與去年同期持平');
  if (entrants?.previous > 0 && entrants.recent > entrants.previous) parts.push(parts.length ? '新設業者也比前期增加' : '新設業者比前期增加');
  const top = (voc?.themes || []).filter((t) => t.negative > 0).sort((a, b) => b.negative - a.negative)[0];
  const out = parts.length ? `${parts.join('，')}。` : '';
  return `${out}${top ? `${top.topic}是目前公開評論中較值得關注的問題。` : ''}` || '資料不足以判斷市場趨勢。';
}
// 趨勢卡片下方：旺季月份（季節指數最高的 2 個月）
export function peakText(season) {
  const idx = season?.index || [];
  if (!idx.length) return null;
  const peak = [...idx].sort((a, b) => b.index - a.index).slice(0, 2).map((x) => x.month).sort((a, b) => a - b);
  return `${peak.map((m) => `${m} 月`).join('、')}為相對旺季`;
}
// 新進業者：前 12 個月與近 12 個月兩根長條
function EntrantBars({ data }) {
  const max = Math.max(1, data.previous, data.recent);
  const bar = (n, label, color) => (
    <Stack alignItems="center" justifyContent="flex-end" sx={{ height: '100%', flex: 1 }}>
      <Typography fontSize={15} fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{n.toLocaleString('zh-TW')} 家</Typography>
      <Box sx={{ width: '56%', maxWidth: 96, height: `${(n / max) * 120}px`, bgcolor: color, borderRadius: '4px 4px 0 0', mt: 0.5 }} />
      <Typography fontSize={13.5} color="text.secondary" mt={0.75}>{label}</Typography>
    </Stack>
  );
  return <Stack direction="row" gap={2} sx={{ height: 190 }} role="img" aria-label={`新設業者：前 12 個月 ${data.previous} 家、近 12 個月 ${data.recent} 家`}>{bar(data.previous, '前 12 個月', '#c4c1f5')}{bar(data.recent, '近 12 個月', INK)}</Stack>;
}
// 潛在客群人口：依目標客群年齡層的前 5 個縣市
function PopTop({ api, audience }) {
  const preset = presetFromAudience(audience) || AGE_PRESETS[0];
  const [d, setD] = useState(undefined);
  useEffect(() => {
    if (!api.market.population) { setD(null); return undefined; }
    let live = true;
    cachedMarket(api, 'population', null, preset[2], preset[3]).then((r) => live && setD(r?.hasData ? r : null)).catch(() => live && setD(null));
    return () => { live = false; };
  }, [api, preset[2], preset[3]]); // eslint-disable-line react-hooks/exhaustive-deps
  if (d === undefined) return <CircularProgress size={20} />;
  if (!d) return <Typography fontSize={13.5} color="text.secondary">尚未同步人口資料。</Typography>;
  const top = d.counties.slice(0, 5); const max = Math.max(1, ...top.map((c) => c.target || 0));
  const fmt = (n) => (n >= 1e4 ? `${Number((n / 1e4).toFixed(n >= 1e6 ? 0 : 1)).toLocaleString('zh-TW')}萬` : n.toLocaleString('zh-TW'));
  return (
    <Box>
      {preset[0] !== 'all' && <Typography fontSize={12.5} color="text.secondary" mb={1}>目標客群：{preset[1]}</Typography>}
      <Stack gap={1}>
        {top.map((c) => (
          <Stack key={c.county} direction="row" alignItems="center" gap={1}>
            <Typography fontSize={13.5} sx={{ width: 52, flex: 'none' }}>{c.county}</Typography>
            <Box flex={1} sx={{ height: 8, borderRadius: 4, bgcolor: '#f3f4f6' }}><Box sx={{ width: `${(c.target / max) * 100}%`, height: '100%', borderRadius: 4, bgcolor: INK }} /></Box>
            <Typography fontSize={12.5} sx={{ width: 52, flex: 'none', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmt(c.target)}</Typography>
          </Stack>
        ))}
      </Stack>
      <Typography fontSize={12.5} color="text.secondary" mt={1.25}>前 5 名・共 {d.counties.length} 個縣市</Typography>
    </Box>
  );
}

// 市場概況的一句結論（程式依數據產生，不經 AI）：趨勢方向、淡旺季
const MONTHS = (xs) => xs.map((m) => `${m} 月`).join('、');
export function overviewLead(o, season, period) {
  const idx = season?.index || [];
  const peak = idx.length ? [...idx].sort((a, b) => b.index - a.index).slice(0, 2).map((x) => x.month).sort((a, b) => a - b) : [];
  const low = idx.length ? [...idx].sort((a, b) => a.index - b.index).slice(0, 2).map((x) => x.month).sort((a, b) => a - b) : [];
  const parts = [];
  if (o.yoyPeriod != null) parts.push(`${period === '12' ? '近 12 個月' : '這段期間'}比去年同期${o.yoyPeriod >= 0 ? '成長' : '減少'} ${fmtPct(Math.abs(o.yoyPeriod), false)}`);
  if (peak.length) parts.push(`旺季在 ${MONTHS(peak)}，淡季在 ${MONTHS(low)}`);
  return `${parts.join('；') || '資料不足以判斷趨勢'}。`; // 低估提醒已在頁首顯示，不重複
}

// ── 指標 ──
function Kpi({ label, value, sub }) {
  return (
    <Card>
      <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
      <Typography fontSize={{ xs: 20, sm: 24 }} fontWeight={700} lineHeight={1.3} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
      {sub && <Typography fontSize={12.5} color="text.secondary" mt={0.25}>{sub}</Typography>}
    </Card>
  );
}

// ── 每月趨勢：本期實線、去年同月虛線（同一軸，金額）；滑過顯示數值；可切換表格 ──
function TrendChart({ rows, compact }) {
  const [hover, setHover] = useState(null);
  const [box, W] = useChartWidth(compact ? 360 : 720); // 座標寬度＝容器實際寬度（文字不縮放）
  // 高度依寬度等比例（與原本版面相同），文字不縮放
  const H = Math.round(Math.min(360, Math.max(200, W * (compact ? 0.61 : 0.36)))), L = compact ? 48 : 56, R = compact ? 52 : 64, T = 16, B = 28;
  const max = Math.max(1, ...rows.flatMap((r) => [r.amount, r.amountLastYear || 0]));
  const step = 10 ** Math.floor(Math.log10(max)); const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: 5 }, (_, i) => (top / 4) * i);
  // 座標軸統一單位（億或萬），避免「5,000 萬」這類長字被裁切
  const unit = top >= 1e8 ? [1e8, '億'] : top >= 1e4 ? [1e4, '萬'] : [1, ''];
  const axis = (v) => (v === 0 ? '0' : `${Number((v / unit[0]).toFixed(2)).toLocaleString('zh-TW')}${unit[1] ? ` ${unit[1]}` : ''}`);
  const x = (i) => L + (rows.length <= 1 ? 0 : (i * (W - L - R)) / (rows.length - 1));
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const path = (k) => rows.map((r, i) => (r[k] == null ? null : `${x(i)},${y(r[k])}`)).reduce((acc, p) => {
    if (!p) return { d: acc.d, pen: false };
    return { d: `${acc.d}${acc.pen ? 'L' : 'M'}${p}`, pen: true };
  }, { d: '', pen: false }).d;
  const every = rows.length > 24 ? (compact ? 12 : 6) : compact ? 6 : 3;
  const last = rows.length - 1;
  const lastLy = [...rows].reverse().findIndex((r) => r.amountLastYear != null);
  const h = hover != null ? rows[hover] : null;
  return (
    <Box ref={box} sx={{ position: 'relative' }}>
      <Box component="svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="每月電子發票金額與去年同月比較" sx={{ width: '100%', height: 'auto', display: 'block' }}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - b.left) / b.width) * W; const i = Math.round(((px - L) / (W - L - R)) * last); setHover(i >= 0 && i <= last ? i : null); }}>
        {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#e5e7eb" /><text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="11.5" fill="#4b5563">{axis(t)}</text></g>)}
        {rows.map((r, i) => (i % every === 0 || i === last) && <text key={r.month} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11.5" fill="#4b5563">{ymLabel(r.month)}</text>)}
        <path d={path('amountLastYear')} fill="none" stroke={REF} strokeWidth="2" strokeDasharray="5 4" />
        <path d={path('amount')} fill="none" stroke={INK} strokeWidth="2" />
        {/* 線尾直接標示（取代圖例） */}
        {(() => {
          // 兩條線尾端太近時上下錯開，避免文字重疊
          const a = y(rows[last].amount); const b = lastLy >= 0 ? y(rows[last - lastLy].amountLastYear) : null;
          let ya = a + 4; let yb = b != null ? b + 4 : null;
          if (yb != null && Math.abs(ya - yb) < 14) { if (a <= b) { ya = (a + b) / 2 - 4; yb = (a + b) / 2 + 12; } else { ya = (a + b) / 2 + 12; yb = (a + b) / 2 - 4; } }
          return <>
            <text x={x(last) + 6} y={ya} fontSize="11.5" fontWeight="600" fill="#111827">本期</text>
            {yb != null && <text x={x(last - lastLy) + 6} y={yb} fontSize="11.5" fill="#4b5563">{compact ? '去年' : '去年同月'}</text>}
          </>;
        })()}
        {h && <g pointerEvents="none"><line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="#9ca3af" />
          <circle cx={x(hover)} cy={y(h.amount)} r="4.5" fill={INK} stroke="#fff" strokeWidth="2" />
          {h.amountLastYear != null && <circle cx={x(hover)} cy={y(h.amountLastYear)} r="4" fill={REF} stroke="#fff" strokeWidth="2" />}</g>}
      </Box>
      {h && (
        <Box role="status" sx={{ position: 'absolute', top: 8, left: `${Math.min(70, Math.max(8, (x(hover) / W) * 100 - 10))}%`, bgcolor: '#fff', border: '1px solid #e5e7eb', borderRadius: 1, px: 1.25, py: 0.75, boxShadow: 1, pointerEvents: 'none', minWidth: 150 }}>
          <Typography fontSize={12.5} fontWeight={700}>{ymLabel(h.month)}</Typography>
          <Typography fontSize={12.5}>金額 {fmtMoney(h.amount)} 元</Typography>
          <Typography fontSize={12.5} color="text.secondary">去年同月 {fmtMoney(h.amountLastYear)}{h.amountLastYear != null && <>（<Pct x={h.yoy} />）</>}</Typography>
          <Typography fontSize={12.5} color="text.secondary">張數 {fmtCount(h.invoices)}・平均 {fmtMoney(h.avgPerInvoice)} 元</Typography>
        </Box>
      )}
    </Box>
  );
}

// ── 淡旺季：年 × 月熱力表（單一色相，深淺 = 金額），最後一列為季節指數（只用完整年度） ──
function Seasonality({ data, compact }) {
  const years = [...new Set(data.cells.map((c) => c.year))].sort();
  const max = Math.max(1, ...data.cells.map((c) => c.amount));
  const cell = (y, m) => data.cells.find((c) => c.year === y && c.month === m);
  const shade = (v) => `rgba(79, 70, 229, ${0.08 + 0.72 * (v / max)})`;
  const idx = data.index || [];
  const peak = idx.length ? [...idx].sort((a, b) => b.index - a.index).slice(0, 2).map((x) => x.month) : [];
  const low = idx.length ? [...idx].sort((a, b) => a.index - b.index).slice(0, 2).map((x) => x.month) : [];
  return (
    <Box>
      <Box sx={{ overflowX: 'auto' }}>
        <Table size="small" sx={{ minWidth: compact ? 0 : 640, tableLayout: 'fixed', '& td, & th': { px: compact ? 0.25 : 0.75, py: 0.75, textAlign: 'center', fontSize: compact ? 10.5 : 12.5, border: '1px solid #fff', fontVariantNumeric: 'tabular-nums' } }} aria-label="各月份電子發票金額">
          <TableHead><TableRow><TableCell sx={{ width: compact ? 36 : 64, bgcolor: '#f3f4f6' }} /> {Array.from({ length: 12 }, (_, i) => <TableCell key={i} sx={{ bgcolor: '#f3f4f6', fontWeight: 700 }}>{i + 1}{compact ? '' : ' 月'}</TableCell>)}</TableRow></TableHead>
          <TableBody>
            {years.map((y) => (
              <TableRow key={y}>
                <TableCell sx={{ fontWeight: 600, bgcolor: '#f3f4f6' }}>{compact ? String(y).slice(2) : y}</TableCell>
                {Array.from({ length: 12 }, (_, i) => { const c = cell(y, i + 1); return (
                  <Tooltip key={i} title={c ? `${y}/${String(i + 1).padStart(2, '0')}：${fmtMoney(c.amount)} 元・${fmtCount(c.invoices)} 張` : '沒有資料'}>
                    <TableCell sx={{ bgcolor: c ? shade(c.amount) : '#fafafa', color: c && c.amount / max > 0.55 ? '#fff' : 'text.primary' }}>{c ? (compact ? '' : fmtMoney(c.amount)) : ''}</TableCell>
                  </Tooltip>
                ); })}
              </TableRow>
            ))}
            {idx.length > 0 && (
              <TableRow>
                <TableCell sx={{ fontWeight: 700, bgcolor: '#f3f4f6' }}>{compact ? '指數' : '季節指數'}</TableCell>
                {idx.map((x) => <TableCell key={x.month} sx={{ fontWeight: 700, bgcolor: '#fff', borderTop: '2px solid #e5e7eb !important', color: peak.includes(x.month) ? '#047857' : low.includes(x.month) ? '#b91c1c' : 'text.primary' }}>{x.index.toFixed(2)}</TableCell>)}
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Box>
      <Typography fontSize={12.5} color="text.secondary" mt={1}>
        {idx.length
          ? <>季節指數 = 該月平均 ÷ 全年月平均（以完整年度 {data.completeYears.join('、')} 計算）。旺季：{peak.map((m) => `${m} 月`).join('、')}；淡季：{low.map((m) => `${m} 月`).join('、')}。</>
          : '完整年度不足，暫不計算季節指數。'}
      </Typography>
    </Box>
  );
}

// ── 縣市（商家所在地） ──
function Cities({ data, compact }) {
  const [all, setAll] = useState(false);
  const list = all ? data.rows : data.rows.slice(0, 10);
  const maxShare = Math.max(...data.rows.map((r) => r.share || 0), 0.0001);
  return (
    <Box sx={{ ...DOC_TABLE_SX, ...(compact ? { '& td, & th': { px: '8px !important' } } : {}) }}>
      <Table size="small" aria-label="各縣市電子發票金額" sx={compact ? { tableLayout: 'fixed', width: '100%' } : undefined}>
        <TableHead><TableRow><TableCell sx={{ width: compact ? 30 : 40 }}>#</TableCell><TableCell sx={{ width: compact ? 64 : 120 }}>縣市</TableCell><TableCell>金額（元）</TableCell><TableCell sx={{ width: compact ? 64 : 76 }}>YoY</TableCell>{!compact && <TableCell sx={{ width: 120 }}>平均每張（元）</TableCell>}</TableRow></TableHead>
        <TableBody>
          {list.map((r) => (
            <TableRow key={r.cityCode}>
              <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.rank}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.city}</TableCell>
              <TableCell>
                {compact ? (
                  // 手機：金額與占比上下兩行，占比條放在下方，不撐寬表格
                  <Box minWidth={0}>
                    <Typography fontSize={13.5} sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(r.amount)}<Box component="span" color="text.secondary" sx={{ fontSize: 12.5, ml: 0.5 }}>{fmtPct(r.share, false)}</Box></Typography>
                    <Box sx={{ mt: 0.5, height: 4, bgcolor: '#e5e7eb', borderRadius: 2, overflow: 'hidden' }} aria-hidden><Box sx={{ width: `${(r.share / maxShare) * 100}%`, height: '100%', bgcolor: INK }} /></Box>
                  </Box>
                ) : (
                  <Stack direction="row" alignItems="center" gap={1}>
                    <Box sx={{ flex: 'none', width: 120, height: 8, bgcolor: '#e5e7eb', borderRadius: 4, overflow: 'hidden' }} aria-hidden><Box sx={{ width: `${(r.share / maxShare) * 100}%`, height: '100%', bgcolor: INK, borderRadius: 4 }} /></Box>
                    <Typography fontSize={13.5} sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{fmtMoney(r.amount)}<Box component="span" color="text.secondary" sx={{ fontSize: 12.5 }}>（{fmtPct(r.share, false)}）</Box></Typography>
                  </Stack>
                )}
              </TableCell>
              <TableCell><Pct x={r.yoy} /></TableCell>
              {!compact && <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(r.avgPerInvoice)}</TableCell>}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {data.rows.length > 10 && <Button size="small" onClick={() => setAll(!all)} sx={{ mt: 1 }}>{all ? '只顯示前 10 名' : `顯示全部 ${data.rows.length} 個縣市`}</Button>}
    </Box>
  );
}

// ── 新進入者：近 24 個月每月新設立家數（稅籍登記），前 12 個月淺色、近 12 個月深色 ──
// 新進業者與競爭趨勢：KPI、每月同期比較（可切換累計）、地區分布、相對全部行業基準、程式產生的一句洞察
// 全部由 mk_new_entrants 的數字計算（不經 AI）；新設家數不等於競爭強度
const PREV_C = '#c7c4f5';
const CITY_C = [INK, '#8b85ec', '#b9b5f5', '#d1d5db'];
export function entrantTrend(change) { return change == null ? null : change > 0.05 ? '增加' : change < -0.05 ? '減少' : '持平'; }
export function entrantInsight(data, { businesses, marketYoy } = {}) {
  const change = data.previous > 0 ? data.recent / data.previous - 1 : null;
  const base = data.baseline?.ratio != null ? data.baseline.ratio - 1 : null;
  const parts = [];
  if (change != null) parts.push(`新設家數較前期${change > 0 ? '增加' : change < 0 ? '減少' : '持平'}${change ? ` ${fmtPct(Math.abs(change), false)}` : ''}${base != null ? `（全部行業 ${fmtPct(base)}）` : ''}`);
  const top = data.topCities?.[0];
  if (top && data.recent > 0) parts.push(`${top.city}占 ${fmtPct(top.recent / data.recent, false)}`);
  if (businesses > 0) parts.push(`新設約占營業中家數 ${fmtPct(data.recent / businesses, false)}`);
  if (marketYoy != null) parts.push(`同期發票金額 ${fmtPct(marketYoy)}`);
  return parts.length ? `${parts.join('；')}。` : '';
}

function MonthCompare({ rows, compact }) {
  const [mode, setMode] = useState('month');
  const [hover, setHover] = useState(null);
  const prev = rows.slice(0, 12); const cur = rows.slice(12, 24);
  const acc = (l) => l.reduce((o, r) => [...o, (o[o.length - 1] || 0) + r.businesses], []);
  const pv = mode === 'month' ? prev.map((r) => r.businesses) : acc(prev); const cv = mode === 'month' ? cur.map((r) => r.businesses) : acc(cur);
  const [box, W] = useChartWidth(compact ? 360 : 460); // 座標寬度＝容器實際寬度（文字不縮放）
  const H = Math.round(Math.min(320, Math.max(180, W * (compact ? 0.56 : 0.48)))), L = 34, R = 8, T = 12, B = 26;
  const max = Math.max(1, ...pv, ...cv); const step = 10 ** Math.floor(Math.log10(max)); const top = Math.ceil(max / step) * step;
  const gw = (W - L - R) / 12; const y = (v) => T + (H - T - B) * (1 - v / top);
  const mon = (r) => `${Number(r.month.slice(5, 7))}月`;
  const h = hover != null ? { m: cur[hover] || prev[hover], p: pv[hover], c: cv[hover] } : null;
  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} mb={0.75}>
        <Typography fontSize={14.5} fontWeight={700}>每月新設家數</Typography>
        <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)} aria-label="顯示方式">
          <ToggleButton value="month" sx={{ px: 1.25, fontSize: 12.5 }}>每月</ToggleButton>
          <ToggleButton value="acc" sx={{ px: 1.25, fontSize: 12.5 }}>累計</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      <Box ref={box} sx={{ position: 'relative' }}>
        <Box component="svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={mode === 'month' ? '每月新設家數：近 12 個月與前 12 個月同月比較' : '累計新設家數：近 12 個月與前 12 個月'} sx={{ width: '100%', height: 'auto', display: 'block' }} onMouseLeave={() => setHover(null)}>
          {[0, top / 2, top].map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#e5e7eb" /><text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize="11.5" fill="#4b5563">{t.toLocaleString('zh-TW')}</text></g>)}
          {cur.map((r, i) => (
            <g key={r.month} onMouseEnter={() => setHover(i)}>
              <rect x={L + i * gw} y={T} width={gw} height={H - T - B} fill={hover === i ? '#f9fafb' : 'transparent'} />
              {(!compact || i % 2 === 0) && <text x={L + i * gw + gw / 2} y={H - 8} textAnchor="middle" fontSize="11.5" fill="#4b5563">{mon(r)}</text>}
            </g>
          ))}
          {mode === 'month' ? cur.map((_, i) => {
            const bw = gw * 0.34; const x0 = L + i * gw + gw * 0.14;
            return (
              <g key={i} pointerEvents="none">
                <rect x={x0} y={y(pv[i])} width={bw} height={Math.max(0, H - B - y(pv[i]))} rx="2" fill={PREV_C} />
                <rect x={x0 + bw + 2} y={y(cv[i])} width={bw} height={Math.max(0, H - B - y(cv[i]))} rx="2" fill={INK} />
              </g>
            );
          }) : [[pv, PREV_C, '5 4'], [cv, INK, null]].map(([vals, c, dash]) => (
            <path key={c} pointerEvents="none" d={vals.map((v, i) => `${i ? 'L' : 'M'}${L + i * gw + gw / 2},${y(v)}`).join('')} fill="none" stroke={c === PREV_C ? '#8b85ec' : c} strokeWidth="2" strokeDasharray={dash || undefined} />
          ))}
        </Box>
        {h && (
          <Box role="status" sx={{ position: 'absolute', top: 2, left: `${Math.min(70, Math.max(2, ((L + hover * gw) / W) * 100 - 6))}%`, bgcolor: '#fff', border: '1px solid #e5e7eb', borderRadius: 1, px: 1.25, py: 0.5, boxShadow: 1, pointerEvents: 'none' }}>
            <Typography fontSize={12.5} fontWeight={700}>{mon(h.m)}{mode === 'acc' ? '（累計）' : ''}</Typography>
            <Typography fontSize={12.5}>近 12 個月 {h.c} 家・前 12 個月 {h.p} 家</Typography>
          </Box>
        )}
      </Box>
      <Stack direction="row" gap={2} mt={0.5} justifyContent="center">
        {[[PREV_C, `前 12 個月（${ymLabel(prev[0]?.month)}–${ymLabel(prev[11]?.month)}）`], [INK, '近 12 個月']].map(([c, l]) => <Stack key={l} direction="row" alignItems="center" gap={0.75}><Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: c }} /><Typography fontSize={12.5} color="text.secondary">{l}</Typography></Stack>)}
      </Stack>
    </Box>
  );
}

function CityDonut({ data }) {
  const top = (data.topCities || []).slice(0, 3);
  const other = Math.max(0, data.recent - top.reduce((n, c) => n + c.recent, 0));
  const parts = [...top.map((c) => [c.city, c.recent]), ...(other ? [['其他縣市', other]] : [])];
  const total = data.recent || 1; const R0 = 46, R1 = 64, C = 70;
  let a0 = -Math.PI / 2;
  const arc = (v) => { const a1 = a0 + (v / total) * Math.PI * 2; const big = a1 - a0 > Math.PI ? 1 : 0; const p = (r, a) => `${C + r * Math.cos(a)},${C + r * Math.sin(a)}`;
    const d = `M${p(R1, a0)}A${R1},${R1} 0 ${big} 1 ${p(R1, a1 - 0.0001)}L${p(R0, a1 - 0.0001)}A${R0},${R0} 0 ${big} 0 ${p(R0, a0)}Z`; a0 = a1; return d; };
  return (
    <Box data-testid="ca-entrant-cities">
      <Typography fontSize={14.5} fontWeight={700} mb={0.75}>地區分布</Typography>
      {data.recent > 0 ? (
        <Stack direction="row" gap={2} alignItems="center">
          <Box component="svg" viewBox="0 0 140 140" role="img" aria-label={`近 12 個月新設家數地區分布：${parts.map(([n, v]) => `${n} ${v} 家`).join('、')}`} sx={{ width: 128, flex: 'none' }}>
            {parts.map(([n, v], i) => <path key={n} d={arc(v)} fill={CITY_C[i]} stroke="#fff" strokeWidth="2" />)}
            <text x={C} y={C + 2} textAnchor="middle" fontSize="22" fontWeight="700" fill="#111827">{data.recent}</text>
            <text x={C} y={C + 20} textAnchor="middle" fontSize="11.5" fill="#4b5563">家</text>
          </Box>
          <Stack gap={0.75} flex={1} minWidth={0}>
            {parts.map(([n, v], i) => (
              <Stack key={n} direction="row" alignItems="center" gap={1}>
                <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: CITY_C[i], flex: 'none' }} />
                <Typography fontSize={13.5} flex={1}>{n}</Typography>
                <Typography fontSize={13.5} sx={{ fontVariantNumeric: 'tabular-nums' }}>{v} 家</Typography>
                <Typography fontSize={12.5} color="text.secondary" sx={{ width: 46, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtPct(v / total, false)}</Typography>
              </Stack>
            ))}
          </Stack>
        </Stack>
      ) : <Typography fontSize={13.5} color="text.secondary">近 12 個月沒有新設登記。</Typography>}
      <Typography fontSize={12.5} color="text.secondary" mt={0.75}>依營業登記地址；多為公司登記地，不代表服務地區。</Typography>
    </Box>
  );
}

function Benchmark({ data }) {
  const v = data.index;
  if (v == null || !data.baseline) return null;
  const max = Math.max(1.5, Math.ceil((v * 1.15) * 2) / 2); const xp = (t) => `${(t / max) * 100}%`;
  return (
    <Box data-testid="ca-entrant-benchmark">
      <Typography fontSize={14.5} fontWeight={700}>相對全部行業</Typography>
      <Box sx={{ position: 'relative', height: 44, mt: 2.5, mx: 0.5 }} role="img" aria-label={`相對全部行業 ${v.toFixed(2)} 倍；整體基準 1.0、明顯增加門檻 ${ENTRANT_INDEX}`}>
        <Typography fontSize={15} fontWeight={700} color={INK} sx={{ position: 'absolute', top: -24, left: xp(v), transform: 'translateX(-50%)', whiteSpace: 'nowrap' }}>{v.toFixed(2)} 倍</Typography>
        <Box sx={{ position: 'absolute', top: 6, left: 0, right: 0, height: 10, borderRadius: 5, bgcolor: '#f3f4f6' }} />
        <Box sx={{ position: 'absolute', top: 6, left: 0, width: xp(v), height: 10, borderRadius: 5, bgcolor: v >= ENTRANT_INDEX ? '#b45309' : INK }} />
        <Box sx={{ position: 'absolute', top: 0, left: xp(1), width: '2px', height: 22, bgcolor: '#4b5563' }} />
        <Box sx={{ position: 'absolute', top: 0, left: xp(ENTRANT_INDEX), height: 22, borderLeft: '2px dashed #9ca3af' }} />
        <Typography fontSize={11.5} color="text.secondary" sx={{ position: 'absolute', top: 26, left: xp(1), transform: 'translateX(-50%)', whiteSpace: 'nowrap' }}>1.0 整體</Typography>
        <Typography fontSize={11.5} color="text.secondary" sx={{ position: 'absolute', top: 26, left: xp(ENTRANT_INDEX), whiteSpace: 'nowrap', pl: 0.5 }}>{ENTRANT_INDEX} 門檻</Typography>
      </Box>
      <Typography fontSize={12.5} color="text.secondary" mt={0.5}>
        計算：（近 12 個月 ÷ 前 12 個月）÷ 全部行業同一比值 ＝（{data.recent.toLocaleString('zh-TW')} ÷ {data.previous.toLocaleString('zh-TW')}）÷（{data.baseline.recent.toLocaleString('zh-TW')} ÷ {data.baseline.previous.toLocaleString('zh-TW')}）。高於 1 表示新設增加得比整體快，{ENTRANT_INDEX} 以上視為明顯增加。
      </Typography>
    </Box>
  );
}

function NewEntrants({ data, compact, businesses, marketYoy }) {
  const change = data.previous > 0 ? data.recent / data.previous - 1 : null;
  const trend = entrantTrend(change);
  const v = data.index;
  const level = v == null ? null : v >= ENTRANT_INDEX ? '明顯高於整體' : v > 1 ? '略高於整體' : v < 1 ? '低於整體' : '與整體相同';
  const insight = entrantInsight(data, { businesses, marketYoy });
  return (
    <Box data-testid="ca-market-entrants">
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
        <Box>
          <Typography fontSize={15} fontWeight={700}>新進業者與競爭趨勢</Typography>
          <Typography fontSize={12.5} color="text.secondary">{ymLabel(data.period.recentFrom)}–{ymLabel(data.period.recentTo)}・近 12 個月</Typography>
        </Box>
        {trend && <Box sx={{ px: 1, py: 0.25, borderRadius: 99, bgcolor: '#f3f4f6', fontSize: 12.5, whiteSpace: 'nowrap' }}>新設家數{trend}</Box>}
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', md: `repeat(${businesses ? 4 : 3}, minmax(0,1fr))` }, gap: 2, mt: 2, pb: 2, borderBottom: '1px solid #e5e7eb' }} data-testid="ca-entrant-kpis">
        <Box><Typography fontSize={12.5} color="text.secondary">新設業者</Typography><Typography fontSize={22} fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{data.recent.toLocaleString('zh-TW')} 家</Typography><Typography fontSize={12.5} color="text.secondary">前期 {data.previous.toLocaleString('zh-TW')} 家</Typography></Box>
        <Box><Typography fontSize={12.5} color="text.secondary">新設家數年增率</Typography><Typography fontSize={22} fontWeight={700}><Pct x={change} /></Typography><Typography fontSize={12.5} color="text.secondary">較前期{data.recent >= data.previous ? '增加' : '減少'} {Math.abs(data.recent - data.previous).toLocaleString('zh-TW')} 家</Typography></Box>
        <Box><Typography fontSize={12.5} color="text.secondary">相對全部行業</Typography><Typography fontSize={22} fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{v != null ? `${v.toFixed(2)} 倍` : '—'}</Typography><Typography fontSize={12.5} color="text.secondary">{level || '資料不足'}</Typography></Box>
        {businesses > 0 && <Box><Typography fontSize={12.5} color="text.secondary">新設占營業中家數</Typography><Typography fontSize={22} fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtPct(data.recent / businesses, false)}</Typography><Typography fontSize={12.5} color="text.secondary">營業中 {businesses.toLocaleString('zh-TW')} 家</Typography></Box>}
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: compact ? 'minmax(0,1fr)' : 'minmax(0, 7fr) minmax(0, 5fr)', gap: 3, mt: 2 }}>
        <MonthCompare rows={data.monthly || []} compact={compact} />
        <Stack gap={3}>
          <CityDonut data={data} />
          <Benchmark data={data} />
        </Stack>
      </Box>
      {insight && (
        <Stack direction="row" gap={1} alignItems="flex-start" sx={{ mt: 2, pt: 1.5, borderTop: '1px solid #e5e7eb' }} data-testid="ca-entrant-insight">
          <LightbulbOutlined sx={{ fontSize: 18, color: INK, mt: '2px' }} />
          <Typography fontSize={13.5} lineHeight={1.7}><b>重點</b>　{insight}</Typography>
        </Stack>
      )}
      <Typography fontSize={12.5} color="text.secondary" mt={1}>
        資料來源：財政部全國營業（稅籍）登記{data.statDate ? `（${data.statDate}）` : ''}{data.demo ? '・示範資料' : ''}。只含目前營業中的店家（已歇業不計，越早期間可能越少）；新設家數不等於實際競爭強度。
      </Typography>
    </Box>
  );
}

// 資料來源說明（畫面用短句；完整定義保留在資料庫，滑過說明可看）
const SOURCE_SHORT = {
  consumption: '電子發票金額與張數；未開發票的交易不含在內。',
  business_counts: '營業中的家數，依行業與縣市統計；不含已歇業。',
  population: '戶籍人口，依鄉鎮與年齡統計；不一定是實際居住地。',
  industries: '各行業電子發票開立金額。',
};
function Sources({ list, latest, demo }) {
  const day = (t) => new Date(t).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' });
  return (
    <Stack gap={1}>
      {demo && <Typography fontSize={13.5} color="warning.dark">示範資料，非真實統計。</Typography>}
      {list.map((s) => (
        <Box key={s.key}>
          <Typography fontSize={14.5} fontWeight={600}><Link href={s.url} target="_blank" rel="noopener noreferrer">{s.name}</Link><Box component="span" sx={{ fontWeight: 400, color: 'text.secondary', ml: 1, fontSize: 12.5 }}>{String(s.agency || '').replace('財政資訊中心', '')}・{String(s.updateFreq || '').replace(/^每日（系統每月取一次快照）$/, '每月快照').replace(/（.*?）/, '')}{s.lastSyncedAt ? `・更新 ${day(s.lastSyncedAt)}` : ''}</Box></Typography>
          <Typography fontSize={13.5} color="text.secondary" title={[s.definition, s.notes].filter(Boolean).join(' ')}>{SOURCE_SHORT[s.key] || s.definition}</Typography>
        </Box>
      ))}
      {latest && <Typography fontSize={12.5} color="text.secondary">消費資料最新到 {ymLabel(latest)}（約落後 2–3 個月）</Typography>}
    </Stack>
  );
}

export default function MarketTab({ api, project, onGoOverview, insight, insightCtl, actions, positioning, pricing = null, pages, initialTab = 'overview' }) {
  const { isMobile } = useDevice();
  const [ind, setInd] = useState(undefined); // undefined = 載入中；null = 讀取失敗
  const [pick, setPick] = useState('all'); // 'all' = 所選產業合計，或單一產業代碼
  const [period, setPeriod] = useState('12');
  const [data, setData] = useState(null);
  const [entrants, setEntrants] = useState(null); // 新進入者（稅籍登記）；讀取失敗不影響其他區塊
  const [err, setErr] = useState('');
  const [tab, setTab] = useState(MARKET_TABS.some(([k]) => k === initialTab) ? initialTab : 'overview');
  const [showInsight, setShowInsight] = useState(false);
  const [detail, setDetail] = useState(false); // 淡旺季與縣市（詳細數據）
  const [showSources, setShowSources] = useState(false);
  const confirmed = ind?.confirmed?.items || [];
  const codes = useMemo(() => (pick === 'all' ? confirmed.map((x) => x.code) : [pick]), [pick, confirmed.map((x) => x.code).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { api.competitor.industries(project.id).then(setInd).catch(() => setInd(null)); }, [api, project.id]);
  useEffect(() => {
    if (!codes.length || !api.market.newEntrants) return undefined;
    let live = true; setEntrants(null);
    cachedMarket(api, 'newEntrants', codes).then((r) => live && setEntrants(r?.hasData ? r : null)).catch(() => live && setEntrants(null));
    return () => { live = false; };
  }, [api, codes]);
  useEffect(() => {
    if (!codes.length) return undefined;
    let live = true;
    setData(null); setErr('');
    (async () => {
      // 先取最新月份，再依期間計算起始月份（期間以資料最新月份往前推）
      const [base, season] = await Promise.all([cachedMarket(api, 'overview', codes), cachedMarket(api, 'seasonality', codes)]);
      const latest = base.latestMonth;
      // 「全部」：從資料最早的月份開始
      const first = season.cells.length ? season.cells.reduce((m, c) => Math.min(m, c.year * 12 + c.month - 1), Infinity) : null;
      const firstYm = first == null ? null : `${Math.floor(first / 12)}-${String((first % 12) + 1).padStart(2, '0')}`;
      const from = !latest ? null : period === 'all' ? firstYm : addMonths(latest, -(Number(period) - 1));
      const range = latest && from ? { from: `${from}-01`, to: `${latest}-01` } : {};
      const [overview, trend, city] = await Promise.all([
        period === '12' ? base : cachedMarket(api, 'overview', codes, range), cachedMarket(api, 'trend', codes, range), cachedMarket(api, 'byCity', codes, range),
      ]);
      if (live) setData({ overview, trend, city, season });
    })().catch((e) => live && setErr(e.message || '讀取失敗'));
    return () => { live = false; };
  }, [api, codes, period]);

  if (ind === undefined) return <CircularProgress size={24} />;
  if (ind === null) return <Alert severity="error">產業資料讀取失敗，請重新整理。</Alert>;
  if (!confirmed.length) {
    const s = ind.recognized?.suggested || [];
    const empty = (
      <Empty icon={InsightsOutlined} title="尚未確認產業">
        市場數據依確認的產業顯示。{s.length ? <>系統建議：{s.map((x) => x.name).join('、')}（{s[0].source === 'registry' ? '稅籍登記' : 'AI 推薦'}）。</> : ''}
        {onGoOverview && <Box mt={1.5}><Button variant="outlined" onClick={onGoOverview}>前往確認產業</Button></Box>}
      </Empty>
    );
    // 品牌與產品定位不需要市場數據（依網站內容與專案設定），未確認產業時仍顯示
    if (!positioning || positioning.insufficient) return empty;
    return <Stack gap={1.5}>{empty}<PositioningSection data={positioning} pages={pages} sites={project.sites} market={isMarketMode(project)} /><PriceRangeChart pricing={pricing} sites={project.sites} /></Stack>;
  }
  const o = data?.overview;
  const shownPeriod = o?.period ? `${ymLabel(o.period.from)}–${ymLabel(o.period.to)}` : '';
  const warn = codes.filter((c) => UNDERCOUNT[c]);
  const voc = insight?.voc || null;
  const pains = (voc?.themes || []).filter((t) => t.negative > 0).sort((a, b) => b.negative - a.negative).slice(0, 3);
  const growth = entrants && entrants.previous > 0 ? entrants.recent / entrants.previous - 1 : null;
  const head = (
    <Paper variant="outlined" sx={{ borderRadius: 1.5, px: { xs: 1.5, sm: 2 }, pt: { xs: 1.5, sm: 2 } }}>
      {/* 手機：標題與發票期間上下排列，避免產業名稱（例如三個產業合計）與期間選單重疊 */}
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={{ xs: 1, sm: 1.5 }} alignItems={{ xs: 'stretch', sm: 'flex-start' }} justifyContent="space-between">
        <Box minWidth={0} flex={1}>
          <Typography fontSize={15} fontWeight={700}>市場分析</Typography>
          {confirmed.length > 1 ? (
            <TextField select variant="standard" size="small" value={pick} onChange={(e) => setPick(e.target.value)} sx={{ mt: 0.25, minWidth: 0, maxWidth: '100%', '& .MuiInputBase-input': { fontSize: 13.5, color: 'text.secondary', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }} slotProps={{ htmlInput: { 'aria-label': '產業' } }} InputProps={{ disableUnderline: true }}>
              <MenuItem value="all">{confirmed.map((x) => x.name).join('＋')}（合計）</MenuItem>
              {confirmed.map((x) => <MenuItem key={x.code} value={x.code}>{x.name}</MenuItem>)}
            </TextField>
          ) : <Stack direction="row" gap={0.75} alignItems="center" mt={0.25}><Typography fontSize={13.5} color="text.secondary">{confirmed[0].name}</Typography>{ind.recognized?.suggested?.[0] && confirmed.some((c) => c.code === ind.recognized.suggested[0].code) && <SourceChip source={ind.recognized.suggested[0].source} />}</Stack>}
        </Box>
        {/* 期間只影響電子發票數據（市場總覽）；其他分頁各自標示統計期間 */}
        {tab === 'overview' && (
          <TextField select size="small" label="發票期間" value={period} onChange={(e) => setPeriod(e.target.value)} sx={{ minWidth: 140, flexShrink: 0, alignSelf: { xs: 'flex-start', sm: 'auto' }, mt: { xs: 0.5, sm: 0 }, '& .MuiInputBase-input': { fontSize: 13.5 } }} slotProps={{ htmlInput: { 'aria-label': '發票期間' } }}
            InputProps={{ startAdornment: <CalendarMonthOutlined sx={{ fontSize: 18, color: 'text.secondary', mr: 0.75 }} /> }}>
            {PERIODS.map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
        )}
      </Stack>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons={false} sx={{ mt: 1, minHeight: 40, '& .MuiTab-root': { minHeight: 40, px: 1.25, minWidth: 0, fontSize: 13.5 } }} aria-label="市場分析分頁">
        {MARKET_TABS.map(([k, l]) => <Tab key={k} value={k} label={l} />)}
      </Tabs>
    </Paper>
  );
  const goLink = (to) => { const l = MARKET_TABS.find(([k]) => k === to)?.[1]; return <Link component="button" type="button" underline="hover" onClick={() => setTab(to)} sx={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>看{l} →</Link>; };
  const card = (title, children, foot, testId, sub, go) => (
    <Card sx={{ display: 'flex', flexDirection: 'column' }} data-testid={testId}>
      <Stack direction="row" alignItems="baseline" justifyContent="space-between" gap={1} mb={sub ? 0 : 1.25}><Typography fontSize={15} fontWeight={700}>{title}</Typography>{go && goLink(go)}</Stack>
      {sub && <Typography fontSize={12.5} color="text.secondary" mb={1.25}>{sub}</Typography>}
      <Box flex={1} minWidth={0}>{children}</Box>
      {foot && <Typography fontSize={12.5} color="text.secondary" mt={1.25}>{foot}</Typography>}
    </Card>
  );
  const grid = { display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 };
  return (
    <Stack gap={1.5} data-testid="ca-market">
      {head}
      {tab !== 'positioning' && err && <Alert severity="error">{err}</Alert>}
      {tab !== 'positioning' && !data && !err && <CircularProgress size={24} />}
      {tab !== 'positioning' && data && !o.hasData && <Alert severity="info">這段期間沒有資料。</Alert>}
      {data && o.hasData && tab === 'overview' && (<>
        {/* AI 市場洞察：一句結論（程式依數據產生）、市場機會（AI）、競爭壓力（稅籍登記） */}
        <Card data-testid="ca-market-brief">
          <Stack direction="row" alignItems="center" gap={1} mb={1}>
            <AutoAwesomeOutlined sx={{ fontSize: 18, color: INK }} />
            <Typography fontSize={15} fontWeight={700} flex={1}>AI 市場洞察</Typography>
            {insightCtl?.canRun && <Button size="small" variant={insight && !insight.insufficient ? 'text' : 'contained'} onClick={insightCtl.onRun} disabled={insightCtl.running || !!insightCtl.disabledReason} title={insightCtl.disabledReason || ''} data-testid="ca-insight-run">{insightCtl.running ? '產生中' : insight && !insight.insufficient ? '重新產生' : '產生市場洞察'}</Button>}
          </Stack>
          <Typography fontSize={13.5} lineHeight={1.7} data-testid="ca-market-lead">{marketBrief(o, entrants, voc)}</Typography>
          {(insight?.opportunities?.length > 0 || growth > 0) && <Box sx={{ borderTop: '1px solid #e5e7eb', mt: 1.5, pt: 1.25 }} />}
          <Stack gap={1.25}>
            {insight?.opportunities?.length > 0 && (
              <Box minWidth={0}>
                {/* 圖示與標題同一行；內容與卡片左緣（上方結論）對齊，不再內縮 */}
                <Stack direction="row" gap={0.75} alignItems="center" mb={0.25}>
                  <TrendingUp sx={{ fontSize: 18, color: '#047857' }} />
                  <Typography fontSize={14.5} fontWeight={700}>市場機會</Typography>
                </Stack>
                {insight.opportunities.slice(0, 2).map((x, i) => (
                  <Box key={i} data-testid="ca-market-opportunity" mt={i ? 0.5 : 0}>
                    <Typography fontSize={13.5} color="text.secondary" lineHeight={1.7}><Box component="b" sx={{ color: 'text.primary' }}>{x.title}：</Box>{x.detail}{showInsight && x.sites?.length ? `（競品：${x.sites.join('、')}）` : ''}</Typography>
                    {showInsight && x.metrics?.length > 0 && <Box mt={0.5}>{x.metrics.map((mm) => <MetricChip key={mm.id} m={mm} />)}</Box>}
                  </Box>
                ))}
              </Box>
            )}
            {growth != null && growth > 0 && (
              <Box minWidth={0} data-testid="ca-market-pressure">
                <Stack direction="row" gap={0.75} alignItems="center" mb={0.25}>
                  <WarningAmberRounded sx={{ fontSize: 18, color: '#b45309' }} />
                  <Typography fontSize={14.5} fontWeight={700}>競爭壓力</Typography>
                </Stack>
                <Typography fontSize={13.5} color="text.secondary" lineHeight={1.7}>新設業者數量較前期增加 {fmtPct(growth, false)}</Typography>
              </Box>
            )}
          </Stack>
          {showInsight && insight && !insight.insufficient && (
            <Stack gap={0.25} mt={1.25} data-testid="ca-market-brief-notes">
              {!sameCodes(insight.industryCodes, confirmed.map((x) => x.code)) && <Alert severity="warning" sx={{ fontSize: 13.5 }}>產業已變更，請重新產生。</Alert>}
              {!!insight.rejected && <Typography fontSize={12.5} color="text.secondary">已剔除 {insight.rejected} 條含未經資料庫驗證數字的內容</Typography>}
              {!!insight.weakLinks && <Typography fontSize={12.5} color="text.secondary">已略過 {insight.weakLinks} 條市場數據無法直接支持的對應</Typography>}
            </Stack>
          )}
          {insight && !insight.insufficient && insightCtl && (insight.opportunities?.length > 0 || insight.rejected || insight.weakLinks || (!actions && insight.suggestions?.length > 0)) && (
            <Button size="small" onClick={() => setShowInsight((v) => !v)} aria-expanded={showInsight} endIcon={<ExpandMore sx={{ transform: showInsight ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />} sx={{ mt: 1, px: 0.75, fontSize: 12.5 }}>{showInsight ? '收合依據' : '查看依據'}</Button>
          )}
        </Card>
        {showInsight && insightCtl && !actions && insight?.suggestions?.length > 0 && <MarketInsight insight={insight} codes={confirmed.map((x) => x.code)} ctl={{ ...insightCtl, canRun: false }} actions={actions} market={isMarketMode(project)} title="功能建議" suggestionsOnly />}
        {/* 重點指標 */}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, gap: 1.5 }} data-testid="ca-market-kpis">
          {warn.length ? (<>
            <Kpi label="發票金額年成長" value={<Pct x={o.yoyPeriod} />} sub={period === '12' ? '近 12 個月' : shownPeriod} />
            <Kpi label="最新月份年成長" value={<Pct x={o.yoyMonth} />} sub={ymLabel(o.period.to)} />
          </>) : (<>
            <Kpi label="發票金額（元）" value={fmtMoney(o.amount)} sub={o.yoyPeriod != null ? <>比去年同期 <Pct x={o.yoyPeriod} /></> : '去年同期資料不足'} />
            <Kpi label="最新月份年成長" value={<Pct x={o.yoyMonth} />} sub={ymLabel(o.period.to)} />
          </>)}
          <Kpi label="營業中家數" value={o.businesses ? o.businesses.count.toLocaleString('zh-TW') : '—'} sub="稅籍登記" />
          <Kpi label="新設業者" value={entrants ? `${entrants.recent.toLocaleString('zh-TW')} 家` : '—'} sub={growth != null ? `${ymLabel(entrants.period?.recentFrom)}–${ymLabel(entrants.period?.recentTo)}・較前期 ${fmtPct(growth)}` : '沒有新設資料'} />
        </Box>
        {/* 圖表卡片 */}
        <Box sx={grid}>
          {card('產業成長趨勢', data.trend.rows.length ? <TrendChart rows={data.trend.rows} compact /> : <Typography fontSize={13.5} color="text.disabled">沒有資料</Typography>,
            <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} component="span" sx={{ display: 'flex' }}><span>{peakText(data.season)}</span><Link component="button" type="button" underline="hover" onClick={() => setDetail((v) => !v)} aria-expanded={detail} sx={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>{detail ? '收合詳細數據' : '詳細數據'}</Link></Stack>, 'ca-market-trend', `${shownPeriod}・電子發票口徑${o.demo ? '・示範資料' : ''}`)}
          {card('消費需求', pains.length ? (
            <Stack gap={1.25}>
              {pains.map((t) => (
                <Box key={t.id}>
                  <Stack direction="row" justifyContent="space-between"><Typography fontSize={13.5}>{t.topic}</Typography><Typography fontSize={13.5} fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{t.negative}</Typography></Stack>
                  <Box sx={{ height: 8, borderRadius: 4, bgcolor: '#f3f4f6', mt: 0.5 }}><Box sx={{ width: `${(t.negative / pains[0].negative) * 100}%`, height: '100%', borderRadius: 4, bgcolor: '#b91c1c' }} /></Box>
                </Box>
              ))}
            </Stack>
          ) : <Typography fontSize={13.5} color="text.secondary">{voc?.error ? `這次沒有取得市場口碑（${voc.error}）。` : voc ? '公開評論中沒有消費者負面痛點。' : '產生市場洞察後顯示。'}</Typography>, pains.length ? '消費者心得中負面最多的主題' : null, 'ca-market-pains', null, 'needs')}
          {card('潛在客群分布', <PopTop api={api} audience={project.settings?.audience} />, null, 'ca-market-pop', null, 'people')}
          {entrants && card('新進業者與競爭趨勢', <EntrantBars data={entrants} />, [entrants.baseline?.ratio != null ? `全部行業同期 ${fmtPct(entrants.baseline.ratio - 1)}` : null, brandBrief(voc)].filter(Boolean).join('。') || null, 'ca-market-entrant-bars', null, 'competition')}
        </Box>
        {/* 淡旺季與縣市：由趨勢卡片的「詳細數據」展開（全寬） */}
        {detail && (
          <Card data-testid="ca-market-detail">
            <Stack gap={2}>
              <Box><Typography fontSize={14.5} fontWeight={700} mb={0.75}>淡旺季</Typography><Seasonality data={data.season} compact={isMobile} /></Box>
              <Box>
                <Typography fontSize={14.5} fontWeight={700} mb={0.25}>縣市分布</Typography>
                <Typography fontSize={12.5} color="text.secondary" mb={0.75}>商家所在地・{shownPeriod}{warn.length ? '。多為總公司登記地，不代表客群所在地' : ''}</Typography>
                <Cities data={data.city} compact={isMobile} />
              </Box>
            </Stack>
          </Card>
        )}
      </>)}
      {tab === 'positioning' && <PositioningSection data={positioning} pages={pages} sites={project.sites} market={isMarketMode(project)} />}
      {tab === 'positioning' && <PriceRangeChart pricing={pricing} sites={project.sites} />}
      {data && o.hasData && tab === 'needs' && (
        <Section title="消費需求與痛點分析"><Box sx={{ p: { xs: 1.5, sm: 2 } }}>{voc ? <VocNeeds voc={voc} sites={project.sites || []} /> : <Typography fontSize={13.5} color="text.secondary">產生市場洞察後顯示市場口碑。</Typography>}</Box></Section>
      )}
      {data && o.hasData && tab === 'people' && (
<Card><PopulationSection api={api} compact={isMobile} audience={project.settings?.audience} /></Card>
      )}
      {data && o.hasData && tab === 'competition' && (<>
        {entrants && <Card><NewEntrants data={entrants} compact={isMobile} businesses={o.businesses?.count} marketYoy={period === '12' ? o.yoyPeriod : null} /></Card>}
        {voc?.brands?.length > 0 && (
          <Card data-testid="ca-market-brands">
            <Typography fontSize={15} fontWeight={700}>品牌口碑比較</Typography>
            <Typography fontSize={12.5} color="text.secondary" mb={1.5}>公開評論中的消費者心得・近一年{voc.fetchedAt ? `・${String(voc.fetchedAt).slice(0, 10).replace(/-/g, '/')} 蒐集` : ''}</Typography>
            <VocBrands voc={voc} legend />
          </Card>
        )}
        {!entrants && !voc?.brands?.length && <Typography fontSize={13.5} color="text.secondary">沒有競爭資料。</Typography>}
      </>)}
      {data && o.hasData && tab !== 'positioning' && (
        <Section title={<Stack direction="row" alignItems="center" gap={0.75} component="span"><InfoOutlined sx={{ fontSize: 18, color: 'text.secondary' }} /><span>資料來源與限制</span></Stack>} open={showSources} onToggle={() => setShowSources((v) => !v)}>
          <Stack gap={2} sx={{ p: { xs: 1.5, sm: 2 } }}>
            {warn.map((c) => <Alert key={c} severity="warning" sx={{ fontSize: 13.5 }}>{UNDERCOUNT[c]}</Alert>)}
            <Sources list={o.sources || []} latest={o.latestMonth} demo={!!o.demo} />
          </Stack>
        </Section>
      )}
    </Stack>
  );
}
