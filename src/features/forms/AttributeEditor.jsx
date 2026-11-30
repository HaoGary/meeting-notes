// 屬性設定（屬性管理的側邊面板；第 2 輪設計器的右側面板也會共用這些區塊）
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, Divider, Drawer, FormControlLabel, IconButton, ListItemIcon, ListItemText, MenuItem, Stack, Switch, TextField, Tooltip, Typography,
} from '@mui/material';
import Close from '@mui/icons-material/Close';
import Add from '@mui/icons-material/Add';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import PlaylistAddOutlined from '@mui/icons-material/PlaylistAddOutlined';
import { AppDialog, useToast } from '../../components/common/ui';
import { DateInput, TimeInput } from '../../components/common/pickers';
import SortableList from './Sortable';
import {
  ATTRIBUTE_TYPES, CODE_HINT, CODE_RE, CURRENCIES, FIELD_TYPE, FILE_ACCEPTS, SUBTABLE_COLUMN_TYPES, TEXT_FORMATS, defaultConfig, isChoice, nextOptionValue,
} from './fieldTypes';

export const Field = ({ label, children, hint, error, htmlFor }) => (
  <Box sx={{ minWidth: 0 }}>
    {label && <Typography component={htmlFor ? 'label' : 'div'} htmlFor={htmlFor} fontSize={13} fontWeight={600} color="text.primary" sx={{ display: 'block', mb: '6px' }}>{label}</Typography>}
    {children}
    {(error || hint) && <Typography fontSize={12} color={error ? 'error.main' : 'text.disabled'} mt={0.5}>{error || hint}</Typography>}
  </Box>
);
const Grid2 = ({ children }) => <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>{children}</Box>;
export const SectionTitle = ({ children, action }) => (
  <Stack direction="row" alignItems="center" sx={{ mb: 1.5 }}>
    <Typography fontSize={14} fontWeight={700} flex={1}>{children}</Typography>{action}
  </Stack>
);

// 數字輸入：空白 = null
export function NumberField({ value, onChange, label, decimals = true, min, ...props }) {
  const [text, setText] = useState(value ?? '');
  useEffect(() => { setText((t) => (Number(t) === value && t !== '' ? t : value ?? '')); }, [value]);
  return (
    <TextField fullWidth value={text} {...props}
      onChange={(e) => {
        const re = decimals ? (min != null && min >= 0 ? /[^\d.]/g : /[^\d.-]/g) : /[^\d-]/g;
        const t = e.target.value.replace(re, '');
        setText(t);
        onChange(t === '' || t === '-' || t === '.' ? null : Number(t));
      }}
      slotProps={{ ...props.slotProps, htmlInput: { inputMode: decimals ? 'decimal' : 'numeric', 'aria-label': label, ...props.slotProps?.htmlInput } }} />
  );
}

export function TypeBadge({ type, size = 'md' }) {
  const t = FIELD_TYPE[type]; if (!t) return null;
  const Icon = t.icon;
  return (
    <Stack direction="row" alignItems="center" gap={0.75} sx={{ minWidth: 0 }}>
      <Box sx={{ width: size === 'sm' ? 22 : 26, height: size === 'sm' ? 22 : 26, borderRadius: 1, bgcolor: '#eef2ff', color: 'primary.main', display: 'grid', placeItems: 'center', flex: 'none' }}>
        <Icon sx={{ fontSize: size === 'sm' ? 15 : 17 }} />
      </Box>
      <Typography fontSize={13.5} noWrap>{t.label}</Typography>
    </Stack>
  );
}

// ── 選項 ─────────────────────────────────────
function OptionsEditor({ options, onChange, inUse = [] }) {
  const [bulk, setBulk] = useState(null);
  const items = options.map((o) => ({ ...o, id: o.value }));
  const set = (value, patch) => onChange(options.map((o) => (o.value === value ? { ...o, ...patch } : o)));
  const add = (labels) => {
    const next = [...options];
    for (const label of labels) next.push({ value: nextOptionValue(next), label, active: true });
    onChange(next);
  };
  return (
    <Box>
      <Stack gap={0.75}>
        <SortableList items={items} onReorder={(list) => onChange(list.map(({ id, ...o }) => o))}
          renderItem={(o, handle) => (
            <Stack direction="row" alignItems="center" gap={0.75} sx={{ opacity: o.active === false ? 0.6 : 1 }}>
              {handle(`拖拉排序：${o.label || '選項'}`)}
              <TextField size="small" value={o.label} onChange={(e) => set(o.value, { label: e.target.value })} sx={{ flex: 1 }}
                error={!String(o.label).trim()} slotProps={{ htmlInput: { maxLength: 60, 'aria-label': `選項名稱 ${o.value}` } }} />
              <Tooltip title={`選項值「${o.value}」：資料儲存的是選項值，修改名稱不影響既有資料`}>
                <Chip size="small" label={o.value} sx={{ height: 22, fontSize: 11.5, color: 'text.disabled', bgcolor: '#f3f4f6', flex: 'none', display: { xs: 'none', sm: 'flex' } }} />
              </Tooltip>
              <Tooltip title={o.active === false ? '已停用：新資料不能再選，既有資料保留' : '啟用中'}>
                <Switch size="small" checked={o.active !== false} onChange={(e) => set(o.value, { active: e.target.checked })} slotProps={{ input: { 'aria-label': `啟用選項 ${o.label}` } }} />
              </Tooltip>
              <Tooltip title={inUse.includes(o.value) ? '已有資料使用，不能刪除，可改為停用' : '刪除選項'}>
                <span><IconButton size="small" disabled={inUse.includes(o.value)} onClick={() => onChange(options.filter((x) => x.value !== o.value))} aria-label={`刪除選項 ${o.label}`}><DeleteOutline fontSize="small" /></IconButton></span>
              </Tooltip>
            </Stack>
          )} />
      </Stack>
      <Stack direction="row" gap={1} mt={1.25}>
        <Button size="small" startIcon={<Add />} onClick={() => add([`選項 ${options.length + 1}`])}>新增選項</Button>
        <Button size="small" color="inherit" sx={{ color: 'text.secondary' }} startIcon={<PlaylistAddOutlined />} onClick={() => setBulk('')}>批次新增</Button>
      </Stack>
      <AppDialog open={bulk != null} title="批次新增選項" onClose={() => setBulk(null)}
        actions={<><Button color="inherit" onClick={() => setBulk(null)}>取消</Button>
          <Button variant="contained" onClick={() => {
            const have = new Set(options.map((o) => o.label.trim()));
            const labels = [...new Set((bulk || '').split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !have.has(x)))];
            add(labels); setBulk(null);
          }}>加入</Button></>}>
        <Typography fontSize={13} color="text.secondary" mb={1}>每行一個選項，重複的名稱會略過。</Typography>
        <TextField multiline minRows={6} fullWidth value={bulk || ''} onChange={(e) => setBulk(e.target.value)} placeholder={'台北\n台中\n高雄'} slotProps={{ htmlInput: { 'aria-label': '批次選項' } }} />
      </AppDialog>
    </Box>
  );
}

// ── 預設值 ───────────────────────────────────
export function DefaultValueInput({ type, config, value, onChange }) {
  const v = config.validation || {};
  if (type === 'text') return <TextField fullWidth value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} placeholder="不設定" slotProps={{ htmlInput: { maxLength: v.maxLength || 200, 'aria-label': '預設值' } }} />;
  if (type === 'textarea') return <TextField fullWidth multiline minRows={2} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} placeholder="不設定" slotProps={{ htmlInput: { maxLength: v.maxLength || 2000, 'aria-label': '預設值' } }} />;
  if (type === 'number' || type === 'currency') return <NumberField value={value} onChange={onChange} label="預設值" placeholder="不設定" decimals={(v.decimals ?? 0) > 0} />;
  if (type === 'date') {
    const mode = value == null ? '' : value === 'today' ? 'today' : 'fixed';
    return (
      <Stack direction="row" gap={1}>
        <TextField select value={mode} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value === 'today' ? 'today' : new Date().toISOString().slice(0, 10))}
          sx={{ width: mode === 'fixed' ? 120 : '100%', flex: 'none' }} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '預設日期' } } }}>
          <MenuItem value="">不設定</MenuItem><MenuItem value="today">填寫當天</MenuItem><MenuItem value="fixed">指定日期</MenuItem>
        </TextField>
        {mode === 'fixed' && <Box flex={1}><DateInput value={value} onChange={onChange} width="100%" /></Box>}
      </Stack>
    );
  }
  if (type === 'time') return (
    <Stack direction="row" gap={1} alignItems="center">
      <TimeInput value={value || ''} onChange={(t) => onChange(t || null)} width={140} />
      {value && <Button size="small" color="inherit" onClick={() => onChange(null)}>清除</Button>}
    </Stack>
  );
  if (isChoice(type)) {
    const opts = (config.options || []).filter((o) => o.active !== false);
    const multi = type === 'checkbox';
    const val = multi ? (Array.isArray(value) ? value : []) : value ?? '';
    return (
      <TextField select fullWidth value={val} onChange={(e) => onChange(multi ? e.target.value : e.target.value || null)}
        slotProps={{ select: { multiple: multi, displayEmpty: true, renderValue: (x) => (multi ? (x.length ? x.map((k) => opts.find((o) => o.value === k)?.label).filter(Boolean).join('、') : '不設定') : (opts.find((o) => o.value === x)?.label || '不設定')), SelectDisplayProps: { 'aria-label': '預設值' } } }}>
        {!multi && <MenuItem value="">不設定</MenuItem>}
        {opts.map((o) => <MenuItem key={o.value} value={o.value}>{multi && <Checkbox size="small" checked={val.includes(o.value)} sx={{ p: 0, mr: 1 }} />}{o.label}</MenuItem>)}
      </TextField>
    );
  }
  return <Typography fontSize={13} color="text.disabled">此類型不需要預設值</Typography>;
}

// ── 驗證規則 ─────────────────────────────────
export function ValidationEditor({ type, validation: v = {}, onChange }) {
  const set = (patch) => onChange({ ...v, ...patch });
  const num = (key, label, extra = {}) => <Field label={label}><NumberField value={v[key] ?? null} onChange={(x) => set({ [key]: x })} label={label} placeholder="不限" {...extra} /></Field>;
  if (type === 'text' || type === 'textarea') return (
    <Stack gap={2}>
      {type === 'text' && (
        <Field label="格式">
          <TextField select fullWidth value={v.format || ''} onChange={(e) => set({ format: e.target.value || undefined })} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '格式' } } }}>
            {TEXT_FORMATS.map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
        </Field>
      )}
      {v.format === 'pattern' && (
        <Grid2>
          <Field label="規則（正規表示式）" hint="例如 ^\d{8}$"><TextField fullWidth value={v.pattern || ''} onChange={(e) => set({ pattern: e.target.value })} slotProps={{ htmlInput: { 'aria-label': '正規表示式', spellCheck: false, style: { fontFamily: 'ui-monospace, monospace' } } }} /></Field>
          <Field label="不符合時的提示"><TextField fullWidth value={v.patternMessage || ''} onChange={(e) => set({ patternMessage: e.target.value })} placeholder="格式不正確" slotProps={{ htmlInput: { maxLength: 60, 'aria-label': '不符合時的提示' } }} /></Field>
        </Grid2>
      )}
      <Grid2>{num('minLength', '最少字數', { decimals: false, min: 0 })}{num('maxLength', '最多字數', { decimals: false, min: 0 })}</Grid2>
    </Stack>
  );
  if (type === 'number' || type === 'currency') return (
    <Stack gap={2}>
      <Grid2>
        {type === 'currency' && (
          <Field label="幣別">
            <TextField select fullWidth value={v.currency || 'TWD'} onChange={(e) => set({ currency: e.target.value })} slotProps={{ select: { SelectDisplayProps: { 'aria-label': '幣別' } } }}>
              {CURRENCIES.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
            </TextField>
          </Field>
        )}
        <Field label="小數位數">
          <TextField select fullWidth value={v.decimals ?? 0} onChange={(e) => set({ decimals: Number(e.target.value) })} slotProps={{ select: { SelectDisplayProps: { 'aria-label': '小數位數' } } }}>
            {[0, 1, 2, 3, 4].map((d) => <MenuItem key={d} value={d}>{d ? `${d} 位` : '整數'}</MenuItem>)}
          </TextField>
        </Field>
      </Grid2>
      <Grid2>{num('min', '最小值')}{num('max', '最大值')}</Grid2>
    </Stack>
  );
  if (type === 'date') return (
    <Stack>
      <FormControlLabel control={<Checkbox size="small" checked={!!v.noPast} onChange={(e) => set({ noPast: e.target.checked || undefined, noFuture: undefined })} />} label={<Typography fontSize={14}>不可早於填寫當天</Typography>} />
      <FormControlLabel control={<Checkbox size="small" checked={!!v.noFuture} onChange={(e) => set({ noFuture: e.target.checked || undefined, noPast: undefined })} />} label={<Typography fontSize={14}>不可晚於填寫當天</Typography>} />
    </Stack>
  );
  if (type === 'time') return (
    <Grid2>
      <Field label="最早時間"><TimeInput value={v.minTime || ''} onChange={(t) => set({ minTime: t || undefined })} width="100%" /></Field>
      <Field label="最晚時間"><TimeInput value={v.maxTime || ''} onChange={(t) => set({ maxTime: t || undefined })} width="100%" /></Field>
    </Grid2>
  );
  if (type === 'checkbox') return <Grid2>{num('minSelect', '最少選幾項', { decimals: false, min: 0 })}{num('maxSelect', '最多選幾項', { decimals: false, min: 0 })}</Grid2>;
  if (type === 'file' || type === 'image') return (
    <Stack gap={2}>
      <Grid2>{num('maxFiles', '最多檔案數', { decimals: false, min: 0 })}{num('maxSizeMB', '單檔上限（MB）', { min: 0 })}</Grid2>
      {type === 'file' && (
        <Field label="允許的檔案類型">
          <TextField select fullWidth value={v.accept || ''} onChange={(e) => set({ accept: e.target.value })} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '允許的檔案類型' } } }}>
            {FILE_ACCEPTS.map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
          </TextField>
        </Field>
      )}
      {type === 'image' && <Typography fontSize={12.5} color="text.disabled">接受 JPG、PNG、WEBP、GIF。</Typography>}
    </Stack>
  );
  if (type === 'subtable') return <Grid2>{num('minRows', '最少列數', { decimals: false, min: 0 })}{num('maxRows', '最多列數', { decimals: false, min: 0 })}</Grid2>;
  return <Typography fontSize={13} color="text.disabled">此類型沒有額外的驗證規則</Typography>;
}

// ── 子表格欄位 ───────────────────────────────
function ColumnsEditor({ columns, onChange, attributes, selfId }) {
  const byId = Object.fromEntries(attributes.map((a) => [a.id, a]));
  const used = new Set(columns.map((c) => c.attributeId));
  const candidates = attributes.filter((a) => a.id !== selfId && SUBTABLE_COLUMN_TYPES.includes(a.type) && a.status === 'active' && !used.has(a.id));
  return (
    <Box>
      {!columns.length && <Typography fontSize={13} color="text.disabled" mb={1}>從屬性庫選擇子表格要包含的欄位。</Typography>}
      <Stack gap={0.5}>
        <SortableList items={columns.map((c) => ({ ...c, id: c.attributeId }))} onReorder={(l) => onChange(l.map(({ id, ...c }) => c))}
          renderItem={(c, handle) => (
            <Stack direction="row" alignItems="center" gap={1} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, pr: 0.5, py: 0.25, bgcolor: 'background.paper' }}>
              {handle(`拖拉排序：${byId[c.attributeId]?.name || ''}`)}
              <Box flex={1} minWidth={0}>
                <Typography fontSize={14} fontWeight={500} noWrap>{byId[c.attributeId]?.name || '（已刪除的屬性）'}</Typography>
                <Typography fontSize={11.5} color="text.disabled" noWrap>{byId[c.attributeId]?.code}・{FIELD_TYPE[byId[c.attributeId]?.type]?.label}</Typography>
              </Box>
              <IconButton size="small" onClick={() => onChange(columns.filter((x) => x.attributeId !== c.attributeId))} aria-label={`移除欄位 ${byId[c.attributeId]?.name}`}><Close fontSize="small" /></IconButton>
            </Stack>
          )} />
      </Stack>
      <TextField select fullWidth value="" onChange={(e) => onChange([...columns, { attributeId: e.target.value }])} sx={{ mt: 1.25 }} disabled={!candidates.length}
        slotProps={{ select: { displayEmpty: true, renderValue: () => (candidates.length ? '＋ 加入欄位' : '沒有可加入的屬性'), SelectDisplayProps: { 'aria-label': '加入子表格欄位' }, MenuProps: { slotProps: { paper: { sx: { maxHeight: 320 } } } } } }}>
        {candidates.map((a) => {
          const Icon = FIELD_TYPE[a.type].icon;
          return <MenuItem key={a.id} value={a.id}><ListItemIcon><Icon fontSize="small" /></ListItemIcon><ListItemText primary={a.name} secondary={a.code} slotProps={{ secondary: { fontSize: 12 } }} /></MenuItem>;
        })}
      </TextField>
      <Typography fontSize={12} color="text.disabled" mt={0.75}>子表格欄位可使用：文字、數字、金額、日期、時間、單選、多選、下拉選單。</Typography>
    </Box>
  );
}

// ── 屬性設定 ─────────────────────────────────
export const blankAttribute = (type = 'text') => ({ id: null, name: '', code: '', type, description: '', config: defaultConfig(type) });
export const editableAttribute = (a) => JSON.parse(JSON.stringify({ id: a.id, name: a.name, code: a.code, type: a.type, description: a.description || '', config: a.config }));
// 本機檢查（後端會再驗證一次）
export const localAttributeErrors = (v) => ({
  name: !v.name.trim() ? '請輸入屬性名稱' : '',
  code: !CODE_RE.test(v.code) ? (v.code ? CODE_HINT : '請輸入屬性代碼') : '',
});

// 屬性設定欄位（屬性管理側邊面板與設計器右側面板共用）
// value / onChange：編輯中的屬性；usage：使用情形；error：後端回傳的錯誤 { message, field, options }
export function AttributeFields({ value: v, onChange, usage, attributes, error, touched, compact, showUsage = true }) {
  const set = (patch) => onChange({ ...v, ...patch });
  const setCfg = (patch) => onChange({ ...v, config: { ...v.config, ...patch } });
  const typeLocked = !!usage?.recordCount;
  const changeType = (type) => {
    // 切換類型：保留共通設定，其餘改為新類型的預設值；選項類型互換時保留選項
    const d = defaultConfig(type);
    const keepOptions = isChoice(type) && isChoice(v.type);
    onChange({ ...v, type, config: { ...d, placeholder: v.config.placeholder, required: v.config.required, ...(keepOptions ? { options: v.config.options } : {}), default: type === 'checkbox' ? [] : null } });
  };
  const local = touched ? localAttributeErrors(v) : {};
  const codeError = local.code || (error?.field === 'code' ? error.message : '');
  const nameError = local.name || (error?.field === 'name' ? error.message : '');
  const placeholderTypes = ['text', 'textarea', 'number', 'currency', 'select'];
  const formNames = usage?.forms?.map((f) => f.name) || [];
  const Pair = compact ? Stack : Grid2;
  const pairProps = compact ? { gap: 2 } : {};
  return (
    <Stack gap={2.5}>
      {error && !['code', 'name'].includes(error.field) && !(error.field === 'options' && error.options?.length) && <Alert severity="error">{error.message}</Alert>}
      {showUsage && v.id && (formNames.length > 0 || usage?.subtables?.length > 0) && (
        <Alert severity="info" sx={{ '& .MuiAlert-message': { fontSize: 13 } }}>
          {formNames.length > 0 && <>被 {formNames.length} 張表單使用：{formNames.join('、')}。</>}
          {usage.subtables.length > 0 && <>是子表格「{usage.subtables.map((s) => s.name).join('、')}」的欄位。</>}
          名稱、選項與驗證規則的修改會套用到所有使用的地方。
        </Alert>
      )}
      <Box>
        <SectionTitle>基本設定</SectionTitle>
        <Stack gap={2}>
          <Field label="欄位類型" hint={typeLocked ? `已有 ${usage.recordCount} 筆資料使用，類型已鎖定` : null}>
            <TextField select fullWidth value={v.type} onChange={(e) => changeType(e.target.value)} disabled={typeLocked}
              slotProps={{ select: { SelectDisplayProps: { 'aria-label': '欄位類型' }, renderValue: (x) => <TypeBadge type={x} size="sm" />, MenuProps: { slotProps: { paper: { sx: { maxHeight: 360 } } } } } }}>
              {ATTRIBUTE_TYPES.map((x) => { const Icon = x.icon; return <MenuItem key={x.type} value={x.type}><ListItemIcon><Icon fontSize="small" /></ListItemIcon>{x.label}</MenuItem>; })}
            </TextField>
          </Field>
          <Pair {...pairProps}>
            <Field label="屬性名稱" htmlFor={compact ? 'insp-attr-name' : 'attr-name'} error={nameError}>
              <TextField fullWidth id={compact ? 'insp-attr-name' : 'attr-name'} value={v.name} onChange={(e) => set({ name: e.target.value })} error={!!nameError} placeholder="例如：聯絡電話" slotProps={{ htmlInput: { maxLength: 40 } }} />
            </Field>
            <Field label="屬性代碼" htmlFor={compact ? 'insp-attr-code' : 'attr-code'} error={codeError} hint={codeError ? null : 'API、匯出使用；資料以屬性 ID 儲存，改代碼不影響資料'}>
              <TextField fullWidth id={compact ? 'insp-attr-code' : 'attr-code'} value={v.code} onChange={(e) => set({ code: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })} error={!!codeError} placeholder="contact_phone"
                slotProps={{ htmlInput: { maxLength: 40, spellCheck: false, style: { fontFamily: 'ui-monospace, SFMono-Regular, monospace', fontSize: 14 } } }} />
            </Field>
          </Pair>
          {!compact && (
            <Field label="說明（只在後台顯示）">
              <TextField fullWidth value={v.description} onChange={(e) => set({ description: e.target.value })} placeholder="選填，例如這個欄位的用途" slotProps={{ htmlInput: { maxLength: 200, 'aria-label': '說明' } }} />
            </Field>
          )}
        </Stack>
      </Box>

      <Divider />
      <Box>
        <SectionTitle>{compact ? '預設填寫設定' : '填寫設定'}</SectionTitle>
        <Stack gap={2}>
          {placeholderTypes.includes(v.type) && (
            <Field label="提示文字">
              <TextField fullWidth value={v.config.placeholder || ''} onChange={(e) => setCfg({ placeholder: e.target.value })} placeholder={v.type === 'select' ? '請選擇' : '例如：請輸入…'} slotProps={{ htmlInput: { maxLength: 80, 'aria-label': '屬性提示文字' } }} />
            </Field>
          )}
          {v.type !== 'subtable' && v.type !== 'file' && v.type !== 'image' && (
            <Field label="預設值"><DefaultValueInput type={v.type} config={v.config} value={v.config.default} onChange={(d) => setCfg({ default: d })} /></Field>
          )}
          <FormControlLabel sx={{ ml: -0.5 }} control={<Switch size="small" checked={!!v.config.required} onChange={(e) => setCfg({ required: e.target.checked })} />}
            label={<Box><Typography fontSize={14}>預設為必填</Typography><Typography fontSize={12} color="text.disabled">個別表單可以覆寫</Typography></Box>} />
        </Stack>
      </Box>

      {isChoice(v.type) && (<>
        <Divider />
        <Box>
          <SectionTitle>選項</SectionTitle>
          {error?.field === 'options' && error.options?.length > 0 && <Alert severity="warning" sx={{ mb: 1.5 }}>{error.message}</Alert>}
          <OptionsEditor options={v.config.options || []} onChange={(options) => setCfg({ options, default: v.type === 'checkbox' ? (v.config.default || []).filter((d) => options.some((o) => o.value === d)) : options.some((o) => o.value === v.config.default) ? v.config.default : null })}
            inUse={error?.options || []} />
        </Box>
      </>)}

      {v.type === 'subtable' && (<>
        <Divider />
        <Box>
          <SectionTitle>子表格欄位</SectionTitle>
          <ColumnsEditor columns={v.config.columns || []} onChange={(columns) => setCfg({ columns })} attributes={attributes} selfId={v.id} />
        </Box>
      </>)}

      <Divider />
      <Box>
        <SectionTitle>驗證規則</SectionTitle>
        <ValidationEditor type={v.type} validation={v.config.validation} onChange={(validation) => setCfg({ validation })} />
      </Box>
    </Stack>
  );
}

// ── 側邊面板：新增／編輯屬性 ──────────────────
export default function AttributeEditor({ open, attribute, attributes, api, onClose, onSaved }) {
  const toast = useToast();
  const [v, setV] = useState(blankAttribute());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!open) return;
    setError(null); setTouched(false);
    setV(attribute ? editableAttribute(attribute) : blankAttribute());
  }, [open, attribute]);
  const save = async () => {
    setTouched(true); setError(null);
    const local = localAttributeErrors(v);
    if (local.name || local.code) return;
    setBusy(true);
    try {
      const saved = await api.forms.attributes.save(v);
      toast(attribute ? `已更新「${saved.name}」` : `已新增屬性「${saved.name}」`);
      onSaved(saved);
    } catch (e) { setError({ message: e.message, field: e.data?.field, options: e.data?.options || [] }); } finally { setBusy(false); }
  };
  return (
    <Drawer anchor="right" open={open} onClose={onClose} sx={{ zIndex: (t) => t.zIndex.modal }} slotProps={{ paper: { role: 'dialog', 'aria-label': '屬性設定', sx: { width: { xs: '100%', sm: 520 }, display: 'flex', flexDirection: 'column' } } }}>
      <Stack direction="row" alignItems="center" sx={{ px: 2.5, py: 1.75, borderBottom: 1, borderColor: 'divider' }}>
        <Typography variant="h6" fontSize={18} fontWeight={700} flex={1}>{attribute ? '編輯屬性' : '新增屬性'}</Typography>
        <IconButton onClick={onClose} aria-label="關閉"><Close /></IconButton>
      </Stack>
      <Box sx={{ flex: 1, overflow: 'auto', px: 2.5, py: 2 }}>
        <AttributeFields value={v} onChange={setV} usage={attribute?.usage} attributes={attributes} error={error} touched={touched} />
      </Box>
      <Stack direction="row" gap={1} justifyContent="flex-end" sx={{ px: 2.5, py: 1.5, borderTop: 1, borderColor: 'divider' }}>
        <Typography fontSize={12.5} color="text.disabled" sx={{ mr: 'auto', alignSelf: 'center' }}>{FIELD_TYPE[v.type]?.label}</Typography>
        <Button color="inherit" onClick={onClose}>取消</Button>
        <Button variant="contained" onClick={save} disabled={busy}>{busy ? '儲存中…' : '儲存'}</Button>
      </Stack>
    </Drawer>
  );
}
