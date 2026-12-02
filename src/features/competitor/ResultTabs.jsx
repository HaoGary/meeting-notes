// 分析結果：UI/UX、功能與流程、競品比較、優化建議
// 每一條發現都附依據（頁面＋裝置），點擊可查看對應截圖
import { Fragment, useMemo, useState } from 'react';
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Box, Chip, Paper, Popover, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, Tooltip, Typography,
} from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import ArrowForward from '@mui/icons-material/ArrowForward';
import CheckCircle from '@mui/icons-material/CheckCircle';
import RemoveCircleOutline from '@mui/icons-material/RemoveCircleOutline';
import HighlightOff from '@mui/icons-material/HighlightOff';
import ImageSearchOutlined from '@mui/icons-material/ImageSearchOutlined';
import HelpOutline from '@mui/icons-material/HelpOutline';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { PRIORITY, SEVERITY, shortPath } from './constants';
import { SitePicker } from './SitesTab';
import { Section } from './OverviewTab';
import { ShotDialog } from './Screenshot';

const SCORE_LABEL = { firstImpression: '第一印象', navigation: '導覽', readability: '可讀性', cta: '行動呼籲', trust: '信任感', accessibility: '無障礙', rwd: '響應式' };
const scoreColor = (n) => (n == null ? '#d1d5db' : n >= 80 ? '#059669' : n >= 65 ? '#4f46e5' : n >= 50 ? '#d97706' : '#dc2626');

function useEvidence(pages, sites) {
  const siteName = (id) => sites?.find((x) => x.id === id)?.name;
  const byId = useMemo(() => Object.fromEntries((pages || []).map((x) => [x.id, x])), [pages]);
  const [open, setOpen] = useState(null);
  const chips = (list = []) => (
    <Stack direction="row" gap={0.5} flexWrap="wrap">
      {list.map((ev, i) => {
        const pg = byId[ev.pageId || ev];
        if (!pg) return null; // 依據不存在就不顯示（正式版寫入前也會過濾）
        return (
          <Tooltip key={i} title={<span>{pg.title && <>{pg.title}<br /></>}{pg.url || pg.path}</span>}>
            <Chip size="small" icon={<ImageSearchOutlined sx={{ fontSize: '15px !important' }} />} variant="outlined" onClick={() => setOpen({ page: pg, device: ev.device || 'desktop' })}
              aria-label={`查看依據截圖：${sites ? `${siteName(pg.siteId) || ''} ` : ''}${pg.title || pg.path}${ev.device ? ` ${ev.device === 'mobile' ? 'Mobile' : 'Desktop'}` : ''}`}
              label={`${sites ? `${siteName(pg.siteId) || ''}・` : ''}${shortPath(pg.path)}${ev.device ? `・${ev.device === 'mobile' ? 'Mobile' : 'Desktop'}` : ''}`} sx={{ height: 22, fontSize: 11.5, fontFamily: 'ui-monospace, monospace', maxWidth: '100%' }} />
          </Tooltip>
        );
      })}
    </Stack>
  );
  const dialog = <ShotDialog key={open?.page.id + open?.device} page={open?.page} device={open?.device} onClose={() => setOpen(null)} />;
  return { chips, dialog };
}

const Sev = ({ s }) => { const v = SEVERITY[s] || SEVERITY.low; return <Chip size="small" label={`影響${v.label}`} sx={{ height: 20, fontSize: 11, fontWeight: 600, color: v.color, bgcolor: v.bg }} />; };
// 項目可以是文字，或 { text, evidence }（正式分析結果）；有 chips 時顯示依據
const Bullets = ({ items = [], color, chips }) => (
  <Box component="ul" sx={{ m: 0, pl: 2.25, '& li': { fontSize: 13.5, mb: 0.5, color } }}>
    {items.map((t, i) => (
      <li key={i}>{typeof t === 'string' ? t : t.text}{chips && t?.evidence?.length > 0 && <Box mt={0.4}>{chips(t.evidence)}</Box>}</li>
    ))}
  </Box>
);

// 資料不足、無法判斷的項目（AI 不自行推測，明確列出）
export const DataGaps = ({ items, title = '資料不足／無法判斷' }) => (items?.length ? (
  <Section title={title}><Box sx={{ px: 2, py: 1.5 }}><Bullets items={items} color="text.secondary" /></Box></Section>
) : null);

// 單一網站的結果資料不足時
const Insufficient = ({ site, d }) => <Alert severity="warning" sx={{ fontSize: 13 }}>「{site.name}」資料不足，沒有進行這項分析：{d.reason}</Alert>;

const CONF = { high: '高', medium: '中', low: '低' };
// 分數的理由與依據（UI/UX：scoreDetails[key]；響應式：scoreDetail）
export const scoreDetailOf = (results, siteId, key) => (key === 'rwd' ? results.rwd?.[siteId]?.scoreDetail : results.uiux?.[siteId]?.scoreDetails?.[key]) || null;
export const scoreTip = (n, det) => [n == null ? (det?.note || '資料不足，無法評分') : null, det?.confidence ? `信心度：${CONF[det.confidence] || det.confidence}` : null, det?.reason || null].filter(Boolean).join('\n');

// 體驗評分：點一下展開理由、信心度與依據截圖
function ScoreBars({ scores, details = {}, chips }) {
  const [open, setOpen] = useState(null);
  return (
    <Stack gap={0.5}>
      {Object.entries(scores).map(([k, n]) => {
        const det = details[k]; const expanded = open === k;
        return (
          <Box key={k}>
            <Stack direction="row" alignItems="center" gap={1.5} role="button" tabIndex={0} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : k)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(expanded ? null : k); } }}
              sx={{ cursor: 'pointer', py: 0.5, px: 0.5, mx: -0.5, borderRadius: 1, '&:hover': { bgcolor: '#f9fafb' } }}>
              <Typography fontSize={13} color="text.secondary" sx={{ width: 72, flex: 'none' }}>{SCORE_LABEL[k] || k}</Typography>
              <Box sx={{ flex: 1, height: 8, bgcolor: '#f3f4f6', borderRadius: 4, overflow: 'hidden' }}><Box sx={{ width: `${n ?? 0}%`, height: '100%', bgcolor: scoreColor(n), borderRadius: 4 }} /></Box>
              <Typography fontSize={13} fontWeight={700} color={n == null ? 'text.disabled' : 'text.primary'} sx={{ width: 28, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{n ?? '—'}</Typography>
              <ExpandMore sx={{ fontSize: 16, color: 'text.disabled', transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
            </Stack>
            {expanded && (
              <Box sx={{ pl: 1.5, ml: 0.5, mb: 1, mt: 0.25, borderLeft: 2, borderColor: 'divider' }}>
                {n == null && <Typography fontSize={12.5} color="warning.dark" mb={0.5}>{det?.note || '資料不足，無法評分'}</Typography>}
                {det?.confidence && <Chip size="small" label={`信心度 ${CONF[det.confidence] || det.confidence}`} sx={{ height: 20, fontSize: 11, mb: 0.5, bgcolor: det.confidence === 'low' ? '#fffbeb' : '#f3f4f6', color: det.confidence === 'low' ? 'warning.dark' : 'text.secondary' }} />}
                <Typography fontSize={12.5} color="text.secondary" lineHeight={1.7}>{det?.reason || '沒有提供評分理由'}</Typography>
                {det?.evidence?.length > 0 ? <Box mt={0.5}>{chips(det.evidence)}</Box> : <Typography fontSize={12} color="text.disabled" mt={0.5}>沒有依據頁面</Typography>}
              </Box>
            )}
          </Box>
        );
      })}
    </Stack>
  );
}

function usePickSite(project, data) {
  const sites = project.sites.filter((s) => data?.[s.id]);
  const [id, setId] = useState(sites[0]?.id);
  const site = sites.find((s) => s.id === id) || sites[0];
  return { sites, site, setId, d: site ? data[site.id] : null };
}

// ── UI/UX ──
export function UiuxTab({ project, results, pages }) {
  const { sites, site, setId, d } = usePickSite(project, results.uiux);
  const ev = useEvidence(pages);
  const rwdRaw = results.rwd?.[site?.id];
  const rwd = rwdRaw?.insufficient ? null : rwdRaw;
  if (!d) return null;
  if (d.insufficient) return <Stack gap={1.5}><SitePicker sites={sites} value={site.id} onChange={setId} /><Insufficient site={site} d={d} /></Stack>;
  const gaps = [...(d.dataGaps || []), ...(rwd?.dataGaps || []).map((g) => `響應式：${g}`), ...(rwdRaw?.insufficient ? [`響應式：${rwdRaw.reason}`] : [])];
  return (
    <Stack gap={1.5}>
      <SitePicker sites={sites} value={site.id} onChange={setId} />
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '340px minmax(0, 1fr)' }, gap: 1.5, alignItems: 'start' }}>
        <Section title="體驗評分">
          <Box p={2}><ScoreBars scores={rwd ? { ...d.scores, rwd: rwd.score } : d.scores} details={{ ...(d.scoreDetails || {}), ...(rwd ? { rwd: rwd.scoreDetail } : {}) }} chips={ev.chips} /></Box>
          <Typography fontSize={12} color="text.disabled" sx={{ px: 2, pb: 1.5 }}>0–100，AI 依截圖與頁面判讀；點分數可查看理由與依據截圖。「—」表示資料不足或沒有有效依據，不評分。</Typography>
        </Section>
        <Stack gap={1.5}>
          <Section title="摘要"><Box p={2}><Typography fontSize={14} lineHeight={1.8}>{d.summary}</Typography>{d.strengths?.length > 0 && <Box mt={1.5}><Typography fontSize={13} fontWeight={700} mb={0.5} color="success.dark">做得好的地方</Typography><Bullets items={d.strengths} chips={ev.chips} /></Box>}</Box></Section>
          <Section title={`使用者體驗問題（${d.issues.length + (rwd?.issues?.length || 0)}）`}>
            {[...d.issues, ...(rwd?.issues || []).map((x, i) => ({ ...x, id: `rwd${i}`, rwd: true }))].map((it) => (
              <Accordion key={it.id} disableGutters elevation={0} square sx={{ borderBottom: 1, borderColor: 'divider', '&:before': { display: 'none' }, '&:last-of-type': { borderBottom: 0 } }}>
                <AccordionSummary expandIcon={<ExpandMore />} sx={{ px: 2 }}>
                  <Stack direction="row" alignItems="center" gap={1} minWidth={0}><Sev s={it.severity} />{it.rwd && <Chip size="small" label="RWD" sx={{ height: 20, fontSize: 11 }} />}<Typography fontSize={14} fontWeight={600}>{it.title}</Typography></Stack>
                </AccordionSummary>
                <AccordionDetails sx={{ px: 2, pt: 0 }}>
                  {it.detail && <Typography fontSize={13.5} color="text.secondary" mb={1}>{it.detail}</Typography>}
                  {it.recommendation && <Typography fontSize={13.5} mb={1}><b>建議：</b>{it.recommendation}</Typography>}
                  <Stack direction="row" gap={1} alignItems="center"><Typography fontSize={12} color="text.disabled" flex="none">依據</Typography>{ev.chips(it.evidence)}</Stack>
                </AccordionDetails>
              </Accordion>
            ))}
          </Section>
          <DataGaps items={gaps} />
        </Stack>
      </Box>
      {ev.dialog}
    </Stack>
  );
}

// ── 功能與流程 ──
const VAL = {
  yes: { icon: CheckCircle, color: '#059669', label: '有' },
  partial: { icon: RemoveCircleOutline, color: '#d97706', label: '部分' },
  not_found: { icon: HighlightOff, color: '#d1d5db', label: '擷取頁面中未發現' },
  no: { icon: HighlightOff, color: '#d1d5db', label: '沒有' },
  none: { icon: HelpOutline, color: '#e5e7eb', label: '無分析資料' },
};
const ValIcon = ({ v, title }) => { const x = VAL[v] || VAL.none; const I = x.icon; return <Tooltip title={title || x.label}><I sx={{ fontSize: 20, color: x.color }} aria-label={x.label} /></Tooltip>; };

export function FunctionTab({ project, results, pages }) {
  const { sites, site, setId, d } = usePickSite(project, results.function);
  const ev = useEvidence(pages);
  const byId = useMemo(() => Object.fromEntries((pages || []).map((x) => [x.id, x])), [pages]);
  if (!d) return null;
  if (d.insufficient) return <Stack gap={1.5}><SitePicker sites={sites} value={site.id} onChange={setId} /><Insufficient site={site} d={d} /></Stack>;
  const groups = [...new Set(d.features.map((f) => f.category))];
  return (
    <Stack gap={1.5}>
      <SitePicker sites={sites} value={site.id} onChange={setId} />
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '320px minmax(0, 1fr)' }, gap: 1.5, alignItems: 'start' }}>
        <Section title="功能清單">
          {groups.map((g) => (
            <Box key={g} sx={{ px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
              <Typography fontSize={12} color="text.disabled" fontWeight={600} mb={0.5}>{g}</Typography>
              {d.features.filter((f) => f.category === g).map((f) => (
                <Stack key={f.name} direction="row" alignItems="center" gap={1} py={0.4}><ValIcon v={f.value} title={f.detail ? `${VAL[f.value]?.label || ''}：${f.detail}` : undefined} /><Typography fontSize={13.5} color={['no', 'not_found'].includes(f.value) ? 'text.disabled' : 'text.primary'}>{f.name}</Typography></Stack>
              ))}
            </Box>
          ))}
          {d.features.some((f) => f.value === 'not_found') && <Typography fontSize={12} color="text.disabled" sx={{ px: 2, py: 1.25, borderTop: 1, borderColor: 'divider' }}>灰色＝擷取的頁面中未發現，不代表網站沒有此功能。</Typography>}
        </Section>
        <Stack gap={1.5}>
          {d.summary && <Section title="摘要"><Typography fontSize={14} lineHeight={1.8} p={2}>{d.summary}</Typography></Section>}
          <Section title="操作流程">
            {!d.flows.length && <Typography fontSize={13} color="text.disabled" p={2}>擷取的頁面不足以還原操作流程。</Typography>}
            {d.flows.map((fl) => (
              <Box key={fl.name} sx={{ p: 2, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                <Typography fontWeight={700} fontSize={14} mb={1.25}>{fl.name}</Typography>
                <Stack direction="row" alignItems="center" flexWrap="wrap" rowGap={1} aria-label={`${fl.name}流程`}>
                  {fl.steps.map((s, i) => (
                    <Fragment key={i}>
                      <Box sx={{ px: 1.25, py: 0.75, borderRadius: 2, border: 1, borderColor: i === fl.steps.length - 1 ? 'primary.main' : 'divider', bgcolor: i === fl.steps.length - 1 ? '#eef2ff' : '#fff', fontSize: 13 }}>
                        <Typography component="span" fontSize={11} color="text.disabled" mr={0.75}>{i + 1}</Typography>{s}
                      </Box>
                      {i < fl.steps.length - 1 && <ArrowForward sx={{ fontSize: 16, color: 'text.disabled', mx: 0.5 }} />}
                    </Fragment>
                  ))}
                </Stack>
                {fl.frictions?.length > 0 && <Box mt={1.5}><Typography fontSize={12.5} fontWeight={700} color="warning.dark" mb={0.5}>卡關點</Typography><Bullets items={fl.frictions} /></Box>}
                {fl.evidence?.length > 0 && <Stack direction="row" gap={1} alignItems="center" mt={1}><Typography fontSize={12} color="text.disabled">依據</Typography>{ev.chips(fl.evidence)}</Stack>}
              </Box>
            ))}
          </Section>
          <Section title="表單與互動">
            <TableContainer>
              <Table size="small" sx={{ minWidth: 520, '& th': tableHeadCellSx }}>
                <TableHead><TableRow><TableCell>表單</TableCell><TableCell align="right" sx={{ width: 70 }}>欄位</TableCell><TableCell align="right" sx={{ width: 70 }}>必填</TableCell><TableCell>問題</TableCell></TableRow></TableHead>
                <TableBody>
                  {!d.forms.length && <TableRow><TableCell colSpan={4} sx={{ color: 'text.disabled', textAlign: 'center', py: 2, borderBottom: 0 }}>擷取的頁面中沒有可分析的表單</TableCell></TableRow>}
                  {d.forms.map((f, i) => (
                    <TableRow key={`${f.pageId}-${i}`} sx={{ '&:last-child td': { borderBottom: 0 } }}>
                      <TableCell><Typography fontSize={13.5} fontWeight={600}>{f.name}</Typography><Typography fontSize={12} color="text.disabled" sx={{ fontFamily: 'ui-monospace, monospace' }}>{byId[f.pageId]?.path}</Typography></TableCell>
                      <TableCell align="right">{f.fields}</TableCell><TableCell align="right">{f.required}</TableCell>
                      <TableCell>{f.issues.length ? <Bullets items={f.issues} /> : <Typography fontSize={13} color="text.disabled">沒有明顯問題</Typography>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Section>
          <DataGaps items={d.dataGaps} />
        </Stack>
      </Box>
      {ev.dialog}
    </Stack>
  );
}

// ── 競品比較：競品分析矩陣（面向 × 網站） ──
// 列：關鍵面向（AI 短評＋領先／相近／較弱）→ 體驗分數 → 功能 → 優勢 → 弱點；依據收在「依據 n」裡，點開才顯示
const VERDICT = {
  lead: { label: '領先', mark: '▲', color: '#047857', bg: '#ecfdf5' },
  par: { label: '相近', mark: '●', color: '#4b5563', bg: '#f3f4f6' },
  lag: { label: '較弱', mark: '▼', color: '#b91c1c', bg: '#fef2f2' },
  unknown: { label: '資料不足', mark: '？', color: '#9ca3af', bg: '#f9fafb' },
};
const VerdictBadge = ({ v }) => { const x = VERDICT[v] || VERDICT.unknown; return <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.4, px: 0.75, height: 20, borderRadius: 1, fontSize: 11.5, fontWeight: 700, color: x.color, bgcolor: x.bg, whiteSpace: 'nowrap' }}><span aria-hidden>{x.mark}</span>{x.label}</Box>; };

function EvidenceButton({ list, chips }) {
  const [anchor, setAnchor] = useState(null);
  if (!list?.length) return null;
  return (
    <>
      <Box component="button" type="button" onClick={(e) => setAnchor(e.currentTarget)} aria-label={`查看依據（${list.length} 個）`}
        sx={{ border: 0, bgcolor: 'transparent', p: 0, mt: 0.5, cursor: 'pointer', color: 'primary.main', fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 0.4, '&:hover': { textDecoration: 'underline' } }}>
        <ImageSearchOutlined sx={{ fontSize: 14 }} />依據 {list.length}
      </Box>
      <Popover open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        <Box sx={{ p: 1.5, maxWidth: 420 }}><Typography fontSize={12} color="text.secondary" mb={0.75}>點選查看截圖</Typography>{chips(list)}</Box>
      </Popover>
    </>
  );
}

export function CompareTab({ project, results, pages }) {
  const c = results.compare?.project;
  const ev = useEvidence(pages, project.sites);
  const [allFeatures, setAllFeatures] = useState(false);
  if (!c) return null;
  if (c.insufficient) return <Alert severity="warning" sx={{ fontSize: 13 }}>資料不足，沒有進行競品比較：{c.reason}</Alert>;
  const sites = project.sites.filter((s) => c.dimensions?.some((d) => d.scores[s.id] != null) || c.matrix?.some((m) => m.values[s.id] != null) || c.perSite?.[s.id] || c.rows?.some((r) => r.cells?.[s.id]));
  // 我方放第一欄
  sites.sort((a, b) => Number(!!b.isOwn) - Number(!!a.isOwn));
  const cols = sites.length + 1;
  const best = (scores) => Math.max(...sites.map((s) => scores[s.id] ?? -1));
  const differs = (m) => new Set(sites.map((s) => m.values[s.id] ?? 'none')).size > 1;
  const features = (c.matrix || []).filter((m) => allFeatures || differs(m));
  const hidden = (c.matrix || []).length - features.length;
  const colSx = (s) => (s.isOwn ? { bgcolor: '#f8f8ff' } : {});
  const firstSx = { position: 'sticky', left: 0, zIndex: 1, bgcolor: 'background.paper', width: { xs: 120, sm: 180 }, minWidth: { xs: 120, sm: 180 }, verticalAlign: 'top', borderRight: 1, borderColor: 'divider' };
  const cellSx = { verticalAlign: 'top', minWidth: 200, py: 1.25 };
  const Group = ({ title, extra }) => (
    <TableRow><TableCell colSpan={cols} sx={{ bgcolor: '#f3f4f6', py: 0.75, position: 'sticky', left: 0 }}>
      <Stack direction="row" alignItems="center" gap={1}><Typography fontSize={12.5} fontWeight={700} color="text.secondary">{title}</Typography>{extra}</Stack>
    </TableCell></TableRow>
  );
  const Bul = ({ items }) => (items?.length ? (
    <Box component="ul" sx={{ m: 0, pl: 2, '& li': { fontSize: 13, mb: 0.75, lineHeight: 1.6 } }}>
      {items.map((x, i) => <li key={i}>{typeof x === 'string' ? x : x.text}{x?.evidence?.length > 0 && <Box><EvidenceButton list={x.evidence} chips={ev.chips} /></Box>}</li>)}
    </Box>
  ) : <Typography fontSize={13} color="text.disabled">沒有足夠依據</Typography>);

  return (
    <Stack gap={1.5}>
      <Section title="比較結論"><Typography fontSize={14} lineHeight={1.8} p={2}>{c.summary}</Typography></Section>
      <Section title="競品分析矩陣" extra={<Stack direction="row" gap={1} flexWrap="wrap" justifyContent="flex-end" sx={{ display: { xs: 'none', sm: 'flex' } }}>{['lead', 'par', 'lag', 'unknown'].map((k) => <VerdictBadge key={k} v={k} />)}</Stack>}>
        <TableContainer sx={{ maxHeight: { md: 'calc(100vh - 220px)' } }}>
          <Table size="small" stickyHeader sx={{ minWidth: 180 + sites.length * 200 }}>
            <TableHead>
              <TableRow>
                <TableCell sx={{ ...tableHeadCellSx, ...firstSx, zIndex: 3 }}>比較面向</TableCell>
                {sites.map((s) => (
                  <TableCell key={s.id} sx={{ ...tableHeadCellSx, ...colSx(s), color: s.isOwn ? 'primary.main' : tableHeadCellSx.color, minWidth: 200 }}>
                    {s.name}{s.isOwn && <Chip size="small" label="我方" color="primary" sx={{ ml: 0.75, height: 18, fontSize: 11 }} />}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {c.rows?.length > 0 && (
                <>
                  <Group title="關鍵面向" />
                  {c.rows.map((r, i) => (
                    <TableRow key={`r${i}`}>
                      <TableCell sx={firstSx}><Typography fontSize={13.5} fontWeight={700}>{r.topic}</Typography><Typography fontSize={12} color="text.secondary" mt={0.25} lineHeight={1.5}>{r.takeaway}</Typography></TableCell>
                      {sites.map((s) => {
                        const cell = r.cells?.[s.id] || { verdict: 'unknown', text: '資料不足', evidence: [] };
                        return (
                          <TableCell key={s.id} sx={{ ...cellSx, ...colSx(s) }}>
                            <VerdictBadge v={cell.verdict} />
                            {cell.verdict !== 'unknown' && <Typography fontSize={13} mt={0.5} lineHeight={1.6}>{cell.text}</Typography>}
                            <EvidenceButton list={cell.evidence} chips={ev.chips} />
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </>
              )}
              {!c.rows && c.highlights?.length > 0 && (
                <>
                  <Group title="關鍵差異" />
                  {c.highlights.map((h, i) => (
                    <TableRow key={`h${i}`}>
                      <TableCell sx={firstSx}><Typography fontSize={13.5} fontWeight={700}>{h.title}</Typography></TableCell>
                      <TableCell colSpan={sites.length} sx={cellSx}><Typography fontSize={13} lineHeight={1.6}>{h.detail}</Typography><EvidenceButton list={h.evidence} chips={ev.chips} /></TableCell>
                    </TableRow>
                  ))}
                </>
              )}
              {c.dimensions?.length > 0 && (
                <>
                  <Group title="體驗分數（0–100）" extra={<Typography fontSize={11.5} color="text.disabled">最高分以粗體標示；滑過分數可看理由</Typography>} />
                  {c.dimensions.map((dm) => {
                    const top = best(dm.scores);
                    return (
                      <TableRow key={dm.key}>
                        <TableCell sx={firstSx}><Typography fontSize={13.5}>{dm.label}</Typography></TableCell>
                        {sites.map((s) => {
                          const n = dm.scores[s.id] ?? null;
                          const tip = scoreTip(n, scoreDetailOf(results, s.id, dm.key));
                          return (
                            <TableCell key={s.id} sx={{ ...colSx(s), py: 1 }}>
                              <Tooltip title={tip ? <span style={{ whiteSpace: 'pre-line' }}>{tip}</span> : ''}>
                                <Stack direction="row" alignItems="center" gap={1} sx={{ maxWidth: 180 }}>
                                  <Typography fontSize={13.5} fontWeight={n != null && n === top ? 800 : 400} color={n == null ? 'text.disabled' : 'text.primary'} sx={{ fontVariantNumeric: 'tabular-nums', width: 26 }}>{n ?? '—'}</Typography>
                                  <Box sx={{ flex: 1, height: 6, bgcolor: '#f3f4f6', borderRadius: 3 }}><Box sx={{ width: `${n ?? 0}%`, height: '100%', bgcolor: scoreColor(n), borderRadius: 3 }} /></Box>
                                </Stack>
                              </Tooltip>
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    );
                  })}
                </>
              )}
              {c.matrix?.length > 0 && (
                <>
                  <Group title="功能" extra={
                    <Box component="button" type="button" onClick={() => setAllFeatures(!allFeatures)} sx={{ border: 0, bgcolor: 'transparent', p: 0, cursor: 'pointer', color: 'primary.main', fontSize: 12 }}>
                      {allFeatures ? '只看有差異的功能' : `顯示全部${hidden ? `（另有 ${hidden} 項相同）` : ''}`}
                    </Box>} />
                  {features.map((m) => (
                    <TableRow key={m.feature}>
                      <TableCell sx={firstSx}><Typography fontSize={13.5}>{m.feature}</Typography><Typography fontSize={11.5} color="text.disabled">{m.group}</Typography></TableCell>
                      {sites.map((s) => { const v = m.values[s.id]; const x = VAL[v] || VAL.none; return (
                        <TableCell key={s.id} sx={{ ...colSx(s), py: 1 }}><Stack direction="row" alignItems="center" gap={0.75}><ValIcon v={v} /><Typography fontSize={12.5} color={['yes', 'partial'].includes(v) ? 'text.primary' : 'text.disabled'}>{x.label}</Typography></Stack></TableCell>
                      ); })}
                    </TableRow>
                  ))}
                  {!features.length && <TableRow><TableCell colSpan={cols} sx={{ color: 'text.disabled', fontSize: 13 }}>各網站功能檢核結果相同</TableCell></TableRow>}
                </>
              )}
              {c.perSite && Object.keys(c.perSite).length > 0 && (
                <>
                  <Group title="優勢與弱點" />
                  {[['strengths', '優勢', 'success.dark'], ['weaknesses', '弱點', 'error.main']].map(([k, label, color]) => (
                    <TableRow key={k}>
                      <TableCell sx={firstSx}><Typography fontSize={13.5} fontWeight={700} color={color}>{label}</Typography></TableCell>
                      {sites.map((s) => <TableCell key={s.id} sx={{ ...cellSx, ...colSx(s) }}><Bul items={c.perSite[s.id]?.[k]} /></TableCell>)}
                    </TableRow>
                  ))}
                </>
              )}
            </TableBody>
          </Table>
        </TableContainer>
        <Typography fontSize={12} color="text.disabled" sx={{ px: 2, py: 1.25, borderTop: 1, borderColor: 'divider' }}>
          領先／相近／較弱是同一面向內各網站互相比較的 AI 判讀；每格都有依據頁面，「依據」可點開查看截圖。功能「未發現」代表擷取的頁面中沒有看到，不代表網站沒有。
        </Typography>
      </Section>
      <DataGaps items={c.dataGaps} />
      {ev.dialog}
    </Stack>
  );
}

// ── 優化建議 ──
export function OptimizeTab({ project, results, pages }) {
  const o = results.optimize?.project;
  const items = o?.items || [];
  const [tab, setTab] = useState('all');
  const ev = useEvidence(pages, project.sites);
  const own = project.sites.find((s) => s.isOwn);
  if (o?.insufficient) return <Alert severity="warning" sx={{ fontSize: 13 }}>資料不足，沒有產生優化建議：{o.reason}</Alert>;
  if (!items.length) return o ? <Alert severity="info" sx={{ fontSize: 13 }}>這次分析沒有產生有足夠依據的改善建議。</Alert> : null;
  const list = tab === 'all' ? items : items.filter((x) => x.priority === tab);
  return (
    <Stack gap={1.5}>
      <Typography fontSize={13} color="text.secondary">{own ? `以「${own.name}」為改善對象，參考其他網站的做法。` : '未指定我方網站：以下為各競品值得參考的做法。'}</Typography>
      <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ px: 1, borderBottom: 1, borderColor: 'divider', minHeight: 44, '& .MuiTab-root': { minHeight: 44, fontSize: 13.5 } }}>
          <Tab value="all" label={`全部 ${items.length}`} />
          {Object.keys(PRIORITY).map((k) => <Tab key={k} value={k} label={`${k} ${items.filter((x) => x.priority === k).length}`} />)}
        </Tabs>
        {tab !== 'all' && <Typography fontSize={12.5} color="text.secondary" sx={{ px: 2, pt: 1.25 }}>{PRIORITY[tab].desc}</Typography>}
        <Box p={1.5}>
          {list.map((it) => {
            const pr = PRIORITY[it.priority];
            return (
              <Accordion key={it.id} disableGutters elevation={0} sx={{ border: 1, borderColor: 'divider', borderRadius: '8px !important', mb: 1, '&:before': { display: 'none' } }}>
                <AccordionSummary expandIcon={<ExpandMore />}>
                  <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
                    <Chip size="small" label={it.priority} sx={{ height: 22, fontWeight: 700, color: pr.color, bgcolor: pr.bg }} />
                    <Typography fontSize={14} fontWeight={600}>{it.title}</Typography>
                    <Chip size="small" variant="outlined" label={it.area} sx={{ height: 20, fontSize: 11 }} />
                    <Typography fontSize={12} color="text.secondary">開發成本：{it.cost}</Typography>
                  </Stack>
                </AccordionSummary>
                <AccordionDetails>
                  <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' }, gap: 2 }}>
                    {[['問題', it.problem], ['改善方案', it.solution], ['預期效益', it.benefit]].map(([k, v]) => (
                      <Box key={k}><Typography fontSize={12} fontWeight={700} color="text.secondary" mb={0.5}>{k}</Typography><Typography fontSize={13.5} lineHeight={1.7}>{v}</Typography></Box>
                    ))}
                  </Box>
                  {it.evidence?.length > 0 && <Stack direction="row" gap={1} alignItems="center" mt={1.5}><Typography fontSize={12} color="text.disabled">依據</Typography>{ev.chips(it.evidence)}</Stack>}
                </AccordionDetails>
              </Accordion>
            );
          })}
        </Box>
      </Paper>
      <DataGaps items={o?.dataGaps} />
      {ev.dialog}
    </Stack>
  );
}
