// AI工具 › AI 圖像工作室（Higgsfield，經 Edge Function image-studio；金鑰只在伺服器端）
// 三欄：左＝模式、模型與參數；中＝畫布與後製工具；右＝圖層、圖片屬性與生成紀錄
// 目前：文字生圖、角色延伸（多參考圖編輯）可實際生成；去背、拆分圖層為後製工具（即將推出）
// 生成紀錄只保留在本次瀏覽（尚未建立資料表）；Higgsfield 圖片網址約 7 天後失效，需要的圖片請下載
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Divider, IconButton, MenuItem, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import AddPhotoAlternateOutlined from '@mui/icons-material/AddPhotoAlternateOutlined';
import CloseIcon from '@mui/icons-material/Close';
import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined';
import ContentCutOutlined from '@mui/icons-material/ContentCutOutlined';
import LayersOutlined from '@mui/icons-material/LayersOutlined';
import ReplayOutlined from '@mui/icons-material/ReplayOutlined';
import ImageOutlined from '@mui/icons-material/ImageOutlined';
import PageHeader from '../../components/common/PageHeader';
import { useToast } from '../../components/common/ui';
import {
  MODELS, modelById, ACTIONS, EXPRESSIONS, VIEWS, SCENES, FRAMINGS, STYLES, characterPrompt, textPrompt, prepareImage, newKey,
} from '../../features/image-studio/models';

const TERMINAL = ['completed', 'failed', 'nsfw', 'canceled'];
const STATUS_LABEL = { queued: '排隊中', in_progress: '生成中', completed: '完成', failed: '失敗', nsfw: '內容不符規範', canceled: '已取消', error: '錯誤' };
const STATUS_COLOR = { completed: 'success', failed: 'error', nsfw: 'warning', canceled: 'default', error: 'error' };
const POLL_MS = 3000; const MAX_WAIT_MS = 5 * 60 * 1000;
const usd = (n) => `US$${Number(n).toFixed(3)}`;

function Section({ title, extra, children }) {
  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1}>
        <Typography fontSize={13} fontWeight={600} color="text.secondary">{title}</Typography>{extra}
      </Stack>
      {children}
    </Box>
  );
}
const Select = ({ label, value, onChange, options }) => (
  <TextField select size="small" label={label} value={value} onChange={(e) => onChange(e.target.value)} fullWidth slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}>
    {options.map(([k, l]) => <MenuItem key={k || 'none'} value={k}>{l}</MenuItem>)}
  </TextField>
);

export default function ImageStudioPage({ api }) {
  const toast = useToast();
  const [mode, setMode] = useState('character');
  const [modelId, setModelId] = useState(MODELS[0].id);
  const model = modelById(modelId);
  const [params, setParams] = useState(() => Object.fromEntries(Object.entries(model.params).map(([k, p]) => [k, p.default])));
  const [count, setCount] = useState(1);
  const [refs, setRefs] = useState([]); // { id, preview, url, uploading, error }
  const [pose, setPose] = useState(null);
  const [ch, setCh] = useState({ features: '', action: '', expression: '', view: '', scene: '', framing: '', custom: '' });
  const [tx, setTx] = useState({ prompt: '', style: '', framing: '' });
  const [est, setEst] = useState({ loading: false, usd: null, error: '' });
  const [jobs, setJobs] = useState([]); // { key, requestId, status, imageUrl, error, model, input, mode, createdAt }
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const refInput = useRef(null); const poseInput = useRef(null); const canvasRef = useRef(null);

  // 切換模型：只保留新模型支援的值（例如比例 1:1），其他改用該模型的預設值；不支援的參數不會送出
  const eff = useMemo(() => Object.fromEntries(Object.entries(model.params).map(([k, p]) => [k, p.options.some(([v]) => v === params[k]) ? params[k] : p.default])), [model, params]);

  const readyRefs = refs.filter((r) => r.url);
  const imageUrls = [...readyRefs.map((r) => r.url), ...(pose?.url ? [pose.url] : [])].slice(0, model.maxRefs);
  const prompt = mode === 'character' ? characterPrompt({ ...ch, hasPose: !!pose?.url }) : textPrompt(tx);
  const endpoint = model.endpoints[mode];
  const input = useMemo(() => ({ prompt, ...eff, ...(mode === 'character' ? { image_urls: imageUrls } : {}) }), [prompt, eff, mode, imageUrls.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const canGenerate = mode === 'character' ? readyRefs.length > 0 && !refs.some((r) => r.uploading) && !pose?.uploading : tx.prompt.trim().length > 0;

  // 費用預估：參數停止變動 0.6 秒後查詢（官方 Estimate API）
  useEffect(() => {
    if (!canGenerate) { setEst({ loading: false, usd: null, error: '' }); return undefined; }
    setEst((e) => ({ ...e, loading: true, error: '' }));
    const t = setTimeout(() => {
      api.imageStudio.estimate(endpoint, input).then((r) => setEst({ loading: false, usd: r.estimate?.usd != null ? Number(r.estimate.usd) : null, error: '' }))
        .catch((e) => setEst({ loading: false, usd: null, error: e.message }));
    }, 600);
    return () => clearTimeout(t);
  }, [api, endpoint, input, canGenerate]);

  // 參考圖上傳（縮圖後上傳到 Higgsfield，取得 image_urls 用的網址）
  const addRefFiles = async (files, asPose = false) => {
    const list = [...(files || [])].slice(0, asPose ? 1 : Math.max(0, model.maxRefs - (pose ? 1 : 0) - refs.length));
    if (!list.length) { if (!asPose) toast(`參考圖最多 ${model.maxRefs - (pose ? 1 : 0)} 張`, 'warning'); return; }
    for (const f of list) {
      const id = newKey();
      let img;
      try { img = await prepareImage(f); } catch (e) { toast(e.message, 'error'); continue; }
      const item = { id, preview: img.dataUrl, url: null, uploading: true, error: '' };
      if (asPose) setPose(item); else setRefs((x) => [...x, item]);
      const done = (patch) => (asPose ? setPose((p) => (p?.id === id ? { ...p, ...patch } : p)) : setRefs((x) => x.map((r) => (r.id === id ? { ...r, ...patch } : r))));
      try { const r = await api.imageStudio.upload(img.dataUrl, img.type); done({ url: r.url, uploading: false }); }
      catch (e) { done({ uploading: false, error: e.message }); toast(`上傳失敗：${e.message}`, 'error'); }
    }
  };

  const generate = async () => {
    if (!canGenerate || busy) return;
    setBusy(true);
    // 單欄版面（手機、平板）：送出後捲到成果預覽
    if (window.innerWidth < 1200) canvasRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const n = Math.min(4, Math.max(1, count));
    const snapshot = { model: model.label, endpoint, input, mode };
    try {
      for (let i = 0; i < n; i++) {
        const key = newKey(); // 每張一個 Idempotency-Key：網路重送不會重複扣費
        const job = { key, requestId: null, status: 'queued', imageUrl: null, error: '', createdAt: Date.now(), estUsd: est.usd, ...snapshot };
        setJobs((x) => [job, ...x]);
        try {
          const r = await api.imageStudio.submit(endpoint, input, key);
          setJobs((x) => x.map((j) => (j.key === key ? { ...j, requestId: r.requestId, status: r.status || 'queued' } : j)));
        } catch (e) {
          setJobs((x) => x.map((j) => (j.key === key ? { ...j, status: 'error', error: e.message } : j)));
          toast(e.message, 'error');
          break;
        }
      }
    } finally { setBusy(false); }
  };

  // 輪詢未完成的請求
  const jobsRef = useRef(jobs); jobsRef.current = jobs;
  useEffect(() => {
    const t = setInterval(async () => {
      const pending = jobsRef.current.filter((j) => j.requestId && !TERMINAL.includes(j.status) && j.status !== 'error');
      for (const j of pending) {
        if (Date.now() - j.createdAt > MAX_WAIT_MS) { setJobs((x) => x.map((y) => (y.key === j.key ? { ...y, status: 'error', error: '超過 5 分鐘仍未完成，請稍後重新整理紀錄' } : y))); continue; }
        try {
          const s = await api.imageStudio.status(j.requestId);
          setJobs((x) => x.map((y) => (y.key === j.key ? { ...y, status: s.status, imageUrl: s.imageUrl || null, error: s.error || '' } : y)));
          if (s.status === 'completed') setSelected((cur) => cur || j.key);
        } catch { /* 暫時查詢失敗，下次再查 */ }
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [api]);

  const cancel = async (j) => {
    try { await api.imageStudio.cancel(j.requestId); setJobs((x) => x.map((y) => (y.key === j.key ? { ...y, status: 'canceled' } : y))); }
    catch (e) { toast(e.message, 'warning'); }
  };

  const current = jobs.find((j) => j.key === selected) || jobs.find((j) => j.status === 'completed') || null;
  const useAsRef = (j) => {
    if (!j?.imageUrl) return;
    if (refs.length + (pose ? 1 : 0) >= model.maxRefs) { toast(`參考圖最多 ${model.maxRefs} 張`, 'warning'); return; }
    setRefs((x) => [...x, { id: newKey(), preview: j.imageUrl, url: j.imageUrl, uploading: false, error: '' }]);
    setMode('character'); toast('已加入角色參考圖');
  };
  const pendingCount = jobs.filter((j) => j.requestId && !TERMINAL.includes(j.status) && j.status !== 'error').length;
  const n = Math.min(4, Math.max(1, count));

  // ── 左欄：模式、模型與參數 ──
  const left = (
    <Paper variant="outlined" sx={{ borderRadius: 1.5, p: 2 }} component="section" aria-label="生成設定">
      <Stack gap={2.25}>
        <ToggleButtonGroup exclusive fullWidth size="small" value={mode} onChange={(_, v) => v && setMode(v)} aria-label="生成模式">
          <ToggleButton value="character">角色延伸設計</ToggleButton>
          <ToggleButton value="text">文字生圖</ToggleButton>
        </ToggleButtonGroup>
        <Select label="AI 模型" value={modelId} onChange={setModelId} options={MODELS.map((m) => [m.id, m.label])} />
        <Typography fontSize={12} color="text.disabled" mt={-1.5}>{model.note}</Typography>

        {mode === 'character' ? (
          <>
            <Section title={`角色參考圖（${refs.length}／${model.maxRefs - (pose ? 1 : 0)}）`}>
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1 }}>
                {refs.map((r) => (
                  <Box key={r.id} sx={{ position: 'relative', aspectRatio: '1', borderRadius: 1, overflow: 'hidden', border: 1, borderColor: r.error ? 'error.main' : 'divider', bgcolor: 'grey.50' }}>
                    <Box component="img" src={r.preview} alt="角色參考圖" sx={{ width: '100%', height: '100%', objectFit: 'contain', opacity: r.uploading ? 0.5 : 1 }} />
                    {r.uploading && <CircularProgress size={20} sx={{ position: 'absolute', top: 'calc(50% - 10px)', left: 'calc(50% - 10px)' }} />}
                    <IconButton size="small" aria-label="移除參考圖" onClick={() => setRefs((x) => x.filter((y) => y.id !== r.id))} sx={{ position: 'absolute', top: 2, right: 2, bgcolor: 'rgba(255,255,255,.85)', p: 0.25, '&:hover': { bgcolor: '#fff' } }}><CloseIcon sx={{ fontSize: 16 }} /></IconButton>
                  </Box>
                ))}
                {refs.length + (pose ? 1 : 0) < model.maxRefs && (
                  <Button variant="outlined" onClick={() => refInput.current?.click()} aria-label="新增角色參考圖" sx={{ aspectRatio: '1', minWidth: 0, borderStyle: 'dashed', flexDirection: 'column', gap: 0.5, fontSize: 12, color: 'text.secondary' }}>
                    <AddPhotoAlternateOutlined fontSize="small" />新增
                  </Button>
                )}
              </Box>
              <input ref={refInput} type="file" hidden multiple accept="image/png,image/jpeg,image/webp" onChange={(e) => { addRefFiles(e.target.files); e.target.value = ''; }} />
            </Section>
            <TextField label="角色特徵（選填）" placeholder="例：橘色狐狸、綠色圍巾、大頭短身、扁平插畫" multiline minRows={2} size="small" value={ch.features} onChange={(e) => setCh({ ...ch, features: e.target.value.slice(0, 500) })} />
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
              <Select label="動作" value={ch.action} onChange={(v) => setCh({ ...ch, action: v })} options={ACTIONS} />
              <Select label="表情" value={ch.expression} onChange={(v) => setCh({ ...ch, expression: v })} options={EXPRESSIONS} />
              <Select label="視角" value={ch.view} onChange={(v) => setCh({ ...ch, view: v })} options={VIEWS} />
              <Select label="構圖" value={ch.framing} onChange={(v) => setCh({ ...ch, framing: v })} options={FRAMINGS} />
            </Box>
            <Select label="場景" value={ch.scene} onChange={(v) => setCh({ ...ch, scene: v })} options={SCENES} />
            <TextField label="自訂提示詞（選填）" multiline minRows={2} size="small" value={ch.custom} onChange={(e) => setCh({ ...ch, custom: e.target.value.slice(0, 1000) })} />
            <Section title="參考姿勢圖（選填）" extra={pose && <Button size="small" color="inherit" onClick={() => setPose(null)}>移除</Button>}>
              {pose ? (
                <Box component="img" src={pose.preview} alt="參考姿勢圖" sx={{ width: 96, height: 96, objectFit: 'contain', borderRadius: 1, border: 1, borderColor: pose.error ? 'error.main' : 'divider', opacity: pose.uploading ? 0.5 : 1 }} />
              ) : (
                <Button size="small" variant="outlined" startIcon={<AddPhotoAlternateOutlined />} onClick={() => poseInput.current?.click()} disabled={refs.length >= model.maxRefs}>上傳姿勢圖</Button>
              )}
              <input ref={poseInput} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => { addRefFiles(e.target.files, true); e.target.value = ''; }} />
            </Section>
          </>
        ) : (
          <>
            <TextField label="提示詞" placeholder="描述想要的畫面，中英文皆可" multiline minRows={4} size="small" value={tx.prompt} onChange={(e) => setTx({ ...tx, prompt: e.target.value.slice(0, 3000) })} />
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
              <Select label="藝術風格" value={tx.style} onChange={(v) => setTx({ ...tx, style: v })} options={STYLES} />
              <Select label="構圖" value={tx.framing} onChange={(v) => setTx({ ...tx, framing: v })} options={FRAMINGS} />
            </Box>
          </>
        )}

        <Divider />
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
          {Object.entries(model.params).map(([k, p]) => <Select key={k} label={p.label} value={eff[k]} onChange={(v) => setParams({ ...params, [k]: v })} options={p.options} />)}
          <Select label="生成數量" value={String(count)} onChange={(v) => setCount(Number(v))} options={[1, 2, 3, 4].map((x) => [String(x), `${x} 張`])} />
        </Box>
        <Stack gap={1}>
          <Typography fontSize={13} color={est.error ? 'error.main' : 'text.secondary'} aria-live="polite" data-testid="is-estimate">
            {!canGenerate ? (mode === 'character' ? '請先上傳角色參考圖' : '請輸入提示詞')
              : est.loading ? '預估費用中…' : est.error ? `無法預估：${est.error}` : est.usd != null ? `預估 ${usd(est.usd)}${n > 1 ? ` × ${n} = ${usd(est.usd * n)}` : ''}` : '—'}
          </Typography>
          <Button variant="contained" size="large" startIcon={busy ? <CircularProgress size={18} color="inherit" /> : <AutoAwesomeOutlined />} disabled={!canGenerate || busy} onClick={generate}>
            {busy ? '送出中…' : `生成${n > 1 ? ` ${n} 張` : ''}`}
          </Button>
        </Stack>
      </Stack>
    </Paper>
  );

  // ── 中欄：畫布與後製工具 ──
  const center = (
    <Paper ref={canvasRef} variant="outlined" sx={{ borderRadius: 1.5, p: 2, display: 'flex', flexDirection: 'column', minHeight: { xs: 360, lg: 620 }, scrollMarginTop: 72 }} component="section" aria-label="成果預覽">
      {/* 標題不換行；寬度不夠時工具列整排移到標題下方（不把標題擠成直排） */}
      <Stack direction="row" alignItems="center" columnGap={1} rowGap={0.5} flexWrap="wrap" mb={1.5}>
        <Typography fontSize={14} fontWeight={600} noWrap sx={{ flex: '1 0 auto', mr: 'auto' }}>成果預覽</Typography>
        {/* 手機：4 個工具等寬一列、圖示在上文字在下 */}
        <Box sx={{ display: { xs: 'grid', sm: 'flex' }, gridTemplateColumns: 'repeat(4, 1fr)', width: { xs: '100%', sm: 'auto' }, alignItems: 'center', gap: 0.25,
          '& > span, & > a, & > button': { minWidth: 0 }, '& .MuiButton-root': { whiteSpace: 'nowrap', minWidth: 0, px: 1, width: { xs: '100%', sm: 'auto' }, flexDirection: { xs: 'column', sm: 'row' }, gap: { xs: 0.25, sm: 0 }, fontSize: { xs: 12, sm: 13 } },
          '& .MuiButton-startIcon': { m: { xs: 0, sm: '0 6px 0 -2px' } } }}>
          <Tooltip title="即將推出"><span><Button size="small" startIcon={<ContentCutOutlined />} disabled>去背</Button></span></Tooltip>
          <Tooltip title="即將推出"><span><Button size="small" startIcon={<LayersOutlined />} disabled>拆分圖層</Button></span></Tooltip>
          <Button size="small" startIcon={<ReplayOutlined />} disabled={!current?.imageUrl} onClick={() => useAsRef(current)}>用此圖延伸</Button>
          <Button size="small" startIcon={<FileDownloadOutlined />} disabled={!current?.imageUrl} component="a" href={current?.imageUrl || undefined} target="_blank" rel="noopener" download>下載</Button>
        </Box>
      </Stack>
      <Box sx={{ flex: 1, borderRadius: 1, bgcolor: 'grey.50', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 2, minHeight: 300,
        backgroundImage: 'linear-gradient(45deg,#eee 25%,transparent 25%),linear-gradient(-45deg,#eee 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#eee 75%),linear-gradient(-45deg,transparent 75%,#eee 75%)', backgroundSize: '20px 20px', backgroundPosition: '0 0,0 10px,10px -10px,-10px 0' }}>
        {current?.imageUrl ? (
          <Box component="img" src={current.imageUrl} alt="生成成果" data-testid="is-canvas-image" sx={{ maxWidth: '100%', maxHeight: { xs: 420, lg: 560 }, objectFit: 'contain', borderRadius: 1, boxShadow: 1 }} />
        ) : pendingCount ? (
          <Stack alignItems="center" gap={1.5}><CircularProgress /><Typography fontSize={14} color="text.secondary">生成中，通常需要 10–60 秒</Typography></Stack>
        ) : (
          <Stack alignItems="center" gap={1} color="text.disabled"><ImageOutlined sx={{ fontSize: 48 }} /><Typography fontSize={14}>生成的圖片會顯示在這裡</Typography></Stack>
        )}
      </Box>
    </Paper>
  );

  // ── 右欄：圖層、屬性、生成紀錄 ──
  const right = (
    <Stack gap={2} component="aside" aria-label="圖層與紀錄">
      <Paper variant="outlined" sx={{ borderRadius: 1.5, p: 2 }}>
        <Section title="圖層"><Typography fontSize={13} color="text.disabled">拆分圖層後可在這裡顯示、排序與匯出圖層（即將推出）</Typography></Section>
      </Paper>
      <Paper variant="outlined" sx={{ borderRadius: 1.5, p: 2 }}>
        <Section title="圖片屬性">
          {current ? (
            <Stack gap={0.75} sx={{ fontSize: 13, '& dt': { color: 'text.secondary' } }} component="dl" m={0} data-testid="is-props">
              {[['模式', current.mode === 'character' ? '角色延伸設計' : '文字生圖'], ['模型', current.model], ['比例', current.input.aspect_ratio], ['解析度', current.input.resolution ? String(current.input.resolution).toUpperCase() : '預設'],
                ['預估費用', current.estUsd != null ? usd(current.estUsd) : '—'], ['狀態', STATUS_LABEL[current.status] || current.status], ['Request ID', current.requestId || '—']].map(([k, v]) => (
                <Stack key={k} direction="row" gap={1}><Box component="dt" sx={{ width: 72, flexShrink: 0 }}>{k}</Box><Box component="dd" m={0} sx={{ wordBreak: 'break-all' }}>{v}</Box></Stack>
              ))}
            </Stack>
          ) : <Typography fontSize={13} color="text.disabled">尚未選擇圖片</Typography>}
        </Section>
      </Paper>
      <Paper variant="outlined" sx={{ borderRadius: 1.5, p: 2 }}>
        <Section title={`生成紀錄${jobs.length ? `（${jobs.length}）` : ''}`}>
          {jobs.length ? (
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1 }} data-testid="is-history">
              {jobs.map((j) => (
                <Box key={j.key} role="button" tabIndex={0} aria-label={`第 ${jobs.length - jobs.indexOf(j)} 張：${STATUS_LABEL[j.status] || j.status}`} onClick={() => setSelected(j.key)}
                  onKeyDown={(e) => { if (e.key === 'Enter') setSelected(j.key); }}
                  sx={{ position: 'relative', aspectRatio: '1', borderRadius: 1, overflow: 'hidden', cursor: 'pointer', border: 2, borderColor: current?.key === j.key ? 'primary.main' : 'transparent', bgcolor: 'grey.100', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {j.imageUrl ? <Box component="img" src={j.imageUrl} alt="" loading="lazy" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    : TERMINAL.includes(j.status) || j.status === 'error' ? null : <CircularProgress size={18} />}
                  {j.status !== 'completed' && (
                    <Chip size="small" label={STATUS_LABEL[j.status] || j.status} color={STATUS_COLOR[j.status] || 'default'}
                      onDelete={j.status === 'queued' && j.requestId ? () => cancel(j) : undefined} deleteIcon={<Tooltip title="取消"><CloseIcon /></Tooltip>}
                      sx={{ position: 'absolute', bottom: 4, left: 4, right: 4, height: 20, fontSize: 11, '& .MuiChip-label': { px: 0.75 } }} />
                  )}
                </Box>
              ))}
            </Box>
          ) : <Typography fontSize={13} color="text.disabled">尚無紀錄</Typography>}
          {jobs.some((j) => j.error) && <Alert severity="warning" sx={{ mt: 1.5, py: 0, fontSize: 12.5 }}>{jobs.find((j) => j.error).error}</Alert>}
          {jobs.length > 0 && <Typography fontSize={12} color="text.disabled" mt={1.5}>紀錄只保留在本次瀏覽；圖片網址約 7 天後失效，需要的圖片請下載。</Typography>}
        </Section>
      </Paper>
    </Stack>
  );

  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={[{ label: 'AI工具' }, { label: 'AI 圖像工作室' }]} title="AI 圖像工作室" subtitle="以 Higgsfield 生成圖片與延伸角色設計；圖片會傳送到 Higgsfield 處理。" />
      <Box sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 6, display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '320px minmax(0, 1fr) 280px' }, alignItems: 'start' }}>
        {left}{center}{right}
      </Box>
    </Box>
  );
}
