// 功能流程：跨競品整合的建議功能與流程（Worker 流程規劃 Agent，結果在 function／project）
// - 功能依使用情境分組（不依網站），標示等級（必要／輔助／選用）與來源（競品觀察／AI 規劃建議）
// - 有競品依據的功能與節點可查看原始截圖；AI 補充、推論或優化的內容一律標示「AI 規劃建議」
import { useMemo } from 'react';
import { Alert, Box, Chip, Stack, Typography } from '@mui/material';
import FlowDiagram, { EDGE_COLOR, EDGE_NAME } from './FlowDiagram';
import { Section } from './OverviewTab';
import { EvidenceButton, useEvidence } from './ResultTabs';
import { DOC_TYPE, useDoc } from './doc';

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

function Features({ plan, chips, report }) {
  const doc = useDoc();
  // 報告（文件式排版）：分組用 H4 標題＋清單，不加外框
  if (doc) {
    return (
      <Stack gap={2.5}>
        {plan.groups.map((g) => (
          <Box key={g}>
            <Typography component="h4" sx={DOC_TYPE.h4} mb={0.75}>{g}</Typography>
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
              {plan.features.filter((f) => f.group === g).map((f) => (
                <Box component="li" key={f.key} data-testid="ca-flowplan-feature" sx={{ py: 1, borderTop: 1, borderColor: 'divider', '&:last-child': { borderBottom: 1, borderColor: 'divider' } }}>
                  <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap">
                    <Typography fontSize={14.5} fontWeight={600}>{f.name}</Typography><LevelChip level={f.level} /><SourceChip source={f.source} />
                  </Stack>
                  {f.desc && <Typography fontSize={14} color="text.secondary" mt={0.25}>{f.desc}</Typography>}
                  {f.source === 'observed' && (f.sites?.length > 0 || f.merged?.length > 0) && (
                    <Typography fontSize={12.5} color="text.secondary" mt={0.25}>{f.sites?.length > 0 && `參考：${f.sites.join('、')}`}{f.merged?.length > 0 && `（整合：${f.merged.join('；')}）`}</Typography>
                  )}
                </Box>
              ))}
            </Box>
          </Box>
        ))}
      </Stack>
    );
  }
  return (
    <Stack gap={1.5}>
      {plan.groups.map((g) => (
        <Box key={g} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, overflow: 'hidden', breakInside: 'avoid' }}>
          <Typography fontSize={13.5} fontWeight={700} sx={{ px: 2, py: 1, bgcolor: '#f8fafc', borderBottom: 1, borderColor: 'divider' }}>{g}</Typography>
          <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {plan.features.filter((f) => f.group === g).map((f) => (
              <Box component="li" key={f.key} data-testid="ca-flowplan-feature" sx={{ px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap">
                  <Typography fontSize={14} fontWeight={600}>{f.name}</Typography><LevelChip level={f.level} /><SourceChip source={f.source} />
                </Stack>
                {f.desc && <Typography fontSize={13} color="text.secondary" lineHeight={1.7} mt={0.4}>{f.desc}</Typography>}
                {f.source === 'observed' && (
                  <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" mt={0.25}>
                    {f.sites?.length > 0 && <Typography fontSize={12} color="text.secondary">參考：{f.sites.join('、')}</Typography>}
                    {f.merged?.length > 0 && <Typography fontSize={12} color="text.disabled">（整合：{f.merged.join('；')}）</Typography>}
                    {!report && <EvidenceButton list={f.evidence} chips={chips} />}
                  </Stack>
                )}
              </Box>
            ))}
          </Box>
        </Box>
      ))}
    </Stack>
  );
}

/**
 * plan：流程規劃結果（results.function.project）
 * report：報告模式（不顯示依據按鈕；流程圖仍可點節點查看）
 */
export function FlowPlanView({ project, plan, pages, report = false }) {
  const doc = useDoc();
  const ev = useEvidence(pages, project.sites);
  const pagesById = useMemo(() => Object.fromEntries((pages || []).map((x) => [x.id, x])), [pages]);
  const features = useMemo(() => new Map((plan.features || []).map((f) => [f.key, f])), [plan]);
  const count = { observed: plan.features.filter((f) => f.source === 'observed').length, ai: plan.features.filter((f) => f.source === 'ai').length };
  return (
    <Stack gap={doc ? 0 : 1.5}>
      {plan.summary && (
        <Section title="規劃摘要">
          <Box p={2}>
            <Typography fontSize={14.5} lineHeight={1.8}>{plan.summary}</Typography>
            <Typography fontSize={12.5} color="text.secondary" mt={0.75}>整合 {project.sites.length} 個網站的做法：{plan.features.length} 項功能（競品觀察 {count.observed}、AI 規劃建議 {count.ai}）、{plan.flows.length} 條建議流程。</Typography>
            {plan.principles?.length > 0 && (
              <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.25, '& li': { fontSize: 13.5, lineHeight: 1.8 } }}>
                {plan.principles.map((p, i) => <li key={i}><b>{p.text.replace(/[。．.，,、；;：:！!？?\s]+$/u, '')}</b>{p.reason && <Typography component="span" fontSize={13} color="text.secondary">：{p.reason}</Typography>}</li>)}
              </Box>
            )}
          </Box>
        </Section>
      )}
      <Section title="建議功能">
        <Box p={{ xs: 1.5, sm: 2 }}><Features plan={plan} chips={ev.chips} report={report} /></Box>
      </Section>
      <Section title="建議流程">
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
  if (plan?.insufficient) return <Alert severity="warning" sx={{ fontSize: 13 }}>資料不足，沒有產生建議流程：{plan.reason}</Alert>;
  if (!isFlowplan(plan)) return <Alert severity="info" sx={{ fontSize: 13 }}>這次分析還沒有跨競品的建議流程，請按「重新分析」產生。</Alert>;
  return <FlowPlanView project={project} plan={plan} pages={pages} />;
}
