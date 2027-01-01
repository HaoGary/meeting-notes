// 市場情報中心共用版面：區塊、可展開列、核心結論（最多 3 點）
import { Box, ButtonBase, Chip, CircularProgress, Collapse, Stack, Tooltip, Typography } from '@mui/material';
import ScheduleOutlined from '@mui/icons-material/ScheduleOutlined';
import WarningAmberOutlined from '@mui/icons-material/WarningAmberOutlined';
import { fmtTpe, fmtTpeShort } from '../../utils/format';
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown';
import SyncIcon from '@mui/icons-material/Sync';

// 「更新」按鈕圖示：更新中緩慢旋轉（方向與箭頭一致）；系統設定減少動態時不旋轉
export const SyncSpin = ({ spin }) => <SyncIcon sx={spin ? { animation: 'miSpin 1.1s linear infinite', '@keyframes miSpin': { to: { transform: 'rotate(-360deg)' } }, '@media (prefers-reduced-motion: reduce)': { animation: 'none' } } : undefined} />;

export const tone = (v) => (v == null ? 'text.secondary' : v > 0 ? 'success.main' : v < 0 ? 'error.main' : 'text.secondary');
// flat：放在同一張卡片內的區段（上方以線分隔，不再另加外框）
export const Panel = ({ title, hint, children, action, flat }) => (
  <Box component="section" aria-label={title} sx={flat ? { borderTop: 1, borderColor: 'divider' } : { bgcolor: 'background.paper', borderRadius: 1.5, border: 1, borderColor: 'divider', overflow: 'hidden' }}>
    <Stack direction="row" alignItems="center" gap={1} sx={{ px: 2, pt: 1.75, pb: hint ? 0.25 : 1 }}>
      <Typography fontWeight={650} fontSize={15} flex={1}>{title}</Typography>{action}
    </Stack>
    {hint && <Typography fontSize={12} color="text.hint" sx={{ px: 2, pb: 1 }}>{hint}</Typography>}
    {children}
  </Box>
);
// 可展開的一列：名稱、主要數值、變化；展開顯示圖表
export function Row({ id, open, onToggle, name, sub, value, delta, deltaLabel, children }) {
  return (
    <Box sx={{ borderTop: 1, borderColor: 'divider' }}>
      <ButtonBase onClick={onToggle} aria-expanded={open} aria-controls={`${id}-detail`} sx={{ width: '100%', textAlign: 'left', px: 2, py: 1.25, display: 'flex', gap: 1.5, alignItems: 'center', '&:hover': { bgcolor: 'action.hover' } }}>
        <Box flex={1} minWidth={0}>
          <Typography fontSize={14} fontWeight={600} noWrap>{name}</Typography>
          {sub && <Typography fontSize={12} color="text.hint" noWrap>{sub}</Typography>}
        </Box>
        <Box textAlign="right">
          <Typography fontSize={14} fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
          <Typography fontSize={12} sx={{ color: tone(delta), fontVariantNumeric: 'tabular-nums' }}>{deltaLabel}</Typography>
        </Box>
        <KeyboardArrowDown fontSize="small" sx={{ color: 'text.hint', transition: 'transform .2s', transform: open ? 'rotate(180deg)' : 'none' }} />
      </ButtonBase>
      <Collapse in={open} unmountOnExit id={`${id}-detail`}><Box sx={{ px: 2, pb: 1.5 }}>{children}</Box></Collapse>
    </Box>
  );
}


export function Conclusions({ loading, items = [], empty, note }) {
  return (
    <Box component="section" aria-label="核心結論" sx={{ bgcolor: 'primary.light', borderRadius: 1.5, px: 2, py: 1.5 }}>
      <Typography fontSize={13} fontWeight={650} color="primary.dark" mb={0.5}>核心結論</Typography>
      {loading ? <CircularProgress size={16} /> : items.length ? (
        <Box component="ol" sx={{ m: 0, pl: 2.5, '& li': { fontSize: 14, lineHeight: 1.7 } }}>{items.slice(0, 3).map((c) => <li key={typeof c === 'string' ? c : c.key}>{typeof c === 'string' ? c : c.node}</li>)}</Box>
      ) : <Typography fontSize={14} color="text.secondary">{empty}</Typography>}
      {note && <Typography fontSize={11.5} color="text.hint" mt={0.5}>{note}</Typography>}
    </Box>
  );
}

// 統一的小標籤：與系統狀態標籤（StatusChip）同樣的填色樣式，只用顏色區分
const TAG_TONE = { default: ['#eceef1', '#5b6170'], warning: ['#fef3c7', '#92400e'], success: ['#d1fae5', '#065f46'], error: ['#fee2e2', '#991b1b'] };
export const Tag = ({ tone = 'default', children }) => (
  <Chip size="small" label={children} sx={{ bgcolor: TAG_TONE[tone][0], color: TAG_TONE[tone][1], fontWeight: 600, height: 22, fontSize: 12 }} />
);

// 更新時間：時鐘圖示＋時間（12/31 11:49）；細節放在提示框；警示時改用警示圖示
export function UpdatedAt({ at, text, detail = [], warn }) {
  const label = text || (at ? fmtTpeShort(at) : '尚未更新');
  const tip = [at && `更新時間：${fmtTpe(at)}`, ...detail].filter(Boolean);
  const Icon = warn ? WarningAmberOutlined : ScheduleOutlined;
  return (
    <Tooltip title={tip.length ? <Box sx={{ whiteSpace: 'pre-line' }}>{tip.join('\n')}</Box> : ''}>
      <Stack direction="row" alignItems="center" gap={0.5} tabIndex={tip.length ? 0 : -1} aria-label={[`更新：${label}`, ...tip].join('；')} sx={{ color: 'text.hint' }}>
        <Icon sx={{ fontSize: 16, color: warn ? 'warning.main' : 'inherit' }} />
        <Typography fontSize={12.5} noWrap sx={{ fontVariantNumeric: 'tabular-nums' }}>{label}</Typography>
      </Stack>
    </Tooltip>
  );
}
