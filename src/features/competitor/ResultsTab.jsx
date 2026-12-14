// 分析結果：依閱讀優先順序呈現（先結論、再差異、再建議），詳細內容預設收合
// 1. 整體分析摘要（含關鍵數字）  2. 競品比較（比較總覽矩陣＋明細）  3. 功能差異（依群組、覆蓋率）  4. 優先改善建議（優先級矩陣＋明細）
// - 看不到、無法確認的內容不列為缺點，也不在畫面上顯示（「未驗證」不呈現）
// - 比較模式的建議：我方現況 → 競品做法縮圖、差距、影響任務、驗證指標、判斷依據（優先順序由 Worker 依影響與可信度計算）
// - 相同的發現只出現一次：已在第 2、3 節引用的單站發現，第 4 節不再列出（依 compare.cited）
// - 依據、評分理由、完整清單都收在「依據 n」、點開或詳細分頁中，不會刪除
import { Fragment, useMemo, useState } from 'react';
import {
  Alert, Box, Chip, IconButton, Popover, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { CORE_FEATURES, PRIORITY, chunkSites, featureValue } from './constants';
import { Section } from './OverviewTab';
import { DOC_TABLE_SX, useDoc } from './doc';
import { SITE_COLORS } from './MobileResults';
import { Sev, VAL, ValIcon, scoreDetailOf, scoreTip, staleEvidence, useEvidence } from './ResultTabs';
import { MobileDiff, MobileFindings, MobileLegend, MobileSites } from './MobileResults';
import { useDevice } from '../../hooks/useDevice';
import { FeatureGap, KeyNumbers, PriorityMatrix, VerdictOverview, hasVerdicts } from './CompareViz';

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
function SummarySection({ c, m, items, sites, market }) {
  const summary = m?.summary || c?.summary;
  return (
    <Section title="1. 整體分析摘要">
      <Box p={2}>
        {summary ? <Typography fontSize={14.5} lineHeight={1.8}>{summary}</Typography> : <NoData>資料不足：AI 結論摘要沒有完成</NoData>}
        {m?.keyPoints?.length > 0 && (
          <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.25, '& li': { fontSize: 13.5, lineHeight: 1.8 } }}>{m.keyPoints.slice(0, 3).map((t, i) => <li key={i}>{t}</li>)}</Box>
        )}
        <KeyNumbers c={c} items={items} sites={sites} market={market} />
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
function CompareSection({ results, sites, c, chips, report, findings = true }) {
  const [more, setMore] = useState(false);
  const viz = hasVerdicts(c); // 有領先／相近／較弱判定：比較總覽矩陣＋明細（分數、功能差異移到矩陣與第 3 節）
  const { isMobile } = useDevice();
  const cited = useMemo(() => new Set(c?.cited || []), [c]);
  const title = '2. 競品比較';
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
            {c?.rows?.length > 0 && c.rows.map((r, i) => (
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
            {c && !c.rows && c.highlights?.length > 0 && c.highlights.map((h, i) => (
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
            {!viz && c?.dimensions?.length > 0 && (
              <>
                <Group cols={cols} title="體驗分數（0–100）" extra={<Typography component="span" fontSize={11.5} color="text.disabled" fontWeight={400}>最高分以粗體標示；滑過分數可看理由</Typography>} />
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
            {!viz && c?.matrix?.length > 0 && (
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
    <Section title={title}>
      <Box sx={{ p: { xs: 1.5, sm: 2 } }}>
        {/* 手機（分析結果與報告相同）：窄表格，不需左右滑動；網站名稱只在圖例出現一次 */}
        {isMobile && <Box mb={1.5}><MobileLegend sites={sites} icons={!viz && c?.matrix?.length > 0} /></Box>}
        {viz && <VerdictOverview c={c} sites={sites} chips={chips} compact={isMobile} />}
        {viz && !report && (
          <Box component="button" type="button" onClick={() => setMore(!more)} aria-expanded={more} data-testid="ca-compare-more"
            sx={{ all: 'unset', display: 'inline-flex', alignItems: 'center', gap: 0.5, mt: 1.5, mb: more ? 1.5 : 0, cursor: 'pointer', color: 'primary.main', fontSize: 14, fontWeight: 600, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } }}>
            {more ? '收合明細' : '查看各面向優缺點、整體評估與其他發現'}<ExpandMore sx={{ fontSize: 20, transform: more ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
          </Box>
        )}
        {viz && report && <Typography fontSize={14} fontWeight={700} mt={2} mb={1}>各面向優缺點與整體評估</Typography>}
        {(!viz || more || report) && (isMobile ? (
          <Stack gap={1.5}>
            {c && <MobileDiff c={viz ? { ...c, dimensions: [], matrix: [] } : c} sites={sites} results={results} features={features} scoreDetailOf={scoreDetailOf} />}
            {c?.perSite && <MobileSites c={c} sites={sites} />}
            {areas.length > 0 && <MobileFindings sites={sites} cited={cited} data={data.map(({ s, areas: a }) => ({ s, areas: a.map(([lb, k, x]) => [lb, k, { ...x, items: sorted(x.items) }]) }))} renderItem={renderFresh} />}
          </Stack>
        ) : <SiteTables sites={sites} report={report} render={table} />)}
      </Box>
    </Section>
  );
}

// ── 3. 功能差異：依群組列出，群組列顯示覆蓋率；預設只顯示各站不同的功能 ──
function FeatureSection({ c, sites, report }) {
  const { isMobile } = useDevice();
  if (!c?.matrix?.length || !hasVerdicts(c)) return null; // 舊格式（沒有判定）的功能差異仍在第 2 節表格中
  return (
    <Section title="3. 功能差異">
      <Box sx={{ p: { xs: 1.5, sm: 2 } }}><FeatureGap c={c} sites={sites} compact={isMobile} report={report} /></Box>
    </Section>
  );
}

// ── 4. 優先改善建議（優先級矩陣＋同樣的格線表格；點列展開問題、方案、效益） ──
const PRI_CHIP = { P0: ['#dc2626', '#fee2e2'], P1: ['#b45309', '#fef3c7'], P2: ['#4b5563', '#f3f4f6'] };

// market：市場研究模式（沒有我方網站）→ 標題改為「值得參考的做法」、不分 P0–P2，依採用網站數排序
function ActionsSection({ o, items: all, report, market, thumb, sites, n = 4 }) {
  const [filter, setFilter] = useState('all');
  const [open, setOpen] = useState({});
  const { isMobile } = useDevice();
  const title = market ? `${n}. 值得參考的做法` : `${n}. 優先改善建議`;
  if (!o) return <Section title={title}><Box p={2}><NoData>資料不足：AI 沒有產生{market ? '可參考的做法' : '改善建議'}</NoData></Box></Section>;
  const items = market ? all.slice().sort((a, b) => (b.sites?.length || 0) - (a.sites?.length || 0)) : all;
  const list = market || filter === 'all' ? items : items.filter((x) => x.priority === filter);
  // 優先級矩陣點選：展開該項並捲到明細
  const pick = (it) => { setFilter('all'); setOpen((o2) => ({ ...o2, [it.id]: true })); setTimeout(() => document.getElementById(`ca-rec-${it.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50); };
  const no = (it) => items.indexOf(it) + 1;
  // 展開後的內容（桌機表格與手機卡片共用）
  const detailOf = (it) => (
    <>
      {it.current && (
        <Stack direction="row" gap={1.5} mb={1.25} className="ca-rec-thumbs">
          {thumb(it.ownEvidence, '我方現況')}
          {it.competitor && thumb(it.compEvidence, '競品做法')}
        </Stack>
      )}
      <Stack gap={0.5}>
        {(market ? [['常見缺口', it.problem], ['參考做法', it.solution], ['效益', it.benefit]]
          : it.current ? [['我方現況', it.current], ...(it.competitor ? [['競品做法', it.competitor]] : []), ['差距', it.gap], ['改善做法', it.solution], ['影響任務', it.taskLabel], ['驗證指標', it.metric], ['判斷依據', it.basis]]
          : [['問題', it.problem], ['改善方案', it.solution], ['預期效益', it.benefit]]).map(([k, v]) => (
          <Stack key={k} direction="row" gap={{ xs: 1.25, sm: 2 }} alignItems="flex-start">
            <Typography fontSize={13} fontWeight={600} color="text.secondary" sx={{ width: 64, flex: 'none', lineHeight: 1.7 }}>{k}</Typography>
            <Typography fontSize={13} lineHeight={1.7} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{v || '資料不足'}</Typography>
          </Stack>
        ))}
      </Stack>
    </>
  );
  const priChip = (it) => <Chip size="small" label={it.priority} sx={{ height: 22, minWidth: 34, fontWeight: 600, fontSize: 12, borderRadius: 1, color: PRI_CHIP[it.priority]?.[0] || PRIORITY[it.priority]?.color, bgcolor: PRI_CHIP[it.priority]?.[1] || PRIORITY[it.priority]?.bg }} />;
  const filters = !report && !market && (
    <Stack direction="row" gap={0.75} flexWrap="wrap">
      {['all', ...Object.keys(PRIORITY)].map((k) => (
        <Chip key={k} size="small" clickable onClick={() => setFilter(k)} label={k === 'all' ? `全部(${items.length})` : `${k}(${items.filter((x) => x.priority === k).length})`}
          variant={filter === k ? 'filled' : 'outlined'} color={filter === k ? 'primary' : 'default'} sx={{ height: 28, borderRadius: 14, px: 0.5, fontSize: 13, fontWeight: filter === k ? 700 : 400, bgcolor: filter === k ? undefined : '#fff' }} />
      ))}
    </Stack>
  );
  // 手機：窄表格（與桌機相同的格線、灰表頭），每項建議一列，點標題展開（報告一律展開）
  const mobileList = (
    <Box data-testid="ca-mobile-actions" sx={{ border: '1px solid #e2e0dc', bgcolor: '#fff' }}>
      <Typography fontSize={14} fontWeight={700} sx={{ px: 1.5, py: 1, bgcolor: '#f4f3f1', borderBottom: '1px solid #e2e0dc' }}>{market ? '做法' : '優先級・建議'}</Typography>
      {list.map((it) => { const expanded = report || !!open[it.id]; const toggle = () => setOpen({ ...open, [it.id]: !open[it.id] }); return (
        <Box key={it.id} id={`ca-rec-${it.id}`} sx={{ borderBottom: '1px solid #e2e0dc', '&:last-child': { borderBottom: 0 } }}>
          <Box component={report ? 'div' : 'button'} type={report ? undefined : 'button'} onClick={report ? undefined : toggle} aria-expanded={report ? undefined : expanded}
            sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', display: 'flex', gap: 1, alignItems: 'flex-start', px: 1.5, py: 1.25, minHeight: 44, cursor: report ? 'default' : 'pointer', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
            {!market && <Box sx={{ flex: 'none', pt: 0.1 }}>{priChip(it)}</Box>}
            <Box flex={1} minWidth={0}>
              <Typography fontSize={14} fontWeight={600} lineHeight={1.5}>{no(it)}. {it.title}</Typography>
              <Typography fontSize={12.5} color="text.secondary" mt={0.25}>{market ? `${(it.sites || []).join('、') || '—'}・` : ''}{it.area}・成本{it.cost}</Typography>
            </Box>
            {!report && <ExpandMore aria-hidden sx={{ flex: 'none', mt: 0.25, fontSize: 20, color: 'text.secondary', transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />}
          </Box>
          {expanded && <Box sx={{ px: 1.5, pb: 1.5, pt: 1.25, borderTop: '1px solid #e2e0dc' }}>{detailOf(it)}</Box>}
        </Box>
      ); })}
    </Box>
  );
  const th = (label, w) => <TableCell sx={{ width: w }}>{label}</TableCell>;
  return (
    <Section title={title} extra={!isMobile && filters}>
      <Box sx={{ p: { xs: 1.5, sm: 2 } }}>
        {isMobile && filters && <Box mb={1.25}>{filters}</Box>}
        {!market && items.some((x) => x.current) && (
          <Typography fontSize={12} color="text.secondary" mb={1}>
            優先順序由系統依影響程度與依據計算：影響高且可信度不是低 → P0（最多 3 項）；影響中，或影響高但可信度低 → P1；其他 → P2。{o.rejected > 0 && ` 已剔除 ${o.rejected} 項依據不足或語氣為假設的建議。`}
          </Typography>
        )}
        {items.length > 0 && <PriorityMatrix items={items} sites={sites} market={market} compact={isMobile} onPick={report ? null : pick} />}
        {!items.length ? <NoData>沒有產生有足夠依據的改善建議</NoData> : isMobile ? mobileList : (
          <TableContainer>
            <Table size="small" sx={tableSx(600)}>
              <TableHead><TableRow>{market ? th('採用網站', 150) : th('優先級', 90)}{th(market ? '做法' : '建議')}{th('面向', 110)}{th('成本', 80)}{!report && th('', 48)}</TableRow></TableHead>
              <TableBody>
                {list.map((it) => {
                  const pr = PRIORITY[it.priority]; const expanded = report || !!open[it.id];
                  const toggle = () => setOpen({ ...open, [it.id]: !open[it.id] });
                  return (
                    <Fragment key={it.id}>
                      <TableRow id={`ca-rec-${it.id}`} className={expanded ? 'ca-keep-next' : undefined} hover={!report} onClick={report ? undefined : toggle} sx={{ cursor: report ? 'default' : 'pointer' }}>
                        {market ? <TableCell sx={{ color: 'text.secondary' }}>{(it.sites || []).join('、') || '—'}</TableCell>
                        : <TableCell><Chip size="small" label={it.priority} sx={{ height: 22, fontWeight: 600, fontSize: 12, borderRadius: 1, color: PRI_CHIP[it.priority]?.[0] || pr.color, bgcolor: PRI_CHIP[it.priority]?.[1] || pr.bg }} /></TableCell>}
                        <TableCell><Typography fontSize={14} fontWeight={500}>{it.title}</Typography></TableCell>
                        <TableCell sx={{ color: 'text.secondary' }}>{it.area}</TableCell>
                        <TableCell sx={{ color: 'text.secondary' }}>{it.cost}</TableCell>
                        {!report && <TableCell><IconButton size="small" aria-label={expanded ? '收合' : '展開'} aria-expanded={expanded} onClick={(e) => { e.stopPropagation(); toggle(); }}><ExpandMore sx={{ fontSize: 18, transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} /></IconButton></TableCell>}
                      </TableRow>
                      {expanded && (
                        <TableRow>
                          <TableCell colSpan={report ? 4 : 5} >
                            {detailOf(it)}
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Box>
    </Section>
  );
}

/**
 * 分析結果（分頁與報告共用）
 * results：各 Agent 結果（{ agent: { siteId | 'project': data } }）；report：報告模式（建議預設展開、不顯示篩選）
 */
export default function ResultsTab({ project, results, pages, report = false }) {
  const ev = useEvidence(pages, project.sites);
  const stale = useMemo(() => staleEvidence(results, pages), [results, pages]);
  const c = ok(results.compare?.project); const o = ok(results.optimize?.project); const m = ok(results.master?.project);
  const sites = orderSites(project.sites);
  const items = o?.items || [];
  const market = project.settings?.mode === 'market' || !project.sites.some((s) => s.isOwn);
  const shots = project.settings?.mode === 'shots'; // 截圖分析：沒有單站發現，比較表不含重點發現列
  const doc = useDoc();
  return (
    // 表格樣式與報告相同（報告由外層 article 套用）
    <Stack gap={doc ? 0 : 1.5} sx={doc ? undefined : DOC_TABLE_SX}>
      {stale?.missing > 0 && (
        <Alert severity="warning" data-testid="ca-stale-notice" sx={{ fontSize: 13, mb: doc ? 1 : 0, '@media print': { display: 'none' } }}>
          分析完成後網站已重新擷取，{stale.missing === stale.total ? '結論引用的頁面都' : `結論引用的 ${stale.total} 個頁面中有 ${stale.missing} 個`}已更新，舊截圖無法顯示。結論仍依上次擷取的內容，請按「重新分析」更新結論與依據。
        </Alert>
      )}
      <SummarySection c={c} m={m} items={items} sites={sites} market={market} />
      <CompareSection results={results} sites={sites} c={c} chips={ev.chips} report={report} findings={!shots} />
      <FeatureSection c={c} sites={sites} report={report} />
      <ActionsSection project={project} o={o} items={items} report={report} thumb={ev.thumb} market={market} sites={sites} n={c?.matrix?.length && hasVerdicts(c) ? 4 : 3} />
      {!c && !o && !m && <Alert severity="info" sx={{ fontSize: 13 }}>這次分析沒有產生跨網站比較。</Alert>}
      {ev.dialog}
    </Stack>
  );
}
