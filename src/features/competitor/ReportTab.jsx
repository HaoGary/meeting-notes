// 報告：完整分析報告預覽、列印／PDF 匯出、歷史紀錄
import { useEffect, useState } from 'react';
import { Alert, Button, Chip, CircularProgress, Divider, GlobalStyles, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import PrintOutlined from '@mui/icons-material/PrintOutlined';
import PictureAsPdfOutlined from '@mui/icons-material/PictureAsPdfOutlined';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { useToast } from '../../components/common/ui';
import { hostOf } from './constants';
import { Section } from './OverviewTab';
import ResultsTab from './ResultsTab';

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
  },
};

const fmt = (t) => new Date(t).toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

export default function ReportTab({ api, project: p, results: current, pages }) {
  const toast = useToast();
  const [history, setHistory] = useState(null);
  const [view, setView] = useState(null); // 檢視過去某次分析的報告（null＝目前）
  const [loadingRun, setLoadingRun] = useState(null);
  const [pdfWait, setPdfWait] = useState(null); // 等待 Worker 產生 PDF 的 runNo
  const loadHistory = () => api.competitor.history(p.id).then((h) => { setHistory(h); return h; }).catch(() => { setHistory([]); return []; });
  useEffect(() => { loadHistory(); setView(null); }, [api, p.id, p.runNo]); // eslint-disable-line react-hooks/exhaustive-deps
  // PDF 產生中：每 4 秒查一次，最多 3 分鐘
  useEffect(() => {
    if (pdfWait == null) return undefined;
    const started = Date.now();
    const t = setInterval(async () => {
      const h = await loadHistory();
      if (h.find((x) => x.runNo === pdfWait)?.pdf) { setPdfWait(null); toast('PDF 已產生，按「下載 PDF」即可下載', 'success'); }
      else if (Date.now() - started > 180_000) { setPdfWait(null); toast('PDF 還在產生中，請稍後再按「匯出 PDF」', 'info'); }
    }, 4000);
    return () => clearInterval(t);
  }, [pdfWait]); // eslint-disable-line react-hooks/exhaustive-deps
  const openRun = async (runNo) => {
    if (runNo === current.report?.runNo) { setView(null); return; }
    setLoadingRun(runNo);
    try { const res = await api.competitor.results(p.id, { runNo }); setView({ ...res.agents, report: res.report }); } catch (e) { toast(e.message, 'error'); } finally { setLoadingRun(null); }
  };
  const results = view || current;
  const r = results.report;
  const pdfReady = !!history?.find((x) => x.runNo === r.runNo)?.pdf;
  const exportPdf = async () => {
    try {
      const res = await api.competitor.exportPdf(p.id, r.runNo);
      if (res?.url) window.open(res.url, '_blank', 'noopener');
      else if (res?.queued) { toast('PDF 產生中，約需 1 分鐘', 'info'); setPdfWait(r.runNo); }
    } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <Stack gap={1.5}>
      {/* 列印時只輸出報告內容（版面見 PRINT_CSS） */}
      <GlobalStyles styles={PRINT_CSS} />
      {view && (
        <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => setView(null)}>回到最新</Button>} sx={{ '& .MuiAlert-message': { fontSize: 13 } }}>
          正在檢視第 {r.runNo} 次分析的報告（過去的紀錄）。
        </Alert>
      )}
      <Stack direction="row" gap={1} justifyContent="flex-end" flexWrap="wrap">
        <Button variant="outlined" startIcon={<PrintOutlined />} onClick={() => window.print()}>列印</Button>
        <Button variant="contained" startIcon={pdfWait === r.runNo ? <CircularProgress size={16} color="inherit" /> : <PictureAsPdfOutlined />} disabled={pdfWait === r.runNo} onClick={exportPdf}>{pdfWait === r.runNo ? 'PDF 產生中…' : pdfReady ? '下載 PDF' : '匯出 PDF'}</Button>
      </Stack>
      <Paper id="ca-report" variant="outlined" sx={{ borderRadius: 2, p: { xs: 2.5, sm: 4 }, maxWidth: 1200, mx: 'auto', width: '100%' }}>
        {p.demo && <Typography fontSize={12} color="text.disabled">示範資料</Typography>}
        <Typography fontSize={26} fontWeight={800} mt={0.5}>{p.name}</Typography>
        <Typography fontSize={13} color="text.secondary" mt={0.5}>產出時間 {fmt(r.createdAt)}・{p.sites.length} 個{p.settings?.mode === 'shots' ? '比較對象（截圖分析）' : '網站'}</Typography>
        {p.settings?.mode === 'shots' && p.settings.brief && <Typography fontSize={13.5} mt={1} sx={{ whiteSpace: 'pre-wrap' }}><b>分析需求：</b>{p.settings.brief}</Typography>}
        <Stack direction="row" gap={0.75} flexWrap="wrap" mt={1.5}>
          {p.sites.map((s) => <Chip key={s.id} size="small" label={/^shots:/.test(s.url || '') ? s.name : `${s.name}（${hostOf(s.url)}）`} color={s.isOwn ? 'primary' : 'default'} variant={s.isOwn ? 'filled' : 'outlined'} />)}
        </Stack>
        <Divider sx={{ my: 2.5 }} />
        <ResultsTab project={p} results={results} pages={pages} report />
        <Typography fontSize={12} color="text.disabled" mt={3}>{p.settings?.mode === 'shots' ? '分析依據為使用者上傳的截圖；' : '分析依據為擷取當下的公開頁面與截圖；'}評分屬 AI 判讀，建議搭配實際數據（轉換率、使用者訪談）一起評估。</Typography>
      </Paper>

      <Section title="歷史紀錄">
        <Table size="small" sx={{ '& th': tableHeadCellSx }}>
          <TableHead><TableRow><TableCell>分析</TableCell><TableCell>產出時間</TableCell><TableCell align="right">網站</TableCell><TableCell align="right">發現</TableCell><TableCell>PDF</TableCell></TableRow></TableHead>
          <TableBody>
            {(history || []).map((h) => (
              <TableRow key={h.runNo} hover selected={h.runNo === r.runNo} onClick={() => openRun(h.runNo)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') openRun(h.runNo); }} sx={{ cursor: 'pointer', '&:last-child td': { borderBottom: 0 } }}>
                <TableCell>{loadingRun === h.runNo && <CircularProgress size={12} sx={{ mr: 1 }} />}第 {h.runNo} 次{h.runNo === p.runNo && <Chip size="small" label="最新" color="primary" sx={{ ml: 1, height: 18, fontSize: 11 }} />}</TableCell>
                <TableCell>{fmt(h.createdAt)}</TableCell><TableCell align="right">{h.sites}</TableCell><TableCell align="right">{h.findings}</TableCell>
                <TableCell>{h.pdf ? '已產生' : <Typography fontSize={13} color="text.disabled">—</Typography>}</TableCell>
              </TableRow>
            ))}
            {history && !history.length && <TableRow><TableCell colSpan={5} sx={{ textAlign: 'center', color: 'text.disabled', py: 3 }}>還沒有報告</TableCell></TableRow>}
          </TableBody>
        </Table>
      </Section>
    </Stack>
  );
}
