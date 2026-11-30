// 表單欄位標籤＋提示／錯誤文字（對話框、設定面板共用）
import { Box, Typography } from '@mui/material';

export default function Field({ label, children, hint, error, htmlFor }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      {label && <Typography component={htmlFor ? 'label' : 'div'} htmlFor={htmlFor} fontSize={13} fontWeight={600} color="text.primary" sx={{ display: 'block', mb: '6px' }}>{label}</Typography>}
      {children}
      {(error || hint) && <Typography fontSize={12} color={error ? 'error.main' : 'text.disabled'} mt={0.5}>{error || hint}</Typography>}
    </Box>
  );
}
