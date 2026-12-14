// 分析結果的視覺化（P0）：比較總覽矩陣、功能差異矩陣（含群組覆蓋率）、優先級矩陣、摘要關鍵數字
// 全部沿用既有分析結果（compare.rows／matrix／dimensions、optimize.items），不需要重新分析
// - 著色只對應已存的欄位：verdict（Compare Agent 依事實判定）、功能檢核值、影響／成本／採用網站數
// - 覆蓋率、採用網站數、各項計數都由程式計算；沒有資料的格子顯示「資料不足」或「—」
import { useMemo, useState } from 'react';
import { Box, Chip, Popover, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { PRIORITY } from './constants';
import { VAL, VERDICT, ValIcon } from './ResultTabs';
import { SITE_COLORS, SiteMark } from './MobileResults';

const LINE = '#e2e0dc';
const colorOf = (sites, s) => SITE_COLORS[sites.indexOf(s) % SITE_COLORS.length];
const VALUE_SCORE = { yes: 1, partial: 0.5, not_found: 0, no: 0 };
const PRI_CHIP = { P0: ['#dc2626', '#fee2e2'], P1: ['#b45309', '#fef3c7'], P2: ['#4b5563', '#f3f4f6'] };

// ── 計數（摘要與各節開頭的一句話共用） ──
export function verdictCounts(c, sites) {
  const rows = (c?.rows || []).filter((r) => r.cells);
  return sites.map((s) => {
    const n = { lead: 0, par: 0, lag: 0, unknown: 0 };
    for (const r of rows) n[r.cells[s.id]?.verdict || 'unknown'] += 1;
    return { site: s, ...n, total: rows.length };
  });
}
export const hasVerdicts = (c) => (c?.rows || []).some((r) => r.cells && Object.values(r.cells).some((x) => x?.verdict && x.verdict !== 'unknown'));
const differs = (m, sites) => new Set(sites.map((s) => m.values?.[s.id] ?? 'none')).size > 1;
// 我方功能差距：我方未發現、至少一個競品有
const ownGap = (m, sites) => { const own = sites.find((s) => s.isOwn); return !!own && ['not_found', 'no'].includes(m.values?.[own.id]) && sites.some((s) => !s.isOwn && m.values?.[s.id] === 'yes'); };
export function featureStats(c, sites) {
  const all = c?.matrix || [];
  return { total: all.length, diff: all.filter((m) => differs(m, sites)), gaps: all.filter((m) => ownGap(m, sites)), noneAll: all.filter((m) => sites.every((s) => ['not_found', 'no'].includes(m.values?.[s.id]))) };
}
const names = (list) => list.map((m) => m.feature).join('、');

// ── 1. 摘要關鍵數字 ──
export function KeyNumbers({ c, items, sites, market }) {
  const stats = [];
  if (hasVerdicts(c)) {
    const counts = verdictCounts(c, sites);
    const own = counts.find((x) => x.site.isOwn);
    if (own) stats.push(['我方比較面向', `領先 ${own.lead}・相近 ${own.par}・較弱 ${own.lag}`]);
    else {
      // 同分時全部列出
      const max = Math.max(...counts.map((x) => x.lead));
      const tops = counts.filter((x) => x.lead === max);
      if (max > 0) stats.push(['領先面向最多', `${tops.map((x) => x.site.name).join('、')}（${tops.length > 1 ? '各 ' : ''}${max}／${counts[0].total}）`]);
    }
  }
  if (c?.matrix?.length) {
    const f = featureStats(c, sites);
    stats.push(sites.some((s) => s.isOwn) ? ['功能差距', `${f.gaps.length} 項`] : ['功能有差異', `${f.diff.length}／${f.total} 項`]);
  }
  if (items?.length) stats.push(market ? ['值得參考的做法', `${items.length} 項`] : ['P0 建議', `${items.filter((x) => x.priority === 'P0').length} 項`]);
  if (!stats.length) return null;
  return (
    <Stack direction="row" flexWrap="wrap" columnGap={3} rowGap={1} mt={1.5} data-testid="ca-key-numbers">
      {stats.map(([k, v]) => (
        <Box key={k} minWidth={0}>
          <Typography fontSize={12.5} color="text.secondary">{k}</Typography>
          <Typography fontSize={15} fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{v}</Typography>
        </Box>
      ))}
    </Stack>
  );
}

// 網站欄標頭（桌機：色點＋名稱；手機：色點＋編號，對照圖例）
function SiteTh({ site, sites, compact }) {
  return (
    <TableCell align="center" sx={compact ? { width: 48, px: '4px !important', textAlign: 'center !important' } : { minWidth: 120 }}>
      {compact ? <Stack alignItems="center"><SiteMark site={site} sites={sites} /></Stack> : (
        <Stack direction="row" alignItems="center" gap={0.75} justifyContent="center">
          <Box aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: colorOf(sites, site), flex: 'none' }} />
          <Typography fontSize={14} fontWeight={700}>{site.name}{site.isOwn && !site.name.includes('我方') ? '（我方）' : ''}</Typography>
        </Stack>
      )}
    </TableCell>
  );
}
const VerdictMark = ({ v, compact }) => {
  const x = VERDICT[v] || VERDICT.unknown;
  return (
    // 手機（compact）只顯示符號（▲●▼？），名稱見下方圖例與螢幕閱讀器標籤
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 0.4, px: compact ? 0 : 1, minWidth: compact ? 28 : 72, height: compact ? 24 : 26, borderRadius: 1, fontSize: compact ? 12 : 12.5, fontWeight: 700, color: x.color, bgcolor: x.bg, whiteSpace: 'nowrap' }}>
      <span aria-hidden>{x.mark}</span>{compact ? '' : x.label}
    </Box>
  );
};

// ── 2. 比較總覽矩陣：比較面向 × 網站，點格子看優缺點與依據 ──
export function VerdictOverview({ c, sites, chips, compact }) {
  const [pop, setPop] = useState(null); // { anchor, row, site }
  const counts = verdictCounts(c, sites);
  const dims = (c?.dimensions || []).filter((d) => sites.some((s) => d.scores?.[s.id] != null));
  const own = counts.find((x) => x.site.isOwn);
  const lead = own
    ? `我方在 ${own.total} 個比較面向中領先 ${own.lead} 個、相近 ${own.par} 個、較弱 ${own.lag} 個${own.unknown ? `，${own.unknown} 個資料不足` : ''}。`
    : `共 ${counts[0]?.total || 0} 個比較面向：${[...counts].sort((a, b) => b.lead - a.lead).map((x) => `${x.site.name} 領先 ${x.lead} 個`).join('、')}。`;
  const cell = pop && pop.row.cells?.[pop.site.id];
  return (
    <Box data-testid="ca-verdict-matrix">
      <Typography fontSize={14} lineHeight={1.8} mb={1.25}>{lead}</Typography>
      <TableContainer>
        <Table size="small" sx={{ tableLayout: compact ? 'fixed' : 'auto' }}>
          <TableHead><TableRow><TableCell sx={compact ? undefined : { width: 200 }}>比較面向</TableCell>{sites.map((s) => <SiteTh key={s.id} site={s} sites={sites} compact={compact} />)}</TableRow></TableHead>
          <TableBody>
            {c.rows.map((r, i) => (
              <TableRow key={i}>
                <TableCell>
                  <Typography fontSize={14} fontWeight={700} lineHeight={1.5}>{r.topic}</Typography>
                </TableCell>
                {sites.map((s) => {
                  const x = r.cells?.[s.id] || { verdict: 'unknown' };
                  const v = x.verdict || 'unknown';
                  const label = `${r.topic}・${s.name}：${(VERDICT[v] || VERDICT.unknown).label}`;
                  return (
                    <TableCell key={s.id} align="center" sx={{ textAlign: 'center !important', verticalAlign: 'middle !important', px: compact ? '4px !important' : undefined }}>
                      <Stack alignItems="center">{v === 'unknown' ? <Box aria-label={label}><VerdictMark v={v} compact={compact} /></Box> : (
                        <Box component="button" type="button" aria-label={`${label}，查看優缺點`} onClick={(e) => setPop({ anchor: e.currentTarget, row: r, site: s })}
                          sx={{ all: 'unset', cursor: 'pointer', borderRadius: 1, '&:hover > span': { filter: 'brightness(0.96)' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } }}>
                          <VerdictMark v={v} compact={compact} />
                        </Box>
                      )}</Stack>
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
            {dims.map((d) => {
              const top = Math.max(...sites.map((s) => d.scores[s.id] ?? -1));
              return (
                <TableRow key={d.key}>
                  <TableCell><Typography fontSize={14} fontWeight={700}>{d.label}<Box component="span" sx={{ fontWeight: 400, color: 'text.secondary', fontSize: 12.5 }}>（0–100）</Box></Typography></TableCell>
                  {sites.map((s) => { const n = d.scores[s.id] ?? null; return <TableCell key={s.id} align="center" sx={{ textAlign: 'center !important' }}><Typography textAlign="center" fontSize={compact ? 14 : 15} fontWeight={n != null && n === top ? 800 : 400} color={n == null ? 'text.disabled' : 'text.primary'} sx={{ fontVariantNumeric: 'tabular-nums' }}>{n ?? '—'}</Typography></TableCell>; })}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
      <Stack direction="row" gap={1.5} flexWrap="wrap" mt={0.75} sx={{ '@media print': { display: 'none' } }}>
        {['lead', 'par', 'lag', 'unknown'].map((k) => <Stack key={k} direction="row" alignItems="center" gap={0.5}><VerdictMark v={k} compact /><Typography fontSize={12} color="text.secondary">{VERDICT[k].label}</Typography></Stack>)}
        <Typography fontSize={12} color="text.secondary">・點格子查看優缺點與依據</Typography>
      </Stack>
      <Popover open={!!pop} anchorEl={pop?.anchor} onClose={() => setPop(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }} transformOrigin={{ vertical: 'top', horizontal: 'center' }}>
        {pop && (
          <Box sx={{ p: 1.75, maxWidth: 420 }} data-testid="ca-verdict-detail">
            <Typography fontSize={12} color="text.secondary">{pop.row.topic}</Typography>
            <Stack direction="row" alignItems="center" gap={1} mb={1}><Typography fontSize={14.5} fontWeight={700}>{pop.site.name}</Typography><VerdictMark v={cell?.verdict} /></Stack>
            {cell?.pros?.length > 0 && <><Typography fontSize={13} fontWeight={700}>優點</Typography><Box component="ol" sx={{ m: 0, mb: 1, pl: 2.25, '& li': { fontSize: 13, lineHeight: 1.7 } }}>{cell.pros.map((t, i) => <li key={i}>{t}</li>)}</Box></>}
            {cell?.cons?.length > 0 && <><Typography fontSize={13} fontWeight={700}>缺點</Typography><Box component="ol" sx={{ m: 0, mb: 1, pl: 2.25, '& li': { fontSize: 13, lineHeight: 1.7 } }}>{cell.cons.map((t, i) => <li key={i}>{t}</li>)}</Box></>}
            {!cell?.pros?.length && !cell?.cons?.length && cell?.text && <Typography fontSize={13} lineHeight={1.7} mb={1}>{cell.text}</Typography>}
            {cell?.evidence?.length > 0 && chips && chips(cell.evidence)}
          </Box>
        )}
      </Popover>
    </Box>
  );
}

// ── 3. 功能差異矩陣：依群組，群組列顯示各站覆蓋率；預設只顯示有差異的功能 ──
const coverage = (list, s) => {
  const vals = list.map((m) => m.values?.[s.id]);
  if (!vals.length || vals.some((v) => v == null || !(v in VALUE_SCORE))) return null;
  return Math.round((vals.reduce((n, v) => n + VALUE_SCORE[v], 0) / vals.length) * 100);
};
export function FeatureGap({ c, sites, compact, report }) {
  const [all, setAll] = useState(false);
  const f = useMemo(() => featureStats(c, sites), [c, sites]);
  const showAll = all || !f.diff.length;
  const groups = useMemo(() => {
    const out = [];
    for (const m of c.matrix) { let g = out.find((x) => x.name === m.group); if (!g) out.push((g = { name: m.group, items: [] })); g.items.push(m); }
    return out;
  }, [c.matrix]);
  const own = sites.find((s) => s.isOwn);
  const same = c.matrix.filter((m) => !differs(m, sites));
  return (
    <Box data-testid="ca-feature-gap">
      <Typography fontSize={14} lineHeight={1.8} mb={1.25}>
        {f.total} 項功能中 {f.diff.length} 項各站結果不同。
        {own && (f.gaps.length ? `我方有 ${f.gaps.length} 項是競品有、我方擷取頁面中未發現：${names(f.gaps)}。` : '沒有「競品有、我方未發現」的功能。')}
        {!own && f.noneAll.length > 0 && `各站擷取頁面中都未發現：${names(f.noneAll)}。`}
      </Typography>
      {!report && f.diff.length > 0 && (
        <Stack direction="row" gap={0.75} mb={1.25}>
          {[[false, `有差異（${f.diff.length}）`], [true, `全部（${f.total}）`]].map(([k, l]) => (
            <Chip key={l} size="small" clickable onClick={() => setAll(k)} label={l} variant={all === k ? 'filled' : 'outlined'} color={all === k ? 'primary' : 'default'}
              sx={{ height: 28, borderRadius: 14, px: 0.5, fontSize: 13, fontWeight: all === k ? 700 : 400, bgcolor: all === k ? undefined : '#fff' }} />
          ))}
        </Stack>
      )}
      <TableContainer>
        <Table size="small" sx={{ tableLayout: compact ? 'fixed' : 'auto' }}>
          <TableHead><TableRow><TableCell sx={compact ? undefined : { width: 220 }}>功能</TableCell>{sites.map((s) => <SiteTh key={s.id} site={s} sites={sites} compact={compact} />)}</TableRow></TableHead>
          <TableBody>
            {groups.map((g) => {
              const rows = showAll ? g.items : g.items.filter((m) => differs(m, sites));
              if (!rows.length) return null;
              return [
                <TableRow key={`g-${g.name}`} className="ca-keep-next" data-testid="ca-feature-group">
                  <TableCell sx={{ bgcolor: '#f9f8f6 !important' }}><Typography fontSize={13} fontWeight={700} color="text.secondary">{g.name}<Box component="span" sx={{ fontWeight: 400 }}>・覆蓋率</Box></Typography></TableCell>
                  {sites.map((s) => { const p = coverage(g.items, s); return <TableCell key={s.id} align="center" sx={{ bgcolor: '#f9f8f6 !important', textAlign: 'center !important' }}><Typography textAlign="center" fontSize={compact ? 11.5 : 13} fontWeight={700} color={p == null ? 'text.disabled' : 'text.secondary'} sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{p == null ? '—' : `${p}%`}</Typography></TableCell>; })}
                </TableRow>,
                ...rows.map((m) => {
                  const gap = ownGap(m, sites);
                  return (
                    <TableRow key={m.feature}>
                      <TableCell>
                        <Typography fontSize={13.5} fontWeight={600} lineHeight={1.5}>{m.feature}</Typography>
                        {gap && <Box component="span" sx={{ display: 'inline-block', mt: 0.25, px: 0.75, borderRadius: 1, fontSize: 11.5, fontWeight: 700, color: '#92400e', bgcolor: '#fef3c7' }}>我方缺少</Box>}
                      </TableCell>
                      {sites.map((s) => {
                        const v = m.values?.[s.id] || 'none'; const x = VAL[v] || VAL.none;
                        return (
                          <TableCell key={s.id} align="center" sx={{ textAlign: 'center !important', verticalAlign: 'middle !important', ...(gap && s.isOwn ? { bgcolor: '#fffbeb !important' } : {}) }}>
                            <Stack direction="row" alignItems="center" justifyContent="center" gap={0.5} title={`${s.name}：${x.label}`}><ValIcon v={v} />{!compact && <Typography fontSize={13} color={['yes', 'partial'].includes(v) ? 'text.primary' : 'text.disabled'}>{x.label}</Typography>}</Stack>
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  );
                }),
              ];
            })}
          </TableBody>
        </Table>
      </TableContainer>
      <Typography fontSize={12} color="text.secondary" mt={0.75}>
        覆蓋率＝群組內功能「有」計 1、「部分」計 0.5 的比例（程式計算）；「無」表示擷取頁面中未發現，不代表網站一定沒有。{!showAll && same.length > 0 && `其餘 ${same.length} 項各站相同。`}
      </Typography>
    </Box>
  );
}

// ── 4. 優先級矩陣：有我方＝影響 × 成本；市場研究＝採用網站數 × 成本 ──
const COSTS = ['低', '中', '高'];
export function priorityAxes(items, sites, market) {
  const n = sites.length;
  const yOf = market
    ? (it) => { const k = (it.sites || []).length; return !k ? null : k >= n ? 0 : k >= Math.ceil(n / 2) ? 1 : 2; }
    : (it) => ({ 高: 0, 中: 1, 低: 2 }[it.impact] ?? null);
  const rows = market ? [`全部 ${n} 站採用`, `${Math.ceil(n / 2)} 站以上`, '少數網站'] : ['影響高', '影響中', '影響低'];
  const placed = items.map((it, i) => ({ it, i, y: yOf(it), x: COSTS.indexOf(it.cost) })).filter((p) => p.y != null && p.x >= 0);
  return { rows, placed };
}
export function PriorityMatrix({ items, sites, market, compact, onPick }) {
  const { rows, placed } = priorityAxes(items, sites, market);
  if (placed.length < 2) return null;
  const cellItems = (y, x) => placed.filter((p) => p.y === y && p.x === x);
  return (
    <Box data-testid="ca-priority-matrix" mb={2}>
      <Typography fontSize={14} lineHeight={1.8} mb={1}>
        {market ? '依採用網站數與開發成本放置：左上角是多數網站已採用、成本低的做法。' : '依影響程度與開發成本放置：左上角是影響高、成本低的建議。'}
      </Typography>
      <Box role="table" aria-label={market ? '採用網站數與開發成本' : '影響程度與開發成本'} sx={{ display: 'grid', gridTemplateColumns: `${compact ? 64 : 112}px repeat(3, minmax(0, 1fr))`, border: `1px solid ${LINE}`, bgcolor: '#fff' }}>
        <Box role="columnheader" sx={{ bgcolor: '#f4f3f1', borderBottom: `1px solid ${LINE}` }} />
        {COSTS.map((c) => <Typography key={c} role="columnheader" fontSize={13} fontWeight={700} textAlign="center" sx={{ py: 0.75, bgcolor: '#f4f3f1', borderBottom: `1px solid ${LINE}`, borderLeft: `1px solid ${LINE}` }}>成本{c}</Typography>)}
        {rows.map((label, y) => [
          <Typography key={`r${y}`} role="rowheader" fontSize={13} fontWeight={700} sx={{ px: 1, py: 1, bgcolor: '#f4f3f1', borderBottom: y < 2 ? `1px solid ${LINE}` : 0, display: 'flex', alignItems: 'center' }}>{label}</Typography>,
          ...COSTS.map((c, x) => (
            <Stack key={`${y}-${x}`} role="cell" direction="row" flexWrap="wrap" gap={0.5} alignContent="flex-start"
              sx={{ p: 0.75, minHeight: compact ? 48 : 64, borderLeft: `1px solid ${LINE}`, borderBottom: y < 2 ? `1px solid ${LINE}` : 0, bgcolor: y === 0 && x === 0 ? '#f0fdf4' : undefined }}>
              {cellItems(y, x).map(({ it, i }) => {
                // 市場研究模式不分 P0–P2（畫面也不顯示優先級），一律中性色
                const pc = market ? ['#374151', '#f3f4f6'] : (PRI_CHIP[it.priority] || [PRIORITY[it.priority]?.color, PRIORITY[it.priority]?.bg]);
                return (
                  <Chip key={it.id || i} size="small" label={compact ? i + 1 : it.title} onClick={onPick ? () => onPick(it) : undefined} title={it.title}
                    variant={it.confidence === '低' ? 'outlined' : 'filled'}
                    sx={{ maxWidth: '100%', height: 'auto', minHeight: 24, py: 0.25, borderRadius: 1, fontSize: 12.5, fontWeight: 600, color: pc[0], bgcolor: it.confidence === '低' ? '#fff' : pc[1], borderColor: pc[0], borderStyle: it.confidence === '低' ? 'dashed' : undefined,
                      '& .MuiChip-label': { whiteSpace: 'normal', px: 0.75 } }} />
                );
              })}
            </Stack>
          )),
        ])}
      </Box>
      <Typography fontSize={12} color="text.secondary" mt={0.75}>
        {market ? '採用網站數由程式依建議引用的網站計算；成本為 AI 依定義判定（低＝文案樣式、中＝新增元件或調整流程、高＝新功能或後端串接）。' : '影響與成本為 AI 依定義判定（影響高＝直接影響找商品、看詳情、轉換；成本低＝文案樣式、高＝新功能或後端串接）；虛線為可信度低。'}
        {onPick ? '點選項目查看明細。' : ''}{placed.length < items.length ? `另有 ${items.length - placed.length} 項缺少判定，只列在下方。` : ''}
      </Typography>
    </Box>
  );
}
