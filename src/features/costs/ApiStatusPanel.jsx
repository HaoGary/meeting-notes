// 平台費用管理 › 使用中的 API：各服務本月用量、費用、累計費用、餘額／額度與加值提示，並提供官方帳單頁連結
// - 資料：api.costs.apiStatus()（SQL cost_api_status，migration 20270119090000）
// - 餘額為「管理員登錄的預付餘額 − 登錄後的費用紀錄」，費用紀錄為系統估算，實際以服務商帳單為準
// - 額度：Tavily 由 Worker 每小時同步官方數字；其他依系統紀錄
import { useState } from 'react';
import { Alert, Box, Button, Chip, IconButton, LinearProgress, Paper, Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography } from '@mui/material';
import OpenInNew from '@mui/icons-material/OpenInNew';
import EditOutlined from '@mui/icons-material/EditOutlined';
import { AppDialog, useToast } from '../../components/common/ui';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { CATEGORY, apiStatusOf, money, twd, usageText } from './constants';

const TONE = { default: ['#eceef1', '#5b6170'], ok: ['#d1fae5', '#065f46'], warn: ['#fef3c7', '#92400e'], error: ['#fee2e2', '#991b1b'] };
const StateChip = ({ st }) => <Chip size="small" label={st.label} sx={{ bgcolor: TONE[st.tone][0], color: TONE[st.tone][1], fontWeight: 600, height: 22, fontSize: 12 }} />;
const mmdd = (ms) => (ms ? new Date(ms).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' }) : '');

function Remaining({ s, st, onEdit }) {
  if (st.kind === 'balance') {
    return (
      <Tooltip title="登錄餘額扣掉登錄日之後的費用紀錄（系統估算），實際以服務商帳單為準">
        <Box>
          <Typography fontSize={13.5} fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>約剩 {s.currency} {money(st.remaining, s.currency)}</Typography>
          <Typography fontSize={12} color="text.disabled">登錄 {s.currency} {money(s.balance, s.currency)}・{mmdd(s.balanceAt)}</Typography>
        </Box>
      </Tooltip>
    );
  }
  if (st.kind === 'quota') {
    const color = st.tone === 'error' ? 'error' : st.tone === 'warn' ? 'warning' : 'primary';
    return (
      <Box sx={{ minWidth: 140 }}>
        <Typography fontSize={13.5} fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>{st.used.toLocaleString('zh-TW')} / {st.limit.toLocaleString('zh-TW')}（{st.pct}%）</Typography>
        <LinearProgress variant="determinate" value={Math.min(100, st.pct)} color={color} aria-label={`${s.name} 額度使用 ${st.pct}%`} sx={{ height: 5, borderRadius: 3, my: 0.5 }} />
        <Typography fontSize={12} color="text.disabled">{st.official ? `官方數字${s.quotaPlan ? `・${s.quotaPlan}` : ''}・${mmdd(s.quotaAt)}` : `依系統紀錄${s.quotaPeriod === 'month' ? '・本月' : '・累計'}`}</Typography>
      </Box>
    );
  }
  return <Button size="small" onClick={onEdit} sx={{ px: 0, minWidth: 0 }}>登錄餘額</Button>;
}

function BillingLink({ s, compact }) {
  if (!s.billingUrl) return null;
  return (
    <Button size="small" variant={compact ? 'text' : 'outlined'} endIcon={<OpenInNew sx={{ fontSize: '16px !important' }} />} href={s.billingUrl} target="_blank" rel="noopener noreferrer"
      aria-label={`${s.name} 帳單與加值頁（另開視窗）`} sx={{ whiteSpace: 'nowrap' }}>前往加值</Button>
  );
}

function BalanceDialog({ svc, api, onClose, onSaved }) {
  const toast = useToast();
  const [v, setV] = useState(() => ({ balance: svc?.balance ?? '', balanceAlert: svc?.balanceAlert ?? '', billingUrl: svc?.billingUrl || '' }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const num = (x) => (x === '' || x == null ? null : Number(x));
  const invalid = (v.balance !== '' && !(Number(v.balance) >= 0)) || (v.balanceAlert !== '' && !(Number(v.balanceAlert) >= 0)) || (v.billingUrl && !/^https:\/\//.test(v.billingUrl));
  const save = async () => {
    setBusy(true); setErr('');
    try { await api.costs.saveBalance(svc.id, { balance: num(v.balance), balanceAlert: num(v.balanceAlert), billingUrl: v.billingUrl.trim() }); toast('已儲存餘額設定'); onSaved(); } catch (e) { setErr(e.message || '儲存失敗'); } finally { setBusy(false); }
  };
  return (
    <AppDialog open={!!svc} onClose={onClose} title={`${svc?.name || ''} 餘額設定`}
      actions={<><Button onClick={onClose}>取消</Button><Button variant="contained" onClick={save} disabled={busy || invalid}>儲存</Button></>}>
      <Stack gap={2} pt={0.5}>
        <Typography fontSize={13} color="text.secondary">到服務商帳單頁查看目前餘額後填入。之後的費用會自動扣算；留空表示不追蹤餘額。</Typography>
        <TextField label={`目前餘額（${svc?.currency || ''}）`} type="number" size="small" value={v.balance} onChange={(e) => setV((x) => ({ ...x, balance: e.target.value }))} inputProps={{ min: 0, step: 0.01 }} fullWidth />
        <TextField label={`低於多少時提示加值（${svc?.currency || ''}）`} type="number" size="small" value={v.balanceAlert} onChange={(e) => setV((x) => ({ ...x, balanceAlert: e.target.value }))} inputProps={{ min: 0, step: 0.01 }}
          helperText="留空時，剩不到登錄餘額的 20% 就提示" fullWidth />
        <TextField label="帳單／加值頁網址" size="small" value={v.billingUrl} onChange={(e) => setV((x) => ({ ...x, billingUrl: e.target.value }))} placeholder="https://"
          error={!!v.billingUrl && !/^https:\/\//.test(v.billingUrl)} helperText={v.billingUrl && !/^https:\/\//.test(v.billingUrl) ? '需以 https:// 開頭' : ' '} fullWidth />
        {err && <Alert severity="error">{err}</Alert>}
      </Stack>
    </AppDialog>
  );
}

export default function ApiStatusPanel({ api, list, error, isMobile, onChanged }) {
  const [edit, setEdit] = useState(null);
  const rows = (list || []).map((s) => ({ s, st: apiStatusOf(s) }));
  const need = rows.filter((r) => r.st.tone === 'warn' || r.st.tone === 'error');
  const head = (
    <Stack direction="row" alignItems="center" gap={1} sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider' }}>
      <Typography fontWeight={650} fontSize={15} flex={1}>使用中的 API</Typography>
      {list && <Typography fontSize={12.5} color="text.secondary">{list.length} 個服務・本月 {twd(list.reduce((a, s) => a + (s.monthTwd || 0), 0))}</Typography>}
    </Stack>
  );
  const name = (s) => (
    <Stack direction="row" alignItems="center" gap={0.75} minWidth={0}>
      <Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: CATEGORY[s.category]?.color, flex: 'none' }} />
      <Typography fontWeight={600} fontSize={14} noWrap>{s.name}</Typography>
    </Stack>
  );
  return (
    <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }} component="section" aria-label="使用中的 API">
      {head}
      {error && <Alert severity="warning" sx={{ m: 2 }}>{error}</Alert>}
      {!error && need.length > 0 && (
        <Alert severity={need.some((r) => r.st.tone === 'error') ? 'error' : 'warning'} sx={{ mx: 2, mt: 2 }}>
          {need.map((r) => r.s.name).join('、')} 的{[...new Set(need.map((r) => (r.st.kind === 'quota' ? '額度' : '餘額')))].join('或')}不足，建議到帳單頁加值
        </Alert>
      )}
      {!error && !list && <Stack p={2} gap={1}>{[0, 1, 2].map((i) => <Skeleton key={i} height={40} />)}</Stack>}
      {!error && list && !list.length && <Typography sx={{ py: 5, textAlign: 'center', color: 'text.disabled', fontSize: 14 }}>目前沒有依用量計費的服務</Typography>}
      {!error && list && list.length > 0 && (isMobile ? (
        <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, mt: need.length ? 1 : 0 }}>
          {rows.map(({ s, st }) => (
            <Box component="li" key={s.id} sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
              <Stack direction="row" alignItems="center" gap={1}>
                <Box flex={1} minWidth={0}>{name(s)}</Box>
                <StateChip st={st} />
              </Stack>
              <Typography fontSize={12.5} color="text.secondary" mt={0.5}>{Number(s.monthCount) || Number(s.monthTokens) ? `本月 ${usageText(s)}・${twd(s.monthTwd)}` : '本月未使用'}・累計 {twd(s.totalTwd)}</Typography>
              <Stack direction="row" alignItems="flex-end" gap={1} mt={1}>
                <Box flex={1} minWidth={0}><Remaining s={s} st={st} onEdit={() => setEdit(s)} /></Box>
                <BillingLink s={s} compact />
                <IconButton size="small" onClick={() => setEdit(s)} aria-label={`${s.name} 餘額設定`}><EditOutlined fontSize="small" /></IconButton>
              </Stack>
            </Box>
          ))}
        </Box>
      ) : (
        <TableContainer sx={{ mt: need.length ? 1 : 0 }}>
          <Table sx={{ minWidth: 860, '& th': tableHeadCellSx, '& td': { fontSize: 13.5, py: 1.25 } }}>
            <TableHead>
              <TableRow>
                <TableCell>服務</TableCell>
                <TableCell>本月用量</TableCell>
                <TableCell align="right">本月費用</TableCell>
                <TableCell align="right">累計費用</TableCell>
                <TableCell>餘額／額度</TableCell>
                <TableCell>狀態</TableCell>
                <TableCell align="right" sx={{ width: 170 }} />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map(({ s, st }) => (
                <TableRow key={s.id} hover>
                  <TableCell sx={{ maxWidth: 220 }}>{name(s)}{s.lastUsed && <Typography fontSize={12} color="text.disabled">最近使用 {s.lastUsed}</Typography>}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{usageText(s)}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{twd(s.monthTwd)}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{twd(s.totalTwd)}</TableCell>
                  <TableCell><Remaining s={s} st={st} onEdit={() => setEdit(s)} /></TableCell>
                  <TableCell><StateChip st={st} /></TableCell>
                  <TableCell align="right">
                    <Stack direction="row" gap={0.5} justifyContent="flex-end" alignItems="center">
                      <BillingLink s={s} />
                      <Tooltip title="餘額設定"><IconButton size="small" onClick={() => setEdit(s)} aria-label={`${s.name} 餘額設定`}><EditOutlined fontSize="small" /></IconButton></Tooltip>
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      ))}
      {edit && <BalanceDialog svc={edit} api={api} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged(); }} />}
    </Paper>
  );
}
