// 專案總覽：流程進度、網站擷取卡片、Agent 執行狀態、分析範圍
import { useState } from 'react';
import { Alert, Box, Button, Chip, Paper, Stack, Step, StepLabel, Stepper, Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Typography } from '@mui/material';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import CancelOutlined from '@mui/icons-material/CancelOutlined';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { useDevice } from '../../hooks/useDevice';
import { AGENTS, FOCUS, TASK, coverageOf, fmtUsd, shortPath } from './constants';
import { AgentStatus, Progress, SiteLabel, SiteStatus } from './common';
import { DOC_TYPE, DocContext, useDoc } from './doc';

// 10 步驟對應：設定（1-3）→ 擷取（4-5）→ AI 分析（6-7）→ 比較（8）→ 報告（9-10）
const FLOW = ['建立專案', '網站探索', 'AI Agent 分析', '競品比較', '產生報告'];
function flowStep(p, hasReport) {
  if (hasReport) return 5;
  if (p.status === 'analyzing') return 2;
  if (['crawled', 'partial', 'completed'].includes(p.status)) return 2;
  if (p.status === 'crawling') return 1;
  return 1;
}

export const Section = ({ title, extra, children, sx }) => {
  const doc = useDoc();
  // 報告（文件式排版）：標題＋內容直接排在文件中，不加外框、章節間不加分隔線（減少頁面高度）；內容區塊不再額外內縮，與標題左右對齊
  if (doc) {
    const h = doc.level === 3 ? 'h3' : 'h2';
    return (
      <Box component="section" className={`ca-section ca-doc-${h}`} sx={{ ...(h === 'h2' ? { mt: { xs: 3.5, sm: 4.5 } } : { mt: { xs: 3, sm: 3.5 } }),
        '& > .ca-doc-body > *': { px: '0 !important', pt: '0 !important', pb: '0 !important' } }}>
        {title && <Stack className="ca-section-head" direction="row" alignItems="baseline" gap={1} flexWrap="wrap" mb={h === 'h2' ? 2 : 1.25}><Typography component={h} sx={DOC_TYPE[h]} flex={1} minWidth={0}>{title}</Typography>{extra}</Stack>}
        <DocContext.Provider value={{ ...doc, level: 3 }}><Box className="ca-doc-body">{children}</Box></DocContext.Provider>
      </Box>
    );
  }
  return (
    <Paper variant="outlined" className="ca-section" sx={{ borderRadius: 1.5, overflow: 'hidden', ...sx }}>
      {title && <Stack className="ca-section-head" direction="row" alignItems="center" gap={1} flexWrap="wrap" sx={{ px: 2, py: 1.5, borderBottom: children ? 1 : 0, borderColor: 'divider' }}><Typography fontWeight={700} fontSize={15} flex={1} minWidth={0}>{title}</Typography>{extra}</Stack>}
      {children}
    </Paper>
  );
};

export default function OverviewTab({ project: p, config, hasReport, pages, onAddKeyPages, onManual }) {
  const { isMobile } = useDevice();
  const [scopeOpen, setScopeOpen] = useState(false);
  const step = flowStep(p, hasReport);
  const aiOn = !!config?.ai.enabled;
  const runs = p.runNo ? (p.agentRuns || []) : []; // 第 0 次是 Worker 測試模式，不顯示
  const siteName = (id) => p.sites.find((s) => s.id === id)?.name;
  const agentRows = AGENTS.filter((a) => !a.focus || p.settings.focus.includes(a.focus)).map((a) => {
    // 流程規劃的執行紀錄是 agent = function、沒有網站；單站功能分析只算有網站的紀錄
    const rs = runs.filter((r) => (a.runAgent ? r.agent === a.runAgent && !r.siteId : r.agent === a.key && !(a.key === 'function' && !r.siteId)));
    const status = rs.length ? (rs.some((r) => r.status === 'failed') ? 'failed' : rs.some((r) => r.status === 'running') ? 'running' : rs.every((r) => ['done', 'skipped'].includes(r.status)) ? 'done' : 'pending')
      : (p.demo || aiOn ? 'pending' : 'disabled');
    return { ...a, rs, status, cost: rs.reduce((n, r) => n + (r.costUsd || 0), 0), tokens: rs.reduce((n, r) => n + (r.tokensIn || 0) + (r.tokensOut || 0), 0), done: rs.filter((r) => r.status === 'done').length };
  });
  return (
    <Stack gap={2}>
      {p.queued && !p.running && (
        <Alert severity="info" sx={{ '& .MuiAlert-message': { fontSize: 13 } }}>
          任務已排入佇列，等待 Worker 開始執行{config?.worker?.online ? '。' : '。Worker 尚未部署或尚未回報狀態，部署完成後會自動接手。'}
        </Alert>
      )}
      {p.analysisJob?.status === 'failed' && p.status !== 'analyzing' && p.analysisJob.runNo === p.runNo && (
        <Alert severity="error" sx={{ '& .MuiAlert-message': { fontSize: 13 } }}>第 {p.analysisJob.runNo} 次 AI 分析失敗：{p.analysisJob.error || '原因不明'}</Alert>
      )}
      {p.analysisJob?.status === 'cancelled' && p.status !== 'analyzing' && p.analysisJob.runNo === p.runNo && (
        <Alert severity="info" sx={{ '& .MuiAlert-message': { fontSize: 13 } }}>第 {p.analysisJob.runNo} 次 AI 分析已取消，已完成的部分結果仍可查看。</Alert>
      )}
      <Section>
        <Box sx={{ px: { xs: 1.5, sm: 2 }, py: { xs: 1.5, sm: 2.5 }, overflowX: 'auto' }}>
          {/* 手機：精簡進度列（5 段色條＋目前步驟），不需左右滑動 */}
          {isMobile ? (
            <Box data-testid="ca-mobile-flow">
              <Stack direction="row" gap={0.5} aria-hidden>
                {FLOW.map((l, i) => <Box key={l} sx={{ flex: 1, height: 6, borderRadius: 3, bgcolor: i < step || step >= FLOW.length ? 'primary.main' : i === step ? '#a5b4fc' : '#e5e7eb' }} />)}
              </Stack>
              <Typography fontSize={13} mt={1} color="text.secondary">
                {step >= FLOW.length ? `已完成 ${FLOW.length} 個步驟` : `第 ${step + 1}／${FLOW.length} 步：`}<Box component="span" sx={{ color: 'text.primary', fontWeight: 600 }}>{step >= FLOW.length ? '' : FLOW[step]}</Box>
                {step === 2 && !aiOn && !p.demo && <Box component="span" sx={{ color: 'warning.dark' }}>（尚未啟用）</Box>}
              </Typography>
            </Box>
          ) : (
          <Stepper activeStep={step} alternativeLabel sx={{ minWidth: 560 }}>
            {FLOW.map((l, i) => (
              <Step key={l} completed={i < step}>
                <StepLabel error={i === 1 && p.status === 'failed'} optional={i === 2 && !aiOn && !p.demo ? <Typography fontSize={11.5} color="warning.dark" textAlign="center">尚未啟用</Typography> : null}>{l}</StepLabel>
              </Step>
            ))}
          </Stepper>
          )}
        </Box>
      </Section>

      <Section title="網站擷取" extra={<Typography fontSize={12.5} color="text.secondary">每個網站最多 {p.settings.maxPages} 頁・深度 {p.settings.maxDepth} 層</Typography>}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: `repeat(${Math.min(p.sites.length, 3)}, 1fr)` }, gap: { xs: 1, sm: 1.5 }, p: 1.5 }}>
          {p.sites.map((s) => (
            <Paper key={s.id} variant="outlined" sx={{ p: { xs: 1.25, sm: 1.75 }, borderRadius: 1.5, borderColor: s.status === 'failed' ? '#fecaca' : 'divider' }}>
              <Stack direction="row" alignItems="flex-start" gap={1}><Box flex={1} minWidth={0}><SiteLabel site={s} /></Box><SiteStatus status={s.status} /></Stack>
              <Box mt={{ xs: 0.75, sm: 1.5 }}>
                {s.status === 'crawling' || s.status === 'queued' ? <Progress done={s.pagesDone} found={s.pagesFound} failed={s.pagesFailed} />
                  : isMobile ? (
                    // 手機：頁數改為一行文字，減少高度
                    <Typography fontSize={12.5} color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      已擷取 <b>{s.pagesDone}</b>・失敗 <Box component="b" sx={{ color: s.pagesFailed ? 'warning.dark' : 'inherit' }}>{s.pagesFailed}</Box>・發現 {s.pagesFound}
                    </Typography>
                  ) : (
                    <Stack direction="row" gap={2}>
                      {[['已擷取', s.pagesDone, 'text.primary'], ['失敗', s.pagesFailed, s.pagesFailed ? 'warning.dark' : 'text.disabled'], ['發現', s.pagesFound, 'text.secondary']].map(([k, n, c]) => (
                        <Box key={k}><Typography fontSize={20} fontWeight={700} color={c} lineHeight={1.2}>{n}</Typography><Typography fontSize={12} color="text.disabled">{k}</Typography></Box>
                      ))}
                    </Stack>
                  )}
              </Box>
              {s.error && <Typography fontSize={12.5} color="error.main" mt={1}>{s.error}</Typography>}
            </Paper>
          ))}
        </Box>
      </Section>

      {/* 覆蓋率檢查：依分析任務確認各網站是否擷取到需要的頁面類型；缺少時可補上關鍵頁面（只擷取這幾頁） */}
      {p.sites.some((s) => (s.pagesDone || 0) > 0 && !['queued', 'crawling'].includes(s.status)) && (
        <Section title="頁面覆蓋率">
          <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {p.sites.filter((s) => (s.pagesDone || 0) > 0 && !['queued', 'crawling'].includes(s.status)).map((s) => {
              const cov = coverageOf(s, p.settings.tasks);
              const missing = cov.filter((c) => !c.ok);
              // 手動上傳的張數（依任務需要的頁面類型）
              const manualOf = (key) => (pages || []).filter((x) => x.siteId === s.id && x.source === 'manual' && TASK[key].cats.includes(x.category)).length;
              return (
                <Box component="li" key={s.id} data-testid={`coverage-${s.id}`} sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                  <Stack direction={{ xs: 'column', md: 'row' }} gap={{ xs: 1, md: 2 }} alignItems={{ md: 'center' }}>
                    <Box sx={{ width: { md: 200 }, flex: 'none', minWidth: 0 }}><SiteLabel site={s} /></Box>
                    <Stack direction="row" gap={0.75} flexWrap="wrap" flex={1}>
                      {cov.map((c) => (
                        <Chip key={c.key} size="small" variant="outlined" icon={c.ok ? <CheckCircleRounded sx={{ fontSize: '16px !important', color: '#059669 !important' }} /> : <CancelOutlined sx={{ fontSize: '16px !important', color: '#b45309 !important' }} />}
                          label={c.ok ? `${c.label}（${[c.count - manualOf(c.key) > 0 && `${c.count - manualOf(c.key)} 頁`, manualOf(c.key) > 0 && `手動 ${manualOf(c.key)} 張`].filter(Boolean).join('・')}）` : `${c.label}：缺少${c.need}`}
                          sx={{ height: 26, fontSize: 12.5, borderColor: c.ok ? '#a7f3d0' : '#fde68a', bgcolor: c.ok ? '#fff' : '#fffbeb', color: c.ok ? 'text.primary' : '#92400e' }} />
                      ))}
                    </Stack>
                    <Stack direction="row" gap={0.5} flex="none" alignSelf={{ xs: 'flex-start', md: 'center' }}>
                      {onAddKeyPages && <Button size="small" variant={missing.length ? 'outlined' : 'text'} onClick={() => onAddKeyPages(s)}>關鍵頁面</Button>}
                      {onManual && missing.length > 0 && <Button size="small" variant="text" onClick={() => onManual(s)}>手動上傳</Button>}
                    </Stack>
                  </Stack>
                  {s.keyPages?.length > 0 && (
                    <Typography fontSize={12} color="text.secondary" mt={0.75} sx={{ overflowWrap: 'anywhere' }}>關鍵頁面：{s.keyPages.map((u) => { try { return shortPath(new URL(u).pathname + new URL(u).search, 40); } catch { return u; } }).join('、')}</Typography>
                  )}
                </Box>
              );
            })}
          </Box>
        </Section>
      )}

      {/* 費用不在此頁顯示（統一在「平台費用管理」查看） */}
      <Section title="AI Agent 執行狀態">
        {!aiOn && !p.demo && (
          <Box sx={{ px: 2, py: 1.25, bgcolor: '#fffbeb', borderBottom: 1, borderColor: '#fde68a' }}>
            <Typography fontSize={13} color="warning.dark">AI 分析尚未啟用：{config?.ai.reason || '尚未設定 OpenAI API Key。'}不會產生任何分析結果。</Typography>
          </Box>
        )}
        {isMobile ? (
          <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {agentRows.map((a) => (
              <Box component="li" key={a.key} sx={{ px: 2, py: 1, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                {/* 手機：不顯示 Agent 說明，只留名稱、狀態與完成數（減少高度） */}
                <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}><Typography fontSize={14} fontWeight={600} noWrap>{a.label}</Typography><AgentStatus status={a.status} /></Stack>
                {a.rs.find((r) => r.error || (r.status === 'skipped' && r.note)) && <Typography fontSize={12} color={a.rs.some((r) => r.error) ? 'error.main' : 'warning.dark'} mt={0.25}>{(a.rs.find((r) => r.error) || a.rs.find((r) => r.note)).error || a.rs.find((r) => r.note).note}</Typography>}
                {a.rs.length > 0 && <Typography fontSize={12} color="text.disabled">{a.done}/{a.rs.length} 完成・{a.tokens.toLocaleString()} tokens</Typography>}
              </Box>
            ))}
          </Box>
        ) : (
          <Table size="small" sx={{ '& th': tableHeadCellSx, '& td': { py: 1.25 } }}>
            <TableHead><TableRow><TableCell>Agent</TableCell><TableCell sx={{ width: 120 }}>狀態</TableCell><TableCell sx={{ width: 220 }}>範圍</TableCell><TableCell sx={{ width: 120 }}>模型</TableCell><TableCell sx={{ width: 110 }} align="right">Tokens</TableCell></TableRow></TableHead>
            <TableBody>
              {agentRows.map((a) => (
                <TableRow key={a.key} sx={{ '&:last-child td': { borderBottom: 0 } }}>
                  <TableCell><Typography fontSize={14} fontWeight={600}>{a.label}</Typography><Typography fontSize={12} color="text.secondary">{a.desc}</Typography></TableCell>
                  <TableCell><AgentStatus status={a.status} />{a.rs.find((r) => r.error) && <Typography fontSize={12} color="error.main">{a.rs.find((r) => r.error).error}</Typography>}
                    {!a.rs.some((r) => r.error) && a.rs.find((r) => r.status === 'skipped' && r.note) && <Tooltip title={a.rs.filter((r) => r.status === 'skipped' && r.note).map((r) => `${r.siteId ? `${siteName(r.siteId)}：` : ''}${r.note}`).join('\n')}><Typography fontSize={12} color="warning.dark" sx={{ cursor: 'help' }}>{a.rs.filter((r) => r.status === 'skipped').length} 項略過</Typography></Tooltip>}</TableCell>
                  <TableCell>
                    {a.scope === 'site'
                      ? <Stack direction="row" gap={0.5} flexWrap="wrap">{(a.rs.length ? a.rs : p.sites.map((s) => ({ siteId: s.id, status: a.status }))).map((r) => (
                        <Tooltip key={r.siteId} title={`${siteName(r.siteId)}：${r.status === 'done' ? '完成' : r.status}`}><Chip size="small" label={siteName(r.siteId)} variant="outlined"
                          sx={{ height: 20, fontSize: 11, maxWidth: 100, borderColor: r.status === 'done' ? '#a7f3d0' : r.status === 'failed' ? '#fecaca' : 'divider', color: r.status === 'done' ? '#047857' : 'text.secondary' }} /></Tooltip>))}</Stack>
                      : <Typography fontSize={13} color="text.secondary">全部網站</Typography>}
                  </TableCell>
                  <TableCell><Typography fontSize={12.5} color="text.secondary" sx={{ fontFamily: 'ui-monospace, monospace' }}>{a.rs[0]?.model || '—'}</Typography></TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', fontSize: 13 }}>{a.tokens ? a.tokens.toLocaleString() : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      {/* 手機：分析範圍預設收合（設定值不常需要看），點「展開」才顯示 */}
      <Section title="分析範圍" extra={isMobile && <Button size="small" onClick={() => setScopeOpen(!scopeOpen)} aria-expanded={scopeOpen} sx={{ minHeight: 36 }}>{scopeOpen ? '收合' : '展開'}</Button>}>
        {(!isMobile || scopeOpen) && <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '96px 1fr', sm: '120px 1fr' }, rowGap: 1.25, columnGap: 2, p: 2 }}>
          {[
            ['分析模式', p.settings.mode === 'market' ? '市場研究（不比較我方）' : '比較我方與競品'],
            ['分析任務', (p.settings.tasks || []).map((k) => TASK[k]?.label).filter(Boolean).join('、') || '—'],
            ['頁數上限', `每個網站 ${p.settings.maxPages} 頁`],
            ['探索深度', `${p.settings.maxDepth} 層`],
            ['截圖裝置', p.settings.devices.map((d) => (d === 'desktop' ? 'Desktop' : 'Mobile')).join('、')],
            ['分析重點', FOCUS.filter((f) => p.settings.focus.includes(f.key)).map((f) => f.label).join('、')],
            ['排除路徑', p.settings.exclude?.trim() ? p.settings.exclude.split('\n').filter(Boolean).join('、') : '無'],
            ...(config?.canBudget ? [['預算上限', fmtUsd(p.settings.budgetUsd)]] : []),
          ].map(([k, v]) => [<Typography key={k} fontSize={13} color="text.disabled">{k}</Typography>, <Typography key={`${k}v`} fontSize={13.5}>{v}</Typography>])}
        </Box>}
      </Section>
    </Stack>
  );
}
