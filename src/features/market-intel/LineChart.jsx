// 折線圖（純 SVG）：單一或兩條序列（目前期間＋前一期間虛線），滑過顯示日期與數值；少於 MIN_POINTS 點不畫，改顯示「資料不足」
import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Stack, Typography } from '@mui/material';
import { MIN_POINTS, fmtNum } from './intel';

const AXIS = '#6b7280'; const GRID = '#eef0f3'; const MAIN = '#4f46e5'; const PREV = '#9ca3af';

function useWidth(ref) {
  const [w, setW] = useState(560);
  useEffect(() => {
    const el = ref.current; if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))));
    ro.observe(el); return () => ro.disconnect();
  }, [ref]);
  return w;
}

// points：[[日期, 數值], …]；prev：前一期間（依序號對齊，畫成虛線）
export default function LineChart({ points, prev, height = 180, digits = 2, label, unit = '', format = (v) => fmtNum(v, digits) }) {
  const box = useRef(null);
  const W = useWidth(box); const H = height; const pad = { l: 52, r: 12, t: 10, b: 22 };
  const [hover, setHover] = useState(-1);
  const data = useMemo(() => (points || []).filter((p) => Number.isFinite(Number(p[1]))), [points]);
  const prevData = useMemo(() => (prev || []).filter((p) => Number.isFinite(Number(p[1]))), [prev]);
  if (data.length < MIN_POINTS) return <Typography fontSize={13} color="text.hint" sx={{ py: 2 }}>資料不足（少於 {MIN_POINTS} 筆），暫不顯示圖表</Typography>;
  const all = [...data, ...prevData].map((p) => Number(p[1]));
  let lo = Math.min(...all); let hi = Math.max(...all); if (hi === lo) { hi += Math.abs(hi) * 0.01 || 1; lo -= Math.abs(lo) * 0.01 || 1; }
  const span = hi - lo; lo -= span * 0.08; hi += span * 0.08;
  const iw = W - pad.l - pad.r; const ih = H - pad.t - pad.b; const n = Math.max(data.length, prevData.length);
  const x = (i) => pad.l + (n <= 1 ? 0 : (i / (n - 1)) * iw); const y = (v) => pad.t + ih - ((v - lo) / (hi - lo)) * ih;
  const path = (list) => list.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(Number(p[1])).toFixed(1)}`).join('');
  const ticks = [0, 0.5, 1].map((f) => lo + f * (hi - lo));
  const labelIdx = [0, Math.floor((data.length - 1) / 2), data.length - 1];
  const onMove = (e) => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.round(((e.clientX - r.left - pad.l) / iw) * (n - 1)); setHover(Math.max(0, Math.min(data.length - 1, i))); };
  const h = hover >= 0 ? data[hover] : null; const hp = hover >= 0 ? prevData[hover] : null;
  return (
    <Box ref={box} sx={{ position: 'relative', width: '100%' }}>
      <svg width={W} height={H} role="img" aria-label={`${label || '趨勢'}：${data[0][0]} ${format(data[0][1])} → ${data[data.length - 1][0]} ${format(data[data.length - 1][1])}${unit ? ` ${unit}` : ''}`}
        onMouseMove={onMove} onMouseLeave={() => setHover(-1)} style={{ display: 'block', touchAction: 'pan-y' }}>
        {ticks.map((t) => (
          <g key={t}><line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={GRID} /><text x={pad.l - 6} y={y(t) + 4} fontSize="11" fill={AXIS} textAnchor="end">{format(t)}</text></g>
        ))}
        {labelIdx.map((i) => <text key={i} x={x(i)} y={H - 6} fontSize="11" fill={AXIS} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'}>{data[i][0].slice(0, 10)}</text>)}
        {prevData.length > 1 && <path d={path(prevData)} fill="none" stroke={PREV} strokeWidth="1.5" strokeDasharray="4 3" />}
        <path d={path(data)} fill="none" stroke={MAIN} strokeWidth="2" strokeLinejoin="round" />
        {h && <><line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="#c7cbd3" /><circle cx={x(hover)} cy={y(Number(h[1]))} r="4" fill={MAIN} stroke="#fff" strokeWidth="2" /></>}
      </svg>
      {h && (
        <Box role="tooltip" sx={{ position: 'absolute', top: 4, left: x(hover) > W / 2 ? undefined : x(hover) + 10, right: x(hover) > W / 2 ? W - x(hover) + 10 : undefined, pointerEvents: 'none',
          bgcolor: '#fff', border: 1, borderColor: 'divider', borderRadius: 1.5, boxShadow: '0 6px 16px rgba(17,24,39,.12)', px: 1.25, py: 0.75, fontSize: 12 }}>
          <Typography fontSize={12} fontWeight={600}>{h[0]}</Typography>
          <Stack direction="row" gap={1}><Box sx={{ color: 'text.secondary' }}>本期</Box><Box sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{format(h[1])} {unit}</Box></Stack>
          {hp && <Stack direction="row" gap={1}><Box sx={{ color: 'text.secondary' }}>前一期間（{hp[0]}）</Box><Box sx={{ fontVariantNumeric: 'tabular-nums' }}>{format(hp[1])}</Box></Stack>}
        </Box>
      )}
    </Box>
  );
}
