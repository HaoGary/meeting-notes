// 表單預覽：用實際的動態表單元件呈現，可切換桌機／手機寬度、草稿／已發布版本，並可測試驗證（不會儲存資料）
import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Dialog, IconButton, Paper, Stack, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import Close from '@mui/icons-material/Close';
import DesktopWindowsOutlined from '@mui/icons-material/DesktopWindowsOutlined';
import PhoneIphoneOutlined from '@mui/icons-material/PhoneIphoneOutlined';
import RestartAlt from '@mui/icons-material/RestartAlt';
import FormRenderer from './FormRenderer';
import { initialValues, validateValues } from './validate';

// sources: [{ key, label, schema }]（例如草稿與已發布版本）
export default function PreviewDialog({ open, onClose, title, sources = [], attrsById }) {
  const [device, setDevice] = useState('desktop');
  const [src, setSrc] = useState(sources[0]?.key);
  const schema = (sources.find((s) => s.key === src) || sources[0])?.schema;
  const [values, setValues] = useState({});
  const [errors, setErrors] = useState({});
  const [result, setResult] = useState(null);
  const reset = () => { setValues(schema ? initialValues(schema, attrsById) : {}); setErrors({}); setResult(null); };
  useEffect(() => { if (open) setSrc(sources[0]?.key); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) reset(); }, [open, schema]); // eslint-disable-line react-hooks/exhaustive-deps
  const errorCount = useMemo(() => Object.keys(errors).length, [errors]);
  const submit = () => {
    const { errors: e } = validateValues(schema, attrsById, values);
    setErrors(e); setResult(Object.keys(e).length ? 'error' : 'ok');
    if (Object.keys(e).length) setTimeout(() => document.querySelector('[data-preview-body] [role=alert]')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
  };
  return (
    <Dialog open={open} onClose={onClose} fullScreen aria-label="表單預覽">
      <Stack direction="row" alignItems="center" gap={1.5} sx={{ px: { xs: 1.5, sm: 2.5 }, height: 60, borderBottom: 1, borderColor: 'divider', flex: 'none' }}>
        <Box flex={1} minWidth={0}>
          <Typography fontSize={12} color="text.disabled">表單預覽</Typography>
          <Typography fontWeight={700} fontSize={16} noWrap>{title}</Typography>
        </Box>
        {sources.length > 1 && (
          <ToggleButtonGroup exclusive size="small" value={src} onChange={(_, v) => v && setSrc(v)} aria-label="預覽版本" sx={{ '& .MuiToggleButton-root': { px: 1.5, fontSize: 13, height: 36 } }}>
            {sources.map((s) => <ToggleButton key={s.key} value={s.key}>{s.label}</ToggleButton>)}
          </ToggleButtonGroup>
        )}
        <ToggleButtonGroup exclusive size="small" value={device} onChange={(_, v) => v && setDevice(v)} aria-label="預覽裝置" sx={{ display: { xs: 'none', sm: 'flex' }, '& .MuiToggleButton-root': { px: 1.25, height: 36 } }}>
          <ToggleButton value="desktop" aria-label="桌機"><Tooltip title="桌機"><DesktopWindowsOutlined fontSize="small" /></Tooltip></ToggleButton>
          <ToggleButton value="mobile" aria-label="手機"><Tooltip title="手機"><PhoneIphoneOutlined fontSize="small" /></Tooltip></ToggleButton>
        </ToggleButtonGroup>
        <IconButton onClick={onClose} aria-label="關閉預覽"><Close /></IconButton>
      </Stack>
      <Box data-preview-body sx={{ flex: 1, overflow: 'auto', bgcolor: '#f3f4f6', py: { xs: 0, sm: 3 } }}>
        <Paper variant="outlined" sx={{ mx: 'auto', width: device === 'mobile' ? 390 : '100%', maxWidth: device === 'mobile' ? '100%' : 960, borderRadius: { xs: 0, sm: device === 'mobile' ? 4 : 2 }, p: { xs: 2, sm: device === 'mobile' ? 2 : 4 }, transition: 'width .2s' }}>
          <Typography component="h2" fontSize={22} fontWeight={700} mb={3}>{title}</Typography>
          {result === 'ok' && <Alert severity="success" sx={{ mb: 3 }}>驗證通過。這是預覽，資料不會儲存。</Alert>}
          {result === 'error' && <Alert severity="error" sx={{ mb: 3 }}>有 {errorCount} 個欄位需要修正。</Alert>}
          {schema && <FormRenderer schema={schema} attrsById={attrsById} values={values} errors={errors} idPrefix="pv"
            onChange={(id, v) => { setValues((x) => ({ ...x, [id]: v })); if (errors[id]) setErrors(({ [id]: _, ...rest }) => rest); }} />}
          <Stack direction="row" gap={1} justifyContent="flex-end" sx={{ mt: 4, pt: 2, borderTop: 1, borderColor: 'divider' }}>
            <Button color="inherit" startIcon={<RestartAlt />} onClick={reset}>重設</Button>
            <Button variant="contained" onClick={submit}>測試送出</Button>
          </Stack>
        </Paper>
      </Box>
    </Dialog>
  );
}
