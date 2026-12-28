// AI工具 › AI 圖像工作室（Higgsfield，經 Edge Function image-studio；金鑰只在伺服器端）
// 三欄：左＝模式、模型與參數；中＝畫布與後製工具；右＝圖層、圖片屬性與生成紀錄
// 目前：文字生圖、延伸設計（多參考圖編輯）可實際生成；去背（Recraft）；圖層拆分（Nano Banana 3，3–6 層、可個別顯示與下載）
// 生成紀錄：生成與去背結果由 Edge Function 存進 Storage，保存 30 天（加星號保留）；只看得到自己的
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, IconButton, MenuItem, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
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
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlined from '@mui/icons-material/VisibilityOffOutlined';
import SortableList from '../../features/forms/Sortable';
import PageHeader from '../../components/common/PageHeader';
import { useToast } from '../../components/common/ui';
import {
  MODELS, modelsFor, maxCountOf, defaultOf, buildParams, planRequests, refProblem, ACTIONS, EXPRESSIONS, VIEWS, SCENES, FRAMINGS, STYLES, characterPrompt, textPrompt, prepareImage, shrinkDataUrl, newKey, LAYER_COUNTS, LAYER_SIZES, LAYER_SPLITS, splitElements, maxLayerElements, nearestRatio, layerCost, groupLayerRuns,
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
// saved：已存進生成紀錄的 [{ id, url }]（張數相同時改用保存後的網址，並記下紀錄 ID）
function expandImages(job, urls, totalUsd, saved = []) {
  if (!urls.length) return [{ ...job, status: 'failed', imageUrl: null, error: job.error || '沒有回傳圖片' }];
  const useSaved = saved.length === urls.length;
  const at = (i) => (useSaved ? { imageUrl: saved[i].url, historyId: saved[i].id } : { imageUrl: urls[i] });
  const each = totalUsd != null ? totalUsd / urls.length : null;
  if (urls.length === 1) return [{ ...job, status: 'completed', ...at(0), estUsd: totalUsd ?? job.estUsd }];
  return urls.map((u, i) => ({ ...job, key: i ? `${job.key}-${i + 1}` : job.key, status: 'completed', ...at(i), estUsd: each, images: 1, seriesIndex: i + 1, seriesTotal: urls.length }));
}
const modelLabel = (endpoint) => (endpoint === 'recraft/remove-background' ? 'Recraft 去背'
  : MODELS.find((m) => Object.values(m.endpoints).includes(endpoint) || Object.values(m.series || {}).includes(endpoint))?.label || endpoint);
// 生成紀錄（伺服器）→ 畫面上的紀錄格式
const fromHistory = (h) => ({
  key: `h:${h.id}`, historyId: h.id, kind: h.kind === 'remove_bg' ? 'cutout' : 'gen', sourceKey: h.source_id ? `h:${h.source_id}` : null, requestId: null, status: 'completed',
  imageUrl: h.url, error: '', createdAt: Date.parse(h.created_at), estUsd: null, model: modelLabel(h.model), endpoint: h.model, input: { ...(h.params || {}), ...(h.prompt ? { prompt: h.prompt } : {}) },
  mode: h.mode, pinned: !!h.pinned, seriesIndex: h.series_index, seriesTotal: h.series_total,
});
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
  const [history, setHistory] = useState({ loading: false, next: null, keepDays: 30, error: '' });
  const [confirmDelete, setConfirmDelete] = useState(null);
  // 圖層：layers[jobKey] = { loading, runs: [{ run, createdAt, items: [{ id, index, url, visible }] }], active }（同一張圖可拆多次，最新的在前；items 由下到上）
  // canvasView：image（原圖）／layers（圖層疊合）
  const [layers, setLayers] = useState({});
  const [layerDialog, setLayerDialog] = useState(null); // { layers, elements, image_size }
  const [layerBusy, setLayerBusy] = useState(false);
  const [canvasView, setCanvasView] = useState('image');

  // 生成紀錄：進入頁面載入最近 30 筆；「載入更多」往前載入（已在畫面上的不重複）
  const loadHistory = async (before = null) => {
    setHistory((h) => ({ ...h, loading: true, error: '' }));
    try {
      const r = await api.imageStudio.history({ before, limit: 30 });
      setJobs((x) => { const have = new Set(x.map((j) => j.historyId).filter(Boolean)); return [...x, ...r.items.filter((h) => !have.has(h.id)).map(fromHistory)]; });
      setHistory({ loading: false, next: r.next, keepDays: r.keepDays ?? 30, error: '' });
    } catch (e) { setHistory((h) => ({ ...h, loading: false, error: e.message })); }
  };
  useEffect(() => { if (api.imageStudio.history) loadHistory(); }, [api]); // eslint-disable-line react-hooks/exhaustive-deps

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
          const r = await api.imageStudio.submit(endpoint, input, key, { mode });
          const urls = r.imageUrls || [];
          replaceJob(key, (j) => expandImages(j, urls, r.usd != null ? Number(r.usd) : null, r.images || []));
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
          const r = await api.imageStudio.submit(endpoint, input, key, { mode });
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
              return expandImages({ ...y, error: '' }, urls, y.estUsd, s.saved || []);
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
  const layerState = current ? layers[current.key] : null;
  const currentLayers = layerState ? { ...layerState, items: layerState.runs?.[layerState.active ?? 0]?.items ?? [] } : null;
  // 選取已保存的圖時，載入它之前拆好的圖層（每張只載入一次）
  useEffect(() => {
    if (!current?.historyId || layers[current.key] || !api.imageStudio.layers) return;
    const key = current.key;
    setLayers((x) => ({ ...x, [key]: { loading: true, runs: [], active: 0 } }));
    api.imageStudio.layers(current.historyId)
      .then((r) => setLayers((x) => ({ ...x, [key]: { loading: false, runs: groupLayerRuns(r.layers), active: 0 } })))
      .catch(() => setLayers((x) => ({ ...x, [key]: { loading: false, runs: [], active: 0 } })));
  }, [current?.key, current?.historyId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setCanvasView(currentLayers?.items?.length ? canvasView : 'image'); }, [current?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // 圖層拆分：比例取最接近原圖的；原圖傳網址（已保存的簽名網址、Higgsfield 網址）或 data URL（上傳的圖）
  const createLayers = async () => {
    const src = current; const opt = layerDialog;
    if (!src?.imageUrl || !opt || layerBusy) return;
    setLayerDialog(null); setLayerBusy(true);
    try {
      const img = new Image(); img.src = src.imageUrl; await img.decode().catch(() => {});
      const r = await api.imageStudio.layersCreate({
        sourceId: src.historyId || null, ...(src.imageUrl.startsWith('data:') ? { dataUrl: src.imageUrl } : { imageUrl: src.imageUrl }),
        split: opt.split, layers: opt.layers, elements: opt.elements.trim(), image_size: opt.image_size, aspect_ratio: nearestRatio(img.naturalWidth, img.naturalHeight), thinking_level: 'medium',
      });
      // 新的一次拆分放最前面並切過去；之前拆過的保留在「拆分紀錄」
      setLayers((x) => ({ ...x, [src.key]: { loading: false, runs: [...groupLayerRuns(r.layers), ...(x[src.key]?.runs || [])], active: 0 } }));
      setCanvasView('layers');
      toast(`已拆成 ${r.layers.length} 層（約 ${usd(Number(r.usd))}）`);
    } catch (e) { toast(e.message, 'error'); } finally { setLayerBusy(false); }
  };
  // 只改目前這次拆分的圖層；以圖層 id 區分（不同次拆分的同名圖層互不影響）
  const layerKey = (l) => l.id || `${l.run}:${l.index}`;
  const updateLayers = (fn) => setLayers((x) => {
    const st = x[current.key]; const a = st.active ?? 0;
    return { ...x, [current.key]: { ...st, runs: st.runs.map((r, i) => (i === a ? { ...r, items: fn(r.items) } : r)) } };
  });
  const toggleLayer = (k) => updateLayers((items) => items.map((l) => (layerKey(l) === k ? { ...l, visible: !l.visible } : l)));
  const layerName = (l) => (l.index === 0 ? '背景' : `圖層 ${l.index}`);
  const addAsRef = async (j) => {
    if (!j?.imageUrl) return;
    if (refs.length + (pose ? 1 : 0) >= model.maxRefs) { toast(`參考圖最多 ${model.maxRefs} 張`, 'warning'); return; }
    const id = newKey();
    let local = j.imageUrl.startsWith('data:'); // 去背結果、上傳的圖片：先上傳到 Higgsfield 取得網址
    // 網址圖若是 WEBP（Kling 只收 JPG／PNG）：先抓下來轉成 PNG 再上傳；抓不到時沿用原網址
    let srcUrl = j.imageUrl;
    if (!local) {
      try { const blob = await (await fetch(j.imageUrl)).blob(); if (blob.type === 'image/webp') { srcUrl = (await prepareImage(blob)).dataUrl; local = true; } } catch { /* 沿用原網址 */ }
    }
    setRefs((x) => [...x, { id, preview: j.imageUrl, url: local ? null : j.imageUrl, uploading: local, error: '' }]);
    setMode('character'); toast('已加入角色參考圖');
    if (local) {
      try {
        // 大圖（Nano Banana 3 成果、去背結果）先縮到長邊 2048，避免超過上傳上限 8 MB
        const img = await shrinkDataUrl(srcUrl);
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
      const r = await api.imageStudio.removeBg({ ...(src.imageUrl.startsWith('data:') ? { dataUrl: src.imageUrl } : { imageUrl: src.imageUrl }), sourceId: src.historyId });
      const key = newKey();
      setJobs((x) => [{ key, kind: 'cutout', sourceKey: src.key, historyId: r.id || null, requestId: null, status: 'completed', imageUrl: r.url || r.dataUrl, error: '', createdAt: Date.now(), estUsd: Number(r.usd ?? 0.01), model: 'Recraft 去背', input: src.input || {}, mode: src.mode }, ...x]);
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

  // 加星號保留／刪除（只對已保存的紀錄）
  const togglePin = async (j) => {
    try { const r = await api.imageStudio.pin(j.historyId, !j.pinned); patchJob(j.key, { pinned: r.pinned }); toast(r.pinned ? '已加星號，不會自動刪除' : `已取消星號，${history.keepDays} 天後自動刪除`); }
    catch (e) { toast(e.message, 'error'); }
  };
  const removeSaved = async (j) => {
    setConfirmDelete(null);
    try { await api.imageStudio.deleteImage(j.historyId); setJobs((x) => x.filter((y) => y.key !== j.key)); if (selected === j.key) setSelected(null); toast('已刪除'); }
    catch (e) { toast(e.message, 'error'); }
  };
  const daysLeft = (j) => Math.max(0, Math.ceil((j.createdAt + history.keepDays * 864e5 - Date.now()) / 864e5));
  // 下載：先抓成檔案再存（簽名網址、Higgsfield 網址在不同網域，直接下載不會套用檔名）
  const download = async (j) => {
    if (!j?.imageUrl) return;
    let href = j.imageUrl; let revoke = false;
    if (!href.startsWith('data:')) {
      try { href = URL.createObjectURL(await (await fetch(href)).blob()); revoke = true; } catch { window.open(j.imageUrl, '_blank', 'noopener'); return; }
    }
    const a = document.createElement('a'); a.href = href; a.download = fileName(j); document.body.appendChild(a); a.click(); a.remove();
    if (revoke) setTimeout(() => URL.revokeObjectURL(href), 10_000);
  };
  const fileName = (j) => `${j.kind === 'cutout' ? 'cutout' : j.kind === 'layer' ? `layer${j.index}` : 'image'}-${new Date(j.createdAt).toISOString().slice(0, 19).replace(/[-:T]/g, '')}.png`;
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
          <Tooltip describeChild title="用 Nano Banana 3 拆成 3–6 層（背景＋各元素）"><span><Button size="small" startIcon={layerBusy ? <CircularProgress size={16} /> : <LayersOutlined />} disabled={!current?.imageUrl || layerBusy} onClick={() => setLayerDialog({ split: 'scene', layers: 'auto', elements: '', image_size: '1K' })}>{layerBusy ? '拆分中' : '圖層'}</Button></span></Tooltip>
          <Tooltip describeChild title="加入角色參考圖，繼續延伸設計"><span><Button size="small" startIcon={<ReplayOutlined />} disabled={!current?.imageUrl} onClick={() => addAsRef(current)}>延伸</Button></span></Tooltip>
          <Button size="small" startIcon={<FileDownloadOutlined />} disabled={!current?.imageUrl} onClick={() => download(current)}>下載</Button>
        </Box>
        <input ref={uploadInput} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => { uploadToCanvas(e.target.files?.[0]); e.target.value = ''; }} />
      </Stack>
      {currentLayers?.items?.length > 0 && (
        <ToggleButtonGroup exclusive size="small" value={canvasView} onChange={(_, v) => v && setCanvasView(v)} aria-label="畫布顯示" sx={{ mb: 1.5, alignSelf: 'flex-start', '& .MuiToggleButton-root': { px: 1.5, py: 0.25, fontSize: 13 } }}>
          <ToggleButton value="image">原圖</ToggleButton>
          <ToggleButton value="layers">圖層（{currentLayers.items.length}）</ToggleButton>
        </ToggleButtonGroup>
      )}
      {current?.kind === 'cutout' && source?.imageUrl && canvasView !== 'layers' && (
        <ToggleButtonGroup exclusive size="small" value={view} onChange={(_, v) => v && setView(v)} aria-label="去背檢視方式" sx={{ mb: 1.5, alignSelf: 'flex-start', '& .MuiToggleButton-root': { px: 1.5, py: 0.25, fontSize: 13 } }}>
          <ToggleButton value="result">去背結果</ToggleButton>
          <ToggleButton value="compare">與原圖對照</ToggleButton>
        </ToggleButtonGroup>
      )}
      <Box sx={{ flex: 1, borderRadius: 1, bgcolor: 'grey.50', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 2, minHeight: 300,
        backgroundImage: 'linear-gradient(45deg,#eee 25%,transparent 25%),linear-gradient(-45deg,#eee 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#eee 75%),linear-gradient(-45deg,transparent 75%,#eee 75%)', backgroundSize: '20px 20px', backgroundPosition: '0 0,0 10px,10px -10px,-10px 0' }}>
        {canvasView === 'layers' && currentLayers?.items?.length ? (
          // 圖層疊合：第 0 層（背景）撐出尺寸，其餘圖層全畫布疊在上面；隱藏的圖層不顯示
          <Box sx={{ position: 'relative', maxWidth: '100%', lineHeight: 0 }} data-testid="is-layer-stack">
            {currentLayers.items.map((l, i) => (
              <Box key={layerKey(l)} component="img" src={l.url} alt={l.index === 0 ? '背景圖層' : `圖層 ${l.index}`}
                sx={{ ...(i === 0 ? { position: 'relative' } : { position: 'absolute', inset: 0, width: '100%', height: '100%' }), maxWidth: '100%', maxHeight: { xs: 420, lg: 560 }, objectFit: 'contain', visibility: l.visible ? 'visible' : 'hidden' }} />
            ))}
          </Box>
        ) : current?.imageUrl && current.kind === 'cutout' && view === 'compare' && source?.imageUrl ? (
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
        ) : bgBusy || layerBusy || pendingCount ? (
          <Stack alignItems="center" gap={1.5}><CircularProgress /><Typography fontSize={14} color="text.secondary">{bgBusy ? '去背中…' : layerBusy ? '拆分圖層中，約需 30 秒到 2 分鐘' : '生成中，通常需要 10–60 秒'}</Typography></Stack>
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
        <Section title={`圖層${currentLayers?.items?.length ? `（${currentLayers.items.length}）` : ''}`}
          extra={currentLayers?.items?.length > 1 && <Button size="small" onClick={() => currentLayers.items.forEach((l, i) => setTimeout(() => download({ imageUrl: l.url, kind: 'layer', index: l.index, createdAt: current.createdAt }), i * 400))}>全部下載</Button>}>
          {layerBusy ? <Stack direction="row" alignItems="center" gap={1}><CircularProgress size={16} /><Typography fontSize={13} color="text.secondary">拆分中…</Typography></Stack>
            : currentLayers?.loading ? <CircularProgress size={16} />
              : currentLayers?.items?.length ? (
                <Stack gap={1}>
                  {currentLayers.runs.length > 1 && (
                    <Select label="拆分紀錄" value={String(currentLayers.active ?? 0)} onChange={(v) => { setLayers((x) => ({ ...x, [current.key]: { ...x[current.key], active: Number(v) } })); setCanvasView('layers'); }}
                      options={currentLayers.runs.map((r, i) => [String(i), `${i === 0 ? '最新' : `前 ${i} 次`}${r.createdAt ? `・${new Date(r.createdAt).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}` : ''}・${r.items.length} 層`])} />
                  )}
                  {/* 面板由上到下＝最上層到最下層（與 items 相反）；拖拉把手或鍵盤（空白鍵拿起、↑↓ 移動、空白鍵放下）調整順序 */}
                  <Stack gap={0.75} data-testid="is-layers">
                    <SortableList items={[...currentLayers.items].reverse().map((l) => ({ ...l, id: layerKey(l) }))}
                      onReorder={(list) => { updateLayers(() => [...list].reverse()); setCanvasView('layers'); }}
                      renderItem={(l, handle) => (
                        <Stack direction="row" alignItems="center" gap={0.5} data-testid="is-layer-row">
                          {handle(`拖拉排序：${layerName(l)}`)}
                          <Box component="img" src={l.url} alt="" sx={{ width: 40, height: 40, objectFit: 'contain', borderRadius: 0.5, border: 1, borderColor: 'divider', bgcolor: 'grey.100', opacity: l.visible ? 1 : 0.4, ml: 0.5 }} />
                          <Typography fontSize={13} sx={{ flex: 1, ml: 0.5 }} color={l.visible ? 'text.primary' : 'text.disabled'} data-testid="is-layer-name">{layerName(l)}</Typography>
                          <IconButton size="small" aria-label={`${l.visible ? '隱藏' : '顯示'}${layerName(l)}`} onClick={() => { toggleLayer(l.id); setCanvasView('layers'); }}>{l.visible ? <VisibilityOutlined fontSize="small" /> : <VisibilityOffOutlined fontSize="small" />}</IconButton>
                          <IconButton size="small" aria-label={`下載${layerName(l)}`} onClick={() => download({ imageUrl: l.url, kind: 'layer', index: l.index, createdAt: current.createdAt })}><FileDownloadOutlined fontSize="small" /></IconButton>
                        </Stack>
                      )} />
                  </Stack>
                </Stack>
              ) : <Typography fontSize={13} color="text.disabled">{current?.imageUrl ? '按「圖層」把這張圖拆成背景與各元素（3–6 層）' : '選擇圖片後可拆分圖層'}</Typography>}
        </Section>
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
          {current?.historyId && (
            <Stack direction="row" alignItems="center" gap={1} mt={1.5} data-testid="is-saved-actions">
              <Typography fontSize={12.5} color="text.secondary" sx={{ flex: 1 }}>{current.pinned ? '已加星號保留' : `保存中・剩 ${daysLeft(current)} 天`}</Typography>
              <Tooltip title={current.pinned ? '取消星號' : `加星號保留（不會在 ${history.keepDays} 天後刪除）`}>
                <IconButton size="small" aria-label={current.pinned ? '取消星號' : '加星號保留'} onClick={() => togglePin(current)} color={current.pinned ? 'warning' : 'default'}>{current.pinned ? <StarIcon fontSize="small" /> : <StarBorderIcon fontSize="small" />}</IconButton>
              </Tooltip>
              <Tooltip title="刪除這張圖"><IconButton size="small" aria-label="刪除這張圖" onClick={() => setConfirmDelete(current)}><DeleteOutline fontSize="small" /></IconButton></Tooltip>
            </Stack>
          )}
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
                  {j.pinned && <StarIcon aria-label="已加星號" sx={{ position: 'absolute', top: 3, right: 3, fontSize: 16, color: 'warning.main', filter: 'drop-shadow(0 0 2px #fff)' }} />}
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
          {history.next && <Button size="small" fullWidth sx={{ mt: 1 }} disabled={history.loading} onClick={() => loadHistory(history.next)}>{history.loading ? '載入中…' : '載入更多'}</Button>}
          {history.error && <Typography fontSize={12} color="error.main" mt={1}>無法載入生成紀錄：{history.error}</Typography>}
          <Typography fontSize={12} color="text.disabled" mt={1.5}>生成與去背結果保存 {history.keepDays} 天，加星號可保留；上傳到畫布的圖不保存。</Typography>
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
      <Dialog open={!!layerDialog} onClose={() => setLayerDialog(null)} maxWidth="xs" fullWidth>
        <DialogTitle>拆分圖層</DialogTitle>
        {layerDialog && (
          <DialogContent>
            <Stack gap={2} pt={1}>
              <Select label="拆分方式" value={layerDialog.split} onChange={(v) => setLayerDialog({ ...layerDialog, split: v })} options={LAYER_SPLITS} />
              <Select label="拆成幾層" value={layerDialog.layers} onChange={(v) => setLayerDialog({ ...layerDialog, layers: v })} options={LAYER_COUNTS} />
              {(() => {
                const max = maxLayerElements(layerDialog.split, layerDialog.layers); const over = splitElements(layerDialog.elements).length > max;
                return (
                  <TextField label="要分離的元素（選填）" placeholder={layerDialog.split === 'character' ? '例：外套、法杖、特效' : '例：角色、帽子、標題文字'} size="small" value={layerDialog.elements}
                    onChange={(e) => setLayerDialog({ ...layerDialog, elements: e.target.value.slice(0, 300) })} error={over} inputProps={{ 'data-testid': 'is-layer-elements' }}
                    helperText={over ? `${layerDialog.layers === 'auto' ? '最多' : `${layerDialog.layers} 層最多`}可分離 ${max} 個元素，請增加層數或減少元素`
                      : layerDialog.split === 'character' ? `以頓號分隔；第 0 層是背景、第 1 層是角色本體（被配件遮住處會補畫），其餘每層一個配件（最多 ${max} 個）` : `以頓號分隔；第 0 層是補畫後的背景，其餘每層一個元素（最多 ${max} 個）`} />
                );
              })()}
              <Select label="解析度" value={layerDialog.image_size} onChange={(v) => setLayerDialog({ ...layerDialog, image_size: v })} options={LAYER_SIZES} />
              <Typography fontSize={13} color="text.secondary" data-testid="is-layer-estimate">
                {(() => { const [a, b] = layerCost(layerDialog.layers, layerDialog.image_size); return a === b ? `預估 ${usd(a)}（每層算一張圖）` : `預估 ${usd(a)}–${usd(b)}（依實際層數，每層算一張圖）`; })()}
              </Typography>
              <Typography fontSize={12} color="text.disabled">使用 Nano Banana 3（Google Gemini）；背景層為重新補畫，文字會變成圖片。</Typography>
            </Stack>
          </DialogContent>
        )}
        <DialogActions><Button color="inherit" onClick={() => setLayerDialog(null)}>取消</Button><Button variant="contained" onClick={createLayers} disabled={!layerDialog || splitElements(layerDialog.elements).length > maxLayerElements(layerDialog.split, layerDialog.layers)}>開始拆分</Button></DialogActions>
      </Dialog>
      <Dialog open={!!confirmDelete} onClose={() => setConfirmDelete(null)} maxWidth="xs" fullWidth>
        <DialogTitle>刪除這張圖？</DialogTitle>
        <DialogContent><Typography fontSize={14}>圖片、生成紀錄與它的圖層會一併刪除，無法復原。</Typography></DialogContent>
        <DialogActions><Button color="inherit" onClick={() => setConfirmDelete(null)}>取消</Button><Button color="error" variant="contained" onClick={() => removeSaved(confirmDelete)}>刪除</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
