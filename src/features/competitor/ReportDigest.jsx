// 綜合報告（報告 Agent 的二次分析結果）：結論優先的文件式報告
// 1. 核心摘要 2. 關鍵洞察 3. 競爭優劣勢 4. 市場機會與潛在威脅 5. 改善與策略建議 6. 綜合結論；附錄放比較明細、功能差異、建議流程
// - 每一項都附依據（截圖、市場指標、新聞、威脅），可追溯；事實與推論分開標示
// - 優先順序、急迫性由 Worker 程式計算（report.js），畫面只顯示
import { Fragment, useState } from 'react';
import { Box, Button, Link, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { useDevice } from '../../hooks/useDevice';
import { DOC_TYPE } from './doc';
import { Section } from './OverviewTab';
import { coverageNote } from './constants';

export const DIGEST_CHAPTERS = ['核心摘要', '關鍵洞察', '競爭優劣勢', '市場機會與潛在威脅', '改善與策略建議', '綜合結論'];
const TYPE = { fact: ['事實', '#1d4ed8'], inference: ['推論', '#6d28d9'] };
const URGENCY = { high: ['高', '#b91c1c'], medium: ['中', '#b45309'], low: ['低', '#4b5563'] };
const PRI = { P0: ['#b91c1c', '#fee2e2'], P1: ['#b45309', '#fef3c7'], P2: ['#4b5563', '#f3f4f6'] };
const COST = { 低: '低', 中: '中', 高: '高' };
export const usableDigest = (d) => !!(d && !d.insufficient && (d.findings?.length || d.recommendations?.length));

const Tag = ({ t }) => <Box component="span" sx={{ fontSize: 12, fontWeight: 700, color: TYPE[t][1], mr: 0.75, whiteSpace: 'nowrap' }}>{TYPE[t][0]}</Box>;

// 依據：截圖（可放大）、市場指標（財政部）、新聞（連結）、威脅預警
function Sources({ list = [], ev, sites, onGoThreats }) {
  if (!list.length) return null;
  const siteName = (id) => sites.find((s) => s.id === id)?.name || '';
  const parts = list.map((s, i) => {
    if (s.type === 'page') return ev?.hasPage(s.pageId)
      ? <Link key={i} component="button" type="button" underline="hover" onClick={() => ev.show(s)} sx={{ fontSize: 'inherit', verticalAlign: 'baseline' }}>{siteName(s.siteId) || '頁面'}截圖</Link>
      : <span key={i}>{siteName(s.siteId) || '頁面'}截圖</span>;
    if (s.type === 'metric') return <span key={i} title={`${s.label} ${s.text}`}>{String(s.source || '財政部').replace(/電子發票開放資料|稅籍登記/, '')}・{s.label?.split('・').pop()}</span>;
    if (s.type === 'news' || s.type === 'link') return s.url ? <Link key={i} href={s.url} target="_blank" rel="noopener noreferrer" underline="hover" title={s.title || ''}>{s.domain || '新聞'}</Link> : <span key={i}>{s.domain || '新聞'}</span>;
    if (s.type === 'threat') return onGoThreats ? <Link key={i} component="button" type="button" underline="hover" onClick={onGoThreats} sx={{ fontSize: 'inherit', verticalAlign: 'baseline' }}>威脅預警</Link> : <span key={i}>威脅預警</span>;
    return null;
  }).filter(Boolean);
  return (
    <Box component="span" sx={{ fontSize: 12.5, color: 'text.secondary', ml: 0.75, whiteSpace: 'normal' }} data-testid="ca-digest-sources">
      〔{parts.map((p, i) => <Fragment key={i}>{i > 0 && '・'}{p}</Fragment>)}〕
    </Box>
  );
}

export default function ReportDigest({ digest: d, project, ev, appendix, onGoThreats }) {
  const { isMobile } = useDevice();
  const [showAppendix, setShowAppendix] = useState(false);
  const sites = project.sites || [];
  const src = (x) => <Sources list={x.sources} ev={ev} sites={sites} onGoThreats={onGoThreats} />;
  const cov = coverageNote(sites);
  const ch = (i) => `${i + 1}. ${DIGEST_CHAPTERS[i]}`;
  const sw = Array.from({ length: Math.max(d.strengths.length, d.weaknesses.length) }, (_, i) => [d.strengths[i], d.weaknesses[i]]);
  return (
    <Box data-testid="ca-digest">
      {/* 1. 核心摘要 */}
      <Section title={ch(0)}>
        {cov && <Typography fontSize={13} color="warning.dark" mb={1}>{cov}</Typography>}
        {d.headline && <Typography fontSize={{ xs: 16, sm: 17 }} fontWeight={700} lineHeight={1.7} mb={1.25} data-testid="ca-digest-headline">{d.headline}</Typography>}
        <Box component="ol" sx={{ m: 0, pl: 2.5, '& li': { fontSize: 15, lineHeight: 1.8, mb: 0.5 } }} data-testid="ca-digest-findings">
          {d.findings.map((x, i) => <li key={i}><Tag t={x.type} />{x.text}{src(x)}</li>)}
        </Box>
      </Section>

      {/* 2. 關鍵洞察 */}
      {d.insights.length > 0 && (
        <Section title={ch(1)}>
          <Stack gap={2} data-testid="ca-digest-insights">
            {d.insights.map((x, i) => (
              <Box key={i}>
                <Typography component="h3" sx={DOC_TYPE.h4} mb={0.5}>{x.title}</Typography>
                <Box component="ul" sx={{ m: 0, pl: 2.25, '& li': { fontSize: 14.5, lineHeight: 1.8 } }}>
                  <li><b>發現：</b>{x.finding}</li>
                  <li><b>原因：</b>{x.why}</li>
                  <li><b>影響：</b>{x.impact}{src(x)}</li>
                </Box>
              </Box>
            ))}
          </Stack>
        </Section>
      )}

      {/* 3. 競爭優劣勢 */}
      {sw.length > 0 && (
        <Section title={ch(2)}>
          {isMobile ? (
            <Stack gap={1.5} data-testid="ca-digest-sw">
              {[['優勢', d.strengths], ['劣勢', d.weaknesses]].filter(([, l]) => l.length).map(([k, l]) => (
                <Box key={k}>
                  <Typography fontWeight={700} fontSize={14.5} mb={0.5}>{k}</Typography>
                  <Box component="ol" sx={{ m: 0, pl: 2.5, '& li': { fontSize: 14.5, lineHeight: 1.75 } }}>{l.map((x, i) => <li key={i}>{x.text}{src(x)}</li>)}</Box>
                </Box>
              ))}
            </Stack>
          ) : (
            <TableContainer data-testid="ca-digest-sw">
              <Table size="small" sx={{ tableLayout: 'fixed' }}>
                <TableHead><TableRow><TableCell>{d.target ? `優勢（${d.target.name}）` : '優勢'}</TableCell><TableCell>劣勢</TableCell></TableRow></TableHead>
                <TableBody>
                  {sw.map(([s, w], i) => (
                    <TableRow key={i}>
                      <TableCell sx={{ fontWeight: '400 !important' }}>{s ? <>{s.text}{src(s)}</> : ''}</TableCell>
                      <TableCell>{w ? <>{w.text}{src(w)}</> : ''}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Section>
      )}

      {/* 4. 市場機會與潛在威脅 */}
      {d.market.length > 0 && (
        <Section title={ch(3)}>
          <TableContainer data-testid="ca-digest-market">
            <Table size="small">
              <TableHead><TableRow><TableCell sx={{ width: isMobile ? 52 : 72 }}>類型</TableCell><TableCell>內容</TableCell><TableCell sx={{ width: isMobile ? 52 : 72 }}>急迫性</TableCell></TableRow></TableHead>
              <TableBody>
                {d.market.map((x, i) => (
                  <TableRow key={i}>
                    <TableCell sx={{ color: x.kind === 'threat' ? '#b91c1c !important' : '#047857 !important' }}>{x.kind === 'threat' ? '威脅' : '機會'}</TableCell>
                    <TableCell sx={{ fontWeight: '400 !important' }}>{x.text}{src(x)}</TableCell>
                    <TableCell sx={{ color: `${URGENCY[x.urgency]?.[1]} !important`, fontWeight: '600 !important' }}>{URGENCY[x.urgency]?.[0] || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Section>
      )}

      {/* 5. 改善與策略建議（優先順序由程式計算） */}
      {d.recommendations.length > 0 && (
        <Section title={ch(4)}>
          <Stack gap={1.25} data-testid="ca-digest-recs">
            {d.recommendations.map((x, i) => (
              <Stack key={i} direction="row" gap={1.25} alignItems="flex-start" sx={{ pb: 1.25, borderBottom: '1px solid #eceae6', '&:last-of-type': { borderBottom: 0, pb: 0 } }}>
                <Box component="span" sx={{ flex: 'none', mt: '3px', px: 0.75, borderRadius: 1, fontSize: 12, fontWeight: 700, lineHeight: '20px', color: PRI[x.priority][0], bgcolor: PRI[x.priority][1] }}>{x.priority}</Box>
                <Box minWidth={0}>
                  <Typography fontSize={15} fontWeight={700} lineHeight={1.6}>{x.title}</Typography>
                  <Typography fontSize={14} color="text.secondary" lineHeight={1.7}>
                    {x.solves}{x.cost ? `・成本${COST[x.cost]}` : ''}{x.raised ? '・因高風險威脅提前' : ''}{x.offTopic ? '・主題以外' : ''}{src(x)}
                  </Typography>
                </Box>
              </Stack>
            ))}
          </Stack>
        </Section>
      )}

      {/* 6. 綜合結論 */}
      <Section title={ch(5)}>
        {d.conclusion?.situation && <Typography fontSize={15} lineHeight={1.8} mb={1}>{d.conclusion.situation}</Typography>}
        {d.conclusion?.nextSteps?.length > 0 && (
          <>
            <Typography fontWeight={700} fontSize={14.5} mb={0.5}>下一步</Typography>
            <Box component="ol" sx={{ m: 0, pl: 2.5, '& li': { fontSize: 15, lineHeight: 1.8 } }} data-testid="ca-digest-next">{d.conclusion.nextSteps.map((t, i) => <li key={i}>{t}</li>)}</Box>
          </>
        )}
        {d.limitations?.length > 0 && <Typography fontSize={12.5} color="text.secondary" mt={1.5}>資料限制：{d.limitations.join('；')}</Typography>}
      </Section>

      {/* 附錄：分析明細（畫面預設收合，列印時展開） */}
      {appendix && (
        <Box component="section" sx={{ mt: { xs: 3.5, sm: 4.5 } }}>
          <Button onClick={() => setShowAppendix((v) => !v)} endIcon={<ExpandMore sx={{ transform: showAppendix ? 'rotate(180deg)' : 'none' }} />} sx={{ px: 0, fontSize: 15, fontWeight: 700, '@media print': { display: 'none' } }} data-testid="ca-digest-appendix-toggle">
            {showAppendix ? '收合附錄' : '附錄：分析明細'}
          </Button>
          <Box sx={{ display: showAppendix ? 'block' : 'none', '@media print': { display: 'block !important' } }} data-testid="ca-digest-appendix">{appendix}</Box>
        </Box>
      )}
    </Box>
  );
}
