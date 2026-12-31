// 情報總覽：AI 整理的市場情報（新聞去重後分析）
// - 核心結論最多 3 則（重要性高、中且最近的情報；由程式挑選，不再呼叫 AI）
// - 篩選：期間、地區、重要性、類別；列表只顯示標題與重點，點選展開事實、推論與來源
// - 事實摘自來源；「AI 推論」另外標示；單一來源標示「未確認」
import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, ButtonBase, Chip, CircularProgress, Collapse, Link, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown';
import VisibilityOffOutlined from '@mui/icons-material/VisibilityOffOutlined';
import CollectBar from './CollectBar';
import { Conclusions } from './miUi';
import { CATEGORIES, CATEGORY_LABEL, ITEM_DAYS, LEVELS, LEVEL_LABEL, REGION_LABEL, STANCE_LABEL, topItems } from './intel';
import { useToast } from '../../components/common/ui';

const LEVEL_COLOR = { high: 'error.main', medium: 'warning.main', low: 'text.disabled' };
const STANCE_COLOR = { opportunity: 'success.dark', risk: 'error.dark', mixed: 'warning.dark', neutral: 'text.hint' };

const Section = ({ label, tag, children }) => (children ? (
  <Box>
    <Typography fontSize={12} fontWeight={650} color="text.secondary" mb={0.25}>
      {label}{tag && <Typography component="span" fontSize={11} color="text.hint" fontWeight={500} ml={0.75}>{tag}</Typography>}
    </Typography>
    <Typography fontSize={13.5} lineHeight={1.65}>{children}</Typography>
  </Box>
) : null);

export function ItemRow({ item, open, onToggle, canManage, onHide }) {
  const id = `mi-item-${item.id}`;
  return (
    <Box sx={{ borderTop: 1, borderColor: 'divider' }}>
      <ButtonBase onClick={onToggle} aria-expanded={open} aria-controls={`${id}-detail`} sx={{ width: '100%', textAlign: 'left', px: 2, py: 1.25, display: 'flex', gap: 1.25, alignItems: 'flex-start', '&:hover': { bgcolor: 'action.hover' } }}>
        <Box aria-label={`重要性${LEVEL_LABEL[item.importance]}`} role="img" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: LEVEL_COLOR[item.importance], mt: 0.9, flexShrink: 0 }} />
        <Box flex={1} minWidth={0}>
          <Typography fontSize={14} fontWeight={600} lineHeight={1.5}>{item.title}</Typography>
          <Stack direction="row" alignItems="center" gap={0.75} flexWrap="wrap" mt={0.25}>
            <Typography fontSize={12} color="text.hint">{CATEGORY_LABEL[item.category]}・{REGION_LABEL[item.region] || item.region}・{item.lastSeen || '日期不明'}・{item.sources.length} 個來源</Typography>
            {!item.confirmed && <Chip label="未確認" size="small" variant="outlined" color="warning" sx={{ height: 18, fontSize: 11 }} />}
            {item.stance !== 'neutral' && <Typography fontSize={12} fontWeight={600} sx={{ color: STANCE_COLOR[item.stance] }}>{STANCE_LABEL[item.stance]}</Typography>}
          </Stack>
        </Box>
        <KeyboardArrowDown fontSize="small" sx={{ color: 'text.hint', mt: 0.25, transition: 'transform .2s', transform: open ? 'rotate(180deg)' : 'none' }} />
      </ButtonBase>
      <Collapse in={open} unmountOnExit id={`${id}-detail`}>
        <Box sx={{ px: 2, pl: { xs: 2, sm: 4.25 }, pb: 2, display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
          <Stack gap={1.25}>
            <Section label="發生什麼" tag="事實・摘自來源">{item.fact}</Section>
            {item.gap && <Section label="未確認" tag="資料不足之處">{item.gap}</Section>}
            <Box>
              <Typography fontSize={12} fontWeight={650} color="text.secondary" mb={0.25}>來源</Typography>
              <Stack component="ul" gap={0.5} sx={{ m: 0, pl: 2 }}>
                {item.sources.map((s) => (
                  <Typography component="li" key={s.url} fontSize={12.5} lineHeight={1.5}>
                    <Link href={s.url} target="_blank" rel="noopener noreferrer nofollow" underline="hover">{s.title || s.url}</Link>
                    <Typography component="span" fontSize={12} color="text.hint">（{s.domain}{s.date ? `・${s.date}` : ''}）</Typography>
                  </Typography>
                ))}
              </Stack>
            </Box>
          </Stack>
          <Stack gap={1.25}>
            <Section label="為什麼重要" tag="AI 推論">{item.why}</Section>
            <Section label="可能影響" tag="AI 推論">{item.impact}</Section>
            <Section label="機會" tag="AI 推論">{item.opportunity}</Section>
            <Section label="風險" tag="AI 推論">{item.risk}</Section>
            <Section label="建議行動" tag="AI 推論">{item.action}</Section>
            {canManage && <Box><Button size="small" color="inherit" startIcon={<VisibilityOffOutlined fontSize="small" />} onClick={() => onHide(item)} sx={{ color: 'text.secondary' }}>{item.hidden ? '恢復顯示' : '標為不相關'}</Button></Box>}
          </Stack>
        </Box>
      </Collapse>
    </Box>
  );
}

export default function OverviewTab({ api, topic, canManage }) {
  const toast = useToast();
  const [days, setDays] = useState(30);
  const [f, setF] = useState({ region: '', importance: '', category: '' });
  const [items, setItems] = useState(null);
  const [top, setTop] = useState(null);
  const [open, setOpen] = useState({});
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    setErr('');
    api.intel.items(topic.id, { days, ...f }).then(setItems).catch((e) => { setErr(e.message || '讀取失敗'); setItems([]); });
    api.intel.items(topic.id, { days: 30 }).then((l) => setTop(topItems(l))).catch(() => setTop([]));
  }, [api, topic.id, days, f]);
  useEffect(() => { setItems(null); load(); }, [load]);
  const hide = async (item) => { try { await api.intel.hideItem(item.id, !item.hidden); toast(item.hidden ? '已恢復顯示' : '已標為不相關，不再顯示'); load(); } catch (e) { toast(e.message, 'error'); } };
  const sel = (k, label, options) => (
    <TextField select size="small" label={label} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))}
      SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ minWidth: 104, '& .MuiInputBase-root': { height: 32, fontSize: 13 } }}>
      <MenuItem value="">全部</MenuItem>{options.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
    </TextField>
  );
  return (
    <Stack gap={2}>
      <Conclusions loading={!top} items={(top || []).map((i) => ({ key: i.id, node: <><b>{i.title}</b>{i.why ? `：${i.why}` : ''}{!i.confirmed && <Typography component="span" fontSize={12} color="warning.dark">（未確認）</Typography>}</> }))}
        empty="近 30 天沒有中高重要性的情報。" note="由重要性與日期挑選；「：」後為 AI 推論。新聞數量不代表市場需求。" />
      <CollectBar api={api} topic={topic} onDone={load} />
      <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
        <ToggleButtonGroup exclusive size="small" value={days} onChange={(_, x) => x && setDays(x)} aria-label="期間">
          {ITEM_DAYS.map(([v, l]) => <ToggleButton key={v} value={v} sx={{ px: 1.25, py: 0.25, fontSize: 13 }}>{l}</ToggleButton>)}
        </ToggleButtonGroup>
        {topic.regions.length > 1 && sel('region', '地區', topic.regions.map((r) => [r, REGION_LABEL[r] || r]))}
        {sel('importance', '重要性', LEVELS)}
        {sel('category', '類別', CATEGORIES)}
      </Stack>
      {err && <Alert severity="error">{err}</Alert>}
      <Box component="section" aria-label="情報列表" sx={{ bgcolor: 'background.paper', borderRadius: 1.5, border: 1, borderColor: 'divider', overflow: 'hidden', '& > div:first-of-type': { borderTop: 0 } }}>
        {!items ? <Stack alignItems="center" py={3}><CircularProgress size={20} /></Stack> : !items.length ? (
          <Typography fontSize={13.5} color="text.secondary" textAlign="center" py={4} px={2}>{Object.values(f).some(Boolean) ? '沒有符合篩選條件的情報。' : '這段期間沒有情報。'}</Typography>
        ) : items.map((i) => <ItemRow key={i.id} item={i} open={!!open[i.id]} onToggle={() => setOpen((o) => ({ ...o, [i.id]: !o[i.id] }))} canManage={canManage} onHide={hide} />)}
      </Box>
      <Typography fontSize={11.5} color="text.hint">事實摘自來源的標題與摘要；標示「AI 推論」的內容由 AI 依來源推論。相同事件與轉載已合併，只有單一來源的情報標示「未確認」，重要性最高為「中」。</Typography>
    </Stack>
  );
}
