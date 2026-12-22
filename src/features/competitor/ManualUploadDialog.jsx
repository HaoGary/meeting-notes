// 手動上傳截圖：覆蓋率「未擷取」或頁面擷取失敗（被擋、需登入、動態載入）時，由使用者自行補上截圖
// - 可多張，依選擇順序代表流程步驟；同一批使用相同的頁面類型與裝置
// - 必須確認截圖不含個人資料；每個網站最多 10 張、單張 10MB、PNG／JPG／WebP
import { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, FormControlLabel, IconButton, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import AddPhotoAlternateOutlined from '@mui/icons-material/AddPhotoAlternateOutlined';
import { AppDialog } from '../../components/common/ui';
import { MANUAL_TYPES, MAX_MANUAL_MB, MAX_MANUAL_SHOTS, PAGE_CATEGORIES, validateManualFiles } from './constants';

export default function ManualUploadDialog({ open, site, existing = 0, max = MAX_MANUAL_SHOTS, shots = false, defaults = {}, busy, onClose, onSubmit }) {
  const [files, setFiles] = useState([]);
  const [category, setCategory] = useState('other');
  const [device, setDevice] = useState('desktop');
  const [note, setNote] = useState('');
  const [forUrl, setForUrl] = useState('');
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState({});
  useEffect(() => {
    if (!open) return;
    setFiles([]); setCategory(defaults.category || 'other'); setDevice(defaults.device || 'desktop'); setNote(defaults.note || ''); setForUrl(defaults.forUrl || ''); setAgree(false); setErr({});
  }, [open, defaults.category, defaults.device, defaults.note, defaults.forUrl]);
  const previews = useMemo(() => files.map((f) => { try { return URL.createObjectURL(f); } catch { return null; } }), [files]);
  useEffect(() => () => previews.forEach((u) => u && URL.revokeObjectURL(u)), [previews]);

  const pick = (e) => {
    const list = [...(e.target.files || [])];
    e.target.value = '';
    const next = [...files, ...list];
    const msg = validateManualFiles(next, existing, max);
    setErr((x) => ({ ...x, files: msg || undefined }));
    if (!msg) setFiles(next);
  };
  const submit = () => {
    const e = {};
    const msg = validateManualFiles(files, existing, max); if (msg) e.files = msg;
    if (note.length > 200) e.note = '說明最多 200 字';
    if (forUrl && !/^https?:\/\//i.test(forUrl.trim())) e.forUrl = '請輸入完整網址（https:// 開頭）';
    if (!agree) e.agree = '請確認截圖不含個人資料';
    setErr(e);
    if (Object.keys(e).length) return;
    onSubmit(files.map((file, i) => ({ file, category, device, note: note.trim() || null, forUrl: forUrl.trim() || null, step: files.length > 1 ? i + 1 : null })));
  };

  return (
    <AppDialog open={open} title={`${shots ? '上傳截圖' : '手動上傳截圖'}：${site?.name || ''}`} onClose={onClose} maxWidth="sm"
      actions={<><Button color="inherit" onClick={onClose}>取消</Button><Button variant="contained" onClick={submit} disabled={busy}>上傳</Button></>}>
      <Typography fontSize={13.5} mb={1.5}>{shots ? '上傳這個比較對象的截圖（例如流程圖、首頁）。多張時依選擇順序代表步驟；看不清楚的文字 AI 可能讀錯，建議寬度至少 1,000px。' : '用於系統擷取不到的頁面（需登入、被網站阻擋、要點選才出現）。分析時會標示「依手動截圖」，完成後重新 AI 分析即可納入。'}</Typography>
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
          <Button component="label" variant="outlined" startIcon={<AddPhotoAlternateOutlined />}>
            選擇截圖
            <input hidden type="file" multiple accept={Object.keys(MANUAL_TYPES).join(',')} onChange={pick} data-testid="manual-file" />
          </Button>
          <Typography fontSize={12.5} color={err.files ? 'error.main' : 'text.secondary'} mt={0.75}>
            {err.files || `PNG、JPG、WebP，單張 ${MAX_MANUAL_MB}MB 以內；每個${shots ? '比較對象' : '網站'}最多 ${max} 張（已有 ${existing} 張）。多張時依順序代表操作步驟。`}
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
        <Box>
          <FormControlLabel control={<Checkbox checked={agree} onChange={(e) => setAgree(e.target.checked)} />}
            label={<Typography fontSize={13.5}>截圖不含個人資料（姓名、電話、Email、訂單編號等），已遮蔽或裁掉</Typography>} />
          {err.agree && <Typography fontSize={12.5} color="error.main" ml={4}>{err.agree}</Typography>}
        </Box>
      </Stack>
    </AppDialog>
  );
}
