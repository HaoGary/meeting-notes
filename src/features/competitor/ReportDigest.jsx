// 綜合報告（報告 Agent 的二次分析結果）：Notion 頁面風格的文件
// - 版面：單欄置中（最寬 760px）、頁面標題＋屬性列、提示框（Callout）、H2／H3 標題、項目清單、簡單表格、標籤
// - 章節（v2，Worker 0.43.0 起）：核心結論、關鍵洞察、我方機會、潛在風險、行動建議；舊版報告（v1）沿用原本 6 章
// - 呈現：「重點名稱：內容」，只有重點名稱粗體；事實／推論／待驗證以標籤區分
// - 每一項附依據（截圖、市場指標、新聞、威脅預警）；事實與推論以標籤區分；優先順序、急迫性由 Worker 程式計算
import { Fragment } from 'react';
import { Box, Link, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import LightbulbOutlined from '@mui/icons-material/LightbulbOutlined';
import { useDevice } from '../../hooks/useDevice';
import { hostOf } from './constants';

export const DIGEST_CHAPTERS = ['核心摘要', '關鍵洞察', '競爭優劣勢', '市場機會與潛在威脅', '改善與策略建議', '綜合結論'];
export const DIGEST_V2_CHAPTERS = ['核心結論', '關鍵洞察', '我方機會', '潛在風險', '行動建議'];
export const isDigestV2 = (d) => d?.v === 2;
export const usableDigest = (d) => !!(d && !d.insufficient && (isDigestV2(d) ? (d.insights?.length || d.actions?.length || d.conclusion) : (d.findings?.length || d.recommendations?.length)));

// Notion 色彩（文字、次要文字、分隔線、淺底）與標籤色
const N = { text: '#37352f', muted: '#787774', line: '#e9e9e7', soft: '#f7f6f3', callout: '#f1f1ef', warn: '#fbf3db' };
const TAGS = {
  fact: ['事實', '#337ea9', '#e7f3f8'], inference: ['推論', '#9065b0', '#f4f0f7'], hypothesis: ['待驗證', '#cb912f', '#fbf3db'],
  P0: ['P0', '#d44c47', '#fdebec'], P1: ['P1', '#d9730d', '#fbecdd'], P2: ['P2', '#787774', '#f1f1ef'],
  high: ['高', '#d44c47', '#fdebec'], medium: ['中', '#d9730d', '#fbecdd'], low: ['低', '#787774', '#f1f1ef'],
  threat: ['威脅', '#d44c47', '#fdebec'], opportunity: ['機會', '#448361', '#edf3ec'],
};
const Tag = ({ k, mr = 0.75 }) => (TAGS[k] ? <Box component="span" sx={{ display: 'inline-block', px: '6px', borderRadius: '3px', fontSize: 13, lineHeight: '20px', fontWeight: 500, color: TAGS[k][1], bgcolor: TAGS[k][2], mr, whiteSpace: 'nowrap', verticalAlign: 'baseline' }}>{TAGS[k][0]}</Box> : null);
const H2 = ({ children }) => <Typography component="h2" sx={{ fontSize: { xs: 21, sm: 24 }, fontWeight: 600, lineHeight: 1.3, color: N.text, mt: { xs: 4, sm: 5 }, mb: 1 }}>{children}</Typography>;
const H3 = ({ children }) => <Typography component="h3" sx={{ fontSize: { xs: 17, sm: 18.5 }, fontWeight: 600, lineHeight: 1.35, color: N.text, mt: 2.5, mb: 0.5 }}>{children}</Typography>;
const listSx = { m: 0, pl: 3, '& li': { fontSize: 16, lineHeight: 1.65, color: N.text, py: '3px', pl: 0.25 } };
const Callout = ({ icon: Icon, bg = N.callout, children, testid }) => (
  <Stack direction="row" gap={1.25} sx={{ bgcolor: bg, borderRadius: '4px', px: 2, py: 1.75, my: 1 }} data-testid={testid}>
    <Icon sx={{ fontSize: 22, color: N.text, flex: 'none', mt: '1px' }} />
    <Box minWidth={0} sx={{ fontSize: 16, lineHeight: 1.65, color: N.text }}>{children}</Box>
  </Stack>
);
// Notion 簡單表格：細格線、淺底表頭；放不下時只有表格左右滑動
const tableSx = { pr: '1px', pb: '1px', '& table': { borderCollapse: 'collapse', width: '100%' },
  '& th, & td': { border: `1px solid ${N.line}`, px: 1.25, py: 1, fontSize: 14.5, lineHeight: 1.6, color: N.text, verticalAlign: 'top', textAlign: 'left' },
  '& th': { bgcolor: N.soft, fontWeight: 600, color: N.muted, fontSize: 14 } };

// 依據：截圖（可放大）、市場指標（財政部／內政部）、新聞（連結）、威脅預警
function Sources({ list = [], ev, sites, onGoThreats }) {
  if (!list.length) return null;
  const siteName = (id) => sites.find((s) => s.id === id)?.name || '';
  const btn = { fontSize: 'inherit', verticalAlign: 'baseline', color: 'inherit', textDecorationColor: '#d3d1cb' };
  const parts = list.map((s, i) => {
    if (s.type === 'page') return ev?.hasPage(s.pageId)
      ? <Link key={i} component="button" type="button" underline="always" onClick={() => ev.show(s)} sx={btn}>{siteName(s.siteId) || '頁面'}截圖</Link>
      : <span key={i}>{siteName(s.siteId) || '頁面'}截圖</span>;
    if (s.type === 'metric') return <span key={i} title={`${s.label} ${s.text}`}>{/內政部/.test(s.source || '') ? '內政部' : '財政部'}・{String(s.label || '').split('・').pop()}</span>;
    if (s.type === 'news' || s.type === 'link') return s.url ? <Link key={i} href={s.url} target="_blank" rel="noopener noreferrer" underline="always" title={s.title || ''} sx={btn}>{s.domain || hostOf(s.url) || '新聞'}</Link> : <span key={i}>{s.domain || '新聞'}</span>;
    if (s.type === 'threat') return onGoThreats ? <Link key={i} component="button" type="button" underline="always" onClick={onGoThreats} sx={btn}>威脅預警</Link> : <span key={i}>威脅預警</span>;
    return null;
  }).filter(Boolean);
  return (
    <Box component="span" sx={{ fontSize: 13.5, color: N.muted, ml: 0.75 }} data-testid="ca-digest-sources">
      {parts.map((p, i) => <Fragment key={i}>{i > 0 && '・'}{p}</Fragment>)}
    </Box>
  );
}

// v2：5 段總結。每項一行「重點名稱：內容」＋標籤＋依據；「為何重要」放在下一行次要文字
const subSx = { fontSize: 14.5, color: N.muted, lineHeight: 1.6, mt: '2px' };
function DigestV2Body({ d, src }) {
  const item = (x, body, sub, extra) => (
    <li key={x.title}><Tag k={x.basis} />{extra}<b>{x.title}：</b>{body}{sub ? <Box sx={subSx}>{sub}{src(x)}</Box> : src(x)}</li>
  );
  const urg = (x) => (x.urgency === 'high' || x.urgency === 'medium' ? <Tag k={x.urgency} /> : null);
  return (<>
    <H2>{DIGEST_V2_CHAPTERS[0]}</H2>
    {d.conclusion && <Callout icon={LightbulbOutlined} testid="ca-digest-headline">{d.conclusion}</Callout>}
    {d.insights.length > 0 && (<>
      <H2>{DIGEST_V2_CHAPTERS[1]}</H2>
      <Box component="ul" sx={listSx} data-testid="ca-digest-insights">{d.insights.map((x) => item(x, x.point, x.soWhat && <>為何重要：{x.soWhat}</>))}</Box>
    </>)}
    {d.opportunities.length > 0 && (<>
      <H2>{DIGEST_V2_CHAPTERS[2]}</H2>
      <Box component="ul" sx={listSx} data-testid="ca-digest-opps">{d.opportunities.map((x) => item(x, x.detail))}</Box>
    </>)}
    {d.risks.length > 0 && (<>
      <H2>{DIGEST_V2_CHAPTERS[3]}</H2>
      <Box component="ul" sx={listSx} data-testid="ca-digest-risks">{d.risks.map((x) => item(x, x.detail, null, urg(x)))}</Box>
    </>)}
    {d.actions.length > 0 && (<>
      <H2>{DIGEST_V2_CHAPTERS[4]}</H2>
      <Box component="ol" sx={listSx} data-testid="ca-digest-recs">
        {d.actions.map((x) => (
          <li key={x.title}><Tag k={x.priority} /><b>{x.title}：</b>{x.why}
            <Box sx={subSx}>{[x.metric && `成效指標：${x.metric}`, x.cost && `成本${x.cost}`, x.raised && '因高風險威脅提前', x.offTopic && '主題以外'].filter(Boolean).join('・')}{src(x)}</Box>
          </li>
        ))}
      </Box>
    </>)}
  </>);
}

export default function ReportDigest({ digest: d, project: p, ev, createdAt, onGoThreats, appendix = null }) {
  const { isMobile } = useDevice();
  const sites = p.sites || [];
  const src = (x) => <Sources list={x.sources} ev={ev} sites={sites} onGoThreats={onGoThreats} />;
  const sw = isDigestV2(d) ? [] : Array.from({ length: Math.max(d.strengths.length, d.weaknesses.length) }, (_, i) => [d.strengths[i], d.weaknesses[i]]);
  const props = [
    ['產出時間', createdAt ? new Date(createdAt).toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '—'],
    ['網站', <Stack key="s" direction="row" gap={0.75} flexWrap="wrap">{sites.map((s) => <Box key={s.id} component="span" sx={{ px: '6px', borderRadius: '3px', bgcolor: s.isOwn ? '#e7f3f8' : '#f1f1ef', color: s.isOwn ? '#337ea9' : N.text, fontSize: 14, lineHeight: '22px' }}>{s.name}{s.isOwn && !s.name.includes('我方') ? '（我方）' : ''}</Box>)}</Stack>],
    ...(p.description ? [['分析說明', p.description]] : []),
  ];
  return (
    <Box component="article" id="ca-report" aria-label={`${p.name} 綜合報告`} data-testid="ca-digest"
      sx={{ bgcolor: '#fff', border: 1, borderColor: 'divider', borderRadius: { xs: 0, sm: 1 }, borderLeftWidth: { xs: 0, sm: 1 }, borderRightWidth: { xs: 0, sm: 1 }, mx: { xs: -1.5, sm: 'auto' }, width: { xs: 'auto', sm: '100%' }, maxWidth: 1080, boxSizing: 'border-box', color: N.text,
        fontFamily: 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans TC", sans-serif', '@media print': { border: 0 } }}>
      <Box sx={{ maxWidth: 760, mx: 'auto', px: 'clamp(20px, 6vw, 96px)', pt: 'clamp(28px, 5vw, 64px)', pb: 'clamp(28px, 5vw, 80px)', boxSizing: 'content-box' }}>
        {/* 頁面標題與屬性 */}
        {p.demo && <Typography fontSize={13} color={N.muted} mb={0.5}>示範資料</Typography>}
        <Typography component="h1" sx={{ fontSize: { xs: 30, sm: 40 }, fontWeight: 700, lineHeight: 1.2, color: N.text, mb: 2 }}>{p.name}</Typography>
        <Box component="dl" sx={{ m: 0 }} data-testid="ca-digest-props">
          {props.map(([k, v]) => (
            <Stack key={k} direction="row" gap={1} sx={{ py: 0.5, alignItems: 'baseline' }}>
              <Typography component="dt" sx={{ width: { xs: 76, sm: 120 }, flex: 'none', fontSize: 14, color: N.muted }}>{k}</Typography>
              <Box component="dd" sx={{ m: 0, minWidth: 0, fontSize: 14, color: N.text, lineHeight: 1.6 }}>{v}</Box>
            </Stack>
          ))}
        </Box>
        <Box component="hr" sx={{ border: 0, borderTop: `1px solid ${N.line}`, my: 2.5 }} />

        {isDigestV2(d) ? <DigestV2Body d={d} src={src} /> : (<>
        {/* 核心摘要（舊版報告） */}
        <H2>{DIGEST_CHAPTERS[0]}</H2>
        {d.headline && <Callout icon={LightbulbOutlined} testid="ca-digest-headline"><b>{d.headline}</b></Callout>}
        <Box component="ul" sx={listSx} data-testid="ca-digest-findings">
          {d.findings.map((x, i) => <li key={i}><Tag k={x.type} />{x.text}{src(x)}</li>)}
        </Box>

        {/* 關鍵洞察 */}
        {d.insights.length > 0 && (<>
          <H2>{DIGEST_CHAPTERS[1]}</H2>
          <Box data-testid="ca-digest-insights">
            {d.insights.map((x, i) => (
              <Box key={i}>
                <H3>{x.title}</H3>
                <Box component="ul" sx={listSx}>
                  <li><b>發現</b>　{x.finding}</li>
                  <li><b>原因</b>　{x.why}</li>
                  <li><b>影響</b>　{x.impact}{src(x)}</li>
                </Box>
              </Box>
            ))}
          </Box>
        </>)}

        {/* 競爭優劣勢 */}
        {sw.length > 0 && (<>
          <H2>{DIGEST_CHAPTERS[2]}</H2>
          {isMobile ? (
            <Box data-testid="ca-digest-sw">
              {[['優勢', d.strengths], ['劣勢', d.weaknesses]].filter(([, l]) => l.length).map(([k, l]) => (
                <Box key={k}><H3>{k}</H3><Box component="ul" sx={listSx}>{l.map((x, i) => <li key={i}>{x.text}{src(x)}</li>)}</Box></Box>
              ))}
            </Box>
          ) : (
            <TableContainer sx={{ ...tableSx, mt: 1 }} data-testid="ca-digest-sw">
              <Table size="small" sx={{ tableLayout: 'fixed' }}>
                <TableHead><TableRow><TableCell>優勢</TableCell><TableCell>劣勢</TableCell></TableRow></TableHead>
                <TableBody>{sw.map(([s, w], i) => <TableRow key={i}><TableCell>{s ? <>{s.text}{src(s)}</> : ''}</TableCell><TableCell>{w ? <>{w.text}{src(w)}</> : ''}</TableCell></TableRow>)}</TableBody>
              </Table>
            </TableContainer>
          )}
        </>)}

        {/* 市場機會與潛在威脅 */}
        {d.market.length > 0 && (<>
          <H2>{DIGEST_CHAPTERS[3]}</H2>
          <TableContainer sx={{ ...tableSx, mt: 1 }} data-testid="ca-digest-market">
            <Table size="small">
              <TableHead><TableRow><TableCell sx={{ width: 64 }}>類型</TableCell><TableCell>內容</TableCell><TableCell sx={{ width: 64 }}>急迫性</TableCell></TableRow></TableHead>
              <TableBody>
                {d.market.map((x, i) => (
                  <TableRow key={i}><TableCell><Tag k={x.kind} mr={0} /></TableCell><TableCell>{x.text}{src(x)}</TableCell><TableCell><Tag k={x.urgency} mr={0} /></TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </>)}

        {/* 改善與策略建議（優先順序由程式計算） */}
        {d.recommendations.length > 0 && (<>
          <H2>{DIGEST_CHAPTERS[4]}</H2>
          {isMobile ? (
            <Box component="ul" sx={listSx} data-testid="ca-digest-recs">
              {d.recommendations.map((x, i) => (
                <li key={i}><Tag k={x.priority} /><b>{x.title}</b>
                  <Box sx={{ fontSize: 14.5, color: N.muted }}>{x.solves}{x.cost ? `・成本${x.cost}` : ''}{x.raised ? '・因高風險威脅提前' : ''}{x.offTopic ? '・主題以外' : ''}{src(x)}</Box>
                </li>
              ))}
            </Box>
          ) : (
            <TableContainer sx={{ ...tableSx, mt: 1 }} data-testid="ca-digest-recs">
              <Table size="small">
                <TableHead><TableRow><TableCell sx={{ width: 64 }}>優先</TableCell><TableCell sx={{ width: '34%' }}>建議</TableCell><TableCell>解決什麼</TableCell><TableCell sx={{ width: 64 }}>成本</TableCell></TableRow></TableHead>
                <TableBody>
                  {d.recommendations.map((x, i) => (
                    <TableRow key={i}>
                      <TableCell><Tag k={x.priority} mr={0} /></TableCell>
                      <TableCell sx={{ fontWeight: 500 }}>{x.title}</TableCell>
                      <TableCell>{x.solves}{x.raised ? '（因高風險威脅提前）' : ''}{x.offTopic ? '（主題以外）' : ''}{src(x)}</TableCell>
                      <TableCell>{x.cost || '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>)}

        {/* 綜合結論 */}
        <H2>{DIGEST_CHAPTERS[5]}</H2>
        {d.conclusion?.situation && <Typography sx={{ fontSize: 16, lineHeight: 1.65, color: N.text, py: '3px' }}>{d.conclusion.situation}</Typography>}
        {d.conclusion?.nextSteps?.length > 0 && (<>
          <H3>下一步</H3>
          <Box component="ol" sx={listSx} data-testid="ca-digest-next">{d.conclusion.nextSteps.map((t, i) => <li key={i}>{t}</li>)}</Box>
        </>)}
        </>)}
        {d.limitations?.length > 0 && <Typography sx={{ fontSize: 14, color: N.muted, mt: 2 }}>資料限制：{d.limitations.join('；')}</Typography>}
        {/* 附錄：分析明細（綜合報告只摘要重點；各章完整內容放這裡） */}
        {appendix && (<>
          <Box component="hr" sx={{ border: 0, borderTop: `1px solid ${N.line}`, mt: 5, mb: 0 }} />
          <Typography sx={{ fontSize: 14, color: N.muted, mt: 2 }}>以下為分析明細，綜合報告的依據可在此查看完整內容。</Typography>
          {appendix}
        </>)}
      </Box>
      {ev?.dialog}
    </Box>
  );
}
