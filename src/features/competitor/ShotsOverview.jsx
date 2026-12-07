// 截圖分析的總覽：分析需求、各比較對象的截圖、AI 執行狀態
import { Alert, Box, Button, Chip, Paper, Stack, Typography } from '@mui/material';
import { MAX_SHOTS_PER_TARGET, fmtUsd } from './constants';
import { AgentStatus } from './common';
import { Section } from './OverviewTab';

export default function ShotsOverview({ project: p, config, pages, onManual }) {
  const aiOn = !!config?.ai.enabled;
  const run = p.runNo ? (p.agentRuns || []).find((r) => r.agent === 'compare') : null;
  const shotsOf = (siteId) => (pages || []).filter((x) => x.siteId === siteId && x.source === 'manual');
  const missing = p.sites.filter((s) => !shotsOf(s.id).length);
  return (
    <Stack gap={2}>
      {p.analysisJob?.status === 'failed' && p.status !== 'analyzing' && p.analysisJob.runNo === p.runNo && (
        <Alert severity="error" sx={{ '& .MuiAlert-message': { fontSize: 13 } }}>第 {p.analysisJob.runNo} 次分析失敗：{p.analysisJob.error || '原因不明'}</Alert>
      )}
      {p.queued && !p.running && <Alert severity="info" sx={{ '& .MuiAlert-message': { fontSize: 13 } }}>分析已排入佇列，等待 Worker 開始執行。</Alert>}
      <Section title="分析需求">
        <Typography fontSize={14} lineHeight={1.8} sx={{ p: 2, whiteSpace: 'pre-wrap' }}>{p.settings.brief}</Typography>
      </Section>
      <Section title="比較對象與截圖" extra={<Typography fontSize={12.5} color="text.secondary">每個對象最多 {MAX_SHOTS_PER_TARGET} 張，依順序代表步驟</Typography>}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: `repeat(${Math.min(p.sites.length, 3)}, 1fr)` }, gap: 1.5, p: 1.5 }}>
          {p.sites.map((s) => {
            const list = shotsOf(s.id);
            return (
              <Paper key={s.id} variant="outlined" data-testid={`shots-${s.id}`} sx={{ p: 1.75, borderRadius: 1.5, borderColor: list.length ? 'divider' : '#fde68a' }}>
                <Stack direction="row" alignItems="center" gap={1}>
                  <Typography fontSize={14.5} fontWeight={700} flex={1} noWrap>{s.name}</Typography>
                  {s.isOwn && <Chip size="small" label="我方" color="primary" sx={{ height: 18, fontSize: 11 }} />}
                  <Typography fontSize={12.5} color={list.length ? 'text.secondary' : 'warning.dark'}>{list.length ? `${list.length} 張` : '尚未上傳'}</Typography>
                </Stack>
                {list.length > 0 && (
                  <Stack direction="row" gap={0.75} mt={1.25} flexWrap="wrap">
                    {list.slice(0, 6).map((g) => { const d = g.shots?.[0]; const url = g.shotUrls?.[d]; return (
                      <Box key={g.id} title={g.title} sx={{ width: 64, height: 44, border: 1, borderColor: 'divider', borderRadius: 1, overflow: 'hidden', bgcolor: '#f3f4f6' }}>
                        {url && <Box component="img" src={url} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top' }} />}
                      </Box>
                    ); })}
                  </Stack>
                )}
                {onManual && <Button size="small" variant={list.length ? 'text' : 'outlined'} sx={{ mt: 1.25 }} disabled={list.length >= MAX_SHOTS_PER_TARGET} onClick={() => onManual(s)}>上傳截圖</Button>}
              </Paper>
            );
          })}
        </Box>
        {missing.length > 0 && (
          <Box sx={{ px: 2, py: 1.25, bgcolor: '#fffbeb', borderTop: 1, borderColor: '#fde68a' }}>
            <Typography fontSize={12.5} color="warning.dark">請先為「{missing.map((s) => s.name).join('、')}」上傳截圖，每個對象至少 1 張才能分析。</Typography>
          </Box>
        )}
      </Section>
      <Section title="AI 分析">
        <Stack direction="row" alignItems="center" gap={1.5} sx={{ p: 2 }} flexWrap="wrap">
          <Typography fontSize={14} fontWeight={600}>截圖分析</Typography>
          <AgentStatus status={run ? run.status : aiOn ? 'pending' : 'disabled'} />
          {run?.error && <Typography fontSize={12.5} color="error.main">{run.error}</Typography>}
          {run?.model && <Typography fontSize={12.5} color="text.secondary" sx={{ fontFamily: 'ui-monospace, monospace' }}>{run.model}</Typography>}
          {config?.canBudget && <Typography fontSize={12.5} color="text.secondary" ml="auto">預算上限 {fmtUsd(p.settings.budgetUsd)}・每次約 US$0.05–0.20</Typography>}
        </Stack>
        {!aiOn && !p.demo && <Typography fontSize={12.5} color="warning.dark" sx={{ px: 2, pb: 1.5 }}>AI 分析尚未啟用：{config?.ai.reason || '尚未設定 OpenAI API Key。'}</Typography>}
      </Section>
    </Stack>
  );
}
