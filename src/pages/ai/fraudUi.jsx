// 智慧防詐查詢共用：等級色彩、卡片、統計欄、時間格式、風險總覽
import { Box, Paper, Stack, Typography } from '@mui/material';

export const LEVEL = {
  high: { color: '#b91c1c', bg: '#fef2f2', border: '#fecaca' },
  medium: { color: '#b45309', bg: '#fffbeb', border: '#fde68a' },
  low: { color: '#a16207', bg: '#fefce8', border: '#fef08a' },
  insufficient: { color: '#4b5563', bg: '#f9fafb', border: '#e5e7eb' },
};
export const CATEGORIES = [['impersonation', '假冒機關／親友'], ['investment', '假投資'], ['shopping', '假網購／解除分期'], ['loan', '假貸款'], ['romance', '假交友'], ['phishing', '釣魚簡訊／連結'], ['harassment', '騷擾／推銷'], ['other', '其他']];
export const CAT_LABEL = Object.fromEntries(CATEGORIES);
export const SOURCE = { official: { label: '官方紀錄', color: 'primary' }, third_party: { label: '第三方公開資訊', color: 'default' } };
export const when = (t) => (t ? new Date(t).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '—');
export const OFFICIAL_165 = 'https://165.npa.gov.tw/';

export function Card({ title, action, children, sx }) {
  return (
    <Paper variant="outlined" sx={{ borderRadius: 2, p: { xs: 2, sm: 2.5 }, minWidth: 0, ...sx }}>
      {title && <Stack direction="row" alignItems="center" mb={1.5} gap={1}><Typography fontWeight={650} fontSize={15} flex={1}>{title}</Typography>{action}</Stack>}
      {children}
    </Paper>
  );
}
export const Stat = ({ label, children }) => (
  <Box minWidth={0}>
    <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
    <Box sx={{ fontSize: 15, fontWeight: 600, mt: 0.25 }}>{children}</Box>
  </Box>
);


// 風險總覽：左側標題（號碼／網址／訊息），右側等級與分數；children 放下方統計欄
export function Overview({ level, levelLabel, score, caption, title, subtitle, children, footer }) {
  const lv = LEVEL[level];
  return (
    <Paper variant="outlined" sx={{ borderRadius: 2, p: { xs: 2, sm: 2.5 }, borderColor: lv.border, bgcolor: lv.bg }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} gap={{ xs: 1.5, sm: 3 }}>
        <Box flex={1} minWidth={0}>
          {caption && <Typography fontSize={13} color="text.secondary">{caption}</Typography>}
          <Typography fontSize={{ xs: 20, sm: 24 }} fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums', letterSpacing: 0.3, overflowWrap: 'anywhere' }}>{title}</Typography>
          {subtitle && <Typography fontSize={12.5} color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{subtitle}</Typography>}
        </Box>
        <Stack direction="row" alignItems="center" gap={2}>
          <Box textAlign={{ sm: 'right' }}>
            <Typography fontSize={12.5} color="text.secondary">風險等級</Typography>
            <Typography fontSize={22} fontWeight={700} sx={{ color: lv.color }} data-testid="fraud-level">{levelLabel}</Typography>
          </Box>
          <Box sx={{ width: 64, height: 64, borderRadius: '50%', border: 3, borderColor: lv.color, display: 'grid', placeItems: 'center', bgcolor: 'background.paper', flex: 'none' }}>
            <Box textAlign="center"><Typography fontSize={20} fontWeight={700} lineHeight={1.1} sx={{ color: lv.color }} data-testid="fraud-score">{score ?? '—'}</Typography><Typography fontSize={10} color="text.secondary">分</Typography></Box>
          </Box>
        </Stack>
      </Stack>
      {children && <Box sx={{ mt: 2, pt: 2, borderTop: 1, borderColor: lv.border, display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 2 }}>{children}</Box>}
      {footer}
    </Paper>
  );
}
