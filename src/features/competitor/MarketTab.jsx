// 市場數據（競品分析 › 市場數據 第三階段）
// 數值全部來自資料庫 RPC（mk_*）計算，前端只格式化與呈現；資料庫沒有的期間或產業一律顯示「資料不足」，不推估。
// 口徑：電子發票開立金額與張數（不等於產業營業額）；縣市為商家所在地。
import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Link, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import InsightsOutlined from '@mui/icons-material/InsightsOutlined';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { useDevice } from '../../hooks/useDevice';
import { Section } from './OverviewTab';
import { Empty } from './common';
import { SourceChip } from './IndustryField';
import { DOC_TABLE_SX } from './doc';
import MarketInsight from './MarketInsight';
import { VocBrands, VocNeeds } from './VocSection';
import PopulationSection from './PopulationSection';
import { isMarketMode } from './constants';

// 代收轉付比例高、電子發票金額明顯低於實際營業額的產業（實測：旅行業 2026-10 全國僅約 9,900 萬元）
export const UNDERCOUNT = { '79': '旅行業多用代收轉付收據，發票金額偏低，請看趨勢，不要當成市場規模。' };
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
    <Box sx={{ p: { xs: 1.5, sm: 2 }, border: '1px solid #e2e0dc', minWidth: 0 }}>
      <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
      <Typography fontSize={{ xs: 20, sm: 24 }} fontWeight={700} lineHeight={1.3} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
      {sub && <Typography fontSize={12} color="text.secondary" mt={0.25}>{sub}</Typography>}
    </Box>
  );
}

// ── 每月趨勢：本期實線、去年同月虛線（同一軸，金額）；滑過顯示數值；可切換表格 ──
function TrendChart({ rows, compact }) {
  const [hover, setHover] = useState(null);
  // 手機用較窄的座標系，文字縮放後仍可讀
  const W = compact ? 360 : 720, H = compact ? 220 : 260, L = compact ? 48 : 56, R = compact ? 52 : 64, T = 16, B = 28;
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
    <Box sx={{ position: 'relative' }}>
      <Box component="svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="每月電子發票金額與去年同月比較" sx={{ width: '100%', height: 'auto', display: 'block' }}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - b.left) / b.width) * W; const i = Math.round(((px - L) / (W - L - R)) * last); setHover(i >= 0 && i <= last ? i : null); }}>
        {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#eceae6" /><text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="#6b7280">{axis(t)}</text></g>)}
        {rows.map((r, i) => (i % every === 0 || i === last) && <text key={r.month} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="#6b7280">{ymLabel(r.month)}</text>)}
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
        <Box role="status" sx={{ position: 'absolute', top: 8, left: `${Math.min(70, Math.max(8, (x(hover) / W) * 100 - 10))}%`, bgcolor: '#fff', border: '1px solid #e2e0dc', borderRadius: 1, px: 1.25, py: 0.75, boxShadow: 1, pointerEvents: 'none', minWidth: 150 }}>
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
          <TableHead><TableRow><TableCell sx={{ width: compact ? 36 : 64, bgcolor: '#f4f3f1' }} /> {Array.from({ length: 12 }, (_, i) => <TableCell key={i} sx={{ bgcolor: '#f4f3f1', fontWeight: 700 }}>{i + 1}{compact ? '' : ' 月'}</TableCell>)}</TableRow></TableHead>
          <TableBody>
            {years.map((y) => (
              <TableRow key={y}>
                <TableCell sx={{ fontWeight: 600, bgcolor: '#f4f3f1' }}>{compact ? String(y).slice(2) : y}</TableCell>
                {Array.from({ length: 12 }, (_, i) => { const c = cell(y, i + 1); return (
                  <Tooltip key={i} title={c ? `${y}/${String(i + 1).padStart(2, '0')}：${fmtMoney(c.amount)} 元・${fmtCount(c.invoices)} 張` : '沒有資料'}>
                    <TableCell sx={{ bgcolor: c ? shade(c.amount) : '#fafafa', color: c && c.amount / max > 0.55 ? '#fff' : 'text.primary' }}>{c ? (compact ? '' : fmtMoney(c.amount)) : ''}</TableCell>
                  </Tooltip>
                ); })}
              </TableRow>
            ))}
            {idx.length > 0 && (
              <TableRow>
                <TableCell sx={{ fontWeight: 700, bgcolor: '#f4f3f1' }}>{compact ? '指數' : '季節指數'}</TableCell>
                {idx.map((x) => <TableCell key={x.month} sx={{ fontWeight: 700, bgcolor: '#fff', borderTop: '2px solid #e2e0dc !important', color: peak.includes(x.month) ? '#047857' : low.includes(x.month) ? '#b91c1c' : 'text.primary' }}>{x.index.toFixed(2)}</TableCell>)}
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
                    <Typography fontSize={13.5} sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(r.amount)}<Box component="span" color="text.secondary" sx={{ fontSize: 12, ml: 0.5 }}>{fmtPct(r.share, false)}</Box></Typography>
                    <Box sx={{ mt: 0.5, height: 4, bgcolor: '#eceae6', borderRadius: 2, overflow: 'hidden' }} aria-hidden><Box sx={{ width: `${(r.share / maxShare) * 100}%`, height: '100%', bgcolor: INK }} /></Box>
                  </Box>
                ) : (
                  <Stack direction="row" alignItems="center" gap={1}>
                    <Box sx={{ flex: 'none', width: 120, height: 8, bgcolor: '#eceae6', borderRadius: 4, overflow: 'hidden' }} aria-hidden><Box sx={{ width: `${(r.share / maxShare) * 100}%`, height: '100%', bgcolor: INK, borderRadius: 4 }} /></Box>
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
export const ENTRANT_INDEX = 1.15; // 與 Worker 威脅偵測門檻相同
function NewEntrants({ data, compact }) {
  const [hover, setHover] = useState(null);
  const rows = data.monthly || [];
  const W = compact ? 360 : 720, H = compact ? 170 : 190, L = 36, R = 8, T = 12, B = 26;
  const max = Math.max(1, ...rows.map((r) => r.businesses));
  const step = 10 ** Math.floor(Math.log10(max)); const top = Math.ceil(max / step) * step;
  const bw = (W - L - R) / Math.max(1, rows.length); const y = (v) => T + (H - T - B) * (1 - v / top);
  const change = data.previous > 0 ? data.recent / data.previous - 1 : null;
  const fast = data.index != null && data.index >= ENTRANT_INDEX;
  const h = hover != null ? rows[hover] : null;
  return (
    <Box data-testid="ca-market-entrants">
      <Typography fontSize={14} lineHeight={1.8}>
        近 12 個月（{ymLabel(data.period.recentFrom)}–{ymLabel(data.period.recentTo)}）新設 <b>{data.recent.toLocaleString('zh-TW')}</b> 家，前 12 個月 {data.previous.toLocaleString('zh-TW')} 家{change != null && <>（<Pct x={change} />）</>}。
        {data.index != null && <>相對全部行業為 <b>{data.index.toFixed(2)}</b> 倍，{fast ? '新設立增加得比整體快' : data.index < 1 ? '新設立增加得比整體慢' : '與整體相近'}。</>}
      </Typography>
      <Box sx={{ position: 'relative', mt: 1 }}>
        <Box component="svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="近 24 個月每月新設立家數" sx={{ width: '100%', height: 'auto', display: 'block' }} onMouseLeave={() => setHover(null)}>
          {[0, top / 2, top].map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#eceae6" /><text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="#6b7280">{t.toLocaleString('zh-TW')}</text></g>)}
          {rows.map((r, i) => (
            <g key={r.month} onMouseEnter={() => setHover(i)}>
              <rect x={L + i * bw} y={T} width={bw} height={H - T - B} fill="transparent" />
              <rect x={L + i * bw + bw * 0.18} y={y(r.businesses)} width={bw * 0.64} height={Math.max(0, H - B - y(r.businesses))} rx="2" fill={i >= rows.length - 12 ? INK : '#c7c4f5'} opacity={hover == null || hover === i ? 1 : 0.6} />
              {(i % (compact ? 6 : 3) === 0 || i === rows.length - 1) && <text x={i === rows.length - 1 ? W - R : L + i * bw + bw / 2} y={H - 8} textAnchor={i === rows.length - 1 ? 'end' : 'middle'} fontSize="11" fill="#6b7280">{ymLabel(r.month)}</text>}
            </g>
          ))}
        </Box>
        {h && (
          <Box role="status" sx={{ position: 'absolute', top: 4, left: `${Math.min(72, Math.max(4, ((L + hover * bw) / W) * 100 - 8))}%`, bgcolor: '#fff', border: '1px solid #e2e0dc', borderRadius: 1, px: 1.25, py: 0.5, boxShadow: 1, pointerEvents: 'none' }}>
            <Typography fontSize={12.5} fontWeight={700}>{ymLabel(h.month)}</Typography>
            <Typography fontSize={12.5}>新設 {h.businesses.toLocaleString('zh-TW')} 家</Typography>
          </Box>
        )}
      </Box>
      <Stack direction="row" gap={2} mt={0.5} flexWrap="wrap">
        {[['#c7c4f5', '前 12 個月'], [INK, '近 12 個月']].map(([c, l]) => <Stack key={l} direction="row" alignItems="center" gap={0.75}><Box sx={{ width: 10, height: 10, borderRadius: '2px', bgcolor: c }} /><Typography fontSize={12} color="text.secondary">{l}</Typography></Stack>)}
      </Stack>
      {data.topCities?.length > 0 && <Typography fontSize={13} mt={1}>近 12 個月新設最多的縣市：{data.topCities.map((c) => `${c.city} ${c.recent.toLocaleString('zh-TW')} 家`).join('、')}</Typography>}
      <Typography fontSize={12.5} color="text.secondary" mt={0.5}>
        資料來源：財政部全國營業（稅籍）登記{data.statDate ? `（${data.statDate}）` : ''}{data.demo ? '・示範資料' : ''}。不含已歇業店家；相對全部行業達 {ENTRANT_INDEX} 倍才算明顯增加。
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
      {demo && <Typography fontSize={13} color="warning.dark">示範資料，非真實統計。</Typography>}
      {list.map((s) => (
        <Box key={s.key}>
          <Typography fontSize={14} fontWeight={600}><Link href={s.url} target="_blank" rel="noopener noreferrer">{s.name}</Link><Box component="span" sx={{ fontWeight: 400, color: 'text.secondary', ml: 1, fontSize: 12.5 }}>{String(s.agency || '').replace('財政資訊中心', '')}・{String(s.updateFreq || '').replace(/^每日（系統每月取一次快照）$/, '每月快照').replace(/（.*?）/, '')}{s.lastSyncedAt ? `・更新 ${day(s.lastSyncedAt)}` : ''}</Box></Typography>
          <Typography fontSize={13} color="text.secondary" title={[s.definition, s.notes].filter(Boolean).join(' ')}>{SOURCE_SHORT[s.key] || s.definition}</Typography>
        </Box>
      ))}
      {latest && <Typography fontSize={12.5} color="text.secondary">消費資料最新到 {ymLabel(latest)}（約落後 2–3 個月）</Typography>}
    </Stack>
  );
}

export default function MarketTab({ api, project, onGoOverview, insight, insightCtl, actions }) {
  const { isMobile } = useDevice();
  const [ind, setInd] = useState(undefined); // undefined = 載入中；null = 讀取失敗
  const [pick, setPick] = useState('all'); // 'all' = 所選產業合計，或單一產業代碼
  const [period, setPeriod] = useState('12');
  const [data, setData] = useState(null);
  const [entrants, setEntrants] = useState(null); // 新進入者（稅籍登記）；讀取失敗不影響其他區塊
  const [err, setErr] = useState('');
  const [detail, setDetail] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const confirmed = ind?.confirmed?.items || [];
  const codes = useMemo(() => (pick === 'all' ? confirmed.map((x) => x.code) : [pick]), [pick, confirmed.map((x) => x.code).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { api.competitor.industries(project.id).then(setInd).catch(() => setInd(null)); }, [api, project.id]);
  useEffect(() => {
    if (!codes.length || !api.market.newEntrants) return undefined;
    let live = true; setEntrants(null);
    api.market.newEntrants(codes).then((r) => live && setEntrants(r?.hasData ? r : null)).catch(() => live && setEntrants(null));
    return () => { live = false; };
  }, [api, codes]);
  useEffect(() => {
    if (!codes.length) return undefined;
    let live = true;
    setData(null); setErr('');
    (async () => {
      // 先取最新月份，再依期間計算起始月份（期間以資料最新月份往前推）
      const [base, season] = await Promise.all([api.market.overview(codes), api.market.seasonality(codes)]);
      const latest = base.latestMonth;
      // 「全部」：從資料最早的月份開始
      const first = season.cells.length ? season.cells.reduce((m, c) => Math.min(m, c.year * 12 + c.month - 1), Infinity) : null;
      const firstYm = first == null ? null : `${Math.floor(first / 12)}-${String((first % 12) + 1).padStart(2, '0')}`;
      const from = !latest ? null : period === 'all' ? firstYm : addMonths(latest, -(Number(period) - 1));
      const range = latest && from ? { from: `${from}-01`, to: `${latest}-01` } : {};
      const [overview, trend, city] = await Promise.all([
        period === '12' ? base : api.market.overview(codes, range), api.market.trend(codes, range), api.market.byCity(codes, range),
      ]);
      if (live) setData({ overview, trend, city, season });
    })().catch((e) => live && setErr(e.message || '讀取失敗'));
    return () => { live = false; };
  }, [api, codes, period]);

  if (ind === undefined) return <CircularProgress size={24} />;
  if (ind === null) return <Alert severity="error">產業資料讀取失敗，請重新整理。</Alert>;
  if (!confirmed.length) {
    const s = ind.recognized?.suggested || [];
    return (
      <Empty icon={InsightsOutlined} title="尚未確認產業">
        市場數據依確認的產業顯示。{s.length ? <>系統建議：{s.map((x) => x.name).join('、')}（{s[0].source === 'registry' ? '稅籍登記' : 'AI 推薦'}）。</> : ''}
        {onGoOverview && <Box mt={1.5}><Button variant="outlined" onClick={onGoOverview}>前往確認產業</Button></Box>}
      </Empty>
    );
  }
  const o = data?.overview;
  const shownPeriod = o?.period ? `${ymLabel(o.period.from)}–${ymLabel(o.period.to)}` : '';
  const warn = codes.filter((c) => UNDERCOUNT[c]);
  return (
    <Stack gap={1.5} data-testid="ca-market">
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between">
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" minWidth={0}>
          {confirmed.length > 1 ? (
            <TextField select size="small" value={pick} onChange={(e) => setPick(e.target.value)} sx={{ minWidth: 200 }} inputProps={{ 'aria-label': '產業' }}>
              <MenuItem value="all">{confirmed.map((x) => x.name).join('＋')}（合計）</MenuItem>
              {confirmed.map((x) => <MenuItem key={x.code} value={x.code}>{x.name}</MenuItem>)}
            </TextField>
          ) : <Typography fontSize={15} fontWeight={700}>{confirmed[0].name}</Typography>}
          {ind.recognized?.suggested?.[0] && confirmed.some((c) => c.code === ind.recognized.suggested[0].code) && <SourceChip source={ind.recognized.suggested[0].source} />}
        </Stack>
        <ToggleButtonGroup size="small" exclusive value={period} onChange={(_, v) => v && setPeriod(v)} aria-label="期間">
          {PERIODS.map(([k, l]) => <ToggleButton key={k} value={k} sx={{ px: 1.5, fontSize: 13 }}>{l}</ToggleButton>)}
        </ToggleButtonGroup>
      </Stack>
      {warn.map((c) => <Alert key={c} severity="warning" sx={{ fontSize: 13 }}>{UNDERCOUNT[c]}</Alert>)}
      {err && <Alert severity="error">{err}</Alert>}
      {!data && !err && <CircularProgress size={24} />}
      {data && !o.hasData && <Alert severity="info">這段期間沒有資料。</Alert>}
      {data && o.hasData && (<>
        {/* 1. 市場概況：一句結論（程式依數據產生）、重點指標、趨勢；淡旺季表與縣市收在詳細數據 */}
        <Section title="市場概況" extra={<Typography fontSize={12.5} color="text.secondary">{shownPeriod}・電子發票口徑{o.demo ? '・示範資料' : ''}</Typography>}>
          <Box sx={{ p: { xs: 1.5, sm: 2 } }}>
            <Typography fontSize={15} lineHeight={1.7} mb={1.5} data-testid="ca-market-lead">{overviewLead(o, data.season, period)}</Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: warn.length ? 'repeat(3, 1fr)' : 'repeat(4, 1fr)' }, gap: 0, '& > *': { ml: '-1px', mt: '-1px' }, pl: '1px', pt: '1px' }}>
              {warn.length ? (<>
                <Kpi label="比去年同期" value={<Pct x={o.yoyPeriod} />} sub={o.yoyPeriod == null ? '去年同期資料不足' : '發票金額'} />
                <Kpi label={`最新月（${ymLabel(o.period.to)}）比去年同月`} value={<Pct x={o.yoyMonth} />} sub="單月波動大，請看長期趨勢" />
              </>) : (<>
                <Kpi label="發票金額（元）" value={fmtMoney(o.amount)} sub={o.yoyPeriod != null ? <>比去年同期 <Pct x={o.yoyPeriod} /></> : '去年同期資料不足'} />
                <Kpi label="發票張數" value={fmtCount(o.invoices)} sub={`${o.period.monthsWithData} 個月`} />
                <Kpi label="平均每張（元）" value={fmtMoney(o.avgPerInvoice)} />
              </>)}
              <Kpi label="營業家數" value={o.businesses ? o.businesses.count.toLocaleString('zh-TW') : '—'} sub={o.businesses ? `稅籍登記・${o.businesses.statDate}` : '沒有對應的登記資料'} />
            </Box>
            <Box mt={1.5}>{data.trend.rows.length ? <TrendChart rows={data.trend.rows} compact={isMobile} /> : <Typography fontSize={13} color="text.disabled">沒有資料</Typography>}</Box>
            <Button size="small" onClick={() => setDetail((v) => !v)} aria-expanded={detail} endIcon={<ExpandMore sx={{ transform: detail ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />} sx={{ mt: 1, px: 0.75, fontSize: 12.5 }}>{detail ? '收合詳細數據' : '詳細數據（淡旺季、縣市）'}</Button>
            {detail && (
              <Stack gap={2} mt={1} data-testid="ca-market-detail">
                <Box><Typography fontSize={13.5} fontWeight={700} mb={0.75}>淡旺季</Typography><Seasonality data={data.season} compact={isMobile} /></Box>
                <Box>
                  <Typography fontSize={13.5} fontWeight={700} mb={0.25}>縣市分布</Typography>
                  <Typography fontSize={12} color="text.secondary" mb={0.75}>商家所在地・{shownPeriod}{warn.length ? '。多為總公司登記地，不代表客群所在地' : ''}</Typography>
                  <Cities data={data.city} compact={isMobile} />
                </Box>
              </Stack>
            )}
          </Box>
        </Section>
        {/* 2. 消費者需求：市場口碑＋目標客群人口 */}
        <Section title="消費者需求">
          <Stack gap={2.5} sx={{ p: { xs: 1.5, sm: 2 } }}>
            {insight?.voc && <Box><Typography fontSize={14} fontWeight={700} mb={1}>市場口碑</Typography><VocNeeds voc={insight.voc} /></Box>}
            <Box><Typography fontSize={14} fontWeight={700} mb={1}>目標客群人口</Typography><PopulationSection api={api} compact={isMobile} audience={project.settings?.audience} /></Box>
          </Stack>
        </Section>
        {/* 3. 競爭態勢：新進入者、各品牌口碑 */}
        {(entrants || insight?.voc?.brands?.length > 0) && (
          <Section title="競爭態勢">
            <Stack gap={2.5} sx={{ p: { xs: 1.5, sm: 2 } }}>
              {entrants && <Box><Typography fontSize={14} fontWeight={700} mb={1}>新進入者</Typography><NewEntrants data={entrants} compact={isMobile} /></Box>}
              {insight?.voc?.brands?.length > 0 && <Box><Typography fontSize={14} fontWeight={700} mb={1}>各品牌口碑</Typography><VocBrands voc={insight.voc} /></Box>}
            </Stack>
          </Section>
        )}
        {/* 4. 市場機會（AI 市場洞察） */}
        {insightCtl && <MarketInsight insight={insight} codes={confirmed.map((x) => x.code)} ctl={insightCtl} actions={actions} market={isMarketMode(project)} />}
        <Section title="資料來源" open={showSources} onToggle={() => setShowSources((v) => !v)}>
          <Box sx={{ p: { xs: 1.5, sm: 2 } }}><Sources list={o.sources || []} latest={o.latestMonth} demo={!!o.demo} /></Box>
        </Section>
      </>)}
    </Stack>
  );
}
