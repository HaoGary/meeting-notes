// AI 市場洞察與功能建議（市場數據 × 競品功能交叉分析，第四階段）
// 數字一律來自資料庫計算的市場指標（Worker 帶入），AI 只負責解讀與建議；依據強度、我方現況由程式判定。
// 敘述類型：市場事實（資料庫）、競品觀察（網站頁面）、AI 推論、待驗證假設。
import { Alert, Box, Button, Chip, CircularProgress, Stack, Typography } from '@mui/material';
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import { Section } from './OverviewTab';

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

function Suggestion({ s, i, market }) {
  return (
    <Box sx={{ p: { xs: 1.5, sm: 2 }, borderTop: i ? '1px solid #eceae6' : 0 }} data-testid="ca-insight-item">
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" mb={1}>
        <Tag c={PRI[s.priority]} label={s.priority} />
        <Typography fontWeight={700} fontSize={14.5} sx={{ flex: 1, minWidth: 0 }}>{s.feature}</Typography>
        <Tag c={STRENGTH[s.strength]} label={`依據${s.strength}`} title="依據強度由系統計算：引用的市場指標數量與是否有競品頁面依據" />
      </Stack>
      <Stack gap={0.5}>
        <Row k="市場發現"><KindTag kind="fact" /> {s.marketFinding}<Box mt={0.5}>{s.metrics.map((m) => <MetricChip key={m.id} m={m} />)}</Box></Row>
        <Row k="競品現況">{s.competitorRef ? <><KindTag kind="observation" /> {s.competitorRef.sites.join('、')}（依據 {s.competitorRef.evidence.length} 個頁面）</> : <Box component="span" color="text.disabled">沒有相關的競品頁面依據</Box>}</Row>
        {!market && <Row k="我方現況">{s.ownStatus || '無法判斷'}</Row>}
        <Row k="建議理由"><KindTag kind="inference" /> {s.reason}</Row>
        <Row k="預期價值">{s.value}</Row>
        <Row k="驗證方式">{s.validation}</Row>
      </Stack>
    </Box>
  );
}

/**
 * insight：ca_results agent='market' 的結果；industries：目前確認的產業代碼
 * ctl：{ canRun, running, disabledReason, onRun }
 */
export default function MarketInsight({ insight, codes, ctl = {}, title = 'AI 市場洞察與功能建議' }) {
  const has = insight && !insight.insufficient;
  const changed = has && !sameCodes(insight.industryCodes, codes);
  const action = ctl.canRun && (
    <Button size="small" variant={has ? 'outlined' : 'contained'} startIcon={ctl.running ? <CircularProgress size={14} /> : <AutoAwesomeOutlined />} disabled={ctl.running || !!ctl.disabledReason} onClick={ctl.onRun} title={ctl.disabledReason || ''} data-testid="ca-insight-run">
      {ctl.running ? '產生中' : has ? '重新產生' : '產生市場洞察'}
    </Button>
  );
  const market = has && !insight.target;
  return (
    <Section title={title} extra={action}>
      <Box data-testid="ca-insight">
        {!insight && (
          <Box sx={{ p: { xs: 1.5, sm: 2 } }}>
            <Typography fontSize={13.5} color="text.secondary">{ctl.running ? '市場洞察產生中，完成後會顯示在這裡。' : ctl.disabledReason || '結合市場數據與競品分析結果，產生產品機會與功能建議。'}</Typography>
          </Box>
        )}
        {insight?.insufficient && <Box sx={{ p: { xs: 1.5, sm: 2 } }}><Alert severity="info">資料不足：{insight.reason}</Alert></Box>}
        {has && (<>
          <Box sx={{ p: { xs: 1.5, sm: 2 }, pb: { xs: 1, sm: 1.5 } }}>
            {changed && <Alert severity="warning" sx={{ mb: 1.5, fontSize: 13 }}>確認的產業已變更（洞察依據：{insight.industries.map((x) => x.name).join('、')}），請重新產生。</Alert>}
            {insight.warnings?.map((w) => <Alert key={w} severity="warning" sx={{ mb: 1.5, fontSize: 13 }}>{w}</Alert>)}
            {insight.summary && <Typography fontSize={14} lineHeight={1.8} mb={1}><KindTag kind="inference" /> {insight.summary}</Typography>}
            <Stack direction="row" gap={0.75} flexWrap="wrap" alignItems="center">
              {['fact', 'observation', 'inference', 'hypothesis'].map((k) => <KindTag key={k} kind={k} />)}
              <Typography fontSize={12} color="text.secondary">依據：{insight.industries.map((x) => x.name).join('、')}{insight.period ? `・${insight.period.from}～${insight.period.to}` : ''}</Typography>
            </Stack>
          </Box>
          <Typography fontSize={13.5} fontWeight={700} sx={{ px: { xs: 1.5, sm: 2 }, py: 1, bgcolor: '#f7f6f3', borderTop: '1px solid #eceae6', borderBottom: '1px solid #eceae6' }}>功能建議（{insight.suggestions.length}）</Typography>
          {insight.suggestions.length ? insight.suggestions.map((s, i) => <Suggestion key={`${s.feature}${i}`} s={s} i={i} market={market} />)
            : <Typography fontSize={13} color="text.disabled" sx={{ p: 2 }}>沒有通過依據檢查的建議</Typography>}
          {!!insight.opportunities?.length && (<>
            <Typography fontSize={13.5} fontWeight={700} sx={{ px: { xs: 1.5, sm: 2 }, py: 1, bgcolor: '#f7f6f3', borderTop: '1px solid #eceae6', borderBottom: '1px solid #eceae6' }}>市場機會</Typography>
            <Stack gap={1.25} sx={{ p: { xs: 1.5, sm: 2 } }}>
              {insight.opportunities.map((x) => (
                <Box key={x.title}>
                  <Typography fontSize={13.5} fontWeight={600}><KindTag kind="inference" /> {x.title}</Typography>
                  <Typography fontSize={13} color="text.secondary" lineHeight={1.7} mt={0.25}>{x.detail}{x.sites?.length ? `（競品：${x.sites.join('、')}）` : ''}</Typography>
                  <Box mt={0.5}>{x.metrics.map((m) => <MetricChip key={m.id} m={m} />)}</Box>
                </Box>
              ))}
            </Stack>
          </>)}
          {!!(insight.hypotheses?.length || insight.toVerify?.length) && (<>
            <Typography fontSize={13.5} fontWeight={700} sx={{ px: { xs: 1.5, sm: 2 }, py: 1, bgcolor: '#f7f6f3', borderTop: '1px solid #eceae6', borderBottom: '1px solid #eceae6' }}>待驗證</Typography>
            <Stack component="ul" sx={{ m: 0, p: { xs: 1.5, sm: 2 }, pl: { xs: 3.5, sm: 4 }, '& li': { fontSize: 13, lineHeight: 1.8 } }}>
              {insight.hypotheses.map((h) => <li key={h.text}>{h.text}{h.validation ? `；驗證：${h.validation}` : ''}</li>)}
              {insight.toVerify.map((t) => <li key={t}>{t}</li>)}
            </Stack>
          </>)}
          <Typography fontSize={12} color="text.secondary" sx={{ px: { xs: 1.5, sm: 2 }, py: 1, borderTop: '1px solid #eceae6' }}>
            {insight.generatedAt ? `產生於 ${new Date(insight.generatedAt).toLocaleString('zh-TW', { hour12: false })}・` : ''}{insight.model || ''}{insight.rejected ? `・已剔除 ${insight.rejected} 條含未經資料庫驗證數字的內容` : ''}
          </Typography>
        </>)}
      </Box>
    </Section>
  );
}
