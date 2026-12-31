// 智慧防詐查詢：查詢（結果卡片：等級、分數、通報、類型、來源、AI 結論與建議、165 入口）／審核（需審核權限）
// - 查無資料只顯示「資料不足」，不顯示安全
// - 來源分官方、第三方公開網頁、使用者通報；每筆證據附來源、日期與判斷原因
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, IconButton, InputAdornment, Link, MenuItem, Paper, Stack, Tab, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import OpenInNew from '@mui/icons-material/OpenInNew';
import PhoneOutlined from '@mui/icons-material/PhoneOutlined';
import FlagOutlined from '@mui/icons-material/FlagOutlined';
import ReportGmailerrorredOutlined from '@mui/icons-material/ReportGmailerrorredOutlined';
import Close from '@mui/icons-material/Close';
import PageHeader from '../../components/common/PageHeader';
import { AppDialog, useToast } from '../../components/common/ui';
import { fmtTwd, notifyWallet } from '../../features/wallet/wallet';

const LEVEL = {
  high: { color: '#b91c1c', bg: '#fef2f2', border: '#fecaca' },
  medium: { color: '#b45309', bg: '#fffbeb', border: '#fde68a' },
  low: { color: '#a16207', bg: '#fefce8', border: '#fef08a' },
  insufficient: { color: '#4b5563', bg: '#f9fafb', border: '#e5e7eb' },
};
const CATEGORIES = [['impersonation', '假冒機關／親友'], ['investment', '假投資'], ['shopping', '假網購／解除分期'], ['loan', '假貸款'], ['romance', '假交友'], ['phishing', '釣魚簡訊／連結'], ['harassment', '騷擾／推銷'], ['other', '其他']];
const CAT_LABEL = Object.fromEntries(CATEGORIES);
const SOURCE = { official: { label: '官方紀錄', color: 'primary' }, third_party: { label: '第三方公開資訊', color: 'default' } };
const when = (t) => (t ? new Date(t).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '—');
const OFFICIAL_165 = 'https://165.npa.gov.tw/';

function Card({ title, action, children, sx }) {
  return (
    <Paper variant="outlined" sx={{ borderRadius: 2, p: { xs: 2, sm: 2.5 }, minWidth: 0, ...sx }}>
      {title && <Stack direction="row" alignItems="center" mb={1.5} gap={1}><Typography fontWeight={650} fontSize={15} flex={1}>{title}</Typography>{action}</Stack>}
      {children}
    </Paper>
  );
}
const Stat = ({ label, children }) => (
  <Box minWidth={0}>
    <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
    <Box sx={{ fontSize: 15, fontWeight: 600, mt: 0.25 }}>{children}</Box>
  </Box>
);

function ReportDialog({ open, kind, number, api, onClose }) {
  const toast = useToast();
  const [category, setCategory] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setCategory(''); setNote(''); setErr(''); } }, [open]);
  const dispute = kind === 'dispute';
  const ok = dispute ? note.trim().length > 0 : !!category;
  const submit = async () => {
    setBusy(true); setErr('');
    try { await api.fraud.report({ e164: number.e164, kind, category: dispute ? null : category, note }); toast(dispute ? '已送出申訴，審核後會更新紀錄' : '已送出通報，審核通過後才會計入'); onClose(true); }
    catch (e) { setErr(e.message || '送出失敗'); } finally { setBusy(false); }
  };
  return (
    <AppDialog open={open} onClose={() => onClose(false)} title={dispute ? '申訴錯誤紀錄' : '通報可疑號碼'} maxWidth="xs"
      actions={<><Button color="inherit" onClick={() => onClose(false)}>取消</Button><Button variant="contained" onClick={submit} disabled={!ok || busy}>{busy ? '送出中…' : '送出'}</Button></>}>
      <Stack gap={2} pt={0.5}>
        <Typography fontSize={13.5}>號碼 <b style={{ color: '#111827' }}>{number?.national}</b>。{dispute ? '如果這個號碼的紀錄有誤（例如是正常業者、已換人使用），請說明原因。' : '同一個號碼 30 天內只能通報 1 次，審核通過後才會計入風險評分。'}</Typography>
        {!dispute && (
          <TextField select label="詐騙類型" value={category} onChange={(e) => setCategory(e.target.value)} fullWidth>
            {CATEGORIES.map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
        )}
        <TextField label={dispute ? '申訴原因（必填）' : '說明（選填）'} value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={3}
          placeholder={dispute ? '例如：這是本公司客服專線' : '例如：自稱檢警，要求轉帳到監管帳戶'} helperText={`${note.length}／300；請勿填寫他人姓名、地址等個資`}
          slotProps={{ htmlInput: { maxLength: 300 }, formHelperText: { sx: { mx: 0 } } }} />
        {err && <Alert severity="error">{err}</Alert>}
      </Stack>
    </AppDialog>
  );
}

function Result({ r, onReport }) {
  const lv = LEVEL[r.level];
  const reportsText = `${r.reports.approved} 筆${r.reports.pending ? `（審核中 ${r.reports.pending}）` : ''}`;
  return (
    <Stack gap={2} data-testid="fraud-result">
      {r.searchError && <Alert severity="warning">{r.searchError}</Alert>}
      {/* 風險總覽 */}
      <Paper variant="outlined" sx={{ borderRadius: 2, p: { xs: 2, sm: 2.5 }, borderColor: lv.border, bgcolor: lv.bg }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} gap={{ xs: 1.5, sm: 3 }}>
          <Box flex={1} minWidth={0}>
            <Typography fontSize={13} color="text.secondary">{r.number.type}{r.number.country && r.number.country !== 'TW' ? `・${r.number.country}` : ''}</Typography>
            <Typography fontSize={{ xs: 22, sm: 26 }} fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums', letterSpacing: 0.5 }}>{r.number.national}</Typography>
            <Typography fontSize={12.5} color="text.secondary">{r.number.international}</Typography>
          </Box>
          <Stack direction="row" alignItems="center" gap={2}>
            <Box textAlign={{ sm: 'right' }}>
              <Typography fontSize={12.5} color="text.secondary">風險等級</Typography>
              <Typography fontSize={22} fontWeight={700} sx={{ color: lv.color }} data-testid="fraud-level">{r.levelLabel}</Typography>
            </Box>
            <Box sx={{ width: 64, height: 64, borderRadius: '50%', border: 3, borderColor: lv.color, display: 'grid', placeItems: 'center', bgcolor: 'background.paper', flex: 'none' }}>
              <Box textAlign="center"><Typography fontSize={20} fontWeight={700} lineHeight={1.1} sx={{ color: lv.color }} data-testid="fraud-score">{r.score ?? '—'}</Typography><Typography fontSize={10} color="text.secondary">分</Typography></Box>
            </Box>
          </Stack>
        </Stack>
        <Box sx={{ mt: 2, pt: 2, borderTop: 1, borderColor: lv.border, display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 2 }}>
          <Stat label="使用者通報">{reportsText}</Stat>
          <Stat label="資料來源">{[r.signals.official && `官方 ${r.signals.official}`, r.signals.thirdParty && `網站 ${r.signals.thirdParty}`].filter(Boolean).join('・') || '無'}</Stat>
          <Stat label="最近更新"><Box component="span" sx={{ fontSize: 13.5 }}>{when(r.searchedAt)}</Box>{r.cached && <Chip size="small" label="快取" sx={{ ml: 0.75, height: 20, fontSize: 11 }} />}</Stat>
          <Stat label="疑似類型">
            {r.types.length ? <Stack direction="row" gap={0.5} flexWrap="wrap">{r.types.map((t) => <Chip key={t.key} size="small" label={t.label} sx={{ height: 22, fontSize: 12, bgcolor: 'background.paper' }} />)}</Stack>
              : <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500, fontSize: 13.5 }}>無</Box>}
          </Stat>
        </Box>
        {r.wallet && <Typography fontSize={12} color="text.secondary" mt={1.5}>本次查詢扣 {fmtTwd(r.wallet.charged)}（餘額 {fmtTwd(r.wallet.balance)}）；7 天內再查同一號碼不扣點。</Typography>}
      </Paper>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 3fr) minmax(0, 2fr)' }, gap: 2, alignItems: 'start' }}>
        <Stack gap={2} minWidth={0}>
          <Card title="結論與建議" action={<Chip size="small" variant="outlined" label={r.conclusion.ai ? 'AI 分析' : '規則判斷'} sx={{ height: 22, fontSize: 12 }} />}>
            <Typography fontSize={14.5} sx={{ overflowWrap: 'anywhere' }} data-testid="fraud-summary">{r.conclusion.summary}</Typography>
            <Typography fontSize={14} color="text.secondary" mt={1}>{r.conclusion.advice}</Typography>
            <Box component="ul" sx={{ m: 0, mt: 1.5, pl: 2.25, color: 'text.secondary', fontSize: 12.5, '& li + li': { mt: 0.25 } }}>
              {r.notes.map((n) => <li key={n}>{n}</li>)}
            </Box>
          </Card>
          <Card title={`證據（${r.evidence.length}）`}>
            {r.evidence.length ? (
              <Stack gap={1.25}>
                {r.evidence.map((e) => (
                  <Box key={e.url} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, p: 1.5 }}>
                    <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap" mb={0.5}>
                      <Chip size="small" color={SOURCE[e.category].color} variant={e.category === 'official' ? 'filled' : 'outlined'} label={SOURCE[e.category].label} sx={{ height: 22, fontSize: 12 }} />
                      {e.type && <Chip size="small" variant="outlined" label={CAT_LABEL[e.type]} sx={{ height: 22, fontSize: 12 }} />}
                      {e.stale && <Tooltip title="超過 1 年，門號可能已重新分配，權重減半"><Chip size="small" label="較舊資料" sx={{ height: 22, fontSize: 12, bgcolor: '#f3f4f6' }} /></Tooltip>}
                    </Stack>
                    <Link href={e.url} target="_blank" rel="noopener noreferrer nofollow" underline="hover" sx={{ fontSize: 14, fontWeight: 500, overflowWrap: 'anywhere', display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                      {e.title || e.domain}<OpenInNew sx={{ fontSize: 14 }} />
                    </Link>
                    <Typography fontSize={12.5} color="text.secondary" mt={0.25}>{[e.domain, e.date || '日期不明', e.reason].filter(Boolean).join('・')}</Typography>
                  </Box>
                ))}
              </Stack>
            ) : <Typography fontSize={13.5} color="text.secondary">沒有找到提到這個號碼涉詐的公開資料。這不代表號碼安全。</Typography>}
          </Card>
        </Stack>
        <Stack gap={2} minWidth={0}>
          <Card title="官方查證">
            <Typography fontSize={13.5} color="text.secondary" mb={1.5}>以警政署 165 全民防騙網或 165 專線的資料為準。若對方要求「不要掛電話直接轉 165」，即為詐騙。</Typography>
            <Stack direction={{ xs: 'column', sm: 'row', md: 'column', lg: 'row' }} gap={1}>
              <Button variant="outlined" href={OFFICIAL_165} target="_blank" rel="noopener noreferrer" endIcon={<OpenInNew />} sx={{ flex: 1 }}>165 全民防騙網</Button>
              <Button variant="outlined" color="inherit" href="tel:165" startIcon={<PhoneOutlined />} sx={{ flex: 1 }}>撥打 165</Button>
            </Stack>
          </Card>
          <Card title="通報與申訴">
            <Typography fontSize={13.5} color="text.secondary" mb={1.5}>接到這個號碼的詐騙來電可以通報；如果紀錄有誤可以申訴。都會經過審核才計入。</Typography>
            <Stack direction={{ xs: 'column', sm: 'row', md: 'column', lg: 'row' }} gap={1}>
              <Button variant="contained" startIcon={<FlagOutlined />} onClick={() => onReport('report')} sx={{ flex: 1 }}>通報此號碼</Button>
              <Button color="inherit" variant="outlined" startIcon={<ReportGmailerrorredOutlined />} onClick={() => onReport('dispute')} sx={{ flex: 1 }}>申訴錯誤紀錄</Button>
            </Stack>
          </Card>
        </Stack>
      </Box>
    </Stack>
  );
}

function ReviewTab({ api }) {
  const toast = useToast();
  const [status, setStatus] = useState('pending');
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const load = () => { setRows(null); api.fraud.reviewList(status).then(setRows).catch((e) => setErr(e.message || '讀取失敗')); };
  useEffect(load, [api, status]); // eslint-disable-line react-hooks/exhaustive-deps
  const decide = async (r, s) => {
    try { await api.fraud.review(r.id, s); toast(s === 'approved' ? '已通過' : '已駁回'); load(); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <Stack gap={2}>
      <Tabs value={status} onChange={(_, v) => setStatus(v)} sx={{ minHeight: 40, '& .MuiTab-root': { minHeight: 40, minWidth: 0, px: 1.5 } }}>
        <Tab value="pending" label="待審核" /><Tab value="approved" label="已通過" /><Tab value="rejected" label="已駁回" />
      </Tabs>
      {err && <Alert severity="error">{err}</Alert>}
      {!rows ? <Stack alignItems="center" py={4}><CircularProgress size={22} /></Stack> : !rows.length ? <Typography fontSize={13.5} color="text.secondary" py={2}>沒有資料</Typography> : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' }, gap: 1.5 }}>
          {rows.map((r) => (
            <Card key={r.id}>
              <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap" mb={0.75}>
                <Chip size="small" label={r.kind === 'report' ? '通報' : '申訴'} color={r.kind === 'report' ? 'warning' : 'info'} variant="outlined" sx={{ height: 22, fontSize: 12 }} />
                {r.category && <Chip size="small" variant="outlined" label={CAT_LABEL[r.category]} sx={{ height: 22, fontSize: 12 }} />}
                <Typography fontSize={12} color="text.secondary" ml="auto">{when(r.created_at)}</Typography>
              </Stack>
              <Typography fontWeight={650} sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.e164}</Typography>
              <Typography fontSize={13.5} color={r.note ? 'text.primary' : 'text.disabled'} sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }} mt={0.5}>{r.note || '（未填說明）'}</Typography>
              <Typography fontSize={12} color="text.secondary" mt={0.75}>{`提出：${r.reporter_name || '已停用帳號'}・此號碼已通過 ${r.approved_reports} 筆通報`}{r.reviewer_name ? `・審核：${r.reviewer_name}` : ''}</Typography>
              {r.status === 'pending' && (
                <Stack direction="row" gap={1} mt={1.5} justifyContent="flex-end">
                  {r.mine ? <Typography fontSize={12.5} color="text.secondary">不能審核自己提出的通報</Typography> : <>
                    <Button size="small" color="inherit" variant="outlined" onClick={() => decide(r, 'rejected')}>駁回</Button>
                    <Button size="small" variant="contained" onClick={() => decide(r, 'approved')}>通過</Button>
                  </>}
                </Stack>
              )}
            </Card>
          ))}
        </Box>
      )}
    </Stack>
  );
}

export default function FraudCheckPage({ api, canReview = false }) {
  const [tab, setTab] = useState('check');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState(null);
  const [dialog, setDialog] = useState(null);
  const search = async (e) => {
    e?.preventDefault();
    if (!q.trim() || busy) return;
    setBusy(true); setErr('');
    try { const r = await api.fraud.lookup(q.trim()); setResult(r); if (r.wallet) notifyWallet(r.wallet); }
    catch (x) { setErr(x.message || '查詢失敗'); setResult(null); if (x.status === 402) notifyWallet(); }
    finally { setBusy(false); }
  };
  const refresh = () => api.fraud.lookup(result.number.e164).then(setResult).catch(() => {});
  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={[{ label: 'AI工具' }, { label: '智慧防詐查詢' }]} title="智慧防詐查詢" />
      <Box sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12, maxWidth: 1200 }}>
        {canReview && (
          <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { minWidth: 0, px: 1.5 } }}>
            <Tab value="check" label="查詢" /><Tab value="review" label="審核通報" />
          </Tabs>
        )}
        {tab === 'review' ? <ReviewTab api={api} /> : (
          <Stack gap={2}>
            <Paper variant="outlined" component="form" onSubmit={search} sx={{ borderRadius: 2, p: { xs: 1.5, sm: 2 } }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
                <TextField fullWidth value={q} onChange={(e) => setQ(e.target.value)} placeholder="輸入電話號碼，例如 0912-345-678、02-2345-6789、+1 213 373 4253"
                  slotProps={{ htmlInput: { 'aria-label': '電話號碼', inputMode: 'tel', maxLength: 32, autoComplete: 'off' },
                    input: { startAdornment: <InputAdornment position="start"><PhoneOutlined fontSize="small" /></InputAdornment>,
                      endAdornment: q && <InputAdornment position="end"><IconButton size="small" aria-label="清除" onClick={() => { setQ(''); setResult(null); setErr(''); }}><Close fontSize="small" /></IconButton></InputAdornment> } }} />
                <Button type="submit" variant="contained" disabled={!q.trim() || busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <SearchIcon />} sx={{ flex: 'none', px: 3 }}>{busy ? '查詢中…' : '查詢'}</Button>
              </Stack>
              <Typography fontSize={12} color="text.secondary" mt={1}>支援台灣手機、市話與國際號碼。首次查詢會搜尋公開資料並扣 AI 點數；7 天內再查同一號碼不扣點。</Typography>
            </Paper>
            {err && <Alert severity="error">{err}</Alert>}
            {result && <Result r={result} onReport={(kind) => setDialog(kind)} />}
          </Stack>
        )}
      </Box>
      <ReportDialog open={!!dialog} kind={dialog} number={result?.number} api={api} onClose={(sent) => { setDialog(null); if (sent) refresh(); }} />
    </Box>
  );
}
