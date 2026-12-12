// 產業（市場數據）：顯示已確認的產業或辨識結果，並提供確認／修改對話框
// 來源：稅籍登記（網站統一編號查到的登記行業，事實資料）、AI 推薦（查不到統編時由 Master Agent 推薦）、手動
// 尚未確認時，市場數據不顯示（不自動採用 AI 推薦）
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, Checkbox, Chip, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { AppDialog, useToast } from '../../components/common/ui';

const SOURCE = { registry: { label: '稅籍登記', color: '#047857', bg: '#d1fae5' }, ai: { label: 'AI 推薦', color: '#6d28d9', bg: '#ede9fe' } };
export const SourceChip = ({ source }) => { const x = SOURCE[source]; return x ? <Chip size="small" label={x.label} sx={{ height: 20, fontSize: 11, fontWeight: 600, color: x.color, bgcolor: x.bg }} /> : null; };
const MAX = 5;

export default function IndustryField({ api, project, busy = false }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [options, setOptions] = useState(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState([]);
  const [q, setQ] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(() => api?.industries?.(project.id).then(setData).catch(() => setData({ error: true })), [api, project.id]);
  useEffect(() => { load(); }, [load, project.runNo]);

  const suggested = data?.recognized?.suggested || [];
  const confirmed = data?.confirmed?.items || null;
  const openDialog = async () => {
    setErr(''); setQ('');
    setPicked((confirmed || suggested).map((x) => x.code).slice(0, MAX));
    setOpen(true);
    if (!options) {
      try { setOptions((await api.industryOptions()).filter((x) => x.hasConsumption)); } catch (e) { setErr(e.message); setOptions([]); }
    }
  };
  const save = async () => {
    setSaving(true); setErr('');
    try { setData(await api.setIndustries(project.id, picked)); setOpen(false); toast('已確認產業'); } catch (e) { setErr(e.data?.errors?.industries || e.message); } finally { setSaving(false); }
  };
  const bySuggest = useMemo(() => new Map(suggested.map((x) => [x.code, x])), [suggested]);
  const list = useMemo(() => {
    const kw = q.trim();
    // 建議的產業排在最前面
    return (options || []).filter((o) => !kw || o.name.includes(kw) || o.code.includes(kw))
      .sort((a, b) => (bySuggest.has(b.code) - bySuggest.has(a.code)) || a.code.localeCompare(b.code));
  }, [options, q, bySuggest]);

  if (!api?.industries) return null;
  if (!data) return <Typography fontSize={13.5} color="text.disabled">載入中…</Typography>;
  if (data.error) return <Typography fontSize={13.5} color="text.disabled">無法載入</Typography>;
  const names = (items) => items.map((x) => x.name || x.code).join('、');
  return (
    <Box data-testid="ca-industry">
      <Stack direction="row" alignItems="center" gap={0.75} flexWrap="wrap">
        {confirmed ? (
          <Typography fontSize={13.5}>{names(confirmed)}</Typography>
        ) : suggested.length ? (<>
          <Typography fontSize={13.5}>{names(suggested)}</Typography>
          <SourceChip source={suggested[0].source} />
          <Typography fontSize={12.5} color="warning.dark">尚未確認</Typography>
        </>) : <Typography fontSize={13.5} color="text.disabled">尚未辨識</Typography>}
        {data.canEdit && <Button size="small" onClick={openDialog} disabled={busy} sx={{ minHeight: 32, px: 1 }}>{confirmed ? '修改' : '確認產業'}</Button>}
      </Stack>
      {confirmed && data.confirmed.confirmedBy && <Typography fontSize={12} color="text.disabled">{data.confirmed.confirmedBy} 確認</Typography>}

      <AppDialog open={open} title="確認產業" onClose={() => !saving && setOpen(false)} maxWidth="sm"
        actions={<><Button color="inherit" onClick={() => setOpen(false)} disabled={saving}>取消</Button><Button variant="contained" onClick={save} disabled={saving || !picked.length}>確認</Button></>}>
        {suggested.length > 0 && (
          <Stack gap={0.5} mb={1.5} data-testid="ca-industry-suggest">
            {suggested.map((x) => (
              <Stack key={x.code} direction="row" gap={0.75} alignItems="center" flexWrap="wrap">
                <SourceChip source={x.source} /><Typography fontSize={13.5} color="text.primary">{x.name}</Typography>
                {x.reason && <Typography fontSize={12.5} color="text.secondary">{x.reason}</Typography>}
              </Stack>
            ))}
          </Stack>
        )}
        <TextField size="small" fullWidth placeholder="搜尋產業名稱或代碼" value={q} onChange={(e) => setQ(e.target.value)} sx={{ mb: 1 }} inputProps={{ 'aria-label': '搜尋產業' }} />
        <Typography fontSize={12.5} color={picked.length >= MAX ? 'warning.dark' : 'text.secondary'} mb={0.5}>已選 {picked.length}／{MAX}</Typography>
        <Box sx={{ maxHeight: 320, overflowY: 'auto', border: 1, borderColor: 'divider', borderRadius: 1, px: 1.5, py: 0.5 }}>
          {!options ? <Typography fontSize={13} py={1}>載入中…</Typography>
            : !list.length ? <Typography fontSize={13} py={1} color="text.disabled">沒有符合的產業</Typography>
              : list.map((o) => {
                const on = picked.includes(o.code);
                return (
                  <FormControlLabel key={o.code} sx={{ display: 'flex', mr: 0, minHeight: 40 }}
                    control={<Checkbox size="small" checked={on} disabled={!on && picked.length >= MAX} onChange={() => setPicked(on ? picked.filter((c) => c !== o.code) : [...picked, o.code])} />}
                    label={<Stack direction="row" gap={0.75} alignItems="center"><Typography fontSize={13.5} color="text.primary">{o.name}</Typography><Typography fontSize={12} color="text.disabled">{o.code}</Typography>{bySuggest.has(o.code) && <SourceChip source={bySuggest.get(o.code).source} />}</Stack>} />
                );
              })}
        </Box>
        {err && <Typography fontSize={13} color="error.main" mt={1} role="alert">{err}</Typography>}
      </AppDialog>
    </Box>
  );
}
