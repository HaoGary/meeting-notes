// 分析結果：依閱讀優先順序呈現（先結論、再差異、再建議），詳細內容預設收合
// 1. 整體分析摘要  2. 競品關鍵差異比較  3. 各競品主要優勢與待改善項目  4. UI/UX、功能及流程重點發現  5. 優先改善建議
// - 相同的發現只出現一次：已在第 2、3 節引用的單站發現，第 4 節不再列出（依 compare.cited）
// - 依據、評分理由、完整清單都收在「依據 n」、點開或詳細分頁中，不會刪除
import { Fragment, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Collapse, IconButton, Popover, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography,
} from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import ArrowForward from '@mui/icons-material/ArrowForward';
import { tableHeadCellSx } from '../../components/common/tableStyles';
import { PRIORITY } from './constants';
import { Section } from './OverviewTab';
import { EvidenceButton, Sev, VAL, ValIcon, scoreDetailOf, scoreTip, useEvidence } from './ResultTabs';

const ok = (d) => (d && !d.insufficient ? d : null);
const SEV_ORDER = { high: 0, medium: 1, low: 2 };
const NoData = ({ children = '資料不足' }) => <Typography fontSize={13} color="text.disabled">{children}</Typography>;

// 我方放第一個
const orderSites = (sites) => [...sites].sort((a, b) => Number(!!b.isOwn) - Number(!!a.isOwn));

// 單站發現清單（第 4 節用）：src 與 Worker 事實清單的來源編號一致，用來排除已引用的項目
function findingsOf(results, siteId) {
  const ux = results.uiux?.[siteId]; const rwd = results.rwd?.[siteId]; const fn = results.function?.[siteId];
  const area = (d, build) => (!d ? { state: 'none', items: [] } : d.insufficient ? { state: 'insufficient', reason: d.reason, items: [] } : { state: 'ok', items: build(d) });
  return [
    ['UI/UX', 'uiux', area(ux, (d) => (d.issues || []).map((x, i) => ({ src: `uiux:issue:${i}`, title: x.title, severity: x.severity, detail: x.detail, recommendation: x.recommendation, evidence: x.evidence })))],
    ['響應式', 'uiux', area(rwd, (d) => (d.issues || []).map((x, i) => ({ src: `rwd:issue:${i}`, title: x.title, severity: x.severity, detail: x.detail, recommendation: x.recommendation, evidence: x.evidence })))],
    ['功能與流程', 'function', area(fn, (d) => [
      ...(d.flows || []).flatMap((fl, a) => (fl.frictions || []).map((fr, b) => ({ src: `function:friction:${a}:${b}`, title: fr, context: `流程「${fl.name}」`, severity: 'medium', evidence: (fl.evidence || []).map((id) => ({ pageId: id })) }))),
      ...(d.forms || []).flatMap((f, a) => (f.issues || []).map((i, b) => ({ src: `function:form:${a}:${b}`, title: i, context: `表單「${f.name}」`, severity: 'low', evidence: [{ pageId: f.pageId }] }))),
    ])],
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
function SummarySection({ project, c, o, m, gaps, items }) {
  const [open, setOpen] = useState(false);
  const count = (k) => items.filter((x) => x.priority === k).length;
  const summary = m?.summary || c?.summary;
  return (
    <Section title="1. 整體分析摘要">
      <Box p={2}>
        {summary ? <Typography fontSize={14.5} lineHeight={1.8}>{summary}</Typography> : <NoData>資料不足：AI 結論摘要沒有完成</NoData>}
        {m?.keyPoints?.length > 0 && (
          <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.25, '& li': { fontSize: 13.5, lineHeight: 1.8 } }}>{m.keyPoints.slice(0, 3).map((t, i) => <li key={i}>{t}</li>)}</Box>
        )}
        <Stack direction="row" gap={1} mt={1.5} flexWrap="wrap" alignItems="center">
          <Chip size="small" label={`${project.sites.length} 個網站`} sx={{ height: 22 }} />
          {o && Object.keys(PRIORITY).map((k) => <Chip key={k} size="small" label={`${k} ${count(k)} 項`} sx={{ height: 22, fontWeight: 600, color: PRIORITY[k].color, bgcolor: PRIORITY[k].bg }} />)}
          {gaps.length > 0 && (
            <Button size="small" onClick={() => setOpen(!open)} endIcon={<ExpandMore sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />} sx={{ fontSize: 12.5, color: 'warning.dark' }}>
              資料不足／分析限制 {gaps.length} 項
            </Button>
          )}
        </Stack>
        <Collapse in={open}>
          <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.25, '& li': { fontSize: 13, color: 'text.secondary', mb: 0.4 } }}>{gaps.map((t, i) => <li key={i}>{t}</li>)}</Box>
        </Collapse>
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

function DiffSection({ results, sites, c }) {
  const [allFeatures, setAllFeatures] = useState(false);
  if (!c) return <Section title="2. 競品關鍵差異比較"><Box p={2}><NoData>資料不足：{results.compare?.project?.reason || '沒有進行競品比較'}</NoData></Box></Section>;
  const cols = sites.length * 2 + 1;
  const color = (i) => SITE_COLORS[i % SITE_COLORS.length];
  const best = (scores) => Math.max(...sites.map((s) => scores[s.id] ?? -1));
  const differs = (m) => new Set(sites.map((s) => m.values[s.id] ?? 'none')).size > 1;
  const features = (c.matrix || []).filter((m) => allFeatures || differs(m));
  const hidden = (c.matrix || []).length - (c.matrix || []).filter(differs).length;
  const Group = ({ title, extra }) => (
    <TableRow><TableCell colSpan={cols} sx={{ ...gridCell, bgcolor: '#f3f4f6', py: 0.9, fontSize: 13, fontWeight: 700, color: 'text.secondary' }}>
      <Stack direction="row" alignItems="center" gap={1.5} flexWrap="wrap">{title}{extra}</Stack>
    </TableCell></TableRow>
  );
  const center = { ...gridCell, textAlign: 'center', verticalAlign: 'middle', py: 1 };
  return (
    <Section title="2. 競品關鍵差異比較">
      <Box sx={{ p: { xs: 1.5, sm: 2 } }}>
        <TableContainer>
          <Table size="small" sx={{ minWidth: 150 + sites.length * 360, borderCollapse: 'collapse', border: `1px solid ${GRID}` }}>
            <TableHead>
              <TableRow>
                <TableCell rowSpan={2} sx={{ ...gridCell, bgcolor: '#e5e7eb', textAlign: 'center', verticalAlign: 'middle', fontWeight: 700, fontSize: 15, position: 'sticky', left: 0, zIndex: 2 }}>比較面向</TableCell>
                {sites.map((s, i) => (
                  <TableCell key={s.id} colSpan={2} sx={{ ...gridCell, bgcolor: color(i), color: '#fff', textAlign: 'center', fontWeight: 600, fontSize: 15, py: 1.1 }}>
                    {s.name}{s.isOwn && !s.name.includes('我方') ? '（我方）' : ''}
                  </TableCell>
                ))}
              </TableRow>
              <TableRow>
                {sites.flatMap((s) => [
                  <TableCell key={`${s.id}p`} sx={{ ...gridCell, bgcolor: '#5aa96b', color: '#fff', textAlign: 'center', fontWeight: 700, py: 0.6, minWidth: 170 }}>優點</TableCell>,
                  <TableCell key={`${s.id}c`} sx={{ ...gridCell, bgcolor: '#eceef1', color: 'text.primary', textAlign: 'center', fontWeight: 700, py: 0.6, minWidth: 170 }}>缺點</TableCell>,
                ])}
              </TableRow>
            </TableHead>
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
                  <Group title="體驗分數（0–100）" extra={<Typography component="span" fontSize={11.5} color="text.disabled" fontWeight={400}>最高分以粗體標示；滑過分數可看理由</Typography>} />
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
                  <Group title="功能差異" extra={hidden > 0 && (
                    <Box component="button" type="button" onClick={() => setAllFeatures(!allFeatures)} sx={{ border: 0, bgcolor: 'transparent', p: 0, cursor: 'pointer', color: 'primary.main', fontSize: 12, fontWeight: 400 }}>
                      {allFeatures ? '只看有差異的功能' : `顯示全部（另有 ${hidden} 項各站相同）`}
                    </Box>)} />
                  {features.map((m) => (
                    <TableRow key={m.feature}>
                      <TableCell sx={{ ...labelCell, py: 1, fontSize: 13.5 }}>{m.feature}</TableCell>
                      {sites.map((s) => { const v = m.values[s.id]; const x = VAL[v] || VAL.none; return (
                        <TableCell key={s.id} colSpan={2} sx={center}><Stack direction="row" alignItems="center" justifyContent="center" gap={0.75}><ValIcon v={v} /><Typography fontSize={13.5} color={['yes', 'partial'].includes(v) ? 'text.primary' : 'text.disabled'}>{x.label}</Typography></Stack></TableCell>
                      ); })}
                    </TableRow>
                  ))}
                  {!features.length && <TableRow><TableCell colSpan={cols} sx={{ ...center, color: 'text.disabled' }}>各網站功能檢核結果相同</TableCell></TableRow>}
                </>
              )}
            </TableBody>
          </Table>
        </TableContainer>
        <Typography fontSize={12} color="text.disabled" mt={1}>
          優點、缺點為 AI 依擷取頁面與截圖整理；依據頁面可在「UI/UX 詳細」「功能流程詳細」及報告附錄查看。「—」表示此面向沒有觀察到；功能「未發現」代表擷取的頁面中沒有看到，不代表網站沒有。
        </Typography>
      </Box>
    </Section>
  );
}

// ── 3. 各競品主要優勢與待改善項目 ──
function SitesSection({ sites, c, chips }) {
  const List = ({ items, color, label }) => (
    <Box>
      <Typography fontSize={12.5} fontWeight={700} color={color} mb={0.5}>{label}</Typography>
      {items?.length ? (
        <Box component="ul" sx={{ m: 0, pl: 2, '& li': { fontSize: 13, mb: 0.5, lineHeight: 1.6 } }}>
          {items.slice(0, 3).map((x, i) => <li key={i}>{typeof x === 'string' ? x : x.text}{x?.evidence?.length > 0 && <Box component="span" ml={0.75}><EvidenceButton list={x.evidence} chips={chips} /></Box>}</li>)}
        </Box>
      ) : <NoData>沒有足夠依據</NoData>}
    </Box>
  );
  return (
    <Section title="3. 各競品主要優勢與待改善項目">
      {!c?.perSite ? <Box p={2}><NoData /></Box> : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: `repeat(${Math.min(sites.length, 3)}, minmax(0, 1fr))` }, gap: 1.5, p: 1.5 }}>
          {sites.map((s) => {
            const ps = c.perSite[s.id];
            return (
              <Box key={s.id} sx={{ border: 1, borderColor: s.isOwn ? 'primary.light' : 'divider', borderRadius: 1.5, p: 1.5, bgcolor: s.isOwn ? '#f8f8ff' : 'background.paper' }}>
                <Typography fontSize={14} fontWeight={700} mb={1}>{s.name}{s.isOwn && <Chip size="small" label="我方" color="primary" sx={{ ml: 0.75, height: 18, fontSize: 11 }} />}</Typography>
                {ps ? <Stack gap={1.25}><List items={ps.strengths} color="success.dark" label="主要優勢" /><List items={ps.weaknesses} color="error.main" label="待改善" /></Stack> : <NoData />}
              </Box>
            );
          })}
        </Box>
      )}
    </Section>
  );
}

// ── 4. UI/UX、功能及流程重點發現（排除第 2、3 節已提到的發現） ──
function FindingsSection({ results, sites, c, chips, onTab }) {
  const cited = useMemo(() => new Set(c?.cited || []), [c]);
  const data = sites.map((s) => ({ s, areas: findingsOf(results, s.id) }));
  const areas = data[0]?.areas.map(([label, tab]) => [label, tab]) || [];
  return (
    <Section title="4. UI/UX、功能及流程重點發現" extra={<Typography fontSize={12} color="text.disabled" sx={{ display: { xs: 'none', sm: 'block' } }}>每格最多 2 項；已在上方提到的不重複列出，點項目看說明與依據</Typography>}>
      <TableContainer>
        <Table size="small" sx={{ minWidth: 150 + sites.length * 200 }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ ...tableHeadCellSx, width: 120 }}>面向</TableCell>
              {sites.map((s) => <TableCell key={s.id} sx={{ ...tableHeadCellSx, color: s.isOwn ? 'primary.main' : tableHeadCellSx.color, minWidth: 200 }}>{s.name}</TableCell>)}
            </TableRow>
          </TableHead>
          <TableBody>
            {areas.map(([label, tab], ai) => (
              <TableRow key={label} sx={{ '&:last-child td': { borderBottom: 0 } }}>
                <TableCell sx={{ verticalAlign: 'top' }}>
                  <Typography fontSize={13.5} fontWeight={700}>{label}</Typography>
                  {onTab && <Box component="button" type="button" onClick={() => onTab(tab)} sx={{ border: 0, bgcolor: 'transparent', p: 0, mt: 0.5, cursor: 'pointer', color: 'primary.main', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 0.25 }}>完整清單<ArrowForward sx={{ fontSize: 13 }} /></Box>}
                </TableCell>
                {data.map(({ s, areas: list }) => {
                  const a = list[ai][2];
                  const items = a.items.slice().sort((x, y) => (SEV_ORDER[x.severity] ?? 2) - (SEV_ORDER[y.severity] ?? 2));
                  const fresh = items.filter((x) => !cited.has(`${s.id}|${x.src}`));
                  return (
                    <TableCell key={s.id} sx={{ verticalAlign: 'top', bgcolor: s.isOwn ? '#f8f8ff' : undefined }}>
                      {a.state === 'none' ? <NoData>未分析</NoData>
                        : a.state === 'insufficient' ? <NoData>資料不足</NoData>
                          : !items.length ? <NoData>沒有明顯問題</NoData>
                            : !fresh.length ? <NoData>重點已列於上方</NoData>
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
    </Section>
  );
}

// ── 5. 優先改善建議 ──
function ActionsSection({ project, o, items, chips, report }) {
  const [filter, setFilter] = useState('all');
  const [open, setOpen] = useState({});
  const own = project.sites.find((s) => s.isOwn);
  if (!o) return <Section title="5. 優先改善建議"><Box p={2}><NoData>資料不足：{project && 'AI 沒有產生改善建議'}</NoData></Box></Section>;
  const list = filter === 'all' ? items : items.filter((x) => x.priority === filter);
  return (
    <Section title="5. 優先改善建議" extra={!report && (
      <Stack direction="row" gap={0.5}>
        {['all', ...Object.keys(PRIORITY)].map((k) => (
          <Chip key={k} size="small" clickable onClick={() => setFilter(k)} label={k === 'all' ? `全部 ${items.length}` : `${k} ${items.filter((x) => x.priority === k).length}`}
            variant={filter === k ? 'filled' : 'outlined'} color={filter === k ? 'primary' : 'default'} sx={{ height: 24 }} />
        ))}
      </Stack>
    )}>
      <Typography fontSize={12.5} color="text.secondary" sx={{ px: 2, pt: 1.25 }}>{own ? `以「${own.name}」為改善對象，參考其他網站的做法。` : '未指定我方網站：以下為各競品值得參考的做法。'}點建議可展開問題、方案與依據。</Typography>
      {!items.length ? <Box p={2}><NoData>沒有產生有足夠依據的改善建議</NoData></Box> : (
        <TableContainer>
          <Table size="small" sx={{ minWidth: 560 }}>
            <TableHead><TableRow>
              <TableCell sx={{ ...tableHeadCellSx, width: 64 }}>優先級</TableCell><TableCell sx={tableHeadCellSx}>建議</TableCell>
              <TableCell sx={{ ...tableHeadCellSx, width: 110 }}>面向</TableCell><TableCell sx={{ ...tableHeadCellSx, width: 70 }}>成本</TableCell><TableCell sx={{ ...tableHeadCellSx, width: 44 }} />
            </TableRow></TableHead>
            <TableBody>
              {list.map((it) => {
                const pr = PRIORITY[it.priority]; const expanded = report || !!open[it.id];
                return (
                  <Fragment key={it.id}>
                    <TableRow hover={!report} onClick={report ? undefined : () => setOpen({ ...open, [it.id]: !open[it.id] })} sx={{ cursor: report ? 'default' : 'pointer', '& td': { borderBottom: expanded ? 0 : undefined } }}>
                      <TableCell><Chip size="small" label={it.priority} sx={{ height: 22, fontWeight: 700, color: pr.color, bgcolor: pr.bg }} /></TableCell>
                      <TableCell><Typography fontSize={14} fontWeight={600}>{it.title}</Typography></TableCell>
                      <TableCell><Typography fontSize={13} color="text.secondary">{it.area}</Typography></TableCell>
                      <TableCell><Typography fontSize={13} color="text.secondary">{it.cost}</Typography></TableCell>
                      <TableCell>{!report && <IconButton size="small" aria-label={expanded ? '收合' : '展開'} aria-expanded={expanded}><ExpandMore sx={{ fontSize: 18, transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} /></IconButton>}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell colSpan={5} sx={{ py: 0, borderBottom: expanded ? undefined : 0 }}>
                        <Collapse in={expanded} unmountOnExit={!report}>
                          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' }, gap: 1.5, py: 1.25 }}>
                            {[['問題', it.problem], ['改善方案', it.solution], ['預期效益', it.benefit]].map(([k, v]) => (
                              <Box key={k}><Typography fontSize={12} fontWeight={700} color="text.secondary" mb={0.25}>{k}</Typography><Typography fontSize={13} lineHeight={1.7}>{v}</Typography></Box>
                            ))}
                          </Box>
                          {it.evidence?.length > 0 && <Box pb={1.25}><EvidenceButton list={it.evidence} chips={chips} /></Box>}
                        </Collapse>
                      </TableCell>
                    </TableRow>
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Section>
  );
}

/**
 * 分析結果（分頁與報告共用）
 * results：各 Agent 結果（{ agent: { siteId | 'project': data } }）；report：報告模式（建議預設展開、不顯示篩選）
 */
export default function ResultsTab({ project, results, pages, onTab, report = false }) {
  const ev = useEvidence(pages, project.sites);
  const c = ok(results.compare?.project); const o = ok(results.optimize?.project); const m = ok(results.master?.project);
  const sites = orderSites(project.sites);
  const items = o?.items || [];
  const gaps = [...new Set([
    ...(m?.limitations || []),
    ...[['compare', '競品比較'], ['optimize', '優化建議'], ['master', '結論摘要']].filter(([k]) => results[k]?.project?.insufficient).map(([k, l]) => `${l}資料不足：${results[k].project.reason}`),
    ...(c?.dataGaps || []), ...(o?.dataGaps || []),
  ])];
  return (
    <Stack gap={1.5}>
      <SummarySection project={project} c={c} o={o} m={m} gaps={gaps} items={items} />
      <DiffSection results={results} sites={sites} c={c} />
      <SitesSection sites={sites} c={c} chips={ev.chips} />
      <FindingsSection results={results} sites={sites} c={c} chips={ev.chips} onTab={report ? null : onTab} />
      <ActionsSection project={project} o={o} items={items} chips={ev.chips} report={report} />
      {!c && !o && !m && <Alert severity="info" sx={{ fontSize: 13 }}>這次分析沒有產生跨網站比較；各網站的分析可在「UI/UX 詳細」「功能流程詳細」查看。</Alert>}
      {ev.dialog}
    </Stack>
  );
}
