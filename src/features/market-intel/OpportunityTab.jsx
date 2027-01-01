// 機會與風險：沿用情報總覽已分析的情報（不再呼叫 AI）
// - 核心結論：影響高、可信度高的情報與建議行動，最多 3 則
// - 3×3 矩陣：影響（AI 判斷）× 可信度（來源數）；少於 5 則不畫矩陣
// - 點選格子篩選下方列表；列表沿用情報總覽的一則情報版面
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, ButtonBase, CircularProgress, Paper, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import BalanceOutlined from '@mui/icons-material/BalanceOutlined';
import { alpha } from '@mui/material/styles';
import { Empty } from '../competitor/common';
import CollectBar from './CollectBar';
import { Conclusions } from './miUi';
import { ItemRow } from './OverviewTab';
import { ITEM_DAYS, LEVEL_LABEL, MATRIX_MIN, matrixOf, priorityOf, topActions } from './intel';
import { useToast } from '../../components/common/ui';

const KINDS = [['opportunity', '機會'], ['risk', '風險']];

function Matrix({ m, kind, selected, onSelect }) {
  const max = Math.max(1, ...m.cells.flat().map((c) => c.items.length));
  const color = kind === 'risk' ? 'error' : 'success';
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'auto repeat(3, minmax(0, 1fr))', gap: 0.5, alignItems: 'stretch', maxWidth: 420 }} role="grid" aria-label={`${kind === 'risk' ? '風險' : '機會'}矩陣`}>
      <Typography fontSize={11.5} color="text.hint" sx={{ pr: 0.5 }}>影響</Typography>
      {['低', '中', '高'].map((l) => <Typography key={l} fontSize={11.5} color="text.hint" textAlign="center">{l}</Typography>)}
      {m.cells.map((row) => [
        <Typography key={`${row[0].impact}-label`} fontSize={11.5} color="text.hint" sx={{ alignSelf: 'center', pr: 0.5 }}>{LEVEL_LABEL[row[0].impact]}</Typography>,
        ...row.map((c) => {
          const key = `${c.impact}|${c.evidence}`; const n = c.items.length; const on = selected === key;
          return (
            <ButtonBase key={key} role="gridcell" disabled={!n} onClick={() => onSelect(on ? '' : key)} aria-pressed={on}
              aria-label={`影響${LEVEL_LABEL[c.impact]}、可信度${LEVEL_LABEL[c.evidence]}：${n} 則`}
              sx={(t) => ({ height: 52, borderRadius: 1, fontSize: 15, fontWeight: 650, border: 2, borderColor: on ? `${color}.main` : 'transparent',
                bgcolor: n ? alpha(t.palette[color].main, 0.1 + 0.45 * (n / max)) : 'grey.100', color: n ? `${color}.dark` : 'text.disabled' })}>
              {n || '—'}
            </ButtonBase>
          );
        }),
      ])}
      <Box />
      <Typography fontSize={11.5} color="text.hint" textAlign="center" sx={{ gridColumn: '2 / span 3' }}>可信度（來源數）</Typography>
    </Box>
  );
}

export default function OpportunityTab({ api, topic, canManage }) {
  const toast = useToast();
  const [kind, setKind] = useState('opportunity');
  const [days, setDays] = useState(90);
  const [items, setItems] = useState(null);
  const [cell, setCell] = useState('');
  const [open, setOpen] = useState({});
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    setErr('');
    api.intel.items(topic.id, { days }).then(setItems).catch((e) => { setErr(e.message || '讀取失敗'); setItems([]); });
  }, [api, topic.id, days]);
  useEffect(() => { setItems(null); setCell(''); setOpen({}); load(); }, [load]);
  useEffect(() => { setCell(''); }, [kind]);
  const m = useMemo(() => matrixOf(items || [], kind), [items, kind]);
  const actions = topActions(items || [], kind);
  const shown = (cell ? m.cells.flat().find((c) => `${c.impact}|${c.evidence}` === cell)?.items || [] : m.list).slice().sort((a, b) => priorityOf(b) - priorityOf(a));
  const hide = async (item) => { try { await api.intel.hideItem(item.id, !item.hidden); toast('已標為不相關，不再顯示'); load(); } catch (e) { toast(e.message, 'error'); } };
  const label = kind === 'risk' ? '風險' : '機會';
  return (
    <Stack gap={2}>
      {!!actions.length && <Conclusions items={actions.map((i) => ({ key: i.id, node: <><b>{i.title}</b>：{i.action}</> }))} />}
      {err && <Alert severity="error">{err}</Alert>}
      <Paper variant="outlined" component="section" aria-label="機會與風險" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
        <Box sx={{ px: 2, py: 1.25 }}>
          <CollectBar api={api} topic={topic} onDone={load}>
            <ToggleButtonGroup exclusive size="small" value={kind} onChange={(_, x) => x && setKind(x)} aria-label="類型">
              {KINDS.map(([v, l]) => <ToggleButton key={v} value={v} sx={{ px: 1.5, py: 0.25, fontSize: 13 }}>{l}</ToggleButton>)}
            </ToggleButtonGroup>
            <ToggleButtonGroup exclusive size="small" value={days} onChange={(_, x) => x && setDays(x)} aria-label="期間">
              {ITEM_DAYS.filter(([v]) => v >= 30).map(([v, l]) => <ToggleButton key={v} value={v} sx={{ px: 1.25, py: 0.25, fontSize: 13 }}>{l}</ToggleButton>)}
            </ToggleButtonGroup>
          </CollectBar>
        </Box>
        {!items ? <Stack alignItems="center" py={3} sx={{ borderTop: 1, borderColor: 'divider' }}><CircularProgress size={20} /></Stack> : !m.list.length ? (
          <Box sx={{ borderTop: 1, borderColor: 'divider' }}><Empty icon={BalanceOutlined} title={`這段期間沒有${label}`} /></Box>
        ) : (
          <>
            <Box sx={{ borderTop: 1, borderColor: 'divider', px: 2, py: 2, display: 'flex', gap: 3, flexWrap: 'wrap', alignItems: 'center' }}>
              {m.enough ? (
                <>
                  <Box sx={{ flex: '1 1 260px', maxWidth: 420 }}><Matrix m={m} kind={kind} selected={cell} onSelect={setCell} /></Box>
                  <Typography fontSize={12.5} color="text.secondary" sx={{ flex: '1 1 160px' }}>右上角優先處理</Typography>
                </>
              ) : <Typography fontSize={12.5} color="text.hint">共 {m.list.length} 則，滿 {MATRIX_MIN} 則後顯示矩陣</Typography>}
            </Box>
            {shown.map((i) => <ItemRow key={i.id} item={i} open={!!open[i.id]} onToggle={() => setOpen((o) => ({ ...o, [i.id]: !o[i.id] }))} canManage={canManage} onHide={hide} showRegion={topic.regions.length > 1} />)}
          </>
        )}
      </Paper>
    </Stack>
  );
}
