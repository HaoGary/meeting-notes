// 詳細分析：UI/UX、功能與流程；以及「分析結果」頁共用的元件（依據、分數、判定標籤）
// 每一條發現都附依據（頁面＋裝置），點擊可查看對應截圖
import { Fragment, useMemo, useState } from 'react';
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Box, Chip, Popover, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import ArrowForward from '@mui/icons-material/ArrowForward';
import CheckCircle from '@mui/icons-material/CheckCircle';
import RemoveCircleOutline from '@mui/icons-material/RemoveCircleOutline';
import HighlightOff from '@mui/icons-material/HighlightOff';
import ImageSearchOutlined from '@mui/icons-material/ImageSearchOutlined';
import HelpOutline from '@mui/icons-material/HelpOutline';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { SEVERITY, shortPath } from './constants';
import { SitePicker } from './SitesTab';
import { Section } from './OverviewTab';
import { ShotDialog } from './Screenshot';

const SCORE_LABEL = { firstImpression: '第一印象', navigation: '導覽', readability: '可讀性', cta: '行動呼籲', trust: '信任感', accessibility: '無障礙', rwd: '響應式' };
export const scoreColor = (n) => (n == null ? '#d1d5db' : n >= 80 ? '#059669' : n >= 65 ? '#4f46e5' : n >= 50 ? '#d97706' : '#dc2626');

export function useEvidence(pages, sites) {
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

export const Sev = ({ s }) => { const v = SEVERITY[s] || SEVERITY.low; return <Chip size="small" label={`影響${v.label}`} sx={{ height: 20, fontSize: 11, fontWeight: 600, color: v.color, bgcolor: v.bg }} />; };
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
export const VAL = {
  yes: { icon: CheckCircle, color: '#059669', label: '有' },
  partial: { icon: RemoveCircleOutline, color: '#d97706', label: '部分' },
  not_found: { icon: HighlightOff, color: '#d1d5db', label: '擷取頁面中未發現' },
  no: { icon: HighlightOff, color: '#d1d5db', label: '沒有' },
  none: { icon: HelpOutline, color: '#e5e7eb', label: '無分析資料' },
};
export const ValIcon = ({ v, title }) => { const x = VAL[v] || VAL.none; const I = x.icon; return <Tooltip title={title || x.label}><I sx={{ fontSize: 20, color: x.color }} aria-label={x.label} /></Tooltip>; };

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
                      <TableCell sx={{ maxWidth: 260 }}><Typography fontSize={13.5} fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{f.name}</Typography>{byId[f.pageId] && <Tooltip title={byId[f.pageId].url || byId[f.pageId].path}><Typography fontSize={12} color="text.disabled" noWrap sx={{ fontFamily: 'ui-monospace, monospace' }}>{shortPath(byId[f.pageId].path, 32)}</Typography></Tooltip>}</TableCell>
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

// ── 共用：領先／相近／較弱標籤、依據按鈕（依據收在「依據 n」裡，點開才顯示） ──
export const VERDICT = {
  lead: { label: '領先', mark: '▲', color: '#047857', bg: '#ecfdf5' },
  par: { label: '相近', mark: '●', color: '#4b5563', bg: '#f3f4f6' },
  lag: { label: '較弱', mark: '▼', color: '#b91c1c', bg: '#fef2f2' },
  unknown: { label: '資料不足', mark: '？', color: '#9ca3af', bg: '#f9fafb' },
};
export const VerdictBadge = ({ v }) => { const x = VERDICT[v] || VERDICT.unknown; return <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.4, px: 0.75, height: 20, borderRadius: 1, fontSize: 11.5, fontWeight: 700, color: x.color, bgcolor: x.bg, whiteSpace: 'nowrap' }}><span aria-hidden>{x.mark}</span>{x.label}</Box>; };

export function EvidenceButton({ list, chips }) {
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
