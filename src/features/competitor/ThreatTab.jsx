// 威脅預警（競品威脅分析 P0）
// 事件由 Worker 程式偵測（歷次功能檢核比對、電子發票年增率），AI 只歸納威脅與撰寫說明；可能性、影響、可信度與等級由程式依規則計算。
// 呈現：結論優先（最需要處理的威脅＋等級分布＋風險矩陣）→ 威脅清單（預設一行建議，展開看影響、評分、依據）→ 事件時間軸（預設 5 筆）。
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, Link, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { useDevice } from '../../hooks/useDevice';
import { DOC_TABLE_SX } from './doc';
import ExpandMore from '@mui/icons-material/ExpandMore';
import ShieldOutlined from '@mui/icons-material/ShieldOutlined';
import { Section } from './OverviewTab';
import { actionOf, buildActionPlan, linkThreatActions } from './actionPlan';

export const LEVEL = { high: ['高', '#b91c1c', '#fee2e2'], medium: ['中', '#b45309', '#fef3c7'], low: ['低', '#4b5563', '#f3f4f6'] };
export const STATUS = { confirmed: ['已確認', '#1d4ed8', '#dbeafe', '連續兩次以上分析都觀察到，或來自官方統計'], potential: ['潛在', '#b45309', '#fef3c7', '只在最新一次分析觀察到，需下次分析確認'], inferred: ['AI 推論', '#6d28d9', '#ede9fe', '沒有事件依據，只有 AI 推論'] };
export const CHANGE = { new: '新增', upgraded: '升級', downgraded: '降級', unchanged: '' };
export const CATEGORY = { new_feature: '新功能', new_entrant: '新進入者', pricing: '價格策略', exposure: '曝光與流量', user_needs: '使用者需求', industry_trend: '產業趨勢', technology: '技術', regulation: '法規', expansion: '市場擴張', supply_chain: '供應鏈' };
export const FORCE = { rivalry: '現有競爭者', new_entrants: '新進入者', substitutes: '替代品', supplier: '供應商議價', buyer: '顧客議價', environment: '總體環境' };
// 分數區間（與 Worker src/threat/score.js 相同）
export const levelOfScore = (score) => (score >= 15 ? 'high' : score >= 8 ? 'medium' : 'low');
const EVENTS_PREVIEW = 5;

// AI 文字中的 **關鍵字** 轉為粗體（只處理成對標記，其餘原樣顯示）
export function Em({ text }) {
  const parts = String(text || '').split(/\*\*(.+?)\*\*/g);
  return parts.map((t, i) => (i % 2 ? <b key={i}>{t}</b> : <Fragment key={i}>{t}</Fragment>));
}
const Tag = ({ c, label, title }) => <Chip size="small" label={label} title={title} sx={{ height: 20, fontSize: 11.5, fontWeight: 600, borderRadius: 1, color: c[0], bgcolor: c[1], '& .MuiChip-label': { px: 0.75 } }} />;
const No = ({ n, level }) => (
  <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 20, height: 20, px: 0.5, borderRadius: 10, fontSize: 11.5, fontWeight: 700, color: '#fff', bgcolor: LEVEL[level][1], flex: 'none' }}>{n}</Box>
);
const fmtDay = (t) => (t ? String(t).slice(5, 10).replace('-', '/') : '—');
const fmtDate = (t) => (t ? String(t).slice(0, 10).replace(/-/g, '/') : '—');
const NEWS_DATE_TIP = '新聞日期由搜尋引擎提供，可能與原文相差幾天，以原文為準';
const eventDate = (e) => (e.dateEstimated ? `${fmtDay(e.occurredFrom)}–${fmtDay(e.occurredAt)}` : `${e.source === 'tavily_news' && e.occurredAt ? '約 ' : ''}${fmtDay(e.occurredAt)}`);
const dateTip = (e) => (e.dateEstimated ? '推估：前後兩次分析之間' : e.source === 'tavily_news' ? NEWS_DATE_TIP : '');

// 同一則新聞事件（同對象＋同 cluster）由多家媒體報導時合併成一筆：依據連結全部保留、日期取最早
export function mergeNewsEvents(events) {
  const out = []; const byKey = new Map();
  for (const e of events) {
    const k = e.source === 'tavily_news' && e.detail?.cluster ? `${e.subject}|${e.detail.cluster}` : null;
    const prev = k && byKey.get(k);
    if (!prev) { const x = { ...e, ids: [e.id], evidence: [...(e.evidence || [])] }; out.push(x); if (k) byKey.set(k, x); continue; }
    prev.ids.push(e.id);
    for (const ev of e.evidence || []) if (!prev.evidence.some((p) => p.url === ev.url)) prev.evidence.push(ev);
    if (e.occurredAt && (!prev.occurredAt || e.occurredAt < prev.occurredAt)) prev.occurredAt = e.occurredAt;
    if (e.status === 'confirmed') prev.status = 'confirmed';
  }
  return out;
}

function EvidenceLinks({ list }) {
  if (!list?.length) return null;
  return list.map((x, i) => (x.url
    ? <Link key={i} href={x.url} target="_blank" rel="noopener noreferrer" underline="hover" sx={{ fontSize: 12.5, mr: 1 }} title={x.type === 'news' ? x.label : undefined}>{x.type === 'page' ? (x.path === '/' ? '首頁' : x.path || x.label) : x.type === 'news' ? (x.domain || '新聞') : x.label}</Link>
    : <Box key={i} component="span" sx={{ fontSize: 12.5, mr: 1, color: 'text.secondary' }}>{x.label}</Box>));
}

// 產業消費變化的數字只在「市場數據」頁呈現：威脅頁只列事件一行＋前往連結
const MarketLink = ({ onGo }) => <Link component="button" type="button" onClick={onGo} underline="hover" sx={{ fontSize: 12.5, verticalAlign: 'baseline' }} data-testid="ca-threat-market-link">看市場數據 →</Link>;

// 已檢查項目：每個事件來源的實際數字與門檻（Worker 0.26.1 起記錄；沒有事件時說明原因）
const pct = (n) => (n == null ? '—' : `${n > 0 ? '+' : ''}${(n * 100).toFixed(1)}%`);
const num = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
export function checkRows(c) {
  if (!c) return [];
  const rows = [];
  const f = c.feature || {};
  rows.push({ key: 'feature', label: '競品功能變化', value: f.comparableRuns >= f.required ? `可比對的分析 ${f.comparableRuns} 次，穩定升級 ${f.events} 個` : `可比對的分析 ${f.comparableRuns || 0} 次`,
    rule: `至少 ${f.required || 2} 次 Worker 0.25.1 以後的分析`, state: f.events > 0 ? 'hit' : f.comparableRuns >= f.required ? 'clear' : 'wait' });
  if (!c.industriesConfirmed) rows.push({ key: 'industry', label: '消費下滑、新進入者', value: '尚未確認產業', rule: '在「市場數據」確認產業後檢查', state: 'wait' });
  for (const m of c.market || []) rows.push({ key: `m-${m.code}`, label: `消費下滑・${m.name}`, value: m.hasData ? `近 12 個月 ${pct(m.yoyPeriod)}、最新月 ${pct(m.yoyMonth)}` : '沒有電子發票資料',
    rule: `年增率 ≤ ${pct(m.threshold?.yoyPeriod)} 或最新月 ≤ ${pct(m.threshold?.yoyMonth)}`, state: m.triggered ? 'hit' : m.hasData ? 'clear' : 'wait' });
  if (c.errors?.includes('market')) rows.push({ key: 'm-err', label: '消費下滑', value: '市場數據讀取失敗', rule: '', state: 'wait' });
  for (const e of c.entrants || []) rows.push({ key: `e-${e.code}`, label: `新進入者・${e.name}`, value: e.hasData ? `近 12 個月 ${num(e.recent)} 家／前 12 個月 ${num(e.previous)} 家，相對整體 ${e.index == null ? '—' : Number(e.index).toFixed(2)} 倍` : '尚無稅籍設立資料',
    rule: `相對整體 ≥ ${e.threshold} 倍且至少 ${e.minRecent} 家`, state: e.triggered ? 'hit' : e.hasData ? 'clear' : 'wait' });
  if (c.errors?.includes('entrants')) rows.push({ key: 'e-err', label: '新進入者', value: '稅籍設立資料讀取失敗（資料庫可能尚未更新）', rule: '', state: 'wait' });
  if (c.news) {
    const n = c.news;
    rows.push({ key: 'news', label: '新聞（Tavily）',
      value: !n.enabled ? '未啟用（Worker 未設定 Tavily API Key）' : `搜尋 ${n.queries} 次，找到 ${n.found} 則，採用 ${n.used} 則${n.error ? `；${n.error}` : ''}`,
      rule: '確實報導競品或產業具體事件的新聞；單一媒體列為潛在', state: !n.enabled || (n.error && !n.queries) ? 'wait' : n.used > 0 ? 'hit' : 'clear' });
  }
  return rows;
}
const STATE = { hit: ['已觸發', '#b91c1c', '#fee2e2'], clear: ['未達門檻', '#047857', '#d1fae5'], wait: ['無法檢查', '#4b5563', '#f3f4f6'] };
// 表格樣式與分析結果頁相同（DOC_TABLE_SX：灰表頭、格線）；手機改為窄表格（每項一列，不需左右滑動）
const MOBILE_HEAD = { px: 1.5, py: 1, bgcolor: '#f4f3f1', borderBottom: '1px solid #e2e0dc' };
function Checks({ checks }) {
  const { isMobile } = useDevice();
  const rows = checkRows(checks);
  if (!rows.length) return null;
  const state = (r) => <Tag c={STATE[r.state].slice(1)} label={STATE[r.state][0]} />;
  return (
    <Box data-testid="ca-threat-checks">
      <Typography fontSize={13} fontWeight={700} mb={0.75}>已檢查項目</Typography>
      {isMobile ? (
        <Box sx={{ border: '1px solid #e2e0dc', bgcolor: '#fff' }}>
          <Typography fontSize={14} fontWeight={700} sx={MOBILE_HEAD}>項目・實際數字</Typography>
          {rows.map((r) => (
            <Box key={r.key} sx={{ px: 1.5, py: 1.25, borderBottom: '1px solid #e2e0dc', '&:last-child': { borderBottom: 0 } }}>
              <Stack direction="row" gap={1} alignItems="center">{state(r)}<Typography fontSize={14} fontWeight={600}>{r.label}</Typography></Stack>
              <Typography fontSize={13.5} mt={0.5} sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.value}</Typography>
              {r.rule && <Typography fontSize={12.5} color="text.secondary" mt={0.25}>門檻：{r.rule}</Typography>}
            </Box>
          ))}
        </Box>
      ) : (
        <TableContainer sx={DOC_TABLE_SX}>
          <Table size="small">
            <TableHead><TableRow><TableCell sx={{ width: 96 }}>狀態</TableCell><TableCell sx={{ width: 200 }}>項目</TableCell><TableCell>實際數字</TableCell><TableCell sx={{ width: 260 }}>門檻</TableCell></TableRow></TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.key}>
                  <TableCell sx={{ fontWeight: '400 !important' }}>{state(r)}</TableCell>
                  <TableCell>{r.label}</TableCell>
                  <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.value}</TableCell>
                  <TableCell sx={{ color: 'text.secondary !important' }}>{r.rule || '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Box>
  );
}

// 評分：可能性、影響、可信度以 5 格指標呈現
function Meter({ label, value }) {
  return (
    <Stack direction="row" alignItems="center" gap={1}>
      <Typography fontSize={12.5} color="text.secondary" sx={{ width: 44, flex: 'none' }}>{label}</Typography>
      <Stack direction="row" gap="2px">{[1, 2, 3, 4, 5].map((i) => <Box key={i} sx={{ width: 14, height: 8, borderRadius: '2px', bgcolor: i <= value ? '#374151' : '#e5e7eb' }} />)}</Stack>
      <Typography fontSize={12.5} fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
    </Stack>
  );
}

// 5×5 風險矩陣：縱軸可能性、橫軸影響；格內為威脅編號
function Matrix({ threats }) {
  const at = (l, i) => threats.map((t, k) => ({ t, n: k + 1 })).filter((x) => x.t.likelihood === l && x.t.impact === i);
  return (
    <Box data-testid="ca-threat-matrix" sx={{ width: { xs: '100%', md: 280 }, maxWidth: 320, flex: 'none' }}>
      <Box sx={{ display: 'grid', gridTemplateColumns: '18px repeat(5, minmax(0, 1fr))', gap: '2px' }}>
        {[5, 4, 3, 2, 1].map((l) => (
          <Fragment key={l}>
            <Typography fontSize={11} color="text.secondary" sx={{ alignSelf: 'center', textAlign: 'center' }}>{l}</Typography>
            {[1, 2, 3, 4, 5].map((i) => {
              const lv = levelOfScore(l * i); const items = at(l, i);
              return (
                <Box key={i} title={`可能性 ${l} × 影響 ${i} = ${l * i}（${LEVEL[lv][0]}）`} sx={{ height: { xs: 28, sm: 34 }, borderRadius: '4px', bgcolor: LEVEL[lv][2], display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: '2px' }}>
                  {items.map((x) => <No key={x.t.id} n={x.n} level={x.t.level} />)}
                </Box>
              );
            })}
          </Fragment>
        ))}
        <span />
        {[1, 2, 3, 4, 5].map((i) => <Typography key={i} fontSize={11} color="text.secondary" textAlign="center">{i}</Typography>)}
      </Box>
      <Stack direction="row" justifyContent="space-between" sx={{ pl: '20px', mt: 0.25 }}>
        <Typography fontSize={11.5} color="text.secondary">↑ 可能性</Typography>
        <Typography fontSize={11.5} color="text.secondary">影響 →</Typography>
      </Stack>
    </Box>
  );
}

function ThreatItem({ t, n, events, siteName, open, onToggle, onGoMarket, action, onGoResults }) {
  const evs = events.filter((e) => e.ids.some((id) => t.eventIds.includes(id)));
  const who = [...t.siteIds.map(siteName).filter(Boolean), ...(t.markets || []).map((m) => m.name)];
  return (
    <Box sx={{ borderTop: '1px solid #eceae6', '&:first-of-type': { borderTop: 0 } }} data-testid="ca-threat-item">
      <Box sx={{ px: { xs: 1.5, sm: 2 }, py: 1.25 }}>
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
          <No n={n} level={t.level} />
          <Typography fontSize={14.5} fontWeight={700} sx={{ mr: 0.25 }}>{t.name}</Typography>
          <Tag c={LEVEL[t.level].slice(1)} label={`${LEVEL[t.level][0]} ${t.score}`} title="分數＝可能性 × 影響（系統依規則計算）" />
          <Tag c={STATUS[t.status].slice(1, 3)} label={STATUS[t.status][0]} title={STATUS[t.status][3]} />
          {CHANGE[t.change] && <Typography fontSize={12} fontWeight={700} color={t.change === 'downgraded' ? 'text.secondary' : '#b91c1c'}>{t.change === 'upgraded' ? '↑ ' : t.change === 'downgraded' ? '↓ ' : ''}{CHANGE[t.change]}{t.previous && t.change !== 'new' ? `（上期 ${t.previous.score}）` : ''}</Typography>}
        </Stack>
        <Box sx={{ pl: { sm: '28px' }, mt: 0.5 }}>
          {action
            ? <Typography fontSize={13.5} lineHeight={1.7} data-testid="ca-threat-action"><Box component="span" sx={{ color: 'text.secondary', mr: 0.75 }}>對應行動</Box><b>{action.label}</b>{onGoResults && <Link component="button" type="button" onClick={onGoResults} underline="hover" sx={{ fontSize: 12.5, ml: 1, verticalAlign: 'baseline' }}>前往行動清單 →</Link>}</Typography>
            : <Typography fontSize={13.5} lineHeight={1.7}><Box component="span" sx={{ color: 'text.secondary', mr: 0.75 }}>建議</Box><Em text={t.strategy || '—'} /></Typography>}
          <Stack direction="row" alignItems="center" gap={1} mt={0.25} flexWrap="wrap">
            <Typography fontSize={12.5} color="text.secondary">{[who.join('、'), CATEGORY[t.category]].filter(Boolean).join('・')}</Typography>
            <Button size="small" onClick={onToggle} aria-expanded={open} endIcon={<ExpandMore sx={{ transition: 'transform .2s', transform: open ? 'rotate(180deg)' : 'none' }} />}
              sx={{ minWidth: 0, px: 0.75, py: 0, fontSize: 12.5, ml: 'auto' }}>{open ? '收合' : '查看更多'}</Button>
          </Stack>
        </Box>
      </Box>
      {open && (
        <Stack gap={1.25} sx={{ px: { xs: 1.5, sm: 2 }, pb: 1.75, pl: { sm: '44px' } }} data-testid="ca-threat-detail">
          {t.needsVerification && <Typography fontSize={12.5} color="#b45309" fontWeight={600}>待驗證：投入資源前先確認</Typography>}
          <Box component="ul" sx={{ m: 0, pl: 2.25, '& li': { fontSize: 13.5, lineHeight: 1.75 } }}>
            {t.impactText && <li><b>影響：</b><Em text={t.impactText} /></li>}
            {action && t.strategy && <li><b>建議：</b><Em text={t.strategy} /></li>}
            {!!t.features?.length && <li><b>可做的功能：</b>{t.features.join('、')}</li>}
            {t.validation && <li><b>驗證：</b><Em text={t.validation} /></li>}
            <li><b>五力：</b>{FORCE[t.force]}・首次偵測 {fmtDate(t.firstDetectedAt)}</li>
          </Box>
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={{ xs: 1.25, sm: 4 }}>
            <Stack gap={0.5} sx={{ flex: 'none' }}>
              <Meter label="可能性" value={t.likelihood} />
              <Meter label="影響" value={t.impact} />
              <Meter label="可信度" value={t.credibility} />
            </Stack>
            <Box minWidth={0} flex={1}>
              <Typography fontSize={12.5} fontWeight={700} mb={0.25}>依據（{evs.length}）</Typography>
              <Stack gap={0.5}>
                {evs.map((e) => (
                  <Typography key={e.id} fontSize={12.5} lineHeight={1.6}>
                    <Box component="span" title={dateTip(e)} sx={{ color: 'text.secondary', mr: 0.75, fontVariantNumeric: 'tabular-nums' }}>{eventDate(e)}</Box>
                    {e.title}{e.before ? `（${e.before}→${e.after}）` : ''}{e.status === 'potential' ? '・潛在' : ''}
                    <Box component="span" sx={{ ml: 0.75 }}>{e.kind === 'market_decline' && onGoMarket ? <MarketLink onGo={onGoMarket} /> : <EvidenceLinks list={e.evidence} />}</Box>
                  </Typography>
                ))}
              </Stack>
            </Box>
          </Stack>
          <Box component="details" sx={{ fontSize: 12, color: 'text.secondary', '& summary': { cursor: 'pointer', width: 'fit-content' } }}>
            <summary>計分規則</summary>
            <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.25 }}>{t.basis.map((b) => <li key={b}>{b}</li>)}</Box>
          </Box>
        </Stack>
      )}
    </Box>
  );
}

export default function ThreatTab({ api, project: p, ctl = {} }) {
  const [data, setData] = useState(null);
  const [history, setHistory] = useState([]);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState({});
  const [allEvents, setAllEvents] = useState(false);
  const [showMethod, setShowMethod] = useState(false);
  const load = useCallback(async () => {
    try {
      const [d, h] = await Promise.all([api.threats(p.id), api.threatHistory(p.id)]);
      setData(d); setHistory(h); setErr(null);
    } catch (e) { setErr(e); }
  }, [api, p.id]);
  useEffect(() => { load(); }, [load, p.status, p.runNo]);

  const events = useMemo(() => mergeNewsEvents(data?.events || []), [data]);
  const siteName = (id) => p.sites.find((s) => s.id === id)?.name;
  const action = ctl.canRun && (
    <Button size="small" variant={data?.run ? 'outlined' : 'contained'} startIcon={ctl.running ? <CircularProgress size={14} /> : <ShieldOutlined />} disabled={ctl.running || !!ctl.disabledReason || err?.code === 'DB_OUTDATED'}
      onClick={ctl.onRun} title={ctl.disabledReason || ''} data-testid="ca-threat-run">
      {ctl.running ? '分析中' : data?.run ? '重新分析' : '分析威脅'}
    </Button>
  );
  if (!data && !err) return <CircularProgress size={24} />;
  const threats = data?.threats || [];
  const run = data?.run;
  const count = (lv) => threats.filter((t) => t.level === lv).length;
  const top = threats[0];
  const checks = ctl.threatResult?.checks && run && ctl.threatResult.checks.tiRunNo === run.runNo ? ctl.threatResult.checks : null; // 與最新一次威脅分析相同才顯示
  // 威脅對應到分析結果的改善建議（整合行動清單；程式比對，不重新分析）
  const plan = ctl.actions ? buildActionPlan({ items: ctl.actions, threats: linkThreatActions(threats, ctl.threatResult), market: !!ctl.market }) : null;
  const actionFor = (t) => { const a = plan && actionOf(plan, 'threats', t); return a ? { label: `${ctl.market ? '' : `${a.priority} `}${a.title}` } : null; };
  const topAction = top ? actionFor(top) : null;
  const pad = { px: { xs: 1.5, sm: 2 }, py: { xs: 1.5, sm: 1.75 } };
  const shownEvents = allEvents ? events : events.slice(0, EVENTS_PREVIEW);

  return (
    <Stack gap={1.5} data-testid="ca-threats">
      <Section title="威脅預警" extra={action}>
        <Box sx={pad}>
          {err && <Alert severity={err.code === 'DB_OUTDATED' ? 'warning' : 'error'} action={err.code === 'DB_OUTDATED' ? null : <Button color="inherit" size="small" onClick={load}>重新載入</Button>}>{err.message}</Alert>}
          {data?.lastRun?.status === 'failed' && <Alert severity="error" sx={{ mb: 1.25, fontSize: 13 }}>第 {data.lastRun.runNo} 次威脅分析失敗：{data.lastRun.error || '原因不明'}{run ? `（以下為第 ${run.runNo} 次的結果）` : ''}</Alert>}
          {data && !run && (
            <Typography fontSize={13.5} lineHeight={1.75} color="text.secondary">
              {ctl.running ? '威脅分析進行中，完成後會顯示在這裡。' : <>比對歷次分析，找出競品<b>新增或強化的功能</b>與<b>產業消費變化</b>，整理成威脅與因應建議。需要至少兩次 Worker 0.25.1 以後完成的 AI 分析。</>}
              {!ctl.running && ctl.disabledReason ? `（${ctl.disabledReason}）` : ''}
            </Typography>
          )}
          {run && (
            <Stack direction={{ xs: 'column', md: 'row' }} gap={{ xs: 2, md: 3 }} alignItems={{ md: 'flex-start' }}>
              <Stack flex={1} minWidth={0} gap={1.25}>
                <Typography fontSize={15} lineHeight={1.7} data-testid="ca-threat-headline">
                  {top
                    ? <><b style={{ color: LEVEL[top.level][1] }}>優先處理：{top.name}</b>（{LEVEL[top.level][0]} {top.score}・{STATUS[top.status][0]}）<br />{topAction
                      ? <><Box component="span" sx={{ fontSize: 14, color: 'text.secondary' }}>對應行動 </Box><Box component="span" sx={{ fontSize: 14, fontWeight: 700 }}>{topAction.label}</Box></>
                      : <><Box component="span" sx={{ fontSize: 14, color: 'text.secondary' }}>建議 </Box><Box component="span" sx={{ fontSize: 14 }}><Em text={top.strategy} /></Box></>}</>
                    : '這次沒有偵測到需要注意的威脅。'}
                </Typography>
                {!!threats.length && (
                  <Stack direction="row" gap={{ xs: 2, sm: 3 }} flexWrap="wrap" data-testid="ca-threat-stats">
                    {['high', 'medium', 'low'].map((lv) => (
                      <Box key={lv}>
                        <Typography fontSize={22} fontWeight={800} lineHeight={1.2} color={LEVEL[lv][1]} sx={{ fontVariantNumeric: 'tabular-nums' }}>{count(lv)}</Typography>
                        <Typography fontSize={12} color="text.secondary">{LEVEL[lv][0]}風險</Typography>
                      </Box>
                    ))}
                    <Box sx={{ borderLeft: '1px solid #e5e7eb', pl: { xs: 2, sm: 3 } }}>
                      <Typography fontSize={22} fontWeight={800} lineHeight={1.2} sx={{ fontVariantNumeric: 'tabular-nums' }}>{run.newCount}<Box component="span" sx={{ fontSize: 14, color: 'text.secondary', mx: 0.5 }}>/</Box>{run.upgradedCount}</Typography>
                      <Typography fontSize={12} color="text.secondary">本期新增／升級</Typography>
                    </Box>
                  </Stack>
                )}
                <Typography fontSize={12} color="text.secondary">第 {run.runNo} 次威脅分析・依第 {run.analysisRunNo} 次競品分析・{fmtDate(run.finishedAt)}・事件 {events.length || run.eventCount} 個・等級由系統依規則計算</Typography>
                {!threats.length && checks && <Checks checks={checks} />}
              </Stack>
              {!!threats.length && <Matrix threats={threats} />}
            </Stack>
          )}
        </Box>
      </Section>

      {!!threats.length && (
        <Section title={`威脅清單（${threats.length}）`}>
          {threats.map((t, i) => <ThreatItem key={t.id} t={t} n={i + 1} events={events} siteName={siteName} open={!!open[t.id]} onToggle={() => setOpen((o) => ({ ...o, [t.id]: !o[t.id] }))} onGoMarket={ctl.onGoMarket} action={actionFor(t)} onGoResults={ctl.onGoResults} />)}
        </Section>
      )}

      {!!events.length && (
        <Section title={`事件時間軸（${events.length}）`}>
          <Box sx={{ px: { xs: 1.5, sm: 2 }, py: 1 }} data-testid="ca-threat-events">
            {shownEvents.map((e) => (
              <Stack key={e.id} direction="row" gap={1.5} alignItems="baseline" sx={{ py: 0.75, borderTop: '1px solid #f1f0ee', '&:first-of-type': { borderTop: 0 } }}>
                <Typography fontSize={12.5} color="text.secondary" sx={{ width: 84, flex: 'none', fontVariantNumeric: 'tabular-nums' }} title={dateTip(e)}>{eventDate(e)}</Typography>
                <Box minWidth={0} flex={1}>
                  <Typography fontSize={13.5} lineHeight={1.6}>
                    {e.title}{e.before ? <Box component="span" sx={{ color: 'text.secondary' }}>（{e.before}→<b>{e.after}</b>）</Box> : e.after && !(e.kind === 'market_decline' && ctl.onGoMarket) ? <Box component="span" sx={{ color: 'text.secondary' }}>（<b>{e.after}</b>）</Box> : null}
                    {' '}<Tag c={STATUS[e.status].slice(1, 3)} label={STATUS[e.status][0]} title={STATUS[e.status][3]} />
                    <Box component="span" sx={{ ml: 1 }}>{e.kind === 'market_decline' && ctl.onGoMarket ? <MarketLink onGo={ctl.onGoMarket} /> : <EvidenceLinks list={e.evidence} />}</Box>
                  </Typography>
                  {(e.kind === 'new_registrations' || e.source === 'tavily_news') && e.detail?.note && <Typography fontSize={12} color="text.secondary" lineHeight={1.6}>{e.detail.note}</Typography>}
                </Box>
              </Stack>
            ))}
            {events.length > EVENTS_PREVIEW && (
              <Button size="small" onClick={() => setAllEvents((v) => !v)} endIcon={<ExpandMore sx={{ transform: allEvents ? 'rotate(180deg)' : 'none' }} />} sx={{ mt: 0.5, px: 0.75, fontSize: 12.5, display: 'flex', ml: 'auto' }}>
                {allEvents ? '收合' : `查看更多（${events.length - EVENTS_PREVIEW}）`}
              </Button>
            )}
          </Box>
        </Section>
      )}

      {history.length >= 2 && history.some((h) => h.high + h.medium + h.low > 0) && ( // 每一期都是 0 個威脅時不顯示（「已檢查項目」已說明原因）
        <Section title="各期威脅數">
          <Box sx={{ ...pad, ...DOC_TABLE_SX }} data-testid="ca-threat-history">
            <TableContainer>
              <Table size="small">
                <TableHead><TableRow><TableCell>威脅分析</TableCell><TableCell sx={{ width: { xs: 56, sm: 120 } }}>高</TableCell><TableCell sx={{ width: { xs: 56, sm: 120 } }}>中</TableCell><TableCell sx={{ width: { xs: 56, sm: 120 } }}>低</TableCell></TableRow></TableHead>
                <TableBody>
                  {history.slice().reverse().map((h) => (
                    <TableRow key={h.runNo}>
                      <TableCell>第 {h.runNo} 次・{fmtDay(h.finishedAt)}</TableCell>
                      {['high', 'medium', 'low'].map((lv) => (
                        <TableCell key={lv} sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: `${h[lv] > 0 ? 700 : 400} !important`, color: h[lv] > 0 ? `${LEVEL[lv][1]} !important` : 'text.disabled !important' }}>{h[lv]}</TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Box>
        </Section>
      )}

      {data && (
        <Section title="評分方式" open={showMethod} onToggle={() => setShowMethod((v) => !v)}>
          <Stack gap={1.25} sx={pad}>
            {threats.length > 0 && checks && <Checks checks={checks} />}
            <Box component="ul" sx={{ m: 0, pl: 2.25, '& li': { fontSize: 13, lineHeight: 1.75 } }}>
              <li><b>分數＝可能性 × 影響</b>：高 15–25、中 8–14、低 1–7</li>
              <li><b>可能性</b>：已確認 5、只在最新一次觀察到 3、單一來源潛在 2、只有 AI 推論 1</li>
              <li><b>影響</b>：基礎 1；產業重要功能、我方未完整提供、2 個以上競品或產業層級、變化幅度大各 +1</li>
              <li><b>可信度</b>：最佳來源等級，多個來源 +1；2 以下最高只列為中並標示待驗證</li>
              <li><b>功能變化</b>只認穩定的升級（之前都沒有、之後都維持）；新聞提及次數或搜尋熱度不視為市占率</li>
              <li><b>新聞</b>：以競品名稱與產業組合關鍵字搜尋近一個月台灣新聞（Tavily），由 AI 判斷是否確實報導具體事件；可信度等級 3，單一媒體列為潛在，2 家以上媒體報導同一事件可信度 +1；只保存標題、摘要與連結</li>
              <li><b>新進入者</b>：稅籍登記設立日期，近 12 個月新設立家數 ÷ 前 12 個月，再除以全部行業同期比值 ≥ 1.15，且近 12 個月至少 30 家（資料只含營業中店家）</li>
            </Box>
            {data.sources.map((s) => (
              <Typography key={s.key} fontSize={12.5} color="text.secondary" lineHeight={1.7}>
                {s.url ? <Link href={s.url} target="_blank" rel="noopener noreferrer" underline="hover">{s.name}</Link> : <Box component="span" sx={{ color: 'text.primary' }}>{s.name}</Box>}
                ・等級 {s.tier}・{s.method}
              </Typography>
            ))}
          </Stack>
        </Section>
      )}
    </Stack>
  );
}
