// 像素圖修復參數面板：基本參數直接顯示，進階參數收在「進階設定」（只負責編輯參數，不含運算）。
import { useEffect, useState } from 'react';
import {
  Box, Collapse, Divider, MenuItem, Select, Slider, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import ExpandMore from '@mui/icons-material/ExpandMore';

export const REDUCE_LABELS = [
  ['mode', '眾數', '格內出現最多的顏色，最接近手繪像素圖（預設）'],
  ['median', '中位數', '各通道取中位數，雜訊多時較穩定'],
  ['mean', '平均', '保留原本色調，邊緣會稍微柔和'],
  ['center', '中心', '只取格子中央一半見方，適合邊緣抗鋸齒嚴重的圖'],
];
export const PALETTES = [0, 8, 16, 24, 32, 48, 64, 128, 256];
export const SCALES = [1, 2, 3, 4, 6, 8, 10, 12, 16, 20, 24, 32, 48, 64];

function Section({ title, children, last }) {
  return (
    <>
      <Box sx={{ px: 2, py: 1.75 }}>
        {title && <Typography fontSize={12} fontWeight={600} color="text.disabled" mb={1}>{title}</Typography>}
        {children}
      </Box>
      {!last && <Divider />}
    </>
  );
}

const Label = ({ id, children, hint }) => (
  <Stack direction="row" alignItems="center" gap={0.5}>
    <Typography id={id} fontSize={13.5} fontWeight={500}>{children}</Typography>
    {hint && <Tooltip title={hint}><InfoOutlined sx={{ fontSize: 15, color: 'text.disabled' }} /></Tooltip>}
  </Stack>
);

// 數字輸入：按 Enter 或離開欄位才套用（避免每打一個字就重算）
function NumberField({ label, value, min, max, onCommit, disabled, placeholder, decimals = 0 }) {
  const [v, setV] = useState(value ?? '');
  useEffect(() => setV(value ?? ''), [value]);
  const commit = () => {
    const f = 10 ** decimals; const n = Math.round(Number(v) * f) / f;
    if (v === '' || !Number.isFinite(n)) { setV(value ?? ''); return; }
    const c = Math.min(max, Math.max(min, n));
    setV(c);
    if (c !== value) onCommit(c);
  };
  return (
    <TextField size="small" type="number" label={label} value={v} disabled={disabled} placeholder={placeholder}
      onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()}
      slotProps={{ htmlInput: { min, max, step: decimals ? 1 / 10 ** decimals : 1, inputMode: decimals ? 'decimal' : 'numeric' } }} sx={{ '& input': { fontSize: 13.5 } }} fullWidth />
  );
}

export default function PixelParamsPanel({ params, onChange, image, result, maxScale }) {
  const set = (patch) => onChange({ ...params, ...patch });
  const [advanced, setAdvanced] = useState(false);
  const [merge, setMerge] = useState(params.merge);
  useEffect(() => setMerge(params.merge), [params.merge]);
  const manual = params.blockSize > 0;
  const minSide = image ? Math.min(image.width, image.height) : 512;
  const suggest = result?.used?.s || result?.detect?.blockSize || 8;

  return (
    <Box>
      <Section title="像素區塊">
        <ToggleButtonGroup fullWidth size="small" exclusive value={manual ? 'manual' : 'auto'} aria-label="區塊大小設定方式" role="radiogroup"
          onChange={(_, v) => v && set(v === 'auto' ? { blockSize: 0, offsetX: -1, offsetY: -1 } : { blockSize: Math.min(suggest, minSide) })}>
          <ToggleButton value="auto" role="radio" aria-checked={!manual} sx={{ fontSize: 13, py: 0.6 }}>自動偵測</ToggleButton>
          <ToggleButton value="manual" role="radio" aria-checked={manual} sx={{ fontSize: 13, py: 0.6 }}>手動</ToggleButton>
        </ToggleButtonGroup>
        {manual && (
          <Box mt={1.5}>
            <NumberField label="區塊大小（px）" value={params.blockSize} min={1} max={Math.min(512, minSide)} decimals={2} onCommit={(v) => set({ blockSize: v })} />
            <Typography fontSize={12} color="text.disabled" mt={0.75}>可輸入小數（例如 7.5），用於非整數倍縮放的圖。</Typography>
          </Box>
        )}
      </Section>

      <Section title="取樣方式">
        <ToggleButtonGroup fullWidth size="small" exclusive value={params.reduce} onChange={(_, v) => v && set({ reduce: v })} aria-label="取樣方式" role="radiogroup"
          sx={{ '& .MuiToggleButton-root': { fontSize: 13, py: 0.6, px: 0.5 } }}>
          {REDUCE_LABELS.map(([k, label, hint]) => (
            <Tooltip key={k} title={hint} describeChild><ToggleButton value={k} role="radio" aria-checked={params.reduce === k}>{label}</ToggleButton></Tooltip>
          ))}
        </ToggleButtonGroup>
        <Typography fontSize={12} color="text.disabled" mt={0.75}>{REDUCE_LABELS.find((x) => x[0] === params.reduce)?.[2]}</Typography>
      </Section>

      <Section title="色彩">
        <Box mb={1.5}>
          <Stack direction="row" alignItems="center">
            <Label id="pf-merge" hint="色差（0–255）不超過此值的顏色合併為一色，用來消除 AI 雜訊造成的相近色。0 為關閉。">色彩合併強度</Label>
            <Box flex={1} />
            <Typography fontSize={13} color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{merge === 0 ? '關閉' : merge}</Typography>
          </Stack>
          <Slider size="small" value={merge} min={0} max={32} step={1} onChange={(_, x) => setMerge(x)}
            onChangeCommitted={(_, x) => x !== params.merge && set({ merge: x })} slotProps={{ input: { 'aria-labelledby': 'pf-merge' } }} sx={{ py: 1.25 }} />
        </Box>
        <Stack direction="row" alignItems="center" gap={1}>
          <Box flex={1}><Label id="pf-palette" hint="限制輸出的顏色數（median cut）。像素圖常用 32～64 色，低於 16 色會明顯失去細節。">色盤數量</Label></Box>
          <Select size="small" value={params.palette} onChange={(e) => set({ palette: e.target.value })} inputProps={{ 'aria-labelledby': 'pf-palette' }}
            SelectDisplayProps={{ 'aria-label': '色盤數量', role: 'combobox' }} sx={{ minWidth: 104, fontSize: 13, '& .MuiSelect-select': { py: 0.6 } }}>
            {PALETTES.map((n) => <MenuItem key={n} value={n} sx={{ fontSize: 13 }}>{n ? `${n} 色` : '不限制'}</MenuItem>)}
          </Select>
        </Stack>
      </Section>

      <Section title="輸出" last={!advanced}>
        <Stack direction="row" alignItems="center" gap={1}>
          <Box flex={1}><Label id="pf-scale" hint="以最近鄰插值放大，邊緣保持銳利不模糊。1× 為每格一個像素。">放大倍數</Label></Box>
          <Select size="small" value={Math.min(params.scale, maxScale)} onChange={(e) => set({ scale: e.target.value })}
            SelectDisplayProps={{ 'aria-label': '放大倍數', role: 'combobox' }} sx={{ minWidth: 104, fontSize: 13, '& .MuiSelect-select': { py: 0.6 } }}>
            {SCALES.filter((k) => k <= maxScale).map((k) => <MenuItem key={k} value={k} sx={{ fontSize: 13 }}>{k}×</MenuItem>)}
          </Select>
        </Stack>
      </Section>

      <Box component="button" type="button" onClick={() => setAdvanced((x) => !x)} aria-expanded={advanced}
        sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', display: 'flex', alignItems: 'center', px: 2, py: 1.25, cursor: 'pointer', borderTop: 1, borderColor: 'divider',
          fontSize: 13.5, fontWeight: 600, color: 'text.secondary', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
        進階設定
        <Box flex={1} />
        <ExpandMore sx={{ fontSize: 18, transform: advanced ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
      </Box>
      <Collapse in={advanced} unmountOnExit>
        <Section title="網格偏移" >
          <Stack direction="row" gap={1}>
            <NumberField label="X" value={params.offsetX < 0 ? '' : params.offsetX} placeholder="自動" min={0} max={511} disabled={!manual} onCommit={(v) => set({ offsetX: v })} />
            <NumberField label="Y" value={params.offsetY < 0 ? '' : params.offsetY} placeholder="自動" min={0} max={511} disabled={!manual} onCommit={(v) => set({ offsetY: v })} />
          </Stack>
          <Typography fontSize={12} color="text.disabled" mt={0.75}>
            {manual ? '第一個格子的起點。留空由區塊邊界自動計算；按「自動」恢復。' : '自動偵測時一併計算；改為手動區塊大小後可以調整。'}
          </Typography>
          {manual && (params.offsetX >= 0 || params.offsetY >= 0) && (
            <Box component="button" type="button" onClick={() => set({ offsetX: -1, offsetY: -1 })}
              sx={{ all: 'unset', mt: 0.5, fontSize: 12.5, color: 'primary.main', cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}>自動</Box>
          )}
        </Section>
        <Section title="偵測範圍" last>
          <Stack direction="row" gap={1}>
            <NumberField label="最小（px）" value={params.minS} min={2} max={params.maxS} onCommit={(v) => set({ minS: v })} />
            <NumberField label="最大（px）" value={params.maxS} min={params.minS} max={512} onCommit={(v) => set({ maxS: v })} />
          </Stack>
          <Typography fontSize={12} color="text.disabled" mt={0.75}>只在這個範圍內找區塊大小；範圍越小越快。</Typography>
          {result?.detect?.top?.length > 0 && (
            <Box mt={1.25}>
              <Typography fontSize={12} color="text.disabled" mb={0.5}>偵測候選（突出度）</Typography>
              <Stack direction="row" flexWrap="wrap" gap={0.75} data-testid="pixelfix-candidates">
                {result.detect.top.map((t) => (
                  <Box key={t.s} component="button" type="button" onClick={() => set({ blockSize: t.s, offsetX: t.ox, offsetY: t.oy })}
                    title={`使用 ${t.s} px，偏移 (${t.ox}, ${t.oy})`}
                    sx={{ border: 1, borderColor: 'divider', borderRadius: 1, bgcolor: 'background.paper', px: 0.75, py: 0.25, fontSize: 12.5, cursor: 'pointer', fontVariantNumeric: 'tabular-nums',
                      color: 'text.secondary', '&:hover': { borderColor: 'primary.main', color: 'primary.main' } }}>
                    {t.s} px · {t.prominence.toFixed(2)}
                  </Box>
                ))}
              </Stack>
            </Box>
          )}
        </Section>
      </Collapse>
    </Box>
  );
}
