// 轉檔參數：依類別與「來源 → 目標」只顯示用得到的欄位
import { Box, FormControlLabel, InputAdornment, MenuItem, Slider, Stack, Switch, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import LinkIcon from '@mui/icons-material/LinkOutlined';
import LinkOffIcon from '@mui/icons-material/LinkOffOutlined';

export const DEFAULT_PARAMS = {
  document: { pageSize: 'A4', orientation: 'auto', margin: 'normal', fontSize: 11, encoding: 'auto', delimiter: 'auto', header: true, sheet: 0, bom: true, outDelimiter: 'comma', numbers: true },
  image: { sizeMode: 'original', scale: 50, width: '', height: '', keepRatio: true, quality: 85, compress: 'none', transparent: true, background: '#ffffff' },
  video: { resolution: 'original', quality: 'medium', bitrate: '', audio: 'keep' },
  audio: { quality: 'medium', bitrate: 'auto', sampleRate: 'original', channels: 'original' },
};

// 送進轉檔模組前整理參數（例如圖片尺寸模式）
export function normalizeParams(category, p) {
  if (category === 'image') {
    const out = { ...p, scale: 100, width: 0, height: 0 };
    if (p.sizeMode === 'percent') out.scale = +p.scale || 100;
    if (p.sizeMode === 'custom') { out.width = +p.width || 0; out.height = +p.height || 0; }
    return out;
  }
  if (category === 'audio') return { ...p, bitrate: p.bitrate === 'auto' ? 0 : +p.bitrate };
  if (category === 'video') return { ...p, bitrate: +p.bitrate || 0 };
  return p;
}

function Field({ label, hint, children }) {
  return (
    <Box>
      <Typography fontSize={13} fontWeight={600} mb={0.75}>{label}</Typography>
      {children}
      {hint && <Typography fontSize={12} color="text.disabled" mt={0.5}>{hint}</Typography>}
    </Box>
  );
}
function Select({ value, onChange, options, label, ...p }) {
  return (
    <TextField select fullWidth value={value} onChange={(e) => onChange(e.target.value)} slotProps={{ select: { SelectDisplayProps: { 'aria-label': label } }, htmlInput: { 'aria-label': label } }} {...p}>
      {options.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
    </TextField>
  );
}
function Toggle({ value, onChange, options, label }) {
  return (
    <ToggleButtonGroup exclusive fullWidth size="small" value={value} onChange={(_, v) => v != null && onChange(v)} aria-label={label}
      sx={{ '& .MuiToggleButton-root': { py: 0.75, fontSize: 13, textTransform: 'none' } }}>
      {options.map(([v, l]) => <ToggleButton key={v} value={v}>{l}</ToggleButton>)}
    </ToggleButtonGroup>
  );
}
const Grid = ({ children }) => <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>{children}</Box>;

// ── 文件 ─────────────────────────────────────────────
function DocumentParams({ src, target, params: p, set, info }) {
  const toPdf = target === 'pdf';
  const table = ['csv', 'xlsx'].includes(src);
  return (
    <Stack gap={2}>
      {src === 'xlsx' && info?.sheets?.length > 1 && (
        <Field label="工作表">
          <Select label="工作表" value={Math.min(+p.sheet || 0, info.sheets.length - 1)} onChange={(v) => set({ sheet: v })}
            options={info.sheets.map((s, i) => [i, `${s.name}（${s.rows.toLocaleString()} 列 × ${s.cols} 欄）`])} />
        </Field>
      )}
      {(src === 'csv' || src === 'txt') && (
        <Grid>
          <Field label="來源編碼" hint="台灣常見的 Excel 匯出 CSV 多為 Big5，自動判斷即可">
            <Select label="來源編碼" value={p.encoding} onChange={(v) => set({ encoding: v })} options={[['auto', `自動判斷${info?.encoding ? `（目前：${info.encoding === 'big5' ? 'Big5' : 'UTF-8'}）` : ''}`], ['utf-8', 'UTF-8'], ['big5', 'Big5（繁體中文）']]} />
          </Field>
          {src === 'csv' && (
            <Field label="分隔符號">
              <Select label="分隔符號" value={p.delimiter} onChange={(v) => set({ delimiter: v })} options={[['auto', '自動判斷'], ['comma', '逗號 ,'], ['semicolon', '分號 ;'], ['tab', 'Tab']]} />
            </Field>
          )}
        </Grid>
      )}
      {toPdf && (
        <Grid>
          <Field label="紙張大小"><Toggle label="紙張大小" value={p.pageSize} onChange={(v) => set({ pageSize: v })} options={[['A4', 'A4'], ['Letter', 'Letter']]} /></Field>
          <Field label="方向">
            <Toggle label="方向" value={table ? p.orientation : (p.orientation === 'auto' ? 'portrait' : p.orientation)} onChange={(v) => set({ orientation: v })}
              options={[...(table ? [['auto', '自動']] : []), ['portrait', '直式'], ['landscape', '橫式']]} />
          </Field>
          <Field label="邊界"><Toggle label="邊界" value={p.margin} onChange={(v) => set({ margin: v })} options={[['narrow', '窄'], ['normal', '一般'], ['wide', '寬']]} /></Field>
          {src === 'txt' && (
            <Field label="文字大小">
              <Select label="文字大小" value={p.fontSize} onChange={(v) => set({ fontSize: v })} options={[9, 10, 11, 12, 14, 16].map((n) => [n, `${n} pt`])} />
            </Field>
          )}
        </Grid>
      )}
      {table && (target === 'pdf' || target === 'xlsx') && (
        <FormControlLabel control={<Switch checked={p.header} onChange={(e) => set({ header: e.target.checked })} />}
          label={<Typography fontSize={14}>第一列是標題列{target === 'xlsx' ? '（粗體並凍結）' : ''}</Typography>} />
      )}
      {target === 'xlsx' && (
        <FormControlLabel control={<Switch checked={p.numbers} onChange={(e) => set({ numbers: e.target.checked })} />}
          label={<Typography fontSize={14}>數字欄位轉成數值<Typography component="span" fontSize={12} color="text.disabled">（0 開頭的編號會保留為文字）</Typography></Typography>} />
      )}
      {target === 'csv' && (
        <Grid>
          <Field label="分隔符號"><Toggle label="輸出分隔符號" value={p.outDelimiter} onChange={(v) => set({ outDelimiter: v })} options={[['comma', '逗號'], ['tab', 'Tab']]} /></Field>
          <Field label="編碼" hint="加上 BOM，用 Excel 開啟中文才不會變亂碼">
            <Toggle label="輸出編碼" value={p.bom ? 'bom' : 'plain'} onChange={(v) => set({ bom: v === 'bom' })} options={[['bom', 'UTF-8（BOM）'], ['plain', 'UTF-8']]} />
          </Field>
        </Grid>
      )}
      {!toPdf && !table && src !== 'csv' && src !== 'txt' && <Typography fontSize={13} color="text.secondary">這個轉換沒有可調整的設定。</Typography>}
    </Stack>
  );
}

// ── 圖片 ─────────────────────────────────────────────
function ImageParams({ target, params: p, set, info }) {
  const lossy = target === 'jpg' || target === 'webp';
  const canAlpha = target !== 'jpg';
  const ratio = info?.width && info?.height ? info.width / info.height : 1;
  const setW = (v) => set(p.keepRatio && v ? { width: v, height: String(Math.max(1, Math.round(v / ratio))) } : { width: v });
  const setH = (v) => set(p.keepRatio && v ? { height: v, width: String(Math.max(1, Math.round(v * ratio))) } : { height: v });
  const outSize = p.sizeMode === 'percent' && info?.width ? `${Math.round(info.width * p.scale / 100)} × ${Math.round(info.height * p.scale / 100)}` : null;
  return (
    <Stack gap={2}>
      <Field label="圖片尺寸" hint={outSize ? `輸出約 ${outSize} px` : null}>
        <Toggle label="圖片尺寸" value={p.sizeMode} onChange={(v) => set({ sizeMode: v, ...(v === 'custom' && !p.width && info?.width ? { width: String(info.width), height: String(info.height) } : {}) })}
          options={[['original', '原始'], ['percent', '比例縮放'], ['custom', '自訂寬高']]} />
        {p.sizeMode === 'percent' && (
          <Stack direction="row" alignItems="center" gap={2} mt={1.5} px={1}>
            <Slider value={+p.scale} min={5} max={200} step={5} onChange={(_, v) => set({ scale: v })} aria-label="縮放比例"
              marks={[{ value: 25 }, { value: 50 }, { value: 75 }, { value: 100 }]} />
            <Typography fontSize={14} sx={{ width: 48, textAlign: 'right', flex: 'none' }}>{p.scale}%</Typography>
          </Stack>
        )}
        {p.sizeMode === 'custom' && (
          <Stack direction="row" alignItems="center" gap={1} mt={1.5}>
            <TextField value={p.width} onChange={(e) => setW(e.target.value.replace(/\D/g, ''))} placeholder="寬" slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-label': '寬度' }, input: { endAdornment: <InputAdornment position="end">px</InputAdornment> } }} />
            <ToggleButton value="lock" size="small" selected={p.keepRatio} onChange={() => set({ keepRatio: !p.keepRatio })} aria-label="鎖定長寬比" sx={{ flex: 'none', border: 0 }}>
              {p.keepRatio ? <LinkIcon fontSize="small" /> : <LinkOffIcon fontSize="small" />}
            </ToggleButton>
            <TextField value={p.height} onChange={(e) => setH(e.target.value.replace(/\D/g, ''))} placeholder="高" slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-label': '高度' }, input: { endAdornment: <InputAdornment position="end">px</InputAdornment> } }} />
          </Stack>
        )}
      </Field>
      {lossy && (
        <Field label="圖片品質" hint="數值越低檔案越小，畫質也越差；80–90 是常用範圍">
          <Stack direction="row" alignItems="center" gap={2} px={1}>
            <Slider value={+p.quality} min={10} max={100} onChange={(_, v) => set({ quality: v })} aria-label="圖片品質" />
            <Typography fontSize={14} sx={{ width: 36, textAlign: 'right', flex: 'none' }}>{p.quality}</Typography>
          </Stack>
        </Field>
      )}
      {!lossy && (
        <Field label="圖片壓縮" hint={target === 'png' ? '減少顏色數讓 PNG 變小，照片類圖片可能出現色塊' : 'GIF 最多 256 色，顏色越少檔案越小'}>
          <Toggle label="圖片壓縮" value={p.compress} onChange={(v) => set({ compress: v })}
            options={target === 'png' ? [['none', '無損'], ['normal', '256 色'], ['strong', '64 色']] : [['none', '256 色'], ['normal', '128 色'], ['strong', '32 色']]} />
        </Field>
      )}
      <Field label="透明背景" hint={canAlpha ? null : 'JPG 不支援透明，透明區域會以底色填滿'}>
        <Stack direction="row" alignItems="center" gap={2} flexWrap="wrap">
          {canAlpha && <FormControlLabel sx={{ mr: 0 }} control={<Switch checked={p.transparent} onChange={(e) => set({ transparent: e.target.checked })} />} label={<Typography fontSize={14}>保留透明</Typography>} />}
          {(!canAlpha || !p.transparent) && (
            <Stack direction="row" alignItems="center" gap={1}>
              <Typography fontSize={13} color="text.secondary">底色</Typography>
              <Box component="input" type="color" value={p.background} onChange={(e) => set({ background: e.target.value })} aria-label="底色"
                sx={{ width: 40, height: 32, p: 0.25, border: 1, borderColor: 'divider', borderRadius: 1, bgcolor: 'background.paper', cursor: 'pointer' }} />
              <Typography fontSize={13} color="text.secondary" sx={{ fontFamily: 'monospace' }}>{p.background}</Typography>
            </Stack>
          )}
        </Stack>
      </Field>
    </Stack>
  );
}

// ── 影片 ─────────────────────────────────────────────
function VideoParams({ params: p, set, info }) {
  const h = info?.height;
  const res = [['original', `原始${h ? `（${info.width}×${h}）` : ''}`], ...[1080, 720, 480, 360].filter((r) => !h || r < h).map((r) => [String(r), `${r}p`])];
  return (
    <Stack gap={2}>
      <Grid>
        <Field label="解析度"><Select label="解析度" value={p.resolution} onChange={(v) => set({ resolution: v })} options={res} /></Field>
        <Field label="影片品質" hint={p.quality === 'original' ? '不重新壓縮時只換容器，速度最快' : null}>
          <Select label="影片品質" value={p.quality} onChange={(v) => set({ quality: v })}
            options={[['original', '原始（盡量不重新壓縮）'], ['high', '高'], ['medium', '中（建議）'], ['low', '低（檔案最小）']]} />
        </Field>
        <Field label="影片壓縮（位元率）" hint="留空依品質自動決定；填入數值可控制檔案大小">
          <TextField fullWidth value={p.bitrate} onChange={(e) => set({ bitrate: e.target.value.replace(/\D/g, '').slice(0, 6) })} placeholder="自動"
            slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-label': '影片位元率' }, input: { endAdornment: <InputAdornment position="end">kbps</InputAdornment> } }} />
        </Field>
        <Field label="音訊">
          <Toggle label="音訊保留" value={p.audio} onChange={(v) => set({ audio: v })} options={[['keep', '保留聲音'], ['remove', '移除聲音']]} />
        </Field>
      </Grid>
    </Stack>
  );
}

// ── 音訊 ─────────────────────────────────────────────
function AudioParams({ target, params: p, set }) {
  const wav = target === 'wav';
  return (
    <Stack gap={2}>
      <Grid>
        {!wav && (
          <Field label="音訊品質">
            <Toggle label="音訊品質" value={p.quality} onChange={(v) => set({ quality: v })} options={[['high', '高'], ['medium', '中'], ['low', '低']]} />
          </Field>
        )}
        {!wav && (
          <Field label="位元率" hint={p.bitrate === 'auto' ? '依音訊品質自動決定' : '固定位元率（CBR）'}>
            <Select label="位元率" value={p.bitrate} onChange={(v) => set({ bitrate: v })} options={[['auto', '自動'], ...[64, 96, 128, 160, 192, 256, 320].map((n) => [String(n), `${n} kbps`])]} />
          </Field>
        )}
        <Field label="取樣率">
          <Select label="取樣率" value={p.sampleRate} onChange={(v) => set({ sampleRate: v })} options={[['original', '原始'], ['48000', '48 kHz'], ['44100', '44.1 kHz'], ['22050', '22.05 kHz'], ['16000', '16 kHz（語音）']]} />
        </Field>
        <Field label="聲道">
          <Toggle label="聲道" value={p.channels} onChange={(v) => set({ channels: v })} options={[['original', '原始'], ['2', '立體聲'], ['1', '單聲道']]} />
        </Field>
      </Grid>
      {wav && <Typography fontSize={12.5} color="text.disabled">WAV 為無壓縮格式（16-bit PCM），檔案會比較大。</Typography>}
    </Stack>
  );
}

export default function ParamsPanel({ category, ...props }) {
  if (category === 'document') return <DocumentParams {...props} />;
  if (category === 'image') return <ImageParams {...props} />;
  if (category === 'video') return <VideoParams {...props} />;
  return <AudioParams {...props} />;
}
