// 整頁讀取失敗（沒有權限、找不到資料）：保留頁首，顯示錯誤訊息
import { Alert, Box } from '@mui/material';
import PageHeader from './PageHeader';

export default function PageError({ crumbs, title, message, action, icon }) {
  return (
    <Box sx={{ flex: 1 }}>
      <PageHeader crumbs={crumbs} title={title} />
      <Box px={{ xs: 2, md: 3 }}><Alert severity="error" action={action} icon={icon}>{message}</Alert></Box>
    </Box>
  );
}
