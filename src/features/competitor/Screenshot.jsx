// 網站截圖檢視：Desktop／Mobile 切換
// - 正式版：page.shotUrls[device]（signed URL）
// - 預覽模式：沒有真的截圖，以線框示意並明確標示「模擬截圖」
// - 正式版取不到或載入失敗（網址過期、儲存空間暫時無法連線）：顯示「截圖暫時無法載入」，不會誤標為模擬截圖
import { useState } from 'react';
import { IS_SUPABASE } from '../../services/config';
import { Box, Chip, Dialog, DialogContent, DialogTitle, IconButton, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ImageNotSupportedOutlined from '@mui/icons-material/ImageNotSupportedOutlined';

function Wireframe({ page, device }) {
  const m = device === 'mobile';
  const bar = (w, h = 8, c = '#e5e7eb') => <Box sx={{ width: w, height: h, bgcolor: c, borderRadius: 1 }} />;
  const hero = ['home', 'listing'].includes(page.category);
  return (
    <Box sx={{ bgcolor: '#fff', p: m ? 1.25 : 2, display: 'flex', flexDirection: 'column', gap: m ? 1 : 1.5, minHeight: m ? 420 : 300 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between">{bar(m ? 40 : 70, 10, '#c7d2fe')}{m ? bar(18, 12) : <Stack direction="row" gap={1}>{[1, 2, 3, 4].map((i) => <Box key={i}>{bar(36)}</Box>)}</Stack>}</Stack>
      {hero && <Box sx={{ height: m ? 120 : 110, bgcolor: 'primary.light', borderRadius: 1.5 }} />}
      {bar('60%', 14, '#d1d5db')}
      {bar('90%')}{bar('80%')}
      <Box sx={{ display: 'grid', gridTemplateColumns: m ? '1fr' : 'repeat(3, 1fr)', gap: 1 }}>
        {[1, 2, 3].map((i) => <Box key={i} sx={{ height: m ? 56 : 70, border: 1, borderColor: '#e5e7eb', borderRadius: 1.5 }} />)}
      </Box>
      {page.forms > 0 && <Stack gap={0.75}>{[1, 2, 3].map((i) => <Box key={i} sx={{ height: 22, border: 1, borderColor: '#d1d5db', borderRadius: 1 }} />)}{bar(90, 24, '#a5b4fc')}</Stack>}
    </Box>
  );
}

// 手動上傳的截圖沒有實際網址（manual://）：顯示原始網址或「手動上傳截圖」
export const displayUrl = (page) => (page?.source === 'manual' ? page.forUrl || '手動上傳截圖' : page?.url);

export const SHOT_UNAVAILABLE = '截圖暫時無法載入，請重新整理頁面';
function Unavailable({ height = 240 }) {
  return (
    <Stack alignItems="center" justifyContent="center" gap={1} sx={{ height, color: 'text.disabled', px: 2, textAlign: 'center' }}>
      <ImageNotSupportedOutlined /><Typography fontSize={13.5}>{SHOT_UNAVAILABLE}</Typography>
    </Stack>
  );
}

export function ShotFrame({ page, device, maxHeight = 560 }) {
  const m = device === 'mobile';
  const url = page?.shotUrls?.[device];
  const [broken, setBroken] = useState(null); // 載入失敗的網址
  const has = page?.shots?.includes(device);
  return (
    <Box sx={{ mx: 'auto', width: m ? 300 : '100%', maxWidth: '100%', border: 1, borderColor: 'divider', borderRadius: m ? 4 : 2, overflow: 'hidden', bgcolor: '#f9fafb' }}>
      {!m && <Stack direction="row" gap={0.5} alignItems="center" sx={{ px: 1.25, py: 0.75, borderBottom: 1, borderColor: 'divider', bgcolor: '#f3f4f6' }}>
        {['#f87171', '#fbbf24', '#34d399'].map((c) => <Box key={c} sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: c }} />)}
        <Typography fontSize={11.5} color="text.disabled" noWrap title={displayUrl(page)} sx={{ ml: 1, minWidth: 0, flex: 1 }}>{displayUrl(page)}</Typography>
      </Stack>}
      <Box sx={{ maxHeight, overflow: 'auto', position: 'relative' }}>
        {!page || !has ? (
          <Stack alignItems="center" justifyContent="center" gap={1} sx={{ height: 240, color: 'text.disabled' }}>
            <ImageNotSupportedOutlined /><Typography fontSize={13.5}>{page?.status === 'failed' ? '頁面擷取失敗，沒有截圖' : '沒有這個裝置的截圖'}</Typography>
          </Stack>
        ) : url && broken !== url ? (
          <Box component="img" src={url} alt={`${page.title || page.path}（${m ? 'Mobile' : 'Desktop'} 截圖）`} sx={{ width: '100%', display: 'block' }} loading="lazy" onError={() => setBroken(url)} />
        ) : IS_SUPABASE ? <Unavailable /> : (
          <Box sx={{ position: 'relative' }}>
            <Wireframe page={page} device={device} />
            <Chip size="small" label="模擬截圖（預覽模式）" sx={{ position: 'absolute', top: 8, right: 8, height: 20, fontSize: 11.5, bgcolor: 'rgba(17,24,39,.75)', color: '#fff' }} />
          </Box>
        )}
      </Box>
    </Box>
  );
}

export function DeviceToggle({ value, onChange, devices = ['desktop', 'mobile'] }) {
  return (
    <ToggleButtonGroup exclusive size="small" value={value} onChange={(_, v) => v && onChange(v)} aria-label="截圖裝置">
      {devices.map((d) => <ToggleButton key={d} value={d} sx={{ px: 1.5, py: 0.25, fontSize: 12.5 }}>{d === 'desktop' ? 'Desktop' : 'Mobile'}</ToggleButton>)}
    </ToggleButtonGroup>
  );
}

// 依據（引用的頁面）檢視
export function ShotDialog({ page, device: initial = 'desktop', onClose }) {
  const [device, setDevice] = useState(initial);
  return (
    <Dialog open={!!page} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ pr: 6, fontSize: 17, overflowWrap: 'anywhere' }}>
        {page?.title || page?.path}
        <Typography fontSize={12.5} color="text.disabled" noWrap title={displayUrl(page)}>{displayUrl(page)}</Typography>
        <IconButton aria-label="關閉" onClick={onClose} sx={{ position: 'absolute', right: 10, top: 10 }}><CloseIcon fontSize="small" /></IconButton>
      </DialogTitle>
      <DialogContent>
        <Stack direction="row" justifyContent="flex-end" mb={1.5}><DeviceToggle value={device} onChange={setDevice} /></Stack>
        {page && <ShotFrame page={page} device={device} maxHeight={620} />}
      </DialogContent>
    </Dialog>
  );
}
