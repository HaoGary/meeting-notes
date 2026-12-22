// 功能流程：跨競品整合的建議功能與流程（Worker 流程規劃 Agent，結果在 function／project）
// - 功能依使用情境分組（不依網站），標示等級（必要／輔助／選用）與來源（競品觀察／AI 規劃建議）
// - 建議功能以表格呈現（不列參考、整合、依據）；流程節點仍可查看原始截圖；AI 補充、推論或優化的內容一律標示「AI 規劃建議」
import { useMemo, useState } from 'react';
import { useDevice } from '../../hooks/useDevice';
import { Alert, Box, Chip, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import FlowDiagram from './LazyFlowDiagram';
import { EDGE_COLOR, EDGE_NAME } from './flowStyle';
import { Section } from './OverviewTab';
import { useEvidence } from './ResultTabs';
import { DOC_TABLE_SX, DOC_TYPE, useDoc } from './doc';
import { noEndPunct } from './constants';

const LEVEL = { 必要: { color: '#b91c1c', bg: '#fef2f2' }, 輔助: { color: '#b45309', bg: '#fffbeb' }, 選用: { color: '#475569', bg: '#f1f5f9' } };
export const isFlowplan = (d) => d?.kind === 'flowplan';

export const SourceChip = ({ source }) => (source === 'ai'
  ? <Chip size="small" label="AI 規劃建議" sx={{ height: 20, fontSize: 11, color: '#6d28d9', bgcolor: '#ede9fe' }} />
  : <Chip size="small" label="競品觀察" sx={{ height: 20, fontSize: 11, color: '#047857', bgcolor: '#ecfdf5' }} />);
const LevelChip = ({ level }) => { const x = LEVEL[level] || LEVEL.輔助; return <Chip size="small" label={level} sx={{ height: 20, fontSize: 11, fontWeight: 700, color: x.color, bgcolor: x.bg }} />; };

// 圖例：節點來源與連線類型
function Legend() {
  const line = (kind) => (
    <Stack key={kind} direction="row" gap={0.5} alignItems="center">
      <Box component="svg" width={26} height={8} aria-hidden><line x1="0" y1="4" x2="26" y2="4" stroke={EDGE_COLOR[kind]} strokeWidth="2" strokeDasharray={{ back: '6 4', alt: '3 3', error: '6 3' }[kind]} /></Box>
      <Typography fontSize={12} color="text.secondary">{EDGE_NAME[kind]}</Typography>
    </Stack>
  );
  return (
    <Stack direction="row" gap={1.5} flexWrap="wrap" alignItems="center" data-testid="ca-flowplan-legend">
      <Stack direction="row" gap={0.5} alignItems="center"><Box sx={{ width: 18, height: 12, border: '1.5px solid #a5b4fc', borderRadius: 0.5 }} /><Typography fontSize={12} color="text.secondary">競品觀察</Typography></Stack>
      <Stack direction="row" gap={0.5} alignItems="center"><Box sx={{ width: 18, height: 12, border: '1.5px dashed #a78bfa', bgcolor: '#faf5ff', borderRadius: 0.5 }} /><Typography fontSize={12} color="text.secondary">AI 規劃建議</Typography></Stack>
      {['next', 'branch', 'back', 'alt', 'error'].map(line)}
    </Stack>
  );
}

// 建議功能：一張表（情境分組列 → 功能｜說明｜等級｜來源），不列參考網站、整合說明與依據，方便快速預覽
// 手機：等級與來源改顯示在功能名稱下方，表格只保留兩欄
const wide = { display: { xs: 'none', sm: 'table-cell' } };
function Features({ plan }) {
  return (
    <Box sx={DOC_TABLE_SX}>
      <TableContainer>
        <Table size="small" data-testid="ca-flowplan-table">
          <TableHead>
            <TableRow>
              <TableCell sx={{ width: { xs: '38%', sm: '24%' } }}>功能</TableCell>
              <TableCell>說明</TableCell>
              <TableCell sx={{ ...wide, width: 72 }}>等級</TableCell>
              <TableCell sx={{ ...wide, width: 116 }}>來源</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {plan.groups.map((g) => [
              <TableRow key={`g-${g}`} className="ca-keep-next">
                <TableCell colSpan={4} sx={{ '&&': { bgcolor: '#faf9f7 !important', fontWeight: 700, fontSize: '13px !important', color: 'text.secondary', py: '7px !important' } }}>{g}</TableCell>
              </TableRow>,
              ...plan.features.filter((f) => f.group === g).map((f) => (
                <TableRow key={f.key} data-testid="ca-flowplan-feature">
                  <TableCell>
                    {f.name}
                    <Stack direction="row" gap={0.5} mt={0.5} flexWrap="wrap" sx={{ display: { xs: 'flex', sm: 'none' } }}><LevelChip level={f.level} /><SourceChip source={f.source} /></Stack>
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary' }}>{f.desc || '—'}</TableCell>
                  <TableCell sx={wide}><LevelChip level={f.level} /></TableCell>
                  <TableCell sx={wide}><SourceChip source={f.source} /></TableCell>
                </TableRow>
              )),
            ])}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}

/**
 * plan：流程規劃結果（results.function.project）
 */
export function FlowPlanView({ project, plan, pages }) {
  const doc = useDoc();
  const ev = useEvidence(pages, project.sites);
  const pagesById = useMemo(() => Object.fromEntries((pages || []).map((x) => [x.id, x])), [pages]);
  const features = useMemo(() => new Map((plan.features || []).map((f) => [f.key, f])), [plan]);
  // 手機（設計稿 M40）：各區塊標題列可收合，預設展開；報告與桌機不收合
  const { isMobile } = useDevice();
  const [open, setOpen] = useState({ summary: true, features: true, flows: true });
  const fold = (k) => (isMobile && !doc ? { open: open[k], onToggle: () => setOpen((o) => ({ ...o, [k]: !o[k] })) } : {});
  return (
    <Stack gap={doc ? 0 : 1.5}>
      {plan.summary && (
        <Section title="規劃摘要" {...fold('summary')}>
          <Box p={2}>
            <Typography fontSize={14.5} lineHeight={1.8}>{plan.summary}</Typography>
            {plan.principles?.length > 0 && (
              <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.25, '& li': { fontSize: 13.5, lineHeight: 1.8 } }}>
                {plan.principles.map((p, i) => <li key={i}><b>{noEndPunct(p.text)}</b>{p.reason && <Typography component="span" fontSize={13} color="text.secondary">：{p.reason}</Typography>}</li>)}
              </Box>
            )}
          </Box>
        </Section>
      )}
      <Section title="建議功能" {...fold('features')}>
        <Box p={{ xs: 1.5, sm: 2 }}><Features plan={plan} /></Box>
      </Section>
      <Section title="建議流程" {...fold('flows')}>
        <Box sx={{ px: 2, pt: 1.5 }} className="ca-legend"><Legend /></Box>
        {!plan.flows.length && <Typography fontSize={13} color="text.disabled" p={2}>這次沒有產生建議流程。</Typography>}
        {plan.flows.map((fl, i) => (
          <Box key={`${fl.name}-${i}`} data-testid="ca-flowplan-flow" sx={doc ? { mt: i ? 4 : 2 } : { p: 2, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 }, breakInside: 'avoid' }}>
            <Typography component={doc ? 'h4' : 'p'} sx={doc ? DOC_TYPE.h4 : { fontSize: 15, fontWeight: 700 }}>{fl.name}</Typography>
            {fl.goal && <Typography fontSize={13} color="text.secondary" mt={0.25}>{fl.goal}</Typography>}
            {fl.rationale?.length > 0 && (
              <Box component="ul" sx={{ m: 0, mt: 0.75, mb: 1.25, pl: 2.25, '& li': { fontSize: 13, lineHeight: 1.7 } }}>{fl.rationale.map((t, k) => <li key={k}>{t}</li>)}</Box>
            )}
            <FlowDiagram flow={fl} pagesById={pagesById} chips={ev.chips} features={features} title={false} />
          </Box>
        ))}
      </Section>
      {ev.dialog}
    </Stack>
  );
}

export default function FlowPlanTab({ project, results, pages }) {
  const plan = results.function?.project;
  if (plan?.insufficient) return <Alert severity="warning" sx={{ fontSize: 13 }}>資料不足：{plan.reason}</Alert>;
  if (!isFlowplan(plan)) return <Alert severity="info" sx={{ fontSize: 13 }}>尚未產生建議流程，請重新分析。</Alert>;
  return <FlowPlanView project={project} plan={plan} pages={pages} />;
}
