// 瀏覽器擷取視窗（#ca-capture-<專案>~<網站>）：由書籤小工具開啟，接收使用者在競品頁面讀取的文字與結構，確認後送出
// - 只接受開啟這個視窗的頁面（window.opener）送來的資料，並依欄位白名單與長度上限整理（來自其他網站，一律視為不可信）
// - 送出前顯示擷取內容摘要；網址必須與網站同網域；可附一張截圖（建議用 Chrome「擷取完整尺寸的螢幕截圖」）
import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Checkbox, CircularProgress, FormControlLabel, MenuItem, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import AddPhotoAlternateOutlined from '@mui/icons-material/AddPhotoAlternateOutlined';
import CheckCircleOutline from '@mui/icons-material/CheckCircleOutline';
import { useToast } from '../../components/common/ui';
import { MANUAL_TYPES, MAX_MANUAL_MB, PAGE_CATEGORIES, validateManualFiles } from '../../features/competitor/constants';
import { CAPTURE_ACK, CAPTURE_MSG, deviceOf, guessCategory, normalizeCapture, sameSite } from '../../features/competitor/browserCapture';

export default function BrowserCapturePage({ api, projectId, siteId, onOpenProject }) {
  const toast = useToast();
  const [project, setProject] = useState(undefined); // undefined＝載入中；null＝讀取失敗
  const [data, setData] = useState(null);
  const [category, setCategory] = useState('other');
  const [device, setDevice] = useState('desktop');
  const [note, setNote] = useState('');
  const [file, setFile] = useState(null);
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => { api.competitor.get(projectId).then(setProject).catch(() => setProject(null)); }, [api, projectId]);
  // 接收書籤送來的資料：只接受 opener 的訊息；收到後回覆，書籤就停止重送
  useEffect(() => {
    const onMsg = (e) => {
      if (!e.data || e.data.type !== CAPTURE_MSG || e.data.v !== 1) return;
      if (window.opener && e.source !== window.opener) return;
      try { e.source?.postMessage({ type: CAPTURE_ACK }, e.origin); } catch { /* 對方已關閉 */ }
      const d = normalizeCapture(e.data.data);
      if (!d) return;
      setData((prev) => prev || d);
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);
  useEffect(() => { if (data) { setCategory(guessCategory(data.url)); setDevice(deviceOf(data.viewport)); } }, [data]);

  const site = useMemo(() => project?.sites?.find((s) => s.id === siteId) || null, [project, siteId]);
  const wrongSite = data && site && !sameSite(data.url, site.url || site.origin);
  const submit = async () => {
    if (file) { const m = validateManualFiles([file]); if (m) { setErr(m); return; } }
    if (!agree) { setErr('請確認頁面內容不含個人資料'); return; }
    setErr(''); setBusy(true);
    try {
      await api.competitor.addBrowserPage(projectId, siteId, { url: data.url, title: data.title, text: data.text, meta: data.meta, category, device, note: note.trim() || null }, file);
      setDone(true); toast('已加入擷取的頁面');
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const wrap = (children) => <Box sx={{ maxWidth: 640, mx: 'auto', py: { xs: 2, sm: 4 }, px: { xs: 1.5, sm: 0 } }}><Paper variant="outlined" sx={{ borderRadius: 1.5, p: { xs: 2, sm: 3 } }} data-testid="ca-capture">{children}</Paper></Box>;
  if (project === undefined) return wrap(<CircularProgress size={24} />);
  if (!project || !site) return wrap(<Alert severity="error">找不到這個專案或網站，請回到競品分析重新開啟手動上傳視窗，再拖一次書籤。</Alert>);
  if (done) return wrap(
    <Stack alignItems="flex-start" gap={1.5}>
      <Stack direction="row" gap={1} alignItems="center"><CheckCircleOutline color="success" /><Typography fontSize={17} fontWeight={700}>已加入「{site.name}」</Typography></Stack>
      <Typography fontSize={14} color="text.secondary" lineHeight={1.7}>{project.runNo ? '重新 AI 分析後會納入這個頁面。' : '完成擷取後啟動 AI 分析即可納入。'}可以繼續到其他頁面點書籤擷取。</Typography>
      <Stack direction="row" gap={1}><Button variant="contained" onClick={() => window.close()}>關閉視窗</Button>{onOpenProject && <Button onClick={() => onOpenProject(projectId)}>前往專案</Button>}</Stack>
    </Stack>,
  );
  return wrap(
    <Stack gap={2}>
      <Box>
        <Typography component="h1" fontSize={19} fontWeight={700}>瀏覽器擷取：{site.name}</Typography>
        <Typography fontSize={13.5} color="text.secondary">{project.name}</Typography>
      </Box>
      {!data ? (
        <Stack gap={1} data-testid="ca-capture-waiting">
          <Stack direction="row" gap={1} alignItems="center"><CircularProgress size={18} /><Typography fontSize={14}>等待頁面內容…</Typography></Stack>
          <Typography fontSize={13.5} color="text.secondary" lineHeight={1.7}>請在 {site.name} 的頁面上點書籤列的「擷取到 {site.name}」。如果一直沒有內容，請確認是從書籤開啟這個視窗，且瀏覽器沒有擋住彈出視窗。</Typography>
        </Stack>
      ) : (<>
        <Box sx={{ bgcolor: '#f9fafb', borderRadius: 1, p: 1.5 }} data-testid="ca-capture-summary">
          <Typography fontSize={15} fontWeight={700} sx={{ wordBreak: 'break-word' }}>{data.title || '（沒有標題）'}</Typography>
          <Typography fontSize={12.5} color="text.secondary" sx={{ wordBreak: 'break-all' }}>{data.url}</Typography>
          <Typography fontSize={13.5} mt={0.75}>頁面文字 {data.text.length.toLocaleString('zh-TW')} 字・標題 {data.meta.headings.length} 個・按鈕 {data.meta.ctas.length} 個・{data.meta.priceLike ? '有價格' : '未偵測到價格'}</Typography>
          {data.text.length < 200 && <Typography fontSize={12.5} color="warning.dark" mt={0.5}>文字很少，可能頁面還沒載入完成：請回到頁面往下捲動後，再點一次書籤。</Typography>}
        </Box>
        {wrongSite && <Alert severity="error">這個頁面不是 {site.name}（{site.url || site.origin}）的網址，無法加入。請在正確的網站上點書籤。</Alert>}
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5}>
          <TextField select size="small" label="頁面類型" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ flex: 1 }}>
            {Object.entries(PAGE_CATEGORIES).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
          <ToggleButtonGroup exclusive size="small" value={device} onChange={(_, v) => v && setDevice(v)} aria-label="裝置">
            <ToggleButton value="desktop" sx={{ px: 2 }}>Desktop</ToggleButton><ToggleButton value="mobile" sx={{ px: 2 }}>Mobile</ToggleButton>
          </ToggleButtonGroup>
        </Stack>
        <Box>
          <Button component="label" variant="outlined" startIcon={<AddPhotoAlternateOutlined />}>
            {file ? '更換截圖' : '附上截圖（選填）'}
            <input hidden type="file" accept={Object.keys(MANUAL_TYPES).join(',')} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { const m = validateManualFiles([f]); setErr(m || ''); if (!m) setFile(f); } }} data-testid="ca-capture-file" />
          </Button>
          <Typography fontSize={12.5} color="text.secondary" mt={0.5}>{file ? file.name : `整頁截圖：Chrome 按 F12 →（Mac）Cmd+Shift+P／（Windows）Ctrl+Shift+P → 輸入「擷取完整尺寸的螢幕截圖」。PNG、JPG、WebP，${MAX_MANUAL_MB}MB 以內`}</Typography>
        </Box>
        <TextField size="small" label="說明（選填）" value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 200 }} helperText="例如：北海道搜尋結果" />
        <FormControlLabel control={<Checkbox checked={agree} onChange={(e) => setAgree(e.target.checked)} />} label={<Typography fontSize={13.5}>頁面內容與截圖不含個人資料（姓名、電話、Email、訂單編號）</Typography>} />
        {err && <Alert severity="error">{err}</Alert>}
        <Stack direction="row" gap={1} justifyContent="flex-end">
          <Button color="inherit" onClick={() => window.close()}>取消</Button>
          <Button variant="contained" onClick={submit} disabled={busy || wrongSite} data-testid="ca-capture-submit">{busy ? '送出中…' : '加入頁面'}</Button>
        </Stack>
      </>)}
    </Stack>,
  );
}
