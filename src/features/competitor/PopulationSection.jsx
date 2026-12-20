// 市場數據 › 人口分布：戶籍人口（內政部戶政司），依目標年齡層看各縣市人數、占比、年增率與年齡結構
// - 只顯示資料庫計算的數字（mk_population）；不推論需求或競品客群
// - 目標年齡層為頁面上的選單（不存入專案設定）
import { useEffect, useState } from 'react';
import { Box, Button, CircularProgress, Link, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { DOC_TABLE_SX } from './doc';

export const AGE_PRESETS = [['all', '全部年齡', 0, null], ['0-19', '0–19 歲', 0, 19], ['20-39', '20–39 歲', 20, 39], ['40-59', '40–59 歲', 40, 59], ['60-69', '60–69 歲', 60, 69], ['60+', '60 歲以上', 60, null]];
const INK = '#4f46e5'; const MALE = '#3a8fd4'; const FEMALE = '#c0569a';
const fmtPeople = (n) => (n == null ? '—' : n >= 1e4 ? `${(n / 1e4).toFixed(n >= 1e6 ? 0 : 1)} 萬` : n.toLocaleString('zh-TW'));
const pct = (x, sign = false) => (x == null ? '—' : `${sign && x > 0 ? '+' : ''}${(x * 100).toFixed(1)}%`);
const Yoy = ({ x }) => <Box component="span" sx={{ color: x == null ? 'text.disabled' : x >= 0 ? '#047857' : '#b91c1c', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{pct(x, true)}</Box>;
const ym = (s) => (s ? `${s.slice(0, 4)}/${s.slice(5, 7)}` : '—');

// 年齡結構（人口金字塔）：左男、右女；目標年齡層深色
function Pyramid({ bands, from, to, compact }) {
  const rows = bands.slice().sort((a, b) => b.band - a.band);
  const max = Math.max(1, ...rows.flatMap((r) => [r.male, r.female]));
  const W = compact ? 360 : 400; const rowH = compact ? 13 : 15; const mid = W / 2; const label = compact ? 40 : 52; const H = rows.length * rowH + 22;
  const w = (v) => ((mid - label / 2 - 4) * v) / max;
  const inT = (b) => b >= from && (to == null || b <= to);
  return (
    <Box>
      <Box component="svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="年齡結構（男女人口）" sx={{ width: '100%', height: 'auto', display: 'block' }}>
        {rows.map((r, i) => {
          const y = i * rowH; const on = inT(r.band);
          return (
            <g key={r.band}>
              <title>{`${r.band === 100 ? '100 歲以上' : `${r.band}–${r.band + 4} 歲`}：男 ${r.male.toLocaleString('zh-TW')}、女 ${r.female.toLocaleString('zh-TW')}`}</title>
              <rect x={mid - label / 2 - w(r.male)} y={y + 1} width={w(r.male)} height={rowH - 3} rx="1.5" fill={MALE} opacity={on ? 1 : 0.3} />
              <rect x={mid + label / 2} y={y + 1} width={w(r.female)} height={rowH - 3} rx="1.5" fill={FEMALE} opacity={on ? 1 : 0.3} />
              {(r.band % 10 === 0 || r.band === 100) && <text x={mid} y={y + rowH - 3} textAnchor="middle" fontSize={compact ? 10 : 11} fill="#6b7280">{r.band === 100 ? '100+' : r.band}</text>}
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
export default function PopulationSection({ api, compact, audience = '' }) {
  const custom = presetFromAudience(audience);
  const presets = custom && !AGE_PRESETS.some((x) => x[0] === custom[0]) ? [...AGE_PRESETS, custom] : AGE_PRESETS;
  const [age, setAge] = useState(custom ? custom[0] : 'all');
  const [county, setCounty] = useState('');
  const [data, setData] = useState(undefined); // undefined = 載入中；null = 讀取失敗
  const [all, setAll] = useState(false);
  const preset = presets.find((x) => x[0] === age) || AGE_PRESETS[0];
  useEffect(() => {
    if (!api.market.population) { setData(null); return undefined; }
    let live = true; setData(undefined);
    api.market.population(county || null, preset[2], preset[3]).then((r) => live && setData(r)).catch(() => live && setData(null));
    return () => { live = false; };
  }, [api, county, age]); // eslint-disable-line react-hooks/exhaustive-deps

  if (data === undefined) return <Box py={2}><CircularProgress size={20} /></Box>;
  if (data === null) return <Typography fontSize={13.5} color="text.secondary">人口資料讀取失敗。</Typography>;
  if (!data.hasData) return <Typography fontSize={13.5} color="text.secondary">尚未同步人口資料。</Typography>;
  const t = data.totals || {};
  const yoy = t.targetPrev ? (t.target - t.targetPrev) / t.targetPrev : null;
  const list = all ? data.counties : data.counties.slice(0, 10);
  const maxN = Math.max(1, ...data.counties.map((c) => c.target || 0));
  const whole = age === 'all';
  return (
    <Box data-testid="ca-market-population">
      <Stack direction="row" gap={1} flexWrap="wrap" mb={1.5}>
        <TextField select size="small" value={age} onChange={(e) => setAge(e.target.value)} sx={{ minWidth: 140 }} slotProps={{ select: { SelectDisplayProps: { 'aria-label': '目標年齡層' } } }}>
          {presets.map(([k, l]) => <MenuItem key={k} value={k}>{l}{custom && k === custom[0] ? '（目標客群）' : ''}</MenuItem>)}
        </TextField>
        <TextField select size="small" value={county} onChange={(e) => setCounty(e.target.value)} sx={{ minWidth: 140 }} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '年齡結構的範圍' } } }}>
          <MenuItem value="">全國</MenuItem>
          {data.counties.map((c) => <MenuItem key={c.county} value={c.county}>{c.county}</MenuItem>)}
        </TextField>
      </Stack>
      <Typography fontSize={14} lineHeight={1.8}>
        {ym(data.statMonth)} {county || '全國'}{whole ? '人口' : ` ${preset[1]}人口`} <b>{fmtPeople(whole ? t.total : t.target)}</b>
        {!whole && t.total ? <>，占 {pct(t.target / t.total)}</> : null}
        {yoy != null && <>，比去年同月 <Yoy x={yoy} /></>}。
      </Typography>

      <Box sx={{ display: 'grid', gridTemplateColumns: compact ? 'minmax(0,1fr)' : 'minmax(0, 3fr) minmax(0, 2fr)', gap: 2.5, mt: 1.5, alignItems: 'start' }}>
        <Box sx={{ ...DOC_TABLE_SX, ...(compact ? { '& td, & th': { px: '8px !important' } } : {}) }}>
          <Table size="small" aria-label="各縣市目標年齡層人口" sx={compact ? { tableLayout: 'fixed', width: '100%' } : undefined}>
            <TableHead><TableRow><TableCell sx={{ width: compact ? 30 : 40, ...(compact ? { px: '4px !important' } : {}) }}>#</TableCell><TableCell sx={{ width: compact ? 56 : 88 }}>縣市</TableCell><TableCell>{whole ? '人口' : '目標年齡層人口'}</TableCell>{!whole && <TableCell sx={{ width: compact ? 58 : 80 }}>{compact ? '占比' : '占縣市'}</TableCell>}<TableCell sx={{ width: compact ? 62 : 72 }}>YoY</TableCell></TableRow></TableHead>
            <TableBody>
              {list.map((c, i) => (
                <TableRow key={c.county}>
                  <TableCell sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', ...(compact ? { px: '4px !important' } : {}) }}>{i + 1}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{c.county}</TableCell>
                  <TableCell>
                    <Typography fontSize={13.5} sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtPeople(c.target)}<Box component="span" color="text.secondary" sx={{ fontSize: 12, ml: 0.5 }}>{pct(c.ofNation)}</Box></Typography>
                    <Box sx={{ mt: 0.5, height: 4, bgcolor: '#eceae6', borderRadius: 2, overflow: 'hidden' }} aria-hidden><Box sx={{ width: `${(c.target / maxN) * 100}%`, height: '100%', bgcolor: INK }} /></Box>
                  </TableCell>
                  {!whole && <TableCell sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{pct(c.share)}</TableCell>}
                  <TableCell sx={{ whiteSpace: 'nowrap' }}><Yoy x={c.yoy} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {data.counties.length > 10 && <Button size="small" onClick={() => setAll(!all)} sx={{ mt: 1 }}>{all ? '只顯示前 10 名' : `顯示全部 ${data.counties.length} 個縣市`}</Button>}
        </Box>
        <Box>
          <Typography fontSize={13.5} fontWeight={700} mb={0.5}>年齡結構・{county || '全國'}</Typography>
          <Pyramid bands={data.bands} from={whole ? 0 : data.ageFrom} to={whole ? null : data.ageTo == null ? null : data.ageTo - 4} compact={compact} />
        </Box>
      </Box>
      <Typography fontSize={12.5} color="text.secondary" mt={1.25}>
        資料來源：<Link href={data.source?.url} target="_blank" rel="noopener noreferrer">{data.source?.agency}・{data.source?.name}</Link>（{ym(data.statMonth)}）。戶籍地人口，不一定是實際居住地；人口數不等於消費需求。
      </Typography>
    </Box>
  );
}
