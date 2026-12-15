// AI 市場洞察與功能建議（市場數據 × 競品功能交叉分析，第四階段）
// 數字一律來自資料庫計算的市場指標（Worker 帶入），AI 只負責解讀與建議；依據強度、我方現況由程式判定。
// 敘述類型：市場事實（資料庫）、競品觀察（網站頁面）、AI 推論、待驗證假設。
import { Fragment, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, IconButton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { useDevice } from '../../hooks/useDevice';
import { DOC_TABLE_SX } from './doc';
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import { Section } from './OverviewTab';
import { buildActionPlan } from './actionPlan';

const PRI = { P0: ['#dc2626', '#fee2e2'], P1: ['#b45309', '#fef3c7'], P2: ['#4b5563', '#f3f4f6'] };
const STRENGTH = { 強: ['#047857', '#d1fae5'], 中: ['#b45309', '#fef3c7'], 弱: ['#6b7280', '#f3f4f6'] };
export const KIND = { fact: ['市場事實', '#1d4ed8', '#dbeafe'], observation: ['競品觀察', '#0f766e', '#ccfbf1'], inference: ['AI 推論', '#6d28d9', '#ede9fe'], hypothesis: ['待驗證', '#b45309', '#fef3c7'] };

const Tag = ({ c, label, title }) => <Chip size="small" label={label} title={title} sx={{ height: 22, fontSize: 12, fontWeight: 600, borderRadius: 1, color: c[0], bgcolor: c[1], '& .MuiChip-label': { px: 0.75 } }} />;
export const KindTag = ({ kind }) => <Tag c={KIND[kind].slice(1)} label={KIND[kind][0]} />;
const MetricChip = ({ m }) => (
  <Box component="span" sx={{ display: 'inline-block', px: 0.75, py: 0.25, mr: 0.75, mb: 0.5, borderRadius: 1, bgcolor: '#eff6ff', fontSize: 12.5, lineHeight: 1.5, maxWidth: '100%' }}>
    <Box component="span" sx={{ color: 'text.secondary', mr: 0.5 }}>{m.label}</Box>
    <Box component="span" sx={{ fontWeight: 700, color: '#1d4ed8', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{m.text}</Box>
  </Box>
);
const Row = ({ k, children }) => (
  <Stack direction="row" gap={{ xs: 1.25, sm: 2 }} alignItems="flex-start">
    <Typography fontSize={13} fontWeight={600} color="text.secondary" sx={{ width: 64, flex: 'none', lineHeight: 1.7 }}>{k}</Typography>
    <Box sx={{ fontSize: 13, lineHeight: 1.7, minWidth: 0, overflowWrap: 'anywhere', flex: 1 }}>{children}</Box>
  </Stack>
);
const sameCodes = (a = [], b = []) => [...a].sort().join() === [...b].sort().join();

// 功能建議：與「優先改善建議」相同的表格（灰表頭、格線）；點列展開競品現況、理由、價值、驗證（報告一律展開）
function Suggestions({ list, market, report }) {
  const { isMobile } = useDevice();
  const [open, setOpen] = useState({});
  const strength = (s) => <Tag c={STRENGTH[s.strength]} label={s.strength} title={`依據強度由系統計算：市場指標數、競品頁面依據、採用的競品數、指標與建議類型的關聯${s.strengthReasons?.length ? `（降級原因：${s.strengthReasons.join('、')}）` : ''}`} />;
  const finding = (s) => <><Typography fontSize={13.5} lineHeight={1.65}><KindTag kind="fact" /> {s.marketFinding}</Typography><Box mt={0.5}>{s.metrics.map((m) => <MetricChip key={m.id} m={m} />)}</Box></>;
  const detail = (s) => (
    <Stack gap={0.5}>
      <Row k="競品現況">{s.competitorRef ? <><KindTag kind="observation" /> {s.competitorRef.sites.join('、')}（依據 {s.competitorRef.evidence.length} 個頁面）</> : <Box component="span" color="text.disabled">沒有相關的競品頁面依據</Box>}</Row>
      {!market && <Row k="我方現況">{s.ownStatus || '無法判斷'}</Row>}
      {s.actionTitle && <Row k="對應行動">{s.actionTitle}</Row>}
      {s.reason && <Row k="建議理由"><KindTag kind="inference" /> {s.reason}</Row>}
      {s.value && <Row k="預期價值">{s.value}</Row>}
      {s.validation && <Row k="驗證方式">{s.validation}</Row>}
      {!!s.strengthReasons?.length && <Row k="依據說明"><Box component="span" color="text.secondary">依據強度降一級：{s.strengthReasons.join('、')}</Box></Row>}
    </Stack>
  );
  if (!list.length) return <Typography fontSize={13} color="text.disabled">沒有通過依據檢查的建議</Typography>;
  if (isMobile) return (
    <Box data-testid="ca-insight-mobile" sx={{ border: '1px solid #e2e0dc', bgcolor: '#fff' }}>
      <Typography fontSize={14} fontWeight={700} sx={{ px: 1.5, py: 1, bgcolor: '#f4f3f1', borderBottom: '1px solid #e2e0dc' }}>優先級・建議功能</Typography>
      {list.map((s, i) => { const ex = report || !!open[i]; return (
        <Box key={i} data-testid="ca-insight-item" sx={{ borderBottom: '1px solid #e2e0dc', '&:last-child': { borderBottom: 0 } }}>
          <Box component={report ? 'div' : 'button'} type={report ? undefined : 'button'} onClick={report ? undefined : () => setOpen({ ...open, [i]: !open[i] })} aria-expanded={report ? undefined : ex}
            sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', display: 'block', px: 1.5, py: 1.25, cursor: report ? 'default' : 'pointer', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
            <Stack direction="row" gap={1} alignItems="flex-start">
              <Box sx={{ flex: 'none', pt: 0.1 }}>{s.priority ? <Tag c={PRI[s.priority]} label={s.priority} /> : '—'}</Box>
              <Typography fontSize={14} fontWeight={600} lineHeight={1.5} flex={1} minWidth={0}>{s.feature}</Typography>
              {strength(s)}
              {!report && <ExpandMore aria-hidden sx={{ flex: 'none', fontSize: 20, color: 'text.secondary', transform: ex ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />}
            </Stack>
            <Box mt={0.75}>{finding(s)}</Box>
          </Box>
          {ex && <Box sx={{ px: 1.5, pb: 1.5, pt: 1.25, borderTop: '1px solid #e2e0dc' }}>{detail(s)}</Box>}
        </Box>
      ); })}
    </Box>
  );
  const th = (label, w) => <TableCell sx={{ width: w }}>{label}</TableCell>;
  return (
    <TableContainer>
      <Table size="small" sx={{ minWidth: 600 }}>
        <TableHead><TableRow>{th('優先級', 90)}{th('建議功能', 200)}{th('市場發現')}{th('依據', 80)}{!report && th('', 48)}</TableRow></TableHead>
        <TableBody>
          {list.map((s, i) => { const ex = report || !!open[i]; const toggle = () => setOpen({ ...open, [i]: !open[i] }); return (
            <Fragment key={i}>
              <TableRow data-testid="ca-insight-item" className={ex ? 'ca-keep-next' : undefined} hover={!report} onClick={report ? undefined : toggle} sx={{ cursor: report ? 'default' : 'pointer' }}>
                <TableCell>{s.priority ? <Tag c={PRI[s.priority]} label={s.priority} /> : '—'}</TableCell>
                <TableCell><Typography fontSize={14} fontWeight={500}>{s.feature}</Typography></TableCell>
                <TableCell sx={{ fontWeight: '400 !important' }}>{finding(s)}</TableCell>
                <TableCell>{strength(s)}</TableCell>
                {!report && <TableCell><IconButton size="small" aria-label={ex ? '收合' : '展開'} aria-expanded={ex} onClick={(e) => { e.stopPropagation(); toggle(); }}><ExpandMore sx={{ fontSize: 18, transform: ex ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} /></IconButton></TableCell>}
              </TableRow>
              {ex && <TableRow><TableCell colSpan={report ? 4 : 5} sx={{ fontWeight: '400 !important' }}>{detail(s)}</TableCell></TableRow>}
            </Fragment>
          ); })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

// 兩欄表格（市場機會、待驗證）：第一欄標題、第二欄說明；手機同樣是窄表格
function PairTable({ head, rows, testid }) {
  const { isMobile } = useDevice();
  // 手機：單欄（標題粗體＋說明），避免第一欄過窄逐字換行
  if (isMobile) return (
    <TableContainer data-testid={testid}>
      <Table size="small">
        <TableHead><TableRow><TableCell>{head[0]}・{head[1]}</TableCell></TableRow></TableHead>
        <TableBody>{rows.map(([a, b], i) => <TableRow key={i}><TableCell sx={{ fontWeight: '400 !important' }}><Typography fontSize={14} fontWeight={600} mb={0.25}>{a}</Typography><Box sx={{ fontSize: 13.5, color: 'text.secondary' }}>{b}</Box></TableCell></TableRow>)}</TableBody>
      </Table>
    </TableContainer>
  );
  return (
    <TableContainer data-testid={testid}>
      <Table size="small">
        <TableHead><TableRow><TableCell sx={{ width: { xs: '38%', sm: 220 } }}>{head[0]}</TableCell><TableCell>{head[1]}</TableCell></TableRow></TableHead>
        <TableBody>{rows.map(([a, b], i) => <TableRow key={i}><TableCell>{a}</TableCell><TableCell sx={{ fontWeight: '400 !important' }}>{b}</TableCell></TableRow>)}</TableBody>
      </Table>
    </TableContainer>
  );
}

/**
 * insight：ca_results agent='market' 的結果；industries：目前確認的產業代碼
 * ctl：{ canRun, running, disabledReason, onRun }
 */
// 功能建議的去向：已整合到分析結果的行動清單（actions＝optimize 的項目）；對不上的列在「其他來源建議」
// 完整的市場建議（理由、價值、驗證）收在「展開查看完整市場建議」，預設不顯示（報告不顯示，完整依據已在行動清單）
function Destinations({ list, actions, market, report, onGoResults }) {
  const [full, setFull] = useState(false);
  const plan = buildActionPlan({ items: actions, suggestions: list, market });
  const dest = (s) => plan.items.find((it) => it.refs.market.some((x) => x === s || x.feature === s.feature));
  if (!list.length) return <Typography fontSize={13} color="text.disabled">沒有通過依據檢查的建議</Typography>;
  return (
    <Box data-testid="ca-insight-destinations">
      <Stack sx={{ border: '1px solid #e2e0dc', bgcolor: '#fff' }}>
        {list.map((s) => { const d = dest(s); return (
          <Stack key={s.feature} direction="row" gap={1} alignItems="baseline" flexWrap="wrap" sx={{ px: 1.5, py: 1, borderTop: '1px solid #e2e0dc', '&:first-of-type': { borderTop: 0 } }} data-testid="ca-insight-item">
            <Typography fontSize={13.5} fontWeight={600}>{s.feature}</Typography>
            <Typography fontSize={13} color="text.secondary" sx={{ flex: 1, minWidth: 160 }}>
              → {d ? <>已併入「<b style={{ color: '#111827' }}>{market ? '' : `${d.priority} `}{d.title}</b>」</> : '列在「其他來源建議」'}
            </Typography>
          </Stack>
        ); })}
      </Stack>
      {!report && (
        <Stack direction="row" gap={1} mt={0.75} flexWrap="wrap">
          {onGoResults && <Button size="small" onClick={onGoResults} sx={{ px: 0.75, fontSize: 12.5 }} data-testid="ca-insight-go-results">前往分析結果的行動清單 →</Button>}
          <Button size="small" color="inherit" onClick={() => setFull((v) => !v)} endIcon={<ExpandMore sx={{ transform: full ? 'rotate(180deg)' : 'none' }} />} sx={{ px: 0.75, fontSize: 12.5, color: 'text.secondary' }}>{full ? '收合完整市場建議' : '展開查看完整市場建議'}</Button>
        </Stack>
      )}
      {full && !report && <Box mt={1}><Suggestions list={list} market={market} report={false} /></Box>}
    </Box>
  );
}

export default function MarketInsight({ insight, codes, ctl = {}, title = 'AI 市場洞察與功能建議', report = false, actions, market: marketMode }) {
  const has = insight && !insight.insufficient;
  const changed = has && !sameCodes(insight.industryCodes, codes);
  const action = ctl.canRun && (
    <Button size="small" variant={has ? 'outlined' : 'contained'} startIcon={ctl.running ? <CircularProgress size={14} /> : <AutoAwesomeOutlined />} disabled={ctl.running || !!ctl.disabledReason} onClick={ctl.onRun} title={ctl.disabledReason || ''} data-testid="ca-insight-run">
      {ctl.running ? '產生中' : has ? '重新產生' : '產生市場洞察'}
    </Button>
  );
  const market = has && !insight.target;
  // 報告（文件排版）：與其他章節對齊，不加左右內距
  const padX = report ? 0 : { xs: 1.5, sm: 2 };
  return (
    <Section title={title} extra={action}>
      <Box data-testid="ca-insight">
        {!insight && (
          <Box sx={{ px: padX, py: { xs: 1.5, sm: 2 } }}>
            <Typography fontSize={13.5} color="text.secondary">{ctl.running ? '市場洞察產生中，完成後會顯示在這裡。' : ctl.disabledReason || '結合市場數據與競品分析結果，產生產品機會與功能建議。'}</Typography>
          </Box>
        )}
        {insight?.insufficient && <Box sx={{ px: padX, py: { xs: 1.5, sm: 2 } }}><Alert severity="info">資料不足：{insight.reason}</Alert></Box>}
        {has && (<>
          <Box sx={{ px: padX, pt: { xs: 1.5, sm: 2 }, pb: { xs: 1, sm: 1.5 } }}>
            {changed && <Alert severity="warning" sx={{ mb: 1.5, fontSize: 13 }}>確認的產業已變更（洞察依據：{insight.industries.map((x) => x.name).join('、')}），請重新產生。</Alert>}
            {insight.warnings?.map((w) => <Alert key={w} severity="warning" sx={{ mb: 1.5, fontSize: 13 }}>{w}</Alert>)}
            {insight.summary && <Typography fontSize={14} lineHeight={1.8} mb={1}><KindTag kind="inference" /> {insight.summary}</Typography>}
            <Stack direction="row" gap={0.75} flexWrap="wrap" alignItems="center">
              {['fact', 'observation', 'inference', 'hypothesis'].map((k) => <KindTag key={k} kind={k} />)}
              <Typography fontSize={12} color="text.secondary">依據：{insight.industries.map((x) => x.name).join('、')}{insight.period ? `・${insight.period.from}～${insight.period.to}` : ''}</Typography>
            </Stack>
          </Box>
          <Stack gap={2} sx={{ px: padX, pb: { xs: 1.5, sm: 2 }, ...DOC_TABLE_SX }}>
            <Box>
              {actions ? (<>
                <Typography fontSize={14} fontWeight={700} mb={0.25}>功能建議的去向（{insight.suggestions.length}）</Typography>
                <Typography fontSize={12} color="text.secondary" mb={1}>功能建議已整合到分析結果的行動清單，優先級以行動清單為準。</Typography>
                <Destinations list={insight.suggestions} actions={actions} market={marketMode ?? market} report={report} onGoResults={ctl.onGoResults} />
              </>) : (<>
                <Typography fontSize={14} fontWeight={700} mb={1}>功能建議（{insight.suggestions.length}）</Typography>
                <Suggestions list={insight.suggestions} market={market} report={report} />
              </>)}
            </Box>
            {!!insight.opportunities?.length && (
              <Box>
                <Typography fontSize={14} fontWeight={700} mb={1}>市場機會</Typography>
                <PairTable testid="ca-insight-opps" head={['機會', '說明與市場指標']} rows={insight.opportunities.map((x) => [x.title,
                  <><Typography fontSize={13.5} lineHeight={1.65}>{x.detail}{x.sites?.length ? `（競品：${x.sites.join('、')}）` : ''}</Typography><Box mt={0.5}>{x.metrics.map((m) => <MetricChip key={m.id} m={m} />)}</Box></>])} />
              </Box>
            )}
            {!!(insight.hypotheses?.length || insight.toVerify?.length) && (
              <Box>
                <Typography fontSize={14} fontWeight={700} mb={1}>待驗證</Typography>
                <PairTable testid="ca-insight-verify" head={['項目', '驗證方式']} rows={[...insight.hypotheses.map((h) => [h.text, h.validation || '—']), ...insight.toVerify.map((t) => [t, '—'])]} />
              </Box>
            )}
          </Stack>
          {!!insight.rejected && <Typography fontSize={12} color="text.secondary" sx={{ px: padX, py: 1, borderTop: '1px solid #eceae6' }}>已剔除 {insight.rejected} 條含未經資料庫驗證數字的內容</Typography>}
          {!!insight.weakLinks && <Typography fontSize={12} color="text.secondary" sx={{ px: padX, py: 1, borderTop: '1px solid #eceae6' }} data-testid="ca-insight-weak">已略過 {insight.weakLinks} 條只以整體產業指標（規模、年增率）對應既有建議的市場訊號</Typography>}
        </>)}
      </Box>
    </Section>
  );
}
