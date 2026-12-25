// 文件工具 › 像素圖修復（True Pixel）：把 AI 生成的「偽像素圖」還原成每格一色的真像素圖。
// 偵測與取色在瀏覽器的 Web Worker 執行，圖片不會上傳；演算法移植自 revoltl/ruivo-true-pixel（MIT）。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, CircularProgress, FormControlLabel, LinearProgress, Link, Stack, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined';
import UploadFileOutlined from '@mui/icons-material/UploadFileOutlined';
import ImageOutlined from '@mui/icons-material/ImageOutlined';
import LockOutlined from '@mui/icons-material/LockOutlined';
import PageHeader from '../../components/common/PageHeader';
import { useToast } from '../../components/common/ui';
import PixelCompareViewer from '../../features/pixelfix/components/PixelCompareViewer';
import PixelParamsPanel, { PALETTES, SCALES } from '../../features/pixelfix/components/PixelParamsPanel';
import { ACCEPT, MAX_FILE_MB, MAX_SIDE, disposeExporter, exportPng, loadImageFile, maxScaleFor, releaseImage, toPngBlob } from '../../features/pixelfix/engine/image';
import { PixelFixClient, STAGES, paramsKey } from '../../features/pixelfix/engine/PixelFixClient';

const fmtBytes = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(2)} MB` : `${Math.max(0.1, b / 1024).toFixed(1)} KB`);
const fmtNum = (v) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100));
const fmtMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} 秒` : `${Math.round(ms)} ms`);
const PARAMS_KEY = 'mn-pixelfix-params';
const MIN_PROMINENCE = 1.6;
const MIN_SUGGEST = 1; // 可信度低於 1：完全沒有網格證據（例如純色圖），不建議區塊大小
const DEFAULT_PARAMS = { blockSize: 0, offsetX: -1, offsetY: -1, reduce: 'mode', merge: 3, palette: 0, scale: 1, minS: 4, maxS: 128 };

// 讀回上次的參數（只保留與圖片無關的設定，且型別、範圍要正確）
function loadParams() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(PARAMS_KEY) || '{}') || {}; } catch { /* 使用預設 */ }
  const D = DEFAULT_PARAMS;
  const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
  const minS = int(saved.minS, 2, 512, D.minS);
  return {
    ...D,
    reduce: ['mode', 'median', 'mean', 'center'].includes(saved.reduce) ? saved.reduce : D.reduce,
    merge: int(saved.merge, 0, 32, D.merge),
    palette: PALETTES.includes(saved.palette) ? saved.palette : D.palette,
    scale: SCALES.includes(saved.scale) ? saved.scale : D.scale,
    minS, maxS: int(saved.maxS, minS, 512, Math.max(minS, D.maxS)),
  };
}

function DropZone({ onPick, dragging }) {
  return (
    <Box role="button" tabIndex={0} onClick={onPick} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onPick())}
      aria-label="選擇或拖曳圖片"
      sx={{ flex: 1, minHeight: 320, m: { xs: 1.5, md: 3 }, borderRadius: 3, border: '2px dashed', borderColor: dragging ? 'primary.main' : 'divider',
        bgcolor: dragging ? 'primary.light' : 'background.paper', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center',
        cursor: 'pointer', transition: 'all .15s', '&:hover, &:focus-visible': { borderColor: 'primary.main', outline: 'none' } }}>
      <Stack alignItems="center" gap={1.25} px={3}>
        <Box sx={{ width: 56, height: 56, borderRadius: '50%', bgcolor: 'primary.light', color: 'primary.main', display: 'grid', placeItems: 'center' }}><UploadFileOutlined /></Box>
        <Typography fontWeight={600} fontSize={16}>拖曳圖片到這裡，或點擊選擇檔案</Typography>
        <Typography fontSize={13} color="text.secondary">支援 PNG、JPG、WebP，單檔 {MAX_FILE_MB} MB、長寬 {MAX_SIDE} px 以內。也可以直接貼上（Ctrl / ⌘ + V）</Typography>
        <Stack direction="row" alignItems="center" gap={0.5} sx={{ color: 'text.disabled', fontSize: 12, mt: 0.5 }}>
          <LockOutlined sx={{ fontSize: 14 }} />圖片只在你的瀏覽器中處理，不會上傳到任何伺服器
        </Stack>
      </Stack>
    </Box>
  );
}

export default function PixelFixPage() {
  const toast = useToast();
  const clientRef = useRef(null);
  if (!clientRef.current) clientRef.current = new PixelFixClient();
  const client = clientRef.current;

  const [image, setImage] = useState(null);
  const [params, setParams] = useState(loadParams);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [job, setJob] = useState(null); // { stage, pct, started }
  const [elapsed, setElapsed] = useState(0);
  const [cancelled, setCancelled] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [layout, setLayout] = useState('split');
  const [showGrid, setShowGrid] = useState(false);
  const [smallUrl, setSmallUrl] = useState(null);
  const [outBytes, setOutBytes] = useState(null);
  const [stale, setStale] = useState(false); // 取消後畫面仍是上一次的結果
  const outRef = useRef(null); // 目前倍數的輸出 PNG：{ small, scale, blob }，下載直接使用
  const openSeq = useRef(0); // 連續選圖時只採用最後一張
  const fileInput = useRef(null);
  const imageRef = useRef(null); imageRef.current = image;
  const paramsRef = useRef(params); paramsRef.current = params;

  useEffect(() => () => { client.dispose(); disposeExporter(); }, [client]);
  // 換圖或離開頁面時釋放舊圖片與快取
  useEffect(() => () => { releaseImage(image); client.forget(image); }, [image, client]);
  useEffect(() => {
    const { reduce, merge, palette, scale, minS, maxS } = params;
    try { localStorage.setItem(PARAMS_KEY, JSON.stringify({ reduce, merge, palette, scale, minS, maxS })); } catch { /* 無法儲存時忽略 */ }
  }, [params]);
  useEffect(() => {
    if (!job) return undefined;
    const t = setInterval(() => setElapsed(performance.now() - job.started), 100);
    return () => clearInterval(t);
  }, [job]);

  const runningRef = useRef(null); // 進行中的「圖片|參數」，避免同一組參數重複啟動
  const run = useCallback(async (img, p) => {
    if (!img) return;
    setError(null); setCancelled(false);
    const current = () => img === imageRef.current;
    const hit = client.cached(img, p);
    if (hit) { if (client.pending) client.cancel(); setJob(null); setStale(false); setResult({ ...hit, cached: true }); return; }
    const key = `${img.key}|${paramsKey(p)}`;
    runningRef.current = key;
    setJob({ stage: 'load', pct: 0, started: performance.now() });
    setElapsed(0);
    try {
      const r = await client.run(img, p, { onProgress: (stage, pct) => setJob((j) => j && { ...j, stage, pct }) });
      if (!current()) return;
      setResult(r);
      setStale(false);
      setJob(null);
    } catch (e) {
      if (e.code === 'CANCELLED' || !current()) return;
      setJob(null);
      setError(e.message || '處理失敗');
    } finally {
      if (runningRef.current === key) runningRef.current = null;
    }
  }, [client]);

  const cancel = () => { if (client.cancel()) { runningRef.current = null; setJob(null); setCancelled(true); setStale(!!result); } };

  const openFile = async (file) => {
    const seq = ++openSeq.current;
    if (job) client.cancel();
    setJob(null);
    try {
      const img = await loadImageFile(file);
      // 解碼期間又選了別張圖：這張作廢並釋放（大圖解碼較慢，不能蓋掉後選的圖）
      if (seq !== openSeq.current) { releaseImage(img); return; }
      imageRef.current = img;
      setImage(img); setResult(null); setError(null); setCancelled(false); setStale(false);
      // 換圖時區塊大小與偏移回到自動偵測（每張圖不同）
      const p = { ...paramsRef.current, blockSize: 0, offsetX: -1, offsetY: -1 };
      setParams(p);
      run(img, p);
    } catch (e) {
      if (seq !== openSeq.current) return;
      if (imageRef.current) toast(e.message, 'error'); else setError(e.message);
    }
  };

  // 參數變更（放大倍數除外）延遲重新處理，連續調整只算最後一次
  const processKey = paramsKey(params);
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return undefined; }
    if (!imageRef.current || runningRef.current === `${imageRef.current.key}|${processKey}`) return undefined;
    const t = setTimeout(() => run(imageRef.current, paramsRef.current), 250);
    return () => clearTimeout(t);
  }, [processKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // 拖曳上傳（整個頁面）與貼上
  useEffect(() => {
    const onPaste = (e) => {
      const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
      if (f) { e.preventDefault(); openFile(f); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });
  const dropHandlers = {
    onDragOver: (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); setDragging(true); } },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); },
    onDrop: (e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files?.[0]; if (f) openFile(f); },
  };

  const small = result?.small || null;
  const maxScale = small ? maxScaleFor(small.nx, small.ny) : 64;
  const scale = Math.min(params.scale, maxScale);

  // 結果預覽用小圖 PNG（每格一個像素，顯示時以 pixelated 放大）
  useEffect(() => {
    if (!small) { setSmallUrl(null); return undefined; }
    let url = null; let live = true;
    toPngBlob(small.data, small.nx, small.ny).then((b) => { if (!live) return; url = URL.createObjectURL(b); setSmallUrl(url); });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [small]);
  // 輸出 PNG 在背景產生（依目前的放大倍數），檔案大小與下載共用同一份
  useEffect(() => {
    setOutBytes(null); outRef.current = null;
    if (!small) return undefined;
    const ctrl = new AbortController();
    const t = setTimeout(() => exportPng(small, scale, ctrl.signal).then((blob) => {
      if (ctrl.signal.aborted) return;
      outRef.current = { small, scale, blob };
      setOutBytes(blob.size);
    }).catch(() => {}), 150);
    // 倍數或結果改變：還沒開始的取消排程，進行中的停止
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [small, scale]);

  const download = async () => {
    if (!small) return;
    try {
      const hit = outRef.current;
      const blob = hit && hit.small === small && hit.scale === scale ? hit.blob : await exportPng(small, scale);
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: `${image.name}-pixel.png` });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast(e.message || '無法產生 PNG', 'error');
    }
  };

  const busy = !!job;
  const detect = result?.detect;
  const failed = result && !small && detect && !detect.detected;
  // 網格預覽：已有結果用實際使用的網格；偵測失敗時顯示最可能的候選，方便判斷
  const grid = useMemo(() => {
    const g = result?.used || (failed && detect.blockSize ? { s: detect.blockSize, ox: detect.offsetX, oy: detect.offsetY } : null);
    if (!g || !image) return null;
    return { ...g, nx: Math.ceil((image.width - g.ox) / g.s), ny: Math.ceil((image.height - g.oy) / g.s) };
  }, [result, failed, detect, image]);

  const emptyState = (
    // 預覽區會擷取指標做拖曳；提示內容自己接收點擊，按鈕才按得到
    <Stack alignItems="center" justifyContent="center" sx={{ position: 'absolute', inset: 0, color: 'text.disabled', gap: 1, px: 3, textAlign: 'center', pointerEvents: 'none', '& > *': { pointerEvents: 'auto' } }}
      onPointerDown={(e) => e.stopPropagation()}>
      {busy ? <><CircularProgress size={28} /><Typography fontSize={13}>處理中…</Typography></>
        : failed ? (
          <Alert severity="warning" data-testid="pixelfix-detect-failed" sx={{ maxWidth: 440, textAlign: 'left' }}
            action={detect.blockSize > 0 && detect.confidence >= MIN_SUGGEST && <Button size="small" color="inherit" sx={{ whiteSpace: 'nowrap' }} onClick={() => setParams((p) => ({ ...p, blockSize: Math.min(detect.blockSize, image.width, image.height), offsetX: -1, offsetY: -1 }))}>改用 {detect.blockSize} px</Button>}>
            {detect.blockSize > 0 && detect.confidence >= MIN_SUGGEST
              ? <>找不到可靠的像素網格（可信度 {detect.confidence.toFixed(2)}，需達 {MIN_PROMINENCE.toFixed(1)}），為避免產生錯誤的結果，這次沒有轉換。最可能的區塊大小是 {detect.blockSize} px，可開啟「顯示網格」檢查，或在右側改為手動設定區塊大小。</>
              : <>圖片中沒有可辨識的網格（可信度 {detect.confidence.toFixed(2)}），可能是純色、照片或非像素風格的圖片，或圖片太小。若確定是像素圖，請在右側改為手動設定區塊大小。</>}
            <Box component="span" sx={{ display: 'block', mt: 0.5, color: 'text.secondary' }}>如果圖片本身已是每格 1 px 的像素圖，不需要轉換。</Box>
          </Alert>
        ) : cancelled ? (
          <Stack alignItems="center" gap={1}>
            <Typography fontSize={13}>已取消處理</Typography>
            <Button size="small" variant="outlined" onClick={() => run(image, params)}>重新處理</Button>
          </Stack>
        ) : null}
    </Stack>
  );

  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: { xs: 'auto', md: 'hidden' } }} {...dropHandlers}>
      <PageHeader crumbs={[{ label: '文件工具' }, { label: '像素圖修復' }]} title="像素圖修復"
        subtitle="把 AI 生成、邊緣模糊的偽像素圖，依像素網格還原成每格一色的真像素圖。"
        actions={image && (
          <>
            <Button variant="outlined" color="inherit" startIcon={<ImageOutlined />} onClick={() => fileInput.current?.click()}
              sx={{ borderColor: 'divider', display: { xs: 'none', sm: 'inline-flex' } }}>更換圖片</Button>
            <Button variant="contained" startIcon={<FileDownloadOutlined />} disabled={!small || busy} onClick={download}>下載 PNG</Button>
          </>
        )} />
      <input ref={fileInput} type="file" hidden accept={ACCEPT.join(',')} data-testid="pixelfix-file"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) openFile(f); }} />

      {!image ? (
        <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {error && <Alert severity="error" sx={{ mx: { xs: 1.5, md: 3 } }} onClose={() => setError(null)}>{error}</Alert>}
          <DropZone onPick={() => fileInput.current?.click()} dragging={dragging} />
        </Box>
      ) : (
        <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: { xs: 'column', md: 'row' }, borderTop: 1, borderColor: 'divider' }}>
          {/* 預覽區 */}
          <Box sx={{ position: 'relative', flex: 1, minWidth: 0, minHeight: { xs: '62vh', md: 0 }, display: 'flex', flexDirection: 'column' }}>
            {dragging && (
              <Box sx={{ position: 'absolute', inset: 8, zIndex: 5, border: '2px dashed', borderColor: 'primary.main', borderRadius: 2, bgcolor: 'rgba(238,242,255,.85)', display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
                <Typography fontWeight={600} color="primary.main">放開以更換圖片</Typography>
              </Box>
            )}
            <Stack direction="row" alignItems="center" columnGap={1.5} sx={{ px: 2, minHeight: 48, borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper', flexWrap: 'wrap' }}>
              <Typography fontSize={13.5} fontWeight={600} noWrap sx={{ minWidth: 0, maxWidth: { xs: '100%', sm: 240 } }} title={image.name}>{image.name}</Typography>
              <Box flex={1} />
              <FormControlLabel sx={{ mr: 0, '& .MuiFormControlLabel-label': { fontSize: 13 } }} label="顯示網格"
                control={<Checkbox size="small" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} disabled={!grid} />} />
              <ToggleButtonGroup size="small" exclusive value={layout} onChange={(_, v) => v && setLayout(v)} aria-label="預覽版面"
                sx={{ '& .MuiToggleButton-root': { px: 1.25, py: 0.25, fontSize: 12.5 } }}>
                <ToggleButton value="split">左右對照</ToggleButton>
                <ToggleButton value="original">原圖</ToggleButton>
                <ToggleButton value="result">結果</ToggleButton>
              </ToggleButtonGroup>
            </Stack>
            {busy && <LinearProgress variant="determinate" value={job.pct} sx={{ height: 3 }} aria-label="處理進度" />}

            <PixelCompareViewer originalUrl={image.url} resultUrl={smallUrl} width={image.width} height={image.height} grid={grid} showGrid={showGrid}
              layout={layout} busy={busy} empty={emptyState} />

            {/* 進度／結果資訊 */}
            <Box sx={{ px: 2, py: 1, borderTop: 1, borderColor: 'divider', bgcolor: 'background.paper', minHeight: 48, display: 'flex', alignItems: 'center' }}>
              {busy ? (
                <Stack direction="row" alignItems="center" gap={1.5} sx={{ width: '100%' }} role="status" aria-live="polite">
                  <CircularProgress size={16} />
                  <Typography fontSize={13}>{STAGES[job.stage] || '處理中'}…</Typography>
                  <Typography fontSize={13} color="text.disabled" sx={{ fontVariantNumeric: 'tabular-nums' }}>{Math.round(job.pct)}% · {fmtMs(elapsed)}</Typography>
                  <Box flex={1} />
                  <Button size="small" variant="outlined" color="inherit" onClick={cancel} sx={{ borderColor: 'divider', color: 'text.secondary', py: 0, minWidth: 0, px: 1.25 }}>取消</Button>
                </Stack>
              ) : error ? (
                <Alert severity="error" sx={{ py: 0, width: '100%' }} action={<Button size="small" color="inherit" onClick={() => run(image, params)}>重試</Button>}>{error}</Alert>
              ) : result ? (
                <Stack sx={{ width: '100%', fontSize: 12.5, color: 'text.secondary' }} gap={0.25}>
                  {stale && (
                    <Stack direction="row" alignItems="center" gap={1} data-testid="pixelfix-stale" sx={{ color: 'warning.dark' }}>
                      <Typography fontSize={12.5} color="inherit">已取消處理，畫面為上一次的結果（目前的參數尚未套用）</Typography>
                      <Button size="small" onClick={() => run(image, params)} sx={{ py: 0, minWidth: 0, px: 1 }}>重新處理</Button>
                    </Stack>
                  )}
                  {result.used && (
                    <Typography fontSize={12.5} color="text.secondary" data-testid="pixelfix-detect">
                      {result.used.kind === 'native'
                        ? <>原生像素圖：每格 <b>1 px</b>，不重新取樣（可直接限制色盤或放大輸出）</>
                        : result.used.auto
                          ? <>自動偵測：區塊 <b>{fmtNum(result.used.s)} px</b>{result.used.kind === 'fractional' && '（非整數倍縮放）'} · 偏移 ({fmtNum(result.used.ox)}, {fmtNum(result.used.oy)}) · 可信度 {detect.confidence.toFixed(2)}</>
                          : <>手動：區塊 <b>{fmtNum(result.used.s)} px</b> · 偏移 ({fmtNum(result.used.ox)}, {fmtNum(result.used.oy)})</>}
                      {' · '}
                      <Tooltip title={result.cached ? '參數與先前相同，直接使用已產生的結果' : `偵測 ${fmtMs(result.timings.detect || 0)}・取色 ${fmtMs(result.timings.snap || 0)}`}>
                        <span>處理時間 {fmtMs(result.timings.total)}{result.cached && '（快取）'}</span>
                      </Tooltip>
                    </Typography>
                  )}
                  <Stack direction="row" columnGap={1} rowGap={0.25} flexWrap="wrap" data-testid={small ? 'pixelfix-stats' : undefined}>
                    <span>原圖 <b>{image.width}×{image.height}</b> · {result.originalColors?.toLocaleString() ?? '—'} 色 · {fmtBytes(image.size)}</span>
                    {small && <>
                      <span aria-hidden>→</span>
                      <span>結果 <b>{small.nx}×{small.ny}</b>{scale > 1 && <>（{scale}× = <b>{small.nx * scale}×{small.ny * scale}</b>）</>} · {result.colors.toLocaleString()} 色 · {outBytes == null ? '計算中' : fmtBytes(outBytes)}</span>
                      {small.hasAlpha && <span>· 含透明背景</span>}
                    </>}
                  </Stack>
                </Stack>
              ) : null}
            </Box>
          </Box>

          {/* 參數面板 */}
          <Box sx={{ width: { xs: '100%', md: 300 }, flex: 'none', borderLeft: { md: 1 }, borderTop: { xs: 1, md: 0 }, borderColor: 'divider',
            bgcolor: 'background.paper', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <Box sx={{ flex: 1, overflowY: { md: 'auto' } }}>
              <PixelParamsPanel params={params} onChange={setParams} image={image} result={result} maxScale={maxScale} />
            </Box>
            <Stack gap={1} sx={{ px: 2, py: 1.5, borderTop: 1, borderColor: 'divider' }}>
              <Stack direction="row" gap={1}>
                <Button color="inherit" onClick={() => setParams({ ...DEFAULT_PARAMS })} sx={{ color: 'text.secondary' }}>重設參數</Button>
                <Box flex={1} />
                <Button variant="outlined" color="inherit" startIcon={<ImageOutlined />} onClick={() => fileInput.current?.click()} sx={{ borderColor: 'divider', display: { sm: 'none' } }}>更換圖片</Button>
              </Stack>
              <Typography fontSize={11.5} color="text.disabled">
                演算法移植自 <Link href="https://github.com/revoltl/ruivo-true-pixel" target="_blank" rel="noopener noreferrer" color="inherit">ruivo-true-pixel</Link>（MIT License，© 2026 The True Pixel Authors）；色盤限制移植自 Pillow median cut（MIT-CMU License）。
              </Typography>
            </Stack>
          </Box>
        </Box>
      )}
    </Box>
  );
}
