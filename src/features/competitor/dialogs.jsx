// 競品分析：新增專案精靈（專案資訊 → 競品網址 → 分析範圍）、設定
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, FormHelperText, IconButton, InputAdornment,
  MenuItem, Stack, Step, StepLabel, Stepper, TextField, Tooltip, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import Add from '@mui/icons-material/Add';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import LanguageOutlined from '@mui/icons-material/LanguageOutlined';
import Field from '../../components/common/Field';
import { AppDialog, useToast } from '../../components/common/ui';
import { useDevice } from '../../hooks/useDevice';
import { DEFAULT_SETTINGS, DEPTH_LIMITS, FOCUS, MAX_KEY_PAGES, MAX_SHOTS_PER_TARGET, MAX_SITES, MIN_SITES, PAGE_LIMITS, TASKS, validateProject, validateSettings, validateShots } from './constants';
import { Dot } from './common';

const STEPS = ['專案資訊', '競品網址', '分析範圍'];
const blankRow = () => ({ url: '', name: '', isOwn: false, keyPages: '', showKey: false });
const MODES = [
  { key: 'own', label: '比較我方與競品（建議）', desc: '選一個我方網站，改善建議以我方為對象' },
  { key: 'market', label: '市場研究（不比較我方）', desc: '只整理各網站值得參考的做法' },
  { key: 'shots', label: '截圖分析', desc: '上傳截圖並描述需求，例如比較兩種流程圖或兩個首頁；不擷取網站' },
];
const blankTarget = () => ({ name: '', isOwn: false });

// 成本與時間粗估（實際以 Worker 回報為準）
export function estimate(siteCount, s) {
  const pages = siteCount * Number(s.maxPages || 0);
  const shots = pages * (s.devices?.length || 0);
  const minutes = Math.max(1, Math.round((pages * 5) / 60 / 2)); // 每頁約 5 秒、同時 2 個網站
  const focus = s.focus?.length || 0;
  const low = 0.08 + siteCount * (0.04 + focus * 0.02);
  const high = Math.min(Number(s.budgetUsd || 0), 0.25 + siteCount * (0.1 + focus * 0.06));
  return { pages, shots, minutes, low, high: Math.max(low, high) };
}

// canBudget：有「設定 AI 分析預算」權限才顯示預算欄位（沒有權限時後端套用系統預設預算）
export function SettingsFields({ value: s, onChange, errors = {}, canBudget = true }) {
  const set = (patch) => onChange({ ...s, ...patch });
  const toggle = (key, k) => set({ [key]: s[key].includes(k) ? s[key].filter((x) => x !== k) : [...s[key], k] });
  return (
    <Stack gap={2.25}>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
        <Field label="每個網站最多擷取" error={errors.maxPages} hint="依 Sitemap 與連結探索，超過即停止">
          <TextField select fullWidth value={s.maxPages} onChange={(e) => set({ maxPages: e.target.value })} slotProps={{ select: { SelectDisplayProps: { 'aria-label': '頁數上限' } } }}>
            {PAGE_LIMITS.map((n) => <MenuItem key={n} value={n}>{n} 頁</MenuItem>)}
          </TextField>
        </Field>
        <Field label="探索深度" error={errors.maxDepth} hint="從首頁算起的連結層數">
          <TextField select fullWidth value={s.maxDepth} onChange={(e) => set({ maxDepth: e.target.value })} slotProps={{ select: { SelectDisplayProps: { 'aria-label': '探索深度' } } }}>
            {DEPTH_LIMITS.map((n) => <MenuItem key={n} value={n}>{n} 層</MenuItem>)}
          </TextField>
        </Field>
      </Box>
      <Field label="截圖裝置" error={errors.devices}>
        <Stack direction="row" gap={2}>
          {[['desktop', 'Desktop（1440）'], ['mobile', 'Mobile（390）']].map(([k, l]) => (
            <FormControlLabel key={k} control={<Checkbox size="small" checked={s.devices.includes(k)} onChange={() => toggle('devices', k)} />} label={<Typography fontSize={13.5}>{l}</Typography>} />
          ))}
        </Stack>
      </Field>
      <Field label="分析任務" error={errors.tasks} hint="擷取時會優先找這些任務需要的頁面，並在擷取完成後檢查是否都有擷取到">
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1 }}>
          {TASKS.map((t) => { const on = (s.tasks || DEFAULT_SETTINGS.tasks).includes(t.key); return (
            <Box key={t.key} component="label" sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', p: 1.25, border: 1, borderColor: on ? 'primary.main' : 'divider', borderRadius: 2, cursor: 'pointer', bgcolor: on ? '#f8f8ff' : 'transparent' }}>
              <Checkbox size="small" checked={on} onChange={() => set({ tasks: on ? (s.tasks || DEFAULT_SETTINGS.tasks).filter((x) => x !== t.key) : TASKS.map((x) => x.key).filter((k) => k === t.key || (s.tasks || DEFAULT_SETTINGS.tasks).includes(k)) })} sx={{ p: 0.25 }} slotProps={{ input: { 'aria-label': `分析任務：${t.label}` } }} />
              <Box><Typography fontSize={14.5} fontWeight={600}>{t.label}</Typography><Typography fontSize={12.5} color="text.secondary">{t.desc}</Typography></Box>
            </Box>
          ); })}
        </Box>
      </Field>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
        <Field label="產品定位（選填）" error={errors.positioning} hint="用來判斷競品有、我方沒有的功能是缺點還是策略差異">
          <TextField fullWidth value={s.positioning || ''} onChange={(e) => set({ positioning: e.target.value })} placeholder="例如：中高價位團體旅遊，重視行程品質" slotProps={{ htmlInput: { maxLength: 150, 'aria-label': '產品定位' } }} />
        </Field>
        <Field label="目標客群（選填）" error={errors.audience}>
          <TextField fullWidth value={s.audience || ''} onChange={(e) => set({ audience: e.target.value })} placeholder="例如：45 歲以上、家庭出遊" slotProps={{ htmlInput: { maxLength: 150, 'aria-label': '目標客群' } }} />
        </Field>
      </Box>
      <Field label="測試關鍵字（選填）" error={errors.testKeyword} hint="擷取時在首頁搜尋這個關鍵字，記錄搜尋、結果、詳情的步驟；只送出搜尋，不送出其他資料">
        <TextField value={s.testKeyword || ''} onChange={(e) => set({ testKeyword: e.target.value })} placeholder="例如：日本" sx={{ width: { xs: '100%', sm: 240 } }} slotProps={{ htmlInput: { maxLength: 30, 'aria-label': '測試關鍵字' } }} />
      </Field>
      <Field label="分析重點" error={errors.focus} hint="網站架構分析、競品比較與改善建議一律會執行">
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1 }}>
          {FOCUS.map((f) => (
            <Box key={f.key} component="label" sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', p: 1.25, border: 1, borderColor: s.focus.includes(f.key) ? 'primary.main' : 'divider', borderRadius: 2, cursor: 'pointer', bgcolor: s.focus.includes(f.key) ? '#f8f8ff' : 'transparent' }}>
              <Checkbox size="small" checked={s.focus.includes(f.key)} onChange={() => toggle('focus', f.key)} sx={{ p: 0.25 }} />
              <Box><Typography fontSize={14.5} fontWeight={600}>{f.label}</Typography><Typography fontSize={12.5} color="text.secondary">{f.desc}</Typography></Box>
            </Box>
          ))}
        </Box>
      </Field>
      <FormControlLabel control={<Checkbox size="small" checked={s.scopePath !== false} onChange={(e) => set({ scopePath: e.target.checked })} />}
        label={<Box><Typography fontSize={13.5}>起始網址有路徑時，只擷取該路徑下的頁面</Typography><Typography fontSize={12.5} color="text.secondary">例如 /re4/zh-hant/；系統會依起始頁的連結自動判斷，路徑其實是首頁時不限制</Typography></Box>}
        sx={{ alignItems: 'flex-start', '& .MuiCheckbox-root': { pt: 0.25 } }} />
      <Field label="排除路徑（選填）" error={errors.exclude} hint="每行一個，以 / 開頭，例如 /blog、/en">
        <TextField fullWidth multiline minRows={2} value={s.exclude} onChange={(e) => set({ exclude: e.target.value })} placeholder={'/blog\n/en'} slotProps={{ htmlInput: { 'aria-label': '排除路徑', style: { fontFamily: 'ui-monospace, monospace', fontSize: 13.5 } } }} />
      </Field>
      {canBudget && (
        <Field label="AI 分析預算上限" error={errors.budgetUsd} hint="超過即停止分析並標記，不會繼續產生費用">
          <TextField type="number" value={s.budgetUsd} onChange={(e) => set({ budgetUsd: e.target.value })} sx={{ width: 180 }}
            slotProps={{ input: { startAdornment: <InputAdornment position="start">US$</InputAdornment> }, htmlInput: { min: 0.5, max: 20, step: 0.5, 'aria-label': '預算上限' } }} />
        </Field>
      )}
    </Stack>
  );
}

// 截圖分析：分析需求＋比較對象（名稱、我方）
function ShotsTargets({ brief, setBrief, targets, setTargets, errors }) {
  const set = (i, patch) => setTargets(targets.map((t, k) => (k === i ? { ...t, ...patch } : patch.isOwn ? { ...t, isOwn: false } : t)));
  return (
    <Stack gap={1.5}>
      <Field label="分析需求" htmlFor="ca-brief" error={errors.brief} hint="想比較什麼、用什麼角度看；AI 會依這段文字決定比較面向">
        <TextField id="ca-brief" fullWidth multiline minRows={3} value={brief} onChange={(e) => setBrief(e.target.value)} error={!!errors.brief}
          placeholder={'例如：這兩張是同一個報名功能的兩種流程圖，比較哪一種步驟比較少、比較不容易放棄。\n例如：比較兩個官網首頁的第一印象、導覽與行動呼籲。'} slotProps={{ htmlInput: { maxLength: 1000 } }} />
      </Field>
      <Typography fontSize={13.5} color="text.secondary">比較對象 2～5 個（例如「方案 A」「喜鴻首頁」）；可勾選一個「我方」，改善建議會以我方為對象。截圖在建立後上傳。</Typography>
      {errors.count && <Alert severity="error" sx={{ py: 0 }}>{errors.count}</Alert>}
      {targets.map((t, i) => (
        <Stack key={i} direction="row" gap={1} alignItems="flex-start">
          <TextField fullWidth value={t.name} onChange={(e) => set(i, { name: e.target.value })} error={!!errors.targets?.[i]} helperText={errors.targets?.[i] || ' '} placeholder={`例如：方案 ${String.fromCharCode(65 + i)}`}
            slotProps={{ htmlInput: { maxLength: 40, 'aria-label': `第 ${i + 1} 個比較對象名稱` } }} />
          <Stack direction="row" alignItems="center" sx={{ height: 40, flex: 'none' }}>
            <FormControlLabel control={<Checkbox size="small" checked={t.isOwn} onChange={(e) => set(i, { isOwn: e.target.checked })} />} label={<Typography fontSize={13.5} noWrap>我方</Typography>} sx={{ mr: 0.5 }} />
            <Tooltip title={targets.length <= 2 ? '至少 2 個' : '移除'}>
              <span><IconButton aria-label={`移除第 ${i + 1} 個比較對象`} disabled={targets.length <= 2} onClick={() => setTargets(targets.filter((_, k) => k !== i))}><DeleteOutline fontSize="small" /></IconButton></span>
            </Tooltip>
          </Stack>
        </Stack>
      ))}
      <Box><Button startIcon={<Add />} disabled={targets.length >= 5} onClick={() => setTargets([...targets, { name: '', isOwn: false }])}>新增比較對象（{targets.length}／5）</Button></Box>
    </Stack>
  );
}

export function NewProjectDialog({ open, api, defaults, aiEnabled, canBudget = true, onClose, onCreated }) {
  const toast = useToast();
  const { isMobile } = useDevice();
  const [step, setStep] = useState(0);
  const [v, setV] = useState({ name: '', description: '' });
  const [rows, setRows] = useState([blankRow(), blankRow(), blankRow()]);
  const [targets, setTargets] = useState([blankTarget(), blankTarget()]); // 截圖分析的比較對象
  const [brief, setBrief] = useState('');
  const [settings, setSettings] = useState({ ...DEFAULT_SETTINGS });
  const [startNow, setStartNow] = useState(true);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setStep(0); setV({ name: '', description: '' }); setRows([blankRow(), blankRow(), blankRow()]); setErrors({}); setStartNow(true); setTargets([blankTarget(), blankTarget()]); setBrief('');
    setSettings({ ...DEFAULT_SETTINGS, ...(defaults || {}) });
  }, [open, defaults]);

  const shots = settings.mode === 'shots';
  const filled = rows.filter((r) => r.url.trim() || r.name.trim()).length;
  const est = useMemo(() => estimate(Math.max(filled, MIN_SITES), settings), [filled, settings]);

  const check = (i) => {
    if (i === 0) {
      const name = v.name.trim() ? (v.name.trim().length > 60 ? '專案名稱最多 60 字' : null) : '請輸入專案名稱';
      setErrors(name ? { name } : {}); return !name;
    }
    if (i === 1 && shots) {
      const r = validateShots({ brief, targets });
      setErrors(r.ok ? {} : { brief: r.errors.brief, targets: targets.map((t, k) => (String(t.name || '').trim() || t.isOwn ? r.errors.targets[targets.slice(0, k + 1).filter((y) => String(y.name || '').trim() || y.isOwn).length - 1] : null)), count: r.errors.count });
      return r.ok;
    }
    if (i === 1) {
      const r = validateProject({ name: v.name, urls: rows, mode: settings.mode });
      if (r.ok) { setErrors({}); return true; }
      // 只顯示網址相關錯誤；空白列不算錯
      const at = (list, k) => (rows[k].url.trim() || rows[k].name.trim() ? list?.[rows.slice(0, k + 1).filter((y) => y.url.trim() || y.name.trim()).length - 1] : null);
      setErrors({ urls: rows.map((_, k) => at(r.errors.urls, k)), keyPages: rows.map((_, k) => at(r.errors.keyPages, k)), count: r.errors.count });
      return false;
    }
    const se = validateSettings(settings);
    setErrors({ settings: se }); return !Object.keys(se).length;
  };
  const next = () => { if (check(step)) setStep(step + 1); };
  const submit = async () => {
    if (!check(0)) { setStep(0); return; }
    if (!check(1)) { setStep(1); return; }
    if (!check(2)) return;
    setBusy(true);
    if (shots) {
      try {
        const { value } = validateShots({ brief, targets });
        const p = await api.competitor.createShots({ name: v.name, description: v.description, targets: value.targets, settings: { ...settings, mode: 'shots', brief: value.brief } });
        toast(`已建立「${p.name}」，請到「截圖」分頁上傳截圖`);
        onCreated(p);
      } catch (e) {
        if (e.data?.errors?.targets) { setErrors({ targets: e.data.errors.targets, count: e.data.errors.count }); setStep(1); }
        toast(e.message, 'error');
      } finally { setBusy(false); }
      return;
    }
    try {
      // 送出正規化後的網址（補上 https://、去掉追蹤參數）與關鍵頁面
      const { urls } = validateProject({ name: v.name, urls: rows, mode: settings.mode }).value;
      const p = await api.competitor.create({ name: v.name, description: v.description, urls, settings });
      let started = false;
      if (startNow) { try { await api.competitor.startCrawl(p.id); started = true; } catch (e) { toast(e.message, 'error'); } }
      toast(started ? `已建立「${p.name}」並開始擷取` : `已建立「${p.name}」`);
      onCreated(p);
    } catch (e) {
      if (e.data?.errors?.urls) { setErrors({ urls: e.data.errors.urls, count: e.data.errors.count }); setStep(1); }
      toast(e.message, 'error');
    } finally { setBusy(false); }
  };
  const setRow = (i, patch) => {
    if (errors.urls?.[i] && 'url' in patch) setErrors({ ...errors, urls: errors.urls.map((x, k) => (k === i ? null : x)) });
    if (errors.keyPages?.[i] && 'keyPages' in patch) setErrors({ ...errors, keyPages: errors.keyPages.map((x, k) => (k === i ? null : x)) });
    if (errors.count && 'isOwn' in patch) setErrors({ ...errors, count: null });
    setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : patch.isOwn ? { ...r, isOwn: false } : r)));
  };

  return (
    <Dialog open={!!open} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth fullScreen={isMobile} aria-labelledby="ca-new-title">
      <DialogTitle id="ca-new-title" sx={{ pr: 6, fontSize: 17 }}>
        新增專案
        <IconButton aria-label="關閉" onClick={onClose} disabled={busy} sx={{ position: 'absolute', right: 10, top: 10 }}><CloseIcon fontSize="small" /></IconButton>
      </DialogTitle>
      <Box sx={{ px: 3, pb: 1 }}>
        <Stepper activeStep={step} alternativeLabel={isMobile}>
          {(shots ? ['專案資訊', '比較對象與需求', '預算'] : STEPS).map((l) => <Step key={l}><StepLabel>{l}</StepLabel></Step>)}
        </Stepper>
      </Box>
      <DialogContent sx={{ pt: '12px !important', minHeight: { sm: 420 } }}>
        {step === 0 && (
          <Stack gap={2}>
            <Field label="專案名稱" htmlFor="ca-name" error={errors.name}>
              <TextField id="ca-name" fullWidth autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} error={!!errors.name} placeholder="例如：2027 春季旅遊官網改版競品分析" slotProps={{ htmlInput: { maxLength: 60 } }} />
            </Field>
            <Field label="說明（選填）" htmlFor="ca-desc">
              <TextField id="ca-desc" fullWidth multiline minRows={3} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} placeholder="分析目的、想特別注意的地方（AI 分析時會作為比較與建議的重點）" slotProps={{ htmlInput: { maxLength: 200 } }} />
            </Field>
          </Stack>
        )}
        {step === 1 && (
          <Stack gap={1.5}>
            <Box role="radiogroup" aria-label="分析模式" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' }, gap: 1 }}>
              {MODES.map((m) => { const on = settings.mode === m.key; return (
                <Box key={m.key} component="button" type="button" role="radio" aria-checked={on} onClick={() => { setSettings({ ...settings, mode: m.key }); setErrors({ ...errors, count: null }); }}
                  sx={{ all: 'unset', boxSizing: 'border-box', cursor: 'pointer', p: 1.25, border: 1, borderColor: on ? 'primary.main' : 'divider', borderRadius: 2, bgcolor: on ? '#f8f8ff' : 'transparent', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
                  <Typography fontSize={14.5} fontWeight={600} color={on ? 'primary.main' : 'text.primary'}>{m.label}</Typography>
                  <Typography fontSize={12.5} color="text.secondary">{m.desc}</Typography>
                </Box>
              ); })}
            </Box>
            {shots ? (
              <ShotsTargets brief={brief} setBrief={(x) => { setBrief(x); if (errors.brief) setErrors({ ...errors, brief: null }); }} targets={targets} setTargets={(x) => { setTargets(x); if (errors.targets || errors.count) setErrors({ ...errors, targets: null, count: null }); }} errors={errors} />
            ) : (<>
            <Typography fontSize={13.5} color="text.secondary">
              輸入 {MIN_SITES}～{MAX_SITES} 個網站網址{settings.mode === 'own' ? '，並勾選一個「我方網站」' : ''}。可以為每個網站補上關鍵頁面（例如搜尋結果、商品詳情頁），擷取時會優先擷取。
            </Typography>
            {errors.count && <Alert severity="error" sx={{ py: 0 }}>{errors.count}</Alert>}
            {rows.map((r, i) => (
              <Stack key={i} direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'flex-start' }} sx={{ p: { xs: 1.5, sm: 0 }, border: { xs: 1, sm: 0 }, borderColor: 'divider', borderRadius: 2 }}>
                <TextField fullWidth value={r.url} onChange={(e) => setRow(i, { url: e.target.value })} error={!!errors.urls?.[i]} helperText={errors.urls?.[i] || ' '} placeholder="https://www.example.com"
                  sx={{ flex: 2 }} slotProps={{ input: { startAdornment: <InputAdornment position="start"><LanguageOutlined fontSize="small" /></InputAdornment> }, htmlInput: { 'aria-label': `第 ${i + 1} 個網址`, inputMode: 'url', spellCheck: false } }} />
                <TextField fullWidth value={r.name} onChange={(e) => setRow(i, { name: e.target.value })} placeholder="顯示名稱（選填）" sx={{ flex: 1 }} slotProps={{ htmlInput: { maxLength: 40, 'aria-label': `第 ${i + 1} 個網站名稱` } }} />
                <Stack direction="row" alignItems="center" sx={{ height: 40, flex: 'none' }}>
                  {settings.mode === 'own' && <FormControlLabel control={<Checkbox size="small" checked={r.isOwn} onChange={(e) => setRow(i, { isOwn: e.target.checked })} />} label={<Typography fontSize={13.5} noWrap>我方網站</Typography>} sx={{ mr: 0.5 }} />}
                  <Tooltip title="關鍵頁面（選填）">
                    <Button size="small" color={r.showKey || r.keyPages || errors.keyPages?.[i] ? 'primary' : 'inherit'} onClick={() => setRow(i, { showKey: !r.showKey })} aria-expanded={!!r.showKey} aria-label={`第 ${i + 1} 個網站的關鍵頁面`} sx={{ minWidth: 96, px: 1, whiteSpace: 'nowrap', justifyContent: 'flex-start', color: r.showKey || r.keyPages ? undefined : 'text.secondary' }}>
                      關鍵頁面{String(r.keyPages || '').trim() ? `（${String(r.keyPages).split('\n').filter((x) => x.trim()).length}）` : ''}
                    </Button>
                  </Tooltip>
                  <Tooltip title={rows.length <= MIN_SITES ? `至少 ${MIN_SITES} 個` : '移除'}>
                    <span><IconButton aria-label={`移除第 ${i + 1} 個網址`} disabled={rows.length <= MIN_SITES} onClick={() => setRows(rows.filter((_, k) => k !== i))}><DeleteOutline fontSize="small" /></IconButton></span>
                  </Tooltip>
                </Stack>
              </Stack>
            )).flatMap((el, i) => [el, (rows[i].showKey || errors.keyPages?.[i]) && (
              <Box key={`k${i}`} sx={{ mt: -1, mb: 0.5, pl: { sm: 0 } }}>
                <TextField fullWidth multiline minRows={2} value={rows[i].keyPages} onChange={(e) => setRow(i, { keyPages: e.target.value })} error={!!errors.keyPages?.[i]}
                  helperText={errors.keyPages?.[i] || `每行一個網址，最多 ${MAX_KEY_PAGES} 個，需與上方網站同網域；例如搜尋結果頁、商品或行程詳情頁、預訂頁`}
                  placeholder={'https://www.example.com/search?q=日本\nhttps://www.example.com/tour/12345'}
                  slotProps={{ htmlInput: { 'aria-label': `第 ${i + 1} 個網站的關鍵頁面網址`, spellCheck: false, style: { fontFamily: 'ui-monospace, monospace', fontSize: 13.5 } } }} />
              </Box>
            )])}
            <Box><Button startIcon={<Add />} disabled={rows.length >= MAX_SITES} onClick={() => setRows([...rows, blankRow()])}>新增網址（{rows.length}／{MAX_SITES}）</Button></Box>
            </>)}
          </Stack>
        )}
        {step === 2 && shots && (
          <Stack gap={2}>
            {canBudget && (
              <Field label="AI 分析預算上限" error={errors.settings?.budgetUsd} hint="超過即停止分析並標記，不會繼續產生費用">
                <TextField type="number" value={settings.budgetUsd} onChange={(e) => setSettings({ ...settings, budgetUsd: e.target.value })} sx={{ width: 180 }}
                  slotProps={{ input: { startAdornment: <InputAdornment position="start">US$</InputAdornment> }, htmlInput: { min: 0.5, max: 20, step: 0.5, 'aria-label': '預算上限' } }} />
              </Field>
            )}
            <Box sx={{ bgcolor: '#f9fafb', borderRadius: 1.5, p: 2 }}>
              <Typography fontSize={13.5} fontWeight={700} mb={0.75}>接下來</Typography>
              <Typography fontSize={13.5} color="text.secondary" lineHeight={1.7}>
                建立後到「截圖」分頁，為每個比較對象上傳截圖（每個最多 {MAX_SHOTS_PER_TARGET} 張，依順序代表步驟），再按「分析」。AI 只依截圖判斷。每次分析約 US$0.05–0.20，依截圖數量而定。
              </Typography>
              {!aiEnabled && <Stack direction="row" gap={0.75} alignItems="center" mt={1.5}><Dot color="#b45309" /><Typography fontSize={12.5} color="warning.dark">AI 分析尚未啟用，可以先建立並上傳截圖</Typography></Stack>}
            </Box>
          </Stack>
        )}
        {step === 2 && !shots && (
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1fr) 260px' }, gap: 3 }}>
            <SettingsFields value={settings} onChange={setSettings} errors={errors.settings} canBudget={canBudget} />
            <Box sx={{ bgcolor: '#f9fafb', borderRadius: 1.5, p: 2, alignSelf: 'start' }}>
              <Typography fontSize={13.5} fontWeight={700} mb={1}>預估</Typography>
              {[['網站', `${filled} 個`], ['頁面上限', `${est.pages} 頁`], ['截圖', `最多 ${est.shots} 張`], ['擷取時間', `約 ${est.minutes}–${est.minutes * 2} 分鐘`]].map(([k, val]) => (
                <Stack key={k} direction="row" justifyContent="space-between" py={0.5}><Typography fontSize={13.5} color="text.secondary">{k}</Typography><Typography fontSize={13.5} fontWeight={600}>{val}</Typography></Stack>
              ))}
              <Typography fontSize={12.5} color="text.disabled" mt={1}>實際費用依頁面內容而定，由 Worker 回報後記錄在平台費用管理。</Typography>
              {!aiEnabled && <Stack direction="row" gap={0.75} alignItems="center" mt={1.5}><Dot color="#b45309" /><Typography fontSize={12.5} color="warning.dark">AI 分析尚未啟用，可以先完成擷取</Typography></Stack>}
            </Box>
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, gap: 1, flexWrap: 'wrap' }}>
        {step === 2 && !shots && <FormControlLabel control={<Checkbox size="small" checked={startNow} onChange={(e) => setStartNow(e.target.checked)} />} label={<Typography fontSize={13.5}>建立後立即開始擷取</Typography>} sx={{ mr: 'auto' }} />}
        {step > 0 ? <Button color="inherit" onClick={() => setStep(step - 1)} disabled={busy}>上一步</Button> : <Button color="inherit" onClick={onClose}>取消</Button>}
        {step < 2 ? <Button variant="contained" onClick={next}>下一步</Button> : <Button variant="contained" onClick={submit} disabled={busy}>{busy ? '建立中…' : '建立專案'}</Button>}
      </DialogActions>
    </Dialog>
  );
}

const RETENTION = [30, 60, 90, 180];
export function SettingsDialog({ open, api, config, onClose, onSaved }) {
  const toast = useToast();
  const [v, setV] = useState(null);
  const [err, setErr] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open && config) { setV({ ...config.defaults, retentionDays: config.retentionDays }); setErr({}); } }, [open, config]);
  if (!config || !v) return null;
  const save = async () => {
    setBusy(true);
    try { await api.competitor.saveConfig(v); toast('已儲存設定'); onSaved(); } catch (e) { setErr(e.data?.errors || {}); toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const w = config.worker; const ai = config.ai;
  const row = (label, ok, text) => (
    <Stack direction="row" alignItems="center" gap={1.5} sx={{ py: 1.25, borderBottom: 1, borderColor: 'divider' }}>
      <Typography fontSize={13.5} color="text.secondary" sx={{ width: 110, flex: 'none' }}>{label}</Typography>
      <Dot color={ok ? '#059669' : '#b45309'} />
      <Typography fontSize={13.5} color={ok ? 'text.primary' : 'warning.dark'}>{text}</Typography>
    </Stack>
  );
  return (
    <AppDialog open={open} title="競品分析設定" onClose={onClose} maxWidth="sm"
      actions={config.canConfigure ? <><Button color="inherit" onClick={onClose}>取消</Button><Button variant="contained" onClick={save} disabled={busy}>{busy ? '儲存中…' : '儲存'}</Button></> : <Button variant="contained" onClick={onClose}>關閉</Button>}>
      <Typography fontSize={13.5} fontWeight={700} color="text.primary" mb={0.5}>執行環境</Typography>
      {row('Worker', w.online, w.online ? `連線中・${w.version || ''}` : w.mode === 'preview' ? '預覽模式（未部署）' : w.lastSeen ? `離線・最後回報 ${new Date(w.lastSeen).toLocaleString()}` : '尚未部署')}
      {row('OpenAI', ai.enabled, ai.enabled ? `已設定・${ai.models?.fast} / ${ai.models?.strong}` : '尚未啟用')}
      {!ai.enabled && <Typography fontSize={12.5} color="text.secondary" mt={1}>{ai.reason} API Key 只設定在 Worker 的環境變數，不會經過瀏覽器。</Typography>}
      <Typography fontSize={13.5} fontWeight={700} color="text.primary" mt={2.5} mb={1.5}>新專案預設值</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
        <Field label="每個網站頁數上限" error={err.maxPages}>
          <TextField select fullWidth disabled={!config.canConfigure} value={v.maxPages} onChange={(e) => setV({ ...v, maxPages: e.target.value })}>{PAGE_LIMITS.map((n) => <MenuItem key={n} value={n}>{n} 頁</MenuItem>)}</TextField>
        </Field>
        <Field label="探索深度" error={err.maxDepth}>
          <TextField select fullWidth disabled={!config.canConfigure} value={v.maxDepth} onChange={(e) => setV({ ...v, maxDepth: e.target.value })}>{DEPTH_LIMITS.map((n) => <MenuItem key={n} value={n}>{n} 層</MenuItem>)}</TextField>
        </Field>
        <Field label="每個專案預算上限" error={err.budgetUsd}>
          <TextField type="number" fullWidth disabled={!config.canConfigure} value={v.budgetUsd} onChange={(e) => setV({ ...v, budgetUsd: e.target.value })} slotProps={{ input: { startAdornment: <InputAdornment position="start">US$</InputAdornment> }, htmlInput: { min: 0.5, max: 20, step: 0.5 } }} />
        </Field>
        <Field label="截圖保留天數" error={err.retentionDays} hint="到期刪除截圖與 HTML，保留分析報告">
          <TextField select fullWidth disabled={!config.canConfigure} value={v.retentionDays} onChange={(e) => setV({ ...v, retentionDays: e.target.value })}>{RETENTION.map((n) => <MenuItem key={n} value={n}>{n} 天</MenuItem>)}</TextField>
        </Field>
      </Box>
      {!config.canConfigure && <FormHelperText sx={{ mt: 1.5 }}>只有系統管理員可以修改設定。</FormHelperText>}
    </AppDialog>
  );
}
