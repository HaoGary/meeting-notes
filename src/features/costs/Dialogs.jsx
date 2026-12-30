// 平台費用管理的對話框：費用紀錄（新增／編輯）、匯率設定、服務設定、CSV 匯入
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, FormControlLabel, IconButton, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import EditOutlined from '@mui/icons-material/EditOutlined';
import { AppDialog, useToast } from '../../components/common/ui';
import { DateInput } from '../../components/common/pickers';
import FileDropzone from '../../components/common/FileDropzone';
import Field from '../../components/common/Field';
import { CATEGORIES, CATEGORY, CURRENCIES, STATUS, isoDate, money } from './constants';
import { refreshWallet } from '../wallet/wallet';

const Grid2 = ({ children }) => <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>{children}</Box>;
const numOrNull = (v) => (v === '' || v == null ? null : Number(v));

export function StatusToggle({ value, onChange }) {
  return (
    <ToggleButtonGroup exclusive fullWidth size="small" value={value} onChange={(_, v) => v && onChange(v)} aria-label="費用狀態" sx={{ '& .MuiToggleButton-root': { py: 0.75, fontSize: 13 } }}>
      <ToggleButton value="actual">實際（帳單金額）</ToggleButton>
      <ToggleButton value="estimated">估算</ToggleButton>
    </ToggleButtonGroup>
  );
}

// ── 費用紀錄 ─────────────────────────────────────────
export function RecordDialog({ open, record, services, api, onClose, onSaved }) {
  const toast = useToast();
  const empty = { date: isoDate(), serviceId: '', item: '', model: '', count: '', tokens: '', unitCost: '', amount: '', currency: 'USD', status: 'actual', note: '' };
  const [v, setV] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!open) return;
    setErr('');
    setV(record ? { ...empty, ...record, model: record.model || '', count: record.count ?? '', tokens: record.tokens ?? '', unitCost: record.unitCost ?? '', note: record.note || '' } : empty);
  }, [open, record]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (p) => setV((x) => ({ ...x, ...p }));
  const svc = services.find((s) => s.id === v.serviceId);
  const pickService = (id) => { const s = services.find((x) => x.id === id); set({ serviceId: id, currency: s?.currency || v.currency }); };
  // 填了單價與次數時自動算出金額（仍可手動修改）
  const calc = () => { if (v.unitCost !== '' && v.count !== '') set({ amount: String(+(Number(v.unitCost) * Number(v.count)).toFixed(6)) }); };
  const save = async () => {
    setErr('');
    if (!v.serviceId) return setErr('請選擇服務');
    if (!String(v.item).trim()) return setErr('請輸入使用項目');
    if (v.amount === '' || !(Number(v.amount) >= 0)) return setErr('請輸入 0 以上的金額');
    setBusy(true);
    try {
      await api.costs.saveRecord({ ...v, item: v.item.trim(), model: v.model.trim(), amount: Number(v.amount), count: numOrNull(v.count), tokens: numOrNull(v.tokens), unitCost: numOrNull(v.unitCost) });
      toast(record ? '已更新費用' : '已新增費用');
      onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
    return undefined;
  };
  return (
    <AppDialog open={open} title={record ? '編輯費用' : '新增費用'} onClose={onClose} maxWidth="sm"
      actions={<><Button color="inherit" onClick={onClose}>取消</Button><Button variant="contained" onClick={save} disabled={busy}>{busy ? '儲存中…' : '儲存'}</Button></>}>
      <Stack gap={2} pt={0.5}>
        {err && <Alert severity="error">{err}</Alert>}
        <Grid2>
          <Field label="使用日期"><DateInput value={v.date} onChange={(d) => set({ date: d })} width="100%" /></Field>
          <Field label="服務" hint={svc ? CATEGORY[svc.category]?.label : null}>
            <TextField select fullWidth value={v.serviceId} onChange={(e) => pickService(e.target.value)} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '服務' } } }}>
              <MenuItem value="" disabled>選擇服務</MenuItem>
              {services.filter((s) => s.active || s.id === v.serviceId).map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
            </TextField>
          </Field>
        </Grid2>
        <Grid2>
          <Field label="使用項目"><TextField fullWidth value={v.item} onChange={(e) => set({ item: e.target.value })} placeholder="例如：Pro 方案 2026-12" slotProps={{ htmlInput: { maxLength: 120, 'aria-label': '使用項目' } }} /></Field>
          <Field label="使用模型／API"><TextField fullWidth value={v.model} onChange={(e) => set({ model: e.target.value })} placeholder="選填，例如 claude-sonnet" slotProps={{ htmlInput: { maxLength: 80, 'aria-label': '使用模型' } }} /></Field>
        </Grid2>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: '1fr 1fr 1fr' }, gap: 2 }}>
          <Field label="使用次數"><TextField fullWidth value={v.count} onChange={(e) => set({ count: e.target.value.replace(/[^\d.]/g, '') })} onBlur={calc} placeholder="選填" slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': '使用次數' } }} /></Field>
          <Field label="Token 使用量"><TextField fullWidth value={v.tokens} onChange={(e) => set({ tokens: e.target.value.replace(/\D/g, '') })} placeholder="選填" slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-label': 'Token 使用量' } }} /></Field>
          <Field label="單次費用"><TextField fullWidth value={v.unitCost} onChange={(e) => set({ unitCost: e.target.value.replace(/[^\d.]/g, '') })} onBlur={calc} placeholder="選填" slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': '單次費用' } }} /></Field>
        </Box>
        <Grid2>
          <Field label="金額" hint="填了次數與單次費用會自動計算">
            <Stack direction="row" gap={1}>
              <TextField fullWidth value={v.amount} onChange={(e) => set({ amount: e.target.value.replace(/[^\d.]/g, '') })} slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': '金額' } }} />
              <TextField select value={v.currency} onChange={(e) => set({ currency: e.target.value })} sx={{ width: 100, flex: 'none' }} slotProps={{ select: { SelectDisplayProps: { 'aria-label': '幣別' } } }}>
                {[...new Set([...CURRENCIES, v.currency])].map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
              </TextField>
            </Stack>
          </Field>
          <Field label="費用狀態" hint={STATUS[v.status].hint}><StatusToggle value={v.status} onChange={(s) => set({ status: s })} /></Field>
        </Grid2>
        <Field label="備註"><TextField fullWidth value={v.note} onChange={(e) => set({ note: e.target.value })} placeholder="例如：帳單編號、估算方式" slotProps={{ htmlInput: { maxLength: 300, 'aria-label': '備註' } }} /></Field>
      </Stack>
    </AppDialog>
  );
}

// AI 點數計價：扣點＝美金成本 × 最新 USD 匯率 × 加成倍率（後端尚未啟用 AI 點數時不顯示）
function WalletPricing({ api, open, rate }) {
  const toast = useToast();
  const [v, setV] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open || !api.wallet) return;
    setErr(''); api.wallet.summary().then((w) => setV({ markup: String(w.markup), lowBalance: String(w.lowBalance) })).catch(() => setV(null));
  }, [open, api]);
  if (!v) return null;
  const m = Number(v.markup); const lb = Number(v.lowBalance);
  const ok = v.markup !== '' && m >= 1 && m <= 3 && v.lowBalance !== '' && lb >= 0 && lb <= 10000;
  const save = async () => {
    setErr(''); setBusy(true);
    try { await api.wallet.saveSettings({ markup: m, lowBalance: lb }); toast('已儲存 AI 點數計價'); refreshWallet(api); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 2 }}>
      <Typography fontSize={14} fontWeight={650} color="text.primary">AI 點數計價</Typography>
      <Typography fontSize={12.5} mt={0.25} mb={1.5}>AI 工具扣點＝美金成本 × 最新 USD 匯率{rate ? `（目前 ${rate}）` : ''} × 加成倍率，四捨五入到 NT$0.01。調整只影響之後送出的工作。</Typography>
      {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: '1fr 1fr auto' }, gap: 1.5, alignItems: 'end' }}>
        <Field label="加成倍率（1–3）"><TextField fullWidth value={v.markup} onChange={(e) => setV({ ...v, markup: e.target.value.replace(/[^\d.]/g, '') })} placeholder="例如 1.1" slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': '加成倍率' } }} /></Field>
        <Field label="低餘額提醒（NT$）"><TextField fullWidth value={v.lowBalance} onChange={(e) => setV({ ...v, lowBalance: e.target.value.replace(/[^\d.]/g, '') })} placeholder="例如 20" slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': '低餘額提醒' } }} /></Field>
        <Button variant="outlined" onClick={save} disabled={!ok || busy} sx={{ height: 40, gridColumn: { xs: '1 / -1', sm: 'auto' } }}>儲存</Button>
      </Box>
    </Box>
  );
}

// ── 匯率 ─────────────────────────────────────────────
export function RatesDialog({ open, api, onClose, onChanged }) {
  const toast = useToast();
  const [rates, setRates] = useState(null);
  const [v, setV] = useState({ currency: 'USD', rate: '', effectiveDate: isoDate(), note: '' });
  const [err, setErr] = useState('');
  const load = () => api.costs.rates().then(setRates).catch((e) => setErr(e.message));
  useEffect(() => { if (open) { setErr(''); load(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = async () => {
    setErr('');
    const cur = v.currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(cur) || cur === 'TWD') return setErr('幣別需為 3 個英文字母，且不可為 TWD');
    if (!(Number(v.rate) > 0)) return setErr('請輸入大於 0 的匯率');
    try { await api.costs.addRate({ ...v, currency: cur, rate: Number(v.rate) }); toast('已儲存匯率'); setV((x) => ({ ...x, rate: '', note: '' })); load(); onChanged(); } catch (e) { setErr(e.message); }
    return undefined;
  };
  const remove = async (r) => { try { await api.costs.deleteRate(r.id); load(); onChanged(); } catch (e) { setErr(e.message); } };
  return (
    <AppDialog open={open} title="匯率設定" onClose={onClose} maxWidth="sm" actions={<Button onClick={onClose}>完成</Button>}>
      <Stack gap={2} pt={0.5}>
        <Typography fontSize={13}>1 單位外幣換算多少新台幣。每筆費用使用「使用日期當天或之前最近一筆」的匯率，新增匯率不會改變之前月份的換算結果。</Typography>
        {err && <Alert severity="error">{err}</Alert>}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: '90px 1fr 1fr auto' }, gap: 1.5, alignItems: 'end' }}>
          <Field label="幣別"><TextField fullWidth value={v.currency} onChange={(e) => setV({ ...v, currency: e.target.value.toUpperCase().slice(0, 3) })} slotProps={{ htmlInput: { 'aria-label': '匯率幣別' } }} /></Field>
          <Field label="匯率（TWD）"><TextField fullWidth value={v.rate} onChange={(e) => setV({ ...v, rate: e.target.value.replace(/[^\d.]/g, '') })} placeholder="例如 32.5" slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': '匯率' } }} /></Field>
          <Field label="生效日期"><DateInput value={v.effectiveDate} onChange={(d) => setV({ ...v, effectiveDate: d })} width="100%" /></Field>
          <Button variant="contained" onClick={add} sx={{ height: 40 }}>新增</Button>
        </Box>
        <Table size="small" sx={{ '& th': { fontSize: 12, color: 'text.secondary', fontWeight: 600 }, '& td': { fontSize: 13 } }}>
          <TableHead><TableRow><TableCell>幣別</TableCell><TableCell align="right">匯率（TWD）</TableCell><TableCell>生效日期</TableCell><TableCell>備註</TableCell><TableCell width={48} /></TableRow></TableHead>
          <TableBody>
            {rates?.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{r.currency}</TableCell><TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.rate}</TableCell><TableCell>{r.effectiveDate}</TableCell>
                <TableCell sx={{ color: 'text.secondary' }}>{r.note || '—'}</TableCell>
                <TableCell><Tooltip title="刪除"><IconButton size="small" onClick={() => remove(r)} aria-label={`刪除 ${r.currency} ${r.effectiveDate} 匯率`}><DeleteOutline fontSize="small" /></IconButton></Tooltip></TableCell>
              </TableRow>
            ))}
            {rates && !rates.length && <TableRow><TableCell colSpan={5} sx={{ textAlign: 'center', color: 'text.disabled', py: 3 }}>尚未設定匯率</TableCell></TableRow>}
          </TableBody>
        </Table>
        <WalletPricing api={api} open={open} rate={rates?.find((r) => r.currency === 'USD')?.rate} />
      </Stack>
    </AppDialog>
  );
}

// ── 服務 ─────────────────────────────────────────────
export function ServicesDialog({ open, api, services, onClose, onChanged }) {
  const toast = useToast();
  const blank = { id: '', name: '', category: 'ai_model', billing: 'usage', currency: 'USD', unitPrice: '', unitLabel: '', note: '', active: true };
  const [edit, setEdit] = useState(null); // { ...svc, isNew }
  const [err, setErr] = useState('');
  useEffect(() => { if (!open) { setEdit(null); setErr(''); } }, [open]);
  const save = async () => {
    setErr('');
    try {
      await api.costs.saveService({ ...edit, id: edit.id.trim(), unitPrice: numOrNull(edit.unitPrice) }, { isNew: edit.isNew });
      toast('已儲存服務'); setEdit(null); onChanged();
    } catch (e) { setErr(e.message); }
  };
  return (
    <AppDialog open={open} title={edit ? (edit.isNew ? '新增服務' : `編輯「${edit.name}」`) : '服務設定'} onClose={onClose} maxWidth="sm"
      actions={edit ? <><Button color="inherit" onClick={() => setEdit(null)}>返回</Button><Button variant="contained" onClick={save}>儲存</Button></> : <><Button onClick={() => setEdit({ ...blank, isNew: true })}>新增服務</Button><Button variant="contained" onClick={onClose}>完成</Button></>}>
      {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
      {edit ? (
        <Stack gap={2} pt={0.5}>
          <Grid2>
            <Field label="服務代碼" hint="小寫英數字，建立後不可修改"><TextField fullWidth value={edit.id} disabled={!edit.isNew} onChange={(e) => setEdit({ ...edit, id: e.target.value.toLowerCase() })} placeholder="例如 openai" slotProps={{ htmlInput: { 'aria-label': '服務代碼' } }} /></Field>
            <Field label="服務名稱"><TextField fullWidth value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} slotProps={{ htmlInput: { maxLength: 60, 'aria-label': '服務名稱' } }} /></Field>
          </Grid2>
          <Grid2>
            <Field label="費用分類">
              <TextField select fullWidth value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })} slotProps={{ select: { SelectDisplayProps: { 'aria-label': '費用分類' } } }}>
                {CATEGORIES.map((c) => <MenuItem key={c.key} value={c.key}>{c.label}</MenuItem>)}
              </TextField>
            </Field>
            <Field label="計費方式">
              <ToggleButtonGroup exclusive fullWidth size="small" value={edit.billing} onChange={(_, b) => b && setEdit({ ...edit, billing: b })} sx={{ '& .MuiToggleButton-root': { py: 0.75, fontSize: 13 } }}>
                <ToggleButton value="usage">按量計費</ToggleButton><ToggleButton value="subscription">月費</ToggleButton>
              </ToggleButtonGroup>
            </Field>
          </Grid2>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: '1fr 1fr 1fr' }, gap: 2 }}>
            <Field label="預設幣別"><TextField fullWidth value={edit.currency} onChange={(e) => setEdit({ ...edit, currency: e.target.value.toUpperCase().slice(0, 3) })} slotProps={{ htmlInput: { 'aria-label': '預設幣別' } }} /></Field>
            <Field label="單價"><TextField fullWidth value={edit.unitPrice ?? ''} onChange={(e) => setEdit({ ...edit, unitPrice: e.target.value.replace(/[^\d.]/g, '') })} placeholder="選填" slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': '單價' } }} /></Field>
            <Field label="計價單位"><TextField fullWidth value={edit.unitLabel || ''} onChange={(e) => setEdit({ ...edit, unitLabel: e.target.value })} placeholder="次、1K tokens…" slotProps={{ htmlInput: { 'aria-label': '計價單位' } }} /></Field>
          </Box>
          {edit.autoSource && <Alert severity="info">這個服務的費用由系統自動估算，單價變更後按「重新同步」即會套用。</Alert>}
          <Field label="備註"><TextField fullWidth value={edit.note || ''} onChange={(e) => setEdit({ ...edit, note: e.target.value })} slotProps={{ htmlInput: { maxLength: 300, 'aria-label': '服務備註' } }} /></Field>
          <FormControlLabel control={<Switch checked={edit.active !== false} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />} label={<Typography fontSize={14}>使用中</Typography>} />
        </Stack>
      ) : (
        <Table size="small" sx={{ '& th': { fontSize: 12, color: 'text.secondary', fontWeight: 600 }, '& td': { fontSize: 13 } }}>
          <TableHead><TableRow><TableCell>服務</TableCell><TableCell>分類</TableCell><TableCell>計費</TableCell><TableCell align="right">單價</TableCell><TableCell width={48} /></TableRow></TableHead>
          <TableBody>
            {services.map((s) => (
              <TableRow key={s.id} sx={{ opacity: s.active ? 1 : 0.5 }}>
                <TableCell><Typography fontSize={13} fontWeight={600}>{s.name}</Typography><Typography fontSize={11.5} color="text.disabled">{s.id}{s.autoSource ? '・自動估算' : ''}</Typography></TableCell>
                <TableCell>{CATEGORY[s.category]?.label}</TableCell>
                <TableCell>{s.billing === 'subscription' ? '月費' : '按量'}</TableCell>
                <TableCell align="right">{s.unitPrice != null ? `${s.currency} ${money(s.unitPrice, s.currency)}${s.unitLabel ? ` / ${s.unitLabel}` : ''}` : '—'}</TableCell>
                <TableCell><Tooltip title="編輯"><IconButton size="small" onClick={() => setEdit({ ...s, unitPrice: s.unitPrice ?? '', isNew: false })} aria-label={`編輯 ${s.name}`}><EditOutlined fontSize="small" /></IconButton></Tooltip></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </AppDialog>
  );
}

// ── CSV 匯入 ─────────────────────────────────────────
const COLUMNS = ['date', 'service_id', 'item', 'model', 'count', 'tokens', 'unit_cost', 'amount', 'currency', 'status', 'note'];
const TEMPLATE = `﻿${COLUMNS.join(',')}\r\n2026-12-01,supabase,Pro 方案 2026-12,,1,,25,25,USD,actual,帳單 #INV-001\r\n2026-12-01,claude-api,文字生成,claude-sonnet,1200,2400000,,21.6,USD,estimated,依 token 用量估算\r\n`;
export function ImportDialog({ open, api, services, onClose, onDone }) {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [errors, setErrors] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!open) { setRows(null); setErrors([]); } }, [open]);
  const ids = useMemo(() => new Set(services.map((s) => s.id)), [services]);
  const parse = async (file) => {
    const { default: Papa } = await import('papaparse');
    const { decodeText } = await import('../convert/core/text');
    const { text } = decodeText(await file.arrayBuffer());
    const r = Papa.parse(text.trim(), { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase() });
    const out = []; const errs = [];
    r.data.forEach((x, i) => {
      const line = i + 2;
      const rec = { date: (x.date || '').trim(), serviceId: (x.service_id || '').trim(), item: (x.item || '').trim(), model: (x.model || '').trim(),
        count: numOrNull(x.count), tokens: numOrNull(x.tokens), unitCost: numOrNull(x.unit_cost), amount: Number(x.amount), currency: (x.currency || '').trim().toUpperCase(),
        status: (x.status || '').trim().toLowerCase(), note: (x.note || '').trim() };
      if (rec.status === '實際') rec.status = 'actual'; if (rec.status === '估算') rec.status = 'estimated';
      const e = [];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rec.date)) e.push('日期格式需為 YYYY-MM-DD');
      if (!ids.has(rec.serviceId)) e.push(`找不到服務代碼「${rec.serviceId}」`);
      if (!rec.item) e.push('缺少使用項目');
      if (!(rec.amount >= 0) || x.amount === '' || x.amount == null) e.push('金額需為 0 以上的數字');
      if (!/^[A-Z]{3}$/.test(rec.currency)) e.push('幣別需為 3 個英文字母');
      if (!['actual', 'estimated'].includes(rec.status)) e.push('狀態需為 actual 或 estimated');
      if (e.length) errs.push(`第 ${line} 列：${e.join('、')}`); else out.push(rec);
    });
    if (!r.data.length) errs.push('檔案中沒有資料列');
    setRows(out); setErrors(errs);
  };
  const doImport = async () => {
    setBusy(true);
    try { const r = await api.costs.importRecords(rows); toast(`已匯入 ${r.count} 筆費用`); onDone(); } catch (e) { setErrors([e.message]); } finally { setBusy(false); }
  };
  const template = () => {
    const url = URL.createObjectURL(new Blob([TEMPLATE], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = '平台費用匯入範本.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  return (
    <AppDialog open={open} title="匯入費用（CSV）" onClose={onClose} maxWidth="sm"
      actions={<><Button color="inherit" onClick={onClose}>取消</Button><Button variant="contained" disabled={!rows?.length || errors.length > 0 || busy} onClick={doImport}>{busy ? '匯入中…' : `匯入${rows?.length ? ` ${rows.length} 筆` : ''}`}</Button></>}>
      <Stack gap={2} pt={0.5}>
        <Typography fontSize={13}>適合匯入各服務後台下載的帳單或用量報表。欄位：<Box component="code" sx={{ fontSize: 12 }}>{COLUMNS.join(', ')}</Box>；狀態填 actual（實際）或 estimated（估算）。</Typography>
        <Box><Button size="small" onClick={template}>下載範本</Button></Box>
        <FileDropzone accept=".csv,text/csv" onFile={parse} minHeight={120} compact title="拖曳 CSV 到這裡，或點擊選擇檔案" hint="UTF-8 或 Big5 編碼皆可" />
        {errors.length > 0 && <Alert severity="error"><Typography fontSize={13} fontWeight={600}>有 {errors.length} 個問題，請修正後重新選擇檔案</Typography>{errors.slice(0, 6).map((e) => <Typography key={e} fontSize={12.5}>{e}</Typography>)}{errors.length > 6 && <Typography fontSize={12.5}>…</Typography>}</Alert>}
        {rows?.length > 0 && !errors.length && (
          <Alert severity="success">檢查通過，共 {rows.length} 筆（實際 {rows.filter((r) => r.status === 'actual').length} 筆、估算 {rows.filter((r) => r.status === 'estimated').length} 筆）。</Alert>
        )}
        {rows?.length > 0 && (
          <Stack direction="row" gap={0.75} flexWrap="wrap">{[...new Set(rows.map((r) => r.serviceId))].map((id) => <Chip key={id} size="small" label={services.find((s) => s.id === id)?.name || id} />)}</Stack>
        )}
      </Stack>
    </AppDialog>
  );
}

// ── Higgsfield 連線測試（AI 圖像工作室串接前驗證）──────────────
// 以登入者的工作階段呼叫 Edge Function image-studio（action: verify）：驗證 HF_API_KEY_SECRET 是否可讀取、憑證是否有效，並用官方 Estimate API 預估一張圖的費用
// 不生成圖片、不產生生成費用；金鑰只在伺服器端使用，畫面與回應都不含金鑰
export function HiggsfieldTestDialog({ open, api, onClose }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { ok, data } | { ok: false, message, code, status }
  useEffect(() => { if (open) setResult(null); }, [open]);
  const run = async () => {
    setBusy(true); setResult(null);
    try { setResult({ ok: true, data: await api.imageStudio.verify() }); }
    catch (e) { setResult({ ok: false, message: e.message, code: e.code || e.details?.code || '', status: e.status || 0 }); }
    finally { setBusy(false); }
  };
  const d = result?.ok ? result.data : null;
  return (
    <AppDialog open={open} title="Higgsfield 連線測試" onClose={onClose} maxWidth="sm"
      actions={<><Button color="inherit" onClick={onClose}>關閉</Button><Button variant="contained" onClick={run} disabled={busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>{busy ? '驗證中…' : '開始驗證'}</Button></>}>
      <Stack gap={2} pt={0.5}>
        <Typography fontSize={13}>檢查伺服器端的 Higgsfield 金鑰是否可用，並以官方費用預估功能估算一張圖的價格。不會生成圖片，也不會產生生成費用。</Typography>
        {result && (
          <Box data-testid="hf-verify-result">
            {d ? (
              <Alert severity="success">
                <Typography fontSize={14} fontWeight={600}>憑證有效{d.preview ? '（預覽模式示範結果）' : ''}</Typography>
                <Typography fontSize={13} mt={0.5}>費用預估：{d.estimate?.usd != null ? `US$${d.estimate.usd}` : '未回傳金額'}／張</Typography>
                <Typography fontSize={12.5} color="text.secondary" mt={0.25}>模型 {d.model}・{d.input?.resolution}・{d.input?.aspect_ratio}</Typography>
              </Alert>
            ) : (
              <Alert severity="error">
                <Typography fontSize={14} fontWeight={600}>{result.message}</Typography>
                {(result.code || result.status) && <Typography fontSize={12.5} mt={0.25}>代碼：{[result.status || null, result.code || null].filter(Boolean).join('・')}</Typography>}
              </Alert>
            )}
          </Box>
        )}
      </Stack>
    </AppDialog>
  );
}
