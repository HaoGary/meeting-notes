// AI工具 › AI 圖像工作室（Higgsfield，經 Edge Function image-studio；金鑰只在伺服器端）
// 版面（參考 Higgsfield）：中間作品牆（生成紀錄）、底部固定輸入列（提示詞、參數小按鈕、生成）、右側檢視面板（大圖、工具、圖層、屬性；平板手機為滑出面板）
// 目前：文字生圖、延伸設計（多參考圖編輯）可實際生成；去背（Recraft）；圖層拆分（Nano Banana 3，3–6 層、可個別顯示與下載）
// 生成紀錄：生成與去背結果由 Edge Function 存進 Storage，保存 30 天（加星號保留）；只看得到自己的
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Collapse, Drawer, FormControlLabel, IconButton, InputBase, ListItemIcon, ListItemText, Menu, MenuItem, Paper, Popover, Select as MuiSelect, Skeleton, Stack, Switch, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useMediaQuery,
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
import FavoriteIcon from '@mui/icons-material/Favorite';
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder';
import NotesOutlined from '@mui/icons-material/NotesOutlined';
import ContentCopyOutlined from '@mui/icons-material/ContentCopyOutlined';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlined from '@mui/icons-material/VisibilityOffOutlined';
import AccessibilityNewOutlined from '@mui/icons-material/AccessibilityNewOutlined';
import GridViewOutlined from '@mui/icons-material/GridViewOutlined';
import AppsOutlined from '@mui/icons-material/AppsOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';
import EditOutlined from '@mui/icons-material/EditOutlined';
import WarningAmberOutlined from '@mui/icons-material/WarningAmberOutlined';
import CallSplitOutlined from '@mui/icons-material/CallSplitOutlined';
import CheckIcon from '@mui/icons-material/Check';
import ErrorOutline from '@mui/icons-material/ErrorOutline';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { alpha } from '@mui/material/styles';
import { cachedUrl, cacheable, peek, evict, smallThumb } from '../../features/image-studio/imageCache';
import { CharacterLibraryDialog, CharacterEditorDialog } from '../../features/image-studio/CharacterLibrary';
import ProjectsDialog from '../../features/image-studio/ProjectsDialog';
import ImagePreview from '../../features/image-studio/ImagePreview';
import ZoomInIcon from '@mui/icons-material/ZoomIn';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import OpenInFullOutlined from '@mui/icons-material/OpenInFullOutlined';
import TuneOutlined from '@mui/icons-material/TuneOutlined';
import ResourceSettingsDialog from '../../features/image-studio/ResourceSettingsDialog';
import GestureOutlined from '@mui/icons-material/GestureOutlined';
import PortraitOutlined from '@mui/icons-material/PortraitOutlined';
import LockOutlined from '@mui/icons-material/LockOutlined';
import LockOpenOutlined from '@mui/icons-material/LockOpenOutlined';
import PersonAddAltOutlined from '@mui/icons-material/PersonAddAltOutlined';
import { APPBAR_H } from '../../components/layout/AppShell';
import SortableList from '../../features/forms/Sortable';
import PageHeader from '../../components/common/PageHeader';
import { AppDialog, ConfirmDialog, useToast } from '../../components/common/ui';
import {
  MODELS, modelsFor, defaultOf, countOptions, tierOptions, tierOf, resolutionKey, defaultResolution, budgetStatus, TIER_LABEL, TIER_HINT, buildParams, planRequests, refProblem, ACTIONS, EXPRESSIONS, VIEWS, SCENES, FRAMINGS, STYLES, characterPrompt, textPrompt, prepareImage, shrinkDataUrl, newKey, LAYER_COUNTS, LAYER_SIZES, LAYER_SPLITS, splitElements, maxLayerElements, nearestRatio, layerCost, groupLayerRuns, LOCK_ITEMS, DEFAULT_LOCKS, lockConflicts, lockedCount,
} from '../../features/image-studio/models';
import { useWallet, walletData, usdToTwd, fmtTwd, notifyWallet } from '../../features/wallet/wallet';

const TERMINAL = ['completed', 'failed', 'nsfw', 'canceled'];
const STATUS_LABEL = { queued: '排隊中', in_progress: '生成中', completed: '完成', failed: '失敗', nsfw: '內容不符規範', canceled: '已取消', error: '錯誤' };
const STATUS_COLOR = { completed: 'success', failed: 'error', nsfw: 'warning', canceled: 'default', error: 'error' };
const POLL_MS = 3000; const MAX_WAIT_MS = 5 * 60 * 1000;
// 金額：AI 點數已啟用時顯示台幣扣點（美金 × 匯率 × 加成倍率），否則顯示美金
const usd = (n) => { const t = usdToTwd(n, walletData()); return t != null ? fmtTwd(t) : `US$${Number(n).toFixed(3)}`; };
// n 個請求各自扣點（每次四捨五入後再相加，與實際預扣相同）
const usdTimes = (n, k) => { const t = usdToTwd(n, walletData()); return t != null ? fmtTwd(Math.round(t * k * 100) / 100) : `US$${(Number(n) * k).toFixed(3)}`; };
// 已保存的圖：以紀錄 ID 從本機快取讀取（簽名網址每次不同，瀏覽器快取用不上）；thumb＝縮圖最長邊；讀取中顯示骨架
// placeholderThumb：原圖還沒好時先顯示作品牆已有的縮圖（不會出現空白骨架）
function CachedImg({ cacheId, thumb = 0, placeholderThumb = 0, src, sx, ...rest }) {
  const on = !!cacheId && cacheable(src);
  const first = () => peek(cacheId, thumb) || (placeholderThumb ? peek(cacheId, placeholderThumb) : null);
  const [url, setUrl] = useState(() => (on ? first() : src));
  useEffect(() => {
    if (!on) { setUrl(src); return undefined; }
    let alive = true;
    setUrl(first());
    cachedUrl(cacheId, src, { thumb }).then((u) => alive && setUrl(u));
    return () => { alive = false; };
  }, [cacheId, thumb, src, on]); // eslint-disable-line react-hooks/exhaustive-deps
  return url ? <Box component="img" src={url} sx={sx} {...rest} /> : <Skeleton variant="rectangular" animation="wave" aria-hidden sx={{ width: '100%', height: thumb ? '100%' : 260, borderRadius: 1 }} />;
}
// 圖層列表縮圖：用縮小後的圖顯示（大圖縮成 40px 會讓捲動卡頓）；縮好前先顯示原圖
function LayerThumb({ src, size = 40, sx, ...rest }) {
  const [url, setUrl] = useState(src);
  useEffect(() => { let alive = true; setUrl(src); smallThumb(src, size * 2).then((u) => alive && setUrl(u)); return () => { alive = false; }; }, [src, size]);
  return <Box component="img" src={url} alt="" decoding="async" sx={{ width: size, height: size, flexShrink: 0, ...sx }} {...rest} />;
}
// 圖層網址換成本機快取（以圖層 ID）；疊合、像素保真、匯出都會用到，第二次開啟不必重下載
const cacheLayers = (list) => Promise.all((list || []).map(async (l) => (l.id && cacheable(l.url) ? { ...l, url: await cachedUrl(l.id, l.url) } : l)));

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
// 分段切換（灰底膠囊、選中項白底）：各項等寬；白底指示塊以 transform 滑動（系統設定減少動態效果時不動畫）
// fullWidth：滿版均分；保留 ToggleButton 的按鈕語意（aria-pressed）
function Segmented({ label, value, onChange, options, fullWidth, disabled }) {
  const idx = Math.max(0, options.findIndex(([v]) => v === value));
  return (
    <ToggleButtonGroup exclusive size="small" value={value} onChange={(_, v) => v != null && onChange(v)} disabled={disabled} aria-label={label}
      sx={{ position: 'relative', display: fullWidth ? 'grid' : 'inline-grid', gridTemplateColumns: `repeat(${options.length}, 1fr)`, width: fullWidth ? '100%' : 'auto', bgcolor: 'grey.100', borderRadius: 999, p: '3px',
        '& .MuiToggleButton-root': { position: 'relative', zIndex: 1, border: 0, borderRadius: '999px !important', px: 1.75, height: 30, fontSize: 13, color: 'text.secondary', m: '0 !important', whiteSpace: 'nowrap', bgcolor: 'transparent !important', transition: 'color .2s' },
        '& .MuiToggleButton-root.Mui-selected': { color: 'text.primary', fontWeight: 600 }, '& .MuiToggleButton-root:hover:not(.Mui-selected)': { color: 'text.primary' } }}>
      <Box data-testid="seg-thumb" aria-hidden sx={{ position: 'absolute', zIndex: 0, top: 3, bottom: 3, left: 3, width: `calc((100% - 6px) / ${options.length})`, borderRadius: 999, bgcolor: 'background.paper', boxShadow: '0 1px 2px rgba(0,0,0,.12)', opacity: disabled ? 0.6 : 1,
        transform: `translateX(${idx * 100}%)`, transition: 'transform .22s cubic-bezier(.2,.8,.2,1)', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }} />
      {options.map(([v, l]) => <ToggleButton key={v} value={v}>{l}</ToggleButton>)}
    </ToggleButtonGroup>
  );
}

// 輸入列的參數小按鈕（膠囊樣式的下拉選單）：顯示目前的值；未選（空值）時顯示名稱、較淡；滑過顯示名稱與說明
// 膠囊狀態（下拉選單與按鈕共用）：預設灰底；滑過深一階；展開時淡主色底＋主色字；鍵盤聚焦只有一圈 2px 主色框
const pillOpen = { bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main' };
const pillFocus = { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 }; // 內縮：參數列可橫向捲動，外框畫在膠囊內才不會被裁切
const pillSx = (muted) => ({ height: 32, minHeight: 32, py: 0, lineHeight: 1, borderRadius: 999, bgcolor: 'grey.100', color: muted ? 'text.secondary' : 'text.primary', fontSize: 13, fontWeight: muted ? 400 : 500, px: 1.5, whiteSpace: 'nowrap',
  '&:hover': { bgcolor: 'grey.200' }, '&[aria-expanded="true"], &[aria-expanded="true"]:hover': pillOpen, '&.Mui-focusVisible': pillFocus });
function ChipSelect({ label, value, onChange, options, hint, strong, disabled }) {
  const empty = value === '' || value == null;
  return (
    <Tooltip describeChild placement="top" disableInteractive title={hint ? `${label}：${hint}` : label}>
      <MuiSelect size="small" value={value ?? ''} onChange={(e) => onChange(e.target.value)} displayEmpty disabled={disabled} inputProps={{ 'aria-label': label }}
        renderValue={(v) => (v === '' || v == null ? label : options.find(([k]) => k === v)?.[1] ?? v)}
        sx={{ ...pillSx(empty), px: 0, flexShrink: 0, ...(strong ? { bgcolor: (t) => alpha(t.palette.primary.main, 0.08), color: 'primary.main', fontWeight: 600, '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.14) } } : {}),
          '& .MuiOutlinedInput-notchedOutline, &:hover .MuiOutlinedInput-notchedOutline, &.Mui-focused .MuiOutlinedInput-notchedOutline': { border: 0 }, '& .MuiSelect-select': { py: 0, pl: 1.5, pr: '28px !important', height: '32px !important', minHeight: 'auto', boxSizing: 'border-box', display: 'flex', alignItems: 'center' }, '& .MuiSelect-icon': { right: 4, fontSize: 20, color: 'inherit' },
          // 與膠囊按鈕相同：展開時淡主色、鍵盤聚焦一圈外框；滑鼠點選後不留外框（不再出現雙層框）
          '& .MuiSelect-select:focus': { bgcolor: 'transparent' }, '&:has(.MuiSelect-select[aria-expanded="true"])': pillOpen, '&:has(.MuiSelect-select:focus-visible)': pillFocus }}>
        {options.map(([k, l]) => <MenuItem key={k || 'none'} value={k} sx={{ fontSize: 14 }}>{l}</MenuItem>)}
      </MuiSelect>
    </Tooltip>
  );
}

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
const modelLabel = (endpoint) => (endpoint === 'recraft/remove-background' ? 'Recraft 去背' : endpoint === 'recraft/crisp-upscale' ? 'Recraft 放大'
  : MODELS.find((m) => Object.values(m.endpoints).includes(endpoint) || Object.values(m.series || {}).includes(endpoint))?.label || endpoint);
const priceTip = (p) => (Number.isFinite(p) ? `・預估 ${usd(p)}／次` : '');
// 內容雜湊（SHA-256，十六進位）：參考圖去重、比對相同參數
const sha256Text = async (text) => {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
};
// 生成紀錄（伺服器）→ 畫面上的紀錄格式
const fromHistory = (h) => ({
  key: `h:${h.id}`, historyId: h.id, kind: h.kind === 'remove_bg' ? 'cutout' : h.kind === 'upscale' ? 'upscaled' : 'gen', sourceKey: h.source_id ? `h:${h.source_id}` : null, requestId: null, status: 'completed',
  imageUrl: h.url, error: '', createdAt: Date.parse(h.created_at), estUsd: null, model: modelLabel(h.model), endpoint: h.model, input: { ...(h.params || {}), ...(h.prompt ? { prompt: h.prompt } : {}) },
  mode: h.mode, pinned: !!h.pinned, seriesIndex: h.series_index, seriesTotal: h.series_total,
});
const isPending = (j) => j.requestId && !TERMINAL.includes(j.status) && j.status !== 'error';

export default function ImageStudioPage({ api, currentUserId }) {
  const toast = useToast();
  useWallet(api); // 點數摘要變動（匯率、倍率、餘額）時重繪台幣預估
  const [mode, setMode] = useState('character');
  const [modelId, setModelId] = useState(MODELS[0].id);
  const available = modelsFor(mode); // Recraft 沒有參考圖編輯，只出現在「文字生圖」
  const model = available.find((m) => m.id === modelId) || available[0];
  const [params, setParams] = useState({}); // 使用者選過的值；沒選過的用模型（依模式）的預設值
  const [count, setCount] = useState(null); // 未選時用資源設定的預設張數（1）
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
  const [layers, setLayers] = useState({});
  const [layerDialog, setLayerDialog] = useState(null); // { layers, elements, image_size }
  const [layerBusy, setLayerBusy] = useState(false);
  // 版面：作品牆篩選（全部／已加星號）、大小圖；檢視面板開關（null＝桌機預設開、平板手機預設關）；角色設定彈出框
  const [filter, setFilter] = useState('all');
  const [density, setDensity] = useState('lg');
  const [detailOpen, setDetailOpen] = useState(null);
  // 角色庫與專案（第 1 階段）
  const hasChars = !!api.imageStudio.characters;
  const [characters, setCharacters] = useState(null);
  const [projects, setProjects] = useState([]);
  const [charSel, setCharSel] = useState(null); // 選用的角色（含設定圖）
  const [lockOv, setLockOv] = useState(null); // 這次生成的鎖定（null＝角色預設）
  const [tempUnlock, setTempUnlock] = useState([]); // 衝突時選「這次解除」的鍵（生成後恢復）
  const [conflict, setConflict] = useState(null); // { keys }
  const [runAfter, setRunAfter] = useState(false);
  const [libOpen, setLibOpen] = useState(false);
  const [projOpen, setProjOpen] = useState(false);
  const [editor, setEditor] = useState(null); // { initial }
  const [lockAnchor, setLockAnchor] = useState(null);
  const [preview, setPreview] = useState(null); // 放大預覽：{ index }（作品牆目前篩選中的圖）
  const loadChars = async () => {
    if (!hasChars) return;
    try { const [c, p] = await Promise.all([api.imageStudio.characters(), api.imageStudio.projects()]); setCharacters(c); setProjects(p); }
    catch (e) { setCharacters((x) => x || []); toast(`讀取角色庫失敗：${e.message}`, 'error'); }
  };
  useEffect(() => { loadChars(); }, [api]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickCharacter = async (c) => {
    setLibOpen(false); setEditor(null); setLockOv(null); setTempUnlock([]); setMode('character');
    try { setCharSel(await api.imageStudio.characterGet(c.id)); } catch (e) { toast(e.message, 'error'); }
  };
  const [chAnchor, setChAnchor] = useState(null); // 角色設定（動作、表情、視角、構圖、場景、自訂提示詞）彈出框
  // 輸入列收合：只留一行摘要與生成鈕（記在這台瀏覽器）
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('imageStudio.composerCollapsed') === '1'; } catch { return false; } });
  const promptRef = useRef(null);
  // 參數列：放不下時左右捲動（隱藏捲動條），依捲動位置顯示左右箭頭
  const paramRow = useRef(null);
  const [paramArrows, setParamArrows] = useState({ left: false, right: false });
  const updateParamArrows = () => {
    const e = paramRow.current; if (!e) return;
    const left = e.scrollLeft > 1; const right = e.scrollLeft + e.clientWidth < e.scrollWidth - 1;
    setParamArrows((a) => (a.left === left && a.right === right ? a : { left, right }));
  };
  const scrollParams = (dir) => { const e = paramRow.current; if (e) e.scrollBy({ left: dir * Math.max(160, e.clientWidth * 0.6) }); };
  useEffect(() => {
    const e = paramRow.current; if (!e || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(updateParamArrows); ro.observe(e); [...e.children].forEach((c) => ro.observe(c));
    updateParamArrows();
    return () => ro.disconnect();
  }); // 每次重繪後重新觀察（參數按鈕會隨模式、模型增減）
  const setComposer = (v) => {
    setCollapsed(v);
    try { localStorage.setItem('imageStudio.composerCollapsed', v ? '1' : '0'); } catch { /* 無法記住也不影響使用 */ }
    if (!v) setTimeout(() => promptRef.current?.focus(), 0);
  };
  const galleryRef = useRef(null);
  const isLg = useMediaQuery((t) => t.breakpoints.up('lg'));
  const motionMs = useMediaQuery('(prefers-reduced-motion: reduce)') ? 0 : 220;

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

  // 生成資源與成本控制：用量、上限、單價（只做提示；上限與預算由伺服器加鎖檢查）
  const [quota, setQuota] = useState(null);
  const cfg = quota?.limits || null;
  const refreshQuota = () => { if (api.imageStudio.limits) api.imageStudio.limits().then(setQuota).catch(() => {}); };
  useEffect(refreshQuota, [api]);
  const budget = budgetStatus(quota);
  const [resAnchor, setResAnchor] = useState(null); // 進階資源設定（預設收合）
  const [charRefPick, setCharRefPick] = useState(null); // 角色圖帶入張數；未選時用設定預設（1＝只帶基準圖）
  const [similar, setSimilar] = useState(null); // 相同參數已有成果：{ items, opts }
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [upBusy, setUpBusy] = useState(false);
  const submitLock = useRef(false); // 防止連點：狀態更新前的第二次點擊直接忽略

  // 切換模型：只保留新模型支援的值（例如比例 1:1），其他改用該模型的預設值；不支援的參數不會送出
  // 延伸設計的比例預設「自動（同參考圖）」，文字生圖預設 1:1
  // 解析度：預設草稿 1K（模型沒有時用最低的開放等級）；只列開放的等級；不會自動提高
  const resKey = resolutionKey(model);
  const resOpts = tierOptions(model, cfg?.tiers);
  const eff = useMemo(() => Object.fromEntries(Object.entries(model.params).map(([k, p]) => {
    if (k === resKey) return [k, resOpts.some(([v]) => v === params[k]) ? params[k] : (defaultResolution(model, cfg) ?? defaultOf(p, mode))];
    return [k, p.options.some(([v]) => v === params[k]) ? params[k] : defaultOf(p, mode)];
  })), [model, params, mode, cfg]); // eslint-disable-line react-hooks/exhaustive-deps

  // 角色庫：選了角色時，伺服器把基準圖＋前 2 張設定圖（最多 3 張）放在參考圖最前面；lockOv＝這次生成的鎖定（null＝角色預設）
  const useChar = mode === 'character' && charSel?.id ? charSel : null;
  const charAvail = useChar ? Math.min(3, (useChar.baseImageId ? 1 : 0) + (useChar.refs?.length || 0)) : 0;
  const refCap = Math.min(model.maxRefs, cfg?.maxRefs ?? model.maxRefs); // 參考圖上限（含角色圖、姿勢圖）：模型上限與資源設定取小
  const charRefs = useChar ? Math.max(1, Math.min(charAvail, charRefPick ?? cfg?.defaults?.refs ?? 1, cfg?.maxRefs ?? 3)) : 0; // 預設只帶基準圖
  const effLocks = useChar ? { ...DEFAULT_LOCKS, ...(lockOv || useChar.locks), ...Object.fromEntries(tempUnlock.map((k) => [k, false])) } : null;
  // 參考圖：角色圖在前、姿勢圖固定最後一張（超過上限時先減角色圖，不會把姿勢圖擠掉）
  const readyRefs = refs.filter((r) => r.url).slice(0, Math.max(0, refCap - charRefs - (pose?.url ? 1 : 0)));
  const failedRefs = refs.filter((r) => r.error && !r.url).length + (pose?.error && !pose.url ? 1 : 0);
  const imageUrls = [...readyRefs.map((r) => r.url), ...(pose?.url ? [pose.url] : [])];
  const prompt = mode === 'character' ? characterPrompt({ ...ch, hasPose: !!pose?.url, refCount: readyRefs.length, refSyntax: model.refSyntax, character: useChar, locks: effLocks, charRefs }) : textPrompt(tx);
  const counts = countOptions(model, cfg);
  const n = counts.includes(count) ? count : counts.includes(cfg?.defaults?.count) ? cfg.defaults.count : counts[0];
  const plan = planRequests(model, mode, n); // Kling 2 張以上：系列模式一次請求；其他模型每張一個請求
  const endpoint = plan.endpoint;
  const input = useMemo(() => ({ prompt, ...buildParams(model, eff), ...(mode === 'character' ? { image_urls: imageUrls } : {}), ...(plan.series ? { series_amount: plan.perRequest } : {}) }), [prompt, model, eff, mode, imageUrls.join('|'), plan.series, plan.perRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  const refIssue = mode === 'character' ? [...refs, ...(pose ? [pose] : [])].map((r) => refProblem(model, r)).find(Boolean) || '' : '';
  const canGenerate = mode === 'character' ? (readyRefs.length > 0 || charRefs > 0) && !refs.some((r) => r.uploading) && !pose?.uploading && !refIssue : tx.prompt.trim().length > 0;
  // 預估費用：角色圖由伺服器帶入，預估時以角色基準圖的網址代表（張數影響部分模型的檢查）
  const estInput = useMemo(() => (useChar && /^https:/.test(useChar.baseUrl || '') ? { ...input, image_urls: [useChar.baseUrl, ...(input.image_urls || [])].slice(0, model.maxRefs) } : input), [input, useChar, model.maxRefs]);

  // 費用預估：參數停止變動 0.6 秒後查詢（官方 Estimate API）
  useEffect(() => {
    if (!canGenerate) { setEst({ loading: false, usd: null, error: '' }); return undefined; }
    setEst((e) => ({ ...e, loading: true, error: '' }));
    let alive = true; // 參數又改了：較慢回來的舊結果不更新畫面
    const t = setTimeout(() => {
      api.imageStudio.estimate(endpoint, estInput).then((r) => alive && setEst({ loading: false, usd: r.estimate?.usd != null ? Number(r.estimate.usd) : null, error: '' }))
        .catch((e) => alive && setEst({ loading: false, usd: null, error: e.message }));
    }, 600);
    return () => { alive = false; clearTimeout(t); };
  }, [api, endpoint, estInput, canGenerate]);

  // 參考圖上傳（縮圖後上傳到 Higgsfield，取得 image_urls 用的網址）
  // refsRef／poseRef：同一次選多張時，比對前面剛加入的（state 尚未更新）
  const refsRef = useRef(refs); refsRef.current = refs; const poseRef = useRef(pose); poseRef.current = pose;
  const addRefFiles = async (files, asPose = false) => {
    const list = [...(files || [])].slice(0, asPose ? 1 : Math.max(0, refCap - charRefs - (pose ? 1 : 0) - refs.length));
    if (!list.length) { if (!asPose) toast(`參考圖最多 ${refCap - charRefs - (pose ? 1 : 0)} 張${charRefs ? `（已帶入 ${charRefs} 張角色圖）` : ''}`, 'warning'); return; }
    for (const f of list) {
      const id = newKey();
      let img;
      try { img = await prepareImage(f); } catch (e) { toast(e.message, 'error'); continue; }
      // 完全相同的圖片（內容雜湊相同）不重複加入、不重複傳送
      const sha = await sha256Text(img.dataUrl);
      if ([...refsRef.current, poseRef.current].some((r) => r?.sha === sha)) { toast('這張圖已經加入，不重複傳送', 'info'); continue; }
      const item = { id, sha, preview: img.dataUrl, url: null, uploading: true, error: '', width: img.width, height: img.height };
      if (asPose) poseRef.current = item; else refsRef.current = [...refsRef.current, item];
      if (asPose) setPose(item); else setRefs((x) => [...x, item]);
      const done = (patch) => (asPose ? setPose((p) => (p?.id === id ? { ...p, ...patch } : p)) : setRefs((x) => x.map((r) => (r.id === id ? { ...r, ...patch } : r))));
      try { const r = await api.imageStudio.upload(img.dataUrl, img.type); done({ url: r.url, uploading: false }); }
      catch (e) { done({ uploading: false, error: e.message }); toast(`上傳失敗：${e.message}`, 'error'); }
    }
  };

  const refTotal = charRefs + readyRefs.length + (pose?.url ? 1 : 0);
  const refHashes = [...readyRefs, ...(pose?.url ? [pose] : [])].map((r) => r.sha).filter(Boolean);
  const simMeta = { mode, characterId: useChar?.id || null, characterRefs: charRefs, view: ch.view, refHashes };
  const warned = useRef(false);
  const afterSubmit = (r) => { notifyWallet(r?.wallet); if (r?.warn && !warned.current) { warned.current = true; toast('已使用預算或張數上限的 80% 以上', 'warning'); } };
  const generate = async (opts = {}) => {
    if (!canGenerate || generating || submitLock.current || budget.blocked) return;
    // 修改要求碰到鎖定的特徵：先讓使用者選「這次解除」或「保持鎖定」
    if (useChar && !opts.checked) {
      const keys = lockConflicts(`${ch.features}\n${ch.custom}`, effLocks);
      if (keys.length) { setConflict({ keys }); return; }
    }
    submitLock.current = true;
    try {
      // 相同參數已有成果：先問要直接使用或重新生成（只查資料庫，不呼叫生圖 API）
      if (!opts.force && api.imageStudio.findSimilar) {
        const items = await api.imageStudio.findSimilar(endpoint, input, simMeta).catch(() => []);
        if (items.length) { setSimilar({ items, opts }); return; }
      }
      await runGenerate();
    } finally { submitLock.current = false; refreshQuota(); }
  };
  const runGenerate = async () => {
    setBusy(true);
    // 平板、手機：送出後捲到作品牆，看得到生成中的作品
    if (!isLg) galleryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const snapshot = { model: model.label, endpoint, input, mode, characterId: useChar?.id || null, characterName: useChar?.name || null };
    const meta = simMeta;
    if (tempUnlock.length) setTempUnlock([]); // 「這次解除」只用於這一次
    // 同步回應的模型（Nano Banana 3）：每張一個請求、同時送出，回應即為成果，不需輪詢
    if (model.sync) {
      const keys = Array.from({ length: plan.requests }, () => newKey());
      setJobs((x) => [...keys.map((key) => ({ key, requestId: null, status: 'in_progress', imageUrl: null, error: '', createdAt: Date.now(), estUsd: est.usd, images: 1, ...snapshot })), ...x]);
      setBusy(false);
      await Promise.all(keys.map(async (key) => {
        try {
          const r = await api.imageStudio.submit(endpoint, input, key, meta);
          afterSubmit(r);
          const urls = r.imageUrls || [];
          replaceJob(key, (j) => expandImages(j, urls, r.usd != null ? Number(r.usd) : null, r.images || []));
          if (urls.length) setSelected((cur) => cur || key);
        } catch (e) {
          patchJob(key, { status: 'error', error: e.message });
          toast(e.message, 'error');
          notifyWallet();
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
          const r = await api.imageStudio.submit(endpoint, input, key, meta);
          afterSubmit(r);
          patchJob(key, { requestId: r.requestId, status: r.status || 'queued', ...(r.usd != null ? { estUsd: Number(r.usd) } : {}) });
        } catch (e) {
          patchJob(key, { status: 'error', error: e.message });
          toast(e.message, 'error');
          notifyWallet();
          break;
        }
      }
    } finally { setBusy(false); }
  };
  // 相同參數：直接使用既有圖片（已在作品牆的直接開啟；不在的加入作品牆）
  const applyExisting = (items) => {
    const keys = items.map((it) => `h:${it.id}`);
    setJobs((x) => {
      const have = new Set(x.map((j) => j.historyId).filter(Boolean));
      const add = items.filter((it) => !have.has(it.id)).map((it) => ({ key: `h:${it.id}`, historyId: it.id, kind: 'gen', requestId: null, status: 'completed', imageUrl: it.url, error: '', createdAt: Date.parse(it.createdAt) || Date.now(), estUsd: null, model: modelLabel(it.model), endpoint: it.model, input: { prompt: input.prompt }, mode }));
      return [...add, ...x];
    });
    const hit = jobs.find((j) => keys.includes(j.key) || items.some((it) => it.id === j.historyId));
    openDetail(hit?.key || keys[0]);
    setSimilar(null);
    toast('已使用既有圖片（未重新生成、未扣費）');
  };
  // 衝突時選「這次解除」：等鎖定更新後再生成
  useEffect(() => { if (runAfter) { setRunAfter(false); generate({ checked: true }); } }, [runAfter]); // eslint-disable-line react-hooks/exhaustive-deps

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
            if (TERMINAL.includes(s.status)) notifyWallet(); // 完成結算、失敗退回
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
  const [promptOpen, setPromptOpen] = useState(false); // 成果預覽：提示詞展開全部
  useEffect(() => { setPromptOpen(false); }, [current?.key]);
  // 提示詞超過 4 行才顯示「展開全部」（依實際排版量測）
  // 用 callback ref：切換「資訊／編輯」分頁時提示詞區塊會重新掛載，需重新量測
  const [promptEl, setPromptEl] = useState(null);
  const [promptClamped, setPromptClamped] = useState(false);
  useEffect(() => {
    const el = promptEl; if (!el || promptOpen) return undefined;
    const check = () => setPromptClamped(el.scrollHeight > el.clientHeight + 1);
    check();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(check); ro.observe(el);
    return () => ro.disconnect();
  }, [promptEl, current?.key, current?.input?.prompt, promptOpen, detailOpen, isLg]);
  const layerState = current ? layers[current.key] : null;
  const currentLayers = layerState ? { ...layerState, items: layerState.runs?.[layerState.active ?? 0]?.items ?? [] } : null;
  // 選取已保存的圖時，載入它之前拆好的圖層（每張只載入一次）
  useEffect(() => {
    if (!current?.historyId || layers[current.key] || !api.imageStudio.layers) return;
    const key = current.key;
    setLayers((x) => ({ ...x, [key]: { loading: true, runs: [], active: 0 } }));
    api.imageStudio.layers(current.historyId)
      .then(async (r) => { const list = await cacheLayers(r.layers); setLayers((x) => ({ ...x, [key]: { loading: false, runs: groupLayerRuns(list), active: 0 } })); })
      .catch(() => setLayers((x) => ({ ...x, [key]: { loading: false, runs: [], active: 0 } })));
  }, [current?.key, current?.historyId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 圖層拆分：比例取最接近原圖的；原圖傳網址（已保存的簽名網址、Higgsfield 網址）或 data URL（上傳的圖）
  // 拆分（或對某一圖層再次拆解）：分階段顯示進度（辨識 → 拆層 → 合成），失敗可重試並沿用設定
  // opt.target = { parentId, name, url }：再次拆解的父圖層（url 為顯示中的版本，通常是像素保真後的 blob）
  const [layerJob, setLayerJob] = useState(null); // { label, opt, analyzed, stage: decompose | compose | error, error, runKey }
  const toPayload = async (url) => {
    if (url.startsWith('data:')) return { dataUrl: url };
    if (!url.startsWith('blob:')) return { imageUrl: url };
    const blob = await (await fetch(url)).blob(); // 伺服器讀不到 blob 網址：轉成 data URL 送出
    return { dataUrl: await new Promise((res, rej) => { const fr2 = new FileReader(); fr2.onload = () => res(fr2.result); fr2.onerror = rej; fr2.readAsDataURL(blob); }) };
  };
  const createLayers = async (retryOpt) => {
    const src = current; const opt = retryOpt || layerDialog; const target = opt?.target;
    const srcUrl = target ? target.url : src?.imageUrl;
    if (!src || !srcUrl || !opt || layerBusy) return;
    setLayerDialog(null); setLayerBusy(true);
    setLayerJob({ label: target ? `再次拆解「${target.name}」` : '拆分圖層', opt, analyzed: !!opt.analysis?.elements, stage: 'decompose', error: '' });
    try {
      const img = new Image(); img.src = srcUrl; await img.decode().catch(() => {});
      const r = await api.imageStudio.layersCreate({
        sourceId: target ? target.parentId : src.historyId || null, ...(await toPayload(srcUrl)),
        split: opt.split, layers: opt.layers, elements: opt.elements.trim(), image_size: opt.image_size, aspect_ratio: nearestRatio(img.naturalWidth, img.naturalHeight), thinking_level: 'medium',
      });
      const [run] = groupLayerRuns(r.layers);
      if (target) {
        // 子圖層：從伺服器讀回全部拆分紀錄並切到這一次；讀不到（未保存）時直接加在最前面
        await fetchSubRuns(target.parentId);
        patchSub(target.parentId, (st) => { const at = st.runs.findIndex((g) => g.run === run.run); return at >= 0 ? { ...st, open: true, active: at } : { ...st, open: true, runs: [run, ...st.runs], active: 0 }; });
        patchLayer(target.parentId, (l) => ({ ...l, hasChildren: true }));
        setLayerJob((j) => j && { ...j, stage: 'compose', runKey: `sub:${target.parentId}|${run.run}` });
      } else {
        // 新的一次拆分放最前面並切過去；相同圖片＋相同設定已拆過（cached）：切到那次紀錄，不新增、不扣款
        setLayers((x) => {
          const runs = x[src.key]?.runs || [];
          const at = runs.findIndex((g) => g.run === run.run);
          return { ...x, [src.key]: at >= 0 ? { ...x[src.key], loading: false, active: at } : { loading: false, runs: [run, ...runs], active: 0 } };
        });
        setLayerJob((j) => j && { ...j, stage: 'compose', runKey: `${src.key}|${run.run}` });
      }
     
      notifyWallet(r.wallet);
      toast(r.cached ? `相同圖片與設定已拆過，直接載入（未重新扣款）` : `已拆成 ${r.layers.length} 層（${r.wallet?.charged != null ? `扣 ${fmtTwd(r.wallet.charged)}` : `約 ${usd(Number(r.usd))}`}）`);
    } catch (e) { setLayerJob((j) => j && { ...j, stage: 'error', error: e.message }); } finally { setLayerBusy(false); }
  };
  // 手動重新命名圖層：Enter 或離開輸入框儲存、Esc 取消；清空 = 恢復預設名稱；存到伺服器（重新整理後仍在）
  const [renaming, setRenamingState] = useState(null); // { id, value }
  const renameRef = useRef(null); // Enter 與離開輸入框可能同時觸發：只存一次
  const renameSeq = useRef({}); const renameChain = useRef({});
  const setRenaming = (v) => { renameRef.current = v; setRenamingState(v); };
  const saveRename = async () => {
    const ed = renameRef.current; setRenaming(null);
    if (!ed) return;
    const item = findLayer(ed.id);
    const name = ed.value.trim() || null;
    if (!item || (item.name || null) === name || (!item.name && name === layerName(item))) return;
    const prev = item.name ?? null;
    // 連續改名時，只採用最後一次的伺服器回應（較慢回來的舊回應不覆蓋）
    const seq = (renameSeq.current[ed.id] || 0) + 1; renameSeq.current[ed.id] = seq;
    const latest = () => renameSeq.current[ed.id] === seq;
    patchLayer(ed.id, (l) => ({ ...l, name }));
    // 同一圖層的改名依序送出，伺服器最後存的一定是最後一次的名稱
    const req = (renameChain.current[ed.id] || Promise.resolve()).catch(() => {}).then(() => api.imageStudio.layerRename(ed.id, name ?? ''));
    renameChain.current[ed.id] = req;
    try { const r = await req; if (latest()) patchLayer(ed.id, (l) => ({ ...l, name: r.name })); }
    catch (e) { if (latest()) patchLayer(ed.id, (l) => ({ ...l, name: prev })); toast(`重新命名失敗：${e.message}`, 'error'); }
  };
  // 圖層名稱（第一層與子圖層共用）：雙擊或按鉛筆就地編輯
  const nameCell = (l, name) => (renaming?.id === l.id ? (
    <InputBase autoFocus value={renaming.value} onChange={(e) => setRenaming({ ...renaming, value: e.target.value.slice(0, 30) })} onBlur={saveRename}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveRename(); } else if (e.key === 'Escape') { e.preventDefault(); setRenaming(null); } e.stopPropagation(); }}
      inputProps={{ 'aria-label': '圖層名稱', onFocus: (e) => e.target.select() }} sx={{ flex: 1, ml: 0.5, fontSize: 13, px: 0.75, borderRadius: 1, border: 1, borderColor: 'primary.main', bgcolor: 'background.paper' }} />
  ) : (
    <Typography fontSize={13} sx={{ flex: 1, ml: 0.5, minWidth: 0, cursor: l.id ? 'text' : 'default' }} color={l.visible ? 'text.primary' : 'text.disabled'} noWrap data-testid="is-layer-name"
      title={l.id ? '雙擊可重新命名' : undefined} onDoubleClick={() => l.id && setRenaming({ id: l.id, value: name })}>{name}</Typography>
  ));
  // 拆分前：AI 辨識元素，帶入拆分方式、層數與元素（由後到前）
  const analyzeForLayers = async () => {
    const d = layerDialog; const srcUrl = d?.target ? d.target.url : current?.imageUrl;
    if (!srcUrl || !d || d.analysis?.loading) return;
    setLayerDialog({ ...d, analysis: { loading: true } });
    try {
      const r = await api.imageStudio.layersAnalyze(await toPayload(srcUrl));
      if (!r.cached) notifyWallet();
      setLayerDialog((x) => x && { ...x, ...r.suggestion, analysis: { elements: r.elements, cached: r.cached, usd: Number(r.usd) } });
    } catch (e) { setLayerDialog((x) => x && { ...x, analysis: { error: e.message } }); }
  };
  // 只改目前這次拆分的圖層；以圖層 id 區分（不同次拆分的同名圖層互不影響）
  const layerKey = (l) => l.id || `${l.run}:${l.index}`;
  const updateLayers = (fn) => setLayers((x) => {
    const st = x[current.key]; const a = st.active ?? 0;
    return { ...x, [current.key]: { ...st, runs: st.runs.map((r, i) => (i === a ? { ...r, items: fn(r.items) } : r)) } };
  });
  const toggleLayer = (k) => updateLayers((items) => items.map((l) => (layerKey(l) === k ? { ...l, visible: !l.visible } : l)));
  const layerName = (l) => l.name || (l.index === 0 ? '背景' : `圖層 ${l.index}`);
  // 像素保真合成：每次拆分（run）在背景執行緒計算一次；看得到的部分換回原圖像素，被遮住處保留 AI 補畫並可標示
  // faithful[`${圖片 key}|${run}`] = { status: running | done | error, byIndex: { [層序]: { url, aiUrl, aiRatio, warn } }, stats, error }
  const [faithful, setFaithful] = useState({});
  const [faithfulOn, setFaithfulOn] = useState(true);
  const decodedRef = useRef(new Set()); const decodingRef = useRef(new Set()); const shownRef = useRef({ key: null, entries: null }); const [, setDecodeTick] = useState(0); // 疊合圖解碼狀態
  const [propsOpen, setPropsOpen] = useState(true); // 成果預覽：詳細資訊展開
  // 成果預覽：資訊／編輯分頁（預設編輯；切換後換圖仍保留）
  const [panelTab, setPanelTab] = useState('edit');
  const menuAction = useRef(null);
  const [layerMenu, setLayerMenu] = useState(null); // { anchor, label, items: [[key, label, icon, onClick, disabled]] }
  const [showAi, setShowAi] = useState(false);
  const blobUrls = useRef([]);
  useEffect(() => () => blobUrls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  const runKey = current && currentLayers?.items?.length ? `${current.key}|${currentLayers.items[0].run}` : null;
  const fr = runKey ? faithful[runKey] : null;
  // 計算一次拆分（key）的像素保真結果：originalUrl 為原圖（再次拆解時為父圖層），items 為該次的圖層
  const startFaithful = (key, originalUrl, list) => {
    const items = [...list].sort((a, b) => a.index - b.index);
    if (!originalUrl || items.some((l) => !l.url)) return;
    setFaithful((x) => ({ ...x, [key]: { status: 'running' } }));
    import('../../features/image-studio/composeClient')
      .then(({ composeFaithful }) => composeFaithful(originalUrl, items.map((l) => l.url)))
      .then((r) => {
        blobUrls.current.push(...r.urls, ...r.aiUrls.filter(Boolean));
        const byIndex = Object.fromEntries(items.map((l, i) => [l.index, { url: r.urls[i], aiUrl: r.aiUrls[i], aiRatio: r.stats.layers[i].aiRatio, warn: r.stats.layers[i].warn }]));
        setFaithful((x) => ({ ...x, [key]: { status: 'done', byIndex, stats: r.stats } }));
      })
      .catch((e) => setFaithful((x) => ({ ...x, [key]: { status: 'error', error: e.message } })));
  };
  useEffect(() => {
    if (!runKey || faithful[runKey] || !current?.imageUrl) return;
    startFaithful(runKey, current.imageUrl, currentLayers.items);
  }, [runKey, current?.imageUrl]); // eslint-disable-line react-hooks/exhaustive-deps
  const faithfulReady = faithfulOn && fr?.status === 'done';
  const displayUrl = (l) => (faithfulReady && fr.byIndex[l.index]?.url) || l.url;

  // ── 再次拆解：子圖層 sub[父圖層 id] = { loading, runs, active, open, replace }（預設顯示父圖層，replace＝以子圖層取代）──
  const [sub, setSub] = useState({});
  const blankSub = { loading: false, runs: [], active: 0, open: true, replace: false };
  const patchSub = (pid, fn) => setSub((x) => ({ ...x, [pid]: fn(x[pid] || blankSub) }));
  const subRun = (pid) => sub[pid]?.runs?.[sub[pid].active ?? 0];
  const subItems = (pid) => subRun(pid)?.items ?? [];
  const subKey = (pid) => (subRun(pid) ? `sub:${pid}|${subRun(pid).run}` : null);
  const subFr = (pid) => (subKey(pid) ? faithful[subKey(pid)] : null);
  const subReady = (pid) => faithfulOn && subFr(pid)?.status === 'done';
  const displaySubUrl = (pid, c) => (subReady(pid) && subFr(pid).byIndex[c.index]?.url) || c.url;
  // 從伺服器讀回某圖層的子圖層（所有拆分紀錄）
  const fetchSubRuns = async (pid, open = true) => {
    patchSub(pid, (st) => ({ ...st, loading: true, open: open || st.open }));
    try {
      const r = await api.imageStudio.layers(pid);
      const runs = groupLayerRuns(await cacheLayers(r.layers));
      patchSub(pid, (st) => ({ ...st, loading: false, runs, active: Math.min(st.active ?? 0, Math.max(0, runs.length - 1)) }));
      return runs;
    } catch (e) { patchSub(pid, (st) => ({ ...st, loading: false })); toast(`讀取子圖層失敗：${e.message}`, 'error'); return []; }
  };
  const toggleSub = (l) => { if (!sub[l.id]?.runs?.length && !sub[l.id]?.loading) fetchSubRuns(l.id); else patchSub(l.id, (st) => ({ ...st, open: !st.open })); };
  // 子圖層的像素保真：以父圖層（顯示中的版本）為原圖；等父圖層合成完成後才開始
  useEffect(() => {
    if (fr?.status === 'running') return;
    for (const l of currentLayers?.items || []) {
      const st = sub[l.id]; const key = subKey(l.id);
      if (!st?.open || !key || faithful[key]) continue;
      startFaithful(key, displayUrl(l), subItems(l.id));
      break; // 一次一個，避免同時佔用太多資源
    }
  }); // 每次重繪檢查（子圖層、父圖層合成狀態都會影響）
  // 依 id 修改任一圖層（第一層或子圖層）：重新命名、顯示／隱藏
  const patchLayer = (id, fn) => {
    const mapSt = (st) => (st?.runs ? { ...st, runs: st.runs.map((r) => (r.items.some((l) => l.id === id) ? { ...r, items: r.items.map((l) => (l.id === id ? fn(l) : l)) } : r)) } : st);
    setLayers((x) => Object.fromEntries(Object.entries(x).map(([k, st]) => [k, mapSt(st)])));
    setSub((x) => Object.fromEntries(Object.entries(x).map(([k, st]) => [k, mapSt(st)])));
  };
  const findLayer = (id) => [...(currentLayers?.items || []), ...Object.values(sub).flatMap((st) => st?.runs?.flatMap((r) => r.items) || [])].find((l) => l.id === id);
  // 合成階段：該次拆分的像素保真完成（或失敗）後收起進度
  const jobCompose = layerJob?.stage === 'compose' ? (faithfulOn ? faithful[layerJob.runKey]?.status || 'running' : 'done') : null;
  useEffect(() => { if (jobCompose === 'done' || jobCompose === 'error') setLayerJob(null); }, [jobCompose]);
  // 處理進度：辨識（若使用）→ 拆層 → 合成；失敗顯示原因與重試（沿用設定）
  const stageChip = (key, label, status) => (
    <Box key={key} data-testid={`job-stage-${key}`} data-status={status} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, height: 24, borderRadius: 999, fontSize: 12,
      bgcolor: status === 'error' ? (t) => alpha(t.palette.warning.main, 0.12) : status === 'running' ? (t) => alpha(t.palette.primary.main, 0.08) : 'grey.100',
      color: status === 'error' ? 'warning.dark' : status === 'pending' ? 'text.disabled' : 'text.primary' }}>
      {status === 'running' ? <CircularProgress size={11} /> : status === 'done' ? <CheckIcon sx={{ fontSize: 14 }} color="success" /> : status === 'error' ? <ErrorOutline sx={{ fontSize: 14 }} /> : null}{label}
    </Box>
  );
  const jobBox = layerJob && (
    <Box data-testid="is-layer-job" sx={{ p: 1.25, borderRadius: 1.5, border: 1, borderColor: layerJob.stage === 'error' ? 'warning.light' : 'divider', bgcolor: 'background.paper' }} aria-live="polite">
      <Stack direction="row" alignItems="center" gap={1}>
        <Typography fontSize={12.5} fontWeight={600} sx={{ flex: 1 }}>{layerJob.label}</Typography>
        {layerJob.stage === 'error' && <IconButton size="small" aria-label="關閉進度" onClick={() => setLayerJob(null)}><CloseIcon fontSize="small" /></IconButton>}
      </Stack>
      <Stack direction="row" gap={0.75} mt={0.75} flexWrap="wrap">
        {layerJob.analyzed && stageChip('analyze', '辨識', 'done')}
        {stageChip('decompose', '拆層', layerJob.stage === 'decompose' ? 'running' : layerJob.stage === 'error' ? 'error' : 'done')}
        {stageChip('compose', '合成', layerJob.stage === 'compose' ? (jobCompose === 'done' ? 'done' : 'running') : 'pending')}
      </Stack>
      {layerJob.stage === 'decompose' && <Typography fontSize={12} color="text.secondary" mt={0.75}>約需 30 秒到 2 分鐘</Typography>}
      {layerJob.stage === 'error' && (
        <Stack direction="row" alignItems="center" gap={1} mt={1}>
          <Typography fontSize={12.5} color="warning.dark" sx={{ flex: 1 }}>{layerJob.error}</Typography>
          <Button size="small" variant="outlined" startIcon={<ReplayOutlined />} disabled={layerBusy} onClick={() => createLayers(layerJob.opt)}>重試</Button>
        </Stack>
      )}
    </Box>
  );
  // 匯出 ZIP／PSD：照畫面上的順序（由下到上）、名稱與顯示狀態；套件按下時才載入
  const [exporting, setExporting] = useState('');
  const exportAll = async (kind) => {
    const items = currentLayers?.items || [];
    if (!items.length || exporting) return;
    setExporting(kind);
    try {
      const { exportLayers, exportFileName } = await import('../../features/image-studio/layerExport');
      // 有子圖層的圖層：子圖層放進群組／資料夾；顯示狀態照畫面（以子圖層取代時父圖層隱藏、子圖層顯示）
      const list = await Promise.all(items.map(async (l) => {
        let kids = subItems(l.id);
        if (!kids.length && l.hasChildren) kids = (await fetchSubRuns(l.id, false))[0]?.items || [];
        const replace = !!sub[l.id]?.replace && kids.length > 0;
        const sr = subReady(l.id) ? subFr(l.id) : null;
        return { url: displayUrl(l), name: layerName(l), visible: l.visible && !replace, aiRatio: faithfulReady ? fr.byIndex[l.index]?.aiRatio ?? null : null,
          ...(kids.length ? { children: kids.map((c) => ({ url: displaySubUrl(l.id, c), name: layerName(c), visible: l.visible && replace && c.visible, aiRatio: sr ? sr.byIndex[c.index]?.aiRatio ?? null : null })) } : {}) };
      }));
      const blob = await exportLayers(kind, list, { pixelFaithful: faithfulReady });
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = href; a.download = exportFileName(kind); document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
    } catch (e) { toast(`匯出失敗：${e.message}`, 'error'); } finally { setExporting(''); }
  };
  const addAsRef = async (j) => {
    if (!j?.imageUrl) return;
    const sha = j.historyId ? await sha256Text(`history:${j.historyId}`) : await sha256Text(j.imageUrl);
    if ([...refs, pose].some((r) => r?.sha === sha)) { toast('這張圖已經是參考圖，不重複傳送', 'info'); return; }
    if (refs.length + (pose ? 1 : 0) >= refCap) { toast(`參考圖最多 ${refCap} 張`, 'warning'); return; }
    const id = newKey();
    let local = j.imageUrl.startsWith('data:'); // 去背結果、上傳的圖片：先上傳到 Higgsfield 取得網址
    // 網址圖若是 WEBP（Kling 只收 JPG／PNG）：先抓下來轉成 PNG 再上傳；抓不到時沿用原網址
    let srcUrl = j.imageUrl;
    if (!local) {
      try { const blob = await (await fetch(j.imageUrl)).blob(); if (blob.type === 'image/webp') { srcUrl = (await prepareImage(blob)).dataUrl; local = true; } } catch { /* 沿用原網址 */ }
    }
    setRefs((x) => [...x, { id, sha, preview: j.imageUrl, url: local ? null : j.imageUrl, uploading: local, error: '' }]);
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

  // 放大（Recraft Crisp Upscale）：保留原圖內容放大、不重新生成（角色與構圖不變）；結果另存一張，標示來源
  const upscale = async () => {
    const src = current;
    if (!src?.historyId || upBusy) return;
    setUpBusy(true);
    try {
      const r = await api.imageStudio.upscale(src.historyId);
      notifyWallet(r.wallet);
      const key = r.id ? `h:${r.id}` : newKey();
      setJobs((x) => [{ key, kind: 'upscaled', sourceKey: src.key, historyId: r.id || null, requestId: null, status: 'completed', imageUrl: r.url || r.dataUrl, error: '', createdAt: Date.now(), estUsd: r.usd != null ? Number(r.usd) : null, model: 'Recraft 放大', endpoint: 'recraft/crisp-upscale', input: src.input || {}, mode: src.mode }, ...x]);
      setSelected(key);
      afterSubmit(r);
      toast('已完成放大（保留原圖內容，未重新生成）');
    } catch (e) { toast(e.message, 'error'); } finally { setUpBusy(false); refreshQuota(); }
  };

  // 去背（Recraft）：生成結果傳網址、上傳的圖片傳 data URL；結果以新的紀錄加入，可與原圖對照
  const removeBg = async () => {
    const src = current;
    if (!src?.imageUrl || bgBusy) return;
    setBgBusy(true);
    try {
      const r = await api.imageStudio.removeBg({ ...(src.imageUrl.startsWith('data:') ? { dataUrl: src.imageUrl } : { imageUrl: src.imageUrl }), sourceId: src.historyId });
      notifyWallet(r.wallet);
      const key = newKey();
      setJobs((x) => [{ key, kind: 'cutout', sourceKey: src.key, historyId: r.id || null, requestId: null, status: 'completed', imageUrl: r.url || r.dataUrl, error: '', createdAt: Date.now(), estUsd: Number(r.usd ?? 0.01), model: 'Recraft 去背', input: src.input || {}, mode: src.mode }, ...x]);
      setSelected(key); setView('compare');
      afterSubmit(r);
      toast('已完成去背');
    } catch (e) { toast(e.message, 'error'); } finally { setBgBusy(false); refreshQuota(); }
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

  // 加入最愛／刪除（只對已保存的紀錄）
  const togglePin = async (j) => {
    try { const r = await api.imageStudio.pin(j.historyId, !j.pinned); patchJob(j.key, { pinned: r.pinned }); toast(r.pinned ? '已加入最愛，不會自動刪除' : `已移除最愛，${history.keepDays} 天後自動刪除`); }
    catch (e) { toast(e.message, 'error'); }
  };
  const removeSaved = async (j) => {
    setConfirmDelete(null);
    try { await api.imageStudio.deleteImage(j.historyId); evict([j.historyId]); setJobs((x) => x.filter((y) => y.key !== j.key)); if (selected === j.key) setSelected(null); toast('已刪除'); }
    catch (e) { toast(e.message, 'error'); }
  };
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
  // 生成中（送出中、排隊中、生成中，含 Nano Banana 3 等待回應）：鎖住生成鈕與參數選項，全部完成、失敗或取消後才恢復
  const generating = busy || jobs.some((j) => j.status === 'queued' || j.status === 'in_progress');
  const showDetail = !!current && (detailOpen ?? isLg);
  // 桌機檢視面板高度＝從面板目前的頂端到視窗底部（保留 16px）：頁面未捲動時面板較低也不會被切掉；直接改 style 不觸發重繪
  const pageRef = useRef(null);
  useEffect(() => {
    const page = pageRef.current; const el = canvasRef.current;
    if (!isLg || !showDetail || !page || !el) return undefined;
    let raf = 0;
    const fit = () => { raf = 0; const top = Math.max(el.getBoundingClientRect().top, APPBAR_H + 16); el.style.maxHeight = `${Math.max(240, Math.floor(window.innerHeight - top - 16))}px`; };
    const queue = () => { if (!raf) raf = requestAnimationFrame(fit); };
    fit();
    page.addEventListener('scroll', queue, { passive: true }); window.addEventListener('resize', queue);
    return () => { page.removeEventListener('scroll', queue); window.removeEventListener('resize', queue); if (raf) cancelAnimationFrame(raf); };
  }, [isLg, showDetail]);
  const openDetail = (key) => { setSelected(key); setDetailOpen(true); };
  // 輸入框按 Ctrl／⌘ + Enter 直接生成
  const submitKey = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); generate(); } };

  // ── 版面（參考 Higgsfield）：中間作品牆、底部固定輸入列（提示詞＋參數小按鈕＋生成）、點作品在右側檢視（大圖、工具、圖層、屬性）──
  const gallery = useMemo(() => (filter === 'pinned' ? jobs.filter((j) => j.pinned) : jobs), [jobs, filter]);
  // 作品牆格子：只在紀錄、選取或篩選改變時重新產生（輸入提示詞等其他狀態變動時沿用，避免每次按鍵重繪全部格子）
  // （openDetail、cancel 只用到 setState，沿用舊的函式不影響結果）
  const tiles = useMemo(() => gallery.map((j, i) => (
            <Box key={j.key} role="button" tabIndex={0} aria-label={`第 ${filter === 'pinned' ? jobs.length - jobs.indexOf(j) : jobs.length - i} 張：${j.kind === 'cutout' ? '去背結果' : j.kind === 'upload' ? '上傳的圖片' : STATUS_LABEL[j.status] || j.status}`} aria-pressed={current?.key === j.key && showDetail}
              onClick={() => openDetail(j.key)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(j.key); } }}
              sx={{ position: 'relative', aspectRatio: '1', borderRadius: 1.5, overflow: 'hidden', cursor: 'pointer', outline: 2, outlineOffset: -2, outlineColor: current?.key === j.key && showDetail ? (t) => t.palette.primary.main : 'transparent', bgcolor: 'grey.100', display: 'flex', alignItems: 'center', justifyContent: 'center',
                '&:hover .is-tile-meta, &:focus-visible .is-tile-meta': { opacity: 1 }, '&:focus-visible': { outlineColor: (t) => t.palette.primary.main } }}>
              {j.imageUrl ? <CachedImg cacheId={j.historyId} thumb={480} src={j.imageUrl} alt="" loading="lazy" decoding="async" sx={{ width: '100%', height: '100%', objectFit: j.kind === 'cutout' ? 'contain' : 'cover', transition: 'transform .2s', '@media (prefers-reduced-motion: no-preference)': { '[role=button]:hover > &': { transform: 'scale(1.03)' } } }} />
                : TERMINAL.includes(j.status) || j.status === 'error' ? <ImageOutlined sx={{ color: 'text.disabled' }} /> : <Stack alignItems="center" gap={0.75}><CircularProgress size={22} /><Typography fontSize={12} color="text.secondary">{STATUS_LABEL[j.status] || '生成中'}</Typography></Stack>}
              {j.imageUrl && (
                <Box className="is-tile-meta" sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, px: 1, pt: 3, pb: 0.75, color: '#fff', fontSize: 12, background: 'linear-gradient(transparent, rgba(0,0,0,.6))', opacity: 0, transition: 'opacity .15s', pointerEvents: 'none', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{j.model}</Box>
              )}
              {j.pinned && <FavoriteIcon aria-label="最愛" sx={{ position: 'absolute', top: 6, right: 6, fontSize: 18, color: '#fff', filter: 'drop-shadow(0 1px 2px rgba(0,0,0,.5))' }} />}
              {j.kind && j.kind !== 'gen' && <Chip size="small" label={j.kind === 'cutout' ? '去背' : '上傳'} sx={{ position: 'absolute', top: 5, left: 5, height: 19, fontSize: 11, bgcolor: 'rgba(255,255,255,.92)', '& .MuiChip-label': { px: 0.75 } }} />}
              {j.status !== 'completed' && (TERMINAL.includes(j.status) || j.status === 'error' || j.requestId) && (
                <Chip size="small" label={STATUS_LABEL[j.status] || j.status} color={STATUS_COLOR[j.status] || 'default'}
                  onDelete={j.status === 'queued' && j.requestId ? () => cancel(j) : undefined} deleteIcon={<Tooltip title="取消"><CloseIcon /></Tooltip>}
                  sx={{ position: 'absolute', bottom: 5, left: 5, right: 5, height: 20, fontSize: 11, '& .MuiChip-label': { px: 0.75 } }} />
              )}
            </Box>
          )), [gallery, jobs, filter, current?.key, showDetail]); // eslint-disable-line react-hooks/exhaustive-deps
  const thumb = (r, alt, onRemove) => (
    <Box key={r.id} sx={{ position: 'relative', width: 52, height: 52, flexShrink: 0, borderRadius: 1.5, overflow: 'hidden', border: 1, borderColor: r.error ? 'error.main' : 'divider', bgcolor: 'grey.50' }}>
      <Box component="img" src={r.preview} alt={alt} sx={{ width: '100%', height: '100%', objectFit: 'contain', opacity: r.uploading ? 0.5 : 1 }} />
      {r.uploading && <CircularProgress size={18} sx={{ position: 'absolute', top: 'calc(50% - 9px)', left: 'calc(50% - 9px)' }} />}
      <IconButton size="small" aria-label={alt === '參考姿勢圖' ? '移除姿勢圖' : '移除參考圖'} onClick={onRemove} disabled={generating} sx={{ position: 'absolute', top: 1, right: 1, bgcolor: 'rgba(255,255,255,.9)', p: 0.125, '&:hover': { bgcolor: '#fff' } }}><CloseIcon sx={{ fontSize: 14 }} /></IconButton>
    </Box>
  );
  // 進階資源設定（預設收合）：角色圖帶入張數、參考圖數量、目前用量與上限
  const fmtUse = (x) => (x.usd ? `US$${x.used.toFixed(2)}／${x.limit.toFixed(2)}` : `${x.used}／${x.limit} 張`);
  const resPopover = cfg && (
    <Popover open={!!resAnchor} anchorEl={resAnchor} onClose={() => setResAnchor(null)} anchorOrigin={{ vertical: 'top', horizontal: 'left' }} transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      slotProps={{ paper: { role: 'dialog', 'aria-label': '進階資源設定', sx: { p: 2, width: 340, maxWidth: 'calc(100vw - 24px)', borderRadius: 2, mt: -1 } } }}>
      <Stack gap={1.5}>
        <Stack direction="row" alignItems="center"><Typography fontSize={14} fontWeight={700} sx={{ flex: 1 }}>進階資源設定</Typography>
          {quota?.canConfigure && <Button size="small" startIcon={<TuneOutlined />} onClick={() => { setResAnchor(null); setSettingsOpen(true); }}>管理設定</Button>}</Stack>
        {mode === 'character' && useChar && charAvail > 1 && (
          <Box>
            <Typography fontSize={12.5} color="text.secondary" mb={0.75}>角色圖帶入張數（基準圖優先，其次依視角挑選設定圖）</Typography>
            <Segmented label="角色圖帶入張數" fullWidth value={String(charRefs)} onChange={(v) => setCharRefPick(Number(v))}
              options={Array.from({ length: Math.min(charAvail, cfg.maxRefs) }, (_, i) => [String(i + 1), `${i + 1} 張`])} />
          </Box>
        )}
        <Box component="dl" m={0} data-testid="is-quota" sx={{ fontSize: 13, '& > div': { display: 'flex', justifyContent: 'space-between', py: 0.5 }, '& > div + div': { borderTop: 1, borderColor: 'divider' } }}>
          {mode === 'character' && <div><Box component="dt" color="text.secondary">參考圖</Box><Box component="dd" m={0}>{refTotal} 張（建議 {cfg.recommendRefs} 張內，上限 {refCap} 張）</Box></div>}
          {budget.items.filter((x) => x.scope === 'user' || quota?.canConfigure).map((x) => (
            <div key={x.scope + x.key}><Box component="dt" color="text.secondary">{x.label}</Box>
              <Box component="dd" m={0} sx={{ color: x.ratio >= 1 ? 'error.main' : x.ratio >= (cfg.warnRatio ?? 0.8) ? 'warning.dark' : 'text.primary', fontWeight: 500 }}>{fmtUse(x)}</Box></div>
          ))}
        </Box>
        <Typography fontSize={12} color="text.secondary">預估金額依各服務官方預估或管理員設定的單價；實際金額以帳單為準。</Typography>
      </Stack>
    </Popover>
  );
  const chCount = ['action', 'expression', 'view', 'framing', 'scene'].filter((k) => ch[k]).length + (ch.custom.trim() ? 1 : 0);
  const chPopover = (
    <Popover open={!!chAnchor} anchorEl={chAnchor} onClose={() => setChAnchor(null)} anchorOrigin={{ vertical: 'top', horizontal: 'left' }} transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      slotProps={{ paper: { role: 'dialog', 'aria-label': '角色設定', sx: { p: 2, width: 340, maxWidth: 'calc(100vw - 24px)', borderRadius: 2, mt: -1 } } }}>
      <Stack gap={1.5}>
        <Stack direction="row" alignItems="center"><Typography fontSize={14} fontWeight={700} sx={{ flex: 1 }}>角色設定</Typography>
          {chCount > 0 && <Button size="small" color="inherit" onClick={() => setCh({ ...ch, action: '', expression: '', view: '', framing: '', scene: '', custom: '' })}>清除</Button>}</Stack>
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
          <Select label="動作" value={ch.action} onChange={(v) => setCh({ ...ch, action: v })} options={ACTIONS} />
          <Select label="表情" value={ch.expression} onChange={(v) => setCh({ ...ch, expression: v })} options={EXPRESSIONS} />
          <Select label="視角" value={ch.view} onChange={(v) => setCh({ ...ch, view: v })} options={VIEWS} />
          <Select label="構圖" value={ch.framing} onChange={(v) => setCh({ ...ch, framing: v })} options={FRAMINGS} />
        </Box>
        <Select label="場景" value={ch.scene} onChange={(v) => setCh({ ...ch, scene: v })} options={SCENES} />
        <TextField label="自訂提示詞（選填）" multiline minRows={2} size="small" value={ch.custom} onChange={(e) => setCh({ ...ch, custom: e.target.value.slice(0, 1000) })} slotProps={{ inputLabel: { shrink: true } }} />
      </Stack>
    </Popover>
  );
  const summary = mode === 'text' ? tx.prompt.trim() : [ch.features.trim(), refs.length ? `參考圖 ${refs.length} 張` : ''].filter(Boolean).join('・');
  // 收合／展開：同一個面板，內容以高度過渡切換（系統設定減少動態效果時不做動畫）
  const composer = (
    <Paper elevation={0} component="section" aria-label="生成設定" sx={{ position: 'sticky', bottom: { xs: 8, md: 16 }, zIndex: 5, borderRadius: 3, border: 1, borderColor: 'grey.300', overflow: 'hidden', boxShadow: '0 4px 16px rgba(17,24,39,.06), 0 1px 2px rgba(17,24,39,.04)' }}>
      <Collapse in={collapsed} timeout={motionMs} unmountOnExit data-testid="is-composer-collapsed">
        <Box sx={{ p: 1, pl: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
      <Box component="button" type="button" aria-label="展開輸入列" onClick={() => setComposer(false)}
        sx={{ flex: 1, minWidth: 0, textAlign: 'left', border: 0, bgcolor: 'transparent', cursor: 'text', font: 'inherit', fontSize: 15, py: 1, color: summary ? 'text.primary' : 'text.disabled', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', borderRadius: 1, '&:focus-visible': { outline: 2, outlineColor: (t) => t.palette.primary.main } }}>
        {summary || (mode === 'text' ? '描述想要的畫面…' : '上傳角色參考圖並描述角色特徵…')}
      </Box>
      <IconButton size="small" aria-hidden tabIndex={-1} onClick={() => setComposer(false)}><KeyboardArrowUpIcon fontSize="small" /></IconButton>
      <Tooltip describeChild title={refIssue || (!canGenerate ? (mode === 'character' ? '請先上傳角色參考圖' : '請輸入提示詞') : est.usd != null ? `預估 ${plan.series ? usd(est.usd) : usdTimes(est.usd, n)}` : '生成')}>
        <span><Button variant="contained" aria-label={generating ? '生成中' : `生成${n > 1 ? ` ${n} 張` : ''}`} disabled={!canGenerate || generating || budget.blocked} onClick={() => generate()} sx={{ minWidth: 0, width: 48, height: 48, borderRadius: 2.5 }}>
          {generating ? <CircularProgress size={20} color="inherit" /> : <AutoAwesomeOutlined />}
        </Button></span>
      </Tooltip>
        </Box>
      </Collapse>
      <Collapse in={!collapsed} timeout={motionMs} unmountOnExit data-testid="is-composer-body">
        <Box sx={{ p: { xs: 1.25, sm: 1.75 } }}>
      <Stack gap={1.5}>
        <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
          <Segmented label="生成模式" value={mode} onChange={setMode} disabled={generating} options={[['character', '延伸設計'], ['text', '文字生圖']]} />
          {mode === 'character' && hasChars && (useChar ? (
            // 選用的角色：點名稱換角色、鎖頭調整這次的特徵鎖定、× 不使用角色
            <Stack direction="row" alignItems="center" gap={0.5} data-testid="is-char-selected" sx={{ flexShrink: 0, height: 52, pl: 0.5, pr: 0.25, borderRadius: 999, bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}>
              <Box component="img" src={useChar.baseUrl || ''} alt="" sx={{ width: 42, height: 42, borderRadius: '50%', objectFit: 'cover', bgcolor: '#fff', border: 2, borderColor: '#fff' }} />
              <Box component="button" type="button" onClick={() => setLibOpen(true)} disabled={generating} aria-label={`更換角色（目前：${useChar.name}）`}
                sx={{ border: 0, bgcolor: 'transparent', font: 'inherit', textAlign: 'left', cursor: 'pointer', px: 0.5, maxWidth: 120, '&:focus-visible': { outline: 2, outlineColor: (t) => t.palette.primary.main, borderRadius: 1 } }}>
                <Typography fontSize={13} fontWeight={600} noWrap color="primary.main">{useChar.name}</Typography>
                <Typography fontSize={11} color="text.secondary" noWrap>帶入 {charRefs} 張角色圖</Typography>
              </Box>
              <Tooltip title="這次生成的特徵鎖定"><span><Button size="small" onClick={(e) => setLockAnchor(e.currentTarget)} disabled={generating} aria-haspopup="dialog" aria-label={`特徵鎖定（${lockedCount(effLocks)} 項）`}
                startIcon={<LockOutlined sx={{ fontSize: '15px !important' }} />} sx={{ minWidth: 0, px: 1, height: 30, borderRadius: 999, bgcolor: '#fff', fontSize: 12.5, '& .MuiButton-startIcon': { mr: 0.25 } }}>{lockedCount(effLocks)}</Button></span></Tooltip>
              <IconButton size="small" aria-label="不使用角色" onClick={() => { setCharSel(null); setLockOv(null); }} disabled={generating}><CloseIcon sx={{ fontSize: 16 }} /></IconButton>
            </Stack>
          ) : (
            <Tooltip describeChild title="從角色庫選角色：自動帶入角色圖與特徵鎖定"><span>
              <Button variant="outlined" onClick={() => setLibOpen(true)} disabled={generating} aria-label="選擇角色"
                sx={{ width: 64, height: 52, minWidth: 0, flexShrink: 0, borderRadius: 1.5, flexDirection: 'column', gap: 0.25, p: 0, fontSize: 11, whiteSpace: 'nowrap', lineHeight: 1.2 }}>
                <PortraitOutlined fontSize="small" />角色庫
              </Button>
            </span></Tooltip>
          ))}
          {mode === 'character' && (
            <Stack direction="row" alignItems="center" gap={0.75} sx={{ overflowX: 'auto', py: 0.25, minWidth: 0, flex: 1 }} aria-label={`角色參考圖（${refs.length}／${refCap - (pose ? 1 : 0)}）`} role="group">
              {refs.map((r) => thumb(r, '角色參考圖', () => setRefs((x) => x.filter((y) => y.id !== r.id))))}
              {refs.length + (pose ? 1 : 0) < refCap && (
                <Tooltip describeChild title={`角色參考圖（${refs.length}／${refCap - (pose ? 1 : 0)}）`}><span>
                  <Button variant="outlined" onClick={() => refInput.current?.click()} disabled={generating} aria-label="新增角色參考圖" sx={{ width: 52, height: 52, minWidth: 0, flexShrink: 0, borderStyle: 'dashed', borderColor: 'grey.400', borderRadius: 1.5, flexDirection: 'column', gap: 0.25, p: 0, fontSize: 11, whiteSpace: 'nowrap', color: 'text.secondary', lineHeight: 1.2, '&:hover': { borderColor: 'primary.main', color: 'primary.main' } }}>
                    <AddPhotoAlternateOutlined fontSize="small" />{useChar ? '參考' : '角色'}
                  </Button>
                </span></Tooltip>
              )}
              {pose ? thumb(pose, '參考姿勢圖', () => setPose(null)) : (
                <Tooltip describeChild title="參考姿勢圖（選填）"><span><Button variant="outlined" onClick={() => poseInput.current?.click()} disabled={generating || refs.length >= refCap} aria-label="上傳姿勢圖"
                  sx={{ width: 52, height: 52, minWidth: 0, flexShrink: 0, borderStyle: 'dashed', borderColor: 'grey.400', borderRadius: 1.5, flexDirection: 'column', gap: 0.25, p: 0, fontSize: 11, whiteSpace: 'nowrap', color: 'text.secondary', lineHeight: 1.2, '&:hover': { borderColor: 'primary.main', color: 'primary.main' } }}><AccessibilityNewOutlined fontSize="small" />姿勢</Button></span></Tooltip>
              )}
            </Stack>
          )}
          <Tooltip title="收合輸入列"><IconButton size="small" aria-label="收合輸入列" onClick={() => setComposer(true)} sx={{ ml: 'auto' }}><KeyboardArrowDownIcon fontSize="small" /></IconButton></Tooltip>
          <input ref={refInput} type="file" hidden multiple accept="image/png,image/jpeg,image/webp" onChange={(e) => { addRefFiles(e.target.files); e.target.value = ''; }} />
          <input ref={poseInput} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => { addRefFiles(e.target.files, true); e.target.value = ''; }} />
        </Stack>
        {mode === 'character' ? (
          <>
            <InputBase multiline minRows={1} maxRows={6} fullWidth inputRef={promptRef} placeholder={useChar ? `補充描述或修改要求（選填），例：揮手、穿雪衣；鎖定的特徵會保持` : '描述角色特徵（選填），例：橘色狐狸、綠色圍巾、大頭短身、扁平插畫'} value={ch.features} onKeyDown={submitKey}
              onChange={(e) => setCh({ ...ch, features: e.target.value.slice(0, 500) })} inputProps={{ 'aria-label': '角色特徵（選填）' }} sx={{ fontSize: 15, px: 0.5 }} />
          </>
        ) : (
          <InputBase multiline minRows={2} maxRows={8} fullWidth inputRef={promptRef} placeholder="描述想要的畫面，中英文皆可" value={tx.prompt} onKeyDown={submitKey}
            onChange={(e) => setTx({ ...tx, prompt: e.target.value.slice(0, 3000) })} inputProps={{ 'aria-label': '提示詞' }} sx={{ fontSize: 15, px: 0.5 }} />
        )}
        <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ xs: 'stretch', md: 'flex-end' }} gap={1.5}>
          {/* 參數小按鈕：一列放不下時換行（手機橫向捲動） */}
          <Box sx={{ position: 'relative', flex: 1, minWidth: 0 }}>
          <Stack ref={paramRow} onScroll={updateParamArrows} direction="row" alignItems="center" gap={1} data-testid="is-param-row"
            sx={{ flexWrap: 'nowrap', overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' }, scrollBehavior: 'smooth', '@media (prefers-reduced-motion: reduce)': { scrollBehavior: 'auto' } }}>
            <ChipSelect label="AI 模型" value={model.id} onChange={setModelId} options={available.map((m) => [m.id, m.label])} hint={model.note} strong disabled={generating} />
            {Object.entries(model.params).map(([k, p]) => (k === resKey
              ? <ChipSelect key={k} label={p.label} value={eff[k]} onChange={(v) => setParams({ ...params, [k]: v })} options={resOpts} disabled={generating}
                hint={`預設草稿 1K 快速預覽；滿意後再選高解析度，或在成果用「放大」（不重新生成）。${tierOf(eff[k]) ? `${TIER_LABEL[tierOf(eff[k])]}：${TIER_HINT[tierOf(eff[k])]}` : ''}`} />
              : <ChipSelect key={k} label={p.label} value={eff[k]} onChange={(v) => setParams({ ...params, [k]: v })} options={p.options} disabled={generating} />))}
            <ChipSelect label="生成數量" value={String(n)} onChange={(v) => setCount(Number(v))} options={counts.map((c) => [String(c), `${c} 張`])} disabled={generating} />
            {cfg && (
              <Button size="small" disableFocusRipple onClick={(e) => setResAnchor(e.currentTarget)} aria-haspopup="dialog" aria-expanded={!!resAnchor} endIcon={<ArrowDropDownIcon sx={{ fontSize: '20px !important' }} />}
                sx={{ ...pillSx(!budget.warn), flexShrink: 0, pr: 1, '& .MuiButton-endIcon': { ml: 0.25 }, ...(budget.warn ? { color: budget.blocked ? 'error.main' : 'warning.dark' } : {}) }}>資源</Button>
            )}
            {mode === 'character' ? (
              <>
                <Button size="small" disableFocusRipple onClick={(e) => setChAnchor(e.currentTarget)} disabled={generating} aria-haspopup="dialog" aria-expanded={!!chAnchor} endIcon={<ArrowDropDownIcon sx={{ fontSize: '20px !important' }} />}
                  sx={{ ...pillSx(!chCount), flexShrink: 0, pr: 1, '& .MuiButton-endIcon': { ml: 0.25 } }}>{`角色設定${chCount ? `（${chCount}）` : ''}`}</Button>
              </>
            ) : (
              <>
                <ChipSelect label="藝術風格" value={tx.style} onChange={(v) => setTx({ ...tx, style: v })} options={STYLES} disabled={generating} />
                <ChipSelect label="構圖" value={tx.framing} onChange={(v) => setTx({ ...tx, framing: v })} options={FRAMINGS} disabled={generating} />
              </>
            )}
          </Stack>
          {/* 參數放不下時：兩側漸層＋箭頭按鈕（也可用觸控板、滑鼠滾輪＋Shift、觸控左右捲動） */}
          {paramArrows.left && (
            <Box sx={{ position: 'absolute', left: 0, top: 0, bottom: 0, display: 'flex', alignItems: 'center', pr: 3, background: (t) => `linear-gradient(to right, ${t.palette.background.paper} 55%, transparent)` }}>
              <IconButton size="small" aria-label="向左捲動參數" onClick={() => scrollParams(-1)} sx={{ bgcolor: 'grey.100', width: 32, height: 32, '&:hover': { bgcolor: 'grey.200' } }}><ChevronLeftIcon fontSize="small" /></IconButton>
            </Box>
          )}
          {paramArrows.right && (
            <Box sx={{ position: 'absolute', right: 0, top: 0, bottom: 0, display: 'flex', alignItems: 'center', pl: 3, background: (t) => `linear-gradient(to left, ${t.palette.background.paper} 55%, transparent)` }}>
              <IconButton size="small" aria-label="向右捲動參數" onClick={() => scrollParams(1)} sx={{ bgcolor: 'grey.100', width: 32, height: 32, '&:hover': { bgcolor: 'grey.200' } }}><ChevronRightIcon fontSize="small" /></IconButton>
            </Box>
          )}
          </Box>
          <Stack alignItems={{ xs: 'stretch', md: 'flex-end' }} gap={0.5} sx={{ flexShrink: 0 }}>
            {mode === 'character' && failedRefs > 0 && (
              <Typography fontSize={12.5} color="warning.main" data-testid="is-ref-warning">{failedRefs} 張參考圖上傳失敗，不會送出；請移除後重新上傳</Typography>
            )}
            {budget.blocked ? (
              <Typography fontSize={12.5} color="error.main" data-testid="is-budget" textAlign={{ md: 'right' }}>已達{budget.items.find((x) => x.ratio >= 1)?.label}上限，已停止新增付費工作</Typography>
            ) : budget.warn && (
              <Typography fontSize={12.5} color="warning.dark" data-testid="is-budget" textAlign={{ md: 'right' }}>{budget.top.label}已使用 {Math.floor(budget.top.ratio * 100)}%</Typography>
            )}
            {mode === 'character' && cfg && refTotal > (cfg.recommendRefs ?? 3) && (
              <Typography fontSize={12.5} color="warning.dark" data-testid="is-ref-advice" textAlign={{ md: 'right' }}>參考圖 {refTotal} 張，超過建議的 {cfg.recommendRefs ?? 3} 張，可能增加費用</Typography>
            )}
            <Typography fontSize={12.5} color={est.error || refIssue ? 'error.main' : 'text.secondary'} aria-live="polite" data-testid="is-estimate" textAlign={{ md: 'right' }}>
              {refIssue ? refIssue : !canGenerate ? ''
                : est.loading ? '預估費用中…' : est.error ? `無法預估：${est.error}`
                  : `${n} 張・${tierOf(eff[resKey]) ? `${TIER_LABEL[tierOf(eff[resKey])]} ${String(eff[resKey]).toUpperCase()}` : '預設解析度'}${mode === 'character' ? `・參考圖 ${refTotal} 張` : ''}・${est.usd != null ? (plan.series ? `預估 ${usd(est.usd)}（系列一次生成）` : `預估 ${usd(est.usd)}${n > 1 ? ` × ${n} = ${usdTimes(est.usd, n)}` : ''}`) : '預估金額未知'}`}
            </Typography>
            <Tooltip describeChild disableTouchListener title="Ctrl／⌘ + Enter 也可生成">
              <span><Button variant="contained" size="large" fullWidth startIcon={generating ? <CircularProgress size={18} color="inherit" /> : <AutoAwesomeOutlined />} disabled={!canGenerate || generating || budget.blocked} onClick={() => generate()} sx={{ borderRadius: 2.5, px: 3, py: 1.1, fontWeight: 700 }}>
                {busy ? '送出中…' : generating ? '生成中…' : `生成${n > 1 ? ` ${n} 張` : ''}`}
              </Button></span>
            </Tooltip>
          </Stack>
        </Stack>
      </Stack>
        </Box>
      </Collapse>
    </Paper>
  );

  // 作品牆：生成紀錄放大成主畫面（篩選、大小圖切換）；點作品開啟右側檢視
  const wall = (
    <Box component="section" aria-label="作品" ref={galleryRef} sx={{ scrollMarginTop: 16 }}>
      <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" mb={1.5}>
        <Typography fontSize={15} fontWeight={700} sx={{ mr: 'auto' }}>生成紀錄{jobs.length ? `（${jobs.length}）` : ''}</Typography>
        <ToggleButtonGroup exclusive size="small" value={filter} onChange={(_, v) => v && setFilter(v)} aria-label="篩選" sx={{ '& .MuiToggleButton-root': { px: 1.25, py: 0.25, fontSize: 13 } }}>
          <ToggleButton value="all">全部</ToggleButton>
          <ToggleButton value="pinned">最愛</ToggleButton>
        </ToggleButtonGroup>
        <ToggleButtonGroup exclusive size="small" value={density} onChange={(_, v) => v && setDensity(v)} aria-label="檢視大小" sx={{ '& .MuiToggleButton-root': { px: 0.75, py: 0.25 } }}>
          <ToggleButton value="lg" aria-label="大圖"><GridViewOutlined fontSize="small" /></ToggleButton>
          <ToggleButton value="sm" aria-label="小圖"><AppsOutlined fontSize="small" /></ToggleButton>
        </ToggleButtonGroup>
        <Tooltip describeChild title="上傳圖片到畫布，可直接去背或延伸"><Button size="small" variant="outlined" startIcon={<UploadFileOutlined />} onClick={() => uploadInput.current?.click()}>上傳</Button></Tooltip>
      </Stack>
      {gallery.length ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: `repeat(auto-fill, minmax(${density === 'lg' ? 150 : 96}px, 1fr))`, sm: `repeat(auto-fill, minmax(${density === 'lg' ? 200 : 128}px, 1fr))` }, gap: 1 }} data-testid="is-history">
          {tiles}
        </Box>
      ) : history.loading && !jobs.length ? (
        // 首次載入：先畫出格子骨架，避免空白
        <Box aria-busy="true" aria-label="載入生成紀錄" data-testid="is-history-loading" sx={{ display: 'grid', gridTemplateColumns: { xs: `repeat(auto-fill, minmax(${density === 'lg' ? 150 : 96}px, 1fr))`, sm: `repeat(auto-fill, minmax(${density === 'lg' ? 200 : 128}px, 1fr))` }, gap: 1 }}>
          {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} variant="rectangular" animation="wave" sx={{ aspectRatio: '1', height: 'auto', borderRadius: 1.5 }} />)}
        </Box>
      ) : (
        <Stack alignItems="center" justifyContent="center" gap={1} color="text.disabled" sx={{ minHeight: 280, border: 1, borderStyle: 'dashed', borderColor: 'divider', borderRadius: 2 }}>
          <ImageOutlined sx={{ fontSize: 48 }} />
          <Typography fontSize={14}>{filter === 'pinned' && jobs.length ? '無圖片資料' : '生成的圖片會顯示在這裡'}</Typography>
        </Stack>
      )}
      {jobs.some((j) => j.error) && <Alert severity="warning" sx={{ mt: 1.5, py: 0, fontSize: 12.5 }}>{jobs.find((j) => j.error).error}</Alert>}
      {history.next && <Button size="small" fullWidth sx={{ mt: 1 }} disabled={history.loading} onClick={() => loadHistory(history.next)}>{history.loading ? '載入中…' : '載入更多'}</Button>}
      {history.error && <Typography fontSize={12} color="error.main" mt={1}>無法載入生成紀錄：{history.error}</Typography>}
    </Box>
  );

  // 放大預覽：作品牆（目前篩選）中已完成的圖，可左右切換；已快取的圖直接用本機檔案
  const previewJobs = gallery.filter((j) => j.imageUrl);
  // 只在預覽開啟時組出清單（每張要格式化時間；關閉時不必在每次重新渲染都計算）
  const previewImages = !preview ? [] : previewJobs.map((j) => ({ key: j.key, src: (j.historyId && peek(j.historyId)) || j.imageUrl,
    caption: [j.kind === 'cutout' ? '去背結果' : j.kind === 'upload' ? '上傳的圖片' : j.model, j.characterName, j.createdAt ? new Date(j.createdAt).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : null].filter(Boolean).join('・') }));
  const openPreview = () => { const i = previewJobs.findIndex((j) => j.key === current?.key); if (i >= 0) setPreview({ index: i }); };
  // 點圖片放大（滑鼠）；鍵盤與螢幕閱讀器使用右下角的「放大檢視」按鈕，圖片保留原本的圖片語意
  const zoomProps = { onClick: openPreview, style: { cursor: 'zoom-in' } };
  // 圖層疊合不閃爍：等全部圖層（與像素保真結果）都解碼好才一次換上，期間繼續顯示原圖（兩者看起來相同，切換時看不出來）
  // 之後的變更（隱藏、換拆分紀錄、以子圖層取代）也是新圖解碼好才換，解碼前保留目前的畫面
  const stackEntries = currentLayers?.items?.length ? currentLayers.items.flatMap((l) => {
    const kids = sub[l.id]?.replace ? subItems(l.id) : []; // 父圖層打開「以子圖層取代」時，改疊它的子圖層（父圖層隱藏則子圖層一起隱藏）
    if (kids.length) return kids.map((c) => ({ key: `${layerKey(l)}>${layerKey(c)}`, url: displaySubUrl(l.id, c), alt: `${layerName(l)}／${layerName(c)}`, visible: l.visible && c.visible, ai: subReady(l.id) ? subFr(l.id).byIndex[c.index]?.aiUrl : null }));
    return [{ key: layerKey(l), url: displayUrl(l), alt: l.index === 0 ? '背景圖層' : layerName(l), visible: l.visible, ai: faithfulReady ? fr.byIndex[l.index]?.aiUrl : null }];
  }) : [];
  const stackWait = faithfulOn && stackEntries.length > 0 && (!fr || fr.status === 'running'
    || currentLayers.items.some((l) => sub[l.id]?.replace && subItems(l.id).length && (!subFr(l.id) || subFr(l.id).status === 'running')));
  const stackUrls = stackEntries.flatMap((e) => [e.url, showAi && e.ai].filter(Boolean));
  const stackUrlKey = stackUrls.join('|');
  useEffect(() => {
    for (const u of stackUrls) {
      if (decodedRef.current.has(u) || decodingRef.current.has(u)) continue;
      decodingRef.current.add(u);
      const im = new Image(); im.decoding = 'async'; im.src = u;
      (im.decode ? im.decode() : Promise.resolve()).catch(() => {}).finally(() => { decodingRef.current.delete(u); decodedRef.current.add(u); setDecodeTick((t) => t + 1); });
    }
  }, [stackUrlKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (current && stackEntries.length && !stackWait && stackUrls.every((u) => decodedRef.current.has(u))) shownRef.current = { key: current.key, entries: stackEntries };
  const shownStack = current && stackEntries.length && shownRef.current.key === current.key ? shownRef.current.entries : null;
  // 資訊分頁顯示原圖、編輯分頁顯示圖層疊合（資訊分頁仍在背景預先解碼圖層，切到編輯時不閃）
  const stackOn = panelTab === 'edit' && stackEntries.length > 0;

  // 檢視面板（參考 Higgsfield 作品檢視）：標題列 → 大圖（右上角最愛／刪除）→ 操作 → 提示詞 → 詳細資訊 → 圖層
  const kindLabel = current ? (current.kind === 'cutout' ? '去背結果' : current.kind === 'upscaled' ? '放大結果' : current.kind === 'upload' ? '上傳的圖片' : current.mode === 'character' ? '延伸設計' : '文字生圖') : '';
  const props = current ? (current.kind === 'cutout' || current.kind === 'upload'
    ? [['類型', current.kind === 'cutout' ? '去背結果（透明 PNG）' : '使用者上傳'], ['處理', current.model], ...(current.input?.size ? [['尺寸', current.input.size]] : []), ['費用', current.estUsd != null ? usd(current.estUsd) : '—']]
    : [['模式', current.mode === 'character' ? '延伸設計' : '文字生圖'], ['模型', current.model], ['比例', current.input.aspect_ratio || '預設'], ['解析度', current.input.resolution ? String(current.input.resolution).toUpperCase() : '預設'],
      ...(current.characterName ? [['角色', current.characterName]] : []), ['預估費用', current.estUsd != null ? usd(current.estUsd) : '—'], ['狀態', STATUS_LABEL[current.status] || current.status], ['Request ID', current.requestId || '—']])
    .concat(current.createdAt ? [['建立時間', new Date(current.createdAt).toLocaleString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })]] : []) : [];
  const promptText = current?.kind === 'gen' || current?.mode ? (current?.input?.prompt || '').trim() : '';
  const openLayerMenu = (e, label, items) => setLayerMenu({ anchor: e.currentTarget, label: `${label} 的更多操作`, items: items.filter(Boolean) });
  const layerMoreSx = { color: 'text.secondary', borderRadius: 1.5, '&[aria-expanded="true"], &:hover': { bgcolor: 'action.hover' } };
  const overlayBtn = { width: 40, height: 40, color: '#fff', bgcolor: 'rgba(17,24,39,.62)', boxShadow: '0 2px 8px rgba(0,0,0,.18)', transition: 'background-color .15s, transform .15s',
    '&:hover': { bgcolor: 'rgba(17,24,39,.75)' }, '&:active': { transform: 'scale(.94)' }, '&:focus-visible': { outline: 2, outlineColor: '#fff', outlineOffset: 2 }, '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:active': { transform: 'none' } } };
  const card = { borderRadius: 1.5, border: 1, borderColor: 'divider', bgcolor: 'background.paper' };
  const cardHead = (icon, title, extra) => (
    <Stack direction="row" alignItems="center" gap={0.75} sx={{ px: 1.5, pt: 1.25, pb: 0.75, color: 'text.secondary' }}>
      {icon}<Typography fontSize={12} fontWeight={700} letterSpacing=".04em" sx={{ flex: 1 }}>{title}</Typography>{extra}
    </Stack>
  );
  const copyPrompt = async () => { try { await navigator.clipboard.writeText(promptText); toast('已複製提示詞'); } catch { toast('無法複製，請手動選取文字', 'warning'); } };
  const detail = current && (
    <Paper ref={canvasRef} variant="outlined" component="section" aria-label="成果預覽" sx={{ borderRadius: 2, p: 2, display: 'flex', flexDirection: 'column', gap: 1.5, '& > *': { flexShrink: 0 }, ...(isLg ? { position: 'sticky', top: 16, maxHeight: `calc(100vh - ${APPBAR_H + 32}px)`, overflowY: 'auto', overscrollBehavior: 'contain', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } } : { border: 0, borderRadius: 0, minHeight: '100%', flexShrink: 0 }),
      // 底部預留間距（捲動容器的 padding-bottom 在部分瀏覽器會被忽略，改用尾端留白）；版面隔離減少捲動時重繪
      // 手機（滑出面板）由外層捲動：不可加 paint containment，否則超出的內容被裁掉、無法捲動
      '&::after': { content: '""', display: 'block', minHeight: 4 }, ...(isLg ? { contain: 'layout paint' } : {}) }}>
      {/* 標題與分頁固定在面板頂端（捲動時不跟著移動）；負邊距抵銷面板內距，背景蓋住底下捲過的內容 */}
      <Box data-testid="is-detail-head" sx={{ position: 'sticky', top: -16, zIndex: 4, mx: -2, mt: -2, px: 2, pt: 2, pb: 1.25, bgcolor: 'background.paper', display: 'flex', flexDirection: 'column', gap: 1.25 }}>
        <Stack direction="row" alignItems="center" gap={1.25}>
          <Box sx={{ width: 36, height: 36, borderRadius: 1.5, flexShrink: 0, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main' }}>
            {current.kind === 'cutout' ? <ContentCutOutlined fontSize="small" /> : current.kind === 'upload' ? <UploadFileOutlined fontSize="small" /> : <AutoAwesomeOutlined fontSize="small" />}
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography fontSize={14} fontWeight={700} noWrap>成果預覽</Typography>
            <Typography fontSize={12} color="text.secondary" noWrap>{kindLabel}{current.model ? `・${current.model}` : ''}</Typography>
          </Box>
          <IconButton size="small" aria-label="關閉檢視" onClick={() => setDetailOpen(false)} sx={{ bgcolor: 'grey.100', '&:hover': { bgcolor: 'grey.200' } }}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
        <Segmented label="面板內容" fullWidth value={panelTab} onChange={setPanelTab}
          options={[['info', <Stack key="i" direction="row" alignItems="center" gap={0.75}><InfoOutlined sx={{ fontSize: 17 }} />資訊</Stack>], ['edit', <Stack key="e" direction="row" alignItems="center" gap={0.75}><GestureOutlined sx={{ fontSize: 17 }} />編輯</Stack>]]} />
      </Box>
      {current.kind === 'cutout' && source?.imageUrl && !stackOn && (
        <Segmented label="去背檢視方式" fullWidth value={view} onChange={setView} options={[['result', '去背結果'], ['compare', '與原圖對照']]} />
      )}
      <Box data-testid="is-canvas-frame" sx={{ position: 'relative', contain: 'paint', borderRadius: 1.5, bgcolor: 'grey.50', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 1.5, minHeight: 260,
        backgroundImage: 'linear-gradient(45deg,#eee 25%,transparent 25%),linear-gradient(-45deg,#eee 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#eee 75%),linear-gradient(-45deg,transparent 75%,#eee 75%)', backgroundSize: '20px 20px', backgroundPosition: '0 0,0 10px,10px -10px,-10px 0' }}>
        {stackOn && shownStack ? (
          // 圖層疊合：第 0 層（背景）撐出尺寸，其餘圖層全畫布疊在上面；隱藏的圖層不顯示
          <Box sx={{ position: 'relative', maxWidth: '100%', lineHeight: 0 }} data-testid="is-layer-stack" {...zoomProps}>
            {shownStack.map((e, i) => (
              <Fragment key={e.key}>
                <Box component="img" src={e.url} alt={e.alt} decoding="async"
                  sx={{ ...(i === 0 ? { position: 'relative' } : { position: 'absolute', inset: 0, width: '100%', height: '100%' }), maxWidth: '100%', maxHeight: { xs: '60vh', lg: '52vh' }, objectFit: 'contain', visibility: e.visible ? 'visible' : 'hidden' }} />
                {/* AI 補全標示：斜線圖緊接在該層之上，被更上層遮住時一起被遮住 */}
                {showAi && e.ai && (
                  <Box component="img" src={e.ai} alt={`AI 補全標示：${e.alt}`}
                    sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', maxWidth: '100%', objectFit: 'contain', pointerEvents: 'none', visibility: e.visible ? 'visible' : 'hidden' }} />
                )}
              </Fragment>
            ))}
          </Box>
        ) : !stackOn && current?.imageUrl && current.kind === 'cutout' && view === 'compare' && source?.imageUrl ? (
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5, width: '100%', alignItems: 'end' }} data-testid="is-compare">
            {[['原圖', source.imageUrl], ['去背', current.imageUrl]].map(([label, src]) => (
              <Stack key={label} alignItems="center" gap={0.75} minWidth={0}>
                <Box component="img" src={src} alt={label} sx={{ maxWidth: '100%', maxHeight: { xs: '40vh', lg: '44vh' }, objectFit: 'contain', borderRadius: 1 }} />
                <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
              </Stack>
            ))}
          </Box>
        ) : current?.imageUrl ? (
          <CachedImg cacheId={current.historyId} placeholderThumb={480} src={current.imageUrl} alt={current.kind === 'cutout' ? '去背結果' : '生成成果'} data-testid="is-canvas-image" decoding="async" {...zoomProps} sx={{  maxWidth: '100%', maxHeight: { xs: '60vh', lg: '52vh' }, objectFit: 'contain', borderRadius: 1, boxShadow: current.kind === 'cutout' ? 0 : 1 }} />
        ) : bgBusy || layerBusy || pendingCount ? (
          <Stack alignItems="center" gap={1.5}><CircularProgress /><Typography fontSize={14} color="text.secondary">{bgBusy ? '去背中…' : layerBusy ? '拆分圖層中，約需 30 秒到 2 分鐘' : '生成中，通常需要 10–60 秒'}</Typography></Stack>
        ) : (
          <Stack alignItems="center" gap={1} color="text.disabled"><ImageOutlined sx={{ fontSize: 48 }} /><Typography fontSize={14}>生成的圖片會顯示在這裡</Typography></Stack>
        )}
        {current.imageUrl && !(current.kind === 'cutout' && view === 'compare' && !stackOn && source?.imageUrl) && (
          <Tooltip placement="left" title="放大檢視（滾輪縮放、拖曳移動、← → 切換）">
            <IconButton aria-label="放大檢視這張圖" onClick={openPreview} sx={{ position: 'absolute', right: 10, bottom: 10, zIndex: 2, width: 36, height: 36, color: '#fff', bgcolor: 'rgba(17,24,39,.62)', '&:hover': { bgcolor: 'rgba(17,24,39,.78)' } }}><ZoomInIcon sx={{ fontSize: 20 }} /></IconButton>
          </Tooltip>
        )}
        {stackOn && !shownStack && (
          <Stack direction="row" alignItems="center" gap={0.75} data-testid="is-stack-loading" sx={{ position: 'absolute', left: 10, bottom: 10, px: 1, py: 0.25, borderRadius: 999, bgcolor: 'rgba(255,255,255,.92)', boxShadow: 1, fontSize: 12, color: 'text.secondary' }}>
            <CircularProgress size={12} />載入圖層中
          </Stack>
        )}
        {current.historyId && (
          // 右上角：加入最愛、刪除（深色半透明圓鈕，任何底色都看得清楚）
          <Stack gap={1} data-testid="is-saved-actions" sx={{ position: 'absolute', top: 10, right: 10, zIndex: 2 }}>
            <Tooltip placement="left" title={current.pinned ? '移除最愛' : `加入最愛（不會在 ${history.keepDays} 天後自動刪除）`}>
              <IconButton aria-label={current.pinned ? '移除最愛' : '加入最愛'} aria-pressed={!!current.pinned} onClick={() => togglePin(current)} sx={overlayBtn}>
                {current.pinned ? <FavoriteIcon sx={{ fontSize: 20, color: '#ff5a7a' }} /> : <FavoriteBorderIcon sx={{ fontSize: 20 }} />}
              </IconButton>
            </Tooltip>
            <Tooltip placement="left" title="刪除這張圖"><IconButton aria-label="刪除這張圖" onClick={() => setConfirmDelete(current)} sx={overlayBtn}><DeleteOutline sx={{ fontSize: 20 }} /></IconButton></Tooltip>
          </Stack>
        )}
      </Box>
      {panelTab === 'info' && <>
      {promptText && (
        <Box sx={card} data-testid="is-prompt">
          {cardHead(<NotesOutlined sx={{ fontSize: 16 }} />, '提示詞', <Button size="small" variant="outlined" color="inherit" startIcon={<ContentCopyOutlined sx={{ fontSize: '14px !important' }} />} onClick={copyPrompt} sx={{ py: 0, minHeight: 26, fontSize: 12, borderColor: 'divider', color: 'text.primary' }}>複製</Button>)}
          <Box sx={{ mx: 1, mb: 1, px: 1, py: 0.75, borderRadius: 1, bgcolor: 'grey.50' }}>
            <Typography ref={setPromptEl} fontSize={13} lineHeight={1.6} sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', ...(promptOpen ? {} : { display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }) }}>{promptText}</Typography>
            {(promptClamped || promptOpen) && (
              <Button size="small" color="inherit" onClick={() => setPromptOpen((v) => !v)} endIcon={<KeyboardArrowDownIcon sx={{ transform: promptOpen ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />} sx={{ mt: 0.25, px: 0.5, minWidth: 0, fontSize: 12, color: 'text.secondary' }}>{promptOpen ? '收合' : '展開全部'}</Button>
            )}
          </Box>
        </Box>
      )}
      <Box sx={card}>
        <Box component="button" type="button" aria-expanded={propsOpen} onClick={() => setPropsOpen((v) => !v)} sx={{ width: '100%', border: 0, bgcolor: 'transparent', p: 0, font: 'inherit', cursor: 'pointer', textAlign: 'left', borderRadius: 1.5, '&:focus-visible': { outline: 2, outlineColor: (t) => t.palette.primary.main } }}>
          {cardHead(<InfoOutlined sx={{ fontSize: 16 }} />, '詳細資訊', <KeyboardArrowDownIcon fontSize="small" sx={{ transform: propsOpen ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />)}
        </Box>
        <Collapse in={propsOpen} timeout={motionMs}>
          <Box component="dl" m={0} data-testid="is-props" sx={{ mx: 1, mb: 1, px: 1, py: 0.5, borderRadius: 1, bgcolor: 'grey.50', fontSize: 13 }}>
            {props.map(([k, v]) => (
              <Stack key={k} direction="row" gap={1.5} sx={{ py: 0.625, '& + &': { borderTop: 1, borderColor: 'divider' } }}>
                <Box component="dt" sx={{ color: 'text.secondary', flexShrink: 0 }}>{k}</Box>
                <Box component="dd" m={0} sx={{ flex: 1, textAlign: 'right', fontWeight: 500, wordBreak: 'break-all' }}>{v}</Box>
              </Stack>
            ))}
          </Box>
        </Collapse>
      </Box>
      </>}
      {panelTab === 'edit' && (
      <Stack gap={1}>
        <Tooltip describeChild title="加入角色參考圖，繼續延伸設計"><span><Button fullWidth variant="contained" size="large" startIcon={<ReplayOutlined />} disabled={!current.imageUrl} onClick={() => addAsRef(current)} sx={{ borderRadius: 2, py: 1 }}>延伸</Button></span></Tooltip>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1, '& > span': { minWidth: 0 }, '& .MuiButton-startIcon': { mr: 0.5 }, '& .MuiButton-root': { width: '100%', minWidth: 0, borderRadius: 2, borderColor: 'divider', color: 'text.primary', '&:hover': { borderColor: 'text.secondary', bgcolor: 'grey.50' } } }}>
          <Tooltip describeChild title={current.kind === 'cutout' ? '這張已經去背' : `Recraft 去背${priceTip(cfg?.prices?.recraft?.remove_bg)}`}><span><Button variant="outlined" startIcon={bgBusy ? <CircularProgress size={16} /> : <ContentCutOutlined />} disabled={!current.imageUrl || current.kind === 'cutout' || bgBusy} onClick={removeBg}>{bgBusy ? '去背中' : '去背'}</Button></span></Tooltip>
          <Tooltip describeChild title="用 Nano Banana 3 拆成 3–6 層（背景＋各元素）"><span><Button variant="outlined" startIcon={layerBusy ? <CircularProgress size={16} /> : <LayersOutlined />} disabled={!current.imageUrl || layerBusy} onClick={() => { setLayerDialog({ split: 'scene', layers: 'auto', elements: '', image_size: '1K' }); }}>{layerBusy ? '拆分中' : '圖層'}</Button></span></Tooltip>
          {api.imageStudio.upscale && <Tooltip describeChild title={current.historyId ? `保留原圖內容放大，不重新生成（角色、構圖不變）${priceTip(cfg?.prices?.recraft?.upscale)}；要用更高解析度重新生成，請在輸入列選「高畫質」` : '已保存的圖片才能放大'}><span>
            <Button variant="outlined" startIcon={upBusy ? <CircularProgress size={16} /> : <OpenInFullOutlined />} disabled={!current.historyId || upBusy || budget.blocked} onClick={upscale}>{upBusy ? '放大中' : '放大'}</Button></span></Tooltip>}
          <span><Button variant="outlined" startIcon={<FileDownloadOutlined />} disabled={!current.imageUrl} onClick={() => download(current)}>下載</Button></span>
          {hasChars && <Tooltip describeChild title={current.historyId ? '用這張圖建立角色（AI 自動分析特徵）' : '已保存的圖片才能建立角色'}><span><Button variant="outlined" startIcon={<PersonAddAltOutlined />} disabled={!current.historyId}
            onClick={() => setEditor({ initial: { baseImageId: current.historyId, baseUrl: current.imageUrl } })}>角色</Button></span></Tooltip>}
        </Box>
      </Stack>
      )}
      {panelTab === 'edit' && (
        <Section title={`圖層${currentLayers?.items?.length ? `（${currentLayers.items.length}）` : ''}`}
          extra={currentLayers?.items?.length > 1 && (
            <Stack direction="row" gap={0.5}>
              {[['zip', '下載 ZIP', '全部圖層打包成 ZIP（每層透明 PNG＋圖層資訊）'], ['psd', '下載 PSD', 'Photoshop 多圖層檔（保留名稱、順序、顯示狀態與位置）']].map(([k, label, tip]) => (
                <Tooltip key={k} describeChild title={tip}><span><Button size="small" disabled={!!exporting} onClick={() => exportAll(k)} startIcon={exporting === k ? <CircularProgress size={14} /> : null} sx={{ minWidth: 0, px: 1 }}>{label}</Button></span></Tooltip>
              ))}
            </Stack>
          )}>
          {layerJob && jobBox}
          {currentLayers?.loading ? <CircularProgress size={16} />
              : currentLayers?.items?.length ? (
                <Stack gap={1}>
                  <Box data-testid="is-faithful" data-status={fr?.status || 'running'} data-restore={fr?.status === 'done' ? fr.stats.restore : undefined} data-ai-ratio={fr?.status === 'done' ? fr.stats.aiRatio : undefined} sx={{ px: 1.5, py: 1, borderRadius: 1.5, bgcolor: 'grey.50', border: 1, borderColor: 'divider' }}>
                    {!fr || fr.status === 'running' ? (
                      <Stack direction="row" alignItems="center" gap={1}><CircularProgress size={14} /><Typography fontSize={12.5} color="text.secondary">像素保真合成中…（看得到的部分換回原圖像素）</Typography></Stack>
                    ) : fr.status === 'error' ? (
                      <Typography fontSize={12.5} color="warning.main">像素保真無法完成：{fr.error}</Typography>
                    ) : (
                      <Stack gap={0.75}>
                        {/* 抵銷 MUI FormControlLabel 預設的 -11px 左邊距，讓開關與外框左右內距一致 */}
                        <Stack direction="row" flexWrap="wrap" columnGap={3} rowGap={0.5} sx={{ '& .MuiFormControlLabel-root': { ml: 0, mr: 0, gap: 0.75 }, '& .MuiSwitch-root': { ml: -0.5 }, '& .MuiFormControlLabel-label': { fontSize: 12.5 } }}>
                          <FormControlLabel control={<Switch size="small" checked={faithfulOn} onChange={(e) => setFaithfulOn(e.target.checked)} />} label="原圖像素" />
                          <FormControlLabel control={<Switch size="small" checked={showAi && faithfulOn} disabled={!faithfulOn} onChange={(e) => { setShowAi(e.target.checked); }} />} label={<Tooltip describeChild title="用斜線標出 AI 自行補畫的區域：原圖中被其他物件遮住、看不到的部分，拆層時由 AI 推測畫出"><span>標示 AI 補全</span></Tooltip>} />
                        </Stack>
                        {faithfulOn && (fr.stats.layers.some((x) => x.warn) || fr.stats.accuracy < 90) && (
                          <Typography fontSize={12} color="warning.main">標示 ⚠ 的圖層與原圖對不上，可能錯位（對位準確度 {fr.stats.accuracy}%）。可重新拆分或改用 2K。</Typography>
                        )}
                      </Stack>
                    )}
                  </Box>
                  {currentLayers.runs.length > 1 && (
                    // 上下多留間距：與上方像素保真設定、下方圖層列表分開
                    <Box sx={{ my: 1 }} data-testid="is-run-select"><Select label="拆分紀錄" value={String(currentLayers.active ?? 0)} onChange={(v) => { setLayers((x) => ({ ...x, [current.key]: { ...x[current.key], active: Number(v) } })); }}
                      options={currentLayers.runs.map((r, i) => [String(i), `${i === 0 ? '最新' : `前 ${i} 次`}${r.createdAt ? `・${new Date(r.createdAt).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}` : ''}・${r.items.length} 層`])} /></Box>
                  )}
                  {/* 面板由上到下＝最上層到最下層（與 items 相反）；拖拉把手或鍵盤（空白鍵拿起、↑↓ 移動、空白鍵放下）調整順序 */}
                  <Stack gap={0.75} data-testid="is-layers">
                    <SortableList items={[...currentLayers.items].reverse().map((l) => ({ ...l, id: layerKey(l) }))}
                      onReorder={(list) => { updateLayers(() => [...list].reverse()); }}
                      renderItem={(l, handle) => {
                        const st = sub[l.id]; const kids = subItems(l.id); const canExpand = l.hasChildren || st?.runs?.length;
                        const anyNested = currentLayers.items.some((x) => x.hasChildren || sub[x.id]?.runs?.length); // 有任一層可展開時，其他層保留箭頭位置讓縮圖對齊
                        return (
                          <Box>
                            <Stack direction="row" alignItems="center" gap={0.5} data-testid="is-layer-row">
                              {handle(`拖拉排序：${layerName(l)}`)}
                              {canExpand ? (
                                <IconButton size="small" aria-label={`${st?.open ? '收合' : '展開'}${layerName(l)} 的子圖層`} onClick={() => toggleSub(l)} sx={{ p: 0.25, ml: -0.5, width: 24, height: 24 }}>
                                  <ChevronRightIcon fontSize="small" sx={{ transition: 'transform .2s', transform: st?.open ? 'rotate(90deg)' : 'none', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }} />
                                </IconButton>
                              ) : anyNested ? <Box sx={{ width: 24, ml: -0.5, flexShrink: 0 }} /> : null}
                              <LayerThumb src={displayUrl(l)} size={40} sx={{ objectFit: 'contain', borderRadius: 0.5, border: 1, borderColor: 'divider', bgcolor: 'grey.100', opacity: l.visible ? 1 : 0.4, ml: 0.5 }} />
                              {nameCell(l, layerName(l))}
                              {faithfulReady && fr.byIndex[l.index]?.warn && (
                                <Tooltip title="這一層看得到的部分與原圖差異大，可能錯位或內容不同"><WarningAmberOutlined fontSize="small" color="warning" aria-label={`${layerName(l)} 可能錯位`} /></Tooltip>
                              )}
                              {faithfulReady && fr.byIndex[l.index]?.aiRatio >= 0.005 && renaming?.id !== l.id && (
                                <Tooltip title="這一層有多少比例是 AI 補畫（被其他圖層遮住的部分）"><Typography fontSize={11} color="text.secondary" sx={{ flexShrink: 0 }}>AI {Math.round(fr.byIndex[l.index].aiRatio * 100)}%</Typography></Tooltip>
                              )}
                              {renaming?.id !== l.id && <>
                                <IconButton size="small" aria-label={`${l.visible ? '隱藏' : '顯示'}${layerName(l)}`} onClick={() => { toggleLayer(l.id); }} sx={{ color: 'text.secondary' }}>{l.visible ? <VisibilityOutlined fontSize="small" /> : <VisibilityOffOutlined fontSize="small" />}</IconButton>
                                <IconButton size="small" aria-label={`更多操作：${layerName(l)}`} aria-haspopup="menu" onClick={(e) => openLayerMenu(e, layerName(l), [
                                  l.id && ['rename', '重新命名', <EditOutlined fontSize="small" />, () => setRenaming({ id: l.id, value: layerName(l) })],
                                  l.id && ['split', '再次拆解', <CallSplitOutlined fontSize="small" />, () => setLayerDialog({ split: 'scene', layers: 'auto', elements: '', image_size: '1K', target: { parentId: l.id, name: layerName(l), url: displayUrl(l) } }), layerBusy],
                                  ['download', '下載', <FileDownloadOutlined fontSize="small" />, () => download({ imageUrl: displayUrl(l), kind: 'layer', index: l.index, createdAt: current.createdAt })],
                                ])} sx={layerMoreSx}><MoreVertIcon fontSize="small" /></IconButton>
                              </>}
                            </Stack>
                            {st?.open && (
                              <Box data-testid="is-sublayers" sx={{ ml: 5, mt: 0.5, mb: 0.5, pl: 1, borderLeft: 2, borderColor: 'divider' }}>
                                {st.loading ? <CircularProgress size={14} /> : kids.length ? (
                                  <Stack gap={0.5}>
                                    <Stack direction="row" alignItems="center" columnGap={1} flexWrap="wrap" sx={{ '& .MuiFormControlLabel-label': { fontSize: 12 } }}>
                                      <FormControlLabel control={<Switch size="small" checked={!!st.replace} onChange={(e) => { patchSub(l.id, (x) => ({ ...x, replace: e.target.checked })); }} />} label="以子圖層取代" />
                                      {subFr(l.id)?.status === 'running' && <Stack direction="row" alignItems="center" gap={0.5}><CircularProgress size={12} /><Typography fontSize={11.5} color="text.secondary">合成中</Typography></Stack>}
                                      {st.runs.length > 1 && (
                                        <Box sx={{ minWidth: 150, flex: 1, my: 0.75 }}><Select label="子圖層拆分紀錄" value={String(st.active ?? 0)} onChange={(v) => patchSub(l.id, (x) => ({ ...x, active: Number(v) }))}
                                          options={st.runs.map((r, i) => [String(i), `${i === 0 ? '最新' : `前 ${i} 次`}・${r.items.length} 層`])} /></Box>
                                      )}
                                    </Stack>
                                    {[...kids].reverse().map((c) => {
                                      const full = `${layerName(l)}／${layerName(c)}`; const sf = subReady(l.id) ? subFr(l.id).byIndex[c.index] : null;
                                      return (
                                        <Stack key={layerKey(c)} direction="row" alignItems="center" gap={0.5} data-testid="is-sublayer-row">
                                          <LayerThumb src={displaySubUrl(l.id, c)} size={32} sx={{ objectFit: 'contain', borderRadius: 0.5, border: 1, borderColor: 'divider', bgcolor: 'grey.100', opacity: c.visible ? 1 : 0.4 }} />
                                          {nameCell(c, layerName(c))}
                                          {sf?.warn && <Tooltip title="這一層與父圖層對不上，可能錯位"><WarningAmberOutlined fontSize="small" color="warning" aria-label={`${full} 可能錯位`} /></Tooltip>}
                                          {sf?.aiRatio >= 0.005 && renaming?.id !== c.id && <Typography fontSize={11} color="text.secondary" sx={{ flexShrink: 0 }}>AI {Math.round(sf.aiRatio * 100)}%</Typography>}
                                          {renaming?.id !== c.id && <>
                                            <IconButton size="small" aria-label={`${c.visible ? '隱藏' : '顯示'}${full}`} onClick={() => { patchLayer(c.id, (x) => ({ ...x, visible: !x.visible })); }} sx={{ color: 'text.secondary' }}>{c.visible ? <VisibilityOutlined fontSize="small" /> : <VisibilityOffOutlined fontSize="small" />}</IconButton>
                                            <IconButton size="small" aria-label={`更多操作：${full}`} aria-haspopup="menu" onClick={(e) => openLayerMenu(e, full, [
                                              c.id && ['rename', '重新命名', <EditOutlined fontSize="small" />, () => setRenaming({ id: c.id, value: layerName(c) })],
                                              ['download', '下載', <FileDownloadOutlined fontSize="small" />, () => download({ imageUrl: displaySubUrl(l.id, c), kind: 'layer', index: c.index, createdAt: current.createdAt })],
                                            ])} sx={layerMoreSx}><MoreVertIcon fontSize="small" /></IconButton>
                                          </>}
                                        </Stack>
                                      );
                                    })}
                                  </Stack>
                                ) : <Typography fontSize={12} color="text.disabled">沒有子圖層</Typography>}
                              </Box>
                            )}
                          </Box>
                        );
                      }} />
                  </Stack>
                </Stack>
              ) : !layerJob && <Typography fontSize={13} color="text.disabled">{current?.imageUrl ? '按「圖層」把這張圖拆成背景與各元素（3–6 層）' : '選擇圖片後可拆分圖層'}</Typography>}
        </Section>
      )}
      <Menu anchorEl={layerMenu?.anchor} open={!!layerMenu} onClose={() => setLayerMenu(null)} disableRestoreFocus
        // 等選單完全關閉（焦點鎖解除）才執行：否則重新命名的輸入框一取得焦點就被選單搶回而關閉
        TransitionProps={{ onExited: () => { const run = menuAction.current; menuAction.current = null; run?.(); } }} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { minWidth: 180, borderRadius: 2 } }, list: { 'aria-label': layerMenu?.label } }}>
        {(layerMenu?.items || []).map(([k, label, icon, run, disabled]) => (
          <MenuItem key={k} disabled={disabled} onClick={() => { const anchor = layerMenu.anchor; menuAction.current = () => { run(); if (k === 'download') anchor?.focus(); }; setLayerMenu(null); }} sx={{ fontSize: 14 }}>
            <ListItemIcon sx={{ color: 'text.secondary' }}>{icon}</ListItemIcon><ListItemText primaryTypographyProps={{ fontSize: 14 }}>{label}</ListItemText>
          </MenuItem>
        ))}
      </Menu>
    </Paper>
  );

  return (
    <Box ref={pageRef} sx={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column' }}>
      <PageHeader crumbs={[{ label: 'AI工具' }, { label: 'AI 圖像工作室' }]} title="AI 圖像工作室"
        actions={quota?.canConfigure ? <Button variant="outlined" size="small" startIcon={<TuneOutlined />} onClick={() => setSettingsOpen(true)}>資源設定</Button> : null} />
      {/* 版面撐滿頁面高度：圖片少時生成控制面板仍在畫面底部，捲動時吸附在底部 */}
      <Box sx={{ flex: '1 0 auto', px: { xs: 1.5, sm: 2, md: 3 }, pb: { xs: 2, md: 3 }, display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', lg: showDetail ? 'minmax(0, 1fr) 400px' : '1fr' }, alignItems: 'start' }}>
        <Stack gap={2} sx={{ minWidth: 0, alignSelf: 'stretch' }}>
          <Box sx={{ flex: 1 }}>{wall}</Box>
          {composer}{chPopover}{resPopover}
        </Stack>
        {isLg && showDetail && detail}
      </Box>
      {/* 平板、手機：檢視面板改為從右側滑出 */}
      <Drawer anchor="right" open={!isLg && showDetail} onClose={() => setDetailOpen(false)} sx={{ zIndex: (t) => t.zIndex.drawer + 2 }} PaperProps={{ sx: { width: { xs: '100%', sm: 440 }, scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } } }}>{!isLg && detail}</Drawer>
      <input ref={uploadInput} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => { uploadToCanvas(e.target.files?.[0]); e.target.value = ''; }} />
      <ImagePreview open={!!preview} images={previewImages} index={Math.min(preview?.index ?? 0, Math.max(0, previewImages.length - 1))} onClose={() => setPreview(null)}
        onIndexChange={(i) => { setPreview({ index: i }); if (previewJobs[i]) setSelected(previewJobs[i].key); }} onDownload={(i) => previewJobs[i] && download(previewJobs[i])} />
      {hasChars && (
        <>
          <CharacterLibraryDialog open={libOpen} onClose={() => setLibOpen(false)} characters={characters} loading={characters === null} projects={projects} selectedId={charSel?.id}
            onPick={pickCharacter} onNew={() => setEditor({ initial: {} })} onProjects={() => setProjOpen(true)}
            onEdit={async (c) => { try { setEditor({ initial: await api.imageStudio.characterGet(c.id) }); } catch (e) { toast(e.message, 'error'); } }}
            onFavorite={async (c) => { try { await api.imageStudio.characterFavorite(c.id, !c.favorite); setCharacters((x) => x.map((y) => (y.id === c.id ? { ...y, favorite: !c.favorite } : y))); } catch (e) { toast(e.message, 'error'); } }} />
          <CharacterEditorDialog open={!!editor} initial={editor?.initial} api={api} projects={projects} toast={toast} onClose={() => setEditor(null)} onUse={pickCharacter}
            onSaved={(c) => { setEditor(null); loadChars(); setCharSel(c); setLockOv(null); setMode('character'); }}
            onDeleted={(id) => { setEditor(null); loadChars(); if (charSel?.id === id) setCharSel(null); }} />
          <ProjectsDialog open={projOpen} onClose={() => setProjOpen(false)} api={api} toast={toast} onChanged={loadChars} currentUserId={currentUserId} />
          {useChar && (
            <Popover open={!!lockAnchor} anchorEl={lockAnchor} onClose={() => setLockAnchor(null)} anchorOrigin={{ vertical: 'top', horizontal: 'left' }} transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
              slotProps={{ paper: { role: 'dialog', 'aria-label': '特徵鎖定', sx: { p: 2, width: 300, maxWidth: 'calc(100vw - 24px)', borderRadius: 2, mt: -1 } } }}>
              <Typography fontSize={14} fontWeight={700}>特徵鎖定</Typography>
              <Typography fontSize={12} color="text.secondary" mb={1}>鎖定的特徵這次生成會保持；姿勢、表情、視角、背景、場景永遠可變。</Typography>
              {LOCK_ITEMS.map(([k, label]) => {
                const on = !!({ ...DEFAULT_LOCKS, ...(lockOv || useChar.locks) })[k];
                return (
                  <Stack key={k} direction="row" alignItems="center" sx={{ py: 0.25 }}>
                    {on ? <LockOutlined sx={{ fontSize: 16, color: 'primary.main', mr: 1 }} /> : <LockOpenOutlined sx={{ fontSize: 16, color: 'text.disabled', mr: 1 }} />}
                    <Typography fontSize={13.5} sx={{ flex: 1 }}>{label}</Typography>
                    <Switch size="small" checked={on} onChange={(e) => setLockOv({ ...DEFAULT_LOCKS, ...(lockOv || useChar.locks), [k]: e.target.checked })} inputProps={{ 'aria-label': `鎖定${label}` }} />
                  </Stack>
                );
              })}
              {lockOv && (
                <Stack direction="row" gap={1} mt={1}>
                  <Button size="small" color="inherit" onClick={() => setLockOv(null)}>恢復角色設定</Button>
                  {useChar.canEdit && <Button size="small" sx={{ ml: 'auto' }} onClick={async () => {
                    try {
                      const c = await api.imageStudio.characterSave({ id: useChar.id, name: useChar.name, category: useChar.category, projectId: useChar.projectId, baseImageId: useChar.baseImageId, refs: useChar.refs.map((r) => ({ id: r.id, view: r.view })), features: useChar.features, locks: lockOv, prompt: useChar.prompt });
                      setCharSel(c); setLockOv(null); toast('已存為角色預設'); loadChars();
                    } catch (e) { toast(e.message, 'error'); }
                  }}>存為角色預設</Button>}
                </Stack>
              )}
            </Popover>
          )}
          <AppDialog open={!!conflict} title="修改內容碰到鎖定的特徵" onClose={() => setConflict(null)}
            actions={<><Button color="inherit" onClick={() => setConflict(null)}>取消</Button><Button onClick={() => { setConflict(null); generate({ checked: true }); }}>保持鎖定</Button><Button variant="contained" onClick={() => { setTempUnlock(conflict.keys); setConflict(null); setRunAfter(true); }}>這次解除</Button></>}>
            <Typography fontSize={14}>「{(conflict?.keys || []).map((k) => LOCK_ITEMS.find(([x]) => x === k)?.[1]).join('、')}」目前鎖定。要這次解除鎖定照你的描述改，還是保持角色原本的樣子？</Typography>
          </AppDialog>
        </>
      )}
      {/* 相同參數已有成果：直接使用（不呼叫生圖 API、不扣費）或重新生成 */}
      <AppDialog open={!!similar} title="已有相同設定的成果" onClose={() => setSimilar(null)}
        actions={<><Button color="inherit" onClick={() => setSimilar(null)}>取消</Button><Button onClick={() => { const o = similar.opts; setSimilar(null); generate({ ...o, checked: true, force: true }); }}>重新生成</Button><Button variant="contained" onClick={() => applyExisting(similar.items)}>使用既有圖片</Button></>}>
          <Typography fontSize={14} mb={1.5}>這組提示詞與參數生成過，可以直接使用既有圖片，不會重新扣費。</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 1 }} data-testid="is-similar">
            {(similar?.items || []).slice(0, 8).map((it) => <Box key={it.id} component="img" src={it.url} alt="既有成果" loading="lazy" sx={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 1, bgcolor: 'grey.100' }} />)}
          </Box>
      </AppDialog>
      {settingsOpen && <ResourceSettingsDialog open onClose={() => setSettingsOpen(false)} value={cfg} onSave={async (v) => { await api.imageStudio.saveLimits(v); refreshQuota(); toast('已儲存資源設定'); setSettingsOpen(false); }} />}
      <AppDialog open={!!layerDialog} title={layerDialog?.target ? `再次拆解「${layerDialog.target.name}」` : '拆分圖層'} onClose={() => setLayerDialog(null)}
        actions={<><Button color="inherit" onClick={() => setLayerDialog(null)}>取消</Button><Button variant="contained" onClick={() => createLayers()} disabled={!layerDialog || splitElements(layerDialog.elements).length > maxLayerElements(layerDialog.split, layerDialog.layers)}>開始拆分</Button></>}>
                {layerDialog && (
            <Stack gap={2} pt={1}>
              {api.imageStudio.layersAnalyze && (
                <Box sx={{ p: 1.5, borderRadius: 1.5, bgcolor: 'grey.50', border: 1, borderColor: 'divider' }}>
                  <Stack direction="row" alignItems="center" gap={1}>
                    <Button size="small" variant="outlined" startIcon={layerDialog.analysis?.loading ? <CircularProgress size={14} /> : <AutoAwesomeOutlined />} disabled={!!layerDialog.analysis?.loading} onClick={analyzeForLayers}>
                      {layerDialog.analysis?.loading ? '辨識中…' : 'AI 辨識元素'}
                    </Button>
                    <Typography fontSize={12} color="text.secondary">{layerDialog.analysis?.elements ? (layerDialog.analysis.cached ? '已辨識過，未重新扣款' : `已辨識（約 ${usd(layerDialog.analysis.usd)}）`) : '自動找出人物、商品、文字、背景與裝飾，帶入下方設定（約 US$0.01）'}</Typography>
                  </Stack>
                  {layerDialog.analysis?.error && <Typography fontSize={12.5} color="error.main" mt={1}>{layerDialog.analysis.error}</Typography>}
                  {layerDialog.analysis?.elements && (
                    <Stack direction="row" gap={0.5} flexWrap="wrap" mt={1} data-testid="is-layer-detected" aria-label="辨識到的元素（由後到前）">
                      {layerDialog.analysis.elements.map((e, i) => <Chip key={i} size="small" label={`${e.name}・${e.category}`} variant={e.main_character ? 'filled' : 'outlined'} color={e.main_character ? 'primary' : 'default'} sx={{ fontSize: 12 }} />)}
                    </Stack>
                  )}
                </Box>
              )}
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
                {(() => { const c = layerCost(layerDialog.layers, layerDialog.image_size, cfg?.prices?.google); if (!c) return '預估金額未知'; const [a, b] = c; return a === b ? `預估 ${usd(a)}（每層算一張圖）` : `預估 ${usd(a)}–${usd(b)}（依實際層數，每層算一張圖）`; })()}
              </Typography>
              <Typography fontSize={12} color="text.disabled">使用 Nano Banana 3（Google Gemini）；背景層為重新補畫，文字會變成圖片。</Typography>
            </Stack>
        )}
      </AppDialog>
      <ConfirmDialog open={!!confirmDelete} title="刪除這張圖？" onClose={() => setConfirmDelete(null)} onConfirm={() => removeSaved(confirmDelete)}>
        <Typography fontSize={14}>圖片、生成紀錄與它的圖層會一併刪除，無法復原。</Typography>
      </ConfirmDialog>
    </Box>
  );
}
