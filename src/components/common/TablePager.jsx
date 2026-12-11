// 共用表格分頁：左側筆數資訊，右側每頁筆數＋頁碼（手機頁碼換到第二列置中）。所有列表共用，確保一致。
import { Box, MenuItem, Pagination, Select, Stack, Typography, useMediaQuery } from '@mui/material';

export function usePaged(rows, page, size) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const p = Math.min(page, pages - 1);
  return { pageRows: rows.slice(p * size, p * size + size), pages, page: p };
}

// 全站統一：每頁筆數選項 10／20／50／100（各列表預設 20）、單位「筆」、沒有資料時不顯示分頁列
export const PAGE_SIZES = [10, 20, 50, 100];
export const DEFAULT_PAGE_SIZE = 20;
export default function TablePager({ count, page, size, onPage, onSize, sizes = PAGE_SIZES, unit = '筆' }) {
  const pages = Math.max(1, Math.ceil(count / size));
  const from = count ? page * size + 1 : 0;
  const to = Math.min(count, (page + 1) * size);
  const narrow = useMediaQuery('(max-width:599.95px)'); // 手機：頁碼精簡（不顯示首末頁鈕、目前頁前後各 0 頁）
  const tiny = useMediaQuery('(max-width:359.95px)'); // 極窄螢幕：筆數資訊縮短，避免換行
  if (!count) return null;
  const range = from === to ? `${from}` : `${from}–${to}`; // 只有一筆時顯示「第 1 筆」
  return (
    // 版面：桌機一列 —— 左「第 1–3 筆，共 3 筆」、右「每頁 [10] 筆」＋頁碼
    // 手機兩列 —— 第一列筆數資訊與每頁筆數左右對齊，第二列頁碼置中（避免三段各自換行、對齊不一）
    <Box sx={{ display: 'grid', alignItems: 'center', columnGap: 2, rowGap: 1.25, px: 2, py: 1.25, borderTop: 1, borderColor: 'divider', bgcolor: 'background.paper',
      gridTemplateColumns: { xs: '1fr auto', sm: '1fr auto auto' }, gridTemplateAreas: { xs: '"info size" "pager pager"', sm: '"info size pager"' } }}>
      <Typography fontSize={13} color="text.secondary" noWrap sx={{ gridArea: 'info', minWidth: 0 }}>
        {tiny ? `${range}，共 ${count} ${unit}` : `第 ${range} ${unit}，共 ${count} ${unit}`}
      </Typography>
      <Stack direction="row" alignItems="center" gap={1} sx={{ gridArea: 'size' }}>
        <Typography fontSize={13} color="text.secondary" noWrap>每頁</Typography>
        <Select size="small" value={size} onChange={(e) => { onSize(+e.target.value); onPage(0); }} inputProps={{ 'aria-label': '每頁筆數' }}
          sx={{ fontSize: 14, height: 40, minHeight: 0, minWidth: 72, bgcolor: '#fff', '.MuiSelect-select': { py: 0.5, pl: 1.5, pr: '30px !important' } }}>
          {sizes.map((s) => <MenuItem key={s} value={s} sx={{ fontSize: 13 }}>{s}</MenuItem>)}
        </Select>
        <Typography fontSize={13} color="text.secondary" noWrap>{unit}</Typography>
      </Stack>
      {pages > 1 && (
        <Pagination count={pages} page={page + 1} onChange={(_, p) => onPage(p - 1)} shape="rounded" size="small" color="primary"
          showFirstButton={!narrow && pages > 5} showLastButton={!narrow && pages > 5} siblingCount={narrow ? 0 : 1} boundaryCount={1}
          getItemAriaLabel={(type, p) => ({ page: `第 ${p} 頁`, first: '第一頁', last: '最後一頁', next: '下一頁', previous: '上一頁' }[type])}
          sx={{ gridArea: 'pager', justifySelf: { xs: 'center', sm: 'end' }, '& .MuiPagination-ul': { flexWrap: 'nowrap' },
            // 手機觸控目標 36px（桌機 30px）
            '& .MuiPaginationItem-root': { fontSize: 13, minWidth: { xs: 36, sm: 30 }, height: { xs: 36, sm: 30 }, mx: { xs: 0.25, sm: 0.375 }, borderRadius: 1.5 }, '& .Mui-selected': { fontWeight: 600 } }} />
      )}
    </Box>
  );
}
