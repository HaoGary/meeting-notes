// 權限管理 › 維修公告（只有系統管理員）：開關、標題、內容、影響頁面
import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Checkbox, CircularProgress, FormControlLabel, Radio, RadioGroup, Stack, Switch, TextField, Typography } from '@mui/material';
import { useToast } from '../../components/common/ui';
import { MAINTENANCE_PAGES, setMaintenance } from './maintenance';

const Label = ({ htmlFor, children, hint }) => (
  <Box mb={0.75}>
    <Typography component="label" htmlFor={htmlFor} fontSize={13} fontWeight={600} sx={{ display: 'block' }}>{children}</Typography>
    {hint && <Typography fontSize={12} color="text.secondary">{hint}</Typography>}
  </Box>
);

export default function MaintenanceTab({ api }) {
  const toast = useToast();
  const [v, setV] = useState(null);
  const [saved, setSaved] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState('all'); // all＝全部頁面（存成空陣列）；some＝指定頁面
  useEffect(() => {
    api.maintenance.get().then((n) => { setScope((n.pages || []).length ? 'some' : 'all'); const x = { enabled: !!n.enabled, title: n.title || '', message: n.message || '', pages: n.pages || [] }; setV(x); setSaved({ ...x, updatedAt: n.updatedAt, updatedBy: n.updatedBy }); })
      .catch((e) => setErr(e.message || '讀取失敗'));
  }, [api]);
  const groups = useMemo(() => [...new Set(MAINTENANCE_PAGES.map((p) => p.group))], []);
  if (err && !v) return <Box p={3}><Alert severity="error">{err}</Alert></Box>;
  if (!v) return <Stack alignItems="center" py={5}><CircularProgress size={24} /></Stack>;
  const all = scope === 'all';
  const cur = { ...v, pages: all ? [] : v.pages };
  const dirty = JSON.stringify(cur) !== JSON.stringify({ enabled: saved.enabled, title: saved.title, message: saved.message, pages: saved.pages });
  const invalid = !v.title.trim() || !v.message.trim() || (v.title.trim().length > 60) || v.message.length > 1000;
  const togglePage = (k) => setV((x) => ({ ...x, pages: x.pages.includes(k) ? x.pages.filter((p) => p !== k) : [...x.pages, k] }));
  const save = async (next = cur) => {
    setErr(''); setBusy(true);
    try {
      const n = await api.maintenance.save({ ...next, title: next.title.trim(), message: next.message.trim() });
      const x = { enabled: !!n.enabled, title: n.title, message: n.message, pages: n.pages || [] };
      setV(x); setSaved({ ...x, updatedAt: n.updatedAt, updatedBy: n.updatedBy }); setMaintenance(n);
      toast(n.enabled ? '維修公告已啟動' : '已儲存，維修公告未啟動');
    } catch (e) { setErr(e.message || '儲存失敗'); } finally { setBusy(false); }
  };
  return (
    <Box sx={{ p: { xs: 2, sm: 3 }, maxWidth: 760 }}>
      <Stack gap={2.5}>
        <Box sx={{ p: 2, borderRadius: 2, border: 1, borderColor: saved.enabled ? 'warning.light' : 'divider', bgcolor: saved.enabled ? '#fffbeb' : 'grey.50', display: 'flex', alignItems: 'center', gap: 2 }}>
          <Box flex={1} minWidth={0}>
            <Typography fontWeight={650}>{saved.enabled ? '維修公告啟動中' : '維修公告未啟動'}</Typography>
            <Typography fontSize={12.5} color="text.secondary">
              啟動後，選定頁面會跳出公告並擋住操作；系統管理員不受影響，只會看到提醒條。
              {saved.updatedAt ? `最後更新：${new Date(saved.updatedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })}${saved.updatedBy ? `・${saved.updatedBy}` : ''}` : ''}
            </Typography>
          </Box>
          <FormControlLabel sx={{ m: 0 }} labelPlacement="start" label={<Typography fontSize={13} mr={0.5}>{v.enabled ? '啟動' : '關閉'}</Typography>}
            control={<Switch checked={v.enabled} onChange={(e) => setV({ ...v, enabled: e.target.checked })} slotProps={{ input: { 'aria-label': '啟動維修公告' } }} />} />
        </Box>
        <Box>
          <Label htmlFor="mt-title">公告標題</Label>
          <TextField id="mt-title" fullWidth value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="例如：系統維修中" slotProps={{ htmlInput: { maxLength: 60 } }} />
        </Box>
        <Box>
          <Label htmlFor="mt-message" hint="使用者會看到的說明，例如維修時間、預計恢復時間、聯絡窗口">公告內容</Label>
          <TextField id="mt-message" fullWidth multiline minRows={4} value={v.message} onChange={(e) => setV({ ...v, message: e.target.value })}
            helperText={`${v.message.length}／1000`} slotProps={{ htmlInput: { maxLength: 1000 }, formHelperText: { sx: { mx: 0, textAlign: 'right' } } }} />
        </Box>
        <Box>
          <Typography fontSize={13} fontWeight={600} mb={0.75}>影響頁面</Typography>
          <RadioGroup row value={scope} onChange={(e) => setScope(e.target.value)}>
            <FormControlLabel value="all" control={<Radio size="small" />} label="全部頁面" />
            <FormControlLabel value="some" control={<Radio size="small" />} label="指定頁面" />
          </RadioGroup>
          {!all && (
            <Box sx={{ mt: 1, border: 1, borderColor: 'divider', borderRadius: 2, p: 1.5, display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, columnGap: 2, rowGap: 1 }} role="group" aria-label="影響頁面">
              {groups.map((g) => (
                <Box key={g}>
                  <Typography fontSize={12} fontWeight={600} color="text.secondary" mb={0.25}>{g}</Typography>
                  {MAINTENANCE_PAGES.filter((p) => p.group === g).map((p) => (
                    <FormControlLabel key={p.key} sx={{ display: 'flex', m: 0 }} label={<Typography fontSize={14}>{p.label}</Typography>}
                      control={<Checkbox size="small" checked={v.pages.includes(p.key)} onChange={() => togglePage(p.key)} />} />
                  ))}
                </Box>
              ))}
            </Box>
          )}
          {!all && !v.pages.length && <Typography fontSize={12.5} color="error.main" mt={0.75}>請至少勾選一個頁面，或改選「全部頁面」</Typography>}
        </Box>
        {err && <Alert severity="error">{err}</Alert>}
        <Stack direction="row" gap={1} justifyContent="flex-end">
          <Button variant="contained" onClick={() => save()} disabled={busy || invalid || !dirty || (!all && !v.pages.length)}>{busy ? '儲存中…' : '儲存'}</Button>
        </Stack>
      </Stack>
    </Box>
  );
}
