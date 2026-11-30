// 轉檔頁的步驟區塊（編號、標題、未啟用時淡化）
import { Box, Stack, Typography } from '@mui/material';

export default function Section({ step, title, disabled, children, action }) {
  return (
    <Box sx={{ opacity: disabled ? 0.45 : 1, pointerEvents: disabled ? 'none' : undefined, transition: 'opacity .15s' }} aria-disabled={disabled || undefined}>
      <Stack direction="row" alignItems="center" gap={1} mb={1.25}>
        <Box sx={{ width: 22, height: 22, borderRadius: '50%', bgcolor: disabled ? 'grey.300' : 'primary.main', color: '#fff', fontSize: 12, fontWeight: 700, display: 'grid', placeItems: 'center', flex: 'none' }}>{step}</Box>
        <Typography fontWeight={650} fontSize={15} flex={1}>{title}</Typography>
        {action}
      </Stack>
      {children}
    </Box>
  );
}
