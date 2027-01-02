// AI 市場情報 › AI 深度研究（第 4 階段）
// - 管理者輸入研究問題 → Worker 以 Gemini Deep Research 背景執行（約 5–20 分鐘）→ 報告附出處連結
// - 每月費用上限（預設 US$20）；費用為估算，實際以 Google 帳單為準
// - 報告在畫面閱讀；「列印」用瀏覽器存成 PDF（只印報告本身）
import { Fragment, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, ButtonBase, CircularProgress, GlobalStyles, IconButton, InputBase, Link, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography } from '@mui/material';
import PrintOutlined from '@mui/icons-material/PrintOutlined';
import ArrowBack from '@mui/icons-material/ArrowBack';
import TuneOutlined from '@mui/icons-material/TuneOutlined';
import HelpOutlineOutlined from '@mui/icons-material/HelpOutlineOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import TravelExploreOutlined from '@mui/icons-material/TravelExploreOutlined';
import { AppDialog, ConfirmDialog, useToast } from '../../components/common/ui';
import { Empty } from '../competitor/common';
import { Tag } from './miUi';
import { cleanResearch, isRedirect, parseInline, parseMarkdown, researchStats, similarResearch } from './markdown';
import { fmtTpe } from '../../utils/format';

const STATUS = { queued: ['排隊中', 'default'], running: ['研究中', 'warning'], done: ['完成', 'success'], failed: ['失敗', 'error'], cancelled: ['已取消', 'default'] };
const pending = (x) => x.status === 'queued' || x.status === 'running';
const usd = (n) => `US$${Number(n || 0).toFixed(2)}`;
const tok = (n) => (n >= 1e4 ? `${(n / 1e4).toFixed(1)} 萬` : n.toLocaleString('zh-TW'));
const dur = (s) => (s == null ? null : s >= 60 ? `${Math.round(s / 60)} 分鐘` : `${s} 秒`);
// 排隊超過 5 分鐘仍沒有 Worker 領取：多半是 Worker 版本過舊（0.56.0 以前不處理深度研究）
const staleMin = (x) => (x.status === 'queued' && Date.now() - x.createdAt > 5 * 60_000 ? Math.round((Date.now() - x.createdAt) / 60_000) : 0);
const staleText = (m) => `已排隊 ${m} 分鐘仍未開始：請確認 Worker 已更新到 0.56.1 並設定 GEMINI_API_KEY`;

const PRINT_CSS = {
  '@page': { size: 'A4', margin: '14mm 14mm 16mm' },
  '@media print': {
    'html, body': { background: '#fff !important' },
    'body > *:not(#root)': { display: 'none !important' },
    '#root, #root *:has(#mi-research-report)': { height: 'auto !important', minHeight: '0 !important', maxHeight: 'none !important', overflow: 'visible !important',
      position: 'static !important', display: 'block !important', margin: '0 !important', padding: '0 !important', width: 'auto !important', maxWidth: 'none !important', transform: 'none !important' },
    '#root *:not(:has(#mi-research-report)):not(#mi-research-report):not(#mi-research-report *)': { display: 'none !important' },
    '#mi-research-report': { border: 'none !important', padding: '0 !important', fontSize: '10.5pt' },
    '#mi-research-report .mi-no-print': { display: 'none !important' },
    '#mi-research-report h2, #mi-research-report h3': { breakAfter: 'avoid' },
    '#mi-research-report tr, #mi-research-report li': { breakInside: 'avoid' },
    '#mi-research-report .MuiTableContainer-root': { overflow: 'visible !important' },
  },
};

function Inline({ text }) {
  return parseInline(text).map((x, i) => (x.t === 'b' ? <b key={i}>{x.v}</b> : x.t === 'a' ? <Link key={i} href={x.href} target="_blank" rel="noopener noreferrer">{x.v}</Link> : <Fragment key={i}>{x.v}</Fragment>));
}
export function Markdown({ text }) {
  const blocks = parseMarkdown(text);
  return (
    <Box sx={{ fontSize: 14.5, lineHeight: 1.8, color: 'text.primary', '& p': { my: 1 }, '& ul, & ol': { my: 1, pl: 3 }, '& li': { my: 0.5 }, '& a': { overflowWrap: 'anywhere' } }}>
      {blocks.map((b, i) => {
        if (b.type === 'heading') return <Typography key={i} component={`h${Math.min(b.level + 1, 5)}`} sx={{ fontWeight: 700, fontSize: b.level <= 2 ? 17 : 15, mt: i ? 2.5 : 0, mb: 0.75 }}><Inline text={b.text} /></Typography>;
        if (b.type === 'ul') return <ul key={i}>{b.items.map((t, j) => <li key={j}><Inline text={t} /></li>)}</ul>;
        if (b.type === 'ol') return <ol key={i}>{b.items.map((t, j) => <li key={j}><Inline text={t} /></li>)}</ol>;
        if (b.type === 'table') {
          return (
            <TableContainer key={i} sx={{ my: 1.5, border: 1, borderColor: 'divider', borderRadius: 1, overflowX: 'auto' }}>
              <Table size="small" sx={{ '& th': { fontWeight: 650, bgcolor: 'action.hover', whiteSpace: 'nowrap' }, '& td, & th': { fontSize: 13.5 } }}>
                <TableHead><TableRow>{b.head.map((h, j) => <TableCell key={j}><Inline text={h} /></TableCell>)}</TableRow></TableHead>
                <TableBody>{b.rows.map((r, j) => <TableRow key={j}>{r.map((c, k) => <TableCell key={k}><Inline text={c} /></TableCell>)}</TableRow>)}</TableBody>
              </Table>
            </TableContainer>
          );
        }
        if (/^>\s?/.test(b.text)) return <Alert key={i} severity="info" sx={{ my: 1 }}><Inline text={b.text.replace(/^>\s?/, '')} /></Alert>;
        return <p key={i}><Inline text={b.text} /></p>;
      })}
    </Box>
  );
}

function CapDialog({ open, usage, api, onClose, onSaved }) {
  const toast = useToast();
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setV(String(usage?.monthlyCapUsd ?? 20)); }, [open, usage]);
  const save = async () => { setBusy(true); try { const u = await api.intel.research.saveCap(Number(v)); toast('已儲存每月上限'); onSaved(u); } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); } };
  return (
    <AppDialog open={open} onClose={onClose} title="深度研究每月上限" actions={<><Button onClick={onClose}>取消</Button><Button variant="contained" onClick={save} disabled={busy || !(Number(v) >= 0 && Number(v) <= 500)}>儲存</Button></>}>
      <Stack gap={2} pt={0.5}>
        <Typography fontSize={13} color="text.secondary">本月已用約 {usd(usage?.monthCostUsd)}。送出研究時，每件排隊或進行中的研究預留 US$3；合計超過上限就不能送出。</Typography>
        <TextField label="每月上限（US$）" type="number" size="small" value={v} onChange={(e) => setV(e.target.value)} inputProps={{ min: 0, max: 500, step: 1 }} helperText="0–500" fullWidth />
      </Stack>
    </AppDialog>
  );
}

function ReportView({ api, id, onBack, onChanged, canManage }) {
  const toast = useToast();
  const [r, setR] = useState(null);
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { setR(null); api.intel.research.get(id).then(setR).catch((e) => setErr(e.message || '讀取失敗')); }, [api, id]);
  const remove = async () => { try { await api.intel.research.remove(id); toast('已刪除研究'); setConfirm(false); onChanged(); onBack(); } catch (e) { toast(e.message, 'error'); } };
  if (err) return <Alert severity="error">{err}</Alert>;
  if (!r) return <Stack alignItems="center" py={6}><CircularProgress size={24} /></Stack>;
  // 舊報告的來源含 Google 轉址（不是原始網址），不列出
  const sources = (r.sources || []).filter((s) => !isRedirect(s.url));
  const st = researchStats(r);
  return (
    <Paper variant="outlined" sx={{ borderRadius: 1.5, p: { xs: 2, sm: 3 } }} id="mi-research-report">
      <GlobalStyles styles={PRINT_CSS} />
      <Stack direction="row" alignItems="center" gap={1} className="mi-no-print" sx={{ mb: 2 }}>
        <Button startIcon={<ArrowBack />} onClick={onBack} color="inherit" sx={{ color: 'text.secondary' }}>研究列表</Button>
        <Box flex={1} />
        {r.status === 'done' && <Button variant="outlined" startIcon={<PrintOutlined />} onClick={() => window.print()}>列印</Button>}
        {canManage && !pending(r) && <Tooltip title="刪除研究"><IconButton aria-label="刪除研究" onClick={() => setConfirm(true)}><DeleteOutline /></IconButton></Tooltip>}
      </Stack>
      <Typography component="h2" fontSize={20} fontWeight={700} sx={{ lineHeight: 1.5 }}>{r.question}</Typography>
      <Typography fontSize={12.5} color="text.hint" sx={{ mt: 0.5, mb: 2 }}>
        {[r.finishedAt && `完成於 ${fmtTpe(r.finishedAt)}`, r.requestedBy && `送出者 ${r.requestedBy}`, sources.length ? `${sources.length} 個來源` : null, 'Gemini Deep Research（預覽版）'].filter(Boolean).join('・')}
      </Typography>
      {st && (
        <Typography fontSize={12} color="text.hint" data-testid="mi-research-stats" sx={{ mt: -1.5, mb: 2 }}>
          {[dur(st.durationSec) && `執行 ${dur(st.durationSec)}`, `輸入 ${tok(st.input)} tokens`, `輸出 ${tok(st.output)} tokens（含推理）`, `搜尋 ${st.searches} 次`, `快取 ${st.cacheRate}%`, r.costUsd != null && `估算 ${usd(r.costUsd)}`].filter(Boolean).join('・')}
        </Typography>
      )}
      {r.status === 'done' ? <Markdown text={cleanResearch(r.report)} /> : <Alert severity={r.status === 'failed' ? 'error' : staleMin(r) ? 'warning' : 'info'}>{r.status === 'failed' ? r.error || '研究失敗' : staleMin(r) ? staleText(staleMin(r)) : `${STATUS[r.status][0]}，完成後可閱讀報告（約 5–20 分鐘）`}</Alert>}
      {r.status === 'done' && sources.length > 0 && (
        <Box sx={{ mt: 3, pt: 2, borderTop: 1, borderColor: 'divider' }}>
          <Typography fontWeight={650} fontSize={15} mb={1}>來源（{sources.length}）</Typography>
          <Box component="ol" sx={{ m: 0, pl: 3, fontSize: 13.5, lineHeight: 1.8, '& a': { overflowWrap: 'anywhere' } }}>
            {sources.map((s) => <li key={s.url}><Link href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</Link></li>)}
          </Box>
        </Box>
      )}
      <Typography fontSize={12} color="text.hint" sx={{ mt: 3 }}>AI 產生的研究報告可能有錯誤，重要決策前請點開來源確認。費用依 token 用量估算（含讀取網頁），Google 搜尋每月前 5,000 次免費、之後另計，實際以 Google 帳單為準。</Typography>
      <ConfirmDialog open={confirm} title="刪除研究" onClose={() => setConfirm(false)} onConfirm={remove}>確定要刪除這份研究嗎？刪除後無法復原（平台費用紀錄會保留）。</ConfirmDialog>
    </Paper>
  );
}

export default function ResearchTab({ api, topic }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null);
  const [capDlg, setCapDlg] = useState(false);
  const [dup, setDup] = useState(null); // 相似的既有研究
  const alive = useRef(true);
  const load = () => api.intel.research.list(topic.id).then((d) => { if (alive.current) { setData(d); setErr(''); } }).catch((e) => alive.current && setErr(e.message || '讀取失敗'));
  useEffect(() => { alive.current = true; setData(null); setOpen(null); load(); return () => { alive.current = false; }; }, [topic.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const anyPending = !!data?.items?.some(pending);
  // 進行中每 10 秒查詢一次；排隊超過 2 分鐘再喚醒一次 Worker（每 2 分鐘最多一次）
  const wakeAt = useRef(0);
  useEffect(() => {
    if (!anyPending) return undefined;
    const t = setInterval(() => {
      load();
      const stale = data.items.find((x) => x.status === 'queued' && Date.now() - x.createdAt > 120_000);
      if (stale && Date.now() - wakeAt.current > 120_000) { wakeAt.current = Date.now(); api.intel.research.wake(); }
    }, 10_000);
    return () => clearInterval(t);
  }, [anyPending, topic.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 送出前檢查 30 天內是否有相似的已完成研究（程式判斷，不呼叫 AI）；有就先問要不要直接看
  const trySubmit = () => { const s = similarResearch(q, data?.items); if (s) setDup(s); else submit(); };
  const submit = async () => {
    setDup(null); setBusy(true);
    const sent = q.trim();
    // 送出期間若使用者又修改了內容，不清掉新輸入的文字
    try { await api.intel.research.request(topic.id, sent); toast('已送出研究，約 5–20 分鐘完成'); setQ((cur) => (cur.trim() === sent ? '' : cur)); await load(); } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const cancel = async (x) => { try { await api.intel.research.cancel(x.id); toast(x.status === 'queued' ? '已取消研究' : '已要求取消，稍後停止'); load(); } catch (e) { toast(e.message, 'error'); } };

  if (err && !data) return <Alert severity={/資料庫尚未更新/.test(err) ? 'warning' : 'error'}>{err}</Alert>;
  if (open) return <ReportView api={api} id={open} onBack={() => setOpen(null)} onChanged={load} canManage={data?.canManage} />;
  const u = data?.usage;
  const len = q.trim().length;
  return (
    <Stack gap={2}>
      {data?.canManage && (
        // 輸入列：與 AI 圖像工作室相同結構（無框輸入區＋下方左側輔助資訊、右側預估與主要按鈕）
        <Paper elevation={0} component="section" aria-label="送出研究" sx={{ borderRadius: 3, border: 1, borderColor: 'grey.300', boxShadow: '0 4px 16px rgba(17,24,39,.06), 0 1px 2px rgba(17,24,39,.04)', p: { xs: 1.25, sm: 1.75 } }}>
          <Stack gap={1.5}>
            <InputBase multiline minRows={2} maxRows={8} fullWidth value={q} onChange={(e) => setQ(e.target.value.slice(0, 1000))}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !busy && len >= 10) { e.preventDefault(); trySubmit(); } }}
              placeholder={`輸入研究問題，例如：${topic.name}在台灣的主要競爭者、價格策略與 2027 年需求變化`} inputProps={{ 'aria-label': '研究問題', 'aria-describedby': 'mi-research-count' }} sx={{ fontSize: 15, px: 0.5 }} />
            <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ xs: 'stretch', md: 'center' }} gap={1.5}>
              <Stack direction="row" alignItems="center" gap={1} sx={{ flex: 1, minWidth: 0 }}>
                <Typography id="mi-research-count" fontSize={12.5} color={len && len < 10 ? 'error.main' : 'text.secondary'} sx={{ px: 0.5, fontVariantNumeric: 'tabular-nums' }}>{len && len < 10 ? `至少 10 個字（${len}／1000）` : `${len}／1000`}</Typography>
                <Button size="small" onClick={() => setCapDlg(true)} aria-label={`深度研究每月上限：本月 ${usd(u?.monthCostUsd)}／上限 ${usd(u?.monthlyCapUsd)}`} startIcon={<TuneOutlined sx={{ fontSize: '16px !important' }} />}
                  sx={{ height: 30, borderRadius: 999, px: 1.25, fontSize: 12.5, color: 'text.secondary', bgcolor: 'grey.100', '&:hover': { bgcolor: 'grey.200' } }}>本月 {usd(u?.monthCostUsd)}／上限 {usd(u?.monthlyCapUsd)}</Button>
              </Stack>
              <Stack direction="row" alignItems="center" gap={0.5} sx={{ flexShrink: 0 }}>
                {/* 費用與時間說明：放在問號圖示，滑過（或鍵盤聚焦、手機點按）顯示 */}
                <Tooltip title="預估 US$1–3、約 5–20 分鐘；送出時預扣 US$3 等值點數，完成後多退少補" enterTouchDelay={0} leaveTouchDelay={4000}>
                  <IconButton size="small" aria-label="費用與時間說明：預估 US$1–3、約 5–20 分鐘；送出時預扣 US$3 等值點數，完成後多退少補" sx={{ color: 'text.secondary' }}><HelpOutlineOutlined fontSize="small" /></IconButton>
                </Tooltip>
                <Tooltip describeChild disableTouchListener title="Ctrl／⌘ + Enter 也可送出">
                  <Box component="span" sx={{ flex: { xs: 1, md: 'none' } }}><Button variant="contained" size="large" fullWidth startIcon={busy ? <CircularProgress size={18} color="inherit" /> : <TravelExploreOutlined />} onClick={trySubmit} disabled={busy || len < 10}
                    sx={{ borderRadius: 2.5, px: 3, py: 1.1, fontWeight: 700 }}>開始研究</Button></Box>
                </Tooltip>
              </Stack>
            </Stack>
          </Stack>
        </Paper>
      )}
      <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }} component="section" aria-label="研究列表">
        {!data ? <Stack alignItems="center" py={5}><CircularProgress size={22} /></Stack> : !data.items.length ? (
          <Empty icon={TravelExploreOutlined} title="還沒有深度研究">{data.canManage ? '輸入研究問題，AI 會交叉查證多個來源並整理成報告。' : '有「管理市場情報」權限的同事可以送出研究。'}</Empty>
        ) : data.items.map((x) => {
          const [label, tone] = STATUS[x.status];
          return (
            <Stack key={x.id} direction="row" alignItems="center" gap={1} sx={{ borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
              <ButtonBase onClick={() => setOpen(x.id)} sx={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', textAlign: 'left', px: 2, py: 1.5 }} aria-label={`開啟研究：${x.question}`}>
                <Box minWidth={0}>
                  <Typography fontWeight={600} fontSize={14.5} sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{x.question}</Typography>
                  <Stack direction="row" alignItems="center" gap={1} mt={0.5} flexWrap="wrap">
                    <Tag tone={tone}>{label}</Tag>
                    <Typography fontSize={12} color="text.hint">{fmtTpe(x.finishedAt || x.createdAt)}{x.requestedBy ? `・${x.requestedBy}` : ''}{x.sourceCount ? `・${x.sourceCount} 個來源` : ''}{x.costUsd != null && x.status !== 'queued' ? `・${usd(x.costUsd)}` : ''}</Typography>
                    {x.status === 'running' && <CircularProgress size={12} />}
                  </Stack>
                  {x.status === 'failed' && x.error && <Typography fontSize={12.5} color="error.main" mt={0.5}>{x.error}</Typography>}
                  {staleMin(x) > 0 && <Typography fontSize={12.5} color="warning.dark" mt={0.5}>{staleText(staleMin(x))}</Typography>}
                </Box>
              </ButtonBase>
              {data.canManage && pending(x) && <Button size="small" color="inherit" sx={{ color: 'text.secondary', mr: 1.5 }} onClick={() => cancel(x)} disabled={x.cancelRequested}>{x.cancelRequested ? '取消中' : '取消'}</Button>}
            </Stack>
          );
        })}
      </Paper>
      <AppDialog open={!!dup} onClose={() => setDup(null)} title="已有相似的研究"
        actions={<><Button onClick={submit}>仍要重新研究</Button><Button variant="contained" onClick={() => { setOpen(dup.id); setDup(null); }}>開啟既有研究</Button></>}>
        <Typography fontSize={14}>{dup?.finishedAt ? `${fmtTpe(dup.finishedAt)} 完成` : ''}：{dup?.question}</Typography>
        <Typography fontSize={13} color="text.secondary" mt={1}>重新研究約需 US$1–3、5–20 分鐘，並會扣 AI 點數。內容相近時，直接看既有報告即可。</Typography>
      </AppDialog>
      <CapDialog open={capDlg} usage={u} api={api} onClose={() => setCapDlg(false)} onSaved={(nu) => { setCapDlg(false); setData((d) => ({ ...d, usage: nu })); }} />
    </Stack>
  );
}
