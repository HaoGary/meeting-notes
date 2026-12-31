// 追蹤主題：新增／編輯（產業、地區、品牌、商品、關鍵字、排除字、來源、更新頻率、預警條件、市場指標、上市公司）
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { FREQUENCIES, IMPORTANCE, REGIONS, SOURCES, emptyTopic, suggestIndicators } from './intel';

const Section = ({ title, hint, children }) => (
  <Box>
    <Typography fontSize={13.5} fontWeight={650} color="text.primary">{title}</Typography>
    {hint && <Typography fontSize={12} color="text.hint" mb={0.75}>{hint}</Typography>}
    <Box mt={hint ? 0 : 0.75}>{children}</Box>
  </Box>
);
// 自由輸入的標籤（Enter 新增）
function Tags({ label, value, onChange, max = 20, placeholder }) {
  return (
    <Autocomplete multiple freeSolo options={[]} value={value} onChange={(_, v) => onChange([...new Set(v.map((x) => String(x).trim()).filter(Boolean))].slice(0, max))}
      renderTags={(v, getTagProps) => v.map((x, i) => <Chip size="small" label={x} {...getTagProps({ index: i })} key={x} />)}
      renderInput={(p) => <TextField {...p} label={label} placeholder={value.length ? '' : placeholder} helperText={`按 Enter 新增，最多 ${max} 個`} slotProps={{ formHelperText: { sx: { mx: 0 } } }} />} />
  );
}

export default function TopicDialog({ open, topic, api, onClose, onSaved }) {
  const [v, setV] = useState(emptyTopic());
  const [industries, setIndustries] = useState([]);
  const [indicators, setIndicators] = useState([]);
  const [companyOpts, setCompanyOpts] = useState([]);
  const [companyQ, setCompanyQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!open) return;
    setV(topic ? { ...emptyTopic(), ...topic } : emptyTopic()); setErr('');
    api.intel.industryOptions().then((l) => setIndustries(l.filter((i) => i.level === 'mid' || i.level === 'group'))).catch(() => setIndustries([]));
    api.intel.indicators().then(setIndicators).catch(() => setIndicators([]));
    if (topic?.companies?.length) api.intel.companies(null, topic.companies).then(setCompanyOpts).catch(() => {});
  }, [open, topic, api]);
  useEffect(() => {
    if (!open || !companyQ.trim()) return undefined;
    const t = setTimeout(() => api.intel.companies(companyQ.trim()).then((l) => setCompanyOpts((cur) => [...new Map([...cur, ...l].map((c) => [c.code, c])).values()])).catch(() => {}), 300);
    return () => clearTimeout(t);
  }, [companyQ, open, api]);
  const set = (patch) => setV((x) => ({ ...x, ...patch }));
  const toggle = (k, item) => set({ [k]: v[k].includes(item) ? v[k].filter((x) => x !== item) : [...v[k], item] });
  const indByCode = useMemo(() => Object.fromEntries(industries.map((i) => [i.code, i])), [industries]);
  const save = async () => {
    setBusy(true); setErr('');
    try { const r = await api.intel.saveTopic(v); onSaved(r); } catch (e) { setErr(e.message || '儲存失敗'); } finally { setBusy(false); }
  };
  const groups = [['fx', '匯率'], ['commodity', '原物料']];
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="mi-topic-title">
      <DialogTitle id="mi-topic-title" sx={{ pr: 6 }}>
        {topic ? '編輯追蹤主題' : '新增追蹤主題'}
        <IconButton aria-label="關閉" onClick={onClose} disabled={busy} sx={{ position: 'absolute', right: 10, top: 10 }}><CloseIcon fontSize="small" /></IconButton>
      </DialogTitle>
      <DialogContent>
        <Stack gap={2.5}>
          <TextField label="主題名稱" value={v.name} onChange={(e) => set({ name: e.target.value })} required slotProps={{ htmlInput: { maxLength: 60 } }} placeholder="例如：日本旅遊市場" />
          <Section title="產業類別" hint="政府行業別（中類），用於產業消費、營業家數等官方統計">
            <Autocomplete multiple options={industries.map((i) => i.code)} value={v.industries} onChange={(_, x) => set({ industries: x.slice(0, 10) })}
              getOptionLabel={(c) => (indByCode[c] ? `${c} ${indByCode[c].name}` : c)} filterSelectedOptions
              renderInput={(p) => <TextField {...p} label="產業" placeholder={v.industries.length ? '' : '搜尋行業名稱或代碼'} />} />
          </Section>
          <Section title="國家及地區">
            <Stack direction="row" gap={0.75} flexWrap="wrap" role="group" aria-label="國家及地區">
              {REGIONS.map(([k, l]) => <Chip key={k} label={l} clickable color={v.regions.includes(k) ? 'primary' : 'default'} variant={v.regions.includes(k) ? 'filled' : 'outlined'} aria-pressed={v.regions.includes(k)} onClick={() => toggle('regions', k)} />)}
            </Stack>
          </Section>
          <Tags label="品牌及企業" value={v.brands} onChange={(x) => set({ brands: x })} placeholder="例如：雄獅、可樂旅遊" />
          <Tags label="商品及服務" value={v.products} onChange={(x) => set({ products: x })} placeholder="例如：日本團體旅遊、機加酒" />
          <Tags label="自訂關鍵字" value={v.keywords} onChange={(x) => set({ keywords: x })} placeholder="例如：日圓、北海道" />
          <Tags label="排除關鍵字" value={v.excludes} onChange={(x) => set({ excludes: x })} placeholder="不想看到的內容，例如：徵才" />
          <Section title="市場指標" hint="只在市場數據顯示勾選的指標">
            {groups.map(([g, gl]) => (
              <Box key={g} mb={0.5}>
                <Typography fontSize={12} color="text.secondary">{gl}</Typography>
                <Stack direction="row" flexWrap="wrap" columnGap={1}>
                  {indicators.filter((i) => i.category === g).map((i) => (
                    <FormControlLabel key={i.key} sx={{ mr: 1 }} control={<Checkbox size="small" checked={v.indicators.includes(i.key)} onChange={() => toggle('indicators', i.key)} />} label={<Typography fontSize={13.5}>{i.name}</Typography>} />
                  ))}
                </Stack>
              </Box>
            ))}
            <Button size="small" onClick={() => set({ indicators: suggestIndicators(v.industries, v.regions) })}>依產業與地區建議</Button>
          </Section>
          <Section title="上市公司（月營收）" hint="臺灣證券交易所公布的月營收">
            <Autocomplete multiple options={companyOpts.map((c) => c.code)} value={v.companies} onChange={(_, x) => set({ companies: x.slice(0, 20) })}
              onInputChange={(_, q, reason) => reason === 'input' && setCompanyQ(q)} filterOptions={(o) => o} filterSelectedOptions
              getOptionLabel={(c) => { const x = companyOpts.find((y) => y.code === c); return x ? `${c} ${x.name}` : c; }}
              noOptionsText={companyQ ? '找不到符合的上市公司（尚未同步月營收時不會有資料）' : '輸入公司代號或名稱'}
              renderInput={(p) => <TextField {...p} label="公司" placeholder={v.companies.length ? '' : '例如：2731 或 雄獅'} />} />
          </Section>
          <Section title="情報來源">
            <Stack>
              {SOURCES.map(([k, l]) => <FormControlLabel key={k} control={<Checkbox size="small" checked={v.sources.includes(k)} onChange={() => toggle('sources', k)} />} label={<Typography fontSize={13.5}>{l}</Typography>} />)}
            </Stack>
          </Section>
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
            <TextField select label="更新頻率" value={v.frequency} onChange={(e) => set({ frequency: e.target.value })} sx={{ flex: 1 }}>
              {FREQUENCIES.map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
            </TextField>
            <TextField select label="事件預警" value={v.alerts?.minImportance ?? ''} onChange={(e) => set({ alerts: { ...v.alerts, minImportance: e.target.value } })} sx={{ flex: 1 }}>
              {IMPORTANCE.map(([k, l]) => <MenuItem key={k || 'none'} value={k}>{l}</MenuItem>)}
            </TextField>
            <TextField label="指標變動預警（%）" type="number" value={v.alerts?.indicatorPct ?? ''} onChange={(e) => set({ alerts: { ...v.alerts, indicatorPct: e.target.value === '' ? null : Math.max(0, Math.min(100, Number(e.target.value))) } })}
              sx={{ flex: 1 }} slotProps={{ htmlInput: { min: 0, max: 100, step: 0.5 } }} helperText="單日變動超過即提醒" />
          </Stack>
          <FormControlLabel control={<Switch checked={v.shared} onChange={(e) => set({ shared: e.target.checked })} />} label={<Typography fontSize={13.5}>與其他有市場情報權限的同事共用</Typography>} />
          {err && <Alert severity="error">{err}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button color="inherit" onClick={onClose} disabled={busy}>取消</Button>
        <Button variant="contained" onClick={save} disabled={busy || !v.name.trim()}>{busy ? '儲存中…' : '儲存'}</Button>
      </DialogActions>
    </Dialog>
  );
}
