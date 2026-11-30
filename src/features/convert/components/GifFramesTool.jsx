// GIF 轉連續圖片（GIF to Frames）：上傳 GIF → 解析影格 → 設定輸出 → 拆解（顯示進度、可取消）→ 縮圖預覽 → 單張／勾選／全部 ZIP 下載
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, FormControlLabel, IconButton, LinearProgress, Slider, Stack, Switch, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import GifBoxOutlined from '@mui/icons-material/GifBoxOutlined';
import CloseIcon from '@mui/icons-material/Close';
import SwapHorizOutlined from '@mui/icons-material/SwapHorizOutlined';
import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined';
import ReplayOutlined from '@mui/icons-material/ReplayOutlined';
import ChevronLeft from '@mui/icons-material/ChevronLeft';
import ChevronRight from '@mui/icons-material/ChevronRight';
import FolderZipOutlined from '@mui/icons-material/FolderZipOutlined';
import LockOutlined from '@mui/icons-material/LockOutlined';
import BurstModeOutlined from '@mui/icons-material/BurstModeOutlined';
import FileDropzone from '../../../components/common/FileDropzone';
import Section from './Section';
import { detectFormat } from '../core/detect';
import { FORMATS, baseName, fmtBytes } from '../core/formats';
import { MANY_FRAMES, MAX_GIF_SIZE, canEncodeWebp, extractFrames, frameName, readGifInfo, zipFrames } from '../converters/gifFrames';

const CHECKER = 'repeating-conic-gradient(#eef0f3 0% 25%, #fff 0% 50%) 50% / 12px 12px';
const STATUS = { empty: ['尚未上傳', 'default'], analyzing: ['解析中', 'default'], ready: ['準備拆解', 'primary'], running: ['拆解中', 'primary'], success: ['拆解完成', 'success'], error: ['拆解失敗', 'error'], fileError: ['無法拆解', 'error'], cancelled: ['已取消', 'warning'] };
const fmtMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(ms % 1000 ? 2 : 0)} 秒` : `${ms} ms`);

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function Lightbox({ frames, index, onClose, onIndex, format, size }) {
  const f = frames[index];
  useEffect(() => {
    if (index == null) return undefined;
    const key = (e) => {
      if (e.key === 'ArrowLeft') onIndex(Math.max(0, index - 1));
      if (e.key === 'ArrowRight') onIndex(Math.min(frames.length - 1, index + 1));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [index, frames.length, onIndex]);
  if (!f) return null;
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth aria-label={`第 ${index + 1} 格放大預覽`}>
      <Stack direction="row" alignItems="center" gap={1} sx={{ px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider' }}>
        <Typography fontWeight={650} fontSize={15} flex={1}>{f.name}</Typography>
        <Typography fontSize={13} color="text.secondary">第 {index + 1} / {frames.length} 格・{f.delay} ms</Typography>
        <IconButton onClick={onClose} aria-label="關閉"><CloseIcon /></IconButton>
      </Stack>
      <Box sx={{ position: 'relative', background: format === 'jpg' ? '#f3f4f6' : CHECKER, display: 'grid', placeItems: 'center', p: 2, minHeight: 280 }}>
        {/* 小尺寸 GIF 放大顯示（最多 4 倍），像素風格保持清晰 */}
        <Box component="img" src={f.url} alt={f.name}
          sx={{ width: `min(100%, ${Math.max(size?.width || 0, Math.min(560, (size?.width || 0) * 4))}px)`, maxHeight: '62vh', objectFit: 'contain', imageRendering: size?.width < 200 ? 'pixelated' : 'auto', display: 'block' }} />
        <IconButton onClick={() => onIndex(index - 1)} disabled={index === 0} aria-label="上一格"
          sx={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', bgcolor: 'rgba(255,255,255,.9)', boxShadow: 1, '&:hover': { bgcolor: '#fff' } }}><ChevronLeft /></IconButton>
        <IconButton onClick={() => onIndex(index + 1)} disabled={index === frames.length - 1} aria-label="下一格"
          sx={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', bgcolor: 'rgba(255,255,255,.9)', boxShadow: 1, '&:hover': { bgcolor: '#fff' } }}><ChevronRight /></IconButton>
      </Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 2, py: 1.25 }}>
        <Typography fontSize={12.5} color="text.disabled">{fmtBytes(f.blob.size)}・可用鍵盤左右鍵切換</Typography>
        <Button variant="contained" startIcon={<FileDownloadOutlined />} onClick={() => saveBlob(f.blob, f.name)}>下載這張</Button>
      </Stack>
    </Dialog>
  );
}

export default function GifFramesTool({ initialFile }) {
  const [file, setFile] = useState(null);
  const [info, setInfo] = useState(null);
  const [status, setStatus] = useState('empty');
  const [error, setError] = useState('');
  const [frames, setFrames] = useState([]);
  const [selected, setSelected] = useState(() => new Set());
  const [view, setView] = useState(null);
  const [zipping, setZipping] = useState(false);
  const [opts, setOpts] = useState({ format: 'png', quality: 90, keepTransparent: true, background: '#ffffff', includeTiming: true });
  const [done, setDone] = useState(null); // 拆解時使用的設定
  const ctrl = useRef(null);
  const seq = useRef(0);
  const runId = useRef(0);
  const replace = useRef(null);
  const urls = useRef([]);
  const webp = useMemo(() => canEncodeWebp(), []);
  useEffect(() => { if (initialFile) pick(initialFile); }, [initialFile]); // eslint-disable-line react-hooks/exhaustive-deps

  const releaseFrames = () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current = []; setFrames([]); setSelected(new Set()); setView(null); };
  useEffect(() => () => { ctrl.current?.abort(); urls.current.forEach((u) => URL.revokeObjectURL(u)); }, []);

  const reset = () => { seq.current += 1; runId.current += 1; ctrl.current?.abort(); releaseFrames(); setFile(null); setInfo(null); setError(''); setStatus('empty'); setDone(null); };

  const pick = async (f) => {
    const n = ++seq.current;
    runId.current += 1;
    ctrl.current?.abort(); releaseFrames(); setDone(null);
    setFile(f); setInfo(null); setError(''); setStatus('analyzing');
    const fail = (msg) => { if (n === seq.current) { setError(msg); setStatus('fileError'); } };
    if (f.size > MAX_GIF_SIZE) return fail(`檔案大小 ${fmtBytes(f.size)} 超過上限 ${fmtBytes(MAX_GIF_SIZE)}`);
    const det = await detectFormat(f);
    if (det.format !== 'gif') return fail(`僅支援 GIF 格式${det.format ? `（這個檔案是 ${FORMATS[det.format].label}）` : ''}`);
    try {
      const i = await readGifInfo(f);
      if (n !== seq.current) return undefined;
      setInfo(i); setStatus('ready');
    } catch (e) { fail(e.message || '無法解析此 GIF'); }
    return undefined;
  };

  const start = useCallback(async () => {
    if (!file || !info || status === 'running') return;
    const fmt = opts.format === 'webp' && !webp ? 'png' : opts.format;
    const id = ++runId.current;
    const c = new AbortController(); ctrl.current?.abort(); ctrl.current = c;
    releaseFrames(); setError(''); setStatus('running');
    const ext = FORMATS[fmt].ext;
    let t = 0;
    const list = [];
    try {
      await extractFrames(file, { format: fmt, quality: opts.quality, background: opts.background, keepTransparent: opts.keepTransparent }, {
        signal: c.signal,
        onFrame: ({ index, blob, delay }) => {
          if (id !== runId.current) return;
          const url = URL.createObjectURL(blob); urls.current.push(url);
          list.push({ index, blob, delay, start: t, url, name: frameName(index, info.frameCount, ext) });
          t += delay;
          // 每 8 格更新一次畫面，避免大量影格時頻繁重繪
          if (list.length % 8 === 0 || list.length === info.frameCount) setFrames([...list]);
        },
      });
      if (id !== runId.current) return;
      setFrames([...list]);
      setDone({ ...opts, format: fmt });
      setStatus('success');
    } catch (e) {
      if (id !== runId.current) return;
      if (e?.name === 'AbortError' || c.signal.aborted) { releaseFrames(); setStatus('cancelled'); } else { setError(e.message || '拆解失敗'); setStatus('error'); }
    } finally { if (ctrl.current === c) ctrl.current = null; }
  }, [file, info, status, opts, webp]);

  const toggle = (i) => setSelected((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  const allOn = frames.length > 0 && selected.size === frames.length;
  const downloadZip = async (list, suffix) => {
    setZipping(true);
    try { saveBlob(await zipFrames(list, { includeTiming: done?.includeTiming, sourceName: file.name }), `${baseName(file.name)}_frames${suffix}.zip`); } finally { setZipping(false); }
  };
  const downloadSelected = () => {
    const list = frames.filter((f) => selected.has(f.index));
    if (list.length === 1) saveBlob(list[0].blob, list[0].name); else downloadZip(list, '_selected');
  };

  const set = (p) => setOpts((o) => ({ ...o, ...p }));
  const running = status === 'running';
  const canStart = !!info && !running && status !== 'analyzing';
  const lossy = opts.format !== 'png';
  const ext = FORMATS[opts.format === 'webp' && !webp ? 'png' : opts.format].ext;
  const changed = done && ['format', 'quality', 'keepTransparent', 'background'].some((k) => done[k] !== opts[k]);
  const [label, color] = STATUS[status];

  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 5fr) minmax(0, 7fr)' } }}>
      <Stack gap={3} sx={{ p: { xs: 2, sm: 3 } }}>
        <Section step={1} title="上傳 GIF">
          {!file ? (
            <FileDropzone accept=".gif,image/gif" onFile={pick} minHeight={200} title="拖曳 GIF 到這裡，或點擊選擇檔案"
              hint={`僅接受 GIF 格式，單檔 ${fmtBytes(MAX_GIF_SIZE)} 以內`} inputLabel="選擇 GIF 檔案" />
          ) : (
            <Box sx={{ border: 1, borderColor: status === 'fileError' ? 'error.light' : 'divider', borderRadius: 2, p: 1.5, bgcolor: 'background.paper' }}>
              <Stack direction="row" alignItems="center" gap={1.5}>
                <Box sx={{ width: 42, height: 42, borderRadius: 1.5, bgcolor: 'primary.light', color: 'primary.main', display: 'grid', placeItems: 'center', flex: 'none' }}><GifBoxOutlined /></Box>
                <Box flex={1} minWidth={0}>
                  <Typography fontWeight={600} fontSize={14} noWrap title={file.name}>{file.name}</Typography>
                  <Typography fontSize={12.5} color="text.secondary">
                    {fmtBytes(file.size)}{info ? `・${info.width} × ${info.height} px・${info.frameCount.toLocaleString()} 格・${fmtMs(info.duration)}` : ''}
                  </Typography>
                </Box>
                <Tooltip title="更換檔案"><span><IconButton onClick={() => replace.current?.click()} disabled={running} aria-label="更換檔案"><SwapHorizOutlined fontSize="small" /></IconButton></span></Tooltip>
                <Tooltip title="移除檔案"><span><IconButton onClick={reset} disabled={running} aria-label="移除檔案"><CloseIcon fontSize="small" /></IconButton></span></Tooltip>
              </Stack>
              {status === 'analyzing' && <Box mt={1.25}><LinearProgress /><Typography fontSize={12} color="text.secondary" mt={0.5}>解析影格數、尺寸與播放時間…</Typography></Box>}
            </Box>
          )}
          <input ref={replace} type="file" hidden accept=".gif,image/gif" aria-label="更換 GIF 檔案" onChange={(e) => { const f = e.target.files?.[0]; if (f) pick(f); e.target.value = ''; }} />
          {status === 'fileError' && <Alert severity="error" sx={{ mt: 1.25 }}>{error}</Alert>}
          {info && !info.complete && status !== 'fileError' && (
            <Alert severity="warning" sx={{ mt: 1.25 }}>這個 GIF 檔案不完整（可能下載中斷），最後幾格可能有缺損。</Alert>
          )}
          {info && info.frameCount > MANY_FRAMES && status !== 'fileError' && (
            <Alert severity="info" sx={{ mt: 1.25 }}>影格較多（{info.frameCount.toLocaleString()} 格），拆解需要一些時間，過程中會顯示進度。</Alert>
          )}
          <Stack direction="row" alignItems="center" gap={0.75} mt={1}>
            <LockOutlined sx={{ fontSize: 14, color: 'text.disabled' }} />
            <Typography fontSize={12} color="text.disabled">檔案只在你的瀏覽器中處理，不會上傳到任何伺服器</Typography>
          </Stack>
        </Section>

        <Section step={2} title="輸出設定" disabled={!info}>
          <Stack gap={2}>
            <Box>
              <Typography fontSize={13} fontWeight={600} mb={0.75}>輸出格式</Typography>
              <ToggleButtonGroup exclusive fullWidth size="small" value={opts.format} onChange={(_, v) => v && set({ format: v })} aria-label="輸出格式"
                sx={{ '& .MuiToggleButton-root': { py: 0.75, fontSize: 13, fontWeight: 600 } }}>
                <ToggleButton value="png">PNG</ToggleButton>
                <ToggleButton value="jpg">JPG</ToggleButton>
                <ToggleButton value="webp" disabled={!webp}>WebP</ToggleButton>
              </ToggleButtonGroup>
              {!webp && <Typography fontSize={12} color="text.disabled" mt={0.5}>這個瀏覽器不支援輸出 WebP</Typography>}
            </Box>
            {lossy && (
              <Box>
                <Typography fontSize={13} fontWeight={600} mb={0.75}>圖片品質</Typography>
                <Stack direction="row" alignItems="center" gap={2} px={1}>
                  <Slider value={opts.quality} min={10} max={100} onChange={(_, v) => set({ quality: v })} aria-label="圖片品質" />
                  <Typography fontSize={14} sx={{ width: 36, textAlign: 'right', flex: 'none' }}>{opts.quality}</Typography>
                </Stack>
              </Box>
            )}
            <Box>
              <Typography fontSize={13} fontWeight={600} mb={0.5}>透明背景</Typography>
              <Stack direction="row" alignItems="center" gap={2} flexWrap="wrap">
                {opts.format !== 'jpg' && <FormControlLabel sx={{ mr: 0 }} control={<Switch checked={opts.keepTransparent} onChange={(e) => set({ keepTransparent: e.target.checked })} />} label={<Typography fontSize={14}>保留透明</Typography>} />}
                {(opts.format === 'jpg' || !opts.keepTransparent) && (
                  <Stack direction="row" alignItems="center" gap={1}>
                    <Typography fontSize={13} color="text.secondary">底色</Typography>
                    <Box component="input" type="color" value={opts.background} onChange={(e) => set({ background: e.target.value })} aria-label="底色"
                      sx={{ width: 40, height: 32, p: 0.25, border: 1, borderColor: 'divider', borderRadius: 1, bgcolor: 'background.paper', cursor: 'pointer' }} />
                  </Stack>
                )}
              </Stack>
              {opts.format === 'jpg' && <Typography fontSize={12} color="text.disabled" mt={0.5}>JPG 不支援透明，透明區域會以底色填滿</Typography>}
            </Box>
            <FormControlLabel sx={{ mr: 0 }} control={<Switch checked={opts.includeTiming} onChange={(e) => set({ includeTiming: e.target.checked })} />}
              label={<Typography fontSize={14}>保留影格時間資訊<Typography component="span" fontSize={12} color="text.disabled">（ZIP 內附 frames.json、frames.csv）</Typography></Typography>} />
            <Box sx={{ px: 1.5, py: 1, borderRadius: 1.5, bgcolor: '#f9fafb', border: 1, borderColor: 'divider' }}>
              <Typography fontSize={12.5} color="text.secondary">
                檔案命名：{info ? `${frameName(0, info.frameCount, ext)}、${info.frameCount > 1 ? `${frameName(1, info.frameCount, ext)} … ${frameName(info.frameCount - 1, info.frameCount, ext)}` : ''}` : `frame_001.${ext}、frame_002.${ext}…`}
              </Typography>
            </Box>
          </Stack>
        </Section>

        <Stack direction="row" gap={1}>
          {running
            ? <Button variant="outlined" color="inherit" onClick={() => ctrl.current?.abort()} startIcon={<CloseIcon />} sx={{ borderColor: 'divider' }}>取消拆解</Button>
            : <Button variant="contained" size="large" onClick={start} disabled={!canStart} startIcon={status === 'success' ? <ReplayOutlined /> : undefined} sx={{ minWidth: 160 }}>
              {['success', 'error', 'cancelled'].includes(status) ? '重新拆解' : '開始拆解'}
            </Button>}
          {changed && status === 'success' && <Typography fontSize={12.5} color="warning.main" alignSelf="center">設定已變更，按「重新拆解」套用</Typography>}
        </Stack>
      </Stack>

      <Box sx={{ p: { xs: 2, sm: 3 }, bgcolor: '#fafbfc', borderTop: { xs: '1px solid #e5e7eb', lg: 'none' }, borderLeft: { lg: '1px solid #e5e7eb' }, minWidth: 0 }}>
        <Stack direction="row" alignItems="center" gap={1} mb={1.5}>
          <Typography fontWeight={650} fontSize={15} flex={1}>影格預覽</Typography>
          <Chip size="small" label={label} color={color} variant={['empty', 'analyzing'].includes(status) ? 'outlined' : 'filled'} data-testid="frames-status" />
        </Stack>

        {running && info && (
          <Stack gap={1} mb={2} aria-live="polite">
            <Stack direction="row" justifyContent="space-between" alignItems="baseline">
              <Typography fontWeight={600} fontSize={14}>已拆解 {frames.length.toLocaleString()} / {info.frameCount.toLocaleString()} 格</Typography>
              <Typography fontWeight={700} fontSize={20} color="primary.main" aria-label="拆解進度">{Math.round((frames.length / info.frameCount) * 100)}%</Typography>
            </Stack>
            <LinearProgress variant="determinate" value={(frames.length / info.frameCount) * 100} sx={{ height: 8, borderRadius: 4 }} />
          </Stack>
        )}
        {status === 'error' && (
          <Stack gap={1.5} mb={2}>
            <Alert severity="error"><Typography fontWeight={600} fontSize={14}>拆解失敗</Typography><Typography fontSize={13.5}>{error}</Typography></Alert>
            <Box><Button variant="outlined" startIcon={<ReplayOutlined />} onClick={start}>重新拆解</Button></Box>
          </Stack>
        )}
        {status === 'cancelled' && <Alert severity="warning" sx={{ mb: 2 }}>已取消拆解，暫存的圖片已釋放。</Alert>}

        {status === 'success' && (
          <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} gap={1} mb={1.5}>
            <Stack direction="row" alignItems="center" gap={0.5} flex={1}>
              <Checkbox size="small" checked={allOn} indeterminate={selected.size > 0 && !allOn} sx={{ ml: -1 }}
                onChange={() => setSelected(allOn ? new Set() : new Set(frames.map((f) => f.index)))} inputProps={{ 'aria-label': '全選' }} />
              <Typography fontSize={13} color="text.secondary">共 {frames.length.toLocaleString()} 張・{done.format.toUpperCase()}{selected.size ? `・已選 ${selected.size} 張` : ''}</Typography>
            </Stack>
            <Stack direction="row" gap={1}>
              <Button variant="outlined" size="small" disabled={!selected.size || zipping} onClick={downloadSelected} startIcon={<FileDownloadOutlined />}>下載所選{selected.size ? `（${selected.size}）` : ''}</Button>
              <Button variant="contained" size="small" disabled={zipping} onClick={() => downloadZip(frames, '')} startIcon={<FolderZipOutlined />}>{zipping ? '打包中…' : '全部下載 ZIP'}</Button>
            </Stack>
          </Stack>
        )}

        {frames.length > 0 ? (
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))', gap: 1.25, maxHeight: { lg: 640 }, overflow: 'auto', p: 0.25 }} role="list" aria-label="影格縮圖">
            {frames.map((f) => {
              const on = selected.has(f.index);
              return (
                <Box key={f.index} role="listitem" sx={{ position: 'relative', borderRadius: 1.5, border: 1.5, borderColor: on ? 'primary.main' : 'divider', bgcolor: 'background.paper', overflow: 'hidden',
                  '&:hover .frame-dl': { opacity: 1 } }}>
                  <Box component="button" type="button" onClick={() => setView(f.index)} aria-label={`放大預覽第 ${f.index + 1} 格`}
                    sx={{ display: 'block', width: '100%', p: 0, border: 0, cursor: 'zoom-in', aspectRatio: info ? `${info.width} / ${info.height}` : '1', maxHeight: 140,
                      background: done?.format === 'jpg' || (done && !done.keepTransparent) ? '#fff' : CHECKER }}>
                    <Box component="img" src={f.url} alt={f.name} loading="lazy" sx={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
                  </Box>
                  {status === 'success' && (
                    <>
                      <Checkbox size="small" checked={on} onChange={() => toggle(f.index)} inputProps={{ 'aria-label': `選取第 ${f.index + 1} 格` }}
                        sx={{ position: 'absolute', top: 2, left: 2, p: 0.5, bgcolor: 'rgba(255,255,255,.85)', borderRadius: 1, '&:hover': { bgcolor: '#fff' } }} />
                      <IconButton className="frame-dl" size="small" onClick={() => saveBlob(f.blob, f.name)} aria-label={`下載第 ${f.index + 1} 格`}
                        sx={{ position: 'absolute', top: 2, right: 2, p: 0.5, opacity: { xs: 1, md: 0 }, transition: 'opacity .15s', bgcolor: 'rgba(255,255,255,.9)', '&:hover': { bgcolor: '#fff' } }}>
                        <FileDownloadOutlined sx={{ fontSize: 16 }} />
                      </IconButton>
                    </>
                  )}
                  <Stack direction="row" justifyContent="space-between" sx={{ px: 1, py: 0.5, borderTop: 1, borderColor: 'divider' }}>
                    <Typography fontSize={12} fontWeight={600}>#{String(f.index + 1).padStart(3, '0')}</Typography>
                    <Typography fontSize={11.5} color="text.disabled">{f.delay} ms</Typography>
                  </Stack>
                </Box>
              );
            })}
          </Box>
        ) : !running && status !== 'error' && (
          <Stack alignItems="center" justifyContent="center" textAlign="center" gap={1} sx={{ py: { xs: 4, lg: 8 }, color: 'text.secondary' }}>
            <BurstModeOutlined sx={{ fontSize: 40, color: 'text.disabled' }} />
            <Typography fontSize={14}>{!file ? '請先選擇 GIF 檔案' : status === 'ready' || status === 'cancelled' ? '按「開始拆解」後，所有影格會依序顯示在這裡' : '上傳 GIF 後即可拆解'}</Typography>
            <Typography fontSize={12.5} color="text.disabled">可單張下載、勾選多張下載，或全部打包成 ZIP</Typography>
          </Stack>
        )}
      </Box>
      {view != null && <Lightbox frames={frames} index={view} onIndex={setView} onClose={() => setView(null)} format={done?.format} size={info} />}
    </Box>
  );
}
