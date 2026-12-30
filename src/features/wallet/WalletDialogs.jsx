// 管理員：為使用者加值或調整 AI 點數，並查看該使用者的點數紀錄
import { useEffect, useState } from 'react';
import { Alert, Box, Button, InputAdornment, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { AppDialog, useToast } from '../../components/common/ui';
import WalletLedger from './WalletLedger';
import { fmtTwd, fmtLastDay, notifyWallet } from './wallet';

const Label = ({ htmlFor, children }) => <Typography component="label" htmlFor={htmlFor} fontSize={13} fontWeight={600} sx={{ display: 'block', mb: 1, color: 'text.primary' }}>{children}</Typography>;

export function WalletManageDialog({ open, onClose, api, user, summary, currentUserId, onSaved }) {
  const toast = useToast();
  const [mode, setMode] = useState('topup');
  const [sign, setSign] = useState(1);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(0);
  useEffect(() => { if (open) { setMode('topup'); setSign(1); setAmount(''); setNote(''); setErr(null); } }, [open, user?.id]);
  const n = Number(amount);
  const valid = amount !== '' && Number.isFinite(n) && n > 0 && Math.round(n * 100) / 100 === n && n <= 100000 && (mode === 'topup' ? n >= 1 : true);
  const needNote = mode === 'adjust' && !note.trim();
  const submit = async () => {
    setErr(null); setBusy(true);
    try {
      const r = mode === 'topup' ? await api.wallet.topup(user.id, n, note.trim()) : await api.wallet.adjust(user.id, sign * n, note.trim());
      toast(`${mode === 'topup' ? '已加值' : '已調整'} ${fmtTwd(mode === 'topup' ? n : sign * n, { sign: true })}，目前餘額 ${fmtTwd(r.balance)}`);
      setAmount(''); setNote(''); setKey((k) => k + 1);
      onSaved?.(user.id, r);
      if (user.id === currentUserId) notifyWallet(r);
    } catch (e) { setErr(e.message || '儲存失敗'); } finally { setBusy(false); }
  };
  return (
    <AppDialog open={open} onClose={onClose} maxWidth="sm" title={`AI 點數：${user?.name ?? ''}`}
      actions={<><Button color="inherit" onClick={onClose}>關閉</Button><Button variant="contained" onClick={submit} disabled={!valid || needNote || busy}>{mode === 'topup' ? '加值' : '調整'}</Button></>}>
      <Stack gap={2} pt={0.5}>
        {summary && (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 3, rowGap: 0.5, fontSize: 13 }}>
            <span>可用 <b style={{ color: 'inherit' }}>{fmtTwd(summary.balance)}</b></span>
            {summary.held > 0 && <span>處理中預扣 {fmtTwd(summary.held)}</span>}
            {summary.debt > 0 && <span>欠款 {fmtTwd(summary.debt)}</span>}
            {summary.nextExpiry && <span>{fmtTwd(summary.nextExpiry.amount)} 於 {fmtLastDay(summary.nextExpiry.at)} 後到期</span>}
          </Box>
        )}
        <ToggleButtonGroup exclusive size="small" value={mode} onChange={(_, v) => v && setMode(v)} aria-label="操作">
          <ToggleButton value="topup" sx={{ px: 2 }}>加值</ToggleButton>
          <ToggleButton value="adjust" sx={{ px: 2 }}>調整</ToggleButton>
        </ToggleButtonGroup>
        {mode === 'adjust' && (
          <ToggleButtonGroup exclusive size="small" value={sign} onChange={(_, v) => v && setSign(v)} aria-label="調整方向">
            <ToggleButton value={1} sx={{ px: 2 }}>補點數</ToggleButton>
            <ToggleButton value={-1} sx={{ px: 2 }}>扣回</ToggleButton>
          </ToggleButtonGroup>
        )}
        <Box>
          <Label htmlFor="wallet-amount">金額</Label>
          <TextField id="wallet-amount" fullWidth type="number" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={mode === 'topup' ? '例如 100' : '例如 10'}
            slotProps={{ input: { startAdornment: <InputAdornment position="start">NT$</InputAdornment> }, htmlInput: { min: mode === 'topup' ? 1 : 0.01, max: 100000, step: 0.01, inputMode: 'decimal' }, formHelperText: { sx: { mx: 0, mt: 0.75 } } }}
            helperText={mode === 'topup' ? '1 點＝NT$1；效期 1 個月（到下個月同日），未用完到期失效、不退款；有欠款時先抵扣' : sign > 0 ? '補點數的效期同加值' : '扣回金額不可超過可用點數'} />
        </Box>
        <Box>
          <Label htmlFor="wallet-note">{mode === 'adjust' ? '原因（必填）' : '備註（選填）'}</Label>
          <TextField id="wallet-note" fullWidth value={note} onChange={(e) => setNote(e.target.value)} placeholder={mode === 'adjust' ? '例如：生成異常補償' : '例如：12 月加值'}
            slotProps={{ htmlInput: { maxLength: 200 } }} />
        </Box>
        {err && <Alert severity="error">{err}</Alert>}
        <Box>
          <Typography fontSize={13} fontWeight={600} mb={1} color="text.primary">點數紀錄</Typography>
          {user && <WalletLedger api={api} userId={user.id} refreshKey={key} maxHeight={280} />}
        </Box>
      </Stack>
    </AppDialog>
  );
}
