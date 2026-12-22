// 市場數據 › 潛在客群分布：戶籍人口（內政部戶政司），依年齡與地區篩選，看人口數、占比、年增率、排名、規模 × 成長與年齡結構
// - 數字全部來自 mk_population；排名、重點、全國基準由程式計算（populationStats.js），不經 AI
// - 不推論需求、購買意願或競品客群；年齡與地區為頁面上的篩選（不存入專案設定）
import { useEffect, useRef, useState } from 'react';
import { Box, Button, CircularProgress, Link, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import GroupsOutlined from '@mui/icons-material/GroupsOutlined';
import PieChartOutline from '@mui/icons-material/PieChartOutline';
import TrendingUp from '@mui/icons-material/TrendingUp';
import { DOC_TABLE_SX } from './doc';
import { MIN_TARGET, growth, popHighlights, rankCounties } from './populationStats';
import { selectRowSx, useChartWidth } from './ui';

export const AGE_PRESETS = [['all', '全部年齡', 0, null], ['0-19', '0–19 歲', 0, 19], ['20-39', '20–39 歲', 20, 39], ['40-59', '40–59 歲', 40, 59], ['60-69', '60–69 歲', 60, 69], ['60+', '60 歲以上', 60, null]];
const INK = '#4f46e5'; const MALE = '#3a8fd4'; const FEMALE = '#c0569a';
const pct = (x, sign = false) => (x == null ? '—' : `${sign && x > 0 ? '+' : ''}${(x * 100).toFixed(1)}%`);
const Yoy = ({ x }) => <Box component="span" sx={{ color: x == null ? 'text.disabled' : x >= 0 ? '#047857' : '#b91c1c', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{pct(x, true)}</Box>;
const ym = (s) => (s ? `${s.slice(0, 4)}/${s.slice(5, 7)}` : '—');

// 年齡結構（人口金字塔）：左男、右女；目標年齡層深色
function Pyramid({ bands, from, to, compact }) {
  const rows = bands.slice().sort((a, b) => b.band - a.band);
  const max = Math.max(1, ...rows.flatMap((r) => [r.male, r.female]));
  const [box, cw] = useChartWidth(compact ? 360 : 400); const W = Math.min(cw, 560); // 座標寬度＝容器實際寬度（最寬 560，文字不縮放）
  // 列高隨寬度等比例（與原本版面相同）
  const rowH = Math.min(22, Math.round((compact ? 13 : 15) * Math.max(1, W / (compact ? 360 : 400)))); const mid = W / 2; const label = compact ? 40 : 52; const H = rows.length * rowH + 22;
  const w = (v) => ((mid - label / 2 - 4) * v) / max;
  const inT = (b) => b >= from && (to == null || b <= to);
  return (
    <Box ref={box}>
      <Box component="svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="年齡結構（男女人口）" sx={{ width: W, maxWidth: '100%', height: 'auto', display: 'block', mx: 'auto' }}>
        {rows.map((r, i) => {
          const y = i * rowH; const on = inT(r.band);
          return (
            <g key={r.band}>
              <title>{`${r.band === 100 ? '100 歲以上' : `${r.band}–${r.band + 4} 歲`}：男 ${r.male.toLocaleString('zh-TW')}、女 ${r.female.toLocaleString('zh-TW')}`}</title>
              <rect x={mid - label / 2 - w(r.male)} y={y + 1} width={w(r.male)} height={rowH - 3} rx="1.5" fill={MALE} opacity={on ? 1 : 0.3} />
              <rect x={mid + label / 2} y={y + 1} width={w(r.female)} height={rowH - 3} rx="1.5" fill={FEMALE} opacity={on ? 1 : 0.3} />
              {(r.band % 10 === 0 || r.band === 100) && <text x={mid} y={y + rowH - 3} textAnchor="middle" fontSize={compact ? 10 : 11} fill="#4b5563">{r.band === 100 ? '100+' : r.band}</text>}
            </g>
          );
        })}
        <text x={mid - label / 2 - 4} y={H - 6} textAnchor="end" fontSize="11.5" fontWeight="600" fill={MALE}>男</text>
        <text x={mid + label / 2 + 4} y={H - 6} fontSize="11.5" fontWeight="600" fill={FEMALE}>女</text>
      </Box>
    </Box>
  );
}

// 依專案設定的目標客群預設年齡層（例如「平均40歲以上」→ 40 歲以上、「25-44 歲」→ 25–44 歲）；看不出年齡時為全部年齡
export function presetFromAudience(text) {
  const t = String(text || '');
  const r = t.match(/(\d{1,2})\s*(?:歲)?\s*[-–~～至到]\s*(\d{1,2})\s*歲/); if (r) return [`${r[1]}-${r[2]}`, `${r[1]}–${r[2]} 歲`, Number(r[1]), Number(r[2])];
  const p = t.match(/(\d{1,2})\s*歲?\s*以上/); if (p) return [`${p[1]}+`, `${p[1]} 歲以上`, Number(p[1]), null];
  return null;
}
const SORTS = [['target', '人口數'], ['share', '占縣市人口'], ['yoy', '年增率']];
const AGE_STEPS = Array.from({ length: 21 }, (_, i) => i * 5); // 0, 5, …, 100（100 = 100 歲以上）
const ageLabel = (from, to) => (to == null ? (from === 0 ? '全部年齡' : `${from} 歲以上`) : `${from}–${to} 歲`);
const fmtWan = (n) => (n == null ? '—' : n >= 1e4 ? `${Number((n / 1e4).toFixed(n >= 1e6 ? 0 : 1)).toLocaleString('zh-TW')} 萬` : n.toLocaleString('zh-TW'));

function Metric({ label, value, sub, color }) {
  return (
    <Box minWidth={0}>
      <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
      <Typography fontSize={{ xs: 19, sm: 22 }} fontWeight={700} lineHeight={1.35} color={color} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
      {sub && <Typography fontSize={12.5} color="text.secondary">{sub}</Typography>}
    </Box>
  );
}

// 橫向排名：年增率有負值時以 0 為中線
function RankBars({ rows, sortKey, selected, onPick, compact }) {
  const vals = rows.map((c) => c[sortKey]).filter((v) => v != null);
  const neg = sortKey === 'yoy' && vals.some((v) => v < 0);
  const maxPos = Math.max(0, ...vals); const maxNeg = neg ? Math.max(0, ...vals.map((v) => -v)) : 0;
  const span = maxPos + maxNeg || 1; const zero = (maxNeg / span) * 100;
  const fmt = (v) => (sortKey === 'target' ? fmtWan(v) : pct(v, sortKey === 'yoy'));
  return (
    <Stack gap={0.5} data-testid="ca-pop-rank">
      {rows.map((c, i) => {
        const v = c[sortKey]; const on = selected === c.county;
        const w = v == null ? 0 : (Math.abs(v) / span) * 100;
        return (
          <Box key={c.county} component="button" type="button" onClick={() => onPick(c.county)} aria-pressed={on} data-testid="ca-pop-rank-row"
            sx={{ border: 0, m: 0, font: 'inherit', color: 'inherit', textAlign: 'left', width: '100%', display: 'flex', alignItems: 'center', gap: 1, px: 1, py: 0.5, minHeight: 36, borderRadius: 1, cursor: 'pointer', ...selectRowSx(on, 'transparent') }}>
            <Typography fontSize={12.5} color="text.secondary" sx={{ width: 18, flex: 'none', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{i + 1}</Typography>
            <Typography fontSize={13.5} fontWeight={on ? 700 : 400} sx={{ width: compact ? 48 : 56, flex: 'none' }}>{c.county}</Typography>
            <Box flex={1} sx={{ position: 'relative', height: 10 }}>
              {neg && <Box sx={{ position: 'absolute', left: `${zero}%`, top: -3, bottom: -3, width: '1px', bgcolor: '#d1d5db' }} />}
              {v != null && <Box sx={{ position: 'absolute', top: 0, height: '100%', borderRadius: 5, left: v < 0 ? `${zero - w}%` : `${zero}%`, width: `${w}%`, bgcolor: v < 0 ? '#b91c1c' : (c.target || 0) < MIN_TARGET && sortKey !== 'target' ? '#a5a1f0' : INK }} />}
            </Box>
            <Typography fontSize={13.5} sx={{ width: compact ? 58 : 66, flex: 'none', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: sortKey === 'yoy' && v != null ? (v >= 0 ? '#047857' : '#b91c1c') : undefined }}>{fmt(v)}</Typography>
          </Box>
        );
      })}
    </Stack>
  );
}

// 規模 × 成長：橫軸目標人口（對數刻度），縱軸年增率，虛線為全國年增率；空心點為目標人口未滿 10 萬
function Scatter({ counties, base, selected, onPick, compact }) {
  const [box, W] = useChartWidth(compact ? 360 : 680); // 座標寬度＝容器實際寬度（文字不縮放）
  const pts = counties.filter((c) => c.target > 0 && c.yoy != null);
  if (!pts.length) return <Typography fontSize={13.5} color="text.secondary">沒有可比較的年增率資料。</Typography>;
  const H = Math.round(Math.min(420, Math.max(260, W * (compact ? 0.83 : 0.5)))); const L = 46; const R = 16; const T = 14; const B = 40;
  const lx = (v) => Math.log10(v);
  // 對數座標的範圍貼近資料（左右各留一點空間），刻度只放範圍內的 10 的次方
  const xMin = lx(Math.min(...pts.map((c) => c.target))) - 0.15; const xMax = lx(Math.max(...pts.map((c) => c.target))) + 0.15;
  const ys = pts.map((c) => c.yoy).concat(base != null ? [base] : []);
  const pad = Math.max(0.002, (Math.max(...ys) - Math.min(...ys)) * 0.12);
  const yMin = Math.min(0, Math.min(...ys) - pad); const yMax = Math.max(...ys) + pad;
  const x = (v) => L + ((lx(v) - xMin) / (xMax - xMin || 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - yMin) / (yMax - yMin || 1)) * (H - T - B);
  const xt = []; for (let e = Math.ceil(xMin); e <= Math.floor(xMax); e += 1) xt.push(10 ** e);
  const step = (yMax - yMin) > 0.03 ? 0.01 : 0.005; const yt = []; for (let v = Math.ceil(yMin / step) * step; v <= yMax + 1e-9; v += step) yt.push(Number(v.toFixed(4)));
  const big = pts.filter((c) => c.target >= MIN_TARGET);
  const label = new Set([...rankCounties(big, 'target').slice(0, compact ? 4 : 6), ...rankCounties(big, 'yoy').slice(0, 1), ...rankCounties(big, 'yoy').slice(-1)].map((c) => c.county).concat(selected ? [selected] : []));
  const xLabel = (v) => (v >= 1e4 ? `${(v / 1e4).toLocaleString('zh-TW')} 萬` : v.toLocaleString('zh-TW'));
  return (
    <Box ref={box} data-testid="ca-pop-scatter">
      <Box component="svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="各縣市目標人口與年增率" sx={{ width: '100%', height: 'auto', display: 'block' }}>
        {yt.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#e5e7eb" /><text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11.5" fill="#4b5563">{`${(v * 100).toFixed(1)}%`}</text></g>)}
        {xt.map((v) => <text key={v} x={x(v)} y={H - B + 16} textAnchor="middle" fontSize="11.5" fill="#4b5563">{xLabel(v)}</text>)}
        <text x={(L + W - R) / 2} y={H - 6} textAnchor="middle" fontSize="11.5" fill="#4b5563">目標人口（對數刻度）</text>
        {base != null && <g><line x1={L} x2={W - R} y1={y(base)} y2={y(base)} stroke="#047857" strokeDasharray="5 4" /><text x={L + 4} y={y(base) - 5} fontSize="11.5" fill="#047857">{`全國 ${pct(base, true)}`}</text></g>}
        {pts.map((c) => {
          const on = selected === c.county; const small = c.target < MIN_TARGET; const above = base != null && c.yoy > base;
          return (
            <g key={c.county} role="button" tabIndex={0} aria-label={`${c.county}：目標人口 ${fmtWan(c.target)}、年增率 ${pct(c.yoy, true)}`} style={{ cursor: 'pointer', outline: 'none' }}
              onClick={() => onPick(c.county)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(c.county); } }} data-testid="ca-pop-point">
              <title>{`${c.county}：${fmtWan(c.target)}、${pct(c.yoy, true)}`}</title>
              <circle cx={x(c.target)} cy={y(c.yoy)} r={14} fill="transparent" />
              <circle cx={x(c.target)} cy={y(c.yoy)} r={on ? 7 : 5.5} fill={small ? '#fff' : above ? INK : '#9ca3af'} stroke={on ? '#111827' : small ? '#9ca3af' : '#fff'} strokeWidth={on ? 2 : 1.5} />
              {label.has(c.county) && (x(c.target) > W - R - 52
                ? <text x={x(c.target) - 8} y={y(c.yoy) - 7} textAnchor="end" fontSize="11.5" fontWeight={on ? 700 : 400} fill="#111827">{c.county}</text>
                : <text x={x(c.target) + 8} y={y(c.yoy) - 7} fontSize="11.5" fontWeight={on ? 700 : 400} fill="#111827">{c.county}</text>)}
            </g>
          );
        })}
      </Box>
      <Typography fontSize={12.5} color="text.secondary" mt={0.5}>深色：高於全國年增率；灰色：低於全國；空心：目標人口未滿 10 萬，年增率容易受小基數影響。</Typography>
    </Box>
  );
}

export default function PopulationSection({ api, compact, audience = '' }) {
  const custom = presetFromAudience(audience);
  const presets = custom && !AGE_PRESETS.some((x) => x[0] === custom[0]) ? [...AGE_PRESETS, custom] : AGE_PRESETS;
  const [age, setAge] = useState(custom ? custom[0] : 'all');
  const [range, setRange] = useState([40, null]); // 自訂年齡：起、迄（null = 以上）
  const [county, setCounty] = useState('');
  const [view, setView] = useState('rank');
  const [sortKey, setSortKey] = useState('target');
  const [all, setAll] = useState(false);
  const [showTable, setShowTable] = useState(false);
  const [state, setState] = useState(undefined); // undefined = 載入中；null = 讀取失敗
  const cache = useRef(new Map());
  const preset = age === 'custom' ? ['custom', ageLabel(range[0], range[1] == null ? null : range[1] + 4), range[0], range[1] == null ? null : range[1] + 4] : presets.find((x) => x[0] === age) || AGE_PRESETS[0];
  const [from, to] = [preset[2], preset[3]];
  const whole = from === 0 && to == null;

  useEffect(() => {
    if (!api.market.population) { setState(null); return undefined; }
    let live = true; setState((s) => (s ? { ...s, loading: true } : undefined));
    // 同一組條件只查一次：全國（縣市排名與全國基準）、所選地區（年齡結構）、全部年齡（總人口年增率）
    const get = (c, f, t) => { const k = `${c || ''}|${f}|${t ?? ''}`; if (!cache.current.has(k)) cache.current.set(k, api.market.population(c || null, f, t).catch((e) => { cache.current.delete(k); throw e; })); return cache.current.get(k); };
    Promise.all([get(null, from, to), county ? get(county, from, to) : null, whole ? null : get(county || null, 0, null)])
      .then(([nat, reg, allAge]) => live && setState({ nat, reg: reg || nat, allAge: allAge || reg || nat }))
      .catch(() => live && setState(null));
    return () => { live = false; };
  }, [api, county, from, to, whole]);

  if (state === undefined) return <Box py={2}><CircularProgress size={20} /></Box>;
  if (state === null) return <Typography fontSize={13.5} color="text.secondary">人口資料讀取失敗。</Typography>;
  const { nat, reg, allAge } = state;
  if (!nat.hasData) return <Typography fontSize={13.5} color="text.secondary">尚未同步人口資料。</Typography>;
  const t = reg.totals || {};
  const yoy = growth(t.target, t.targetPrev);
  const natYoy = growth(nat.totals?.target, nat.totals?.targetPrev);
  const totalYoy = growth(allAge.totals?.target, allAge.totals?.targetPrev);
  const sel = county ? nat.counties.find((c) => c.county === county) : null;
  const sorts = whole ? SORTS.filter(([k]) => k !== 'share') : SORTS;
  const key = sorts.some(([k]) => k === sortKey) ? sortKey : 'target';
  const ranked = rankCounties(nat.counties, key);
  const shown = all ? ranked : ranked.slice(0, 10);
  const hl = popHighlights(nat.counties, { wholeAge: whole });
  const pick = (c) => setCounty((v) => (v === c ? '' : c));
  const region = county || '全國';
  const ageText = whole ? '全部年齡' : preset[1];
  const HL = { largest: [GroupsOutlined, '人口最多', (h) => `${fmtWan(h.value)}，占全國目標人口 ${pct(h.ofNation)}`], share: [PieChartOutline, '占縣市人口比例最高', (h) => `${ageText}占當地人口 ${pct(h.value)}`], growth: [TrendingUp, '年增率最高', (h) => `比去年同月 ${pct(h.value, true)}`] };

  return (
    <Box data-testid="ca-market-population" sx={{ opacity: state.loading ? 0.6 : 1, transition: 'opacity .15s' }}>
      {/* 標題與篩選 */}
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.25} justifyContent="space-between" alignItems={{ sm: 'flex-start' }}>
        <Box>
          <Typography fontSize={15} fontWeight={700}>潛在客群分布</Typography>
          <Typography fontSize={12.5} color="text.secondary">{ageText}・{region}・戶籍人口 {ym(nat.statMonth)}</Typography>
        </Box>
        <Stack direction="row" gap={1} flexWrap="wrap">
          <TextField select size="small" value={age} onChange={(e) => setAge(e.target.value)} sx={{ minWidth: 132 }} slotProps={{ select: { SelectDisplayProps: { 'aria-label': '目標年齡層' } } }}>
            {presets.map(([k, l]) => <MenuItem key={k} value={k}>{l}{custom && k === custom[0] ? '（目標客群）' : ''}</MenuItem>)}
            <MenuItem value="custom">自訂年齡</MenuItem>
          </TextField>
          {age === 'custom' && (<>
            <TextField select size="small" value={range[0]} onChange={(e) => { const f = Number(e.target.value); setRange(([, tt]) => [f, tt != null && tt < f ? f : tt]); }} sx={{ minWidth: 84 }} slotProps={{ select: { SelectDisplayProps: { 'aria-label': '起始年齡' } } }}>
              {AGE_STEPS.map((a) => <MenuItem key={a} value={a}>{a} 歲</MenuItem>)}
            </TextField>
            <TextField select size="small" value={range[1] ?? 'up'} onChange={(e) => setRange(([f]) => [f, e.target.value === 'up' ? null : Number(e.target.value)])} sx={{ minWidth: 96 }} slotProps={{ select: { SelectDisplayProps: { 'aria-label': '結束年齡' } } }}>
              {AGE_STEPS.filter((a) => a >= range[0] && a < 100).map((a) => <MenuItem key={a} value={a}>{a + 4} 歲</MenuItem>)}
              <MenuItem value="up">以上</MenuItem>
            </TextField>
          </>)}
          <TextField select size="small" value={county} onChange={(e) => setCounty(e.target.value)} sx={{ minWidth: 112 }} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '地區' } } }}>
            <MenuItem value="">全國</MenuItem>
            {nat.counties.map((c) => <MenuItem key={c.county} value={c.county}>{c.county}</MenuItem>)}
          </TextField>
        </Stack>
      </Stack>

      {/* 重點指標：人口數、占總人口、年增率（選縣市時加占全國目標人口） */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: `repeat(${sel ? 2 : 3}, minmax(0,1fr))`, sm: `repeat(${sel ? 4 : 3}, minmax(0,1fr))` }, gap: 2, mt: 2, pb: 2, borderBottom: '1px solid #e5e7eb' }} data-testid="ca-pop-kpis">
        <Metric label={`${region}${whole ? '人口' : '目標人口'}`} value={fmtWan(whole ? t.total : t.target)} color={INK} sub={ageText} />
        {!whole && <Metric label={`占${region}總人口`} value={pct(t.total ? t.target / t.total : null)} sub={`總人口 ${fmtWan(t.total)}`} />}
        {sel && <Metric label="占全國目標人口" value={pct(sel.ofNation)} sub={`全國 ${fmtWan(nat.totals?.target)}`} />}
        <Metric label="年增率" value={pct(yoy, true)} color={yoy == null ? undefined : yoy >= 0 ? '#047857' : '#b91c1c'} sub={[sel && natYoy != null ? `全國 ${pct(natYoy, true)}` : null, !whole && totalYoy != null ? `總人口 ${pct(totalYoy, true)}` : null].filter(Boolean).join('・') || `比 ${ym(reg.prevMonth)}`} />
      </Box>

      {/* 縣市比較：排名或規模 × 成長 */}
      <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap" mt={2} mb={1}>
        <Typography fontSize={14.5} fontWeight={700}>縣市比較</Typography>
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)} aria-label="檢視方式">
          <ToggleButton value="rank" sx={{ px: 1.25, fontSize: 12.5 }}>排名</ToggleButton>
          <ToggleButton value="scatter" sx={{ px: 1.25, fontSize: 12.5 }}>規模 × 成長</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      {view === 'rank' ? (<>
        <Stack direction="row" gap={0.5} mb={1} role="tablist" aria-label="排序">
          {sorts.map(([k, l]) => (
            <Button key={k} role="tab" aria-selected={key === k} size="small" onClick={() => setSortKey(k)}
              sx={{ borderRadius: 99, px: 1.5, fontSize: 13.5, color: key === k ? 'text.primary' : 'text.secondary', bgcolor: key === k ? '#f3f4f6' : 'transparent', fontWeight: key === k ? 700 : 400, '&:hover': { bgcolor: '#f3f4f6' } }}>{l}</Button>
          ))}
        </Stack>
        <RankBars rows={shown} sortKey={key} selected={county} onPick={pick} compact={compact} />
        {ranked.length > 10 && <Button size="small" onClick={() => setAll(!all)} endIcon={<ExpandMore sx={{ transform: all ? 'rotate(180deg)' : 'none' }} />} sx={{ mt: 0.5, fontSize: 12.5 }}>{all ? '只顯示前 10 名' : `展開全部 ${ranked.length} 個縣市`}</Button>}
        {key !== 'target' && <Typography fontSize={12.5} color="text.secondary" mt={0.5}>淺色長條：目標人口未滿 10 萬，比例與年增率容易受小基數影響。</Typography>}
      </>) : <Scatter counties={nat.counties} base={natYoy} selected={county} onPick={pick} compact={compact} />}

      {/* 年齡結構與重點 */}
      <Box sx={{ display: 'grid', gridTemplateColumns: compact ? 'minmax(0,1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)', gap: 3, mt: 2.5, pt: 2, borderTop: '1px solid #e5e7eb' }}>
        <Box>
          <Typography fontSize={14.5} fontWeight={700} mb={0.75}>年齡結構・{region}</Typography>
          <Pyramid bands={reg.bands} from={whole ? 0 : reg.ageFrom} to={whole ? null : reg.ageTo == null ? null : reg.ageTo - 4} compact={compact} />
        </Box>
        {hl.length > 0 && (
          <Box data-testid="ca-pop-highlights">
            <Typography fontSize={14.5} fontWeight={700} mb={1}>重點</Typography>
            <Stack gap={1.25}>
              {hl.map((h) => { const [Icon, l, d] = HL[h.kind]; return (
                <Stack key={h.kind} direction="row" gap={1.25} alignItems="flex-start">
                  <Icon sx={{ fontSize: 18, color: INK, mt: '2px' }} />
                  <Box minWidth={0}>
                    <Typography fontSize={13.5} color="text.secondary">{l}</Typography>
                    <Link component="button" type="button" underline="hover" onClick={() => setCounty(h.county)} sx={{ fontSize: 14.5, fontWeight: 700, color: 'text.primary' }}>{h.county}</Link>
                    <Typography fontSize={13.5}>{d(h)}</Typography>
                  </Box>
                </Stack>
              ); })}
            </Stack>
            <Typography fontSize={12.5} color="text.secondary" mt={1.25}>只比較目標人口 10 萬以上的縣市。年增率包含年齡自然移入（例如滿 40 歲），不代表人口遷入或需求增加。</Typography>
          </Box>
        )}
      </Box>

      {/* 完整數據（預設收合）與來源 */}
      <Box mt={2} pt={1} sx={{ borderTop: '1px solid #e5e7eb' }}>
        <Button size="small" onClick={() => setShowTable((v) => !v)} aria-expanded={showTable} endIcon={<ExpandMore sx={{ transform: showTable ? 'rotate(180deg)' : 'none' }} />} sx={{ px: 0.75, fontSize: 12.5 }}>完整數據（{nat.counties.length} 個縣市）</Button>
        {showTable && (
          <Box sx={{ ...DOC_TABLE_SX, mt: 0.75, overflowX: 'auto', ...(compact ? { '& td, & th': { px: '6px !important' } } : {}) }}>
            <Table size="small" aria-label="各縣市目標年齡層人口">
              <TableHead><TableRow><TableCell>縣市</TableCell><TableCell>{whole ? '人口' : '目標人口'}</TableCell><TableCell>{compact ? '占全國' : '占全國目標人口'}</TableCell>{!whole && <TableCell>{compact ? '占縣市' : '占縣市人口'}</TableCell>}<TableCell>年增率</TableCell></TableRow></TableHead>
              <TableBody>
                {rankCounties(nat.counties, 'target').map((c) => (
                  <TableRow key={c.county}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{c.county}</TableCell>
                    <TableCell sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{c.target.toLocaleString('zh-TW')}</TableCell>
                    <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{pct(c.ofNation)}</TableCell>
                    {!whole && <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{pct(c.share)}</TableCell>}
                    <TableCell><Yoy x={c.yoy} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
        <Typography fontSize={12.5} color="text.secondary" mt={1}>
          資料來源：<Link href={nat.source?.url} target="_blank" rel="noopener noreferrer">{nat.source?.agency}・{nat.source?.name}</Link>（{ym(nat.statMonth)}，年增率比較 {ym(nat.prevMonth)}）。戶籍地人口，不一定是實際居住地，也不等於消費客群、購買意願或市場需求。
        </Typography>
      </Box>
    </Box>
  );
}
