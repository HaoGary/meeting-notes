// 文件工具 › 多媒體轉檔：文件、圖片、影片、音訊四大類，全部在瀏覽器內轉換，檔案不會上傳
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Chip, IconButton, LinearProgress, Paper, Stack, Tab, Tabs, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import DescriptionOutlined from '@mui/icons-material/DescriptionOutlined';
import ImageOutlined from '@mui/icons-material/ImageOutlined';
import MovieOutlined from '@mui/icons-material/MovieOutlined';
import AudiotrackOutlined from '@mui/icons-material/AudiotrackOutlined';
import CloseIcon from '@mui/icons-material/Close';
import SwapHorizOutlined from '@mui/icons-material/SwapHorizOutlined';
import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined';
import ReplayOutlined from '@mui/icons-material/ReplayOutlined';
import ArrowForward from '@mui/icons-material/ArrowForward';
import CheckCircle from '@mui/icons-material/CheckCircle';
import LockOutlined from '@mui/icons-material/LockOutlined';
import PageHeader from '../../components/common/PageHeader';
import FileDropzone from '../../components/common/FileDropzone';
import { CATEGORIES, FORMATS, TARGET_NOTES, categoryOf, fmtBytes, fmtDuration, usesFfmpeg } from '../../features/convert/core/formats';
import { STATUS, useConvertJob } from '../../features/convert/core/useConvertJob';
import { ENCODING_LABEL } from '../../features/convert/core/text';
import ParamsPanel, { DEFAULT_PARAMS, normalizeParams } from '../../features/convert/components/ParamsPanel';
import ResultPreview from '../../features/convert/components/Previews';
import Section from '../../features/convert/components/Section';
import GifFramesTool from '../../features/convert/components/GifFramesTool';
import BurstModeOutlined from '@mui/icons-material/BurstModeOutlined';

const ICONS = { document: DescriptionOutlined, image: ImageOutlined, video: MovieOutlined, audio: AudiotrackOutlined };
const STATUS_COLOR = { empty: 'default', analyzing: 'default', uploaded: 'info', ready: 'primary', running: 'primary', success: 'success', error: 'error', fileError: 'error', cancelled: 'warning' };
const ACCEPT = Object.fromEntries(CATEGORIES.map((c) => [c.key, [...c.inputs.flatMap((f) => [`.${FORMATS[f].ext}`, FORMATS[f].mime]), ...(c.key === 'image' ? ['.jpeg'] : [])].join(',')]));
const fmtMs = (ms) => (ms >= 60000 ? `${Math.floor(ms / 60000)} 分 ${Math.round((ms % 60000) / 1000)} 秒` : ms >= 1000 ? `${(ms / 1000).toFixed(1)} 秒` : `${Math.round(ms)} ms`);

const EMPTY_CAT = { inputs: [], targets: {}, label: '', maxSize: 0 };

function infoLine(category, info = {}, src) {
  const out = [];
  if (category === 'image' && info.width) out.push(`${info.width} × ${info.height} px`);
  if ((category === 'video' || category === 'audio') && info.duration) out.push(fmtDuration(info.duration));
  if (category === 'video' && info.width) out.push(`${info.width} × ${info.height}`);
  if (info.videoCodec) out.push(String(info.videoCodec).toUpperCase());
  if (category === 'audio' && info.sampleRate) out.push(`${(info.sampleRate / 1000).toFixed(info.sampleRate % 1000 ? 1 : 0)} kHz`);
  if (category === 'audio' && info.channels) out.push(info.channels === 1 ? '單聲道' : info.channels === 2 ? '立體聲' : `${info.channels} 聲道`);
  if (category === 'video' && info.hasVideo && !info.hasAudio) out.push('無聲音');
  if (info.pages) out.push(`${info.pages} 頁`);
  if (info.sheets) out.push(`${info.sheets.length} 個工作表`);
  if (src === 'csv' && info.rows != null) out.push(`${info.rows.toLocaleString()} 列 × ${info.cols} 欄`);
  if (src === 'txt' && info.lines != null) out.push(`${info.lines.toLocaleString()} 行`);
  if (info.encoding) out.push(ENCODING_LABEL[info.encoding] || info.encoding);
  return out.join('・');
}

function FileCard({ job, category, onReplace }) {
  const Icon = ICONS[category];
  const f = job.file;
  return (
    <Box sx={{ border: 1, borderColor: job.status === 'error' && job.phase === 'file' ? 'error.light' : 'divider', borderRadius: 2, p: 1.5, bgcolor: 'background.paper' }}>
      <Stack direction="row" alignItems="center" gap={1.5}>
        <Box sx={{ width: 42, height: 42, borderRadius: 1.5, bgcolor: 'primary.light', color: 'primary.main', display: 'grid', placeItems: 'center', flex: 'none' }}><Icon /></Box>
        <Box flex={1} minWidth={0}>
          <Typography fontWeight={600} fontSize={14} noWrap title={f.name}>{f.name}</Typography>
          <Stack direction="row" alignItems="center" gap={0.75} flexWrap="wrap" mt={0.25}>
            {job.src && <Chip size="small" label={FORMATS[job.src].label} sx={{ height: 20, fontSize: 11, fontWeight: 600, bgcolor: 'grey.100' }} />}
            <Typography fontSize={12.5} color="text.secondary">{fmtBytes(f.size)}{job.info && infoLine(category, job.info, job.src) ? `・${infoLine(category, job.info, job.src)}` : ''}</Typography>
          </Stack>
        </Box>
        <Tooltip title="更換檔案"><span><IconButton onClick={onReplace} disabled={job.status === 'running'} aria-label="更換檔案"><SwapHorizOutlined fontSize="small" /></IconButton></span></Tooltip>
        <Tooltip title="移除檔案"><span><IconButton onClick={job.remove} disabled={job.status === 'running'} aria-label="移除檔案"><CloseIcon fontSize="small" /></IconButton></span></Tooltip>
      </Stack>
      {job.status === 'analyzing' && <Box mt={1.25}><LinearProgress /><Typography fontSize={12} color="text.secondary" mt={0.5}>辨識檔案格式與內容…</Typography></Box>}
      {job.mismatch && job.status !== 'error' && (
        <Alert severity="info" sx={{ mt: 1.25, py: 0, fontSize: 13 }}>副檔名是 .{job.mismatch}，但實際內容是 {FORMATS[job.src].label}，已依實際格式處理。</Alert>
      )}
    </Box>
  );
}

function ResultPanel({ job, category, onRetry, canRun }) {
  const [now, setNow] = useState(0);
  const startRef = useRef(0);
  useEffect(() => {
    if (job.status !== 'running') return undefined;
    startRef.current = performance.now(); setNow(0);
    const t = setInterval(() => setNow(performance.now() - startRef.current), 250);
    return () => clearInterval(t);
  }, [job.status]);
  const status = job.status === 'uploaded' && canRun ? 'ready' : job.status === 'error' && job.phase === 'file' ? 'fileError' : job.status;
  const r = job.result;

  let body;
  if (job.status === 'running') {
    const engine = job.stage === 'engine';
    const pct = Math.round((engine ? job.engineProgress || 0 : job.progress || 0) * 100);
    body = (
      <Stack gap={1.5} sx={{ py: 3 }} aria-live="polite">
        <Stack direction="row" alignItems="baseline" justifyContent="space-between">
          <Typography fontWeight={600} fontSize={15}>{engine ? '下載轉檔引擎' : job.stage === 'prepare' ? '準備中' : '轉檔中'}</Typography>
          <Typography fontWeight={700} fontSize={22} color="primary.main" aria-label="轉檔進度">{pct}%</Typography>
        </Stack>
        <LinearProgress variant={job.stage === 'prepare' ? 'indeterminate' : 'determinate'} value={pct} sx={{ height: 8, borderRadius: 4 }} />
        <Typography fontSize={12.5} color="text.secondary">
          {engine ? '第一次使用需下載轉檔引擎（約 31 MB），之後會直接使用瀏覽器快取。' : `已經過 ${fmtMs(now)}`}
        </Typography>
        <Box><Button color="inherit" variant="outlined" onClick={job.cancel} startIcon={<CloseIcon />} sx={{ borderColor: 'divider' }}>取消轉檔</Button></Box>
      </Stack>
    );
  } else if (job.status === 'error' && job.phase === 'convert') {
    body = (
      <Stack gap={1.5} sx={{ py: 2 }}>
        <Alert severity="error"><Typography fontWeight={600} fontSize={14}>轉檔失敗</Typography><Typography fontSize={13.5}>{job.error}</Typography></Alert>
        <Box><Button variant="outlined" startIcon={<ReplayOutlined />} onClick={onRetry}>重新轉檔</Button></Box>
      </Stack>
    );
  } else if (job.status === 'cancelled') {
    body = (
      <Stack gap={1.5} sx={{ py: 2 }}>
        <Alert severity="warning">已取消轉檔，暫存資料已釋放。</Alert>
        <Box><Button variant="outlined" startIcon={<ReplayOutlined />} onClick={onRetry}>重新轉檔</Button></Box>
      </Stack>
    );
  } else if (job.status === 'success' && r) {
    const diff = job.file.size ? (r.size - job.file.size) / job.file.size : 0;
    body = (
      <Stack gap={2}>
        <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, bgcolor: 'background.paper', p: 1.5 }}>
          <Stack direction="row" alignItems="center" gap={1.5}>
            <Box flex={1} minWidth={0}>
              <Typography fontSize={12} color="text.disabled">原始檔案</Typography>
              <Typography fontSize={14} fontWeight={600}>{fmtBytes(job.file.size)}</Typography>
              <Typography fontSize={12} color="text.secondary">{FORMATS[job.src].label}</Typography>
            </Box>
            <ArrowForward sx={{ color: 'text.disabled' }} />
            <Box flex={1} minWidth={0}>
              <Typography fontSize={12} color="text.disabled">轉檔後</Typography>
              <Typography fontSize={14} fontWeight={600} data-testid="result-size">{fmtBytes(r.size)}</Typography>
              <Typography fontSize={12} color="text.secondary">{FORMATS[r.target].label}{r.meta?.width ? `・${r.meta.width}×${r.meta.height}` : ''}</Typography>
            </Box>
            <Chip size="small" label={`${diff > 0 ? '+' : ''}${Math.round(diff * 100)}%`}
              sx={{ fontWeight: 600, bgcolor: diff <= 0 ? 'success.light' : 'grey.100', color: diff <= 0 ? '#047857' : 'text.secondary', flex: 'none', ...(diff <= 0 ? { bgcolor: '#d1fae5' } : {}) }} />
          </Stack>
        </Box>
        {r.warnings?.map((w) => <Alert key={w} severity="info" sx={{ fontSize: 13 }}>{w}</Alert>)}
        <ResultPreview result={r} />
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
          <Button variant="contained" component="a" href={r.url} download={r.name} startIcon={<FileDownloadOutlined />} sx={{ flex: 1, minWidth: 0 }}>
            <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>下載 {r.name}</Box>
          </Button>
          <Button variant="outlined" startIcon={<ReplayOutlined />} onClick={onRetry}>重新轉檔</Button>
        </Stack>
        <Typography fontSize={12} color="text.disabled">耗時 {fmtMs(r.elapsed)}{r.engine ? `・${r.engine}` : ''}</Typography>
      </Stack>
    );
  } else {
    const Icon = ICONS[category];
    body = (
      <Stack alignItems="center" justifyContent="center" textAlign="center" gap={1} sx={{ py: { xs: 4, lg: 8 }, color: 'text.secondary' }}>
        <Icon sx={{ fontSize: 40, color: 'text.disabled' }} />
        <Typography fontSize={14}>{!job.file ? '上傳檔案後，選擇輸出格式並開始轉檔' : !canRun ? '選擇輸出格式後即可開始轉檔' : '按「開始轉檔」後，結果會顯示在這裡'}</Typography>
        <Typography fontSize={12.5} color="text.disabled">轉檔完成後可在這裡預覽並下載</Typography>
      </Stack>
    );
  }
  return (
    <Box>
      <Stack direction="row" alignItems="center" gap={1} mb={1.5}>
        <Typography fontWeight={650} fontSize={15} flex={1}>轉檔結果</Typography>
        <Chip size="small" label={STATUS[status]} color={STATUS_COLOR[status]} variant={['empty', 'analyzing'].includes(status) ? 'outlined' : 'filled'}
          icon={status === 'success' ? <CheckCircle /> : undefined} data-testid="convert-status" />
      </Stack>
      {body}
    </Box>
  );
}

export default function ConvertPage() {
  const [category, setCategory] = useState('document');
  const job = useConvertJob(category);
  const [target, setTarget] = useState(null);
  const [params, setParams] = useState(DEFAULT_PARAMS.document);
  const pending = useRef(null);
  const [framesFile, setFramesFile] = useState(null);
  const replaceInput = useRef(null);
  const cat = categoryOf(category) || EMPTY_CAT;

  useEffect(() => { setParams(DEFAULT_PARAMS[category] || {}); setTarget(null); if (category !== 'frames') setFramesFile(null); if (pending.current) { const f = pending.current; pending.current = null; job.setFile(f); } }, [category]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setTarget(null); }, [job.file]);
  // 換檔後修正不適用的參數：影片解析度不能高於新檔、圖片自訂寬高改用新圖尺寸
  useEffect(() => {
    const i = job.info;
    if (!i) return;
    setParams((p) => {
      if (category === 'video' && p.resolution !== 'original' && i.height && +p.resolution >= i.height) return { ...p, resolution: 'original' };
      if (category === 'image' && p.sizeMode === 'custom' && i.width) return { ...p, width: String(i.width), height: String(i.height) };
      return p;
    });
  }, [job.info, category]);

  const targets = useMemo(() => {
    if (!job.src || !cat.targets[job.src]) return [];
    return cat.targets[job.src].filter((t) => category !== 'document' || t !== job.src);
  }, [job.src, cat, category]);
  const fileOk = job.file && job.src && !['analyzing'].includes(job.status) && !(job.status === 'error' && job.phase === 'file');
  const canRun = fileOk && !!target && targets.includes(target);
  const running = job.status === 'running';
  const run = () => canRun && job.start(target, normalizeParams(category, params));
  const set = (patch) => setParams((p) => ({ ...p, ...patch }));
  const note = target && TARGET_NOTES[`${job.src}>${target}`];
  const stale = job.status === 'success' && job.result && job.result.settings !== JSON.stringify({ target, params: normalizeParams(category, params) });

  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={[{ label: '文件工具' }, { label: '多媒體轉檔' }]} title="多媒體轉檔"
        subtitle="文件、圖片、影片、音訊格式轉換，全部在瀏覽器內完成，檔案不會上傳。" />
      <Box sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12 }}>
        <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
          <Tabs value={category} onChange={(_, v) => !running && setCategory(v)} variant="scrollable" allowScrollButtonsMobile aria-label="轉檔類別"
            sx={{ px: { xs: 1, sm: 1.5 }, borderBottom: 1, borderColor: 'divider', '& .MuiTabs-flexContainer': { gap: 0.5 }, '& .MuiTab-root': { minHeight: 48, px: 1.5, minWidth: 0 } }}>
            {CATEGORIES.map((c) => {
              const I = ICONS[c.key];
              return <Tab key={c.key} value={c.key} disabled={running && c.key !== category} iconPosition="start" icon={<I sx={{ fontSize: 19 }} />} label={<span>{c.label}<Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>轉檔</Box></span>} />;
            })}
            <Tab value="frames" disabled={running} iconPosition="start" icon={<BurstModeOutlined sx={{ fontSize: 19 }} />} label="GIF 拆影格" />
          </Tabs>

          {category === 'frames' ? <GifFramesTool initialFile={framesFile} /> : (
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) minmax(0, 1fr)' } }}>
            <Stack gap={3} sx={{ p: { xs: 2, sm: 3 } }}>
              <Section step={1} title="來源檔案">
                {!job.file ? (
                  <FileDropzone accept={ACCEPT[category]} onFile={job.setFile} minHeight={200}
                    title={`拖曳${cat.label}檔到這裡，或點擊選擇檔案`}
                    hint={`支援 ${cat.inputs.map((f) => FORMATS[f].label).join('、')}，單檔 ${fmtBytes(cat.maxSize)} 以內`} />
                ) : (
                  <FileCard job={job} category={category} onReplace={() => replaceInput.current?.click()} />
                )}
                <input ref={replaceInput} type="file" hidden accept={ACCEPT[category]} aria-label="更換檔案"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) job.setFile(f); e.target.value = ''; }} />
                {job.status === 'error' && job.phase === 'file' && (
                  <Alert severity="error" sx={{ mt: 1.25 }}
                    action={job.suggest ? <Button color="inherit" size="small" onClick={() => { pending.current = job.file; setCategory(job.suggest); }}>改用{categoryOf(job.suggest).label}轉檔</Button> : undefined}>
                    {job.error}
                  </Alert>
                )}
                <Stack direction="row" alignItems="center" gap={0.75} mt={1}>
                  <LockOutlined sx={{ fontSize: 14, color: 'text.disabled' }} />
                  <Typography fontSize={12} color="text.disabled">檔案只在你的瀏覽器中處理，不會上傳到任何伺服器</Typography>
                </Stack>
              </Section>

              <Section step={2} title="輸出格式" disabled={!fileOk}>
                {fileOk ? (
                  <>
                    <ToggleButtonGroup exclusive value={target} onChange={(_, v) => v && setTarget(v)} aria-label="輸出格式" disabled={running}
                      sx={{ flexWrap: 'wrap', gap: 1, '& .MuiToggleButtonGroup-grouped': { border: '1px solid', borderColor: 'divider', borderRadius: '8px !important', m: 0, px: 2, py: 0.75, fontWeight: 600, fontSize: 13.5, minWidth: 72 },
                        '& .MuiToggleButton-root.Mui-selected, & .MuiToggleButton-root.Mui-selected:hover': { borderColor: 'primary.main', bgcolor: 'primary.light', color: 'primary.dark' } }}>
                      {targets.map((t) => <ToggleButton key={t} value={t}>{FORMATS[t].label}</ToggleButton>)}
                    </ToggleButtonGroup>
                    {note && <Typography fontSize={12.5} color="text.secondary" mt={1}>{note}</Typography>}
                    {job.src === 'gif' && (
                      <Typography fontSize={12.5} color="text.secondary" mt={1}>
                        想把 GIF 拆成一張張圖片？
                        <Box component="button" type="button" onClick={() => { setFramesFile(job.file); setCategory('frames'); }}
                          sx={{ border: 0, p: 0, bgcolor: 'transparent', color: 'primary.main', fontWeight: 600, cursor: 'pointer', font: 'inherit', '&:hover': { textDecoration: 'underline' } }}>改用「GIF 拆影格」</Box>
                      </Typography>
                    )}
                    {target && usesFfmpeg(category, job.src, target) && !(category === 'audio' && target === 'wav') && (
                      <Typography fontSize={12.5} color="text.secondary" mt={1}>這個轉換使用 FFmpeg 引擎，第一次使用會先下載約 31 MB。</Typography>
                    )}
                  </>
                ) : <Typography fontSize={13} color="text.disabled">上傳檔案後，會依檔案格式列出可轉換的格式</Typography>}
              </Section>

              <Section step={3} title="轉檔設定" disabled={!canRun}>
                {canRun ? <ParamsPanel category={category} src={job.src} target={target} params={params} set={set} info={job.info} />
                  : <Typography fontSize={13} color="text.disabled">選擇輸出格式後設定</Typography>}
              </Section>

              <Stack direction="row" gap={1}>
                {running
                  ? <Button variant="outlined" color="inherit" onClick={job.cancel} startIcon={<CloseIcon />} sx={{ borderColor: 'divider' }}>取消轉檔</Button>
                  : <Button variant="contained" size="large" onClick={run} disabled={!canRun} startIcon={job.status === 'success' ? <ReplayOutlined /> : undefined} sx={{ minWidth: 160 }}>
                    {job.status === 'success' || job.status === 'cancelled' || (job.status === 'error' && job.phase === 'convert') ? '重新轉檔' : '開始轉檔'}
                  </Button>}
                {stale && <Typography fontSize={12.5} color="warning.main" alignSelf="center">設定已變更，按「重新轉檔」套用</Typography>}
              </Stack>
            </Stack>

            <Box sx={{ p: { xs: 2, sm: 3 }, bgcolor: '#fafbfc', borderTop: { xs: '1px solid #e5e7eb', lg: 'none' }, borderLeft: { lg: '1px solid #e5e7eb' }, minWidth: 0 }}>
              <ResultPanel job={job} category={category} onRetry={run} canRun={canRun} />
            </Box>
          </Box>
          )}
        </Paper>
      </Box>
    </Box>
  );
}
