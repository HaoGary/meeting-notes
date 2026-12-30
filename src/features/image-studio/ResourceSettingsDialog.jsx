// AI 圖像工作室 › 資源設定（系統管理者）：預設值、單次與每日／每月上限（個人、全公司）、參考圖上限、可用解析度、重試次數、單價
// 伺服器（Edge Function limits_save）會逐項驗證；上限留空＝不限制
import { useState } from 'react';
import {
  Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, TextField, Typography, useMediaQuery,
} from '@mui/material';
import { TIERS, TIER_LABEL } from './models';

const PERIODS = [['dailyImages', '每日張數'], ['monthlyImages', '每月張數'], ['dailyUsd', '每日預算（US$）'], ['monthlyUsd', '每月預算（US$）']];
const blank = (v) => (v === null || v === undefined ? '' : String(v));
const numOrNull = (v) => (String(v).trim() === '' ? null : Number(v));

function Section({ title, children }) {
  return (
    <Box>
      <Typography fontSize={13} fontWeight={700} mb={1}>{title}</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>{children}</Box>
    </Box>
  );
}
const Num = ({ label, value, onChange, step = 1, placeholder }) => (
  <TextField size="small" label={label} type="number" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
    slotProps={{ htmlInput: { step, min: 0 }, inputLabel: { shrink: true } }} />
);

export default function ResourceSettingsDialog({ open, onClose, value, onSave }) {
  const full = useMediaQuery((t) => t.breakpoints.down('sm'));
  const v = value || {};
  const [f, setF] = useState(() => ({
    count: blank(v.defaults?.count ?? 1), tier: v.defaults?.tier || 'draft', refs: blank(v.defaults?.refs ?? 1),
    counts: (v.counts || [1, 2, 4]).join(', '), maxPerRequest: blank(v.maxPerRequest), maxRefs: blank(v.maxRefs ?? 5), recommendRefs: blank(v.recommendRefs ?? 3),
    tiers: v.tiers || [...TIERS], retry: blank(v.retry ?? 1), warn: blank(Math.round((v.warnRatio ?? 0.8) * 100)),
    user: Object.fromEntries(PERIODS.map(([k]) => [k, blank(v.user?.[k])])), org: Object.fromEntries(PERIODS.map(([k]) => [k, blank(v.org?.[k])])),
    google: Object.fromEntries(['1K', '2K', '4K'].map((k) => [k, blank(v.prices?.google?.[k])])),
    flIn: blank(v.prices?.flashLite?.input), flOut: blank(v.prices?.flashLite?.output),
    upscale: blank(v.prices?.recraft?.upscale), removeBg: blank(v.prices?.recraft?.remove_bg),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  const priceObj = (o) => Object.fromEntries(Object.entries(o).filter(([, x]) => String(x).trim() !== '').map(([k, x]) => [k, Number(x)]));

  const save = async () => {
    setBusy(true); setError('');
    try {
      await onSave({
        defaults: { count: Number(f.count), tier: f.tier, refs: Number(f.refs) },
        counts: f.counts.split(/[,，\s]+/).filter(Boolean).map(Number),
        maxPerRequest: numOrNull(f.maxPerRequest), maxRefs: Number(f.maxRefs), recommendRefs: Number(f.recommendRefs),
        tiers: TIERS.filter((t) => f.tiers.includes(t)), retry: Number(f.retry), warnRatio: Number(f.warn) / 100,
        user: Object.fromEntries(PERIODS.map(([k]) => [k, numOrNull(f.user[k])])), org: Object.fromEntries(PERIODS.map(([k]) => [k, numOrNull(f.org[k])])),
        prices: {
          google: priceObj(f.google), recraft: priceObj({ upscale: f.upscale, remove_bg: f.removeBg }),
          ...(String(f.flIn).trim() !== '' && String(f.flOut).trim() !== '' ? { flashLite: { input: Number(f.flIn), output: Number(f.flOut) } } : {}),
        },
      });
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth fullScreen={full} aria-labelledby="is-res-title">
      <DialogTitle id="is-res-title">資源設定</DialogTitle>
      <DialogContent dividers>
        <Stack gap={2.5}>
          <Typography fontSize={13} color="text.secondary">上限留空表示不限制。上限與預算在伺服器檢查，達 {f.warn || 80}% 時提醒、達 100% 時停止新增付費工作。</Typography>
          <Section title="預設與單次">
            <TextField size="small" select label="預設張數" value={f.count} onChange={(e) => set({ count: e.target.value })}>
              {f.counts.split(/[,，\s]+/).filter(Boolean).map((c) => <MenuItem key={c} value={c}>{c} 張</MenuItem>)}
            </TextField>
            <TextField size="small" label="可選張數（逗號分隔）" value={f.counts} onChange={(e) => set({ counts: e.target.value })} />
            <Num label="單次張數上限" value={f.maxPerRequest} onChange={(x) => set({ maxPerRequest: x })} placeholder="不限制" />
            <TextField size="small" select label="預設解析度" value={f.tier} onChange={(e) => set({ tier: e.target.value })}>
              {TIERS.map((t) => <MenuItem key={t} value={t}>{TIER_LABEL[t]}</MenuItem>)}
            </TextField>
          </Section>
          <Box>
            <Typography fontSize={13} fontWeight={700} mb={0.5}>開放的解析度（依模型實際支援顯示）</Typography>
            <Stack direction="row" flexWrap="wrap" columnGap={1}>
              {TIERS.map((t) => (
                <FormControlLabel key={t} label={TIER_LABEL[t]} control={<Checkbox size="small" checked={f.tiers.includes(t)} onChange={(e) => set({ tiers: e.target.checked ? [...f.tiers, t] : f.tiers.filter((x) => x !== t) })} />} />
              ))}
            </Stack>
          </Box>
          <Section title="參考圖">
            <Num label="預設角色圖張數" value={f.refs} onChange={(x) => set({ refs: x })} />
            <Num label="參考圖上限（含角色、姿勢圖）" value={f.maxRefs} onChange={(x) => set({ maxRefs: x })} />
            <Num label="建議張數（超過時提示）" value={f.recommendRefs} onChange={(x) => set({ recommendRefs: x })} />
            <Num label="可安全重試次數（0–2）" value={f.retry} onChange={(x) => set({ retry: x })} />
          </Section>
          <Section title="個人上限">
            {PERIODS.map(([k, l]) => <Num key={k} label={l} value={f.user[k]} step={k.endsWith('Usd') ? 0.5 : 1} onChange={(x) => set({ user: { ...f.user, [k]: x } })} placeholder="不限制" />)}
          </Section>
          <Section title="全公司上限">
            {PERIODS.map(([k, l]) => <Num key={k} label={l} value={f.org[k]} step={k.endsWith('Usd') ? 0.5 : 1} onChange={(x) => set({ org: { ...f.org, [k]: x } })} placeholder="不限制" />)}
            <Num label="提醒門檻（%）" value={f.warn} onChange={(x) => set({ warn: x })} />
          </Section>
          <Section title="單價（US$，依各服務官方價目填寫）">
            {['1K', '2K', '4K'].map((k) => <Num key={k} label={`Nano Banana 3 ${k}／張`} step={0.001} value={f.google[k]} onChange={(x) => set({ google: { ...f.google, [k]: x } })} />)}
            <Num label="Recraft 放大／次" step={0.001} value={f.upscale} onChange={(x) => set({ upscale: x })} />
            <Num label="Recraft 去背／次" step={0.001} value={f.removeBg} onChange={(x) => set({ removeBg: x })} />
            <Num label="Flash-Lite 輸入／百萬 token" step={0.01} value={f.flIn} onChange={(x) => set({ flIn: x })} />
            <Num label="Flash-Lite 輸出／百萬 token" step={0.01} value={f.flOut} onChange={(x) => set({ flOut: x })} />
          </Section>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button color="inherit" onClick={onClose} disabled={busy}>取消</Button>
        <Button variant="contained" onClick={save} disabled={busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>儲存</Button>
      </DialogActions>
    </Dialog>
  );
}
