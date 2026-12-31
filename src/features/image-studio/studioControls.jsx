// AI 圖像工作室：共用小元件（快取圖片、圖層縮圖、區塊標題、下拉、分段切換、參數膠囊）
import { useEffect, useState } from 'react';
import { Box, CircularProgress, InputBase, MenuItem, Select as MuiSelect, Skeleton, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import CheckIcon from '@mui/icons-material/Check';
import ErrorOutline from '@mui/icons-material/ErrorOutline';
import { cachedUrl, cacheable, peek, smallThumb } from './imageCache';

// 已保存的圖：以紀錄 ID 從本機快取讀取（簽名網址每次不同，瀏覽器快取用不上）；thumb＝縮圖最長邊；讀取中顯示骨架
// placeholderThumb：原圖還沒好時先顯示作品牆已有的縮圖（不會出現空白骨架）
export function CachedImg({ cacheId, thumb = 0, placeholderThumb = 0, src, sx, ...rest }) {
  const on = !!cacheId && cacheable(src);
  const first = () => peek(cacheId, thumb) || (placeholderThumb ? peek(cacheId, placeholderThumb) : null);
  const [url, setUrl] = useState(() => (on ? first() : src));
  useEffect(() => {
    if (!on) { setUrl(src); return undefined; }
    let alive = true;
    setUrl(first());
    cachedUrl(cacheId, src, { thumb }).then((u) => alive && setUrl(u));
    return () => { alive = false; };
  }, [cacheId, thumb, src, on]); // eslint-disable-line react-hooks/exhaustive-deps
  return url ? <Box component="img" src={url} sx={sx} {...rest} /> : <Skeleton variant="rectangular" animation="wave" aria-hidden sx={{ width: '100%', height: thumb ? '100%' : 260, borderRadius: 1 }} />;
}
// 圖層列表縮圖：用縮小後的圖顯示（大圖縮成 40px 會讓捲動卡頓）；縮好前先顯示原圖
export function LayerThumb({ src, size = 40, sx, ...rest }) {
  const [url, setUrl] = useState(src);
  useEffect(() => { let alive = true; setUrl(src); smallThumb(src, size * 2).then((u) => alive && setUrl(u)); return () => { alive = false; }; }, [src, size]);
  return <Box component="img" src={url} alt="" decoding="async" sx={{ width: size, height: size, flexShrink: 0, ...sx }} {...rest} />;
}
export function Section({ title, extra, children }) {
  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1}>
        <Typography fontSize={13} fontWeight={600} color="text.secondary">{title}</Typography>{extra}
      </Stack>
      {children}
    </Box>
  );
}
export const Select = ({ label, value, onChange, options }) => (
  <TextField select size="small" label={label} value={value} onChange={(e) => onChange(e.target.value)} fullWidth slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}>
    {options.map(([k, l]) => <MenuItem key={k || 'none'} value={k}>{l}</MenuItem>)}
  </TextField>
);
// 分段切換（灰底膠囊、選中項白底）：各項等寬；白底指示塊以 transform 滑動（系統設定減少動態效果時不動畫）
// fullWidth：滿版均分；保留 ToggleButton 的按鈕語意（aria-pressed）
export function Segmented({ label, value, onChange, options, fullWidth, disabled }) {
  const idx = Math.max(0, options.findIndex(([v]) => v === value));
  return (
    <ToggleButtonGroup exclusive size="small" value={value} onChange={(_, v) => v != null && onChange(v)} disabled={disabled} aria-label={label}
      sx={{ position: 'relative', display: fullWidth ? 'grid' : 'inline-grid', gridTemplateColumns: `repeat(${options.length}, 1fr)`, width: fullWidth ? '100%' : 'auto', bgcolor: 'grey.100', borderRadius: 999, p: '3px',
        '& .MuiToggleButton-root': { position: 'relative', zIndex: 1, border: 0, borderRadius: '999px !important', px: 1.75, height: 30, fontSize: 13, color: 'text.secondary', m: '0 !important', whiteSpace: 'nowrap', bgcolor: 'transparent !important', transition: 'color .2s' },
        '& .MuiToggleButton-root.Mui-selected': { color: 'text.primary', fontWeight: 600 }, '& .MuiToggleButton-root:hover:not(.Mui-selected)': { color: 'text.primary' } }}>
      <Box data-testid="seg-thumb" aria-hidden sx={{ position: 'absolute', zIndex: 0, top: 3, bottom: 3, left: 3, width: `calc((100% - 6px) / ${options.length})`, borderRadius: 999, bgcolor: 'background.paper', boxShadow: '0 1px 2px rgba(0,0,0,.12)', opacity: disabled ? 0.6 : 1,
        transform: `translateX(${idx * 100}%)`, transition: 'transform .22s cubic-bezier(.2,.8,.2,1)', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }} />
      {options.map(([v, l]) => <ToggleButton key={v} value={v}>{l}</ToggleButton>)}
    </ToggleButtonGroup>
  );
}

// 輸入列的參數小按鈕（膠囊樣式的下拉選單）：顯示目前的值；未選（空值）時顯示名稱、較淡；滑過顯示名稱與說明
// 膠囊狀態（下拉選單與按鈕共用）：預設灰底；滑過深一階；展開時淡主色底＋主色字；鍵盤聚焦只有一圈 2px 主色框
export const pillOpen = { bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main' };
export const pillFocus = { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 }; // 內縮：參數列可橫向捲動，外框畫在膠囊內才不會被裁切
export const pillSx = (muted) => ({ height: 32, minHeight: 32, py: 0, lineHeight: 1, borderRadius: 999, bgcolor: 'grey.100', color: muted ? 'text.secondary' : 'text.primary', fontSize: 13, fontWeight: muted ? 400 : 500, px: 1.5, whiteSpace: 'nowrap',
  '&:hover': { bgcolor: 'grey.200' }, '&[aria-expanded="true"], &[aria-expanded="true"]:hover': pillOpen, '&.Mui-focusVisible': pillFocus });
export function ChipSelect({ label, value, onChange, options, hint, strong, disabled }) {
  const empty = value === '' || value == null;
  return (
    <Tooltip describeChild placement="top" disableInteractive title={hint ? `${label}：${hint}` : label}>
      <MuiSelect size="small" value={value ?? ''} onChange={(e) => onChange(e.target.value)} displayEmpty disabled={disabled} inputProps={{ 'aria-label': label }}
        renderValue={(v) => (v === '' || v == null ? label : options.find(([k]) => k === v)?.[1] ?? v)}
        sx={{ ...pillSx(empty), px: 0, flexShrink: 0, ...(strong ? { bgcolor: (t) => alpha(t.palette.primary.main, 0.08), color: 'primary.main', fontWeight: 600, '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.14) } } : {}),
          '& .MuiOutlinedInput-notchedOutline, &:hover .MuiOutlinedInput-notchedOutline, &.Mui-focused .MuiOutlinedInput-notchedOutline': { border: 0 }, '& .MuiSelect-select': { py: 0, pl: 1.5, pr: '28px !important', height: '32px !important', minHeight: 'auto', boxSizing: 'border-box', display: 'flex', alignItems: 'center' }, '& .MuiSelect-icon': { right: 4, fontSize: 20, color: 'inherit' },
          // 與膠囊按鈕相同：展開時淡主色、鍵盤聚焦一圈外框；滑鼠點選後不留外框（不再出現雙層框）
          '& .MuiSelect-select:focus': { bgcolor: 'transparent' }, '&:has(.MuiSelect-select[aria-expanded="true"])': pillOpen, '&:has(.MuiSelect-select:focus-visible)': pillFocus }}>
        {options.map(([k, l]) => <MenuItem key={k || 'none'} value={k} sx={{ fontSize: 14 }}>{l}</MenuItem>)}
      </MuiSelect>
    </Tooltip>
  );
}

// 圖層處理進度的階段標籤（辨識、拆層、合成）
export function StageChip({ id: key, label, status }) {
  return (
    <Box data-testid={`job-stage-${key}`} data-status={status} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, height: 24, borderRadius: 999, fontSize: 12,
      bgcolor: status === 'error' ? (t) => alpha(t.palette.warning.main, 0.12) : status === 'running' ? (t) => alpha(t.palette.primary.main, 0.08) : 'grey.100',
      color: status === 'error' ? 'warning.dark' : status === 'pending' ? 'text.disabled' : 'text.primary' }}>
      {status === 'running' ? <CircularProgress size={11} /> : status === 'done' ? <CheckIcon sx={{ fontSize: 14 }} color="success" /> : status === 'error' ? <ErrorOutline sx={{ fontSize: 14 }} /> : null}{label}
    </Box>
  );
}

// 圖層名稱（第一層與子圖層共用）：雙擊就地編輯；Enter 或離開輸入框儲存、Esc 取消
export function LayerNameCell({ layer: l, name, renaming, setRenaming, onSave }) {
  return (renaming?.id === l.id ? (
    <InputBase autoFocus value={renaming.value} onChange={(e) => setRenaming({ ...renaming, value: e.target.value.slice(0, 30) })} onBlur={onSave}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onSave(); } else if (e.key === 'Escape') { e.preventDefault(); setRenaming(null); } e.stopPropagation(); }}
      inputProps={{ 'aria-label': '圖層名稱', onFocus: (e) => e.target.select() }} sx={{ flex: 1, ml: 0.5, fontSize: 13, px: 0.75, borderRadius: 1, border: 1, borderColor: 'primary.main', bgcolor: 'background.paper' }} />
  ) : (
    <Typography fontSize={13} sx={{ flex: 1, ml: 0.5, minWidth: 0, cursor: l.id ? 'text' : 'default' }} color={l.visible ? 'text.primary' : 'text.disabled'} noWrap data-testid="is-layer-name"
      title={l.id ? '雙擊可重新命名' : undefined} onDoubleClick={() => l.id && setRenaming({ id: l.id, value: name })}>{name}</Typography>
  ));
}
