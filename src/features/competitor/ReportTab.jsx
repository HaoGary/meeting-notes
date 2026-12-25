// 報告：完整分析報告預覽、列印、歷史紀錄
// （PDF 匯出已停用：按鈕、API 與 Worker 的 PDF 產生程式都已移除；報告請用「匯出到 Notion」或瀏覽器列印）
import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, GlobalStyles, ListItemIcon, ListItemText, Menu, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import PrintOutlined from '@mui/icons-material/PrintOutlined';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import IosShareOutlined from '@mui/icons-material/IosShareOutlined';
import ContentCopyOutlined from '@mui/icons-material/ContentCopyOutlined';
import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { AppDialog, useToast } from '../../components/common/ui';
import { appendixChapters, chapterLabel, hostOf, isMarketMode, reportChapters } from './constants';
import { Section } from './OverviewTab';
import ResultsTab, { SwotBlock } from './ResultsTab';
import { PositioningReport } from './PositioningSection';
import { buildSwot, hasSwotItems } from './swot';
import { FlowPlanView, isFlowplan } from './FlowPlan';
import MarketInsight from './MarketInsight';
import { DOC_TABLE_SX, DOC_TYPE, DocContext } from './doc';
import { buildReportBlocks, copyReport, downloadMarkdown } from './reportMarkdown';
import ReportDigest, { usableDigest } from './ReportDigest';
import { useEvidence } from './ResultTabs';
import { Tag } from './ui';

// 報告列印版面：A4 橫式；只印報告本身（其他畫面不佔版面、不產生空白頁）；
// 解除外框固定高度與捲動區，內容才不會只印出可視範圍；寬表格改為填滿頁寬（網站多時由 ResultsTab 分組成多張表）
const PRINT_CSS = {
  '@page': { size: 'A4 landscape', margin: '12mm 12mm 14mm',
    '@bottom-left': { content: '"Meeting Notes・競品分析報告"', fontSize: '8pt', color: '#9ca3af', fontFamily: 'Inter, "Noto Sans TC", sans-serif' },
    '@bottom-right': { content: '"第 " counter(page) " / " counter(pages) " 頁"', fontSize: '8pt', color: '#9ca3af', fontFamily: 'Inter, "Noto Sans TC", sans-serif' } },
  '@media print': {
    'html, body': { background: '#fff !important' },
    'body > *:not(#root)': { display: 'none !important' },
    // 報告所在的外層：解除 100vh、overflow 與固定定位，讓內容依頁數延伸
    '#root, #root *:has(#ca-report)': { height: 'auto !important', minHeight: '0 !important', maxHeight: 'none !important', overflow: 'visible !important',
      position: 'static !important', display: 'block !important', margin: '0 !important', padding: '0 !important', width: 'auto !important', maxWidth: 'none !important', transform: 'none !important' },
    '#root *:not(:has(#ca-report)):not(#ca-report):not(#ca-report *)': { display: 'none !important' },
    '#ca-report': { border: 'none !important', borderRadius: '0 !important', padding: '0 !important', maxWidth: 'none !important', boxShadow: 'none !important',
      fontSize: '10pt', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' },
    '#ca-report .ca-section': { overflow: 'visible !important', breakInside: 'auto' },
    '#ca-report .ca-section-head': { breakAfter: 'avoid', pageBreakAfter: 'avoid', paddingTop: '6px !important', paddingBottom: '6px !important' },
    '#ca-report .ca-print-caption': { breakAfter: 'avoid' },
    '#ca-report .MuiTableContainer-root': { overflow: 'visible !important' },
    '#ca-report table': { minWidth: '0 !important', width: '100% !important', tableLayout: 'fixed' },
    '#ca-report th, #ca-report td': { position: 'static !important', minWidth: '0 !important', fontSize: '9pt !important', lineHeight: 1.5, padding: '5px 7px !important', overflowWrap: 'anywhere' },
    '#ca-report thead th:first-of-type': { width: '30mm !important' },
    '#ca-report td .MuiTypography-root, #ca-report th .MuiTypography-root': { fontSize: 'inherit !important' },
    '#ca-report thead': { display: 'table-header-group' },
    '#ca-report tr': { breakInside: 'avoid', pageBreakInside: 'avoid' },
    '#ca-report tr.ca-keep-next': { breakAfter: 'avoid', pageBreakAfter: 'avoid' },
    // 文件式排版：標題不與內容分頁、手機版卡片的每一列不跨頁、流程圖不跨頁（圖片在畫布內完整縮放）
    '#ca-report h1, #ca-report h2, #ca-report h3, #ca-report h4': { breakAfter: 'avoid', pageBreakAfter: 'avoid' },
    '#ca-report [data-testid^="ca-mobile"] .MuiStack-root > div, #ca-report li': { breakInside: 'avoid', pageBreakInside: 'avoid' },
    '#ca-report .ca-flow-canvas, #ca-report figure, #ca-report img': { breakInside: 'avoid', pageBreakInside: 'avoid' },
  },
};

const fmt = (t) => new Date(t).toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

export default function ReportTab({ api, project: p, results: current, pages, threats: latestThreats = null, onGoThreats }) {
  const toast = useToast();
  const [history, setHistory] = useState(null);
  const [view, setView] = useState(null); // 檢視過去某次分析的報告（null＝目前）
  const [loadingRun, setLoadingRun] = useState(null);
  const loadHistory = () => api.competitor.history(p.id).then((h) => { setHistory(h); return h; }).catch(() => { setHistory([]); return []; });
  useEffect(() => { loadHistory(); setView(null); }, [api, p.id, p.runNo]); // eslint-disable-line react-hooks/exhaustive-deps
  // 快速切換歷史紀錄時，只套用最後一次點選的結果（較晚回來的舊請求不覆蓋畫面）
  const pick = useRef(null);
  const openRun = async (runNo) => {
    pick.current = runNo;
    if (runNo === current.report?.runNo) { setView(null); setLoadingRun(null); return; }
    setLoadingRun(runNo);
    try {
      const res = await api.competitor.results(p.id, { runNo });
      if (pick.current === runNo) setView({ ...res.agents, digest: res.agents?.report, report: res.report });
    } catch (e) { if (pick.current === runNo) toast(e.message, 'error'); } finally { if (pick.current === runNo) setLoadingRun(null); }
  };
  const [historyOpen, setHistoryOpen] = useState(false);
  // 匯出到 Notion：複製（HTML＋Markdown，貼上時保留表格）或下載 .md（Notion「匯入 → Markdown」）
  const [exportEl, setExportEl] = useState(null);
  const doCopy = async () => {
    setExportEl(null);
    try { await copyReport(buildReportBlocks({ project: p, results, threats, digest })); toast('已複製報告，可直接貼到 Notion 頁面'); } catch { toast('無法複製，請改用「下載 Markdown」', 'error'); }
  };
  const doDownload = () => { setExportEl(null); downloadMarkdown(buildReportBlocks({ project: p, results, threats, digest }), `${p.name}-第${results.report?.runNo || ''}次分析`); };
  const choose = async (runNo) => { await openRun(runNo); setHistoryOpen(false); };
  const results = view || current;
  const threats = view ? null : latestThreats; // 威脅只有最新一期：檢視過去的報告時不對應
  const r = results.report;
  // 章節與編號：與分析結果頁、匯出到 Notion 相同（reportChapters）
  const chapters = reportChapters({ project: p, results });
  // 綜合報告（報告 Agent）：有結果時以二次分析的報告為主，原本的分析明細移到附錄；舊的分析沿用原版面
  const digest = usableDigest(results.digest?.project) ? results.digest.project : null;
  const ev = useEvidence(pages, p.sites);
  // 附錄（分析明細）：綜合報告之後列出各章完整內容（完整改善建議、功能差異、SWOT、品牌定位、功能流程、市場數據）
  const swot = !isMarketMode(p) ? buildSwot({ project: p, results, threats }) : null;
  const apx = appendixChapters({ project: p, results, swot: hasSwotItems(swot) });
  const apxLabel = (k) => chapterLabel(apx, k);
  const appendix = digest && apx.length > 0 ? (
    <DocContext.Provider value={{ level: 2 }}>
      <Box data-testid="ca-report-appendix" sx={{ ...DOC_TABLE_SX }}>
        {apxLabel('diff') && <ResultsTab project={p} results={results} pages={pages} report threats={threats} sections={['diff']} labels={{ diff: apxLabel('diff') }} />}
        {apxLabel('swot') && <Section title={apxLabel('swot')}><Box sx={{ p: 2 }}><SwotBlock swot={swot} heading={false} /></Box></Section>}
        {apxLabel('positioning') && <PositioningReport data={results.positioning.project} title={apxLabel('positioning')} market={isMarketMode(p)} />}
        {apxLabel('flowplan') && isFlowplan(results.function?.project) && <Box data-testid="ca-report-flowplan"><Section title={apxLabel('flowplan')}><FlowPlanView project={p} plan={results.function.project} pages={pages} /></Section></Box>}
        {apxLabel('market') && <Box data-testid="ca-report-market"><MarketInsight insight={results.market.project} codes={results.market.project.industryCodes} title={apxLabel('market')} report actions={results.optimize?.project?.items} market={isMarketMode(p)} /></Box>}
      </Box>
    </DocContext.Provider>
  ) : null;
  return (
    <Stack gap={1.5}>
      {/* 列印時只輸出報告內容（版面見 PRINT_CSS） */}
      <GlobalStyles styles={PRINT_CSS} />
      {view && (
        <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => setView(null)}>回到最新</Button>} sx={{ '& .MuiAlert-message': { fontSize: 13.5 } }}>
          第 {r.runNo} 次分析的報告（舊版）
        </Alert>
      )}
      <Stack direction="row" gap={1} justifyContent="flex-end" flexWrap="wrap" sx={{ maxWidth: 1080, width: '100%', mx: 'auto' }}>
        <Button variant="outlined" startIcon={<HistoryOutlined />} onClick={() => { setHistoryOpen(true); loadHistory(); }}>歷史紀錄</Button>
        <Button variant="outlined" startIcon={<IosShareOutlined />} onClick={(e) => setExportEl(e.currentTarget)} aria-haspopup="menu" aria-expanded={!!exportEl} data-testid="ca-export-notion">匯出到 Notion</Button>
        <Menu anchorEl={exportEl} open={!!exportEl} onClose={() => setExportEl(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
          <MenuItem onClick={doCopy} data-testid="ca-export-copy"><ListItemIcon><ContentCopyOutlined fontSize="small" /></ListItemIcon><ListItemText primary="複製，貼到 Notion" /></MenuItem>
          <MenuItem onClick={doDownload} data-testid="ca-export-md"><ListItemIcon><FileDownloadOutlined fontSize="small" /></ListItemIcon><ListItemText primary="下載 Markdown（.md）" /></MenuItem>
        </Menu>
        <Button variant="outlined" startIcon={<PrintOutlined />} onClick={() => window.print()}>列印</Button>
      </Stack>
      {digest ? (
        <ReportDigest digest={digest} project={p} ev={ev} createdAt={r?.createdAt} onGoThreats={view ? null : onGoThreats} appendix={appendix} />
      ) : (
      <Box component="article" id="ca-report" aria-label={`${p.name} 分析報告`}
        sx={{ bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: { xs: 0, sm: 1 }, borderLeftWidth: { xs: 0, sm: 1 }, borderRightWidth: { xs: 0, sm: 1 }, mx: { xs: -1.5, sm: 'auto' }, width: { xs: 'auto', sm: '100%' }, maxWidth: 1080, boxSizing: 'border-box',
          // 左右間距隨裝置寬度變化（16–64px）
          px: 'clamp(16px, 5vw, 64px)', py: 'clamp(24px, 5vw, 48px)', '& p, & li': { lineHeight: 1.7 },
          // 表格樣式與分析結果頁共用（DOC_TABLE_SX）
          ...DOC_TABLE_SX,
        }}>
        <Box component="header">
          {p.demo && <Typography fontSize={12.5} color="text.disabled" mb={0.5}>示範資料</Typography>}
          <Typography component="h1" sx={DOC_TYPE.h1}>{p.name}</Typography>
          <Typography fontSize={13.5} color="text.secondary" mt={1}>產出時間 {fmt(r.createdAt)}・{p.sites.length} 個{p.settings?.mode === 'shots' ? '比較對象（截圖分析）' : '網站'}</Typography>
          {p.settings?.mode === 'shots' && p.settings.brief && <Typography fontSize={14.5} mt={1.5} sx={{ whiteSpace: 'pre-wrap' }}><b>分析需求：</b>{p.settings.brief}</Typography>}
          <Typography fontSize={13.5} color="text.secondary" mt={0.75}>
            {p.sites.map((s, i) => <span key={s.id}>{i > 0 && '、'}<Box component="span" sx={{ color: 'text.primary', fontWeight: s.isOwn ? 700 : 400 }}>{s.name}{s.isOwn && !s.name.includes('我方') ? '（我方）' : ''}</Box>{!/^shots:/.test(s.url || '') && <Box component="span">（{hostOf(s.url)}）</Box>}</span>)}
          </Typography>
        </Box>
        <DocContext.Provider value={{ level: 2 }}>
          <Box mt={{ xs: 1, sm: 2 }}>
            <ResultsTab project={p} results={results} pages={pages} report threats={threats} />
            {chapterLabel(chapters, 'flowplan') && isFlowplan(results.function?.project) && (
              <Box data-testid="ca-report-flowplan">
                <Section title={chapterLabel(chapters, 'flowplan')}><FlowPlanView project={p} plan={results.function.project} pages={pages} /></Section>
              </Box>
            )}
            {chapterLabel(chapters, 'positioning') && <PositioningReport data={results.positioning.project} title={chapterLabel(chapters, 'positioning')} market={isMarketMode(p)} />}
            {chapterLabel(chapters, 'market') && (
              <Box data-testid="ca-report-market">
                <MarketInsight insight={results.market.project} codes={results.market.project.industryCodes} title={chapterLabel(chapters, 'market')} report actions={results.optimize?.project?.items} market={isMarketMode(p)} />
              </Box>
            )}
          </Box>
        </DocContext.Provider>
      </Box>
      )}

      {/* 歷史紀錄：點選後開啟對應的報告並關閉彈窗 */}
      <AppDialog open={historyOpen} title="歷史紀錄" onClose={() => setHistoryOpen(false)} maxWidth="sm">
        <Table size="small" sx={{ '& th': tableHeadCellSx, bgcolor: 'background.paper', border: 1, borderColor: 'divider' }} data-testid="ca-history">
          <TableHead><TableRow><TableCell>分析</TableCell><TableCell>產出時間</TableCell><TableCell align="right">網站</TableCell><TableCell align="right">發現</TableCell></TableRow></TableHead>
          <TableBody>
            {(history || []).map((h) => (
              <TableRow key={h.runNo} hover selected={h.runNo === r.runNo} onClick={() => choose(h.runNo)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') choose(h.runNo); }} sx={{ cursor: 'pointer', '&:last-child td': { borderBottom: 0 } }}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{loadingRun === h.runNo && <CircularProgress size={12} sx={{ mr: 1 }} />}第 {h.runNo} 次{h.runNo === p.runNo && <Tag tone="brand" label="最新" sx={{ ml: 1 }} />}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmt(h.createdAt)}</TableCell><TableCell align="right">{h.sites}</TableCell><TableCell align="right">{h.findings}</TableCell>
              </TableRow>
            ))}
            {!history && <TableRow><TableCell colSpan={4} sx={{ textAlign: 'center', py: 3 }}><CircularProgress size={18} /></TableCell></TableRow>}
            {history && !history.length && <TableRow><TableCell colSpan={4} sx={{ textAlign: 'center', color: 'text.disabled', py: 3 }}>還沒有報告</TableCell></TableRow>}
          </TableBody>
        </Table>
      </AppDialog>
    </Stack>
  );
}
