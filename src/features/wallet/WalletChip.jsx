// 頁首 AI 點數餘額：低於提醒金額或 7 天內有點數到期時顯示橘色；點擊前往帳號設定的點數紀錄
import { Box, ButtonBase, Tooltip, Typography, alpha } from '@mui/material';
import AccountBalanceWalletOutlined from '@mui/icons-material/AccountBalanceWalletOutlined';
import { useWallet, fmtTwd, daysLeft, fmtLastDay } from './wallet';

export default function WalletChip({ api, onOpen }) {
  const { data } = useWallet(api);
  if (!data) return null;
  const low = data.balance < (data.lowBalance ?? 20);
  const d = daysLeft(data.nextExpiry?.at);
  const soon = d != null && d <= (data.noticeDays ?? 7) && data.nextExpiry.amount > 0;
  const warn = low || soon;
  const tip = (
    <Box sx={{ fontSize: 12.5, lineHeight: 1.7 }}>
      <div>可用點數 {fmtTwd(data.balance)}</div>
      {data.held > 0 && <div>處理中預扣 {fmtTwd(data.held)}</div>}
      {data.debt > 0 && <div>欠款 {fmtTwd(data.debt)}（下次加值先抵扣）</div>}
      {data.nextExpiry && <div>{fmtTwd(data.nextExpiry.amount)} 將於 {fmtLastDay(data.nextExpiry.at)} 後到期{soon ? '，請盡快使用' : ''}</div>}
      {low && <div>餘額偏低，請洽管理員加值</div>}
      <div style={{ opacity: 0.75 }}>點擊查看點數紀錄</div>
    </Box>
  );
  return (
    <Tooltip describeChild title={tip}>
      <ButtonBase onClick={onOpen} aria-label={`AI 點數 ${fmtTwd(data.balance)}${warn ? '（需要注意）' : ''}`}
        sx={{
          gap: 0.75, px: 1.25, height: 32, borderRadius: 999, border: 1, mr: 0.5,
          borderColor: (t) => (warn ? alpha(t.palette.warning.main, 0.5) : t.palette.divider),
          bgcolor: (t) => (warn ? alpha(t.palette.warning.main, 0.08) : 'transparent'),
          color: warn ? 'warning.dark' : 'text.primary', '&:hover': { bgcolor: (t) => (warn ? alpha(t.palette.warning.main, 0.14) : t.palette.action.hover) },
          '&.Mui-focusVisible': { outline: 2, outlineColor: 'primary.main', outlineOffset: 2 },
        }}>
        <AccountBalanceWalletOutlined sx={{ fontSize: 18, color: warn ? 'warning.main' : 'text.secondary' }} />
        <Typography fontSize={13} fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{fmtTwd(data.balance)}</Typography>
      </ButtonBase>
    </Tooltip>
  );
}
