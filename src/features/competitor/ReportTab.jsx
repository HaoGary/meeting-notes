// 報告：完整分析報告預覽、列印／PDF 匯出、歷史紀錄
import { useEffect, useState } from 'react';
import { Box, Button, Chip, Divider, GlobalStyles, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import PrintOutlined from '@mui/icons-material/PrintOutlined';
import PictureAsPdfOutlined from '@mui/icons-material/PictureAsPdfOutlined';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { useToast } from '../../components/common/ui';
import { PRIORITY, fmtUsd, hostOf } from './constants';
import { Section } from './OverviewTab';

const fmt = (t) => new Date(t).toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

export default function ReportTab({ api, project: p, results }) {
  const toast = useToast();
  const [history, setHistory] = useState(null);
  useEffect(() => { api.competitor.history(p.id).then(setHistory).catch(() => setHistory([])); }, [api, p.id, p.runNo]);
  const r = results.report;
  const c0 = results.compare?.project;
  const c = c0 && !c0.insufficient ? c0 : null;
  const items = results.optimize?.project?.items || [];
  const m = results.master?.project;
  const summary = m?.insufficient ? null : m?.summary;
  const limitations = m?.limitations || [];
  const exportPdf = async () => {
    try {
      const res = await api.competitor.exportPdf(p.id, r.runNo);
      if (res?.url) window.open(res.url, '_blank', 'noopener');
      else if (res?.queued) toast('PDF 產生中，完成後再按一次「匯出 PDF」即可下載', 'info');
    } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <Stack gap={1.5}>
      {/* 列印時只輸出報告內容 */}
      <GlobalStyles styles={{ '@media print': { 'body *': { visibility: 'hidden' }, '#ca-report, #ca-report *': { visibility: 'visible' }, '#ca-report': { position: 'absolute', left: 0, top: 0, width: '100%', border: 'none !important' } } }} />
      <Stack direction="row" gap={1} justifyContent="flex-end" flexWrap="wrap">
        <Button variant="outlined" startIcon={<PrintOutlined />} onClick={() => window.print()}>列印</Button>
        <Button variant="contained" startIcon={<PictureAsPdfOutlined />} onClick={exportPdf}>匯出 PDF</Button>
      </Stack>
      <Paper id="ca-report" variant="outlined" sx={{ borderRadius: 2, p: { xs: 2.5, sm: 4 }, maxWidth: 960, mx: 'auto', width: '100%' }}>
        <Typography fontSize={12} color="text.disabled">競品網站分析報告・第 {r.runNo} 次分析{p.demo ? '・示範資料' : ''}</Typography>
        <Typography fontSize={26} fontWeight={800} mt={0.5}>{p.name}</Typography>
        <Typography fontSize={13} color="text.secondary" mt={0.5}>產出時間 {fmt(r.createdAt)}・{p.sites.length} 個網站・AI 費用 {fmtUsd(r.costUsd)}</Typography>
        <Stack direction="row" gap={0.75} flexWrap="wrap" mt={1.5}>
          {p.sites.map((s) => <Chip key={s.id} size="small" label={`${s.name}（${hostOf(s.url)}）`} color={s.isOwn ? 'primary' : 'default'} variant={s.isOwn ? 'filled' : 'outlined'} />)}
        </Stack>
        <Divider sx={{ my: 3 }} />
        <Typography fontSize={18} fontWeight={700} mb={1}>一、結論摘要</Typography>
        <Typography fontSize={14.5} lineHeight={1.9}>{summary || c?.summary || r.summary || '—'}</Typography>
        {m?.keyPoints?.length > 0 && <Box component="ul" sx={{ mt: 1, mb: 0, pl: 2.5, '& li': { fontSize: 14, lineHeight: 1.8 } }}>{m.keyPoints.map((t, i) => <li key={i}>{t}</li>)}</Box>}
        {c && (
          <>
            <Typography fontSize={18} fontWeight={700} mt={3.5} mb={1}>二、體驗分數比較</Typography>
            <Table size="small">
              <TableHead><TableRow><TableCell sx={tableHeadCellSx}>面向</TableCell>{p.sites.map((s) => <TableCell key={s.id} align="center" sx={tableHeadCellSx}>{s.name}</TableCell>)}</TableRow></TableHead>
              <TableBody>{c.dimensions.map((d) => <TableRow key={d.key}><TableCell>{d.label}</TableCell>{p.sites.map((s) => <TableCell key={s.id} align="center">{d.scores[s.id] ?? '—'}</TableCell>)}</TableRow>)}</TableBody>
            </Table>
          </>
        )}
        {items.length > 0 && (
          <>
            <Typography fontSize={18} fontWeight={700} mt={3.5} mb={1.5}>{c ? '三' : '二'}、改善建議</Typography>
            {Object.keys(PRIORITY).map((k) => items.filter((x) => x.priority === k).length > 0 && (
              <Box key={k} mb={2}>
                <Typography fontSize={14} fontWeight={700} color={PRIORITY[k].color} mb={1}>{PRIORITY[k].label}</Typography>
                {items.filter((x) => x.priority === k).map((it, i) => (
                  <Box key={it.id} sx={{ pl: 1.5, borderLeft: 3, borderColor: PRIORITY[k].bg, mb: 1.5, breakInside: 'avoid' }}>
                    <Typography fontSize={14.5} fontWeight={700}>{i + 1}. {it.title}<Typography component="span" fontSize={12} color="text.secondary" ml={1}>{it.area}・成本{it.cost}</Typography></Typography>
                    <Typography fontSize={13.5} color="text.secondary" mt={0.25}>問題：{it.problem}</Typography>
                    <Typography fontSize={13.5} mt={0.25}>方案：{it.solution}</Typography>
                    <Typography fontSize={13.5} color="success.dark" mt={0.25}>效益：{it.benefit}</Typography>
                  </Box>
                ))}
              </Box>
            ))}
          </>
        )}
        {limitations.length > 0 && (
          <>
            <Typography fontSize={18} fontWeight={700} mt={3.5} mb={1}>{items.length > 0 ? '四' : c ? '三' : '二'}、分析限制</Typography>
            <Box component="ul" sx={{ m: 0, pl: 2.5, '& li': { fontSize: 13.5, color: 'text.secondary', lineHeight: 1.8 } }}>{limitations.map((t, i) => <li key={i}>{t}</li>)}</Box>
          </>
        )}
        <Typography fontSize={12} color="text.disabled" mt={3}>分析依據為擷取當下的公開頁面與截圖；評分屬 AI 判讀，建議搭配實際數據（轉換率、使用者訪談）一起評估。</Typography>
      </Paper>

      <Section title="歷史紀錄">
        <Table size="small" sx={{ '& th': tableHeadCellSx }}>
          <TableHead><TableRow><TableCell>分析</TableCell><TableCell>產出時間</TableCell><TableCell align="right">網站</TableCell><TableCell align="right">發現</TableCell><TableCell align="right">費用</TableCell><TableCell>PDF</TableCell></TableRow></TableHead>
          <TableBody>
            {(history || []).map((h) => (
              <TableRow key={h.runNo} selected={h.runNo === r.runNo} sx={{ '&:last-child td': { borderBottom: 0 } }}>
                <TableCell>第 {h.runNo} 次{h.runNo === p.runNo && <Chip size="small" label="最新" color="primary" sx={{ ml: 1, height: 18, fontSize: 11 }} />}</TableCell>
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
