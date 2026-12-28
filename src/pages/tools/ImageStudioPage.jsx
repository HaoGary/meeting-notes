// AI工具 › AI 圖像工作室（Higgsfield，經 Edge Function image-studio；金鑰只在伺服器端）
// 三欄：左＝模式、模型與參數；中＝畫布與後製工具；右＝圖層、圖片屬性與生成紀錄
// 目前：文字生圖、延伸設計（多參考圖編輯）可實際生成；去背（Recraft，生成結果或上傳的圖片皆可）；拆分圖層即將推出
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
import UploadFileOutlined from '@mui/icons-material/UploadFileOutlined';
import PageHeader from '../../components/common/PageHeader';
import { useToast } from '../../components/common/ui';
import {
  MODELS, modelsFor, maxCountOf, defaultOf, buildParams, planRequests, refProblem, ACTIONS, EXPRESSIONS, VIEWS, SCENES, FRAMINGS, STYLES, characterPrompt, textPrompt, prepareImage, shrinkDataUrl, newKey,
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

// 一個請求回傳的圖片拆成多筆紀錄（系列模式、多張回傳）；費用平均分攤；沒有圖片時標示失敗
function expandImages(job, urls, totalUsd) {
  if (!urls.length) return [{ ...job, status: 'failed', imageUrl: null, error: job.error || '沒有回傳圖片' }];
  const each = totalUsd != null ? totalUsd / urls.length : null;
  if (urls.length === 1) return [{ ...job, status: 'completed', imageUrl: urls[0], estUsd: totalUsd ?? job.estUsd }];
  return urls.map((u, i) => ({ ...job, key: i ? `${job.key}-${i + 1}` : job.key, status: 'completed', imageUrl: u, estUsd: each, images: 1, seriesIndex: i + 1, seriesTotal: urls.length }));
}
const isPending = (j) => j.requestId && !TERMINAL.includes(j.status) && j.status !== 'error';

export default function ImageStudioPage({ api }) {
  const toast = useToast();
  const [mode, setMode] = useState('character');
  const [modelId, setModelId] = useState(MODELS[0].id);
  const available = modelsFor(mode); // Recraft 沒有參考圖編輯，只出現在「文字生圖」
  const model = available.find((m) => m.id === modelId) || available[0];
  const [params, setParams] = useState({}); // 使用者選過的值；沒選過的用模型（依模式）的預設值
  const [count, setCount] = useState(1);
  const [refs, setRefs] = useState([]); // { id, preview, url, uploading, error, width, height }
  const [pose, setPose] = useState(null);
  const [ch, setCh] = useState({ features: '', action: '', expression: '', view: '', scene: '', framing: '', custom: '' });
  const [tx, setTx] = useState({ prompt: '', style: '', framing: '' });
  const [est, setEst] = useState({ loading: false, usd: null, error: '' });
  const [jobs, setJobs] = useState([]); // { key, requestId, status, imageUrl, error, model, input, mode, createdAt }
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const refInput = useRef(null); const poseInput = useRef(null); const canvasRef = useRef(null); const uploadInput = useRef(null);
  const [bgBusy, setBgBusy] = useState(false);
  const [view, setView] = useState('result'); // 去背結果：result（只看結果）／compare（與原圖對照）
  const patchJob = (key, patch) => setJobs((x) => x.map((j) => (j.key === key ? { ...j, ...patch } : j)));
  const replaceJob = (key, fn) => setJobs((x) => x.flatMap((j) => (j.key === key ? fn(j) : [j])));

  // 切換模型：只保留新模型支援的值（例如比例 1:1），其他改用該模型的預設值；不支援的參數不會送出
  // 延伸設計的比例預設「自動（同參考圖）」，文字生圖預設 1:1
  const eff = useMemo(() => Object.fromEntries(Object.entries(model.params).map(([k, p]) => [k, p.options.some(([v]) => v === params[k]) ? params[k] : defaultOf(p, mode)])), [model, params, mode]);

  // 參考圖：角色圖在前、姿勢圖固定最後一張（超過上限時先減角色圖，不會把姿勢圖擠掉）
  const readyRefs = refs.filter((r) => r.url).slice(0, Math.max(0, model.maxRefs - (pose?.url ? 1 : 0)));
  const failedRefs = refs.filter((r) => r.error && !r.url).length + (pose?.error && !pose.url ? 1 : 0);
  const imageUrls = [...readyRefs.map((r) => r.url), ...(pose?.url ? [pose.url] : [])];
  const prompt = mode === 'character' ? characterPrompt({ ...ch, hasPose: !!pose?.url, refCount: readyRefs.length, refSyntax: model.refSyntax }) : textPrompt(tx);
  const n = Math.min(maxCountOf(model), Math.max(1, count));
  const plan = planRequests(model, mode, n); // Kling 2 張以上：系列模式一次請求；其他模型每張一個請求
  const endpoint = plan.endpoint;
  const input = useMemo(() => ({ prompt, ...buildParams(model, eff), ...(mode === 'character' ? { image_urls: imageUrls } : {}), ...(plan.series ? { series_amount: plan.perRequest } : {}) }), [prompt, model, eff, mode, imageUrls.join('|'), plan.series, plan.perRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  const refIssue = mode === 'character' ? [...refs, ...(pose ? [pose] : [])].map((r) => refProblem(model, r)).find(Boolean) || '' : '';
  const canGenerate = mode === 'character' ? readyRefs.length > 0 && !refs.some((r) => r.uploading) && !pose?.uploading && !refIssue : tx.prompt.trim().length > 0;

  // 費用預估：參數停止變動 0.6 秒後查詢（官方 Estimate API）
  useEffect(() => {
    if (!canGenerate) { setEst({ loading: false, usd: null, error: '' }); return undefined; }
    setEst((e) => ({ ...e, loading: true, error: '' }));
    let alive = true; // 參數又改了：較慢回來的舊結果不更新畫面
    const t = setTimeout(() => {
      api.imageStudio.estimate(endpoint, input).then((r) => alive && setEst({ loading: false, usd: r.estimate?.usd != null ? Number(r.estimate.usd) : null, error: '' }))
        .catch((e) => alive && setEst({ loading: false, usd: null, error: e.message }));
    }, 600);
    return () => { alive = false; clearTimeout(t); };
  }, [api, endpoint, input, canGenerate]);

  // 參考圖上傳（縮圖後上傳到 Higgsfield，取得 image_urls 用的網址）
  const addRefFiles = async (files, asPose = false) => {
    const list = [...(files || [])].slice(0, asPose ? 1 : Math.max(0, model.maxRefs - (pose ? 1 : 0) - refs.length));
    if (!list.length) { if (!asPose) toast(`參考圖最多 ${model.maxRefs - (pose ? 1 : 0)} 張`, 'warning'); return; }
    for (const f of list) {
      const id = newKey();
      let img;
      try { img = await prepareImage(f); } catch (e) { toast(e.message, 'error'); continue; }
      const item = { id, preview: img.dataUrl, url: null, uploading: true, error: '', width: img.width, height: img.height };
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
    const snapshot = { model: model.label, endpoint, input, mode };
    // 同步回應的模型（Nano Banana 3）：每張一個請求、同時送出，回應即為成果，不需輪詢
    if (model.sync) {
      const keys = Array.from({ length: plan.requests }, () => newKey());
      setJobs((x) => [...keys.map((key) => ({ key, requestId: null, status: 'in_progress', imageUrl: null, error: '', createdAt: Date.now(), estUsd: est.usd, images: 1, ...snapshot })), ...x]);
      setBusy(false);
      await Promise.all(keys.map(async (key) => {
        try {
          const r = await api.imageStudio.submit(endpoint, input, key);
          const urls = r.imageUrls || [];
          replaceJob(key, (j) => expandImages(j, urls, r.usd != null ? Number(r.usd) : null));
          if (urls.length) setSelected((cur) => cur || key);
        } catch (e) {
          patchJob(key, { status: 'error', error: e.message });
          toast(e.message, 'error');
        }
      }));
      return;
    }
    try {
      for (let i = 0; i < plan.requests; i++) {
        const key = newKey(); // 每個請求一個 Idempotency-Key：網路重送不會重複扣費
        const job = { key, requestId: null, status: 'queued', imageUrl: null, error: '', createdAt: Date.now(), estUsd: est.usd, images: plan.perRequest, ...snapshot };
        setJobs((x) => [job, ...x]);
        try {
          const r = await api.imageStudio.submit(endpoint, input, key);
          patchJob(key, { requestId: r.requestId, status: r.status || 'queued' });
        } catch (e) {
          patchJob(key, { status: 'error', error: e.message });
          toast(e.message, 'error');
          break;
        }
      }
    } finally { setBusy(false); }
  };

  // 輪詢未完成的請求
  // 上一輪還沒查完（回應慢於 3 秒）就跳過，避免同一個請求被查兩次、系列圖重複拆分
  const jobsRef = useRef(jobs); jobsRef.current = jobs;
  const polling = useRef(false);
  useEffect(() => {
    const t = setInterval(async () => {
      if (polling.current) return;
      const pending = jobsRef.current.filter(isPending);
      if (!pending.length) return;
      polling.current = true;
      try {
        for (const j of pending) {
          if (Date.now() - j.createdAt > MAX_WAIT_MS) { patchJob(j.key, { status: 'error', error: '超過 5 分鐘仍未完成，請稍後重新整理紀錄' }); continue; }
          try {
            const s = await api.imageStudio.status(j.requestId);
            const urls = s.imageUrls?.length ? s.imageUrls : s.imageUrl ? [s.imageUrl] : [];
            replaceJob(j.key, (y) => {
              if (y.status === 'completed') return [y]; // 已經處理過
              if (s.status !== 'completed') return [{ ...y, status: s.status, error: s.error || '' }];
              return expandImages({ ...y, error: '' }, urls, y.estUsd);
            });
            if (s.status === 'completed') setSelected((cur) => cur || j.key);
          } catch { /* 暫時查詢失敗，下次再查 */ }
        }
      } finally { polling.current = false; }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [api]);

  const cancel = async (j) => {
    try { await api.imageStudio.cancel(j.requestId); patchJob(j.key, { status: 'canceled' }); }
    catch (e) { toast(e.message, 'warning'); }
  };

  const current = jobs.find((j) => j.key === selected) || jobs.find((j) => j.status === 'completed') || null;
  const addAsRef = async (j) => {
    if (!j?.imageUrl) return;
    if (refs.length + (pose ? 1 : 0) >= model.maxRefs) { toast(`參考圖最多 ${model.maxRefs} 張`, 'warning'); return; }
    const id = newKey();
    const local = j.imageUrl.startsWith('data:'); // 去背結果、上傳的圖片：先上傳到 Higgsfield 取得網址
    setRefs((x) => [...x, { id, preview: j.imageUrl, url: local ? null : j.imageUrl, uploading: local, error: '' }]);
    setMode('character'); toast('已加入角色參考圖');
    if (local) {
      try {
        // 大圖（Nano Banana 3 成果、去背結果）先縮到長邊 2048，避免超過上傳上限 8 MB
        const img = await shrinkDataUrl(j.imageUrl);
        const r = await api.imageStudio.upload(img.dataUrl, img.type);
        setRefs((x) => x.map((y) => (y.id === id ? { ...y, preview: img.dataUrl, url: r.url, uploading: false, width: img.width, height: img.height } : y)));
      } catch (e) { setRefs((x) => x.map((y) => (y.id === id ? { ...y, uploading: false, error: e.message } : y))); toast(`上傳失敗：${e.message}`, 'error'); }
    }
  };

  // 去背（Recraft）：生成結果傳網址、上傳的圖片傳 data URL；結果以新的紀錄加入，可與原圖對照
  const removeBg = async () => {
    const src = current;
    if (!src?.imageUrl || bgBusy) return;
    setBgBusy(true);
    try {
      const r = await api.imageStudio.removeBg(src.imageUrl.startsWith('data:') ? { dataUrl: src.imageUrl } : { imageUrl: src.imageUrl });
      const key = newKey();
      setJobs((x) => [{ key, kind: 'cutout', sourceKey: src.key, requestId: null, status: 'completed', imageUrl: r.dataUrl, error: '', createdAt: Date.now(), estUsd: Number(r.usd ?? 0.01), model: 'Recraft 去背', input: src.input || {}, mode: src.mode }, ...x]);
      setSelected(key); setView('compare');
      toast('已完成去背');
    } catch (e) { toast(e.message, 'error'); } finally { setBgBusy(false); }
  };

  // 上傳外部圖片到畫布（可直接去背或用來延伸）；長邊縮到 4096 以內
  const uploadToCanvas = async (file) => {
    if (!file) return;
    try {
      const img = await prepareImage(file, 4096);
      const key = newKey();
      setJobs((x) => [{ key, kind: 'upload', requestId: null, status: 'completed', imageUrl: img.dataUrl, error: '', createdAt: Date.now(), estUsd: null, model: '使用者上傳', input: { size: `${img.width}×${img.height}` }, mode: null }, ...x]);
      setSelected(key); setView('result');
    } catch (e) { toast(e.message, 'error'); }
  };
  const source = current?.kind === 'cutout' ? jobs.find((j) => j.key === current.sourceKey) : null;
  const fileName = (j) => `${j.kind === 'cutout' ? 'cutout' : 'image'}-${new Date(j.createdAt).toISOString().slice(0, 19).replace(/[-:T]/g, '')}.png`;
  const pendingCount = jobs.filter(isPending).length;

  // ── 左欄：模式、模型與參數 ──
  const left = (
    <Paper variant="outlined" sx={{ borderRadius: 1.5, p: 2 }} component="section" aria-label="生成設定">
      <Stack gap={2.25}>
        <ToggleButtonGroup exclusive fullWidth size="small" value={mode} onChange={(_, v) => v && setMode(v)} aria-label="生成模式">
          <ToggleButton value="character">延伸設計</ToggleButton>
          <ToggleButton value="text">文字生圖</ToggleButton>
        </ToggleButtonGroup>
        <Select label="AI 模型" value={model.id} onChange={setModelId} options={available.map((m) => [m.id, m.label])} />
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
          <Select label="生成數量" value={String(n)} onChange={(v) => setCount(Number(v))} options={Array.from({ length: maxCountOf(model) }, (_, i) => [String(i + 1), `${i + 1} 張`])} />
        </Box>
        <Stack gap={1}>
          {mode === 'character' && failedRefs > 0 && (
            <Typography fontSize={13} color="warning.main" data-testid="is-ref-warning">{failedRefs} 張參考圖上傳失敗，不會送出；請移除後重新上傳</Typography>
          )}
          <Typography fontSize={13} color={est.error ? 'error.main' : 'text.secondary'} aria-live="polite" data-testid="is-estimate">
            {refIssue ? refIssue : !canGenerate ? (mode === 'character' ? '請先上傳角色參考圖' : '請輸入提示詞')
              : est.loading ? '預估費用中…' : est.error ? `無法預估：${est.error}`
                : est.usd != null ? (plan.series ? `預估 ${usd(est.usd)}（系列 ${n} 張，一次生成）` : `預估 ${usd(est.usd)}${n > 1 ? ` × ${n} = ${usd(est.usd * n)}` : ''}`) : '—'}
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
        <Box sx={{ display: { xs: 'grid', sm: 'flex' }, gridTemplateColumns: 'repeat(5, 1fr)', width: { xs: '100%', sm: 'auto' }, alignItems: 'center', gap: 0.25,
          '& > span, & > a, & > button': { minWidth: 0 }, '& .MuiButton-root': { whiteSpace: 'nowrap', minWidth: 0, px: 1, width: { xs: '100%', sm: 'auto' }, flexDirection: { xs: 'column', sm: 'row' }, gap: { xs: 0.25, sm: 0 }, fontSize: { xs: 12, sm: 13 } },
          '& .MuiButton-startIcon': { m: { xs: 0, sm: '0 6px 0 -2px' } } }}>
          <Tooltip describeChild title="上傳圖片到畫布，可直接去背或延伸"><Button size="small" startIcon={<UploadFileOutlined />} onClick={() => uploadInput.current?.click()}>上傳</Button></Tooltip>
          <Tooltip describeChild title={current?.kind === 'cutout' ? '這張已經去背' : 'Recraft 去背・每次 US$0.01'}><span><Button size="small" startIcon={bgBusy ? <CircularProgress size={16} /> : <ContentCutOutlined />} disabled={!current?.imageUrl || current?.kind === 'cutout' || bgBusy} onClick={removeBg}>{bgBusy ? '去背中' : '去背'}</Button></span></Tooltip>
          <Tooltip describeChild title="拆分圖層（即將推出）"><span><Button size="small" startIcon={<LayersOutlined />} disabled>圖層</Button></span></Tooltip>
          <Tooltip describeChild title="加入角色參考圖，繼續延伸設計"><span><Button size="small" startIcon={<ReplayOutlined />} disabled={!current?.imageUrl} onClick={() => addAsRef(current)}>延伸</Button></span></Tooltip>
          <Button size="small" startIcon={<FileDownloadOutlined />} disabled={!current?.imageUrl} component="a" href={current?.imageUrl || undefined} target="_blank" rel="noopener" download={current ? fileName(current) : undefined}>下載</Button>
        </Box>
        <input ref={uploadInput} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => { uploadToCanvas(e.target.files?.[0]); e.target.value = ''; }} />
      </Stack>
      {current?.kind === 'cutout' && source?.imageUrl && (
        <ToggleButtonGroup exclusive size="small" value={view} onChange={(_, v) => v && setView(v)} aria-label="去背檢視方式" sx={{ mb: 1.5, alignSelf: 'flex-start', '& .MuiToggleButton-root': { px: 1.5, py: 0.25, fontSize: 13 } }}>
          <ToggleButton value="result">去背結果</ToggleButton>
          <ToggleButton value="compare">與原圖對照</ToggleButton>
        </ToggleButtonGroup>
      )}
      <Box sx={{ flex: 1, borderRadius: 1, bgcolor: 'grey.50', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 2, minHeight: 300,
        backgroundImage: 'linear-gradient(45deg,#eee 25%,transparent 25%),linear-gradient(-45deg,#eee 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#eee 75%),linear-gradient(-45deg,transparent 75%,#eee 75%)', backgroundSize: '20px 20px', backgroundPosition: '0 0,0 10px,10px -10px,-10px 0' }}>
        {current?.imageUrl && current.kind === 'cutout' && view === 'compare' && source?.imageUrl ? (
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5, width: '100%', alignItems: 'end' }} data-testid="is-compare">
            {[['原圖', source.imageUrl], ['去背', current.imageUrl]].map(([label, src]) => (
              <Stack key={label} alignItems="center" gap={0.75} minWidth={0}>
                <Box component="img" src={src} alt={label} sx={{ maxWidth: '100%', maxHeight: { xs: 260, lg: 520 }, objectFit: 'contain', borderRadius: 1 }} />
                <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
              </Stack>
            ))}
          </Box>
        ) : current?.imageUrl ? (
          <Box component="img" src={current.imageUrl} alt={current.kind === 'cutout' ? '去背結果' : '生成成果'} data-testid="is-canvas-image" sx={{ maxWidth: '100%', maxHeight: { xs: 420, lg: 560 }, objectFit: 'contain', borderRadius: 1, boxShadow: current.kind === 'cutout' ? 0 : 1 }} />
        ) : bgBusy || pendingCount ? (
          <Stack alignItems="center" gap={1.5}><CircularProgress /><Typography fontSize={14} color="text.secondary">{bgBusy ? '去背中…' : '生成中，通常需要 10–60 秒'}</Typography></Stack>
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
              {(current.kind === 'cutout' || current.kind === 'upload'
                ? [['類型', current.kind === 'cutout' ? '去背結果（透明 PNG）' : '使用者上傳'], ['處理', current.model], ...(current.input?.size ? [['尺寸', current.input.size]] : []), ['費用', current.estUsd != null ? usd(current.estUsd) : '—']]
                : [['模式', current.mode === 'character' ? '延伸設計' : '文字生圖'], ['模型', current.model], ['比例', current.input.aspect_ratio || '預設'], ['解析度', current.input.resolution ? String(current.input.resolution).toUpperCase() : '預設'],
                  ['預估費用', current.estUsd != null ? usd(current.estUsd) : '—'], ['狀態', STATUS_LABEL[current.status] || current.status], ['Request ID', current.requestId || '—']]).map(([k, v]) => (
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
                <Box key={j.key} role="button" tabIndex={0} aria-label={`第 ${jobs.length - jobs.indexOf(j)} 張：${j.kind === 'cutout' ? '去背結果' : j.kind === 'upload' ? '上傳的圖片' : STATUS_LABEL[j.status] || j.status}`} onClick={() => setSelected(j.key)}
                  onKeyDown={(e) => { if (e.key === 'Enter') setSelected(j.key); }}
                  sx={{ position: 'relative', aspectRatio: '1', borderRadius: 1, overflow: 'hidden', cursor: 'pointer', border: 2, borderColor: current?.key === j.key ? 'primary.main' : 'transparent', bgcolor: 'grey.100', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {j.imageUrl ? <Box component="img" src={j.imageUrl} alt="" loading="lazy" sx={{ width: '100%', height: '100%', objectFit: j.kind === 'cutout' ? 'contain' : 'cover' }} />
                    : TERMINAL.includes(j.status) || j.status === 'error' ? null : <CircularProgress size={18} />}
                  {j.kind && j.kind !== 'gen' && <Chip size="small" label={j.kind === 'cutout' ? '去背' : '上傳'} sx={{ position: 'absolute', top: 4, left: 4, height: 18, fontSize: 10.5, bgcolor: 'rgba(255,255,255,.9)', '& .MuiChip-label': { px: 0.75 } }} />}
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
