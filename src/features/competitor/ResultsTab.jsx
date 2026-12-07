// 分析結果：依閱讀優先順序呈現（先結論、再差異、再建議），詳細內容預設收合
// 1. 整體分析摘要  2. 競品關鍵差異比較  3. 各競品主要優勢與待改善項目  4. 響應式、功能及流程重點發現  5. 優先改善建議
// - 未驗證項目（擷取範圍內無法確認）不列為缺點：第 3 節另列一列，摘要顯示數量
// - 比較模式的建議：我方現況 → 競品做法縮圖、差距、影響任務、驗證指標、判斷依據（優先順序由 Worker 依影響與可信度計算）
// - 相同的發現只出現一次：已在第 2、3 節引用的單站發現，第 4 節不再列出（依 compare.cited）
// - 依據、評分理由、完整清單都收在「依據 n」、點開或詳細分頁中，不會刪除
import { Fragment, useMemo, useState } from 'react';
import {
  Alert, Box, Chip, IconButton, Popover, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { PRIORITY, UNVERIFIED_RE, chunkSites, cleanUnverified, featureValue, unverifiedOf } from './constants';
import { Section } from './OverviewTab';
import { Sev, VAL, ValIcon, scoreDetailOf, scoreTip, useEvidence } from './ResultTabs';
import { MobileDiff, MobileFindings, MobileSites } from './MobileResults';
import { useDevice } from '../../hooks/useDevice';

const ok = (d) => (d && !d.insufficient ? d : null);
const SEV_ORDER = { high: 0, medium: 1, low: 2 };
const NoData = ({ children = '資料不足' }) => <Typography fontSize={13} color="text.disabled">{children}</Typography>;

// 我方放第一個
const orderSites = (sites) => [...sites].sort((a, b) => Number(!!b.isOwn) - Number(!!a.isOwn));

// 單站發現清單（第 4 節用）：src 與 Worker 事實清單的來源編號一致，用來排除已引用的項目
function findingsOf(results, siteId) {
  const rwd = results.rwd?.[siteId]; const fn = results.function?.[siteId];
  const area = (d, build) => (!d ? { state: 'none', items: [] } : d.insufficient ? { state: 'insufficient', reason: d.reason, items: [] } : { state: 'ok', items: build(d) });
  return [
    ['響應式', 'uiux', area(rwd, (d) => (d.issues || []).map((x, i) => ({ src: `rwd:issue:${i}`, title: x.title, severity: x.severity, detail: x.detail, recommendation: x.recommendation, evidence: x.evidence })))],
    ['功能與流程', 'function', area(fn, (d) => [
      ...(d.flows || []).flatMap((fl, a) => (fl.frictions || []).map((fr, b) => ({ src: `function:friction:${a}:${b}`, title: fr, context: `流程「${fl.name}」`, severity: 'medium', evidence: (fl.evidence || []).map((id) => ({ pageId: id })) }))),
      ...(d.forms || []).flatMap((f, a) => (f.issues || []).map((i, b) => ({ src: `function:form:${a}:${b}`, title: i, context: `表單「${f.name}」`, severity: 'low', evidence: [{ pageId: f.pageId }] }))),
    ].filter((x) => !UNVERIFIED_RE.test(x.title)).map((x) => ({ ...x, title: cleanUnverified(x.title, 500) })))], // 舊的分析結果：看不到的內容改列未驗證項目；去掉 (observed) 標記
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
function SummarySection({ c, m, unverified, sites }) {
  const [showUnv, setShowUnv] = useState(false);
  const summary = m?.summary || c?.summary;
  const unvCount = Object.values(unverified || {}).reduce((n, l) => n + l.length, 0);
  return (
    <Section title="1. 整體分析摘要">
      <Box p={2}>
        {summary ? <Typography fontSize={14.5} lineHeight={1.8}>{summary}</Typography> : <NoData>資料不足：AI 結論摘要沒有完成</NoData>}
        {m?.keyPoints?.length > 0 && (
          <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.25, '& li': { fontSize: 13.5, lineHeight: 1.8 } }}>{m.keyPoints.slice(0, 3).map((t, i) => <li key={i}>{t}</li>)}</Box>
        )}
        {unvCount > 0 && (
          <Box mt={1}>
            <Box component="button" type="button" onClick={() => setShowUnv(!showUnv)} aria-expanded={showUnv} data-testid="ca-unverified-toggle"
              sx={{ border: 0, bgcolor: 'transparent', p: 0, cursor: 'pointer', color: 'text.secondary', fontSize: 12.5, textDecoration: 'underline dotted' }}>
              本次未驗證 {unvCount} 項（擷取範圍內無法確認，不列為缺點）
            </Box>
            {showUnv && (
              <Stack gap={0.5} mt={0.75}>
                {sites.filter((st) => unverified[st.id]?.length).map((st) => (
                  <Box key={st.id}><Typography fontSize={12.5} fontWeight={600} color="text.secondary">{st.name}</Typography>
                    <Box component="ul" sx={{ m: 0, pl: 2.25, '& li': { fontSize: 12.5, color: 'text.secondary', lineHeight: 1.7 } }}>{unverified[st.id].map((t, i) => <li key={i}>{t}</li>)}</Box></Box>
                ))}
              </Stack>
            )}
          </Box>
        )}
      </Box>
    </Section>
  );
}

// ── 2. 競品關鍵差異比較 ──
// 對照表：每個網站一組欄位（網站色標頭），下分「優點」「缺點」兩欄；第一欄為比較面向。
// 此區不附依據畫面，依據在詳細分頁與報告附錄。
const GRID = '#d9dce1';
const SITE_COLORS = ['#8b3f86', '#3a8fd4', '#2458b5', '#0f766e', '#b45309'];
const gridCell = { border: `1px solid ${GRID}`, verticalAlign: 'top', px: 1.5, py: 1.25, fontSize: 13.5, lineHeight: 1.7 };
// 第一欄固定在左側，網站多時左右捲動仍看得到比較面向
const labelCell = { ...gridCell, bgcolor: '#fcefee', textAlign: 'center', verticalAlign: 'middle', width: { xs: 110, sm: 150 }, minWidth: { xs: 110, sm: 140 }, position: 'sticky', left: 0, zIndex: 1 };
const Points = ({ items }) => (items?.length
  ? <Box component="ol" sx={{ m: 0, pl: 2.25, '& li': { mb: 0.25 } }}>{items.map((t, i) => <li key={i}>{t}</li>)}</Box>
  : <Typography fontSize={13.5} color="text.disabled">—</Typography>);

const headGray = { ...gridCell, bgcolor: '#e5e7eb', textAlign: 'center', verticalAlign: 'middle', fontWeight: 700, fontSize: 14.5 };
const siteColor = (i) => SITE_COLORS[i % SITE_COLORS.length];
const siteName = (s) => `${s.name}${s.isOwn && !s.name.includes('我方') ? '（我方）' : ''}`;
// 網站色標頭（sub：每站下分兩欄，例如 優點／缺點）
function SiteHead({ sites, first, sub, all = sites }) {
  return (
    <TableHead>
      <TableRow>
        <TableCell rowSpan={sub ? 2 : 1} sx={{ ...headGray, position: 'sticky', left: 0, zIndex: 2, width: { xs: 110, sm: 150 }, minWidth: { xs: 110, sm: 140 } }}>{first}</TableCell>
        {sites.map((s) => <TableCell key={s.id} colSpan={sub ? 2 : 1} sx={{ ...gridCell, bgcolor: siteColor(all.indexOf(s)), color: '#fff', textAlign: 'center', fontWeight: 600, fontSize: 15, py: 1.1, minWidth: sub ? undefined : 220 }}>{siteName(s)}</TableCell>)}
      </TableRow>
      {sub && (
        <TableRow>
          {sites.flatMap((s) => [
            <TableCell key={`${s.id}a`} sx={{ ...gridCell, bgcolor: '#5aa96b', color: '#fff', textAlign: 'center', fontWeight: 700, py: 0.6, minWidth: 170 }}>{sub[0]}</TableCell>,
            <TableCell key={`${s.id}b`} sx={{ ...gridCell, bgcolor: '#eceef1', color: 'text.primary', textAlign: 'center', fontWeight: 700, py: 0.6, minWidth: 170 }}>{sub[1]}</TableCell>,
          ])}
        </TableRow>
      )}
    </TableHead>
  );
}
const tableSx = (minWidth) => ({ minWidth, borderCollapse: 'collapse', border: `1px solid ${GRID}` });

// 報告列印：網站多時寬表格會被裁切，列印時改成每張表最多 3 個網站（平均分組，第一欄比較面向每張都有）
const screenOnly = { '@media print': { display: 'none !important' } };
const printOnly = { display: 'none', '@media print': { display: 'block' } };
// report＝true 時：畫面上一張寬表，列印時依網站分組成多張表；其他情況只輸出一張
function SiteTables({ sites, report, render }) {
  if (!report) return render(sites);
  const groups = chunkSites(sites);
  return (
    <>
      <Box sx={groups.length > 1 ? screenOnly : undefined}>{render(sites)}</Box>
      {groups.length > 1 && (
        <Box sx={printOnly}>
          {groups.map((g, i) => (
            <Box key={g.map((x) => x.id).join()} className="ca-print-group" sx={{ mt: i ? 2 : 0 }}>
              <Typography className="ca-print-caption" fontSize={12} color="text.secondary" mb={0.5}>網站 {sites.indexOf(g[0]) + 1}–{sites.indexOf(g[g.length - 1]) + 1}／共 {sites.length} 個</Typography>
              {render(g, sites)}
            </Box>
          ))}
        </Box>
      )}
    </>
  );
}

function DiffSection({ results, sites, c, report, title = '2. 競品關鍵差異比較' }) {
  const [allFeatures, setAllFeatures] = useState(false);
  const { isMobile } = useDevice();
  if (!c) return <Section title={title}><Box p={2}><NoData>資料不足：{results.compare?.project?.reason || '沒有進行競品比較'}</NoData></Box></Section>;
  const best = (scores) => Math.max(...sites.map((s) => scores[s.id] ?? -1)); // 最高分以全部網站比較
  const differs = (m) => new Set(sites.map((s) => m.values[s.id] ?? 'none')).size > 1;
  const features = (c.matrix || []).filter((m) => allFeatures || differs(m));
  const hidden = (c.matrix || []).length - (c.matrix || []).filter(differs).length;
  const Group = ({ title, extra, cols }) => (
    <TableRow className="ca-keep-next"><TableCell colSpan={cols} sx={{ ...gridCell, bgcolor: '#f3f4f6', py: 0.9, fontSize: 13, fontWeight: 700, color: 'text.secondary' }}>
      <Stack direction="row" alignItems="center" gap={1.5} flexWrap="wrap">{title}{extra}</Stack>
    </TableCell></TableRow>
  );
  const center = { ...gridCell, textAlign: 'center', verticalAlign: 'middle', py: 1 };
  const table = (sites, all) => {
    const cols = sites.length * 2 + 1;
    return (
        <TableContainer>
          <Table size="small" sx={tableSx(150 + sites.length * 360)}>
            <SiteHead sites={sites} all={all} first="比較面向" sub={['優點', '缺點']} />
            <TableBody>
              {c.rows?.length > 0 && c.rows.map((r, i) => (
                <TableRow key={`r${i}`}>
                  <TableCell sx={labelCell}>
                    <Typography fontSize={14.5} fontWeight={700}>{r.topic}</Typography>
                    {r.takeaway && <Typography fontSize={12} color="text.secondary" mt={0.5} lineHeight={1.5}>{r.takeaway}</Typography>}
                  </TableCell>
                  {sites.flatMap((s) => {
                    const cell = r.cells?.[s.id] || { verdict: 'unknown' };
                    if (cell.verdict === 'unknown') return [<TableCell key={s.id} colSpan={2} sx={{ ...center, color: 'text.disabled' }}>資料不足</TableCell>];
                    // 舊格式（只有一句短評）：跨兩欄顯示
                    if (!cell.pros && !cell.cons) return [<TableCell key={s.id} colSpan={2} sx={gridCell}>{cell.text}</TableCell>];
                    return [
                      <TableCell key={`${s.id}p`} sx={gridCell}><Points items={cell.pros} /></TableCell>,
                      <TableCell key={`${s.id}c`} sx={gridCell}><Points items={cell.cons} /></TableCell>,
                    ];
                  })}
                </TableRow>
              ))}
              {!c.rows && c.highlights?.length > 0 && c.highlights.map((h, i) => (
                <TableRow key={`h${i}`}>
                  <TableCell sx={labelCell}><Typography fontSize={14.5} fontWeight={700}>{h.title}</Typography></TableCell>
                  <TableCell colSpan={sites.length * 2} sx={gridCell}>{h.detail}</TableCell>
                </TableRow>
              ))}
              {c.dimensions?.length > 0 && (
                <>
                  <Group cols={cols} title="體驗分數（0–100）" extra={<Typography component="span" fontSize={11.5} color="text.disabled" fontWeight={400}>最高分以粗體標示；滑過分數可看理由</Typography>} />
                  {c.dimensions.map((dm) => {
                    const top = best(dm.scores);
                    return (
                      <TableRow key={dm.key}>
                        <TableCell sx={{ ...labelCell, py: 1, fontSize: 13.5 }}>{dm.label}</TableCell>
                        {sites.map((s) => {
                          const n = dm.scores[s.id] ?? null;
                          const tip = scoreTip(n, scoreDetailOf(results, s.id, dm.key));
                          return (
                            <TableCell key={s.id} colSpan={2} sx={center}>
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
              {c.matrix?.length > 0 && (
                <>
                  <Group cols={cols} title="功能差異" extra={hidden > 0 && (
                    <Box component="button" type="button" onClick={() => setAllFeatures(!allFeatures)} sx={{ ...screenOnly, border: 0, bgcolor: 'transparent', p: 0, cursor: 'pointer', color: 'primary.main', fontSize: 12, fontWeight: 400 }}>
                      {allFeatures ? '只看有差異的功能' : `顯示全部（另有 ${hidden} 項各站相同）`}
                    </Box>)} />
                  {features.map((m) => (
                    <TableRow key={m.feature}>
                      <TableCell sx={{ ...labelCell, py: 1, fontSize: 13.5 }}>{m.feature}</TableCell>
                      {sites.map((s) => { const v = featureValue(m.feature, m.values[s.id], s); const x = VAL[v] || VAL.none; return (
                        <TableCell key={s.id} colSpan={2} sx={center}><Stack direction="row" alignItems="center" justifyContent="flex-start" gap={0.75} sx={{ width: 84, mx: 'auto' }}><ValIcon v={v} /><Typography fontSize={13.5} color={['yes', 'partial'].includes(v) ? 'text.primary' : 'text.disabled'}>{x.label}</Typography></Stack></TableCell>
                      ); })}
                    </TableRow>
                  ))}
                  {!features.length && <TableRow><TableCell colSpan={cols} sx={{ ...center, color: 'text.disabled' }}>各網站功能檢核結果相同</TableCell></TableRow>}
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
        {isMobile ? <MobileDiff c={c} sites={sites} results={results} features={features} hidden={hidden} allFeatures={allFeatures} onToggleFeatures={() => setAllFeatures(!allFeatures)} scoreDetailOf={scoreDetailOf} />
          : <SiteTables sites={sites} report={report} render={table} />}
      </Box>
    </Section>
  );
}

// ── 3. 各競品主要優勢與待改善項目（與第 2 節同樣的對照表樣式） ──
function SitesSection({ sites, c, report, unverified = {}, title = '3. 各競品主要優勢與待改善項目' }) {
  const { isMobile } = useDevice();
  const anyUnv = sites.some((s) => unverified[s.id]?.length);
  const table = (sites, all) => (
          <TableContainer>
            <Table size="small" sx={tableSx(150 + sites.length * 340)}>
              <SiteHead sites={sites} all={all} first="項目" sub={['主要優勢', '待改善']} />
              <TableBody>
                <TableRow>
                  <TableCell sx={labelCell}><Typography fontSize={14.5} fontWeight={700}>整體評估</Typography><Typography fontSize={12} color="text.secondary" mt={0.5}>各站最具代表性的項目</Typography></TableCell>
                  {sites.flatMap((s) => {
                    const ps = c.perSite[s.id];
                    if (!ps) return [<TableCell key={s.id} colSpan={2} sx={{ ...gridCell, textAlign: 'center', verticalAlign: 'middle', color: 'text.disabled' }}>資料不足</TableCell>];
                    const txt = (arr) => (arr || []).slice(0, 3).map((x) => (typeof x === 'string' ? x : x.text));
                    return [
                      <TableCell key={`${s.id}a`} sx={gridCell}><Points items={txt(ps.strengths)} /></TableCell>,
                      <TableCell key={`${s.id}b`} sx={gridCell}><Points items={txt(ps.weaknesses)} /></TableCell>,
                    ];
                  })}
                </TableRow>
                {anyUnv && (
                  <TableRow data-testid="ca-unverified-row">
                    <TableCell sx={labelCell}><Typography fontSize={14.5} fontWeight={700}>未驗證項目</Typography><Typography fontSize={12} color="text.secondary" mt={0.5}>擷取範圍內無法確認</Typography></TableCell>
                    {sites.map((s) => (
                      <TableCell key={s.id} colSpan={2} sx={{ ...gridCell, color: 'text.secondary' }}>{unverified[s.id]?.length ? <Points items={unverified[s.id].slice(0, 6)} /> : <NoData>—</NoData>}</TableCell>
                    ))}
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
  );
  return (
    <Section title={title}>
      <Box sx={{ p: { xs: 1.5, sm: 2 } }}>
        {!c?.perSite ? <NoData /> : isMobile ? <MobileSites c={c} sites={sites} unverified={unverified} /> : <SiteTables sites={sites} report={report} render={table} />}
      </Box>
    </Section>
  );
}

// ── 4. 響應式、功能及流程重點發現（排除第 2、3 節已提到的發現；點項目看說明與依據） ──
function FindingsSection({ results, sites, c, chips, report }) {
  const cited = useMemo(() => new Set(c?.cited || []), [c]);
  const { isMobile } = useDevice();
  const data = sites.map((s) => ({ s, areas: findingsOf(results, s.id) }));
  const areas = data[0]?.areas.map(([label]) => label) || [];
  const table = (subset, all) => (
        <TableContainer>
          <Table size="small" sx={tableSx(150 + subset.length * 220)}>
            <SiteHead sites={subset} all={all} first="面向" />
            <TableBody>
              {areas.map((label, ai) => (
                <TableRow key={label}>
                  <TableCell sx={labelCell}>
                    <Typography fontSize={14.5} fontWeight={700}>{label}</Typography>
                  </TableCell>
                  {data.filter(({ s }) => subset.includes(s)).map(({ s, areas: list }) => {
                    const a = list[ai][2];
                    const items = a.items.slice().sort((x, y) => (SEV_ORDER[x.severity] ?? 2) - (SEV_ORDER[y.severity] ?? 2));
                    const fresh = items.filter((x) => !cited.has(`${s.id}|${x.src}`));
                    const muted = (t) => <Typography fontSize={13.5} color="text.disabled" textAlign="center">{t}</Typography>;
                    return (
                      <TableCell key={s.id} sx={gridCell}>
                        {a.state === 'none' ? muted('未分析')
                          : a.state === 'insufficient' ? muted('資料不足')
                            : !items.length ? muted('沒有明顯問題')
                              : !fresh.length ? muted('重點已列於上方')
                                : (
                                  <>
                                    {fresh.slice(0, 2).map((x) => <FindingItem key={x.src} item={x} chips={chips} />)}
                                    {fresh.length > 2 && <Typography fontSize={12} color="text.disabled" mt={0.25}>另有 {fresh.length - 2} 項</Typography>}
                                  </>
                                )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
  );
  return (
    <Section title="4. 響應式、功能及流程重點發現">
      <Box sx={{ p: { xs: 1.5, sm: 2 } }}>
        {isMobile ? (
          <MobileFindings sites={sites} cited={cited} data={data.map(({ s, areas: a }) => ({ s, areas: a.map(([label, k, x]) => [label, k, { ...x, items: x.items.slice().sort((p, q) => (SEV_ORDER[p.severity] ?? 2) - (SEV_ORDER[q.severity] ?? 2)) }]) }))}
            renderItem={(fresh) => <>{fresh.slice(0, 2).map((x) => <FindingItem key={x.src} item={x} chips={chips} />)}{fresh.length > 2 && <Typography fontSize={12} color="text.disabled" mt={0.25}>另有 {fresh.length - 2} 項</Typography>}</>} />
        ) : <SiteTables sites={sites} report={report} render={table} />}
      </Box>
    </Section>
  );
}

// ── 5. 優先改善建議（同樣的格線表格樣式；點列展開問題、方案、效益） ──
const PRI_CHIP = { P0: ['#dc2626', '#fee2e2'], P1: ['#b45309', '#fef3c7'], P2: ['#4b5563', '#f3f4f6'] };

// market：市場研究模式（沒有我方網站）→ 標題改為「值得參考的做法」、不分 P0–P2，依採用網站數排序
function ActionsSection({ o, items: all, report, market, thumb, num = 5 }) {
  const [filter, setFilter] = useState('all');
  const [open, setOpen] = useState({});
  const { isMobile } = useDevice();
  const title = market ? `${num}. 值得參考的做法` : `${num}. 優先改善建議`;
  if (!o) return <Section title={title}><Box p={2}><NoData>資料不足：AI 沒有產生{market ? '可參考的做法' : '改善建議'}</NoData></Box></Section>;
  const items = market ? all.slice().sort((a, b) => (b.sites?.length || 0) - (a.sites?.length || 0)) : all;
  const list = market || filter === 'all' ? items : items.filter((x) => x.priority === filter);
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
  // 手機：每項建議一張卡，點標題展開
  const mobileList = (
    <Stack gap={1.25} data-testid="ca-mobile-actions">
      {list.map((it) => { const expanded = report || !!open[it.id]; const toggle = () => setOpen({ ...open, [it.id]: !open[it.id] }); return (
        <Box key={it.id} sx={{ border: 1, borderColor: '#e5e7eb', borderRadius: 2, bgcolor: '#fff', overflow: 'hidden' }}>
          <Box component={report ? 'div' : 'button'} type={report ? undefined : 'button'} onClick={report ? undefined : toggle} aria-expanded={report ? undefined : expanded}
            sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', display: 'flex', gap: 1, alignItems: 'flex-start', px: 1.5, py: 1.25, minHeight: 44, cursor: report ? 'default' : 'pointer', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
            {!market && <Box sx={{ flex: 'none', pt: 0.1 }}>{priChip(it)}</Box>}
            <Box flex={1} minWidth={0}>
              <Typography fontSize={14.5} fontWeight={600} lineHeight={1.5}>{it.title}</Typography>
              <Typography fontSize={12.5} color="text.secondary" mt={0.25}>{market ? `${(it.sites || []).join('、') || '—'}・` : ''}{it.area}・成本{it.cost}</Typography>
            </Box>
            {!report && <ExpandMore aria-hidden sx={{ flex: 'none', mt: 0.25, fontSize: 20, color: 'text.secondary', transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />}
          </Box>
          {expanded && <Box sx={{ px: 1.5, pb: 1.5, pt: 1.25, bgcolor: '#f9fafb', borderTop: 1, borderColor: '#f0f1f3' }}>{detailOf(it)}</Box>}
        </Box>
      ); })}
    </Stack>
  );
  const th = (label, w, left) => <TableCell sx={{ ...headGray, width: w, ...(left && { textAlign: 'left' }) }}>{label}</TableCell>;
  return (
    <Section title={title} extra={!isMobile && filters}>
      <Box sx={{ p: { xs: 1.5, sm: 2 } }}>
        {isMobile && filters && <Box mb={1.25}>{filters}</Box>}
        {!market && items.some((x) => x.current) && (
          <Typography fontSize={12} color="text.secondary" mb={1}>
            優先順序由系統依影響程度與依據計算：影響高且可信度不是低 → P0（最多 3 項）；影響中，或影響高但可信度低 → P1；其他 → P2。{o.rejected > 0 && ` 已剔除 ${o.rejected} 項依據不足或語氣為假設的建議。`}
          </Typography>
        )}
        {!items.length ? <NoData>沒有產生有足夠依據的改善建議</NoData> : isMobile ? mobileList : (
          <TableContainer>
            <Table size="small" sx={tableSx(600)}>
              <TableHead><TableRow>{market ? th('採用網站', 150) : th('優先級', 90)}{th(market ? '做法' : '建議', undefined, true)}{th('面向', 110)}{th('成本', 80)}{!report && th('', 48)}</TableRow></TableHead>
              <TableBody>
                {list.map((it) => {
                  const pr = PRIORITY[it.priority]; const expanded = report || !!open[it.id];
                  const toggle = () => setOpen({ ...open, [it.id]: !open[it.id] });
                  return (
                    <Fragment key={it.id}>
                      <TableRow className={expanded ? 'ca-keep-next' : undefined} hover={!report} onClick={report ? undefined : toggle} sx={{ cursor: report ? 'default' : 'pointer' }}>
                        {market ? <TableCell sx={{ ...gridCell, verticalAlign: 'middle', fontSize: 13, color: 'text.secondary' }}>{(it.sites || []).join('、') || '—'}</TableCell>
                        : <TableCell sx={{ ...gridCell, textAlign: 'center', verticalAlign: 'middle' }}><Chip size="small" label={it.priority} sx={{ height: 22, fontWeight: 600, fontSize: 12, borderRadius: 1, color: PRI_CHIP[it.priority]?.[0] || pr.color, bgcolor: PRI_CHIP[it.priority]?.[1] || pr.bg }} /></TableCell>}
                        <TableCell sx={{ ...gridCell, verticalAlign: 'middle' }}><Typography fontSize={14} fontWeight={500}>{it.title}</Typography></TableCell>
                        <TableCell sx={{ ...gridCell, textAlign: 'center', verticalAlign: 'middle', color: 'text.secondary' }}>{it.area}</TableCell>
                        <TableCell sx={{ ...gridCell, textAlign: 'center', verticalAlign: 'middle', color: 'text.secondary' }}>{it.cost}</TableCell>
                        {!report && <TableCell sx={{ ...gridCell, textAlign: 'center', verticalAlign: 'middle', px: 0.5 }}><IconButton size="small" aria-label={expanded ? '收合' : '展開'} aria-expanded={expanded} onClick={(e) => { e.stopPropagation(); toggle(); }}><ExpandMore sx={{ fontSize: 18, transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} /></IconButton></TableCell>}
                      </TableRow>
                      {expanded && (
                        <TableRow>
                          <TableCell colSpan={report ? 4 : 5} sx={{ ...gridCell, bgcolor: '#f9fafb', py: 1.25 }}>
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
  const c = ok(results.compare?.project); const o = ok(results.optimize?.project); const m = ok(results.master?.project);
  const sites = orderSites(project.sites);
  const items = o?.items || [];
  const shots = project.settings?.mode === 'shots'; // 截圖分析：沒有單站發現（第 4 節），建議改為第 4 節
  // 舊的分析結果中，被當成卡關點或表單問題的「看不到」內容也列入未驗證項目
  const unverified = useMemo(() => {
    const extra = {};
    for (const [siteId, d] of Object.entries(results.function || {})) {
      if (!d || d.insufficient) continue;
      extra[siteId] = [...(d.flows || []).flatMap((fl) => (fl.frictions || []).filter((t) => UNVERIFIED_RE.test(t)).map((t) => `${fl.name}：${t}`)),
        ...(d.forms || []).flatMap((f) => (f.issues || []).filter((t) => UNVERIFIED_RE.test(t))), ...(d.unverified || [])];
    }
    return unverifiedOf(c?.unverified, o?.unverified, extra);
  }, [c, o, results.function]);
  return (
    <Stack gap={1.5}>
      <SummarySection c={c} m={m} unverified={unverified} sites={sites} />
      <DiffSection results={results} sites={sites} c={c} report={report} title={shots ? '2. 關鍵差異比較' : undefined} />
      <SitesSection sites={sites} c={c} report={report} unverified={unverified} title={shots ? '3. 各對象主要優勢與待改善項目' : undefined} />
      {!shots && <FindingsSection results={results} sites={sites} c={c} chips={ev.chips} report={report} />}
      <ActionsSection project={project} o={o} items={items} report={report} thumb={ev.thumb} num={shots ? 4 : 5} market={project.settings?.mode === 'market' || !project.sites.some((s) => s.isOwn)} />
      {!c && !o && !m && <Alert severity="info" sx={{ fontSize: 13 }}>這次分析沒有產生跨網站比較；各網站的分析可在「功能流程詳細」查看。</Alert>}
      {ev.dialog}
    </Stack>
  );
}
