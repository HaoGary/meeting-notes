// 情報總覽：AI 整理的市場情報（新聞去重後分析）
// - 核心結論最多 3 則（重要性高、中且最近的情報；由程式挑選，不再呼叫 AI）
// - 篩選：期間、地區、重要性、類別；列表只顯示標題與重點，點選展開事實、推論與來源
// - 事實摘自來源；「AI 推論」另外標示；單一來源標示「未確認」
import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, ButtonBase, CircularProgress, Collapse, Link, MenuItem, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown';
import ArticleOutlined from '@mui/icons-material/ArticleOutlined';
import { Empty } from '../competitor/common';
import CollectBar from './CollectBar';
import { Tag } from './miUi';
import { CATEGORIES, CATEGORY_LABEL, ITEM_DAYS, LEVELS, LEVEL_LABEL, REGION_LABEL, fmtPct, licensedSeries, marketSnapshot, rangeOf } from './intel';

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
export function ItemRow({ item, open, onToggle, showRegion }) {
  const id = `mi-item-${item.id}`;
  const impact = [item.why, item.impact].filter(Boolean).join('');
  const oppRisk = [item.opportunity && `機會：${item.opportunity}`, item.risk && `風險：${item.risk}`].filter(Boolean);
  return (
    <Box id={id} sx={{ borderTop: 1, borderColor: 'divider', scrollMarginTop: 80 }}>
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
            {item.stance === 'mixed' && <Tag tone="warning">機會與風險</Tag>}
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
          </Stack>
        </Box>
      </Collapse>
    </Box>
  );
}

export default function OverviewTab({ api, topic, onTopicChange }) {
  const [days, setDays] = useState(30);
  const [f, setF] = useState({ region: '', importance: '', category: '' });
  const [items, setItems] = useState(null);
  const [month, setMonth] = useState(null); // 近 30 天全部情報（市場快照用）
  const [snapSeries, setSnapSeries] = useState([]);
  const [indicators, setIndicators] = useState([]);
  const [open, setOpen] = useState({});
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    setErr('');
    // 核心結論固定看近 30 天全部情報：篩選條件剛好相同（30 天、無篩選）時共用同一次請求，不重複查詢
    const same = days === 30 && !Object.values(f).some(Boolean);
    const list = api.intel.items(topic.id, { days, ...f });
    list.then(setItems).catch((e) => { setErr(e.message || '讀取失敗'); setItems([]); });
    (same ? list : api.intel.items(topic.id, { days: 30 })).then(setMonth).catch(() => setMonth([]));
  }, [api, topic.id, days, f]);
  useEffect(() => { setItems(null); setOpen({}); load(); }, [load]);
  // 市場快照的指標變化：主題指標近 1 個月（每個主題載入一次，不隨篩選重抓）
  useEffect(() => {
    let alive = true; setSnapSeries([]);
    if (topic.indicators?.length) {
      api.intel.series(topic.indicators, rangeOf('1m')).then((l) => alive && setSnapSeries(licensedSeries(l))).catch(() => {});
      api.intel.indicators().then((l) => alive && setIndicators(l)).catch(() => {});
    }
    return () => { alive = false; };
  }, [api, topic.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const multi = topic.regions.length > 1;
  const sel = (k, label, options) => (
    <TextField select size="small" label={label} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))}
      SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ minWidth: { xs: 0, sm: 104 }, '& .MuiInputBase-root': { height: 32, fontSize: 13 } }}>
      <MenuItem value="">全部</MenuItem>{options.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
    </TextField>
  );
  return (
    <Stack gap={2}>
      {month && <Snapshot snap={marketSnapshot(month, snapSeries, indicators)} />}
      {topic.digest && <Digest d={topic.digest} at={topic.digestAt} onRef={(id) => { setOpen((o) => ({ ...o, [id]: true })); setTimeout(() => document.getElementById(`mi-item-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50); }} />}
      {err && <Alert severity="error">{err}</Alert>}
      <Paper variant="outlined" component="section" aria-label="情報列表" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
        <Box sx={{ px: 2, py: 1.25 }}>
          <CollectBar api={api} topic={topic} onDone={() => { load(); onTopicChange?.(); }}>
            {/* 手機：期間按鈕滿寬等分；與下方篩選留出標籤的空間 */}
            <ToggleButtonGroup exclusive size="small" value={days} onChange={(_, x) => x && setDays(x)} aria-label="期間" sx={{ width: { xs: '100%', sm: 'auto' } }}>
              {ITEM_DAYS.map(([v, l]) => <ToggleButton key={v} value={v} sx={{ flex: { xs: 1, sm: 'none' }, px: 1.25, py: 0.25, fontSize: 13 }}>{l}</ToggleButton>)}
            </ToggleButtonGroup>
            <Box sx={{ display: { xs: 'grid', sm: 'flex' }, gridTemplateColumns: `repeat(${multi ? 3 : 2}, 1fr)`, gap: 1, width: { xs: '100%', sm: 'auto' }, mt: { xs: 0.75, sm: 0 } }}>
              {multi && sel('region', '地區', topic.regions.map((r) => [r, REGION_LABEL[r] || r]))}
              {sel('importance', '重要性', LEVELS)}
              {sel('category', '類別', CATEGORIES)}
            </Box>
          </CollectBar>
        </Box>
        {!items ? <Stack alignItems="center" py={3} sx={{ borderTop: 1, borderColor: 'divider' }}><CircularProgress size={20} /></Stack> : !items.length ? (
          <Box sx={{ borderTop: 1, borderColor: 'divider' }}><Empty icon={ArticleOutlined} title={Object.values(f).some(Boolean) ? '沒有符合條件的情報' : '這段期間沒有情報'} /></Box>
        ) : items.map((i) => <ItemRow key={i.id} item={i} showRegion={multi} open={!!open[i.id]} onToggle={() => setOpen((o) => ({ ...o, [i.id]: !o[i.id] }))}/>)}
      </Paper>
    </Stack>
  );
}

// 市場快照：四個數字＋本期重點＋接下來關注（全部程式計算，點選重點可在下方列表展開細節）
function Stat({ label, value, sub, tone }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography fontSize={12} color="text.secondary" noWrap>{label}</Typography>
      <Typography fontSize={20} fontWeight={700} lineHeight={1.3} color={tone} sx={{ fontVariantNumeric: 'tabular-nums' }} noWrap>{value}</Typography>
      {sub && <Typography fontSize={11.5} color="text.hint" noWrap>{sub}</Typography>}
    </Box>
  );
}
function Snapshot({ snap }) {
  if (!snap.total) return null;
  const diff = snap.week - snap.prevWeek;
  const mv = snap.moves[0];
  return (
    <Box component="section" aria-label="市場快照" sx={{ bgcolor: 'primary.light', borderRadius: 1.5, px: 2, py: 1.5 }}>
      <Typography fontSize={13} fontWeight={650} color="primary.dark" mb={1}>市場快照（近 30 天）</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', sm: 'repeat(4, minmax(0,1fr))' }, gap: 1.5, mb: 1.5 }}>
        <Stat label="本週新情報" value={`${snap.week} 則`} sub={`較上週 ${diff === 0 ? '持平' : `${diff > 0 ? '+' : ''}${diff}`}${snap.hot ? `・${CATEGORY_LABEL[snap.hot.category]}最多` : ''}`} />
        <Stat label="機會／風險" value={`${snap.opp}／${snap.risk}`} sub="含機會與風險並存" />
        <Stat label="多來源確認" value={`${snap.confirmed}／${snap.total}`} sub={snap.confirmed < snap.total / 2 ? '多數僅單一來源，需再確認' : '過半有 2 個以上媒體'} tone={snap.confirmed < snap.total / 2 ? 'warning.dark' : undefined} />
        <Stat label="指標最大變動" value={mv ? fmtPct(mv.pct) : '—'} sub={mv ? `${mv.name}・近 1 個月` : '未設定指標或資料不足'} tone={mv ? (mv.pct >= 0 ? 'success.dark' : 'error.dark') : undefined} />
      </Box>
      {!!snap.key.length && (
        <Box mb={snap.watch.length ? 1.25 : 0}>
          <Typography fontSize={12.5} fontWeight={650} color="text.primary" mb={0.25}>本期重點</Typography>
          <Box component="ol" sx={{ m: 0, pl: 2.5, '& li': { fontSize: 14, lineHeight: 1.7 } }}>
            {snap.key.map((i) => (
              <li key={i.id}><b>{i.title}</b>{i.impact ? `：${i.impact}` : i.why ? `：${i.why}` : ''}{!i.confirmed && <Typography component="span" fontSize={12} color="warning.dark">（單一來源）</Typography>}</li>
            ))}
          </Box>
        </Box>
      )}
      {!!snap.watch.length && (
        <Box>
          <Typography fontSize={12.5} fontWeight={650} color="text.primary" mb={0.25}>接下來關注</Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5, '& li': { fontSize: 13.5, lineHeight: 1.7 } }}>
            {snap.watch.map((w) => <li key={w}>{w}</li>)}
            {snap.moves.map((m) => <li key={m.key}>{m.name}近 1 個月 {fmtPct(m.pct)}（{m.firstDate.slice(5)} → {m.lastDate.slice(5)}）</li>)}
          </Box>
        </Box>
      )}
      <Typography fontSize={11.5} color="text.hint" mt={0.75}>數字由系統統計；「本期重點」的影響說明與「接下來關注」來自 AI 對各則情報的推論，請以來源為準</Typography>
    </Box>
  );
}

// 本週 AI 綜合分析（Worker 每週產生；每一點附引用情報，點引用可在下方列表展開）
const STANCE_TAG = { opportunity: ['success', '機會'], risk: ['error', '風險'], mixed: ['warning', '機會與風險'] };
function Refs({ refs, onRef }) {
  return (
    <Stack direction="row" gap={0.5} flexWrap="wrap" mt={0.5}>
      {refs.map((r) => (
        <ButtonBase key={r.id} onClick={() => onRef(r.id)} sx={{ fontSize: 12, color: 'text.secondary', bgcolor: 'grey.100', borderRadius: 1, px: 0.75, py: 0.125, maxWidth: 260, '&:hover': { bgcolor: 'grey.200' } }}>
          <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.title}</Box>
        </ButtonBase>
      ))}
    </Stack>
  );
}
const Pending = ({ on }) => (on ? <Typography component="span" fontSize={12} color="warning.dark">（待確認）</Typography> : null);
function DigestList({ title, list, onRef }) {
  if (!list?.length) return null;
  return (
    <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, px: 1.5, py: 1.25, minWidth: 0 }}>
      <Typography fontSize={12.5} fontWeight={650} mb={0.5}>{title}</Typography>
      <Stack component="ul" gap={0.75} sx={{ m: 0, pl: 2.25 }}>
        {list.map((x) => <Typography component="li" key={x.text} fontSize={13.5} lineHeight={1.6}>{x.text}<Pending on={x.pending} /><Refs refs={x.refs} onRef={onRef} /></Typography>)}
      </Stack>
    </Box>
  );
}
function Digest({ d, at, onRef }) {
  const [open, setOpenState] = useState(() => { try { return localStorage.getItem('mi.digest.open') !== '0'; } catch { return true; } });
  const toggle = () => setOpenState((v) => { try { localStorage.setItem('mi.digest.open', v ? '0' : '1'); } catch { /* 略過 */ } return !v; });
  const when = at ? new Date(at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' }) : '';
  return (
    <Paper variant="outlined" component="section" aria-label="本週綜合分析" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
      <ButtonBase onClick={toggle} aria-expanded={open} sx={{ width: '100%', textAlign: 'left', px: 2, py: 1.25, display: 'flex', gap: 1, alignItems: 'center', '&:hover': { bgcolor: 'action.hover' } }}>
        <Tag>AI</Tag>
        <Typography fontWeight={650} fontSize={15} sx={{ flexShrink: 0 }}>本週綜合分析</Typography>
        <Typography fontSize={13} color="text.secondary" noWrap sx={{ flex: 1, minWidth: 0, display: open ? 'none' : 'block' }}>{d.summary}</Typography>
        {open && <Typography fontSize={12} color="text.hint" noWrap sx={{ flex: 1, textAlign: 'right', display: { xs: 'none', sm: 'block' } }}>{when}・引用 {d.cited} 則{d.costUsd != null ? `・US$${Number(d.costUsd).toFixed(2)}` : ''}</Typography>}
        <KeyboardArrowDown fontSize="small" sx={{ color: 'text.hint', transition: 'transform .2s', transform: open ? 'rotate(180deg)' : 'none' }} />
      </ButtonBase>
      <Collapse in={open} unmountOnExit>
        <Stack gap={1.5} sx={{ px: 2, pb: 1.5, pt: 0.25 }}>
          {d.summary && <Typography fontSize={14.5} lineHeight={1.75} sx={{ bgcolor: 'grey.50', borderRadius: 1, px: 1.5, py: 1 }}>{d.summary}</Typography>}
          {!!d.themes?.length && (
            <Box>
              <Typography fontSize={12.5} fontWeight={650} mb={0.75}>跨情報主題</Typography>
              <Stack gap={1}>
                {d.themes.map((t) => (
                  <Box key={t.title} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, px: 1.5, py: 1.25 }}>
                    <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
                      <Typography fontSize={14} fontWeight={650}>{t.title}</Typography>
                      {STANCE_TAG[t.stance] && <Tag tone={STANCE_TAG[t.stance][0]}>{STANCE_TAG[t.stance][1]}</Tag>}
                    </Stack>
                    <Typography fontSize={13.5} lineHeight={1.7} color="text.secondary" mt={0.5}>{t.reason}<Pending on={t.pending} /></Typography>
                    <Refs refs={t.refs} onRef={onRef} />
                  </Box>
                ))}
              </Stack>
            </Box>
          )}
          <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
            <DigestList title="可能受影響" list={d.affected} onRef={onRef} />
            <DigestList title="短期事件" list={d.shortTerm} onRef={onRef} />
            <DigestList title="持續觀察" list={d.watch} onRef={onRef} />
            <DigestList title="建議下一步" list={d.actions} onRef={onRef} />
          </Box>
          <Typography fontSize={11.5} color="text.hint">AI 推論，每點附引用情報；數字只來自引用的情報</Typography>
        </Stack>
      </Collapse>
    </Paper>
  );
}
