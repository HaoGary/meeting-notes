// 報告：完整分析報告預覽、列印／PDF 匯出、歷史紀錄
import { useEffect, useState } from 'react';
import { Alert, Button, Chip, CircularProgress, Divider, GlobalStyles, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import PrintOutlined from '@mui/icons-material/PrintOutlined';
import PictureAsPdfOutlined from '@mui/icons-material/PictureAsPdfOutlined';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { useToast } from '../../components/common/ui';
import { fmtUsd, hostOf } from './constants';
import { Section } from './OverviewTab';
import ResultsTab from './ResultsTab';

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
      {/* 列印時只輸出報告內容 */}
      <GlobalStyles styles={{ '@media print': { 'body *': { visibility: 'hidden' }, '#ca-report, #ca-report *': { visibility: 'visible' }, '#ca-report': { position: 'absolute', left: 0, top: 0, width: '100%', border: 'none !important' } } }} />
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
        <Typography fontSize={13} color="text.secondary" mt={0.5}>產出時間 {fmt(r.createdAt)}・{p.sites.length} 個網站</Typography>
        <Stack direction="row" gap={0.75} flexWrap="wrap" mt={1.5}>
          {p.sites.map((s) => <Chip key={s.id} size="small" label={`${s.name}（${hostOf(s.url)}）`} color={s.isOwn ? 'primary' : 'default'} variant={s.isOwn ? 'filled' : 'outlined'} />)}
        </Stack>
        <Divider sx={{ my: 2.5 }} />
        <ResultsTab project={p} results={results} pages={pages} report />
        <Typography fontSize={12} color="text.disabled" mt={3}>分析依據為擷取當下的公開頁面與截圖；評分屬 AI 判讀，建議搭配實際數據（轉換率、使用者訪談）一起評估。</Typography>
      </Paper>

      <Section title="歷史紀錄">
        <Table size="small" sx={{ '& th': tableHeadCellSx }}>
          <TableHead><TableRow><TableCell>分析</TableCell><TableCell>產出時間</TableCell><TableCell align="right">網站</TableCell><TableCell align="right">發現</TableCell><TableCell align="right">費用</TableCell><TableCell>PDF</TableCell></TableRow></TableHead>
          <TableBody>
            {(history || []).map((h) => (
              <TableRow key={h.runNo} hover selected={h.runNo === r.runNo} onClick={() => openRun(h.runNo)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') openRun(h.runNo); }} sx={{ cursor: 'pointer', '&:last-child td': { borderBottom: 0 } }}>
                <TableCell>{loadingRun === h.runNo && <CircularProgress size={12} sx={{ mr: 1 }} />}第 {h.runNo} 次{h.runNo === p.runNo && <Chip size="small" label="最新" color="primary" sx={{ ml: 1, height: 18, fontSize: 11 }} />}</TableCell>
                <TableCell>{fmt(h.createdAt)}</TableCell><TableCell align="right">{h.sites}</TableCell><TableCell align="right">{h.findings}</TableCell><TableCell align="right">{fmtUsd(h.costUsd)}</TableCell>
                <TableCell>{h.pdf ? '已產生' : <Typography fontSize={13} color="text.disabled">—</Typography>}</TableCell>
              </TableRow>
            ))}
            {history && !history.length && <TableRow><TableCell colSpan={6} sx={{ textAlign: 'center', color: 'text.disabled', py: 3 }}>還沒有報告</TableCell></TableRow>}
          </TableBody>
        </Table>
      </Section>
    </Stack>
  );
}
