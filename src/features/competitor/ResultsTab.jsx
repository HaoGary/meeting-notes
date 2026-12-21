// 分析結果：依閱讀優先順序呈現（先結論、再差異、再建議），詳細內容預設收合
// 1. 整體分析摘要  2. 競品比較（比較總覽矩陣＋明細）  3. 功能差異（10 項核心功能）  4. 優先改善建議
// - 看不到、無法確認的內容不列為缺點，也不在畫面上顯示（「未驗證」不呈現）
// - 比較模式的建議：我方現況 → 競品做法縮圖、差距、影響任務、驗證指標、判斷依據（優先順序由 Worker 依影響與可信度計算）
// - 相同的發現只出現一次：已在第 2、3 節引用的單站發現，第 4 節不再列出（依 compare.cited）
// - 依據、評分理由、完整清單都收在「依據 n」、點開或詳細分頁中，不會刪除
import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Link, Popover, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { buildActionPlan } from './actionPlan';
import { SWOT_CELLS, buildSwot } from './swot';
import { CORE_FEATURES, chapterLabel, chunkSites, featureValue, isMarketMode, reportChapters } from './constants';
import { Section } from './OverviewTab';
import { DOC_TABLE_SX, useDoc } from './doc';
import { SITE_COLORS } from './MobileResults';
import { Sev, VAL, VERDICT, ValIcon, scoreDetailOf, scoreTip, staleEvidence, useEvidence } from './ResultTabs';
import { MobileDiff, MobileFindings, MobileLegend, MobileSites } from './MobileResults';
import { useDevice } from '../../hooks/useDevice';
import { coreMatrix, hasVerdicts } from './CompareViz'; // VerdictOverview、FeatureGap 保留於 CompareViz（目前未使用）
import { featureSplit, groupThemes, themeIdOfFeature } from './opportunity';

const ok = (d) => (d && !d.insufficient ? d : null);
const SEV_ORDER = { high: 0, medium: 1, low: 2 };
const NoData = ({ children = '資料不足' }) => <Typography fontSize={13} color="text.disabled">{children}</Typography>;

// 我方放第一個
const orderSites = (sites) => [...sites].sort((a, b) => Number(!!b.isOwn) - Number(!!a.isOwn));

// 單站發現清單（競品比較表的「響應式」列；「功能與流程」列依需求移除）：src 與 Worker 事實清單的來源編號一致，用來排除已引用的項目
function findingsOf(results, siteId) {
  const rwd = results.rwd?.[siteId];
  const area = (d, build) => (!d ? { state: 'none', items: [] } : d.insufficient ? { state: 'insufficient', reason: d.reason, items: [] } : { state: 'ok', items: build(d) });
  return [
    ['響應式', 'uiux', area(rwd, (d) => (d.issues || []).map((x, i) => ({ src: `rwd:issue:${i}`, title: x.title, severity: x.severity, detail: x.detail, recommendation: x.recommendation, evidence: x.evidence })))],
  ];
}

// 發現項目：標題一行，點開看說明、建議與依據
function FindingItem({ item, chips }) {
  const [anchor, setAnchor] = useState(null);
  return (
    <>
      <Box component="button" type="button" onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ all: 'unset', boxSizing: 'border-box', display: 'flex', gap: 0.75, alignItems: 'flex-start', width: '100%', cursor: 'pointer', py: 0.4, borderRadius: 1, '&:hover': { bgcolor: '#f9fafb' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
        <Box sx={{ flex: 'none', mt: 0.1 }}><Sev s={item.severity} /></Box>
        <Typography fontSize={13} lineHeight={1.6}>{item.title}</Typography>
      </Box>
      <Popover open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        <Box sx={{ p: 1.75, maxWidth: 440 }}>
          {item.context && <Typography fontSize={12} color="text.secondary">{item.context}</Typography>}
          <Typography fontSize={14} fontWeight={700} mb={0.5}>{item.title}</Typography>
          {item.detail && <Typography fontSize={13} color="text.secondary" mb={0.75} lineHeight={1.7}>{item.detail}</Typography>}
          {item.recommendation && <Typography fontSize={13} mb={0.75} lineHeight={1.7}><b>建議：</b>{item.recommendation}</Typography>}
          {item.evidence?.length > 0 && <>{chips(item.evidence)}</>}
        </Box>
      </Popover>
    </>
  );
}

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

// 對照表共用：每個網站一組欄位，下分兩欄；第一欄為比較面向。
// 表格外觀（格線、底色、字級、對齊、間距）統一由 DOC_TABLE_SX（doc.js）設定，這裡只保留欄寬與固定欄
// 第一欄固定在左側，網站多時左右捲動仍看得到比較面向
const labelCell = { width: { xs: 110, sm: 150 }, minWidth: { xs: 110, sm: 140 }, position: 'sticky', left: 0, zIndex: 1 };
const Points = ({ items }) => (items?.length
  ? <Box component="ol" sx={{ m: 0, pl: 2.25, '& li': { mb: 0.25 } }}>{items.map((t, i) => <li key={i}>{t}</li>)}</Box>
  : <Typography fontSize={13.5} color="text.disabled">—</Typography>);

const siteColor = (i) => SITE_COLORS[i % SITE_COLORS.length];
const siteName = (s) => `${s.name}${s.isOwn && !s.name.includes('我方') ? '（我方）' : ''}`;
// 網站色標頭（sub：每站下分兩欄，例如 優點／缺點）
function SiteHead({ sites, first, sub, all = sites }) {
  // 簡潔樣式：網站名稱前加色點標示身分，不使用色塊
  const label = (s) => (<Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}><Box component="span" aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', flex: 'none', bgcolor: siteColor(all.indexOf(s)) }} />{siteName(s)}</Box>);
  return (
    <TableHead>
      <TableRow>
        <TableCell rowSpan={sub ? 2 : 1} sx={{ ...labelCell, zIndex: 2 }}>{first}</TableCell>
        {sites.map((s) => <TableCell key={s.id} colSpan={sub ? 2 : 1} sx={{ minWidth: sub ? undefined : 150 }}>{label(s)}</TableCell>)}
      </TableRow>
      {sub && (
        <TableRow>
          {sites.flatMap((s) => [
            <TableCell key={`${s.id}a`} sx={{ minWidth: 120 }}>{sub[0]}</TableCell>,
            <TableCell key={`${s.id}b`} sx={{ minWidth: 120 }}>{sub[1]}</TableCell>,
          ])}
        </TableRow>
      )}
    </TableHead>
  );
}
const tableSx = (minWidth) => ({ minWidth });

// 報告列印：網站多時寬表格會被裁切，列印時改成每張表最多 3 個網站（平均分組，第一欄比較面向每張都有）
const screenOnly = { '@media print': { display: 'none !important' } };
const printOnly = { display: 'none', '@media print': { display: 'block' } };
// report＝true 時：畫面上一張表（放不下時表格內左右滑動，頁面不動）；列印時依網站分組成多張表（每張最多 3 個網站）並縮放到紙張寬度
function SiteTables({ sites, report, render }) {
  if (!report) return render(sites);
  const groups = chunkSites(sites);
  if (groups.length === 1) return render(sites);
  return (
    <>
      <Box sx={screenOnly}>{render(sites)}</Box>
      <Box sx={printOnly}>
        {groups.map((g, i) => (
          <Box key={g.map((x) => x.id).join()} className="ca-print-group" sx={{ mt: i ? 2 : 0 }}>
            <Typography className="ca-print-caption" fontSize={12} color="text.secondary" mb={0.5}>網站 {sites.indexOf(g[0]) + 1}–{sites.indexOf(g[g.length - 1]) + 1}／共 {sites.length} 個</Typography>
            {render(g, sites)}
          </Box>
        ))}
      </Box>
    </>
  );
}

// ── 2. 競品比較（原 2 關鍵差異、3 優勢與待改善、4 重點發現整合為一張對照表） ──
// 每個網站一組欄位，下分「優點」「缺點」；列：關鍵差異面向 → 整體評估 → 響應式→ 體驗分數 → 功能差異
function CompareSection({ results, sites, c, chips, report, findings = true, title = '2. 競品比較', detailOnly = false, fold = {} }) {
  const viz = hasVerdicts(c); // 有領先／相近／較弱判定：比較總覽矩陣＋明細（分數、功能差異移到矩陣與第 3 節）
  const { isMobile } = useDevice();
  const cited = useMemo(() => new Set(c?.cited || []), [c]);
  const data = findings ? sites.map((s) => ({ s, areas: findingsOf(results, s.id) })) : [];
  const areas = data[0]?.areas.map(([label]) => label) || [];
  if (!c && !areas.length) return <Section title={title}><Box p={2}><NoData>資料不足：{results.compare?.project?.reason || '沒有進行競品比較'}</NoData></Box></Section>;
  const best = (scores) => Math.max(...sites.map((s) => scores[s.id] ?? -1)); // 最高分以全部網站比較
  // 功能差異：只列 10 項核心功能（依 CORE_FEATURES 順序），其餘不顯示
  const features = CORE_FEATURES.map((f) => (c?.matrix || []).find((m) => m.feature === f)).filter(Boolean);
  const Group = ({ title: t, extra, cols }) => (
    <TableRow className="ca-keep-next"><TableCell colSpan={cols}>
      <Stack direction="row" alignItems="center" gap={1.5} flexWrap="wrap">{t}{extra}</Stack>
    </TableCell></TableRow>
  );
  const label = (t, sx) => <TableCell sx={{ ...labelCell, ...sx }}><Typography fontSize={14.5} fontWeight={700}>{t}</Typography></TableCell>;
  const txt = (arr) => (arr || []).slice(0, 3).map((x) => (typeof x === 'string' ? x : x.text));
  const sorted = (items) => items.slice().sort((x, y) => (SEV_ORDER[x.severity] ?? 2) - (SEV_ORDER[y.severity] ?? 2));
  const renderFresh = (fresh) => <>{fresh.slice(0, 2).map((x) => <FindingItem key={x.src} item={x} chips={chips} />)}{fresh.length > 2 && <Typography fontSize={12} color="text.disabled" mt={0.25}>另有 {fresh.length - 2} 項</Typography>}</>;
  const table = (subset, all) => {
    const cols = subset.length * 2 + 1;
    return (
      <TableContainer>
        <Table size="small" sx={tableSx(150 + subset.length * 240)}>
          <SiteHead sites={subset} all={all} first="比較面向" sub={['優點', '缺點']} />
          <TableBody>
            {!detailOnly && c?.rows?.length > 0 && c.rows.map((r, i) => (
              <TableRow key={`r${i}`}>
                {label(r.topic)}
                {subset.flatMap((s) => {
                  const cell = r.cells?.[s.id] || { verdict: 'unknown' };
                  if (cell.verdict === 'unknown') return [<TableCell key={s.id} colSpan={2} sx={{ color: 'text.disabled' }}>資料不足</TableCell>];
                  if (!cell.pros && !cell.cons) return [<TableCell key={s.id} colSpan={2}>{cell.text}</TableCell>];
                  return [<TableCell key={`${s.id}p`}><Points items={cell.pros} /></TableCell>, <TableCell key={`${s.id}c`}><Points items={cell.cons} /></TableCell>];
                })}
              </TableRow>
            ))}
            {!detailOnly && c && !c.rows && c.highlights?.length > 0 && c.highlights.map((h, i) => (
              <TableRow key={`h${i}`}>{label(h.title)}<TableCell colSpan={subset.length * 2}>{h.detail}</TableCell></TableRow>
            ))}
            {c?.perSite && (
              <TableRow>
                {label('整體評估')}
                {subset.flatMap((s) => {
                  const ps = c.perSite[s.id];
                  if (!ps) return [<TableCell key={s.id} colSpan={2} sx={{ color: 'text.disabled' }}>資料不足</TableCell>];
                  return [<TableCell key={`${s.id}a`}><Points items={txt(ps.strengths)} /></TableCell>, <TableCell key={`${s.id}b`}><Points items={txt(ps.weaknesses)} /></TableCell>];
                })}
              </TableRow>
            )}
            {areas.map((lb, ai) => (
              <TableRow key={`f${lb}`}>
                {label(lb)}
                {data.filter(({ s }) => subset.includes(s)).map(({ s, areas: list }) => {
                  const a = list[ai][2];
                  const items = sorted(a.items);
                  const fresh = items.filter((x) => !cited.has(`${s.id}|${x.src}`));
                  const muted = (t) => <Typography fontSize={13.5} color="text.disabled">{t}</Typography>;
                  return (
                    <TableCell key={s.id} colSpan={2}>
                      {a.state === 'none' ? muted('未分析') : a.state === 'insufficient' ? muted('資料不足') : !items.length ? muted('沒有明顯問題') : !fresh.length ? muted('重點已列於上方') : renderFresh(fresh)}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
            {c?.dimensions?.length > 0 && (
              <>
                <Group cols={cols} title="體驗分數（0–100）" extra={<Typography component="span" fontSize={11.5} color="text.disabled" fontWeight={400}>滑過分數看理由</Typography>} />
                {c.dimensions.map((dm) => {
                  const top = best(dm.scores);
                  return (
                    <TableRow key={dm.key}>
                      <TableCell sx={{ ...labelCell, py: 1, fontSize: 13.5 }}>{dm.label}</TableCell>
                      {subset.map((s) => {
                        const n = dm.scores[s.id] ?? null;
                        const tip = scoreTip(n, scoreDetailOf(results, s.id, dm.key));
                        return (
                          <TableCell key={s.id} colSpan={2}>
                            <Tooltip title={tip ? <span style={{ whiteSpace: 'pre-line' }}>{tip}</span> : ''}>
                              <Typography component="span" fontSize={15} fontWeight={n != null && n === top ? 800 : 400} color={n == null ? 'text.disabled' : 'text.primary'} sx={{ fontVariantNumeric: 'tabular-nums' }}>{n ?? '—'}</Typography>
                            </Tooltip>
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  );
                })}
              </>
            )}
            {!detailOnly && !viz && c?.matrix?.length > 0 && (
              <>
                <Group cols={cols} title={`功能差異（核心 ${features.length} 項）`} />
                {features.map((m) => (
                  <TableRow key={m.feature}>
                    <TableCell sx={{ ...labelCell, py: 1, fontSize: 13.5 }}>{m.feature}</TableCell>
                    {subset.map((s) => { const v = featureValue(m.feature, m.values[s.id], s); const x = VAL[v] || VAL.none; return (
                      <TableCell key={s.id} colSpan={2}><Stack direction="row" alignItems="center" gap={0.75}><ValIcon v={v} /><Typography fontSize={13.5} color={['yes', 'partial'].includes(v) ? 'text.primary' : 'text.disabled'}>{x.label}</Typography></Stack></TableCell>
                    ); })}
                  </TableRow>
                ))}
                {!features.length && <TableRow><TableCell colSpan={cols} sx={{ color: 'text.disabled' }}>沒有核心功能的檢核結果</TableCell></TableRow>}
              </>
            )}
          </TableBody>
        </Table>
      </TableContainer>
    );
  };
  return (
    <Section title={title} {...fold}>
      <Box sx={{ p: { xs: 1.5, sm: 2 } }}>
        {/* 手機（分析結果與報告相同）：窄表格，不需左右滑動；網站名稱只在圖例出現一次 */}
        {isMobile && <Box mb={1.5}><MobileLegend sites={sites} icons={!viz && c?.matrix?.length > 0} /></Box>}
        {isMobile ? (
          <Stack gap={1.5}>
            {c && !detailOnly && <MobileDiff c={viz ? { ...c, matrix: [] } : c} sites={sites} results={results} features={features} scoreDetailOf={scoreDetailOf} />}
            {c && detailOnly && c.dimensions?.length > 0 && <MobileDiff c={{ ...c, rows: [], matrix: [] }} sites={sites} results={results} features={[]} scoreDetailOf={scoreDetailOf} />}
            {c?.perSite && <MobileSites c={c} sites={sites} />}
            {areas.length > 0 && <MobileFindings sites={sites} cited={cited} data={data.map(({ s, areas: a }) => ({ s, areas: a.map(([lb, k, x]) => [lb, k, { ...x, items: sorted(x.items) }]) }))} renderItem={renderFresh} />}
          </Stack>
        ) : <SiteTables sites={sites} report={report} render={table} />}
      </Box>
    </Section>
  );
}

// ── 3. 功能差異：依群組列出，群組列顯示覆蓋率；預設只顯示各站不同的功能 ──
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
function ActionDetail({ it, market, thumb }) {
  return (
    <>
      {it.current && (
        <Stack direction="row" gap={1.5} mb={1.25} className="ca-rec-thumbs">
          {thumb(it.ownEvidence, '我方現況')}
          {it.competitor && thumb(it.compEvidence, '競品做法')}
        </Stack>
      )}
      <Stack gap={0.5}>
        {(market ? [['常見缺口', it.problem], ['參考做法', it.solution], ['效益', it.benefit]]
          : it.current ? [
            ...(it.defectType ? [['類型', it.defectType], ['判斷方法', (it.methods || []).join('、')], ...(it.location?.length ? [['發生位置', it.location.join('、')]] : []), ...(it.severity ? [['嚴重程度', it.severity]] : [])] : []),
            ['我方現況', it.current], ...(it.competitor ? [['競品做法', it.competitor]] : []), ['差距', it.gap],
            ...(it.userImpact ? [['使用者影響', it.userImpact]] : []), ...(it.businessImpact ? [['商業影響', `${it.businessImpact}（推論）`]] : []), ...(it.verify ? [['先確認', it.verify]] : []),
            ['改善做法', it.solution], ['影響任務', it.taskLabel], ['驗證指標', it.metric], ['判斷依據', basisShort(it.basis)]]
          : [['問題', it.problem], ['改善方案', it.solution], ['預期效益', it.benefit]]).concat(refRows(it)).map(([k, v], i) => (
          <Stack key={`${k}-${i}`} direction="row" gap={{ xs: 1.25, sm: 2 }} alignItems="flex-start">
            <Typography fontSize={13} fontWeight={600} color="text.secondary" sx={{ width: 72, flex: 'none', lineHeight: 1.7 }}>{k}</Typography>
            <Typography fontSize={13} lineHeight={1.7} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{v || '資料不足'}</Typography>
          </Stack>
        ))}
      </Stack>
    </>
  );
}

// ── 2. 競品差異與改善機會：指標＋洞察 → 功能差異矩陣（含體驗面向，點列展開）｜整合改善建議（依主題） → 各網站詳細分析（收合） ──
const CELL = { yes: ['#047857', '#ecfdf5'], partial: ['#b45309', '#fffbeb'], not_found: ['#9ca3af', 'transparent'], no: ['#9ca3af', 'transparent'], none: ['#d1d5db', 'transparent'] };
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

function DiffMatrix({ c, sites, results, chips, report, themes, onTheme }) {
  const [mode, setMode] = useState('diff');
  const [open, setOpen] = useState({});
  const matrix = useMemo(() => coreMatrix(c), [c]);
  const f = useMemo(() => featureSplit(matrix, sites), [matrix, sites]);
  const rows = mode === 'diff' ? f.diff : mode === 'same' ? f.same : matrix;
  const shown = report ? matrix : rows;
  const topics = (c?.rows || []).filter((r) => r.cells);
  const toggle = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const fnOf = (s, name) => (results.function?.[s.id]?.features || []).find((x) => x.name === name);
  const themeName = (id) => themes.find((t) => t.id === id);
  const grid = { display: 'grid', gridTemplateColumns: `minmax(96px, 1.4fr) repeat(${sites.length}, minmax(0, 1fr)) 20px`, alignItems: 'center', columnGap: 0.75 };
  const headRow = (label) => (
    <Box sx={{ ...grid, py: 0.75, borderBottom: '1px solid #eceae6' }}>
      <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
      {sites.map((s) => <Typography key={s.id} fontSize={12.5} fontWeight={700} textAlign="center" color={s.isOwn ? 'primary.main' : 'text.primary'} noWrap title={s.name}>{s.name.replace(/（我方）$/, '')}</Typography>)}
      <span />
    </Box>
  );
  const rowBtn = (k, label, cells, extra) => (
    <Box key={k} sx={{ borderBottom: '1px solid #f1f0ee' }}>
      <Box component={report ? 'div' : 'button'} type={report ? undefined : 'button'} onClick={report ? undefined : () => toggle(k)} aria-expanded={report ? undefined : !!open[k]} data-testid="ca-diff-row"
        sx={{ ...grid, width: '100%', border: 0, m: 0, font: 'inherit', color: 'inherit', textAlign: 'left', bgcolor: 'transparent', py: 0.75, cursor: report ? 'default' : 'pointer', '&:hover': report ? undefined : { bgcolor: '#faf9f7' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
        <Typography fontSize={13.5} fontWeight={500} lineHeight={1.4}>{label}</Typography>
        {cells}
        {report ? <span /> : <ExpandMore sx={{ fontSize: 17, color: 'text.secondary', transform: open[k] ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />}
      </Box>
      {(report || open[k]) && <Box sx={{ pb: 1.25, pl: { sm: 1 } }} data-testid="ca-diff-detail">{extra}</Box>}
    </Box>
  );
  const valCell = (v, s) => { const x = VAL[v] || VAL.none; const [fg, bg] = CELL[v] || CELL.none; const I = x.icon; return (
    <Box key={s.id} title={`${s.name}：${x.label}`} sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: 28, borderRadius: 1, bgcolor: bg }}>
      {['yes', 'partial'].includes(v) ? <I sx={{ fontSize: 18, color: fg }} aria-label={x.label} /> : <Typography fontSize={14} color={fg} aria-label={x.label}>－</Typography>}
    </Box>
  ); };
  const verdictCell = (cell, s) => { const x = VERDICT[cell?.verdict] || VERDICT.unknown; return (
    <Box key={s.id} title={`${s.name}：${x.label}`} sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: 28, borderRadius: 1, bgcolor: x.bg, color: x.color, fontSize: 12.5, fontWeight: 700 }}><span aria-hidden>{x.mark}</span><Box component="span" sx={{ ml: 0.4, display: { xs: 'none', sm: 'inline' } }}>{x.label}</Box></Box>
  ); };
  const themeChip = (id) => { const t = themeName(id); return t ? <Link key={id} component="button" type="button" underline="hover" onClick={() => onTheme(id)} sx={{ fontSize: 12.5 }}>相關改善：{t.name} →</Link> : null; };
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
          <Stack gap={0.75}>
            {sites.map((s) => { const v = m.values?.[s.id] || 'none'; const d = fnOf(s, m.feature); return (
              <Box key={s.id}>
                <Typography fontSize={13} lineHeight={1.6}><b>{s.name}</b><Box component="span" sx={{ color: 'text.secondary', ml: 0.75 }}>{(VAL[v] || VAL.none).label}</Box>{d?.detail && <Box component="span">：{d.detail}</Box>}</Typography>
                {d?.evidence?.length > 0 && <Box mt={0.25}>{chips(d.evidence.map((e) => ({ ...e, siteId: s.id })))}</Box>}
              </Box>
            ); })}
            {themeChip(themeIdOfFeature(m.feature))}
          </Stack>
        )))}
        {!shown.length && <Typography fontSize={13} color="text.disabled" py={1}>{mode === 'diff' ? '各站功能狀態相同' : '沒有共同狀態的功能'}</Typography>}
        <Stack direction="row" gap={1.5} justifyContent="center" mt={1} flexWrap="wrap">
          {[['yes', '已觀察到'], ['partial', '部分'], ['not_found', '未觀察到']].map(([v, l]) => <Stack key={v} direction="row" alignItems="center" gap={0.5}>{v === 'not_found' ? <Typography fontSize={13} color="#9ca3af">－</Typography> : <ValIcon v={v} />}<Typography fontSize={12} color="text.secondary">{l}</Typography></Stack>)}
        </Stack>
        <Typography fontSize={12} color="text.secondary" textAlign="center">「未觀察到」＝擷取的頁面中沒有看到，不代表網站沒有。</Typography>
      </>)}
      {topics.length > 0 && (
        <Box mt={matrix.length ? 2.5 : 0} data-testid="ca-diff-topics">
          <Typography fontSize={14.5} fontWeight={700} mb={0.5}>體驗面向</Typography>
          {headRow('比較面向')}
          {topics.map((r) => rowBtn(`t-${r.topic}`, r.topic, sites.map((s) => verdictCell(r.cells[s.id], s)), (
            <Stack gap={0.75}>
              {sites.map((s) => { const cell = r.cells[s.id] || { verdict: 'unknown' }; const pros = (cell.pros || []).map((x) => (typeof x === 'string' ? x : x.text)); const cons = (cell.cons || []).map((x) => (typeof x === 'string' ? x : x.text)); return (
                <Box key={s.id}>
                  <Typography fontSize={13} lineHeight={1.6}><b>{s.name}</b><Box component="span" sx={{ color: 'text.secondary', ml: 0.75 }}>{(VERDICT[cell.verdict] || VERDICT.unknown).label}</Box></Typography>
                  {cell.verdict === 'unknown' ? <Typography fontSize={12.5} color="text.disabled">資料不足</Typography> : (<>
                    {pros.length > 0 && <Typography fontSize={12.5} lineHeight={1.6}>做法：{pros.join('；')}</Typography>}
                    {cons.length > 0 && <Typography fontSize={12.5} lineHeight={1.6} color="#b91c1c">待改善：{cons.join('；')}</Typography>}
                    {!pros.length && !cons.length && cell.text && <Typography fontSize={12.5} lineHeight={1.6}>{cell.text}</Typography>}
                  </>)}
                  {cell.evidence?.length > 0 && <Box mt={0.25}>{chips(cell.evidence)}</Box>}
                </Box>
              ); })}
              {themeChip(themeIdOfFeature(r.topic))}
            </Stack>
          )))}
        </Box>
      )}
    </Box>
  );
}

function ThemeList({ themes, market, thumb, report, openTheme, setOpenTheme }) {
  const [openItem, setOpenItem] = useState({});
  const priChip = (p) => (p ? <Chip size="small" label={p} sx={{ height: 20, fontWeight: 600, fontSize: 11.5, borderRadius: 1, color: PRI_CHIP[p.split('／')[0]]?.[0] || '#4b5563', bgcolor: PRI_CHIP[p.split('／')[0]]?.[1] || '#f3f4f6', '& .MuiChip-label': { px: 0.75 } }} /> : null);
  if (!themes.length) return <NoData>{market ? '沒有可參考的做法' : '沒有依據足夠的改善建議'}</NoData>;
  return (
    <Stack gap={1} data-testid="ca-themes">
      {themes.map((t) => {
        const on = report || openTheme === t.id;
        return (
          <Box key={t.id} id={`ca-theme-${t.id}`} sx={{ border: '1px solid #e2e0dc', borderRadius: 1.5, bgcolor: '#fff' }} data-testid="ca-theme">
            <Box component={report ? 'div' : 'button'} type={report ? undefined : 'button'} onClick={report ? undefined : () => setOpenTheme(on ? null : t.id)} aria-expanded={report ? undefined : on}
              sx={{ width: '100%', border: 0, m: 0, font: 'inherit', color: 'inherit', textAlign: 'left', bgcolor: 'transparent', display: 'block', px: 1.5, py: 1.25, cursor: report ? 'default' : 'pointer', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
              <Stack direction="row" alignItems="center" gap={1}>
                {t.id !== 'keep' && priChip(t.priority)}
                <Typography fontSize={14.5} fontWeight={700} flex={1} minWidth={0}>{t.name}</Typography>
                {!report && <ExpandMore sx={{ fontSize: 18, color: 'text.secondary', transform: on ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />}
              </Stack>
              <Typography fontSize={13} color="text.secondary" mt={0.25}>{t.summary}</Typography>
              <Stack direction="row" gap={0.5} mt={0.5} alignItems="center" flexWrap="wrap">
                <Typography fontSize={12} color="text.secondary" mr={0.5}>成本：{t.cost}・整合 {t.entries.length} 項</Typography>
                {t.sources.map((x) => <MiniTag key={x} c={SRC_TAG[x]} label={x} />)}
              </Stack>
            </Box>
            {on && (
              <Box sx={{ borderTop: '1px solid #eceae6', px: 1.5, py: 0.5 }}>
                {t.entries.map((e) => {
                  const it = e.it; const id = e.kind === 'item' ? it.id : e.key; const exp = report || !!openItem[id];
                  return (
                    <Box key={e.key} id={e.kind === 'item' ? `ca-rec-${it.id}` : undefined} sx={{ borderTop: '1px solid #f1f0ee', '&:first-of-type': { borderTop: 0 } }} data-testid="ca-theme-item">
                      <Box component={report ? 'div' : 'button'} type={report ? undefined : 'button'} onClick={report ? undefined : () => setOpenItem((o) => ({ ...o, [id]: !o[id] }))} aria-expanded={report ? undefined : exp}
                        sx={{ width: '100%', border: 0, m: 0, font: 'inherit', color: 'inherit', textAlign: 'left', bgcolor: 'transparent', display: 'flex', alignItems: 'center', gap: 0.75, py: 1, cursor: report ? 'default' : 'pointer' }}>
                        {!market && priChip(e.priority)}
                        <Typography fontSize={13.5} fontWeight={500} flex={1} minWidth={0}>{e.title}</Typography>
                        <MiniTag c={SRC_TAG[e.source]} label={e.source} />
                        {e.kind === 'item' && <Typography fontSize={12} color="text.secondary" sx={{ whiteSpace: 'nowrap', display: { xs: 'none', sm: 'block' } }}>{[it.defectType || it.area, it.cost && `成本${it.cost}`].filter(Boolean).join('・')}</Typography>}
                        {!report && <ExpandMore sx={{ fontSize: 16, color: 'text.secondary', transform: exp ? 'rotate(180deg)' : 'none' }} />}
                      </Box>
                      {exp && (
                        <Box sx={{ pb: 1.25 }} data-testid="ca-theme-item-detail">
                          {e.kind === 'item' && <><SourceTags it={it} /><Box mt={0.5}><ActionDetail it={it} market={market} thumb={thumb} /></Box></>}
                          {e.kind === 'market' && <Typography fontSize={13} lineHeight={1.7}>{it.reason ? `${it.reason}｜` : ''}{it.marketFinding}{it.metrics?.length ? `（${it.metrics.map((y) => `${y.label} ${y.text}`).join('；')}）` : ''}<Box component="span" sx={{ color: 'text.secondary', ml: 0.75 }}>市場建議 {it.priority}</Box></Typography>}
                          {e.kind === 'threat' && <Typography fontSize={13} lineHeight={1.7}>{it.strategy?.replace(/\*\*/g, '') || ''}<Box component="span" sx={{ color: 'text.secondary', ml: 0.75 }}>威脅：{LEVEL_TXT[it.level]}風險 {it.score}/25</Box></Typography>}
                        </Box>
                      )}
                    </Box>
                  );
                })}
              </Box>
            )}
          </Box>
        );
      })}
    </Stack>
  );
}

function DiffOpportunitySection({ results, sites, c, o, plan, chips, thumb, report, market, shots, title }) {
  const [openTheme, setOpenTheme] = useState(null);
  const [showDetail, setShowDetail] = useState(false);
  const { isMobile } = useDevice();
  const themes = useMemo(() => groupThemes(plan), [plan]);
  const f = useMemo(() => featureSplit(coreMatrix(c), sites), [c, sites]);
  const total = coreMatrix(c).length;
  const own = sites.some((s) => s.isOwn);
  const nItems = themes.reduce((n, t) => n + t.entries.length, 0);
  const detail = c && (c.perSite || c.dimensions?.length || !shots) ? (
    <CompareSection results={results} sites={sites} c={c} chips={chips} report={report} findings={!shots} detailOnly title="各網站詳細分析" fold={report ? {} : { open: showDetail, onToggle: () => setShowDetail((v) => !v) }} />
  ) : null;
  const goTheme = (id) => { setOpenTheme(id); setTimeout(() => document.getElementById(`ca-theme-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0); };
  if (!c && !o) return <Section title={title}><Box p={2}><NoData>資料不足：{results.compare?.project?.reason || '沒有進行競品比較'}</NoData></Box></Section>;
  return (<>
    <Section title={title}>
      <Box sx={{ p: { xs: 1.5, sm: 2 } }} data-testid="ca-diff">
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 2, pb: 1.5, borderBottom: '1px solid #eceae6' }} data-testid="ca-diff-kpis">
          {own
            ? <Metric label="我方優勢" value={`${f.ownLead.length} 項`} color="#047857" sub={f.ownLead.map((m) => m.feature).join('、') || '沒有競品未觀察到的功能'} />
            : <Metric label="各站都有" value={`${f.allHave.length} 項`} sub={`共比較 ${total} 項功能`} />}
          <Metric label="功能差異" value={`${f.diff.length} 項`} color="#4f46e5" sub={total ? `共比較 ${total} 項功能` : '沒有功能檢核'} />
          <Metric label={market ? '參考做法' : '改善主題'} value={`${themes.filter((t) => t.id !== 'keep').length} 類`} sub={`整合 ${nItems} 項建議`} />
        </Box>
        {c?.summary && <Typography fontSize={14} lineHeight={1.75} mt={1.5} data-testid="ca-diff-insight"><b>綜合洞察</b>　{c.summary}</Typography>}
        <Box sx={{ display: 'grid', gridTemplateColumns: isMobile || report ? 'minmax(0,1fr)' : 'minmax(0, 6fr) minmax(0, 5fr)', gap: 3, mt: 2 }}>
          {c ? <DiffMatrix c={c} sites={sites} results={results} chips={chips} report={report} themes={themes} onTheme={goTheme} /> : <NoData>沒有競品比較結果</NoData>}
          <Box minWidth={0}>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" mb={0.75}>
              <Typography fontSize={14.5} fontWeight={700}>{market ? '值得參考的做法' : '整合改善建議'}</Typography>
              <Typography fontSize={12} color="text.secondary">依改善主題分組</Typography>
            </Stack>
            {o ? <ThemeList themes={themes} market={market} thumb={thumb} report={report} openTheme={openTheme} setOpenTheme={setOpenTheme} /> : <NoData>沒有產生{market ? '可參考的做法' : '改善建議'}</NoData>}
          </Box>
        </Box>
      </Box>
      {/* 報告：各網站詳細分析是本章的小節（h3）；分析結果頁另列一個收合區塊 */}
      {report && detail}
    </Section>
    {!report && detail}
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
  const shots = project.settings?.mode === 'shots'; // 截圖分析：沒有單站發現，比較表不含重點發現列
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
      {(on('diff') || on('compare') || on('actions')) && <DiffOpportunitySection results={results} sites={sites} c={c} o={o} plan={plan} chips={ev.chips} thumb={ev.thumb} report={report} market={market} shots={shots} title={labels.diff || chapterLabel(chapters, 'diff')} />}
      {!c && !o && !m && <Alert severity="info" sx={{ fontSize: 13 }}>沒有跨網站比較。</Alert>}
      {ev.dialog}
    </Stack>
  );
}
