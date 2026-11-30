// 共用檔案上傳區：拖曳或點擊選擇檔案（鍵盤可操作），也支援整頁拖放由父元件處理
import { useRef, useState } from 'react';
import { Box, Stack, Typography } from '@mui/material';
import UploadFileOutlined from '@mui/icons-material/UploadFileOutlined';

export default function FileDropzone({ accept, onFile, title = '拖曳檔案到這裡，或點擊選擇檔案', hint, minHeight = 240, compact = false, inputLabel = '選擇檔案' }) {
  const input = useRef(null);
  const [drag, setDrag] = useState(false);
  const depth = useRef(0);
  const pick = () => input.current?.click();
  const take = (files) => { const f = files?.[0]; if (f) onFile(f); };
  return (
    <Box role="button" tabIndex={0} aria-label={title} onClick={pick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } }}
      onDragEnter={(e) => { e.preventDefault(); depth.current += 1; setDrag(true); }}
      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
      onDragLeave={() => { depth.current -= 1; if (depth.current <= 0) setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); depth.current = 0; setDrag(false); take(e.dataTransfer.files); }}
      sx={{ minHeight, borderRadius: 3, border: '2px dashed', borderColor: drag ? 'primary.main' : 'divider', bgcolor: drag ? 'primary.light' : 'background.paper',
        display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', cursor: 'pointer', transition: 'all .15s', px: 3, py: compact ? 3 : 4,
        '&:hover, &:focus-visible': { borderColor: 'primary.main', outline: 'none' } }}>
      <Stack alignItems="center" gap={1.25}>
        <Box sx={{ width: 52, height: 52, borderRadius: '50%', bgcolor: 'primary.light', color: 'primary.main', display: 'grid', placeItems: 'center' }}>
          <UploadFileOutlined />
        </Box>
        <Typography fontWeight={600} fontSize={{ xs: 15, sm: 16 }}>{title}</Typography>
        {hint && <Typography fontSize={13} color="text.secondary" sx={{ maxWidth: 460 }}>{hint}</Typography>}
      </Stack>
      <input ref={input} type="file" hidden accept={accept} aria-label={inputLabel}
        onChange={(e) => { take(e.target.files); e.target.value = ''; }} onClick={(e) => e.stopPropagation()} />
    </Box>
  );
}
