// 威脅預警（競品威脅分析 P0）
// 事件由 Worker 程式偵測（歷次功能檢核比對、電子發票年增率），AI 只歸納威脅與撰寫說明；可能性、影響、可信度與等級由程式依規則計算。
// 呈現：白話摘要＋各等級數量 → 風險排行（可展開的事件卡片：競品動態、我方影響、建議行動、查證狀態；證據收合）→ 其他偵測事件（收合）→ 進階分析（風險矩陣、評分明細、五力、各期趨勢、評分方式；收合）
// 展開、收合只在畫面上，不重新呼叫 API 或 AI；關聯由程式比對（threatLinks.js）
import { PriceChanges } from './PricingBlocks';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Link, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { useDevice } from '../../hooks/useDevice';
import { DOC_TABLE_SX } from './doc';
import ExpandMore from '@mui/icons-material/ExpandMore';
import ShieldOutlined from '@mui/icons-material/ShieldOutlined';
import { Section } from './OverviewTab';
import { actionOf, buildActionPlan, linkThreatActions } from './actionPlan';
import { ownStatusOf, unlinkedEvents, vocLinksOf } from './threatLinks';
import { Card, TONE, Tag } from './ui';

export const LEVEL = { high: ['高', TONE.negative.fg, TONE.negative.bg], medium: ['中', TONE.caution.fg, TONE.caution.bg], low: ['低', TONE.neutral.fg, TONE.neutral.bg] };
export const STATUS = { confirmed: ['已確認', TONE.info.fg, TONE.info.bg, '連續兩次以上分析都觀察到，或來自官方統計'], potential: ['待確認', TONE.caution.fg, TONE.caution.bg, '單一來源或只在最新一次分析觀察到，尚未確認'], inferred: ['AI 推論', TONE.ai.fg, TONE.ai.bg, '沒有事件依據，只有 AI 推論'] };
export const CHANGE = { new: '新增', upgraded: '升級', downgraded: '降級', unchanged: '' };
export const CATEGORY = { new_feature: '新功能', new_entrant: '新進入者', pricing: '價格策略', exposure: '曝光與流量', user_needs: '使用者需求', industry_trend: '產業趨勢', technology: '技術', regulation: '法規', expansion: '市場擴張', supply_chain: '供應鏈' };
export const FORCE = { rivalry: '現有競爭者', new_entrants: '新進入者', substitutes: '替代品', supplier: '供應商議價', buyer: '顧客議價', environment: '總體環境' };
// 分數區間（與 Worker src/threat/score.js 相同）
export const levelOfScore = (score) => (score >= 15 ? 'high' : score >= 8 ? 'medium' : 'low');

// AI 文字中的 **關鍵字** 轉為粗體（只處理成對標記，其餘原樣顯示）
// 舊資料開頭的「若確認／若屬實」不顯示（確定程度由狀態標籤表示）
export function Em({ text }) {
  const parts = String(text || '').replace(/^(若確認|若屬實|如果屬實|如確認)[，,、\s]*/, '').split(/\*\*(.+?)\*\*/g);
  return parts.map((t, i) => (i % 2 ? <b key={i}>{t}</b> : <Fragment key={i}>{t}</Fragment>));
}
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

// 新聞來源顯示媒體名稱（常見台灣媒體；其他顯示網域）
const MEDIA = { 'udn.com': '聯合新聞網', 'travel.udn.com': '聯合新聞網旅遊', 'money.udn.com': '經濟日報', 'ctee.com.tw': '工商時報', 'moneydj.com': 'MoneyDJ', 'cna.com.tw': '中央社', 'ltn.com.tw': '自由時報', 'ec.ltn.com.tw': '自由財經',
  'chinatimes.com': '中時新聞網', 'ettoday.net': 'ETtoday', 'setn.com': '三立新聞網', 'tvbs.com.tw': 'TVBS', 'cardu.com.tw': '卡優新聞網', 'businesstoday.com.tw': '今周刊', 'cw.com.tw': '天下雜誌', 'bnext.com.tw': '數位時代',
  'storm.mg': '風傳媒', 'nownews.com': 'NOWnews', 'mirrormedia.mg': '鏡週刊', 'cnyes.com': '鉅亨網', 'news.cnyes.com': '鉅亨網', 'yahoo.com': 'Yahoo 新聞', 'tw.news.yahoo.com': 'Yahoo 新聞', 'pts.org.tw': '公視新聞', 'rti.org.tw': '中央廣播電臺' };
export const mediaName = (domain) => { const d = String(domain || '').replace(/^www\./, ''); return MEDIA[d] || MEDIA[d.split('.').slice(-2).join('.')] || MEDIA[d.split('.').slice(-3).join('.')] || d || '新聞'; };
// 頁面依據顯示頁面名稱（標題第一段），沒有標題才顯示路徑
const pageName = (x) => { const t = String(x.label || '').split(/[｜|–—]| - /)[0].trim(); return t && t !== '擷取頁面' ? t : x.path === '/' ? '首頁' : x.path || '頁面'; };
function EvidenceLinks({ list }) {
  if (!list?.length) return null;
  return list.map((x, i) => (x.url
    ? <Link key={i} href={x.url} target="_blank" rel="noopener noreferrer" underline="hover" sx={{ fontSize: 12.5, mr: 1 }} title={x.type === 'news' ? x.label : x.type === 'page' ? x.url || x.path : undefined}>{x.type === 'page' ? pageName(x) : x.type === 'news' ? mediaName(x.domain) : x.label}</Link>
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
      rule: '確實報導競品或產業具體事件的新聞；單一媒體列為待確認', state: !n.enabled || (n.error && !n.queries) ? 'wait' : n.used > 0 ? 'hit' : 'clear' });
  }
  return rows;
}
const STATE = { hit: ['已觸發', TONE.negative.fg, TONE.negative.bg], clear: ['未達門檻', TONE.positive.fg, TONE.positive.bg], wait: ['無法檢查', TONE.neutral.fg, TONE.neutral.bg] };
// 表格樣式與分析結果頁相同（DOC_TABLE_SX：灰表頭、格線）；手機改為窄表格（每項一列，不需左右滑動）
const MOBILE_HEAD = { px: 1.5, py: 1, bgcolor: '#f3f4f6', borderBottom: '1px solid #e5e7eb' };
function Checks({ checks }) {
  const { isMobile } = useDevice();
  const rows = checkRows(checks);
  if (!rows.length) return null;
  const state = (r) => <Tag c={STATE[r.state].slice(1)} label={STATE[r.state][0]} />;
  return (
    <Box data-testid="ca-threat-checks">
      <Typography fontSize={13.5} fontWeight={700} mb={0.75}>已檢查項目</Typography>
      {isMobile ? (
        <Box sx={{ border: '1px solid #e5e7eb', bgcolor: '#fff' }}>
          <Typography fontSize={14.5} fontWeight={700} sx={MOBILE_HEAD}>項目・實際數字</Typography>
          {rows.map((r) => (
            <Box key={r.key} sx={{ px: 1.5, py: 1.25, borderBottom: '1px solid #e5e7eb', '&:last-child': { borderBottom: 0 } }}>
              <Stack direction="row" gap={1} alignItems="center">{state(r)}<Typography fontSize={14.5} fontWeight={600}>{r.label}</Typography></Stack>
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

// 評分：事件確定度、影響程度、來源可信度以 5 格分段條呈現
const METER_C = { likelihood: TONE.brand.fg, impact: TONE.caution.fg, credibility: TONE.positive.fg };
function Meter({ label, value, color = '#374151', note }) {
  return (
    <Box>
      <Stack direction="row" alignItems="center" gap={1}>
        <Typography fontSize={12.5} color="text.secondary" sx={{ width: 64, flex: 'none' }}>{label}</Typography>
        <Stack direction="row" gap="3px" flex={1} sx={{ maxWidth: 220 }}>{[1, 2, 3, 4, 5].map((i) => <Box key={i} sx={{ flex: 1, height: 8, borderRadius: '2px', bgcolor: i <= value ? color : '#e5e7eb' }} />)}</Stack>
        <Typography fontSize={12.5} fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums', width: 26 }}>{value}/5</Typography>
      </Stack>
      {note && <Typography fontSize={12.5} color="text.secondary" lineHeight={1.7} sx={{ pl: '72px' }}>{note}</Typography>}
    </Box>
  );
}

// 評分依據：新版為 { rules, explain, detail }；舊版只有規則字串，改寫成白話說明
const TIER_TEXT = (n) => (n >= 5 ? '實際擷取的網站頁面或政府統計' : n >= 3 ? '新聞媒體' : '來源等級較低');
export function basisOf(basis) {
  if (basis && !Array.isArray(basis)) return { explain: basis.explain || {}, detail: basis.detail || {} };
  const rules = Array.isArray(basis) ? basis.map(String) : [];
  const after = (re) => { const r = rules.find((x) => re.test(x)); return r ? r.replace(/^[^：]*：/, '') : ''; };
  const plus = rules.filter((x) => /^影響 \+1：/.test(x)).map((x) => x.replace(/^影響 \+1：/, '').replace(/（.*?）/, ''));
  const cred = after(/^可信度/); const tier = Number((cred.match(/等級 (\d)/) || [])[1]);
  return {
    explain: {
      likelihood: after(/^可能性/).replace('已確認事件（連續兩次分析或官方統計）', '連續兩次分析都看到，或來自政府統計').replace(/的潛在事件$/, '，尚未核對競品官網'),
      impact: plus.length ? plus.join('；') : (rules.length ? '沒有加分條件' : ''),
      credibility: tier ? `${TIER_TEXT(tier)}${/多個來源/.test(cred) ? '，多個來源互相印證' : ''}` : '',
    },
    detail: {},
  };
}

// 依據事件摘要：日期區間、報導數與媒體數（新聞）
function eventSummary(evs) {
  if (!evs.length) return '';
  const days = evs.map((e) => e.occurredAt).filter(Boolean).sort();
  const range = days.length ? (days[0] === days.at(-1) ? fmtDay(days[0]) : `${fmtDay(days[0])}–${fmtDay(days.at(-1))}`) : '';
  const news = evs.filter((e) => e.source === 'tavily_news');
  if (news.length) {
    const links = news.flatMap((e) => (e.evidence || []).filter((x) => x.url)).length;
    const media = new Set(news.flatMap((e) => (e.evidence || []).map((x) => x.domain && mediaName(x.domain)).filter(Boolean))).size;
    return [range, `${Math.max(links, news.length)} 則報導${media ? `（${media} 家媒體）` : ''}`].filter(Boolean).join('・');
  }
  return range;
}

// 一列：左側標題、右側內容（手機改為上下排列）
const Row = ({ label, children, testId }) => (
  <Stack direction={{ xs: 'column', sm: 'row' }} gap={{ xs: 0, sm: 1.25 }} data-testid={testId}>
    <Typography fontSize={13.5} color="text.secondary" sx={{ width: { sm: 72 }, flex: 'none', lineHeight: 1.7 }}>{label}</Typography>
    <Box minWidth={0} flex={1} sx={{ fontSize: 13.5, lineHeight: 1.7 }}>{children}</Box>
  </Stack>
);
const KIND_TAG = { fact: ['事實', TONE.info.fg, TONE.info.bg], inference: ['推論', TONE.ai.fg, TONE.ai.bg], gap: ['待確認', TONE.caution.fg, TONE.caution.bg] };
const Kind = ({ k }) => <Box component="span" sx={{ mr: 0.75, verticalAlign: 'middle' }}><Tag c={KIND_TAG[k].slice(1)} label={KIND_TAG[k][0]} /></Box>;
const levelChip = (t) => `${t.level === 'low' ? '觀察' : `${LEVEL[t.level][0]}風險`} ${t.score}/25`;

// 5×5 風險矩陣：縱軸事件確定度、橫軸影響程度；格內淡色數字為分數、圓點為事件編號（可點選）
function Matrix({ threats, numOf, sel, onPick }) {
  const at = (l, i) => threats.filter((t) => t.likelihood === l && t.impact === i);
  return (
    <Box data-testid="ca-threat-matrix" sx={{ width: '100%', maxWidth: 440 }}>
      <Stack direction="row" gap={0.5}>
        <Typography fontSize={12.5} color="text.secondary" sx={{ writingMode: 'vertical-rl', letterSpacing: '2px', alignSelf: 'center' }}>事件確定度</Typography>
        <Box flex={1} minWidth={0}>
          <Box sx={{ display: 'grid', gridTemplateColumns: '16px repeat(5, minmax(0, 1fr))', gap: '4px' }}>
            {[5, 4, 3, 2, 1].map((l) => (
              <Fragment key={l}>
                <Typography fontSize={12.5} color="text.secondary" sx={{ alignSelf: 'center', textAlign: 'center' }}>{l}</Typography>
                {[1, 2, 3, 4, 5].map((i) => {
                  const lv = levelOfScore(l * i); const items = at(l, i);
                  return (
                    <Box key={i} title={`事件確定度 ${l} × 影響 ${i} = ${l * i}（${LEVEL[lv][0]}）`} sx={{ position: 'relative', aspectRatio: '1 / 1', borderRadius: '6px', bgcolor: LEVEL[lv][2], display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', alignContent: 'center', gap: '3px' }}>
                      <Typography component="span" sx={{ position: 'absolute', top: 3, left: 5, fontSize: 11.5, color: 'rgba(0,0,0,.35)', fontVariantNumeric: 'tabular-nums' }}>{l * i}</Typography>
                      {items.map((t) => {
                        const on = sel === t.id;
                        return (
                          <Box key={t.id} component="button" type="button" onClick={() => onPick(t.id)} aria-pressed={on} aria-label={`${numOf.get(t.id)}. ${t.name}（${levelChip(t)}）`} data-testid="ca-threat-dot"
                            sx={{ border: 0, p: 0, cursor: 'pointer', width: { xs: 24, sm: 28 }, height: { xs: 24, sm: 28 }, borderRadius: '50%', bgcolor: LEVEL[t.level][1], color: '#fff', fontSize: 12.5, fontWeight: 700, boxShadow: on ? `0 0 0 3px #fff, 0 0 0 5px ${LEVEL[t.level][1]}` : 'none', '&:focus-visible': { outline: '2px solid #111827', outlineOffset: 2 } }}>{numOf.get(t.id)}</Box>
                        );
                      })}
                    </Box>
                  );
                })}
              </Fragment>
            ))}
            <span />
            {[1, 2, 3, 4, 5].map((i) => <Typography key={i} fontSize={12.5} color="text.secondary" textAlign="center">{i}</Typography>)}
          </Box>
          <Typography fontSize={12.5} color="text.secondary" textAlign="center" mt={0.25}>影響程度 →</Typography>
        </Box>
      </Stack>
      <Stack direction="row" gap={1.5} justifyContent="center" mt={1}>
        {[['high', '15–25'], ['medium', '8–14'], ['low', '1–7']].map(([lv, r]) => <Stack key={lv} direction="row" alignItems="center" gap={0.5}><Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: LEVEL[lv][1] }} /><Typography fontSize={12.5} color="text.secondary">{LEVEL[lv][0]} {r}</Typography></Stack>)}
      </Stack>
    </Box>
  );
}

// 證據時間軸：日期、標題、狀態、媒體連結；預設 3 筆
function Timeline({ evs, siteName, onGoMarket }) {
  const [all, setAll] = useState(false);
  const list = [...evs].sort((a, b) => String(b.occurredAt || '').localeCompare(String(a.occurredAt || '')));
  const shown = all ? list : list.slice(0, 3);
  if (!list.length) return <Typography fontSize={12.5} color="text.secondary">沒有可用的事件依據</Typography>;
  return (
    <Box data-testid="ca-threat-timeline">
      {shown.map((e, i) => (
        <Stack key={e.id} direction="row" gap={1.25}>
          <Stack alignItems="center" sx={{ width: 10, flex: 'none' }}>
            <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: e.status === 'confirmed' ? '#1d4ed8' : '#9ca3af', mt: '7px' }} />
            {i < shown.length - 1 && <Box sx={{ width: '1px', flex: 1, bgcolor: '#e5e7eb' }} />}
          </Stack>
          <Box minWidth={0} pb={1.25}>
            <Typography fontSize={12.5} color="text.secondary" title={dateTip(e)} sx={{ fontVariantNumeric: 'tabular-nums' }}>{eventDate(e)}{e.status === 'potential' ? '・待確認' : e.status === 'confirmed' ? '・已確認' : ''}</Typography>
            <Typography fontSize={13.5} lineHeight={1.7}>
              {e.title}{e.before ? <Box component="span" sx={{ color: 'text.secondary' }}>（{siteName(e.siteId) ? `${siteName(e.siteId)}：` : ''}{e.before} → <b>{e.after}</b>）</Box> : null}
            </Typography>
            <Box>{e.kind === 'market_decline' && onGoMarket ? <MarketLink onGo={onGoMarket} /> : <EvidenceLinks list={e.evidence} />}</Box>
          </Box>
        </Stack>
      ))}
      {list.length > 3 && <Button size="small" onClick={() => setAll((v) => !v)} endIcon={<ExpandMore sx={{ transform: all ? 'rotate(180deg)' : 'none' }} />} sx={{ px: 0.75, fontSize: 12.5 }}>{all ? '收合' : `展開其餘 ${list.length - 3} 則`}</Button>}
    </Box>
  );
}

// 本期變化：新增、升級（上期分數）、降級
function ChangeText({ t }) {
  if (!CHANGE[t.change]) return null;
  // 只有升級用負向色；新增、降級用一般文字色（避免一般動態看起來像警示）
  return <Box component="span" sx={{ color: t.change === 'upgraded' ? TONE.negative.fg : 'text.secondary', fontWeight: 600, whiteSpace: 'nowrap' }}>{t.change === 'upgraded' ? '↑ ' : t.change === 'downgraded' ? '↓ ' : ''}本期{CHANGE[t.change]}{t.previous && t.change !== 'new' ? `（上期 ${t.previous.score}）` : ''}</Box>;
}

// 事件卡片：標題列（編號、名稱、對象・類別・本期變化、等級）；展開後依序呈現競品動態（事實）→ 我方影響（推論）→ 建議行動 → 查證狀態，證據收合
function ThreatCard({ t, n, open, onToggle, events, siteName, hasOwn, onGoMarket, action, onGoResults, voc }) {
  const [showEv, setShowEv] = useState(false);
  const evs = events.filter((e) => e.ids.some((id) => t.eventIds.includes(id)));
  const { explain, detail } = basisOf(t.basis);
  const what = detail.change || evs.slice(0, 2).map((e) => e.title).join('；');
  const summary = eventSummary(evs);
  const own = hasOwn ? ownStatusOf(explain.impact, Array.isArray(t.basis) ? t.basis : t.basis?.rules || []) : null;
  const vocs = vocLinksOf(t, voc);
  const marketish = ['new_entrant', 'industry_trend'].includes(t.category) || evs.some((e) => e.kind === 'market_decline' || e.kind === 'new_registrations');
  const linkSx = { fontSize: 12.5, verticalAlign: 'baseline' };
  return (
    <Box id={`ca-threat-${t.id}`} data-testid="ca-threat-item" sx={{ borderTop: '1px solid #e5e7eb', '&:first-of-type': { borderTop: 0 }, scrollMarginTop: 72 }}>
      <Box component="button" type="button" onClick={onToggle} aria-expanded={open} data-testid="ca-threat-row"
        sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer', display: 'flex', alignItems: 'flex-start', gap: 1, py: 1.25, px: { xs: 0.5, sm: 1 }, borderRadius: 1, '&:hover': { bgcolor: TONE.neutral.surface }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
        <Box sx={{ mt: '2px' }}><No n={n} level={t.level} /></Box>
        <Box flex={1} minWidth={0}>
          <Typography fontSize={14.5} fontWeight={700} lineHeight={1.45}>{t.name}</Typography>
          <Typography fontSize={12.5} color="text.secondary" lineHeight={1.6}>
            {CATEGORY[t.category]}{CHANGE[t.change] && <>・<ChangeText t={t} /></>}
          </Typography>
        </Box>
        <Box sx={{ mt: '2px', flex: 'none' }}><Tag c={LEVEL[t.level].slice(1)} label={levelChip(t)} title="分數＝事件確定度 × 影響程度：低 1–7、中 8–14、高 15–25；評分細節在「進階分析」" /></Box>
        <ExpandMore sx={{ fontSize: 18, color: 'text.secondary', mt: '2px', flex: 'none', transition: 'transform .2s', transform: open ? 'rotate(180deg)' : 'none' }} />
      </Box>
      {open && (
        <Stack gap={0.75} sx={{ pl: { xs: 0.5, sm: '38px' }, pr: { xs: 0.5, sm: 1 }, pb: 1.75 }} data-testid="ca-threat-body">
          <Row label="競品動態" testId="ca-threat-what">
            <Kind k="fact" />{what || t.name}{summary && <Box component="span" sx={{ color: 'text.secondary', ml: 0.75, fontSize: 12.5, whiteSpace: 'nowrap' }}>{summary}</Box>}
          </Row>
          <Row label={hasOwn ? '我方影響' : '市場影響'} testId="ca-threat-impact">
            {t.impactText ? <><Kind k="inference" /><Em text={t.impactText} /></> : <><Kind k="gap" />影響待確認，資料不足以判斷</>}
            {own && <Box sx={{ mt: 0.25 }}><Tag tone={own === 'lacks' ? 'negative' : 'positive'} label={own === 'has' ? '我方：已提供' : '我方：未完整提供'} data-testid="ca-threat-own" /></Box>}
          </Row>
          <Row label="建議行動" testId="ca-threat-action">
            {action
              ? <><b>{action.label}</b>{onGoResults && <Link component="button" type="button" onClick={onGoResults} underline="hover" sx={{ ...linkSx, ml: 1 }}>前往行動清單 →</Link>}<Box sx={{ color: 'text.secondary', fontSize: 12.5 }}>已列入行動清單，不另外建議</Box></>
              : <><Em text={t.strategy || '—'} />{detail.owner && <Box component="span" sx={{ color: 'text.secondary' }}>（{detail.owner}）</Box>}{t.validation && <Box sx={{ color: 'text.secondary', fontSize: 12.5 }}><b>成效指標：</b><Em text={t.validation} /></Box>}</>}
            {!!t.features?.length && <Box sx={{ color: 'text.secondary', fontSize: 12.5 }}><b>可做的功能：</b>{t.features.join('、')}</Box>}
          </Row>
          <Row label="查證狀態" testId="ca-threat-verify">
            <Box component="span" sx={{ mr: 0.75, verticalAlign: 'middle' }}><Tag c={STATUS[t.status].slice(1, 3)} label={STATUS[t.status][0]} /></Box>
            {detail.gap ? <>{detail.gap}</> : <Box component="span" sx={{ color: 'text.secondary' }}>{STATUS[t.status][3]}</Box>}
          </Row>
          {/* 證據（收合）、相關口碑與市場數據（只並列，不代表因果） */}
          <Stack direction="row" gap={1.5} flexWrap="wrap" alignItems="center" sx={{ pl: { sm: '82px' } }} data-testid="ca-threat-links">
            <Link component="button" type="button" onClick={() => setShowEv((v) => !v)} aria-expanded={showEv} underline="hover" sx={linkSx} data-testid="ca-threat-evidence-toggle">
              {showEv ? '收合證據' : `看證據（${evs.length}）`}
            </Link>
            {vocs.map((v) => (onGoMarket
              ? <Link key={v.topic} component="button" type="button" onClick={onGoMarket} underline="hover" sx={linkSx}>口碑・{v.topic}：消費者 {v.sources}（負面 {v.negative}）</Link>
              : <Box key={v.topic} component="span" sx={{ fontSize: 12.5, color: 'text.secondary' }}>口碑・{v.topic}：消費者 {v.sources}（負面 {v.negative}）</Box>))}
            {marketish && onGoMarket && <MarketLink onGo={onGoMarket} />}
          </Stack>
          {showEv && <Box sx={{ pl: { sm: '82px' }, pt: 0.5 }}><Timeline evs={evs} siteName={siteName} onGoMarket={onGoMarket} /></Box>}
        </Stack>
      )}
    </Box>
  );
}

// 進階分析・評分明細：每個事件的確定度 × 影響＝分數、來源可信度、五力歸屬與評分依據
function ScoreList({ threats, numOf }) {
  return (
    <Stack gap={1.25} data-testid="ca-threat-score">
      {threats.map((t) => {
        const { explain } = basisOf(t.basis);
        return (
          <Box key={t.id} data-testid="ca-threat-detail">
            <Stack direction="row" gap={1} alignItems="center">
              <No n={numOf.get(t.id)} level={t.level} />
              <Typography fontSize={13.5} fontWeight={600} flex={1} minWidth={0} noWrap title={t.name}>{t.name}</Typography>
              <Typography fontSize={13.5} fontWeight={700} color={LEVEL[t.level][1]} sx={{ fontVariantNumeric: 'tabular-nums', flex: 'none' }}>{t.score}/25</Typography>
            </Stack>
            <Stack gap={0.25} sx={{ pl: '28px', mt: 0.5 }}>
              <Meter label="事件確定度" value={t.likelihood} color={METER_C.likelihood} note={explain.likelihood} />
              <Meter label="影響程度" value={t.impact} color={METER_C.impact} note={explain.impact} />
              <Meter label="來源可信度" value={t.credibility} color={METER_C.credibility} note={explain.credibility} />
              <Typography fontSize={12.5} color="text.secondary">{[FORCE[t.force] && `五力：${FORCE[t.force]}`, `首次偵測 ${fmtDate(t.firstDetectedAt)}`].filter(Boolean).join('・')}</Typography>
            </Stack>
          </Box>
        );
      })}
    </Stack>
  );
}

const SubTitle = ({ children }) => <Typography fontSize={14.5} fontWeight={700} mb={1}>{children}</Typography>;

// 各期威脅數：小型堆疊長條（高、中、低）
function HistoryBars({ history }) {
  const rows = history.slice(-12);
  const max = Math.max(1, ...rows.map((h) => h.high + h.medium + h.low));
  return (
    <Box data-testid="ca-threat-history">
      <Stack direction="row" gap={1} alignItems="flex-end" sx={{ height: 120 }}>
        {rows.map((h) => (
          <Stack key={h.runNo} alignItems="center" flex={1} maxWidth={56} title={`第 ${h.runNo} 次・${fmtDay(h.finishedAt)}：高 ${h.high}、中 ${h.medium}、低 ${h.low}`} data-testid="ca-threat-history-bar">
            <Typography fontSize={11.5} sx={{ fontVariantNumeric: 'tabular-nums' }}>{h.high + h.medium + h.low}</Typography>
            <Stack sx={{ width: '70%', height: `${((h.high + h.medium + h.low) / max) * 88}px`, borderRadius: '3px', overflow: 'hidden' }}>
              {['high', 'medium', 'low'].map((lv) => h[lv] > 0 && <Box key={lv} sx={{ flex: h[lv], bgcolor: LEVEL[lv][1] }} />)}
            </Stack>
          </Stack>
        ))}
      </Stack>
      {/* 標籤一律直排（第／N／次），次數多或位數不同時對齊一致 */}
      <Stack direction="row" gap={1} mt={0.5}>{rows.map((h) => (
        <Stack key={h.runNo} flex={1} maxWidth={56} alignItems="center" aria-label={`第 ${h.runNo} 次`}>
          {['第', h.runNo, '次'].map((x, i) => <Typography key={i} fontSize={11.5} lineHeight={1.35} color="text.secondary" aria-hidden sx={{ fontVariantNumeric: 'tabular-nums' }}>{x}</Typography>)}
        </Stack>
      ))}</Stack>
    </Box>
  );
}

export default function ThreatTab({ api, project: p, ctl = {}, pricing = null }) {
  const [data, setData] = useState(null);
  const [history, setHistory] = useState([]);
  const [err, setErr] = useState(null);
  const [openIds, setOpenIds] = useState(null); // null＝預設展開第一名
  const [showOther, setShowOther] = useState(false);
  const [showAdv, setShowAdv] = useState(false);
  const load = useCallback(async () => {
    try {
      const [d, h] = await Promise.all([api.threats(p.id), api.threatHistory(p.id)]);
      setData(d); setHistory(h); setErr(null);
    } catch (e) { setErr(e); }
  }, [api, p.id]);
  useEffect(() => { load(); }, [load, p.status, p.runNo]);

  const events = useMemo(() => mergeNewsEvents(data?.events || []), [data]);
  const siteName = (id) => p.sites.find((s) => s.id === id)?.name;
  const hasOwn = p.sites.some((s) => s.isOwn);
  const action = ctl.canRun && (
    <Button size="small" variant={data?.run ? 'outlined' : 'contained'} startIcon={ctl.running ? <CircularProgress size={14} /> : <ShieldOutlined />} disabled={ctl.running || !!ctl.disabledReason || err?.code === 'DB_OUTDATED'}
      onClick={ctl.onRun} title={ctl.disabledReason || ''} data-testid="ca-threat-run">
      {ctl.running ? '分析中' : data?.run ? '重新分析' : '分析威脅'}
    </Button>
  );
  if (!data && !err) return <CircularProgress size={24} />;
  const threats = data?.threats || []; // Worker 已依分數排序
  const run = data?.run;
  const count = (lv) => threats.filter((t) => t.level === lv).length;
  const top = threats[0];
  const checks = ctl.threatResult?.checks && run && ctl.threatResult.checks.tiRunNo === run.runNo ? ctl.threatResult.checks : null; // 與最新一次威脅分析相同才顯示
  // 威脅對應到分析結果的改善建議（整合行動清單；程式比對，不重新分析）
  const plan = ctl.actions ? buildActionPlan({ items: ctl.actions, threats: linkThreatActions(threats, ctl.threatResult), market: !!ctl.market }) : null;
  const actionFor = (t) => { const a = plan && actionOf(plan, 'threats', t); return a ? { label: `${ctl.market ? '' : `${a.priority} `}${a.title}` } : null; };
  const topAction = top ? actionFor(top) : null;
  const pad = { px: { xs: 1.5, sm: 2 }, py: { xs: 1.5, sm: 1.75 } };
  const numOf = new Map(threats.map((t, i) => [t.id, i + 1]));
  const other = unlinkedEvents(events, threats);
  const openSet = openIds || new Set(top ? [top.id] : []);
  const toggle = (id) => setOpenIds(() => { const s = new Set(openSet); if (s.has(id)) s.delete(id); else s.add(id); return s; });
  // 矩陣點選：展開該事件卡片並捲動過去
  const pick = (id) => {
    setOpenIds(new Set([...openSet, id]));
    setTimeout(() => document.getElementById(`ca-threat-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  };

  // 一段白話摘要（程式組字，不呼叫 AI）：最需要處理的事件與對應行動、本期變化
  const changeLine = run && (run.newCount || run.upgradedCount)
    ? `本期新增 ${run.newCount} 項${run.upgradedCount ? `、升級 ${run.upgradedCount} 項` : ''}。` : '與上期相比沒有新增或升級。';
  const headline = !top ? '這次沒有偵測到需要注意的威脅。'
    : top.level === 'low'
      ? <>目前沒有中、高風險事件，列為觀察的事件不需要立即處理。{changeLine}</>
      : <>最需要處理的是<b style={{ color: LEVEL[top.level][1] }}>「{top.name}」</b>（{LEVEL[top.level][0]}風險・{STATUS[top.status][0]}）
        {topAction ? <>，已對應行動 <b>{topAction.label}</b>。</> : <>，建議<Em text={String(top.strategy || '').replace(/[。.]$/, '')} />。</>}{changeLine}</>;
  const stat = (lv, label) => <Tag tone={count(lv) ? { high: 'negative', medium: 'caution', low: 'neutral' }[lv] : 'neutral'} label={`${label} ${count(lv)}`} />;

  return (
    <Stack gap={1.5} data-testid="ca-threats">
      <Card>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
          <Box>
            <Typography fontSize={15} fontWeight={700}>威脅預警</Typography>
            {run && <Typography fontSize={12.5} color="text.secondary">第 {run.runNo} 次・{fmtDate(run.finishedAt)} 更新</Typography>}
          </Box>
          {action}
        </Stack>
        {err && <Alert sx={{ mt: 1.5 }} severity={err.code === 'DB_OUTDATED' ? 'warning' : 'error'} action={err.code === 'DB_OUTDATED' ? null : <Button color="inherit" size="small" onClick={load}>重新載入</Button>}>{err.message}</Alert>}
        {data?.lastRun?.status === 'failed' && <Alert severity="error" sx={{ mt: 1.5, fontSize: 13.5 }}>威脅分析失敗：{data.lastRun.error || '原因不明'}</Alert>}
        {data && !run && (
          <Typography fontSize={13.5} lineHeight={1.7} color="text.secondary" mt={1.5}>
            {ctl.running ? '威脅分析進行中，完成後會顯示在這裡。' : <>比對歷次分析，找出競品<b>新增或強化的功能</b>與<b>產業消費變化</b>，整理成威脅與因應建議。需要至少兩次 Worker 0.25.1 以後完成的 AI 分析。</>}
            {!ctl.running && ctl.disabledReason ? `（${ctl.disabledReason}）` : ''}
          </Typography>
        )}
        {run && (<>
          {/* 摘要：白話結論＋各等級數量 */}
          <Typography fontSize={14.5} lineHeight={1.7} mt={1.5} data-testid="ca-threat-headline">{headline}</Typography>
          {!!threats.length && (
            <Stack direction="row" gap={0.75} flexWrap="wrap" mt={1} data-testid="ca-threat-stats">
              {stat('high', '高風險')}{stat('medium', '中風險')}{stat('low', '觀察')}
            </Stack>
          )}
          {!threats.length && checks && <Box mt={1.5}><Checks checks={checks} /></Box>}
          {/* 風險排行：依分數排序的事件卡片，第一名預設展開 */}
          {!!threats.length && (
            <Box mt={1.5} pt={0.5} sx={{ borderTop: '1px solid #e5e7eb' }} data-testid="ca-threat-list">
              {threats.map((t) => (
                <ThreatCard key={t.id} t={t} n={numOf.get(t.id)} open={openSet.has(t.id)} onToggle={() => toggle(t.id)} events={events} siteName={siteName} hasOwn={hasOwn}
                  onGoMarket={ctl.onGoMarket} action={actionFor(t)} onGoResults={ctl.onGoResults} voc={ctl.voc} />
              ))}
            </Box>
          )}
        </>)}
      </Card>

      {/* 價格異動（價格來源，與上次分析比較）：有異動才顯示 */}
      <PriceChanges pricing={pricing} sites={p.sites} />

      {run && !!other.length && (
        <Section title={`其他偵測事件（${other.length}）`} open={showOther} onToggle={() => setShowOther((v) => !v)}>
          <Box sx={pad} data-testid="ca-threat-events">
            <Typography fontSize={12.5} color="text.secondary" mb={1}>未列為威脅的競品與市場動態，只供參考。</Typography>
            <Timeline evs={other} siteName={siteName} onGoMarket={ctl.onGoMarket} />
          </Box>
        </Section>
      )}

      {/* 進階分析：風險矩陣、評分明細（確定度、影響、可信度、五力）、各期威脅數、評分方式 */}
      {data && (
        <Section title="進階分析" open={showAdv} onToggle={() => setShowAdv((v) => !v)}>
          <Stack gap={2.5} sx={pad} data-testid="ca-threat-advanced">
            {!!threats.length && (
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0, 5fr) minmax(0, 7fr)' }, gap: { xs: 2.5, md: 3 } }}>
                <Box><SubTitle>風險矩陣</SubTitle><Matrix threats={threats} numOf={numOf} sel={null} onPick={pick} /></Box>
                <Box minWidth={0}><SubTitle>評分明細</SubTitle><ScoreList threats={threats} numOf={numOf} /></Box>
              </Box>
            )}
            {history.length >= 2 && history.some((h) => h.high + h.medium + h.low > 0) && ( // 每一期都是 0 個威脅時不顯示
              <Box><SubTitle>各期威脅數</SubTitle><HistoryBars history={history} /></Box>
            )}
            <Box>
              <SubTitle>評分方式</SubTitle>
              <Stack gap={1.25}>
                {threats.length > 0 && checks && <Checks checks={checks} />}
                <Box component="ul" sx={{ m: 0, pl: 2.25, '& li': { fontSize: 13.5, lineHeight: 1.7 } }} data-testid="ca-threat-method">
                  <li><b>分數</b>＝事件確定度 × 影響程度，最高 25 分。15 分以上是高風險，8–14 分是中風險（關注），7 分以下是低風險（觀察）。</li>
                  <li><b>事件確定度</b>：這件事有多確定發生。連續兩次分析都看到或政府統計最高，只有 AI 推測最低。</li>
                  <li><b>影響程度</b>：對我方影響有多大。屬於重要功能、我方沒有、多家競品都做，分數就越高。</li>
                  <li><b>來源可信度</b>：資料來源可不可靠。實際網站頁面或政府統計最高，其次是新聞媒體；可信度太低的事件最多只列中風險。</li>
                  <li><b>事件從哪裡來</b>：比對每次分析的競品功能變化、近一個月的新聞、電子發票與稅籍登記。新聞只有 1 家媒體報導時列為待確認。</li>
                  <li><b>分數由程式依規則計算</b>，AI 只整理文字；「事實」來自偵測到的事件，「推論」是 AI 的判斷。口碑與市場數據只並列參考，不代表因果。</li>
                </Box>
                {data.sources.map((s) => (
                  <Typography key={s.key} fontSize={12.5} color="text.secondary" lineHeight={1.7}>
                    {s.url ? <Link href={s.url} target="_blank" rel="noopener noreferrer" underline="hover">{s.name}</Link> : <Box component="span" sx={{ color: 'text.primary' }}>{s.name}</Box>}
                    <Box component="span" title={s.method}>・可信度等級 {s.tier}</Box>
                  </Typography>
                ))}
              </Stack>
            </Box>
          </Stack>
        </Section>
      )}
    </Stack>
  );
}
