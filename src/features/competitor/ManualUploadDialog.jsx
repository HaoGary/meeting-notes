// 手動上傳截圖：覆蓋率「未擷取」或頁面擷取失敗（被擋、需登入、動態載入）時，由使用者自行補上截圖
// - 可多張，依選擇順序代表流程步驟；同一批使用相同的頁面類型與裝置
// - 必須確認截圖不含個人資料；每個網站最多 10 張、單張 10MB、PNG／JPG／WebP
// - 價格（選填）：一次上傳 1 張時可填，可貼上整張價格表；標示「手動輸入」並計入價格分析
// - 編輯（page）：修改類型、裝置、說明、網址、價格，可更換截圖（選擇新檔才需要確認個人資料）
import { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, FormControlLabel, IconButton, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import AddPhotoAlternateOutlined from '@mui/icons-material/AddPhotoAlternateOutlined';
import { AppDialog } from '../../components/common/ui';
import { MANUAL_TYPES, MAX_MANUAL_MB, MAX_MANUAL_SHOTS, MAX_PRICES, PAGE_CATEGORIES, parsePriceTable, validateManualFiles, validatePrices } from './constants';

const EMPTY = { product: '', spec: '', price: '', maxPrice: '', originalPrice: '' };
const filled = (r) => Object.values(r).some((v) => String(v || '').trim());
// 價格列：商品、規格、價格、最高價、原價；可貼上整張價格表；最多 50 筆
export function PriceRows({ rows, onChange, error }) {
  const [paste, setPaste] = useState(null); // 貼上的文字（null：未開啟）
  const parsed = useMemo(() => (paste ? parsePriceTable(paste) : []), [paste]);
  const set = (i, k, v) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const apply = () => { onChange([...rows.filter(filled), ...parsed].slice(0, MAX_PRICES)); setPaste(null); };
  return (
    <Box data-testid="manual-prices">
      <Stack direction="row" alignItems="center" gap={1} mb={0.75}>
        <Typography fontSize={14.5} fontWeight={700} flex={1}>價格（選填）</Typography>
        <Button size="small" onClick={() => setPaste(paste == null ? '' : null)}>{paste == null ? '貼上價格表' : '取消貼上'}</Button>
        {rows.length < MAX_PRICES && <Button size="small" onClick={() => onChange([...rows, { ...EMPTY }])}>新增一筆</Button>}
      </Stack>
      {paste != null && (
        <Box mb={1}>
          <TextField multiline minRows={4} maxRows={10} fullWidth size="small" value={paste} onChange={(e) => setPaste(e.target.value)} autoFocus
            placeholder={'從網頁表格或試算表複製後貼上，例如：\n6 色系列\t約 $270\n12 / 18 / 24 色套組\t約 $525 – $1,679'} inputProps={{ 'aria-label': '貼上價格表' }} />
          <Stack direction="row" alignItems="center" gap={1} mt={0.75}>
            <Typography fontSize={12.5} color="text.secondary" flex={1}>{paste.trim() ? `辨識到 ${parsed.length} 筆${rows.filter(filled).length + parsed.length > MAX_PRICES ? `，最多 ${MAX_PRICES} 筆` : ''}` : '每行一個商品；價格區間會存最低與最高價'}</Typography>
            <Button size="small" variant="contained" disableElevation disabled={!parsed.length} onClick={apply}>加入 {parsed.length || ''} 筆</Button>
          </Stack>
        </Box>
      )}
      <Stack gap={1} sx={{ maxHeight: 320, overflowY: 'auto', pt: rows.length ? 0.75 : 0 }}>
        {rows.map((r, i) => (
          <Stack key={i} direction="row" gap={1} alignItems="center" flexWrap={{ xs: 'wrap', sm: 'nowrap' }}>
            <TextField size="small" label="商品" value={r.product} onChange={(e) => set(i, 'product', e.target.value)} sx={{ flex: { xs: '1 1 100%', sm: 2.2 } }} inputProps={{ maxLength: 60 }} />
            <TextField size="small" label="規格" value={r.spec} onChange={(e) => set(i, 'spec', e.target.value)} sx={{ flex: 1, minWidth: 64 }} inputProps={{ maxLength: 30 }} />
            <TextField size="small" label="價格" value={r.price} onChange={(e) => set(i, 'price', e.target.value)} sx={{ flex: 1, minWidth: 72 }} inputProps={{ inputMode: 'decimal' }} />
            <TextField size="small" label="最高價" value={r.maxPrice || ''} onChange={(e) => set(i, 'maxPrice', e.target.value)} sx={{ flex: 1, minWidth: 72 }} inputProps={{ inputMode: 'decimal' }} />
            <TextField size="small" label="原價" value={r.originalPrice} onChange={(e) => set(i, 'originalPrice', e.target.value)} sx={{ flex: 1, minWidth: 72 }} inputProps={{ inputMode: 'decimal' }} />
            <IconButton size="small" aria-label={`移除第 ${i + 1} 筆價格`} onClick={() => onChange(rows.filter((_, j) => j !== i))}><CloseIcon sx={{ fontSize: 18 }} /></IconButton>
          </Stack>
        ))}
      </Stack>
      <Typography fontSize={12.5} color={error ? 'error.main' : 'text.secondary'} mt={0.75}>{error || (rows.length ? `${rows.filter(filled).length} 筆；新台幣，標示為手動輸入` : '截圖中的商品售價；標示為手動輸入')}</Typography>
    </Box>
  );
}
const toRows = (prices) => (prices || []).map((x) => ({ product: x.product || '', spec: x.spec || '', price: x.price != null ? String(x.price) : '', maxPrice: x.maxPrice != null ? String(x.maxPrice) : '', originalPrice: x.originalPrice != null ? String(x.originalPrice) : '' }));

export default function ManualUploadDialog({ open, site, existing = 0, max = MAX_MANUAL_SHOTS, shots = false, defaults = {}, page = null, preview = null, busy, onClose, onSubmit }) {
  const edit = !!page;
  const [files, setFiles] = useState([]);
  const [category, setCategory] = useState('other');
  const [device, setDevice] = useState('desktop');
  const [note, setNote] = useState('');
  const [forUrl, setForUrl] = useState('');
  const [agree, setAgree] = useState(false);
  const [rows, setRows] = useState([]);
  const [err, setErr] = useState({});
  useEffect(() => {
    if (!open) return;
    setFiles([]); setAgree(false); setErr({});
    if (page) { setCategory(page.category || 'other'); setDevice(page.shots?.[0] || 'desktop'); setNote(page.note || ''); setForUrl(page.forUrl || ''); setRows(toRows(page.prices)); return; }
    setCategory(defaults.category || 'other'); setDevice(defaults.device || 'desktop'); setNote(defaults.note || ''); setForUrl(defaults.forUrl || ''); setRows([]);
  }, [open, page, defaults.category, defaults.device, defaults.note, defaults.forUrl]);
  const previews = useMemo(() => files.map((f) => { try { return URL.createObjectURL(f); } catch { return null; } }), [files]);
  useEffect(() => () => previews.forEach((u) => u && URL.revokeObjectURL(u)), [previews]);

  const pick = (e) => {
    const list = [...(e.target.files || [])];
    e.target.value = '';
    const next = edit ? list.slice(0, 1) : [...files, ...list]; // 編輯：更換為 1 張
    const msg = validateManualFiles(next, edit ? 0 : existing, edit ? 1 : max);
    setErr((x) => ({ ...x, files: msg || undefined }));
    if (!msg) setFiles(next);
  };
  const submit = () => {
    const e = {};
    if (!edit || files.length) { const msg = validateManualFiles(files, edit ? 0 : existing, edit ? 1 : max); if (msg) e.files = msg; }
    if (note.length > 200) e.note = '說明最多 200 字';
    if (forUrl && !/^https?:\/\//i.test(forUrl.trim())) e.forUrl = '請輸入完整網址（https:// 開頭）';
    const pr = validatePrices(rows);
    if (pr.error) e.prices = pr.error;
    else if (pr.prices.length && files.length > 1) e.prices = '填價格時請一次上傳 1 張';
    if ((!edit || files.length) && !agree) e.agree = '請確認截圖不含個人資料';
    setErr(e);
    if (Object.keys(e).length) return;
    const base = { category, device, note: note.trim() || null, forUrl: forUrl.trim() || null, prices: pr.prices };
    if (edit) { onSubmit({ patch: base, file: files[0] || null }); return; }
    onSubmit(files.map((file, i) => ({ file, ...base, prices: i === 0 ? pr.prices : [], step: files.length > 1 ? i + 1 : null })));
  };

  return (
    <AppDialog open={open} title={`${edit ? '編輯截圖' : shots ? '上傳截圖' : '手動上傳截圖'}：${site?.name || ''}`} onClose={onClose} maxWidth="sm"
      actions={<><Button color="inherit" onClick={onClose}>取消</Button><Button variant="contained" onClick={submit} disabled={busy}>{edit ? '儲存' : '上傳'}</Button></>}>
      <Typography fontSize={13.5} color="text.secondary" mb={1.5}>{edit ? '修改後重新 AI 分析即可更新結果。' : shots ? '多張時依選擇順序代表步驟；文字太小 AI 可能讀錯，建議寬度至少 1,000px。' : '用於系統擷取不到的頁面（需登入、被阻擋、要點選才出現），上傳後重新 AI 分析即可納入。'}</Typography>
      <Stack gap={2}>
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5}>
          <TextField select size="small" label="頁面類型" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ flex: 1 }}>
            {Object.entries(PAGE_CATEGORIES).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
          <ToggleButtonGroup exclusive size="small" value={device} onChange={(_, v) => v && setDevice(v)} aria-label="截圖裝置">
            <ToggleButton value="desktop" sx={{ px: 2 }}>Desktop</ToggleButton><ToggleButton value="mobile" sx={{ px: 2 }}>Mobile</ToggleButton>
          </ToggleButtonGroup>
        </Stack>
        <Box>
          {edit && !files.length && preview && (
            <Box sx={{ width: 160, height: 104, border: 1, borderColor: 'divider', borderRadius: 1, overflow: 'hidden', bgcolor: '#f3f4f6', mb: 1 }}>
              <Box component="img" src={preview} alt="目前的截圖" sx={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top' }} />
            </Box>
          )}
          <Button component="label" variant="outlined" startIcon={<AddPhotoAlternateOutlined />}>
            {edit ? '更換截圖' : '選擇截圖'}
            <input hidden type="file" multiple={!edit} accept={Object.keys(MANUAL_TYPES).join(',')} onChange={pick} data-testid="manual-file" />
          </Button>
          <Typography fontSize={12.5} color={err.files ? 'error.main' : 'text.secondary'} mt={0.75}>
            {err.files || (edit ? `不更換可略過；PNG、JPG、WebP，${MAX_MANUAL_MB}MB 以內` : `PNG、JPG、WebP，單張 ${MAX_MANUAL_MB}MB 以內；最多 ${max} 張（已有 ${existing} 張）`)}
          </Typography>
          {files.length > 0 && (
            <Stack direction="row" gap={1} mt={1} flexWrap="wrap">
              {files.map((f, i) => (
                <Box key={`${f.name}-${i}`} sx={{ position: 'relative', width: 104 }}>
                  <Box sx={{ width: 104, height: 72, border: 1, borderColor: 'divider', borderRadius: 1, overflow: 'hidden', bgcolor: '#f3f4f6' }}>
                    {previews[i] && <Box component="img" src={previews[i]} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top' }} />}
                  </Box>
                  <Typography fontSize={11.5} color="text.secondary" noWrap title={f.name}>{files.length > 1 ? `${i + 1}. ` : ''}{f.name}</Typography>
                  <IconButton size="small" aria-label={`移除 ${f.name}`} onClick={() => setFiles(files.filter((_, k) => k !== i))}
                    sx={{ position: 'absolute', top: 2, right: 2, bgcolor: 'rgba(255,255,255,.9)', p: 0.25, '&:hover': { bgcolor: '#fff' } }}><CloseIcon sx={{ fontSize: 14 }} /></IconButton>
                </Box>
              ))}
            </Stack>
          )}
        </Box>
        <TextField size="small" label="說明（選填）" value={note} onChange={(e) => setNote(e.target.value)} error={!!err.note} helperText={err.note || '例如：商品詳情（需登入才看得到）'} inputProps={{ maxLength: 200 }} />
        <TextField size="small" label="原始網址（選填）" value={forUrl} onChange={(e) => setForUrl(e.target.value)} error={!!err.forUrl} helperText={err.forUrl || (shots ? '截圖來源網址，僅供參考' : `需與 ${site?.origin || '網站'} 同網域`)}
          slotProps={{ htmlInput: { spellCheck: false, style: { fontFamily: 'ui-monospace, monospace', fontSize: 13.5 } } }} />
        <PriceRows rows={rows} onChange={setRows} error={err.prices} />
        {(!edit || files.length > 0) && <Box>
          <FormControlLabel control={<Checkbox checked={agree} onChange={(e) => setAgree(e.target.checked)} />}
            label={<Typography fontSize={13.5}>截圖不含個人資料（姓名、電話、Email、訂單編號），或已遮蔽</Typography>} />
          {err.agree && <Typography fontSize={12.5} color="error.main" ml={4}>{err.agree}</Typography>}
        </Box>}
      </Stack>
    </AppDialog>
  );
}

// 更換系統擷取的截圖（例如被彈窗遮住）：只換目前裝置的截圖，頁面文字不變
export function ReplaceShotDialog({ open, page, device, busy, onClose, onSubmit }) {
  const [file, setFile] = useState(null);
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState({});
  useEffect(() => { if (open) { setFile(null); setAgree(false); setErr({}); } }, [open]);
  const preview = useMemo(() => { try { return file ? URL.createObjectURL(file) : null; } catch { return null; } }, [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const submit = () => {
    const e = {};
    const msg = file ? validateManualFiles([file], 0, 1) : '請選擇截圖'; if (msg) e.file = msg;
    if (!agree) e.agree = '請確認截圖不含個人資料';
    setErr(e); if (!Object.keys(e).length) onSubmit(file);
  };
  return (
    <AppDialog open={open} title="更換截圖" onClose={onClose} maxWidth="xs"
      actions={<><Button color="inherit" onClick={onClose}>取消</Button><Button variant="contained" onClick={submit} disabled={busy}>更換</Button></>}>
      <Typography fontSize={13.5} color="text.secondary" mb={1.5}>{page?.title || page?.path}（{device === 'mobile' ? 'Mobile' : 'Desktop'}）。頁面文字不變，重新 AI 分析後套用。</Typography>
      <Stack gap={1.5}>
        <Box>
          {preview && <Box component="img" src={preview} alt="" sx={{ display: 'block', width: 160, height: 104, objectFit: 'cover', objectPosition: 'top', border: 1, borderColor: 'divider', borderRadius: 1, mb: 1 }} />}
          <Button component="label" variant="outlined" startIcon={<AddPhotoAlternateOutlined />}>
            選擇截圖
            <input hidden type="file" accept={Object.keys(MANUAL_TYPES).join(',')} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { setFile(f); setErr((x) => ({ ...x, file: validateManualFiles([f], 0, 1) || undefined })); } }} data-testid="replace-file" />
          </Button>
          <Typography fontSize={12.5} color={err.file ? 'error.main' : 'text.secondary'} mt={0.75}>{err.file || `PNG、JPG、WebP，${MAX_MANUAL_MB}MB 以內`}</Typography>
        </Box>
        <Box>
          <FormControlLabel control={<Checkbox checked={agree} onChange={(e) => setAgree(e.target.checked)} />} label={<Typography fontSize={13.5}>截圖不含個人資料，或已遮蔽</Typography>} />
          {err.agree && <Typography fontSize={12.5} color="error.main" ml={4}>{err.agree}</Typography>}
        </Box>
      </Stack>
    </AppDialog>
  );
}
