// 產業趨勢：各類別的報導熱度（整理後的情報則數）與基準期比較
// - 方向由程式計算：近 4 週 vs 之前最多 12 週（換算為每 4 週）；收集不滿 8 週時標示資料不足，不判斷方向
// - 熱度反映媒體關注程度，不等於市場需求
// - 點選類別展開近 4 週的情報
import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, ButtonBase, CircularProgress, Collapse, Paper, Stack, Typography } from '@mui/material';
import TrendingUpOutlined from '@mui/icons-material/TrendingUpOutlined';
import { Empty } from '../competitor/common';
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown';
import CollectBar from './CollectBar';
import { Conclusions, Panel } from './miUi';
import { ItemRow } from './OverviewTab';
import { CATEGORY_LABEL, DIRECTION_LABEL, TREND_MIN_WEEKS, trendRows } from './intel';

const DIR_COLOR = { up: 'error.dark', new: 'primary.dark', down: 'success.dark', flat: 'text.secondary' };

// 每週情報數的小長條圖（26 週）；最近 4 週加深
function Bars({ counts, label }) {
  const max = Math.max(1, ...counts);
  return (
    <Box role="img" aria-label={`${label}每週情報數：${counts.join('、')}`} sx={{ display: 'flex', alignItems: 'flex-end', gap: '2px', height: 28, width: { xs: 104, sm: 156 } }}>
      {counts.map((n, i) => <Box key={i} sx={{ flex: 1, height: `${Math.max(n ? 12 : 4, (n / max) * 100)}%`, borderRadius: '2px 2px 0 0', bgcolor: n ? (i >= counts.length - 4 ? 'primary.main' : 'primary.light') : 'divider' }} />)}
    </Box>
  );
}

export default function TrendsTab({ api, topic, canManage }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState('');
  const [items, setItems] = useState({});
  const [openItem, setOpenItem] = useState('');
  const load = () => { setErr(''); api.intel.trends(topic.id, 26).then(setData).catch((e) => { setErr(e.message || '讀取失敗'); setData({ weeks: [] }); }); };
  useEffect(() => { setData(null); setOpen(''); setItems({}); load(); }, [topic.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = useMemo(() => (data ? trendRows(data) : null), [data]);
  const toggle = (c) => {
    setOpen((o) => (o === c ? '' : c));
    if (!items[c]) api.intel.items(topic.id, { days: 28, category: c }).then((l) => setItems((x) => ({ ...x, [c]: l }))).catch(() => setItems((x) => ({ ...x, [c]: [] })));
  };
  const changes = (t?.rows || []).filter((r) => r.direction && r.direction !== 'flat').slice(0, 3)
    .map((r) => `${CATEGORY_LABEL[r.category]}${DIRECTION_LABEL[r.direction]}（近 4 週 ${r.current} 則，過去平均 ${r.baseline} 則）`);
  return (
    <Stack gap={2}>
      {t && t.rows.length > 0 && (changes.length || !t.enough) && <Conclusions items={changes.length ? changes : [`收集滿 ${TREND_MIN_WEEKS} 週後顯示趨勢（目前 ${t.history} 週）`]} />}
      <CollectBar api={api} topic={topic} onDone={load} />
      {err && <Alert severity="error">{err}</Alert>}
      {!t ? <Stack alignItems="center" py={3}><CircularProgress size={20} /></Stack> : !t.rows.length ? (
        <Paper variant="outlined" sx={{ borderRadius: 1.5 }}><Empty icon={TrendingUpOutlined} title="還沒有情報" /></Paper>
      ) : (
        <Panel title="類別熱度" hint="每週情報則數（近 26 週）・不代表市場需求">
          {t.rows.map((r) => (
            <Box key={r.category} sx={{ borderTop: 1, borderColor: 'divider' }}>
              <ButtonBase onClick={() => toggle(r.category)} aria-expanded={open === r.category} sx={{ width: '100%', textAlign: 'left', px: 2, py: 1.25, display: 'flex', gap: 1.5, alignItems: 'center', '&:hover': { bgcolor: 'action.hover' } }}>
                <Box flex={1} minWidth={0}>
                  <Typography fontSize={14} fontWeight={600}>{CATEGORY_LABEL[r.category] || r.category}</Typography>
                  <Typography fontSize={12} color="text.hint">近 4 週 {r.current} 則{r.high ? `（高重要性 ${r.high}）` : ''}</Typography>
                </Box>
                <Bars counts={r.counts} label={CATEGORY_LABEL[r.category]} />
                <Typography fontSize={12.5} fontWeight={600} sx={{ width: 48, textAlign: 'right', color: r.direction ? DIR_COLOR[r.direction] : 'text.hint' }}>{r.direction ? DIRECTION_LABEL[r.direction] : '資料不足'}</Typography>
                <KeyboardArrowDown fontSize="small" sx={{ color: 'text.hint', transition: 'transform .2s', transform: open === r.category ? 'rotate(180deg)' : 'none' }} />
              </ButtonBase>
              <Collapse in={open === r.category} unmountOnExit>
                <Box sx={{ mx: 2, mb: 1.5, border: 1, borderColor: 'divider', borderRadius: 1.5, overflow: 'hidden', '& > div:first-of-type': { borderTop: 0 } }}>
                  {!items[r.category] ? <Stack alignItems="center" py={2}><CircularProgress size={18} /></Stack> : !items[r.category].length
                    ? <Typography fontSize={13} color="text.secondary" p={1.5}>近 4 週沒有這個類別的情報。</Typography>
                    : items[r.category].map((i) => <ItemRow key={i.id} item={i} open={openItem === i.id} onToggle={() => setOpenItem((o) => (o === i.id ? '' : i.id))} />)}
                </Box>
              </Collapse>
            </Box>
          ))}
        </Panel>
      )}
    </Stack>
  );
}
