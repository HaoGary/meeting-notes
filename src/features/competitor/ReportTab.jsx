// 報告：完整分析報告預覽、列印、歷史紀錄
// （「匯出／下載 PDF」按鈕已依需求移除；api.competitor.exportPdf 與 Worker 的 PDF 產生程式保留，未刪除）
import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, GlobalStyles, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import PrintOutlined from '@mui/icons-material/PrintOutlined';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { useToast } from '../../components/common/ui';
import { hostOf } from './constants';
import { Section } from './OverviewTab';
import ResultsTab from './ResultsTab';
import { FlowPlanView, isFlowplan } from './FlowPlan';
import { DOC_TYPE, DocContext } from './doc';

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

export default function ReportTab({ api, project: p, results: current, pages }) {
  const toast = useToast();
  const [history, setHistory] = useState(null);
  const [view, setView] = useState(null); // 檢視過去某次分析的報告（null＝目前）
  const [loadingRun, setLoadingRun] = useState(null);
  const loadHistory = () => api.competitor.history(p.id).then((h) => { setHistory(h); return h; }).catch(() => { setHistory([]); return []; });
  useEffect(() => { loadHistory(); setView(null); }, [api, p.id, p.runNo]); // eslint-disable-line react-hooks/exhaustive-deps
  const openRun = async (runNo) => {
    if (runNo === current.report?.runNo) { setView(null); return; }
    setLoadingRun(runNo);
    try { const res = await api.competitor.results(p.id, { runNo }); setView({ ...res.agents, report: res.report }); } catch (e) { toast(e.message, 'error'); } finally { setLoadingRun(null); }
  };
  const results = view || current;
  const r = results.report;
  return (
    <Stack gap={1.5}>
      {/* 列印時只輸出報告內容（版面見 PRINT_CSS） */}
      <GlobalStyles styles={PRINT_CSS} />
      {view && (
        <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => setView(null)}>回到最新</Button>} sx={{ '& .MuiAlert-message': { fontSize: 13 } }}>
          正在檢視第 {r.runNo} 次分析的報告（過去的紀錄）。
        </Alert>
      )}
      <Stack direction="row" gap={1} justifyContent="flex-end" flexWrap="wrap" sx={{ maxWidth: 1080, width: '100%', mx: 'auto' }}>
        <Button variant="outlined" startIcon={<PrintOutlined />} onClick={() => window.print()}>列印</Button>
      </Stack>
      {/* 文件式排版：單一頁面、單欄連續閱讀；標題層級 H1／H2／H3，章節以留白與細分隔線區分 */}
      <Box component="article" id="ca-report" aria-label={`${p.name} 分析報告`}
        sx={{ bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: { xs: 0, sm: 1 }, borderLeftWidth: { xs: 0, sm: 1 }, borderRightWidth: { xs: 0, sm: 1 }, mx: { xs: -1.5, sm: 'auto' }, width: { xs: 'auto', sm: '100%' }, maxWidth: 1080, boxSizing: 'border-box',
          // 左右間距隨裝置寬度變化（16–64px）
          px: 'clamp(16px, 5vw, 64px)', py: 'clamp(24px, 5vw, 48px)', '& p, & li': { lineHeight: 1.8 },
          // 表格（參考 Claude 的呈現）：填滿內容寬度、文字換行；放不下時只有表格區左右滑動，頁面不被撐寬；第一欄固定
          // 簡潔樣式：細橫線分隔、表頭粗體加底線、沒有直線格線與大面積背景色
          '& .MuiTableContainer-root': { overflowX: 'auto', WebkitOverflowScrolling: 'touch', '@media print': { overflowX: 'visible' } },
          '& table': { width: '100%', border: 'none !important', borderCollapse: 'collapse' },
          '& th, & td': { border: 'none !important', borderBottom: (t) => `1px solid ${t.palette.divider} !important`, bgcolor: 'transparent !important', color: 'text.primary', overflowWrap: 'break-word' },
          '& thead th': { borderBottom: '1.5px solid #cbd5e1 !important', fontWeight: '700 !important', textAlign: 'left !important', fontSize: '13.5px !important', py: '10px !important' },
          '& thead tr + tr th': { color: 'text.secondary !important', fontWeight: '600 !important', fontSize: '12.5px !important', borderBottomWidth: '1px !important' },
          '& tbody td:first-of-type': { textAlign: 'left !important', fontWeight: 600 },
          // 固定的第一欄需要不透明底色，左右滑動時才不會與其他欄重疊
          '& tbody td:first-of-type, & thead th:first-of-type': { bgcolor: 'background.paper !important' },
        }}>
        <Box component="header">
          {p.demo && <Typography fontSize={12} color="text.disabled" mb={0.5}>示範資料</Typography>}
          <Typography component="h1" sx={DOC_TYPE.h1}>{p.name}</Typography>
          <Typography fontSize={14} color="text.secondary" mt={1}>產出時間 {fmt(r.createdAt)}・{p.sites.length} 個{p.settings?.mode === 'shots' ? '比較對象（截圖分析）' : '網站'}</Typography>
          {p.settings?.mode === 'shots' && p.settings.brief && <Typography fontSize={14.5} mt={1.5} sx={{ whiteSpace: 'pre-wrap' }}><b>分析需求：</b>{p.settings.brief}</Typography>}
          <Typography fontSize={14} color="text.secondary" mt={0.75}>
            {p.sites.map((s, i) => <span key={s.id}>{i > 0 && '、'}<Box component="span" sx={{ color: 'text.primary', fontWeight: s.isOwn ? 700 : 500 }}>{s.name}{s.isOwn && !s.name.includes('我方') ? '（我方）' : ''}</Box>{!/^shots:/.test(s.url || '') && <Box component="span">（{hostOf(s.url)}）</Box>}</span>)}
          </Typography>
        </Box>
        <DocContext.Provider value={{ level: 2 }}>
          <Box mt={{ xs: 1, sm: 2 }}>
            <ResultsTab project={p} results={results} pages={pages} report />
            {isFlowplan(results.function?.project) && (
              <Box data-testid="ca-report-flowplan">
                <Section title="6. 建議功能與流程"><FlowPlanView project={p} plan={results.function.project} pages={pages} report /></Section>
              </Box>
            )}
          </Box>
        </DocContext.Provider>
      </Box>

      {/* 歷史紀錄：報告以外的操作，放在文件下方 */}
      <Box component="section" sx={{ maxWidth: 1080, width: '100%', mx: 'auto', mt: 1 }}>
        <Typography component="h2" sx={{ ...DOC_TYPE.h4, mb: 1 }}>歷史紀錄</Typography>
        <Table size="small" sx={{ '& th': tableHeadCellSx, bgcolor: 'background.paper', border: 1, borderColor: 'divider' }}>
          <TableHead><TableRow><TableCell>分析</TableCell><TableCell>產出時間</TableCell><TableCell align="right">網站</TableCell><TableCell align="right">發現</TableCell></TableRow></TableHead>
          <TableBody>
            {(history || []).map((h) => (
              <TableRow key={h.runNo} hover selected={h.runNo === r.runNo} onClick={() => openRun(h.runNo)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') openRun(h.runNo); }} sx={{ cursor: 'pointer', '&:last-child td': { borderBottom: 0 } }}>
                <TableCell>{loadingRun === h.runNo && <CircularProgress size={12} sx={{ mr: 1 }} />}第 {h.runNo} 次{h.runNo === p.runNo && <Chip size="small" label="最新" color="primary" sx={{ ml: 1, height: 18, fontSize: 11 }} />}</TableCell>
                <TableCell>{fmt(h.createdAt)}</TableCell><TableCell align="right">{h.sites}</TableCell><TableCell align="right">{h.findings}</TableCell>
              </TableRow>
            ))}
            {history && !history.length && <TableRow><TableCell colSpan={4} sx={{ textAlign: 'center', color: 'text.disabled', py: 3 }}>還沒有報告</TableCell></TableRow>}
          </TableBody>
        </Table>
      </Box>
    </Stack>
  );
}
