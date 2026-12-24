// 分析結果（決策優先）
// 畫面：1. 結論＋優先行動前 3 項 → 2. 改善建議（依主題，全寬）→ 功能差異｜SWOT 並排（手機上下排）
// 報告：1. 摘要、重點、SWOT → 2. 數量指標、功能差異、改善建議（全部展開）
// - 功能狀態只分有／無（coreMatrix 轉換，部分算有）；看不到、無法確認的內容不列為缺點（「未驗證」不呈現）
// - 依據、評分理由、完整欄位收在「詳細依據」或報告中，不會刪除
import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Stack, Typography,
} from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import CheckRounded from '@mui/icons-material/CheckRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import NorthRounded from '@mui/icons-material/NorthRounded';
import SouthRounded from '@mui/icons-material/SouthRounded';
import DragHandleRounded from '@mui/icons-material/DragHandleRounded';
import { buildActionPlan } from './actionPlan';
import { SWOT_CELLS, buildSwot } from './swot';
import { chapterLabel, cleanSourceNote, isMarketMode, isShotsProject, reportChapters } from './constants';
import { Section } from './OverviewTab';
import { DOC_TABLE_SX, useDoc } from './doc';
import { VERDICT, staleEvidence, useEvidence } from './ResultTabs';
import { useDevice } from '../../hooks/useDevice';
import { coreMatrix } from './coreMatrix';
import { featureSplit, groupThemes } from './opportunity';
import { TONE, Tag, pair } from './ui';

const ok = (d) => (d && !d.insufficient ? d : null);
const NoData = ({ children = '資料不足' }) => <Typography fontSize={13.5} color="text.disabled">{children}</Typography>;

// 我方放第一個
const orderSites = (sites) => [...sites].sort((a, b) => Number(!!b.isOwn) - Number(!!a.isOwn));



// ── SWOT（畫面與報告共用）──
// 2×2（手機 1 欄）淡灰卡片、標題中英並列、「·」項目清單；內容取自比較、市場數據、威脅預警，不另外產生
// links：O／T 可前往原頁（只在畫面顯示，報告不含）
function SwotBlock({ swot, links = [], sx }) {
  const go = Object.fromEntries(links.map((l) => [l.key, l]));
  return (
    <Stack gap={1.5} sx={{ minWidth: 0, ...sx }} data-testid="ca-swot">
      <Typography fontSize={15} fontWeight={700}>SWOT</Typography>
      <Box sx={{ flex: 1, display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', sm: 'repeat(2, minmax(0,1fr))' }, gridAutoRows: { sm: '1fr' }, gap: 1.5, breakInside: 'avoid' }}>
        {SWOT_CELLS.map(([k, zh, en]) => {
          const cell = swot[k]; const link = cell.go && go[cell.go];
          return (
            <Stack key={k} gap={1.5} data-testid={`ca-swot-${k}`} sx={{ minWidth: 0, bgcolor: TONE.neutral.bg, borderRadius: 1, px: { xs: 1.5, sm: 2.25 }, py: { xs: 1.75, sm: 2.25 } }}>
              <Typography fontSize={15} fontWeight={500} color="#374151" letterSpacing="0.04em">{zh}<Box component="span" ml={0.5}>{en}</Box></Typography>
              {!cell.items.length ? <Typography fontSize={13.5} color="text.secondary">{cell.empty}</Typography> : (
                <Stack component="ul" gap={0.75} sx={{ m: 0, p: 0, listStyle: 'none' }}>
                  {cell.items.map((x, i) => (
                    <Box component="li" key={i} sx={{ position: 'relative', pl: 1.75, fontSize: 13.5, lineHeight: 1.7, color: '#374151', '&::before': { content: '"·"', position: 'absolute', left: 2, fontWeight: 700 } }}>
                      {x.text}
                      {x.sub && <Typography fontSize={12.5} color="text.secondary" lineHeight={1.7}>{x.sub}</Typography>}
                    </Box>
                  ))}
                </Stack>
              )}
              {cell.more > 0 && <Typography fontSize={12.5} color="text.secondary">另有 {cell.more} 項</Typography>}
              {link && <Button size="small" onClick={link.onGo} sx={{ mt: 'auto', alignSelf: 'flex-start', px: 0.5, minWidth: 0, minHeight: 0, height: 28, fontSize: 12.5 }}>前往{link.page} →</Button>}
            </Stack>
          );
        })}
      </Box>
    </Stack>
  );
}

// 判斷依據：只留影響、可信度、成本（截圖張數不顯示）
const basisShort = (t) => String(t || '').replace(/（[^）]*截圖）/, '');

// ── 1. 整體分析摘要（報告版：摘要、重點、SWOT）──
function SummarySection({ c, m, title, swot = null }) {
  const summary = m?.summary || c?.summary;
  return (
    <Section title={title}>
      <Box p={2}>
        {summary ? <Typography fontSize={14.5} lineHeight={1.7}>{summary}</Typography> : <NoData>摘要尚未產生</NoData>}
        {m?.keyPoints?.length > 0 && (
          <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.25, '& li': { fontSize: 13.5, lineHeight: 1.7 } }}>{m.keyPoints.slice(0, 3).map((t, i) => <li key={i}>{t}</li>)}</Box>
        )}
        {swot && <SwotBlock swot={swot} sx={{ mt: 2, pt: 1.5, borderTop: '1px solid #e5e7eb' }} />}
      </Box>
    </Section>
  );
}

// ── 1. 整體分析摘要（畫面版，決策優先）：左＝結論、重點、數量標籤；右＝優先行動前 3 項（點「看依據」展開對應建議）──
const PRI_ORDER = ['P0', 'P1', 'P2'];
const topActions = (plan, n = 3) => (plan.items || [])
  .filter((it) => !it.offTopic && it.defectType !== '延續優勢')
  .map((it, i) => ({ it, i, p: PRI_ORDER.includes(it.priority) ? PRI_ORDER.indexOf(it.priority) : 9 }))
  .sort((a, b) => a.p - b.p || a.i - b.i).slice(0, n).map((x) => x.it);

function ConclusionSection({ c, m, title, market, actions, counts, onEvidence, onAll }) {
  const summary = m?.summary || c?.summary;
  return (
    <Section title={title}>
      <Box sx={{ p: { xs: 1.5, sm: 2.5 }, display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,5fr) minmax(0,7fr)' }, gap: { xs: 2, md: 3 } }} data-testid="ca-conclusion">
        <Stack gap={1.25} minWidth={0}>
          <Typography fontSize={12.5} fontWeight={600} color="primary.main">結論</Typography>
          {summary ? <Typography fontSize={15} fontWeight={600} lineHeight={1.7}>{summary}</Typography> : <NoData>摘要尚未產生</NoData>}
          {m?.keyPoints?.length > 0 && (
            <Box component="ul" sx={{ m: 0, pl: 2.25, '& li': { fontSize: 13.5, lineHeight: 1.7, color: 'text.secondary' } }}>{m.keyPoints.slice(0, 3).map((t, i) => <li key={i}>{t}</li>)}</Box>
          )}
          <Stack direction="row" gap={0.75} flexWrap="wrap" data-testid="ca-conclusion-counts">
            {counts.map(([label, tone]) => <Tag key={label} tone={tone} label={label} />)}
          </Stack>
        </Stack>
        <Box minWidth={0} sx={{ borderLeft: { md: '1px solid #e5e7eb' }, pl: { md: 3 }, borderTop: { xs: '1px solid #e5e7eb', md: 0 }, pt: { xs: 1.5, md: 0 } }}>
          <Stack direction="row" justifyContent="space-between" alignItems="baseline">
            <Typography fontSize={12.5} fontWeight={600} color="primary.main">{market ? '值得參考的做法' : '優先行動'}</Typography>
            {actions.length > 0 && <Button size="small" onClick={onAll} sx={{ px: 0.5, minWidth: 0, minHeight: 0, height: 28, fontSize: 12.5 }}>全部建議 →</Button>}
          </Stack>
          {!actions.length ? <NoData>沒有依據足夠的建議</NoData> : (
            <Stack component="ol" sx={{ m: 0, p: 0, listStyle: 'none' }} data-testid="ca-top-actions">
              {actions.map((it, i) => (
                <Box component="li" key={it.id} sx={{ display: 'grid', gridTemplateColumns: '24px minmax(0,1fr) auto', columnGap: 1.5, alignItems: 'start', py: 1.25, borderTop: i ? '1px solid #f3f4f6' : 0 }}>
                  <Box sx={{ width: 24, height: 24, borderRadius: '50%', bgcolor: 'primary.light', color: 'primary.main', fontSize: 12.5, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</Box>
                  <Box minWidth={0}>
                    <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap">
                      {!market && it.priority && <Tag c={PRI_CHIP[it.priority] || pair('neutral')} label={it.priority} />}
                      <Typography fontSize={14.5} fontWeight={700}>{cleanNote(it.title)}</Typography>
                      <SourceTags it={it} />
                    </Stack>
                    <Typography fontSize={12.5} color="text.secondary" mt={0.25}>
                      {[cleanNote(market ? it.problem : it.current || it.problem).replace(/[。．.]$/, ''), it.cost && `成本${it.cost}`, it.raisedFrom && '因高風險威脅提前'].filter(Boolean).join('・')}
                    </Typography>
                  </Box>
                  <Button size="small" onClick={() => onEvidence(it)} sx={{ px: 0.5, minWidth: 0, minHeight: 0, height: 28, fontSize: 12.5, whiteSpace: 'nowrap' }}>看依據</Button>
                </Box>
              ))}
            </Stack>
          )}
        </Box>
      </Box>
    </Section>
  );
}

// ── 4. 優先改善建議（同樣的格線表格樣式；點列展開問題、方案、效益） ──
const PRI_CHIP = { P0: pair('negative'), P1: pair('caution'), P2: pair('neutral') };

// market：市場研究模式（沒有我方網站）→ 標題改為「值得參考的做法」、不分 P0–P2，依採用網站數排序
const LEVEL_TXT = { high: '高', medium: '中', low: '低' };
const STATUS_TXT = { confirmed: '已確認', potential: '待確認', inferred: 'AI 推論' };
// 整合行動清單的來源標籤：市場（市場洞察的功能建議對應到此項）、威脅（威脅對應到此項，顯示最高等級）
function SourceTags({ it }) {
  const m = it.refs?.market?.length || 0; const t = it.refs?.threats || [];
  if (!m && !t.length) return null;
  const top = t.slice().sort((a, b) => b.score - a.score)[0];
  const chip = (label, c, title) => <Tag c={c} label={label} title={title} />;
  return (
    <Box component="span" sx={{ display: 'inline-flex', gap: 0.5, ml: 0.75, verticalAlign: 'middle', flexWrap: 'wrap' }} data-testid="ca-action-tags">
      {m > 0 && chip(m > 1 ? `市場 ${m}` : '市場', pair('info'), '有市場數據支持')}
      {top && chip('威脅', pair(top.level === 'high' ? 'negative' : top.level === 'medium' ? 'caution' : 'neutral'), '有相關威脅')}
    </Box>
  );
}
const refRows = (it) => [
  ...(it.refs?.market || []).map((x) => ['市場依據', `${x.marketFinding}${x.metrics?.length ? `（${x.metrics.map((y) => `${y.label} ${y.text}`).join('；')}）` : ''}${x.strength ? `・依據強度${x.strength}` : ''}`]),
  ...(it.refs?.threats || []).map((t) => ['相關威脅', `${t.name}（${LEVEL_TXT[t.level]} ${t.score}・${STATUS_TXT[t.status] || ''}）`]),
  ...(it.raisedFrom ? [['優先級', `原為 ${it.raisedFrom}，因對應高風險威脅調升為 ${it.priority}`]] : []),
];

// 其他來源建議：市場洞察、威脅中沒有對應到上方項目的建議（完整保留，不遺失）
// 建議的完整內容（我方現況、競品做法、差距、截圖、驗證指標、判斷依據…）
// compact（畫面版）：只留重點——我方現況、競品做法、影響、改善做法、驗證指標，類型／嚴重度／判斷依據併成一行；報告維持完整欄位
function ActionDetail({ it, market, thumb, compact = false }) {
  const meta = compact && it.current ? [it.defectType, it.severity && `嚴重程度${it.severity}`, basisShort(it.basis)].filter(Boolean).join('・') : '';
  const rows = compact && it.current && !market
    ? [['我方現況', it.current], ...(it.competitor ? [['競品做法', it.competitor]] : []), ...(it.userImpact ? [['影響', it.userImpact]] : []), ...(it.verify ? [['先確認', it.verify]] : []),
      ['改善做法', it.solution], ['驗證指標', it.metric], ...refRows(it)] // 市場依據／相關威脅保留，結論可追溯
    : null;
  return (
    <>
      {it.current && (
        <Stack direction="row" gap={1.5} mb={1.25} className="ca-rec-thumbs">
          {thumb(it.ownEvidence, '我方現況')}
          {it.competitor && thumb(it.compEvidence, '競品做法')}
        </Stack>
      )}
      {meta && <Typography fontSize={12.5} color="text.secondary" mb={0.5}>{cleanNote(meta)}</Typography>}
      <Stack gap={0.5}>
        {(rows || (market ? [['常見缺口', it.problem], ['參考做法', it.solution], ['效益', it.benefit]]
          : it.current ? [
            ...(it.defectType ? [['類型', it.defectType], ['判斷方法', (it.methods || []).join('、')], ...(it.location?.length ? [['發生位置', it.location.join('、')]] : []), ...(it.severity ? [['嚴重程度', it.severity]] : [])] : []),
            ['我方現況', it.current], ...(it.competitor ? [['競品做法', it.competitor]] : []), ['差距', it.gap],
            ...(it.userImpact ? [['使用者影響', it.userImpact]] : []), ...(it.businessImpact ? [['商業影響', `${it.businessImpact}（推論）`]] : []), ...(it.verify ? [['先確認', it.verify]] : []),
            ['改善做法', it.solution], ['影響任務', it.taskLabel], ['驗證指標', it.metric], ['判斷依據', basisShort(it.basis)]]
          : [['問題', it.problem], ['改善方案', it.solution], ['預期效益', it.benefit]]).concat(refRows(it))).map(([k, v], i) => (
          <Stack key={`${k}-${i}`} direction="row" gap={{ xs: 1.25, sm: 2 }} alignItems="flex-start">
            <Typography fontSize={13.5} fontWeight={600} color="text.secondary" sx={{ width: 72, flex: 'none', lineHeight: 1.7 }}>{k}</Typography>
            <Typography fontSize={13.5} lineHeight={1.7} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{(typeof v === 'string' ? cleanNote(v) : v) || '資料不足'}</Typography>
          </Stack>
        ))}
      </Stack>
    </>
  );
}

// ── 2. 競品差異與改善機會：指標＋洞察 → 功能差異矩陣（點列展開）｜整合改善建議（依主題） → 各網站詳細分析（收合） ──
// 體驗面向（面向 × 網站的領先／相近／較弱）：Worker 0.43.2 起網站分析不再產生，只在截圖分析（沒有功能矩陣）顯示
// 說明去掉來源備註（例如「（依手動截圖）」「（依頁面截圖）」）
const cleanNote = cleanSourceNote;
const SRC_TAG = { 改善建議: pair('brand'), 其他發現: pair('neutral'), 市場: pair('info'), 威脅: pair('negative') };
function Metric({ label, value, sub, color }) {
  return (
    <Box minWidth={0}>
      <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
      <Typography fontSize={22} fontWeight={700} lineHeight={1.35} color={color} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
      {sub && <Typography fontSize={12.5} color="text.secondary" noWrap title={sub}>{sub}</Typography>}
    </Box>
  );
}

function DiffMatrix({ c, sites, results, report, shots = false }) {
  const [mode, setMode] = useState('diff');
  const [open, setOpen] = useState({});
  const matrix = useMemo(() => coreMatrix(c), [c]);
  const f = useMemo(() => featureSplit(matrix, sites), [matrix, sites]);
  const rows = mode === 'diff' ? f.diff : matrix;
  const shown = report ? matrix : rows;
  const topics = shots ? (c?.rows || []).filter((r) => r.cells) : []; // 網站分析不顯示體驗面向（舊資料也不顯示）
  const toggle = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const fnOf = (s, name) => (results.function?.[s.id]?.features || []).find((x) => x.name === name);
  const mob = !report; // 畫面版（M39 設計稿，桌機同步）：欄名可換兩行、展開框較緊湊；報告維持原樣
  const { isMobile } = useDevice();
  // 手機欄寬窄：網站名稱在最後一段前換行（「示範旅行社／A」），不在字中間斷開
  const colName = (s) => { const n = s.name.replace(/（我方）$/, ''); return isMobile && mob ? n.replace(/\s+(\S+)$/, '\n$1') : n; };
  const narrow = isMobile && mob && sites.length <= 3; // 手機：網站欄固定 60px，名稱「示範旅行社」可完整一行
  const grid = { display: 'grid', gridTemplateColumns: narrow ? `minmax(72px, 1fr) repeat(${sites.length}, 60px) 18px` : `minmax(96px, 1.4fr) repeat(${sites.length}, minmax(0, 1fr)) 20px`, alignItems: 'center', columnGap: 0.75 };
  const headRow = (label) => (
    <Box sx={{ ...grid, py: 0.75, borderBottom: '1px solid #e5e7eb' }}>
      <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
      {sites.map((s) => <Typography key={s.id} fontSize={narrow ? 12 : 12.5} fontWeight={700} textAlign="center" lineHeight={mob ? 1.5 : undefined} whiteSpace={mob ? 'pre-line' : undefined} color={s.isOwn ? 'primary.main' : 'text.primary'} noWrap={!mob} title={s.name}>{colName(s)}</Typography>)}
      <span />
    </Box>
  );
  const rowBtn = (k, label, cells, extra) => (
    <Box key={k} sx={{ borderBottom: '1px solid #f3f4f6', bgcolor: !report && open[k] ? '#f9fafb' : 'transparent' }}>
      <Box component={report ? 'div' : 'button'} type={report ? undefined : 'button'} onClick={report ? undefined : () => toggle(k)} aria-expanded={report ? undefined : !!open[k]} data-testid="ca-diff-row"
        sx={{ ...grid, width: '100%', border: 0, m: 0, font: 'inherit', color: 'inherit', textAlign: 'left', bgcolor: 'transparent', py: 0.75, px: 0.5, minHeight: 44, cursor: report ? 'default' : 'pointer', '&:hover': report ? undefined : { bgcolor: '#f9fafb' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
        <Typography fontSize={13.5} fontWeight={open[k] ? 700 : 400} lineHeight={1.4}>{label}</Typography>
        {cells}
        {report ? <span /> : <ExpandMore sx={{ fontSize: 18, color: 'text.secondary', transform: open[k] ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />}
      </Box>
      {(report || open[k]) && <Box sx={{ px: 0.5, pb: 1.5 }} data-testid="ca-diff-detail">{extra}</Box>}
    </Box>
  );
  // 功能只分有／無（coreMatrix 已轉換）：✓ 綠底＝有、✕ 淡紅底＝無；狀態文字放在滑過提示與螢幕閱讀器
  const valCell = (v, s) => { const yes = v === 'yes'; const label = `${s.name}：${yes ? '有' : '無'}`; return (
    <Box key={s.id} title={label} aria-label={label} sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: 30, borderRadius: 1, bgcolor: yes ? TONE.positive.surface : TONE.negative.surface }}>
      {yes ? <CheckRounded sx={{ fontSize: 18, color: TONE.positive.fg }} /> : <CloseRounded sx={{ fontSize: 16, color: TONE.negative.fg }} />}
    </Box>
  ); };
  // 體驗面向：↑ 領先、＝ 相近、↓ 較弱、淡色短線＝資料不足
  const verdictCell = (cell, s) => { const v = cell?.verdict || 'unknown'; const x = VERDICT[v] || VERDICT.unknown; const Icon = { lead: NorthRounded, par: DragHandleRounded, lag: SouthRounded }[v]; return (
    <Box key={s.id} title={`${s.name}：${x.label}`} aria-label={`${s.name}：${x.label}`} sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: 30, borderRadius: 1, bgcolor: v === 'unknown' ? 'transparent' : x.bg }}>
      {Icon ? <Icon sx={{ fontSize: 18, color: x.color }} /> : <Box sx={{ width: 12, height: 2, borderRadius: 1, bgcolor: '#d1d5db' }} />}
    </Box>
  ); };
  // 展開內容：網站名稱｜說明 兩欄對齊；待改善另起一行
  const siteRows = (list) => (list.length ? (
    <Box sx={{ bgcolor: '#fff', border: '1px solid #e5e7eb', borderRadius: mob ? '8px' : 1.5, px: mob ? 1 : 1.5, py: 1 }}>
      {list.map(({ s, text, cons }) => (
        <Box key={s.id} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '96px minmax(0,1fr)' }, columnGap: 1.5, py: 0.75, borderTop: '1px solid #f3f4f6', '&:first-of-type': { borderTop: 0 } }}>
          <Typography fontSize={13.5} fontWeight={700} color={s.isOwn ? 'primary.main' : 'text.primary'} lineHeight={1.7}>{s.name.replace(/（我方）$/, '')}</Typography>
          <Box minWidth={0}>
            {text && <Typography fontSize={13.5} lineHeight={1.7}>{text}</Typography>}
            {cons?.length > 0 && <Typography fontSize={13.5} lineHeight={1.7} color="#b91c1c"><Box component="span" sx={{ fontWeight: 600, mr: 0.75 }}>待改善</Box>{cons.join('；')}</Typography>}
          </Box>
        </Box>
      ))}
    </Box>
  ) : <Typography fontSize={13.5} color="text.disabled" px={0.5}>沒有可顯示的說明</Typography>);
  return (
    <Box data-testid="ca-feature-gap">
      {matrix.length > 0 && (<>
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap" mb={0.5}>
          <Typography fontSize={15} fontWeight={700}>功能差異</Typography>
          {!report && (
            <Stack direction="row" gap={0.5} role="tablist" aria-label="功能篩選">
              {[['diff', `僅看差異（${f.diff.length}）`], ['all', `全部（${matrix.length}）`]].map(([k, l]) => (
                <Button key={k} role="tab" aria-selected={mode === k} size="small" onClick={() => setMode(k)} sx={{ borderRadius: 99, px: 1.25, fontSize: 12.5, color: mode === k ? 'text.primary' : 'text.secondary', bgcolor: mode === k ? '#f3f4f6' : 'transparent', fontWeight: mode === k ? 700 : 400 }}>{l}</Button>
              ))}
            </Stack>
          )}
        </Stack>
        {headRow('功能')}
        {shown.map((m) => rowBtn(`f-${m.feature}`, m.feature, sites.map((s) => valCell(m.values?.[s.id], s)), (
          siteRows(sites.filter((s) => m.values?.[s.id] === 'yes').map((s) => ({ s, text: cleanNote(fnOf(s, m.feature)?.detail) })).filter((x) => x.text))
        )))}
        {!shown.length && <Typography fontSize={13.5} color="text.disabled" py={1}>各站功能狀態相同</Typography>}
      </>)}
      {topics.length > 0 && (
        <Box mt={matrix.length ? 2.5 : 0} data-testid="ca-diff-topics">
          <Typography fontSize={14.5} fontWeight={700} mb={0.5}>體驗面向</Typography>
          {headRow('比較面向')}
          {topics.map((r) => rowBtn(`t-${r.topic}`, r.topic, sites.map((s) => verdictCell(r.cells[s.id], s)), (
            siteRows(sites.filter((s) => r.cells[s.id] && r.cells[s.id].verdict !== 'unknown').map((s) => {
              const cell = r.cells[s.id]; const pts = (a) => (a || []).map((x) => cleanNote(typeof x === 'string' ? x : x.text)).filter(Boolean);
              const pros = pts(cell.pros); const cons = pts(cell.cons);
              return { s, text: pros.length ? pros.join('；') : (!cons.length ? cleanNote(cell.text) : ''), cons };
            }).filter((x) => x.text || x.cons.length))
          )))}
        </Box>
      )}
    </Box>
  );
}

// 改善建議（依主題）：主題列＝優先級、名稱、市場／威脅標籤、項目數與成本；展開為建議卡片（桌機 2 欄）
// 卡片先顯示 現況／做法／成效指標，點「詳細」看完整依據與截圖；報告全部展開
const CARD_TAGS = ['其他發現', '市場', '威脅']; // 「改善建議」是預設來源，不另外標示
function ThemeList({ themes, market, thumb, report, openTheme, setOpenTheme, openItem, setOpenItem }) {
  const priChip = (p) => (p ? <Tag c={PRI_CHIP[p.split('／')[0]] || pair('neutral')} label={p} /> : null);
  if (!themes.length) return <NoData>{market ? '沒有可參考的做法' : '沒有依據足夠的改善建議'}</NoData>;
  const short = (it) => (market ? [['現況', it.problem], ['做法', it.solution], ['效益', it.benefit]]
    : [['現況', it.current || it.problem], ['做法', it.solution], ['成效指標', it.metric]]).filter(([, v]) => v);
  return (
    <Box data-testid="ca-themes">
      {themes.map((t) => {
        const on = report || openTheme === t.id;
        const tags = t.sources.filter((x) => x === '市場' || x === '威脅');
        return (
          <Box key={t.id} id={`ca-theme-${t.id}`} sx={{ borderTop: '1px solid #e5e7eb', bgcolor: on && !report ? '#f9fafb' : 'transparent' }} data-testid="ca-theme">
            <Box component={report ? 'div' : 'button'} type={report ? undefined : 'button'} onClick={report ? undefined : () => setOpenTheme(on ? null : t.id)} aria-expanded={report ? undefined : on}
              sx={{ width: '100%', border: 0, m: 0, font: 'inherit', color: 'inherit', textAlign: 'left', bgcolor: 'transparent', display: 'grid', gridTemplateColumns: { xs: 'auto minmax(0,1fr) 18px', sm: '64px minmax(0,1fr) auto 18px' }, alignItems: 'center', columnGap: { xs: 1, sm: 1.5 }, rowGap: 0.5, px: { xs: 1.5, sm: 2.5 }, py: 1.5, minHeight: 48, cursor: report ? 'default' : 'pointer', '&:hover': report ? undefined : { bgcolor: '#f9fafb' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
              <Box>{t.id !== 'keep' && (priChip(t.priority) || <Tag tone="neutral" label="—" />)}</Box>
              <Typography fontSize={14.5} fontWeight={700} minWidth={0}>{t.name}</Typography>
              {/* 手機：來源標籤與項目數換到第二行，主題名稱不被擠成直排 */}
              <Stack direction="row" gap={0.75} alignItems="center" sx={{ gridColumn: { xs: 2, sm: 'auto' }, gridRow: { xs: 2, sm: 'auto' } }}>
                {tags.map((x) => <Tag key={x} c={SRC_TAG[x]} label={x} />)}
                <Typography fontSize={12.5} color="text.secondary" whiteSpace="nowrap">{[`${t.entries.length} 項`, t.cost !== '待評估' && `成本${t.cost}`].filter(Boolean).join('・')}</Typography>
              </Stack>
              {report ? <span /> : <ExpandMore sx={{ fontSize: 18, color: 'text.secondary', gridColumn: { xs: 3, sm: 'auto' }, gridRow: { xs: 1, sm: 'auto' }, transform: on ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />}
            </Box>
            {on && (
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'repeat(2, minmax(0,1fr))' }, gap: 1.5, px: { xs: 1.5, sm: 2.5 }, pl: { sm: 12.5 }, pb: 2 }}>
                {t.entries.map((e) => {
                  const it = e.it; const id = e.kind === 'item' ? it.id : e.key; const exp = report || !!openItem[id];
                  return (
                    <Box key={e.key} id={e.kind === 'item' ? `ca-rec-${it.id}` : undefined} sx={{ minWidth: 0, bgcolor: '#fff', border: '1px solid #e5e7eb', borderRadius: 1, px: 1.75, py: 1.5, breakInside: 'avoid' }} data-testid="ca-theme-item">
                      <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap" mb={0.75}>
                        {!market && priChip(e.priority)}
                        <Typography fontSize={13.5} fontWeight={700} minWidth={0}>{cleanNote(e.title)}</Typography>
                        {CARD_TAGS.includes(e.source) && <Tag c={SRC_TAG[e.source]} label={e.source} />}
                        {e.kind === 'item' && <SourceTags it={it} />}
                      </Stack>
                      {e.kind === 'item' && (exp
                        ? <Box data-testid="ca-theme-item-detail"><ActionDetail it={it} market={market} thumb={thumb} compact={!report} /></Box>
                        : <Stack gap={0.25}>{short(it).map(([k, v]) => (
                          <Typography key={k} fontSize={13.5} lineHeight={1.7}><Box component="b" sx={{ fontWeight: 600 }}>{k}：</Box>{cleanNote(v)}</Typography>
                        ))}</Stack>)}
                      {e.kind === 'market' && <Typography fontSize={13.5} lineHeight={1.7}>{it.reason ? `${it.reason}｜` : ''}{it.marketFinding}{it.metrics?.length ? `（${it.metrics.map((y) => `${y.label} ${y.text}`).join('；')}）` : ''}<Box component="span" sx={{ color: 'text.secondary', ml: 0.75 }}>市場建議 {it.priority}</Box></Typography>}
                      {e.kind === 'threat' && <Typography fontSize={13.5} lineHeight={1.7}>{it.strategy?.replace(/\*\*/g, '') || ''}<Box component="span" sx={{ color: 'text.secondary', ml: 0.75 }}>威脅：{LEVEL_TXT[it.level]}風險 {it.score}/25</Box></Typography>}
                      {e.kind === 'item' && !report && (
                        <Button size="small" aria-expanded={exp} onClick={() => setOpenItem((o) => ({ ...o, [id]: !o[id] }))} sx={{ mt: 0.75, px: 0.5, minWidth: 0, minHeight: 0, height: 28, fontSize: 12.5 }}>{exp ? '收合' : '詳細依據'}</Button>
                      )}
                    </Box>
                  );
                })}
              </Box>
            )}
          </Box>
        );
      })}
    </Box>
  );
}

// ── 2. 競品差異與改善機會 ──
// 畫面版：改善建議（全寬）→ 功能差異｜SWOT 並排（手機上下排）
// 報告版：數量指標 → 功能差異 → 改善建議（SWOT 在第 1 章）
const boxSx = { minWidth: 0, border: '1px solid #e5e7eb', borderRadius: 1.5, bgcolor: '#fff' };
function DiffOpportunitySection({ results, sites, c, o, themes, f, thumb, report, market, title, shots = false, swot, swotLinks, openTheme, setOpenTheme, openItem, setOpenItem }) {
  if (!c && !o) return <Section title={title}><Box p={2}><NoData>資料不足：{results.compare?.project?.reason || '沒有進行競品比較'}</NoData></Box></Section>;
  const themeList = o ? <ThemeList themes={themes} market={market} thumb={thumb} report={report} openTheme={openTheme} setOpenTheme={setOpenTheme} openItem={openItem} setOpenItem={setOpenItem} /> : <Box px={2.5} pb={2}><NoData>沒有產生{market ? '可參考的做法' : '改善建議'}</NoData></Box>;
  const matrix = c ? <DiffMatrix c={c} sites={sites} results={results} report={report} shots={shots} /> : <NoData>沒有競品比較結果</NoData>;
  const themeCount = themes.filter((t) => t.id !== 'keep').length;
  const themeHead = (
    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: { xs: 1.5, sm: 2.5 }, py: 1.5 }}>
      <Typography fontSize={15} fontWeight={700}>{market ? '值得參考的做法' : '改善建議'}</Typography>
      <Typography fontSize={12.5} color="text.secondary">依主題整合・{themeCount} 類</Typography>
    </Stack>
  );
  if (report) {
    const own = sites.some((s) => s.isOwn);
    return (
      <Section title={title}>
        <Box sx={{ p: 2 }} data-testid="ca-diff">
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 2, pb: 1.5, borderBottom: '1px solid #e5e7eb' }} data-testid="ca-diff-kpis">
            {own ? <Metric label="我方優勢" value={`${f.ownLead.length} 項`} color={TONE.positive.fg} /> : <Metric label="各站都有" value={`${f.allHave.length} 項`} />}
            <Metric label="功能差異" value={`${f.diff.length} 項`} color={TONE.brand.fg} />
            <Metric label={market ? '參考做法' : '改善主題'} value={`${themeCount} 類`} />
          </Box>
          <Box mt={2}>{matrix}</Box>
          <Box mt={2.5} sx={{ ...boxSx, overflow: 'hidden' }}>{themeHead}{themeList}</Box>
        </Box>
      </Section>
    );
  }
  return (
    <Section title={title}>
      <Stack gap={2} sx={{ p: { xs: 1.5, sm: 2 } }} data-testid="ca-diff">
        <Box id="ca-themes-anchor" sx={{ ...boxSx, overflow: 'hidden' }}>{themeHead}{themeList}</Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: swot ? 'minmax(0,7fr) minmax(0,5fr)' : 'minmax(0,1fr)' }, gap: 2, alignItems: 'stretch' }}>
          <Box sx={{ ...boxSx, p: { xs: 1.5, sm: 2.5 }, pt: { sm: 2 } }}>{matrix}</Box>
          {swot && <Box sx={{ ...boxSx, p: { xs: 1.5, sm: 2.5 }, pt: { sm: 2 }, display: 'flex' }}><SwotBlock swot={swot} links={swotLinks} sx={{ flex: 1 }} /></Box>}
        </Box>
      </Stack>
    </Section>
  );
}

/**
 * 分析結果（分頁與報告共用）
 * results：各 Agent 結果（{ agent: { siteId | 'project': data } }）；report：報告模式（建議預設展開、不顯示篩選）
 * 畫面版（決策優先）：1. 結論＋優先行動 → 2. 改善建議（全寬）→ 功能差異｜SWOT
 */
// sections：只顯示部分章節（綜合報告的附錄用）；labels：章節標題覆寫
export default function ResultsTab({ project, results, pages, report = false, links = [], threats = null, sections = null, labels = {} }) {
  const on = (k) => !sections || sections.includes(k);
  const ev = useEvidence(pages, project.sites);
  const stale = useMemo(() => staleEvidence(results, pages), [results, pages]);
  const c = ok(results.compare?.project); const o = ok(results.optimize?.project); const m = ok(results.master?.project);
  const sites = useMemo(() => orderSites(project.sites), [project.sites]);
  const items = useMemo(() => o?.items || [], [o]);
  const market = isMarketMode(project);
  const chapters = reportChapters({ project, results });
  // 整合行動清單：市場洞察的功能建議、威脅對應到改善建議（程式比對，不重新分析）
  const plan = useMemo(() => buildActionPlan({ items, suggestions: ok(results.market?.project)?.suggestions || [], threats: threats || [], market }), [items, results.market, threats, market]);
  const themes = useMemo(() => groupThemes(plan), [plan]);
  const f = useMemo(() => featureSplit(coreMatrix(c), sites), [c, sites]);
  const swot = useMemo(() => (market ? null : buildSwot({ project, results, threats })), [market, project, results, threats]);
  const [openTheme, setOpenTheme] = useState(null);
  const [openItem, setOpenItem] = useState({});
  const doc = useDoc();
  const scrollTo = (id) => setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  // 優先行動「看依據」：展開所屬主題與該項的詳細依據
  const showEvidence = (it) => {
    const t = themes.find((x) => x.entries.some((e) => e.kind === 'item' && e.it.id === it.id));
    if (t) setOpenTheme(t.id);
    setOpenItem((x) => ({ ...x, [it.id]: true }));
    scrollTo(`ca-rec-${it.id}`);
  };
  const showAll = () => { if (!openTheme && themes[0]) setOpenTheme(themes[0].id); scrollTo('ca-themes-anchor'); };
  const highThreats = (threats || []).filter((t) => t.level === 'high').length;
  const opps = ok(results.market?.project)?.opportunities?.length || 0;
  const counts = [
    ...(c ? [[`功能差異 ${f.diff.length} 項`, 'neutral']] : []),
    ...(o ? [[`${market ? '參考做法' : '改善主題'} ${themes.filter((t) => t.id !== 'keep').length} 類`, 'neutral']] : []),
    ...(highThreats ? [[`高風險威脅 ${highThreats}`, 'negative']] : []),
    ...(opps ? [[`市場機會 ${opps}`, 'info']] : []),
  ];
  const summaryTitle = chapterLabel(chapters, 'summary');
  return (
    // 表格樣式與報告相同（報告由外層 article 套用）
    <Stack gap={doc ? 0 : 1.5} sx={doc ? undefined : DOC_TABLE_SX}>
      {stale?.missing > 0 && (
        <Alert severity="warning" data-testid="ca-stale-notice" sx={{ fontSize: 13.5, mb: doc ? 1 : 0, '@media print': { display: 'none' } }}>
          網站已重新擷取，{stale.missing === stale.total ? '依據頁面都' : `${stale.total} 個依據頁面中有 ${stale.missing} 個`}已更新，舊截圖看不到。請按「重新分析」。
        </Alert>
      )}
      {on('summary') && (report
        ? <SummarySection c={c} m={m} title={summaryTitle} swot={swot} />
        : <ConclusionSection c={c} m={m} title={summaryTitle} market={market} actions={topActions(plan)} counts={counts} onEvidence={showEvidence} onAll={showAll} />)}
      {(on('diff') || on('compare') || on('actions')) && (
        <DiffOpportunitySection results={results} sites={sites} c={c} o={o} themes={themes} f={f} thumb={ev.thumb} report={report} market={market} shots={isShotsProject(project)}
          title={labels.diff || chapterLabel(chapters, 'diff')} swot={report ? null : swot} swotLinks={links} openTheme={openTheme} setOpenTheme={setOpenTheme} openItem={openItem} setOpenItem={setOpenItem} />
      )}
      {!c && !o && !m && <Alert severity="info" sx={{ fontSize: 13.5 }}>沒有跨網站比較。</Alert>}
      {ev.dialog}
    </Stack>
  );
}
