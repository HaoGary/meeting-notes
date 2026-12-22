// 分析結果：依閱讀優先順序呈現（先結論、再差異、再建議），詳細內容預設收合
// 1. 整體分析摘要  2. 競品比較（比較總覽矩陣＋明細）  3. 功能差異（10 項核心功能）  4. 優先改善建議
// - 看不到、無法確認的內容不列為缺點，也不在畫面上顯示（「未驗證」不呈現）
// - 比較模式的建議：我方現況 → 競品做法縮圖、差距、影響任務、驗證指標、判斷依據（優先順序由 Worker 依影響與可信度計算）
// - 相同的發現只出現一次：已在第 2、3 節引用的單站發現，第 4 節不再列出（依 compare.cited）
// - 依據、評分理由、完整清單都收在「依據 n」、點開或詳細分頁中，不會刪除
import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Stack, Typography,
} from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import CheckRounded from '@mui/icons-material/CheckRounded';
import NorthRounded from '@mui/icons-material/NorthRounded';
import SouthRounded from '@mui/icons-material/SouthRounded';
import DragHandleRounded from '@mui/icons-material/DragHandleRounded';
import { buildActionPlan } from './actionPlan';
import { SWOT_CELLS, buildSwot } from './swot';
import { chapterLabel, cleanSourceNote, isMarketMode, reportChapters } from './constants';
import { Section } from './OverviewTab';
import { DOC_TABLE_SX, useDoc } from './doc';
import { VAL, VERDICT, staleEvidence, useEvidence } from './ResultTabs';
import { useDevice } from '../../hooks/useDevice';
import { coreMatrix } from './CompareViz'; // VerdictOverview、FeatureGap 保留於 CompareViz（目前未使用）
import { featureSplit, groupThemes } from './opportunity';

const ok = (d) => (d && !d.insufficient ? d : null);
const NoData = ({ children = '資料不足' }) => <Typography fontSize={13} color="text.disabled">{children}</Typography>;

// 我方放第一個
const orderSites = (sites) => [...sites].sort((a, b) => Number(!!b.isOwn) - Number(!!a.isOwn));



// ── 1. 整體分析摘要 ──
// links：其他頁面的一行結論（市場數據、威脅預警），點擊前往該頁；只在畫面顯示，報告與 PDF 不含
// SWOT 表（2×2，手機 1 欄）：內容取自比較、市場數據、威脅預警，不另外產生；S／W 附依據截圖，O／T 可前往原頁
function SwotBlock({ swot, chips, links = [] }) {
  const go = Object.fromEntries(links.map((l) => [l.key, l]));
  return (
    <Box mt={1.75} pt={1.5} sx={{ borderTop: '1px solid #eceae6' }} data-testid="ca-swot">
      <Typography fontSize={14} fontWeight={700}>SWOT</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, border: '1px solid #e2e0dc', bgcolor: '#fff', '& > div': { borderTop: '1px solid #e2e0dc' },
        '& > div:first-of-type': { borderTop: 0 }, '@media (min-width:600px)': { '& > div:nth-of-type(2)': { borderTop: 0 }, '& > div:nth-of-type(odd)': { borderRight: '1px solid #e2e0dc' } }, breakInside: 'avoid' }}>
        {SWOT_CELLS.map(([k, label, hint, color, bg]) => {
          const cell = swot[k]; const link = cell.go && go[cell.go];
          return (
            <Box key={k} data-testid={`ca-swot-${k}`} sx={{ minWidth: 0 }}>
              <Stack direction="row" alignItems="center" gap={1} sx={{ px: 1.5, minHeight: 40, bgcolor: bg }}>
                <Typography fontSize={14} fontWeight={800} color={color} sx={{ width: 16 }}>{k}</Typography>
                <Typography fontSize={13.5} fontWeight={700}>{label}</Typography>
                <Typography fontSize={12} color="text.secondary" sx={{ display: { xs: 'none', md: 'block' } }}>{hint}</Typography>
                {link && <Button size="small" onClick={link.onGo} sx={{ ml: 'auto', px: 0.75, py: 0, minWidth: 0, minHeight: 0, height: 28, fontSize: 12.5 }}>前往{link.page} →</Button>}
              </Stack>
              <Box sx={{ px: 1.5, py: { xs: 1.25, sm: 1 } }}>
                {!cell.items.length ? <Typography fontSize={13} color="text.disabled">{cell.empty}</Typography> : (
                  <Stack component="ol" gap={{ xs: 1, sm: 0.75 }} sx={{ m: 0, pl: 2.5 }}>
                    {cell.items.map((x, i) => (
                      <Box component="li" key={i} sx={{ fontSize: { xs: 14, sm: 13.5 }, lineHeight: 1.6 }}>
                        <Box component="span" sx={{ fontWeight: 500 }}>{x.text}</Box>
                        {x.sub && <Typography fontSize={12.5} color="text.secondary" lineHeight={1.6}>{x.sub}</Typography>}
                      </Box>
                    ))}
                  </Stack>
                )}
                {cell.more > 0 && <Typography fontSize={12} color="text.disabled" mt={0.5}>另有 {cell.more} 項</Typography>}
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

// 判斷依據：只留影響、可信度、成本（截圖張數不顯示）
const basisShort = (t) => String(t || '').replace(/（[^）]*截圖）/, '');

function SummarySection({ c, m, items, sites, market, title = '1. 整體分析摘要', links = [], swot = null, chips, swotLinks = [] }) {
  const summary = m?.summary || c?.summary;
  return (
    <Section title={title}>
      <Box p={2}>
        {summary ? <Typography fontSize={14.5} lineHeight={1.8}>{summary}</Typography> : <NoData>摘要尚未產生</NoData>}
        {m?.keyPoints?.length > 0 && (
          <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.25, '& li': { fontSize: 13.5, lineHeight: 1.8 } }}>{m.keyPoints.slice(0, 3).map((t, i) => <li key={i}>{t}</li>)}</Box>
        )}
        {swot && <SwotBlock swot={swot} chips={chips} links={swotLinks} />}
      </Box>
    </Section>
  );
}

// ── 4. 優先改善建議（同樣的格線表格樣式；點列展開問題、方案、效益） ──
const PRI_CHIP = { P0: ['#dc2626', '#fee2e2'], P1: ['#b45309', '#fef3c7'], P2: ['#4b5563', '#f3f4f6'] };

// market：市場研究模式（沒有我方網站）→ 標題改為「值得參考的做法」、不分 P0–P2，依採用網站數排序
const LEVEL_TXT = { high: '高', medium: '中', low: '低' };
const STATUS_TXT = { confirmed: '已確認', potential: '待確認', inferred: 'AI 推論' };
// 整合行動清單的來源標籤：市場（市場洞察的功能建議對應到此項）、威脅（威脅對應到此項，顯示最高等級）
function SourceTags({ it }) {
  const m = it.refs?.market?.length || 0; const t = it.refs?.threats || [];
  if (!m && !t.length) return null;
  const top = t.slice().sort((a, b) => b.score - a.score)[0];
  const chip = (label, c, title) => <Chip size="small" label={label} title={title} sx={{ height: 20, fontSize: 11.5, fontWeight: 600, borderRadius: 1, color: c[0], bgcolor: c[1], '& .MuiChip-label': { px: 0.75 } }} />;
  return (
    <Box component="span" sx={{ display: 'inline-flex', gap: 0.5, ml: 0.75, verticalAlign: 'middle', flexWrap: 'wrap' }} data-testid="ca-action-tags">
      {m > 0 && chip(m > 1 ? `市場 ${m}` : '市場', ['#1d4ed8', '#dbeafe'], '有市場數據支持')}
      {top && chip('威脅', top.level === 'high' ? ['#b91c1c', '#fee2e2'] : top.level === 'medium' ? ['#b45309', '#fef3c7'] : ['#4b5563', '#f3f4f6'], '有相關威脅')}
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
      {meta && <Typography fontSize={12} color="text.secondary" mb={0.5}>{cleanNote(meta)}</Typography>}
      <Stack gap={0.5}>
        {(rows || (market ? [['常見缺口', it.problem], ['參考做法', it.solution], ['效益', it.benefit]]
          : it.current ? [
            ...(it.defectType ? [['類型', it.defectType], ['判斷方法', (it.methods || []).join('、')], ...(it.location?.length ? [['發生位置', it.location.join('、')]] : []), ...(it.severity ? [['嚴重程度', it.severity]] : [])] : []),
            ['我方現況', it.current], ...(it.competitor ? [['競品做法', it.competitor]] : []), ['差距', it.gap],
            ...(it.userImpact ? [['使用者影響', it.userImpact]] : []), ...(it.businessImpact ? [['商業影響', `${it.businessImpact}（推論）`]] : []), ...(it.verify ? [['先確認', it.verify]] : []),
            ['改善做法', it.solution], ['影響任務', it.taskLabel], ['驗證指標', it.metric], ['判斷依據', basisShort(it.basis)]]
          : [['問題', it.problem], ['改善方案', it.solution], ['預期效益', it.benefit]]).concat(refRows(it))).map(([k, v], i) => (
          <Stack key={`${k}-${i}`} direction="row" gap={{ xs: 1.25, sm: 2 }} alignItems="flex-start">
            <Typography fontSize={13} fontWeight={600} color="text.secondary" sx={{ width: 72, flex: 'none', lineHeight: 1.7 }}>{k}</Typography>
            <Typography fontSize={13} lineHeight={1.7} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{(typeof v === 'string' ? cleanNote(v) : v) || '資料不足'}</Typography>
          </Stack>
        ))}
      </Stack>
    </>
  );
}

// ── 2. 競品差異與改善機會：指標＋洞察 → 功能差異矩陣（含體驗面向，點列展開）｜整合改善建議（依主題） → 各網站詳細分析（收合） ──
// 部分：半實心圓
const HalfDot = () => <Box component="svg" viewBox="0 0 16 16" sx={{ width: 15, height: 15 }} aria-hidden><circle cx="8" cy="8" r="6.5" fill="none" stroke="#b45309" strokeWidth="1.6" /><path d="M8 1.5a6.5 6.5 0 0 1 0 13z" fill="#b45309" /></Box>;
// 說明去掉來源備註（例如「（依手動截圖）」「（依頁面截圖）」）
const cleanNote = cleanSourceNote;
const SRC_TAG = { 改善建議: ['#4f46e5', '#eef0ff'], 其他發現: ['#4b5563', '#f3f4f6'], 市場: ['#1d4ed8', '#dbeafe'], 威脅: ['#b91c1c', '#fee2e2'] };
const MiniTag = ({ c, label }) => <Box component="span" sx={{ display: 'inline-block', px: 0.6, height: 18, lineHeight: '18px', borderRadius: '4px', fontSize: 11, fontWeight: 600, color: c[0], bgcolor: c[1], whiteSpace: 'nowrap' }}>{label}</Box>;
function Metric({ label, value, sub, color }) {
  return (
    <Box minWidth={0}>
      <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
      <Typography fontSize={22} fontWeight={700} lineHeight={1.35} color={color} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
      {sub && <Typography fontSize={12} color="text.secondary" noWrap title={sub}>{sub}</Typography>}
    </Box>
  );
}

function DiffMatrix({ c, sites, results, report }) {
  const [mode, setMode] = useState('diff');
  const [open, setOpen] = useState({});
  const matrix = useMemo(() => coreMatrix(c), [c]);
  const f = useMemo(() => featureSplit(matrix, sites), [matrix, sites]);
  const rows = mode === 'diff' ? f.diff : mode === 'same' ? f.same : matrix;
  const shown = report ? matrix : rows;
  const topics = (c?.rows || []).filter((r) => r.cells);
  const toggle = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const fnOf = (s, name) => (results.function?.[s.id]?.features || []).find((x) => x.name === name);
  const mob = !report; // 畫面版（M39 設計稿，桌機同步）：欄名可換兩行、展開框較緊湊；報告維持原樣
  const grid = { display: 'grid', gridTemplateColumns: `minmax(96px, 1.4fr) repeat(${sites.length}, minmax(0, 1fr)) 20px`, alignItems: 'center', columnGap: 0.75 };
  const headRow = (label) => (
    <Box sx={{ ...grid, py: 0.75, borderBottom: '1px solid #eceae6' }}>
      <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
      {sites.map((s) => <Typography key={s.id} fontSize={12.5} fontWeight={700} textAlign="center" lineHeight={mob ? 1.5 : undefined} color={s.isOwn ? 'primary.main' : 'text.primary'} noWrap={!mob} title={s.name}>{s.name.replace(/（我方）$/, '')}</Typography>)}
      <span />
    </Box>
  );
  const rowBtn = (k, label, cells, extra) => (
    <Box key={k} sx={{ borderBottom: '1px solid #f1f0ee', bgcolor: !report && open[k] ? '#fbfaf8' : 'transparent' }}>
      <Box component={report ? 'div' : 'button'} type={report ? undefined : 'button'} onClick={report ? undefined : () => toggle(k)} aria-expanded={report ? undefined : !!open[k]} data-testid="ca-diff-row"
        sx={{ ...grid, width: '100%', border: 0, m: 0, font: 'inherit', color: 'inherit', textAlign: 'left', bgcolor: 'transparent', py: 0.75, px: 0.5, minHeight: 44, cursor: report ? 'default' : 'pointer', '&:hover': report ? undefined : { bgcolor: '#faf9f7' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
        <Typography fontSize={13.5} fontWeight={open[k] ? 700 : 500} lineHeight={1.4}>{label}</Typography>
        {cells}
        {report ? <span /> : <ExpandMore sx={{ fontSize: 17, color: 'text.secondary', transform: open[k] ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />}
      </Box>
      {(report || open[k]) && <Box sx={{ px: 0.5, pb: 1.5 }} data-testid="ca-diff-detail">{extra}</Box>}
    </Box>
  );
  // 功能：✓ 已觀察到、◐ 部分、淡色短線＝未觀察到（只用圖示與底色，狀態文字放在滑過提示與螢幕閱讀器）
  const valCell = (v, s) => { const x = VAL[v] || VAL.none; return (
    <Box key={s.id} title={`${s.name}：${x.label}`} aria-label={`${s.name}：${x.label}`} sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: 30, borderRadius: 1, bgcolor: v === 'yes' ? '#ecfdf5' : v === 'partial' ? '#fffbeb' : 'transparent' }}>
      {v === 'yes' ? <CheckRounded sx={{ fontSize: 19, color: '#047857' }} /> : v === 'partial' ? <HalfDot /> : <Box sx={{ width: 12, height: 2, borderRadius: 1, bgcolor: '#d6d3d1' }} />}
    </Box>
  ); };
  // 體驗面向：↑ 領先、＝ 相近、↓ 較弱、淡色短線＝資料不足
  const verdictCell = (cell, s) => { const v = cell?.verdict || 'unknown'; const x = VERDICT[v] || VERDICT.unknown; const Icon = { lead: NorthRounded, par: DragHandleRounded, lag: SouthRounded }[v]; return (
    <Box key={s.id} title={`${s.name}：${x.label}`} aria-label={`${s.name}：${x.label}`} sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: 30, borderRadius: 1, bgcolor: v === 'unknown' ? 'transparent' : x.bg }}>
      {Icon ? <Icon sx={{ fontSize: 18, color: x.color }} /> : <Box sx={{ width: 12, height: 2, borderRadius: 1, bgcolor: '#d6d3d1' }} />}
    </Box>
  ); };
  // 展開內容：網站名稱｜說明 兩欄對齊；待改善另起一行
  const siteRows = (list) => (list.length ? (
    <Box sx={{ bgcolor: '#fff', border: '1px solid #eceae6', borderRadius: mob ? '8px' : 1.5, px: mob ? 1 : 1.5, py: 1 }}>
      {list.map(({ s, text, cons }) => (
        <Box key={s.id} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '96px minmax(0,1fr)' }, columnGap: 1.5, py: 0.75, borderTop: '1px solid #f4f3f1', '&:first-of-type': { borderTop: 0 } }}>
          <Typography fontSize={13} fontWeight={700} color={s.isOwn ? 'primary.main' : 'text.primary'} lineHeight={1.7}>{s.name.replace(/（我方）$/, '')}</Typography>
          <Box minWidth={0}>
            {text && <Typography fontSize={13.5} lineHeight={1.7}>{text}</Typography>}
            {cons?.length > 0 && <Typography fontSize={13} lineHeight={1.7} color="#b91c1c"><Box component="span" sx={{ fontWeight: 600, mr: 0.75 }}>待改善</Box>{cons.join('；')}</Typography>}
          </Box>
        </Box>
      ))}
    </Box>
  ) : <Typography fontSize={13} color="text.disabled" px={0.5}>沒有可顯示的說明</Typography>);
  return (
    <Box data-testid="ca-feature-gap">
      {matrix.length > 0 && (<>
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap" mb={0.5}>
          <Typography fontSize={14.5} fontWeight={700}>功能差異</Typography>
          {!report && (
            <Stack direction="row" gap={0.5} role="tablist" aria-label="功能篩選">
              {[['diff', `僅看差異（${f.diff.length}）`], ['same', `共同狀態（${f.same.length}）`], ['all', `全部（${matrix.length}）`]].map(([k, l]) => (
                <Button key={k} role="tab" aria-selected={mode === k} size="small" onClick={() => setMode(k)} sx={{ borderRadius: 99, px: 1.25, fontSize: 12.5, color: mode === k ? 'text.primary' : 'text.secondary', bgcolor: mode === k ? '#efeeec' : 'transparent', fontWeight: mode === k ? 700 : 400 }}>{l}</Button>
              ))}
            </Stack>
          )}
        </Stack>
        {headRow('功能')}
        {shown.map((m) => rowBtn(`f-${m.feature}`, m.feature, sites.map((s) => valCell(m.values?.[s.id] || 'none', s)), (
          siteRows(sites.filter((s) => ['yes', 'partial'].includes(m.values?.[s.id])).map((s) => ({ s, text: cleanNote(fnOf(s, m.feature)?.detail) })).filter((x) => x.text))
        )))}
        {!shown.length && <Typography fontSize={13} color="text.disabled" py={1}>{mode === 'diff' ? '各站功能狀態相同' : '沒有共同狀態的功能'}</Typography>}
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

function ThemeList({ themes, market, thumb, report, openTheme, setOpenTheme }) {
  const [openItem, setOpenItem] = useState({});
  const mob = !report; // 畫面版（M39 設計稿，桌機同步）：主題改分隔線列表，只留標籤；項目收在內框、標題單行；報告維持原樣
  const priChip = (p) => (p ? <Chip size="small" label={p} sx={{ height: 20, fontWeight: 600, fontSize: 11.5, borderRadius: 1, color: PRI_CHIP[p.split('／')[0]]?.[0] || '#4b5563', bgcolor: PRI_CHIP[p.split('／')[0]]?.[1] || '#f3f4f6', '& .MuiChip-label': { px: 0.75 } }} /> : null);
  if (!themes.length) return <NoData>{market ? '沒有可參考的做法' : '沒有依據足夠的改善建議'}</NoData>;
  return (
    <Stack gap={mob ? 0 : 1} data-testid="ca-themes">
      {themes.map((t) => {
        const on = report || openTheme === t.id;
        return (
          <Box key={t.id} id={`ca-theme-${t.id}`} sx={mob ? { borderBottom: '1px solid #e2e0dc', bgcolor: on ? '#fbfaf8' : 'transparent' } : { border: '1px solid #e2e0dc', borderRadius: 1.5, bgcolor: '#fff' }} data-testid="ca-theme">
            <Box component={report ? 'div' : 'button'} type={report ? undefined : 'button'} onClick={report ? undefined : () => setOpenTheme(on ? null : t.id)} aria-expanded={report ? undefined : on}
              sx={{ width: '100%', border: 0, m: 0, font: 'inherit', color: 'inherit', textAlign: 'left', bgcolor: 'transparent', display: 'block', px: mob ? 0 : 1.5, py: 1.25, cursor: report ? 'default' : 'pointer', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
              <Stack direction="row" alignItems="center" gap={1}>
                {t.id !== 'keep' && priChip(t.priority)}
                <Typography fontSize={14.5} fontWeight={700} flex={1} minWidth={0}>{t.name}</Typography>
                {!report && <ExpandMore sx={{ fontSize: 18, color: 'text.secondary', transform: on ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />}
              </Stack>
              {!mob && <Typography fontSize={13} color="text.secondary" mt={0.25}>{t.summary}</Typography>}
              <Stack direction="row" gap={0.5} mt={0.5} alignItems="center" flexWrap="wrap">
                {!mob && <Typography fontSize={12} color="text.secondary" mr={0.5}>成本：{t.cost}・整合 {t.entries.length} 項</Typography>}
                {t.sources.map((x) => <MiniTag key={x} c={SRC_TAG[x]} label={x} />)}
              </Stack>
            </Box>
            {on && (
              <Box sx={mob ? { px: 0.5, pb: 1.5 } : { borderTop: '1px solid #eceae6', px: 1.5, py: 0.5 }}>
               <Box sx={mob ? { bgcolor: '#fff', border: '1px solid #eceae6', borderRadius: '8px', p: 1 } : undefined}>
                {t.entries.map((e) => {
                  const it = e.it; const id = e.kind === 'item' ? it.id : e.key; const exp = report || !!openItem[id];
                  return (
                    <Box key={e.key} id={e.kind === 'item' ? `ca-rec-${it.id}` : undefined} sx={{ borderTop: '1px solid #f1f0ee', '&:first-of-type': { borderTop: 0 } }} data-testid="ca-theme-item">
                      <Box component={report ? 'div' : 'button'} type={report ? undefined : 'button'} onClick={report ? undefined : () => setOpenItem((o) => ({ ...o, [id]: !o[id] }))} aria-expanded={report ? undefined : exp}
                        sx={{ width: '100%', border: 0, m: 0, font: 'inherit', color: 'inherit', textAlign: 'left', bgcolor: 'transparent', display: 'flex', alignItems: 'center', gap: 0.75, py: 1, px: mob ? 0.75 : 0, cursor: report ? 'default' : 'pointer' }}>
                        {!market && priChip(e.priority)}
                        <Typography fontSize={13.5} fontWeight={500} flex={1} minWidth={0} noWrap={mob} title={mob ? cleanNote(e.title) : undefined}>{cleanNote(e.title)}</Typography>
                        <MiniTag c={SRC_TAG[e.source]} label={e.source} />
                        {!mob && e.kind === 'item' && <Typography fontSize={12} color="text.secondary" sx={{ whiteSpace: 'nowrap', display: { xs: 'none', sm: 'block' } }}>{[it.defectType || it.area, it.cost && `成本${it.cost}`].filter(Boolean).join('・')}</Typography>}
                        {!report && <ExpandMore sx={{ fontSize: 16, color: 'text.secondary', transform: exp ? 'rotate(180deg)' : 'none' }} />}
                      </Box>
                      {exp && (
                        <Box sx={{ pb: 1.25, px: mob ? 0.75 : 0 }} data-testid="ca-theme-item-detail">
                          {e.kind === 'item' && <><SourceTags it={it} /><Box mt={0.5}><ActionDetail it={it} market={market} thumb={thumb} compact={mob} /></Box></>}
                          {e.kind === 'market' && <Typography fontSize={13} lineHeight={1.7}>{it.reason ? `${it.reason}｜` : ''}{it.marketFinding}{it.metrics?.length ? `（${it.metrics.map((y) => `${y.label} ${y.text}`).join('；')}）` : ''}<Box component="span" sx={{ color: 'text.secondary', ml: 0.75 }}>市場建議 {it.priority}</Box></Typography>}
                          {e.kind === 'threat' && <Typography fontSize={13} lineHeight={1.7}>{it.strategy?.replace(/\*\*/g, '') || ''}<Box component="span" sx={{ color: 'text.secondary', ml: 0.75 }}>威脅：{LEVEL_TXT[it.level]}風險 {it.score}/25</Box></Typography>}
                        </Box>
                      )}
                    </Box>
                  );
                })}
               </Box>
              </Box>
            )}
          </Box>
        );
      })}
    </Stack>
  );
}

function DiffOpportunitySection({ results, sites, c, o, plan, chips, thumb, report, market, title }) {
  const [openTheme, setOpenTheme] = useState(null);
  const { isMobile } = useDevice();
  const themes = useMemo(() => groupThemes(plan), [plan]);
  const f = useMemo(() => featureSplit(coreMatrix(c), sites), [c, sites]);
  const own = sites.some((s) => s.isOwn);
  if (!c && !o) return <Section title={title}><Box p={2}><NoData>資料不足：{results.compare?.project?.reason || '沒有進行競品比較'}</NoData></Box></Section>;
  return (<>
    <Section title={title}>
      <Box sx={{ p: { xs: 1.5, sm: 2 } }} data-testid="ca-diff">
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 2, pb: 1.5, borderBottom: '1px solid #eceae6' }} data-testid="ca-diff-kpis">
          {own
            ? <Metric label="我方優勢" value={`${f.ownLead.length} 項`} color="#047857" />
            : <Metric label="各站都有" value={`${f.allHave.length} 項`} />}
          <Metric label="功能差異" value={`${f.diff.length} 項`} color="#4f46e5" />
          <Metric label={market ? '參考做法' : '改善主題'} value={`${themes.filter((t) => t.id !== 'keep').length} 類`} />
        </Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: isMobile || report ? 'minmax(0,1fr)' : 'minmax(0, 6fr) minmax(0, 5fr)', gap: 3, mt: 2 }}>
          {c ? <DiffMatrix c={c} sites={sites} results={results} report={report} /> : <NoData>沒有競品比較結果</NoData>}
          <Box minWidth={0}>
            <Typography fontSize={14.5} fontWeight={700} mb={0.75}>{market ? '值得參考的做法' : '整合改善建議'}</Typography>
            {o ? <ThemeList themes={themes} market={market} thumb={thumb} report={report} openTheme={openTheme} setOpenTheme={setOpenTheme} /> : <NoData>沒有產生{market ? '可參考的做法' : '改善建議'}</NoData>}
          </Box>
        </Box>
      </Box>
    </Section>
  </>);
}

/**
 * 分析結果（分頁與報告共用）
 * results：各 Agent 結果（{ agent: { siteId | 'project': data } }）；report：報告模式（建議預設展開、不顯示篩選）
 */
// sections：只顯示部分章節（綜合報告的附錄用）；labels：章節標題覆寫
export default function ResultsTab({ project, results, pages, report = false, links = [], threats = null, sections = null, labels = {} }) {
  const on = (k) => !sections || sections.includes(k);
  const ev = useEvidence(pages, project.sites);
  const stale = useMemo(() => staleEvidence(results, pages), [results, pages]);
  const c = ok(results.compare?.project); const o = ok(results.optimize?.project); const m = ok(results.master?.project);
  const sites = orderSites(project.sites);
  const items = useMemo(() => o?.items || [], [o]);
  const market = isMarketMode(project);
  const chapters = reportChapters({ project, results });
  // 整合行動清單：市場洞察的功能建議、威脅對應到改善建議（程式比對，不重新分析）
  const plan = useMemo(() => buildActionPlan({ items, suggestions: ok(results.market?.project)?.suggestions || [], threats: threats || [], market }), [items, results.market, threats, market]);
  const swot = useMemo(() => (market ? null : buildSwot({ project, results, threats })), [market, project, results, threats]);
  const doc = useDoc();
  return (
    // 表格樣式與報告相同（報告由外層 article 套用）
    <Stack gap={doc ? 0 : 1.5} sx={doc ? undefined : DOC_TABLE_SX}>
      {stale?.missing > 0 && (
        <Alert severity="warning" data-testid="ca-stale-notice" sx={{ fontSize: 13, mb: doc ? 1 : 0, '@media print': { display: 'none' } }}>
          網站已重新擷取，{stale.missing === stale.total ? '依據頁面都' : `${stale.total} 個依據頁面中有 ${stale.missing} 個`}已更新，舊截圖看不到。請按「重新分析」。
        </Alert>
      )}
      {on('summary') && <SummarySection c={c} m={m} items={items} sites={sites} market={market} title={chapterLabel(chapters, 'summary')} links={report ? [] : links} swot={swot} chips={ev.chips} swotLinks={report ? [] : links} />}
      {(on('diff') || on('compare') || on('actions')) && <DiffOpportunitySection results={results} sites={sites} c={c} o={o} plan={plan} chips={ev.chips} thumb={ev.thumb} report={report} market={market} title={labels.diff || chapterLabel(chapters, 'diff')} />}
      {!c && !o && !m && <Alert severity="info" sx={{ fontSize: 13 }}>沒有跨網站比較。</Alert>}
      {ev.dialog}
    </Stack>
  );
}
