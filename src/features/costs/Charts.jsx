// 費用圖表（純 SVG，沿用後台色彩與字體）
// - 每日／每月趨勢：直條圖，實際＝實色、估算＝同色斜線紋理（不只靠顏色區分），滑過顯示明細
// - 各服務占比：環圈圖＋旁邊的數值清單（直接標示名稱與金額）
// - AI 模型比較：橫條圖，數值直接標在條末
import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Stack, Typography } from '@mui/material';
import { ACTUAL_COLOR, CATEGORY, twd } from './constants';

const AXIS = '#6b7280';
const GRID = '#eef0f3';

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v)); const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
const short = (v) => (v >= 10000 ? `${(v / 1000).toFixed(v >= 100000 ? 0 : 1)}k` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`);

function Tooltip({ tip }) {
  if (!tip) return null;
  return (
    <Box role="tooltip" sx={{ position: 'absolute', left: tip.x, top: tip.y, transform: `translate(${tip.flip ? '-100%' : '0'}, -100%) translate(${tip.flip ? -10 : 10}px, -8px)`, pointerEvents: 'none', zIndex: 2,
      bgcolor: '#fff', border: 1, borderColor: 'divider', borderRadius: 1.5, boxShadow: '0 6px 16px rgba(17,24,39,.12)', px: 1.25, py: 1, minWidth: 150 }}>
      <Typography fontSize={12} fontWeight={600} mb={0.5}>{tip.title}</Typography>
      {tip.rows.map(([label, value, swatch]) => (
        <Stack key={label} direction="row" alignItems="center" gap={1} sx={{ fontSize: 12 }}>
          {swatch && <Box sx={{ width: 10, height: 10, borderRadius: '2px', flex: 'none', ...swatch }} />}
          <Box sx={{ color: 'text.secondary', flex: 1 }}>{label}</Box>
          <Box sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{value}</Box>
        </Stack>
      ))}
    </Box>
  );
}
const HATCH_ID = 'cost-hatch';
const hatchSwatch = { backgroundColor: '#dbe8fa', backgroundImage: `repeating-linear-gradient(135deg, ${ACTUAL_COLOR} 0 2px, transparent 2px 5px)` };

export function Legend({ items }) {
  return (
    <Stack direction="row" gap={2} flexWrap="wrap" sx={{ fontSize: 12, color: 'text.secondary' }}>
      {items.map(([label, swatch]) => (
        <Stack key={label} direction="row" alignItems="center" gap={0.75}><Box sx={{ width: 12, height: 12, borderRadius: '3px', ...swatch }} />{label}</Stack>
      ))}
    </Stack>
  );
}
export const TREND_LEGEND = [['實際', { bgcolor: ACTUAL_COLOR }], ['估算', hatchSwatch]];

// 直條圖：data = [{ label, tipTitle, actual, estimated }]
function useWidth(ref) {
  const [w, setW] = useState(640);
  useEffect(() => {
    const el = ref.current; if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el); return () => ro.disconnect();
  }, [ref]);
  return w;
}

export function BarTrend({ data, height = 220 }) {
  const box = useRef(null);
  const [tip, setTip] = useState(null);
  const [hover, setHover] = useState(-1);
  const W = useWidth(box); const H = height; const pad = { l: 44, r: 8, t: 12, b: 26 };
  const max = niceMax(Math.max(0, ...data.map((d) => d.actual + d.estimated)));
  const iw = W - pad.l - pad.r; const ih = H - pad.t - pad.b;
  const step = iw / Math.max(1, data.length);
  const bw = Math.max(2, Math.min(28, step - 2));
  const y = (v) => pad.t + ih - (v / max) * ih;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(1, Math.floor(iw / 44))));
  const show = (i, e) => {
    const d = data[i]; const r = box.current.getBoundingClientRect();
    const x = e.clientX - r.left; setHover(i);
    setTip({ x, y: e.clientY - r.top, flip: x > r.width * 0.6, title: d.tipTitle || d.label,
      rows: d.estimated > 0 ? [['實際', twd(d.actual), { bgcolor: ACTUAL_COLOR }], ['估算', twd(d.estimated), hatchSwatch], ['合計', twd(d.actual + d.estimated)]] : [['合計', twd(d.actual)]] });
  };
  return (
    <Box ref={box} sx={{ position: 'relative' }} onMouseLeave={() => { setTip(null); setHover(-1); }}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label="費用趨勢圖" style={{ display: 'block', overflow: 'visible' }}>
        <defs>
          <pattern id={HATCH_ID} patternUnits="userSpaceOnUse" width="5" height="5" patternTransform="rotate(45)">
            <rect width="5" height="5" fill="#dbe8fa" /><rect width="2" height="5" fill={ACTUAL_COLOR} />
          </pattern>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? '#d1d5db' : GRID} strokeWidth="1" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill={AXIS}>{short(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = pad.l + i * step + (step - bw) / 2;
          const ya = y(d.actual); const ye = y(d.actual + d.estimated);
          const dim = hover >= 0 && hover !== i;
          return (
            <g key={d.label + i} opacity={dim ? 0.45 : 1}>
              {d.actual > 0 && <rect x={x} y={ya} width={bw} height={Math.max(1, pad.t + ih - ya)} fill={ACTUAL_COLOR} rx={d.estimated > 0 ? 0 : Math.min(3, bw / 3)} />}
              {d.estimated > 0 && <rect x={x} y={ye} width={bw} height={Math.max(1, ya - ye - (d.actual > 0 ? 1.5 : 0))} fill={`url(#${HATCH_ID})`} rx={Math.min(3, bw / 3)} />}
              {i % labelEvery === 0 && <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize="11" fill={AXIS}>{d.label}</text>}
              <rect x={pad.l + i * step} y={pad.t} width={step} height={ih} fill="transparent" onMouseMove={(e) => show(i, e)} />
            </g>
          );
        })}
      </svg>
      <Tooltip tip={tip} />
    </Box>
  );
}

// 環圈圖：items = [{ key, label, value, color }]
export function Donut({ items, size = 168 }) {
  const [hover, setHover] = useState(null);
  const total = items.reduce((a, b) => a + b.value, 0);
  const r = size / 2 - 4; const ri = r * 0.62; const c = size / 2;
  let a0 = -Math.PI / 2;
  const arcs = total > 0 ? items.filter((it) => it.value > 0).map((it) => {
    const a1 = a0 + (it.value / total) * Math.PI * 2;
    const gap = items.length > 1 ? 0.012 : 0;
    const s = a0 + gap; const e = Math.max(s + 0.001, a1 - gap);
    const large = e - s > Math.PI ? 1 : 0;
    const p = (ang, rad) => [c + rad * Math.cos(ang), c + rad * Math.sin(ang)];
    const [x0, y0] = p(s, r); const [x1, y1] = p(e, r); const [x2, y2] = p(e, ri); const [x3, y3] = p(s, ri);
    const d = it.value >= total ? `M${c} ${c - r}A${r} ${r} 0 1 1 ${c - 0.01} ${c - r}L${c - 0.01} ${c - ri}A${ri} ${ri} 0 1 0 ${c} ${c - ri}Z`
      : `M${x0} ${y0}A${r} ${r} 0 ${large} 1 ${x1} ${y1}L${x2} ${y2}A${ri} ${ri} 0 ${large} 0 ${x3} ${y3}Z`;
    a0 = a1;
    return { ...it, d };
  }) : [];
  const focus = hover ? items.find((i) => i.key === hover) : null;
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} alignItems="center" gap={3}>
      <Box sx={{ position: 'relative', width: size, height: size, flex: 'none' }}>
        <svg width={size} height={size} role="img" aria-label="各服務費用占比">
          {total <= 0 && <circle cx={c} cy={c} r={(r + ri) / 2} fill="none" stroke={GRID} strokeWidth={r - ri} />}
          {arcs.map((a) => <path key={a.key} d={a.d} fill={a.color} opacity={hover && hover !== a.key ? 0.35 : 1} onMouseEnter={() => setHover(a.key)} onMouseLeave={() => setHover(null)} />)}
        </svg>
        <Stack alignItems="center" justifyContent="center" sx={{ position: 'absolute', inset: 0, pointerEvents: 'none', textAlign: 'center', px: 3 }}>
          <Typography fontSize={11.5} color="text.secondary" noWrap sx={{ maxWidth: '100%' }}>{focus ? focus.label : '合計'}</Typography>
          <Typography fontSize={15} fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{twd(focus ? focus.value : total)}</Typography>
          {focus && total > 0 && <Typography fontSize={11.5} color="text.secondary">{((focus.value / total) * 100).toFixed(1)}%</Typography>}
        </Stack>
      </Box>
      <Stack gap={0.75} sx={{ flex: 1, minWidth: 0, width: '100%' }}>
        {items.map((it) => (
          <Stack key={it.key} direction="row" alignItems="center" gap={1} onMouseEnter={() => setHover(it.key)} onMouseLeave={() => setHover(null)}
            sx={{ fontSize: 13, opacity: hover && hover !== it.key ? 0.55 : 1, cursor: 'default' }}>
            <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: it.color, flex: 'none' }} />
            <Box sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'text.secondary' }}>{it.label}</Box>
            <Box sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{twd(it.value)}</Box>
            <Box sx={{ width: 44, textAlign: 'right', color: 'text.disabled', fontVariantNumeric: 'tabular-nums' }}>{total > 0 ? `${Math.round((it.value / total) * 100)}%` : '—'}</Box>
          </Stack>
        ))}
      </Stack>
    </Stack>
  );
}

// 橫條圖：items = [{ key, label, value, estimated, sub }]
export function HBars({ items, color = CATEGORY.ai_model.color }) {
  const max = Math.max(0, ...items.map((i) => i.value));
  return (
    <Stack gap={1.25}>
      {items.map((it) => {
        const w = max > 0 ? (it.value / max) * 100 : 0;
        const est = it.value > 0 ? (it.estimated / it.value) * w : 0;
        return (
          <Box key={it.key}>
            <Stack direction="row" alignItems="baseline" gap={1} mb={0.5}>
              <Typography fontSize={13} flex={1} noWrap>{it.label}</Typography>
              {it.sub && <Typography fontSize={11.5} color="text.disabled">{it.sub}</Typography>}
              <Typography fontSize={13} fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>{twd(it.value)}</Typography>
            </Stack>
            <Box sx={{ height: 10, borderRadius: '0 4px 4px 0', bgcolor: GRID, overflow: 'hidden', display: 'flex' }} title={it.estimated > 0 ? `實際 ${twd(it.value - it.estimated)}・估算 ${twd(it.estimated)}` : undefined}>
              <Box sx={{ width: `${w - est}%`, bgcolor: color }} />
              {est > 0 && <Box sx={{ width: `${est}%`, ...hatchSwatch, ml: w - est > 0 ? '1px' : 0 }} />}
            </Box>
          </Box>
        );
      })}
    </Stack>
  );
}

export function useTrendData(rows, { from, to, mode }) {
  return useMemo(() => {
    const map = new Map();
    if (mode === 'day') {
      for (let d = new Date(`${from}T12:00:00`); d <= new Date(`${to}T12:00:00`); d.setDate(d.getDate() + 1)) {
        const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        map.set(k, { label: `${d.getMonth() + 1}/${d.getDate()}`, tipTitle: k, actual: 0, estimated: 0 });
      }
    } else {
      const s = new Date(`${from}T12:00:00`); s.setDate(1); const e = new Date(`${to}T12:00:00`);
      for (let d = s; d <= e; d.setMonth(d.getMonth() + 1)) {
        const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        map.set(k, { label: `${d.getMonth() + 1}月`, tipTitle: `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`, actual: 0, estimated: 0 });
      }
    }
    for (const r of rows) {
      const k = mode === 'day' ? r.date : r.date.slice(0, 7);
      const b = map.get(k); if (!b) continue;
      b[r.status === 'estimated' ? 'estimated' : 'actual'] += r.amountTwd || 0;
    }
    return [...map.values()];
  }, [rows, from, to, mode]);
}
