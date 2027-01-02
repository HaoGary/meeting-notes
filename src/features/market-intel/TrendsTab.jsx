// 產業趨勢：各類別的報導熱度（整理後的情報則數）與基準期比較
// - 方向由程式計算：近 4 週 vs 之前最多 12 週（換算為每 4 週）；收集不滿 8 週時標示資料不足，不判斷方向
// - 熱度反映媒體關注程度，不等於市場需求
// - 點選類別展開近 4 週的情報標題（詳細內容在情報總覽）
import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, ButtonBase, CircularProgress, Collapse, Paper, Stack, Tooltip, Typography } from '@mui/material';
import TrendingUpOutlined from '@mui/icons-material/TrendingUpOutlined';
import { Empty } from '../competitor/common';
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown';
import CollectBar from './CollectBar';
import { Conclusions, Tag } from './miUi';
import { CATEGORY_LABEL, DIRECTION_LABEL, TREND_MIN_WEEKS, trendRows } from './intel';

const DIR_TONE = { up: 'warning', new: 'success', down: 'default', flat: 'default' };

// 每週情報數的小長條圖（26 週）；最近 4 週加深；
// 滑過顯示說明：每一根是一週的情報則數，由左（26 週前）到右（本週）
function Bars({ counts, label }) {
  const max = Math.max(1, ...counts);
  const recent = counts.slice(-4).reduce((a, b) => a + b, 0);
  const tip = `${label}：每一根長條是一週整理出的情報則數，由左（26 週前）到右（本週），深色為近 4 週（共 ${recent} 則）。用來看媒體關注度的變化，不代表市場需求。`;
  return (
    <Tooltip title={tip} enterTouchDelay={0} leaveTouchDelay={5000}>
      <Box role="img" aria-label={`${label}每週情報數（由舊到新）：${counts.join('、')}`} sx={{ display: 'flex', alignItems: 'flex-end', gap: '2px', height: 28, width: { xs: 104, sm: 156 }, cursor: 'help' }}>
        {counts.map((n, i) => <Box key={i} sx={{ flex: 1, height: `${Math.max(n ? 12 : 4, (n / max) * 100)}%`, borderRadius: '2px 2px 0 0', bgcolor: n ? (i >= counts.length - 4 ? 'primary.main' : 'primary.light') : 'divider' }} />)}
      </Box>
    </Tooltip>
  );
}

export default function TrendsTab({ api, topic, canManage }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState('');
  const [items, setItems] = useState({});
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
      {err && <Alert severity="error">{err}</Alert>}
      <Paper variant="outlined" component="section" aria-label="類別熱度" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
        <Box sx={{ px: 2, py: 1.25 }}>
          <CollectBar api={api} topic={topic} onDone={load}>
            <Box>
              <Typography fontWeight={650} fontSize={15}>類別熱度</Typography>
              <Typography fontSize={12} color="text.hint">每週情報則數（近 26 週）・不代表市場需求</Typography>
            </Box>
          </CollectBar>
        </Box>
        {!t ? <Stack alignItems="center" py={3} sx={{ borderTop: 1, borderColor: 'divider' }}><CircularProgress size={20} /></Stack> : !t.rows.length ? (
          <Box sx={{ borderTop: 1, borderColor: 'divider' }}><Empty icon={TrendingUpOutlined} title="還沒有情報" /></Box>
        ) : t.rows.map((r) => (
          <Box key={r.category} sx={{ borderTop: 1, borderColor: 'divider' }}>
            <ButtonBase onClick={() => toggle(r.category)} aria-expanded={open === r.category} sx={{ width: '100%', textAlign: 'left', px: 2, py: 1.25, display: 'flex', gap: 1.5, alignItems: 'center', '&:hover': { bgcolor: 'action.hover' } }}>
              <Box flex={1} minWidth={0}>
                <Typography fontSize={14} fontWeight={600} noWrap>{CATEGORY_LABEL[r.category] || r.category}</Typography>
                <Typography fontSize={12} color="text.hint" noWrap>近 4 週 {r.current} 則</Typography>
              </Box>
              <Bars counts={r.counts} label={CATEGORY_LABEL[r.category]} />
              {t.enough && <Box sx={{ width: 56, textAlign: 'right' }}><Tag tone={DIR_TONE[r.direction]}>{DIRECTION_LABEL[r.direction]}</Tag></Box>}
              <KeyboardArrowDown fontSize="small" sx={{ color: 'text.hint', transition: 'transform .2s', transform: open === r.category ? 'rotate(180deg)' : 'none' }} />
            </ButtonBase>
            <Collapse in={open === r.category} unmountOnExit>
              <Box component="ul" sx={{ listStyle: 'none', m: 0, px: 2, pb: 1.5, pt: 0 }}>
                {!items[r.category] ? <Box component="li"><CircularProgress size={16} /></Box> : !items[r.category].length
                  ? <Typography component="li" fontSize={13} color="text.secondary">近 4 週沒有這個類別的情報</Typography>
                  : items[r.category].map((i) => (
                    <Stack component="li" key={i.id} direction="row" gap={1.5} alignItems="baseline" sx={{ py: 0.5 }}>
                      <Typography fontSize={12.5} color="text.hint" noWrap sx={{ width: 40, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{i.lastSeen ? `${Number(i.lastSeen.slice(5, 7))}/${Number(i.lastSeen.slice(8, 10))}` : ''}</Typography>
                      <Typography fontSize={13} flex={1} minWidth={0}>{i.title}</Typography>
                    </Stack>
                  ))}
              </Box>
            </Collapse>
          </Box>
        ))}
      </Paper>
    </Stack>
  );
}
