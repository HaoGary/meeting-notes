// 像素圖修復的對照預覽：原始圖片｜轉換結果，兩邊同步縮放與拖曳（滾輪、拖曳、雙指縮放）。
// 結果圖依網格位置對齊原圖（第一格從偏移處開始），放大時保持像素銳利；可在原圖疊加網格線檢查偵測是否正確。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Box, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import Add from '@mui/icons-material/Add';
import Remove from '@mui/icons-material/Remove';
import FitScreenOutlined from '@mui/icons-material/FitScreenOutlined';

const MIN = 0.05, MAX = 64;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const checker = { backgroundColor: '#fff', backgroundImage: 'repeating-conic-gradient(#eceef2 0 25%, #fff 0 50%)', backgroundSize: '16px 16px' };

/**
 * @param {{ originalUrl, resultUrl, width, height, grid: {s, ox, oy, nx, ny}|null, showGrid, layout: 'split'|'original'|'result', busy, empty }} props
 */
export default function PixelCompareViewer({ originalUrl, resultUrl, width, height, grid, showGrid, layout = 'split', busy, empty }) {
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const paneRef = useRef(null);
  const fitted = useRef(true);
  const pointers = useRef(new Map());
  const panes = useRef([]);

  const fit = useCallback(() => {
    const el = paneRef.current;
    if (!el || !width || !height) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    setView({ scale: clamp(Math.min((r.width - 32) / width, (r.height - 32) / height), MIN, MAX), x: 0, y: 0 });
  }, [width, height]);

  useLayoutEffect(() => { fitted.current = true; fit(); }, [originalUrl, fit]);
  useEffect(() => {
    const el = paneRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => { if (fitted.current) fit(); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit, layout]);

  const zoomAt = useCallback((factor, cx = 0, cy = 0) => {
    fitted.current = false;
    setView((v) => {
      const s = clamp(v.scale * factor, MIN, MAX);
      const k = s / v.scale;
      return { scale: s, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
    });
  }, []);

  // 滾輪縮放需 passive: false 才能阻止頁面捲動
  useEffect(() => {
    const onWheel = (e) => {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
    };
    const els = panes.current.filter(Boolean);
    els.forEach((el) => el.addEventListener('wheel', onWheel, { passive: false }));
    return () => els.forEach((el) => el.removeEventListener('wheel', onWheel));
  }, [zoomAt, layout]);

  const onPointerDown = (e) => { e.currentTarget.setPointerCapture?.(e.pointerId); pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); };
  const onPointerMove = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    const prev = pointers.current.get(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const other = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)[1];
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      if (before > 0) {
        const r = e.currentTarget.getBoundingClientRect();
        zoomAt(Math.hypot(a.x - b.x, a.y - b.y) / before, (a.x + b.x) / 2 - r.left - r.width / 2, (a.y + b.y) / 2 - r.top - r.height / 2);
      }
      return;
    }
    fitted.current = false;
    setView((v) => ({ ...v, x: v.x + e.clientX - prev.x, y: v.y + e.clientY - prev.y }));
  };
  const onPointerUp = (e) => pointers.current.delete(e.pointerId);
  const handlers = { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onDoubleClick: () => { fitted.current = true; fit(); } };

  const k = view.scale;
  const w = width * k, h = height * k;
  // 原圖框（以 pane 中心為準）；結果圖放在網格起點，寬高 = 格數 × 區塊大小（超出原圖的部分是補齊的邊緣）
  const frame = { position: 'absolute', left: '50%', top: '50%', width: w, height: h, transform: `translate(calc(-50% + ${view.x}px), calc(-50% + ${view.y}px))`, pointerEvents: 'none' };
  const gridPx = grid ? grid.s * k : 0;
  const paneSx = { position: 'relative', flex: 1, minWidth: 0, minHeight: 0, overflow: 'hidden', ...checker, cursor: 'grab', touchAction: 'none' };
  const label = (text) => (
    <Typography sx={{ position: 'absolute', top: 10, left: 10, zIndex: 1, px: 1, py: 0.25, borderRadius: 1, fontSize: 12, fontWeight: 600,
      bgcolor: 'rgba(255,255,255,.92)', color: 'text.secondary', boxShadow: '0 1px 2px rgba(0,0,0,.08)', pointerEvents: 'none' }}>{text}</Typography>
  );

  return (
    <Box sx={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: '1px', bgcolor: 'divider' }}>
        {layout !== 'result' && (
          <Box ref={(el) => { panes.current[0] = el; if (layout !== 'result') paneRef.current = el; }} sx={paneSx} {...handlers} role="img" aria-label="原始圖片預覽">
            {label('原始圖片')}
            <Box sx={frame}>
              {originalUrl && <Box component="img" src={originalUrl} alt="" draggable={false}
                sx={{ width: '100%', height: '100%', display: 'block', imageRendering: k >= 2 ? 'pixelated' : 'auto', boxShadow: '0 0 0 1px rgba(17,24,39,.08)' }} />}
              {showGrid && grid && gridPx >= 3 && (
                <Box data-testid="pixelfix-grid" sx={{ position: 'absolute', left: grid.ox * k, top: grid.oy * k, width: Math.min(grid.nx * grid.s, width - grid.ox) * k, height: Math.min(grid.ny * grid.s, height - grid.oy) * k,
                  backgroundImage: 'linear-gradient(to right, rgba(79,70,229,.7) 1px, transparent 1px), linear-gradient(to bottom, rgba(79,70,229,.7) 1px, transparent 1px)',
                  backgroundSize: `${gridPx}px ${gridPx}px`, boxShadow: 'inset -1px -1px 0 rgba(79,70,229,.7)' }} />
              )}
            </Box>
            {showGrid && grid && gridPx < 3 && (
              <Typography sx={{ position: 'absolute', left: 10, bottom: 10, px: 1, py: 0.25, borderRadius: 1, fontSize: 12, bgcolor: 'rgba(255,255,255,.92)', color: 'text.secondary', pointerEvents: 'none' }}>
                放大後才顯示網格線
              </Typography>
            )}
          </Box>
        )}
        {layout !== 'original' && (
          <Box ref={(el) => { panes.current[1] = el; if (layout === 'result') paneRef.current = el; }} sx={paneSx} {...handlers} role="img" aria-label="轉換結果預覽">
            {label('轉換結果')}
            {resultUrl && grid ? (
              <Box sx={frame}>
                <Box component="img" src={resultUrl} alt="轉換結果" data-testid="pixelfix-result" draggable={false}
                  sx={{ position: 'absolute', left: grid.ox * k, top: grid.oy * k, width: grid.nx * grid.s * k, height: grid.ny * grid.s * k, maxWidth: 'none',
                    imageRendering: 'pixelated', opacity: busy ? 0.45 : 1, transition: 'opacity .2s', boxShadow: '0 0 0 1px rgba(17,24,39,.08)' }} />
              </Box>
            ) : empty}
          </Box>
        )}
      </Box>

      <Stack direction="row" alignItems="center" gap={0.5}
        sx={{ position: 'absolute', right: 12, bottom: 12, zIndex: 2, p: 0.5, borderRadius: 2, bgcolor: 'rgba(255,255,255,.96)', boxShadow: '0 1px 3px rgba(0,0,0,.12), 0 0 0 1px rgba(0,0,0,.04)' }}>
        <Tooltip title="縮小"><IconButton size="small" aria-label="縮小" onClick={() => zoomAt(1 / 1.25)}><Remove fontSize="small" /></IconButton></Tooltip>
        <Tooltip title="實際大小（100%）">
          <Box component="button" type="button" onClick={() => { fitted.current = false; setView({ scale: 1, x: 0, y: 0 }); }} aria-label="實際大小"
            sx={{ border: 0, bgcolor: 'transparent', font: 'inherit', fontSize: 12, fontVariantNumeric: 'tabular-nums', minWidth: 48, cursor: 'pointer', color: 'text.secondary', borderRadius: 1, py: 0.5, '&:hover': { bgcolor: 'action.hover' } }}>
            {Math.round(k * 100)}%
          </Box>
        </Tooltip>
        <Tooltip title="放大"><IconButton size="small" aria-label="放大" onClick={() => zoomAt(1.25)}><Add fontSize="small" /></IconButton></Tooltip>
        <Tooltip title="符合視窗（雙擊預覽區也可）"><IconButton size="small" aria-label="符合視窗" onClick={() => { fitted.current = true; fit(); }}><FitScreenOutlined fontSize="small" /></IconButton></Tooltip>
      </Stack>
    </Box>
  );
}
