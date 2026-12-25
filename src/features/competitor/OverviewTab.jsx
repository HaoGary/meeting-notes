// 專案總覽：流程進度、網站擷取卡片、Agent 執行狀態、分析範圍
import { useState } from 'react';
import { Alert, Box, Button, Chip, Paper, Stack, Step, StepLabel, Stepper, Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Typography } from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import CancelRounded from '@mui/icons-material/CancelRounded';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { useDevice } from '../../hooks/useDevice';
import { AGENTS, AGENT_STATUS, FOCUS, TASK, coverageOf, displaySiteStatus, fmtUsd, hasSitePages, manualPagesOf, shortPath } from './constants';
import { AgentStatus, Progress, SiteLabel, SiteStatus } from './common';
import { DOC_TYPE, DocContext, useDoc } from './doc';
import IndustryField from './IndustryField';
import { Tag } from './ui';

// 10 步驟對應：設定（1-3）→ 擷取（4-5）→ AI 分析（6-7）→ 比較（8）→ 報告（9-10）
const FLOW = ['建立專案', '網站探索', 'AI Agent 分析', '競品比較', '產生報告'];
function flowStep(p, hasReport) {
  if (hasReport) return 5;
  if (p.status === 'analyzing') return 2;
  if (['crawled', 'partial', 'completed'].includes(p.status)) return 2;
  if (p.status === 'crawling') return 1;
  return 1;
}

// open／onToggle（選填）：標題列變成可收合按鈕（右側箭頭），收合時不顯示內容；目前只有手機版總覽使用
// 沿用單站分析快取的執行紀錄（Worker 記在 note）：標「沿用」，滑過顯示來源
const CachedChip = ({ rs }) => {
  const list = (rs || []).filter((r) => /^沿用快取/.test(r.note || ''));
  if (!list.length) return null;
  return <Tooltip title={list.map((r) => r.note).join('\n')}><Tag tone="brand" label={list.length > 1 ? `沿用 ${list.length}` : '沿用'} data-testid="ca-agent-cached" /></Tooltip>;
};

export const Section = ({ title, extra, children, sx, open, onToggle }) => {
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
      {title && onToggle && (
        <Stack component="button" type="button" className="ca-section-head" onClick={onToggle} aria-expanded={!!open} direction="row" alignItems="center" gap={1}
          sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer', px: 2, py: 1.5, minHeight: 52, display: 'flex', borderBottom: open && children ? 1 : 0, borderColor: 'divider', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
          <Typography fontWeight={700} fontSize={15} flex={1} minWidth={0}>{title}</Typography>{extra}
          <ExpandMore sx={{ color: 'text.secondary', transition: 'transform .2s', transform: open ? 'rotate(180deg)' : 'none' }} />
        </Stack>
      )}
      {title && !onToggle && <Stack className="ca-section-head" direction="row" alignItems="center" gap={1} flexWrap="wrap" sx={{ px: 2, py: 1.5, borderBottom: children ? 1 : 0, borderColor: 'divider' }}><Typography fontWeight={700} fontSize={15} flex={1} minWidth={0}>{title}</Typography>{extra}</Stack>}
      {(!onToggle || open) && children}
    </Paper>
  );
};

export default function OverviewTab({ project: p, config, hasReport, pages, onAddKeyPages, onManual, api }) {
  const { isMobile } = useDevice();
  // 手機：各區塊可收合（設計稿 M38）；分析範圍預設收合，其餘預設展開。桌機不收合
  const [open, setOpen] = useState({ sites: true, coverage: true, agents: true, scope: false });
  const fold = (k) => (isMobile ? { open: open[k], onToggle: () => setOpen((o) => ({ ...o, [k]: !o[k] })) } : {});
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
        <Alert severity="info" sx={{ '& .MuiAlert-message': { fontSize: 13.5 } }}>
          等待開始執行{config?.worker?.online ? '' : '（Worker 尚未上線）'}
        </Alert>
      )}
      {p.analysisJob?.status === 'failed' && p.status !== 'analyzing' && p.analysisJob.runNo === p.runNo && (
        <Alert severity="error" sx={{ '& .MuiAlert-message': { fontSize: 13.5 } }}>分析失敗：{p.analysisJob.error || '原因不明'}</Alert>
      )}
      {p.analysisJob?.status === 'cancelled' && p.status !== 'analyzing' && p.analysisJob.runNo === p.runNo && (
        <Alert severity="info" sx={{ '& .MuiAlert-message': { fontSize: 13.5 } }}>分析已取消，已完成的結果仍可查看。</Alert>
      )}
      <Section>
        <Box sx={{ px: { xs: 1.5, sm: 2 }, py: { xs: 1.5, sm: 2.5 }, overflowX: 'auto' }}>
          {/* 手機：精簡進度列（5 段色條＋目前步驟），不需左右滑動 */}
          {isMobile ? (
            <Box data-testid="ca-mobile-flow">
              <Stack direction="row" gap={0.5} aria-hidden>
                {FLOW.map((l, i) => <Box key={l} sx={{ flex: 1, height: 6, borderRadius: 3, bgcolor: i < step || step >= FLOW.length ? 'primary.main' : i === step ? '#a5b4fc' : '#e5e7eb' }} />)}
              </Stack>
              <Typography fontSize={13.5} mt={1} color="text.secondary">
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

      <Section title="網站擷取" {...fold('sites')}>
        {/* 手機：網站之間以分隔線區隔（不再各自加外框） */}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: `repeat(${Math.min(p.sites.length, 3)}, 1fr)` }, gap: { xs: 0, sm: 1.5 }, p: 1.5 }}>
          {p.sites.map((s) => {
            // 爬蟲失敗但已補上手動／瀏覽器擷取的頁面：狀態改為「已補資料」、不用紅框，錯誤原因改為灰色小字
            const manual = manualPagesOf(s, pages); const status = displaySiteStatus(s.status, manual); const failed = status === 'failed';
            return (
            <Paper key={s.id} data-testid={`site-card-${s.id}`} variant="outlined" sx={isMobile
              ? { p: 0, py: 1.5, border: 0, borderRadius: 0, borderBottom: 1, borderColor: 'divider', '&:first-of-type': { pt: 0 }, '&:last-of-type': { borderBottom: 0, pb: 0 } }
              : { p: 1.75, borderRadius: 1.5, borderColor: failed ? '#fecaca' : 'divider' }}>
              <Stack direction="row" alignItems="flex-start" gap={1}><Box flex={1} minWidth={0}><SiteLabel site={s} /></Box><SiteStatus status={status} /></Stack>
              <Box mt={{ xs: 0.75, sm: 1.5 }}>
                {s.status === 'crawling' || s.status === 'queued' ? <Progress done={s.pagesDone} found={s.pagesFound} failed={s.pagesFailed} />
                  : isMobile ? (
                    // 手機：頁數改為一行文字，減少高度
                    <Typography fontSize={12.5} color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      已擷取 <b>{s.pagesDone}</b>{manual > 0 && <>・手動 <b>{manual}</b></>}・失敗 <Box component="b" sx={{ color: s.pagesFailed ? 'warning.dark' : 'inherit' }}>{s.pagesFailed}</Box>・發現 {s.pagesFound}
                    </Typography>
                  ) : (
                    <Stack direction="row" gap={2}>
                      {[['已擷取', s.pagesDone, 'text.primary'], ...(manual > 0 ? [['手動', manual, 'text.primary']] : []), ['失敗', s.pagesFailed, s.pagesFailed ? 'warning.dark' : 'text.disabled'], ['發現', s.pagesFound, 'text.secondary']].map(([k, n, c]) => (
                        <Box key={k}><Typography fontSize={22} fontWeight={700} color={c} lineHeight={1.2}>{n}</Typography><Typography fontSize={12.5} color="text.disabled">{k}</Typography></Box>
                      ))}
                    </Stack>
                  )}
              </Box>
              {s.error && <Typography fontSize={12.5} color={failed ? 'error.main' : 'text.secondary'} mt={1}>{s.error}</Typography>}
            </Paper>
            );
          })}
        </Box>
      </Section>

      {/* 覆蓋率檢查：依分析任務確認各網站是否擷取到需要的頁面類型；缺少時可補上關鍵頁面（只擷取這幾頁） */}
      {p.sites.some((s) => hasSitePages(s) && !['queued', 'crawling'].includes(s.status)) && (
        <Section title="頁面覆蓋率" {...fold('coverage')}>
          <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, px: { xs: 1.5, sm: 0 } }}>
            {p.sites.filter((s) => hasSitePages(s) && !['queued', 'crawling'].includes(s.status)).map((s) => {
              const cov = coverageOf(s, p.settings.tasks);
              const missing = cov.filter((c) => !c.ok);
              // 手動上傳的張數（依任務需要的頁面類型）
              const manualOf = (key) => (pages || []).filter((x) => x.siteId === s.id && x.source === 'manual' && TASK[key].cats.includes(x.category)).length;
              return (
                <Box component="li" key={s.id} data-testid={`coverage-${s.id}`} sx={{ px: { xs: 0, sm: 2 }, py: 1.5, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                  <Stack direction={{ xs: 'column', md: 'row' }} gap={{ xs: 1, md: 2 }} alignItems={{ md: 'center' }}>
                    <Box sx={{ width: { md: 200 }, flex: 'none', minWidth: 0 }}>
                      {/* 覆蓋率不顯示網域；手機只顯示名稱（不加圖示），減少寬度 */}
                      {isMobile ? (
                        <Box minWidth={0}>
                          <Stack direction="row" alignItems="center" gap={0.75}><Typography fontSize={14.5} fontWeight={600} noWrap>{s.name}</Typography>{s.isOwn && <Tag tone="brand" label="我方" />}</Stack>
                        </Box>
                      ) : <SiteLabel site={s} hideHost />}
                    </Box>
                    <Stack direction="row" gap={{ xs: 0.75, md: 0.75 }} rowGap={{ xs: 0.75 }} flexWrap="wrap" flex={1}>
                      {cov.map((c) => (
                        <Chip key={c.key} size="small" variant="outlined" icon={c.ok ? <CheckCircleRounded sx={{ color: '#059669 !important' }} /> : <CancelRounded sx={{ color: '#d97706 !important' }} />}
                          label={c.ok ? `${c.label}（${[c.count - manualOf(c.key) > 0 && `${c.count - manualOf(c.key)} 頁`, manualOf(c.key) > 0 && `手動 ${manualOf(c.key)} 張`].filter(Boolean).join('・')}）` : `${c.label}：缺少${c.need}`}
                          // 桌機、手機統一：實心淺色標籤（已涵蓋淺綠、缺少淺黃）
                          // 同一組實心圓形圖示（已涵蓋 ✓、缺少 ✕），大小一致；淺色底＋同色系文字
                          sx={{ height: 26, borderRadius: 13, fontSize: { xs: 12, sm: 12.5 }, fontWeight: 600, border: '1px solid', borderColor: c.ok ? '#a7f3d0' : '#fde68a', bgcolor: c.ok ? '#ecfdf5' : '#fffbeb', color: c.ok ? '#065f46' : '#92400e',
                            '& .MuiChip-label': { pl: 0.5, pr: 1 }, '& .MuiChip-icon': { fontSize: '16px !important', ml: 0.625, mr: 0 } }} />
                      ))}
                    </Stack>
                    {(onAddKeyPages || (onManual && missing.length > 0)) && (
                      // 桌機、手機統一：「關鍵頁面」實心、「手動上傳」外框；手機兩欄等寬，桌機靠右
                      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'auto auto' }, gap: 1, flex: 'none', alignSelf: { md: 'center' } }}>
                        {onAddKeyPages && <Button variant="contained" disableElevation onClick={() => onAddKeyPages(s)} sx={{ minHeight: { xs: 40, md: 36 } }}>關鍵頁面</Button>}
                        {onManual && missing.length > 0 && <Button variant="outlined" onClick={() => onManual(s)} sx={{ minHeight: { xs: 40, md: 36 } }}>手動上傳</Button>}
                      </Box>
                    )}
                  </Stack>
                  {s.keyPages?.length > 0 && (
                    <Typography fontSize={12.5} color="text.secondary" mt={0.75} sx={{ overflowWrap: 'anywhere' }}>關鍵頁面：{s.keyPages.map((u) => { try { return shortPath(new URL(u).pathname + new URL(u).search, 40); } catch { return u; } }).join('、')}</Typography>
                  )}
                </Box>
              );
            })}
          </Box>
        </Section>
      )}

      {/* 費用不在此頁顯示（統一在「平台費用管理」查看） */}
      <Section title="AI Agent 執行狀態" {...fold('agents')}>
        {!aiOn && !p.demo && (
          <Box sx={{ px: 2, py: 1.25, bgcolor: '#fffbeb', borderBottom: 1, borderColor: '#fde68a' }}>
            <Typography fontSize={13.5} color="warning.dark">AI 分析尚未啟用：{config?.ai.reason || '尚未設定 OpenAI API Key。'}不會產生任何分析結果。</Typography>
          </Box>
        )}
        {isMobile ? (
          <Box component="ul" sx={{ listStyle: 'none', m: 0, px: 1.5, py: 0 }}>
            {agentRows.map((a) => (
              <Box component="li" key={a.key} sx={{ py: 1.25, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                {/* 手機：不顯示 Agent 說明，只留名稱、狀態與完成數（減少高度） */}
                <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}><Typography fontSize={14.5} fontWeight={600} noWrap>{a.label}</Typography><Stack direction="row" gap={0.5}><CachedChip rs={a.rs} /><AgentStatus status={a.status} /></Stack></Stack>
                {a.rs.find((r) => r.error || (r.status === 'skipped' && r.note)) && <Typography fontSize={12.5} color={a.rs.some((r) => r.error) ? 'error.main' : 'warning.dark'} mt={0.25}>{(a.rs.find((r) => r.error) || a.rs.find((r) => r.note)).error || a.rs.find((r) => r.note).note}</Typography>}
                {a.rs.length > 0 && <Typography fontSize={12.5} color="text.disabled">{a.done}/{a.rs.length} 完成・{a.tokens.toLocaleString()} tokens</Typography>}
              </Box>
            ))}
          </Box>
        ) : (
          <Table size="small" sx={{ '& th': tableHeadCellSx, '& td': { py: 1.25 } }}>
            <TableHead><TableRow><TableCell>Agent</TableCell><TableCell sx={{ width: 120 }}>狀態</TableCell><TableCell sx={{ width: 220 }}>範圍</TableCell><TableCell sx={{ width: 120 }}>模型</TableCell><TableCell sx={{ width: 110 }} align="right">Tokens</TableCell></TableRow></TableHead>
            <TableBody>
              {agentRows.map((a) => (
                <TableRow key={a.key} sx={{ '&:last-child td': { borderBottom: 0 } }}>
                  <TableCell><Typography fontSize={14.5} fontWeight={600}>{a.label}</Typography><Typography fontSize={12.5} color="text.secondary">{a.desc}</Typography></TableCell>
                  <TableCell><Stack direction="row" gap={0.5} alignItems="center" flexWrap="wrap"><AgentStatus status={a.status} /><CachedChip rs={a.rs} /></Stack>{a.rs.find((r) => r.error) && <Typography fontSize={12.5} color="error.main">{a.rs.find((r) => r.error).error}</Typography>}
                    {!a.rs.some((r) => r.error) && a.rs.find((r) => r.status === 'skipped' && r.note) && <Tooltip title={a.rs.filter((r) => r.status === 'skipped' && r.note).map((r) => `${r.siteId ? `${siteName(r.siteId)}：` : ''}${r.note}`).join('\n')}><Typography fontSize={12.5} color="warning.dark" sx={{ cursor: 'help' }}>{a.rs.filter((r) => r.status === 'skipped').length} 項略過</Typography></Tooltip>}</TableCell>
                  <TableCell>
                    {a.scope === 'site'
                      ? <Stack direction="row" gap={0.5} flexWrap="wrap">{(a.rs.length ? a.rs : p.sites.map((s) => ({ siteId: s.id, status: a.status }))).map((r) => (
                        <Tooltip key={r.siteId} title={`${siteName(r.siteId)}：${AGENT_STATUS[r.status]?.label || r.status}`}><Chip size="small" label={siteName(r.siteId)} variant="outlined"
                          sx={{ height: 20, fontSize: 11.5, maxWidth: 100, borderColor: r.status === 'done' ? '#a7f3d0' : r.status === 'failed' ? '#fecaca' : 'divider', color: r.status === 'done' ? '#047857' : 'text.secondary' }} /></Tooltip>))}</Stack>
                      : <Typography fontSize={13.5} color="text.secondary">全部網站</Typography>}
                  </TableCell>
                  <TableCell><Typography fontSize={12.5} color="text.secondary" sx={{ fontFamily: 'ui-monospace, monospace' }}>{a.rs[0]?.model || '—'}</Typography></TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', fontSize: 13.5 }}>{a.tokens ? a.tokens.toLocaleString() : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      {/* 手機：分析範圍預設收合（設定值不常需要看），點標題列才展開 */}
      <Section title="分析範圍" {...fold('scope')}>
        {<Box sx={{ display: 'grid', gridTemplateColumns: { xs: '96px 1fr', sm: '120px 1fr' }, rowGap: 1.25, columnGap: 2, p: 2 }}>
          {[
            // 產業（市場數據）：網站統編查到的登記行業或 AI 推薦，使用者確認後才用於市場數據
            ...(api?.industries ? [['產業', <IndustryField key="ind" api={api} project={p} busy={['crawling', 'analyzing'].includes(p.status)} />]] : []),
            ['分析模式', p.settings.mode === 'market' ? '市場研究（不比較我方）' : '比較我方與競品'],
            ['分析任務', (p.settings.tasks || []).map((k) => TASK[k]?.label).filter(Boolean).join('、') || '—'],
            ['頁數上限', `每個網站 ${p.settings.maxPages} 頁`],
            ['探索深度', `${p.settings.maxDepth} 層`],
            ['截圖裝置', p.settings.devices.map((d) => (d === 'desktop' ? 'Desktop' : 'Mobile')).join('、')],
            ['分析重點', FOCUS.filter((f) => p.settings.focus.includes(f.key)).map((f) => f.label).join('、')],
            ['排除路徑', p.settings.exclude?.trim() ? p.settings.exclude.split('\n').filter(Boolean).join('、') : '無'],
            ...(config?.canBudget ? [['預算上限', fmtUsd(p.settings.budgetUsd)]] : []),
          ].map(([k, v]) => [<Typography key={k} fontSize={13.5} color="text.disabled" sx={typeof v === 'string' ? undefined : { pt: 0.5 }}>{k}</Typography>, typeof v === 'string' ? <Typography key={`${k}v`} fontSize={13.5}>{v}</Typography> : <Box key={`${k}v`} minWidth={0}>{v}</Box>])}
        </Box>}
      </Section>
    </Stack>
  );
}
