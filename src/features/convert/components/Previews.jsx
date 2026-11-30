// 轉檔結果預覽：圖片、影片、音訊、PDF（PDF.js 繪製前幾頁）、表格、文字
import { useEffect, useRef, useState } from 'react';
import { Box, CircularProgress, Stack, Table, TableBody, TableCell, TableContainer, TableRow, Typography } from '@mui/material';

const CHECKER = 'repeating-conic-gradient(#eef0f3 0% 25%, #fff 0% 50%) 50% / 16px 16px';
const frame = { borderRadius: 2, border: 1, borderColor: 'divider', overflow: 'hidden', bgcolor: 'background.paper' };

function PdfPreview({ url }) {
  const box = useRef(null);
  const [state, setState] = useState({ loading: true, pages: 0 });
  useEffect(() => {
    let cancelled = false; let task = null;
    (async () => {
      try {
        const { loadPdfjs, pdfjsOptions } = await import('../converters/document');
        const pdfjs = await loadPdfjs();
        const data = new Uint8Array(await (await fetch(url)).arrayBuffer());
        task = pdfjs.getDocument(pdfjsOptions(data));
        const doc = await task.promise;
        if (cancelled) return;
        const el = box.current; el.innerHTML = '';
        const n = Math.min(3, doc.numPages);
        for (let i = 1; i <= n; i += 1) {
          const page = await doc.getPage(i);
          if (cancelled) return;
          const vp1 = page.getViewport({ scale: 1 });
          const width = Math.min(el.clientWidth || 480, 640);
          const scale = (width / vp1.width) * Math.min(2, window.devicePixelRatio || 1);
          const vp = page.getViewport({ scale });
          const c = document.createElement('canvas');
          c.width = vp.width; c.height = vp.height;
          c.style.cssText = 'width:100%;display:block;border:1px solid #e5e7eb;border-radius:6px;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.06)';
          c.setAttribute('aria-label', `第 ${i} 頁預覽`);
          el.appendChild(c);
          await page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp }).promise;
        }
        setState({ loading: false, pages: doc.numPages });
      } catch {
        if (!cancelled) setState({ loading: false, pages: 0, error: true });
      }
    })();
    return () => { cancelled = true; task?.destroy(); };
  }, [url]);
  return (
    <Box>
      <Box sx={{ ...frame, bgcolor: '#f3f4f6', p: 1.5, maxHeight: 520, overflow: 'auto' }}>
        {state.loading && <Stack alignItems="center" py={4}><CircularProgress size={24} /></Stack>}
        {state.error && <Typography fontSize={13} color="text.secondary" textAlign="center" py={3}>無法預覽，請下載後開啟</Typography>}
        <Stack ref={box} gap={1.5} />
      </Box>
      {state.pages > 0 && <Typography fontSize={12} color="text.disabled" mt={0.75}>共 {state.pages} 頁{state.pages > 3 ? '，預覽前 3 頁' : ''}</Typography>}
    </Box>
  );
}

function TablePreview({ rows }) {
  const shown = rows.slice(0, 50);
  const cols = Math.min(20, Math.max(0, ...shown.map((r) => r.length)));
  return (
    <Box>
      <TableContainer sx={{ ...frame, maxHeight: 420 }}>
        <Table size="small" stickyHeader sx={{ '& td': { fontSize: 12.5, whiteSpace: 'nowrap', maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', py: 0.75 } }}>
          <TableBody>
            {shown.map((r, i) => (
              <TableRow key={i} sx={i === 0 ? { '& td': { bgcolor: '#f9fafb', fontWeight: 600, position: 'sticky', top: 0 } } : undefined}>
                {Array.from({ length: cols }, (_, c) => <TableCell key={c}>{r[c] ?? ''}</TableCell>)}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <Typography fontSize={12} color="text.disabled" mt={0.75}>共 {rows.length.toLocaleString()} 列{rows.length > 50 ? '，預覽前 50 列' : ''}</Typography>
    </Box>
  );
}

function TextPreview({ text }) {
  const max = 6000;
  return (
    <Box>
      <Box component="pre" sx={{ ...frame, m: 0, p: 1.5, maxHeight: 420, overflow: 'auto', fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'inherit' }}>
        {text.slice(0, max) || '（沒有文字內容）'}
      </Box>
      {text.length > max && <Typography fontSize={12} color="text.disabled" mt={0.75}>共 {text.length.toLocaleString()} 字，預覽前 {max.toLocaleString()} 字</Typography>}
    </Box>
  );
}

export default function ResultPreview({ result }) {
  const { preview = {}, url, target } = result;
  if (preview.kind === 'image') {
    return (
      <Box sx={{ ...frame, background: CHECKER, display: 'grid', placeItems: 'center', p: 1.5, minHeight: 160 }}>
        <Box component="img" src={url} alt="轉檔結果" sx={{ maxWidth: '100%', maxHeight: 420, display: 'block', objectFit: 'contain' }} />
      </Box>
    );
  }
  if (preview.kind === 'video') {
    const can = document.createElement('video').canPlayType(result.blob.type);
    if (!can) return <Typography fontSize={13} color="text.secondary">這個瀏覽器無法直接播放 {target.toUpperCase()}，請下載後用播放器開啟。</Typography>;
    return <Box component="video" src={url} controls playsInline sx={{ ...frame, width: '100%', maxHeight: 420, bgcolor: '#000', display: 'block' }} />;
  }
  if (preview.kind === 'audio') {
    const can = document.createElement('audio').canPlayType(result.blob.type);
    if (!can) return <Typography fontSize={13} color="text.secondary">這個瀏覽器無法直接播放 {target.toUpperCase()}，請下載後用播放器開啟。</Typography>;
    return <Box component="audio" src={url} controls sx={{ width: '100%', display: 'block' }} />;
  }
  if (preview.kind === 'pdf') return <PdfPreview url={url} />;
  if (preview.kind === 'table') return <TablePreview rows={preview.rows} />;
  if (preview.kind === 'text') return <TextPreview text={preview.text} />;
  return <Typography fontSize={13} color="text.secondary">瀏覽器無法預覽 {target.toUpperCase()} 檔，請下載後用播放器開啟。</Typography>;
}
