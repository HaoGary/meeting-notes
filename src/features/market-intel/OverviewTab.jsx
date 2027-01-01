// 情報總覽：AI 整理的市場情報（新聞去重後分析）
// - 核心結論最多 3 則（重要性高、中且最近的情報；由程式挑選，不再呼叫 AI）
// - 篩選：期間、地區、重要性、類別；列表只顯示標題與重點，點選展開事實、推論與來源
// - 事實摘自來源；「AI 推論」另外標示；單一來源標示「未確認」
import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, ButtonBase, CircularProgress, Collapse, Link, MenuItem, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown';
import VisibilityOffOutlined from '@mui/icons-material/VisibilityOffOutlined';
import ArticleOutlined from '@mui/icons-material/ArticleOutlined';
import { Empty } from '../competitor/common';
import CollectBar from './CollectBar';
import { Conclusions, Tag } from './miUi';
import { CATEGORIES, CATEGORY_LABEL, ITEM_DAYS, LEVELS, LEVEL_LABEL, REGION_LABEL, topItems } from './intel';
import { useToast } from '../../components/common/ui';

const LEVEL_COLOR = { high: 'error.main', medium: 'warning.main', low: 'grey.400' };
const fmtDay = (d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '');

const Section = ({ label, ai, children }) => (children ? (
  <Box>
    <Typography fontSize={12} fontWeight={650} color="text.secondary" mb={0.25}>
      {label}{ai && <Typography component="span" fontSize={11} color="text.hint" fontWeight={500} ml={0.75}>AI 推論</Typography>}
    </Typography>
    <Typography component="div" fontSize={13.5} lineHeight={1.65}>{children}</Typography>
  </Box>
) : null);

// 一則情報：標題＋日期；第二行標籤（類別、地區、未確認、機會／風險）；展開後左邊事實與來源、右邊 AI 推論
export function ItemRow({ item, open, onToggle, canManage, onHide, showRegion }) {
  const id = `mi-item-${item.id}`;
  const impact = [item.why, item.impact].filter(Boolean).join('');
  const oppRisk = [item.opportunity && `機會：${item.opportunity}`, item.risk && `風險：${item.risk}`].filter(Boolean);
  return (
    <Box sx={{ borderTop: 1, borderColor: 'divider' }}>
      <ButtonBase onClick={onToggle} aria-expanded={open} aria-controls={`${id}-detail`} sx={{ width: '100%', textAlign: 'left', px: 2, py: 1.25, display: 'flex', gap: 1.25, alignItems: 'flex-start', '&:hover': { bgcolor: 'action.hover' } }}>
        <Box aria-label={`重要性${LEVEL_LABEL[item.importance]}`} role="img" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: LEVEL_COLOR[item.importance], mt: 0.9, flexShrink: 0 }} />
        <Box flex={1} minWidth={0}>
          <Stack direction="row" alignItems="baseline" gap={1}>
            <Typography fontSize={14} fontWeight={600} lineHeight={1.5} flex={1} minWidth={0}>{item.title}</Typography>
            <Typography fontSize={12} color="text.hint" noWrap sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtDay(item.lastSeen)}</Typography>
          </Stack>
          <Stack direction="row" gap={0.5} flexWrap="wrap" mt={0.5}>
            <Tag>{CATEGORY_LABEL[item.category]}</Tag>
            {showRegion && <Tag>{REGION_LABEL[item.region] || item.region}</Tag>}
            {!item.confirmed && <Tag tone="warning">未確認</Tag>}
            {item.stance === 'opportunity' && <Tag tone="success">機會</Tag>}
            {item.stance === 'risk' && <Tag tone="error">風險</Tag>}
          </Stack>
        </Box>
        <KeyboardArrowDown fontSize="small" sx={{ color: 'text.hint', mt: 0.25, transition: 'transform .2s', transform: open ? 'rotate(180deg)' : 'none' }} />
      </ButtonBase>
      <Collapse in={open} unmountOnExit id={`${id}-detail`}>
        <Box sx={{ px: 2, pl: { xs: 2, sm: 4.25 }, pb: 2, display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
          <Stack gap={1.25}>
            <Section label="發生什麼">
              {item.fact}
              {item.gap && <Typography fontSize={12} color="warning.dark" mt={0.5}>{item.gap}</Typography>}
            </Section>
            <Section label={`來源（${item.sources.length}）`}>
              <Stack component="ul" gap={0.5} sx={{ m: 0, pl: 2 }}>
                {item.sources.map((s) => (
                  <Typography component="li" key={s.url} fontSize={12.5} lineHeight={1.5}>
                    <Link href={s.url} target="_blank" rel="noopener noreferrer nofollow" underline="hover">{s.title || s.url}</Link>
                    <Typography component="span" fontSize={12} color="text.hint">（{s.domain}{s.date ? `・${s.date}` : ''}）</Typography>
                  </Typography>
                ))}
              </Stack>
            </Section>
          </Stack>
          <Stack gap={1.25}>
            <Section label="影響" ai>{impact}</Section>
            <Section label="機會與風險" ai>{oppRisk.length ? oppRisk.map((x) => <Box key={x}>{x}</Box>) : null}</Section>
            <Section label="建議行動" ai>{item.action}</Section>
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
  useEffect(() => { setItems(null); setOpen({}); load(); }, [load]);
  const multi = topic.regions.length > 1;
  const hide = async (item) => { try { await api.intel.hideItem(item.id, !item.hidden); toast(item.hidden ? '已恢復顯示' : '已標為不相關，不再顯示'); load(); } catch (e) { toast(e.message, 'error'); } };
  const sel = (k, label, options) => (
    <TextField select size="small" label={label} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))}
      SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ minWidth: { xs: 0, sm: 104 }, '& .MuiInputBase-root': { height: 32, fontSize: 13 } }}>
      <MenuItem value="">全部</MenuItem>{options.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
    </TextField>
  );
  return (
    <Stack gap={2}>
      {!!top?.length && <Conclusions items={top.map((i) => ({ key: i.id, node: <><b>{i.title}</b>{i.why ? `：${i.why}` : ''}{!i.confirmed && <Typography component="span" fontSize={12} color="warning.dark">（未確認）</Typography>}</> }))} />}
      {err && <Alert severity="error">{err}</Alert>}
      <Paper variant="outlined" component="section" aria-label="情報列表" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
        <Box sx={{ px: 2, py: 1.25 }}>
          <CollectBar api={api} topic={topic} onDone={load}>
            <ToggleButtonGroup exclusive size="small" value={days} onChange={(_, x) => x && setDays(x)} aria-label="期間">
              {ITEM_DAYS.map(([v, l]) => <ToggleButton key={v} value={v} sx={{ px: 1.25, py: 0.25, fontSize: 13 }}>{l}</ToggleButton>)}
            </ToggleButtonGroup>
            <Box sx={{ display: { xs: 'grid', sm: 'flex' }, gridTemplateColumns: `repeat(${multi ? 3 : 2}, 1fr)`, gap: 1, width: { xs: '100%', sm: 'auto' } }}>
              {multi && sel('region', '地區', topic.regions.map((r) => [r, REGION_LABEL[r] || r]))}
              {sel('importance', '重要性', LEVELS)}
              {sel('category', '類別', CATEGORIES)}
            </Box>
          </CollectBar>
        </Box>
        {!items ? <Stack alignItems="center" py={3} sx={{ borderTop: 1, borderColor: 'divider' }}><CircularProgress size={20} /></Stack> : !items.length ? (
          <Box sx={{ borderTop: 1, borderColor: 'divider' }}><Empty icon={ArticleOutlined} title={Object.values(f).some(Boolean) ? '沒有符合條件的情報' : '這段期間沒有情報'} /></Box>
        ) : items.map((i) => <ItemRow key={i.id} item={i} showRegion={multi} open={!!open[i.id]} onToggle={() => setOpen((o) => ({ ...o, [i.id]: !o[i.id] }))} canManage={canManage} onHide={hide} />)}
      </Paper>
    </Stack>
  );
}
