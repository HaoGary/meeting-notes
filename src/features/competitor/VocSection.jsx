// 市場口碑（市場數據頁）：公開評論的重點摘要、情緒分布、痛點排行與來源佐證
// 資料由 Worker 以 Tavily 蒐集、AI 分類、程式彙整（市場洞察結果的 voc）；畫面只顯示「來源數」，不寫評論數或市場比例
import { useState } from 'react';
import { Box, Button, Chip, Link, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { useDevice } from '../../hooks/useDevice';
import { DOC_TABLE_SX } from './doc';
import { mediaName } from './ThreatTab';

const SENT = { negative: ['負面', '#b91c1c', '#fee2e2'], neutral: ['中立', '#4b5563', '#e5e7eb'], mixed: ['中立', '#4b5563', '#e5e7eb'], positive: ['正面', '#047857', '#d1fae5'] };
const TYPE = { consumer: '消費者', expert: '評測', brand: '品牌宣傳', media: '媒體', ad: '廣告' };
const Tag = ({ c, label }) => <Chip size="small" label={label} sx={{ height: 20, fontSize: 11.5, fontWeight: 600, borderRadius: 1, color: c[0], bgcolor: c[1], '& .MuiChip-label': { px: 0.75 } }} />;
const fmtDay = (t) => (t ? String(t).slice(0, 10).replace(/-/g, '/') : '');

// 情緒分布：樣本足夠才畫比例長條；不足時只顯示個數
function Sentiment({ b }) {
  const parts = [['negative', b.negative], ['neutral', b.neutral + b.mixed], ['positive', b.positive]];
  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <Typography fontSize={13.5} fontWeight={600}>{b.name}</Typography>
        <Typography fontSize={12.5} color="text.secondary">消費者來源 {b.consumer}：負面 {b.negative}・中立 {b.neutral + b.mixed}・正面 {b.positive}{b.sufficient ? '' : '・樣本不足'}</Typography>
      </Stack>
      {b.sufficient && (
        <Stack direction="row" sx={{ height: 10, borderRadius: '5px', overflow: 'hidden', mt: 0.5, gap: '2px' }} aria-hidden>
          {parts.filter(([, n]) => n > 0).map(([k, n]) => <Box key={k} sx={{ flex: n, bgcolor: SENT[k][1] }} />)}
        </Stack>
      )}
    </Box>
  );
}

// 各品牌口碑（競爭態勢）：消費者來源的情緒；樣本不足只顯示個數
export function VocBrands({ voc, legend = false }) {
  if (!voc?.brands?.length) return null;
  return (
    <Stack gap={1.25} data-testid="ca-voc-sentiment">
      {voc.brands.map((b) => <Sentiment key={b.siteId} b={b} />)}
      {legend && (
        <Stack direction="row" gap={1.5} justifyContent="center" aria-hidden>
          {[['negative', '負面'], ['neutral', '中立'], ['positive', '正面']].map(([k, l]) => <Stack key={k} direction="row" alignItems="center" gap={0.5}><Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: SENT[k][1] }} /><Typography fontSize={12} color="text.secondary">{l}</Typography></Stack>)}
        </Stack>
      )}
    </Stack>
  );
}

// 市場口碑（消費者需求）：重點摘要、痛點排行、來源佐證
export function VocNeeds({ voc }) {
  const { isMobile } = useDevice();
  const [open, setOpen] = useState(false);
  if (!voc) return null;
  const items = (voc.items || []).filter((x) => x.sourceType !== 'ad');
  const topic = (id) => voc.themes?.find((t) => t.id === id)?.topic;
  if (!voc.themes?.length) return <Typography fontSize={13.5} color="text.secondary" data-testid="ca-voc">{voc.error ? `這次沒有取得市場口碑（${voc.error}）。` : '沒有找到足夠的公開評論。'}</Typography>;
  return (
    <Stack gap={1.5} sx={DOC_TABLE_SX} data-testid="ca-voc">
      {!!voc.insights?.length && (
        <Box component="ul" sx={{ m: 0, pl: 2.25, '& li': { fontSize: 14, lineHeight: 1.75 } }} data-testid="ca-voc-insights">
          {voc.insights.map((x, i) => (
            <li key={i}>
              <Box component="span" sx={{ color: 'text.secondary', mr: 0.75 }}>{x.kind}</Box>{x.text}
              <Box component="span" sx={{ color: 'text.secondary', fontSize: 12.5, ml: 0.75 }}>（{x.refs.map(topic).filter(Boolean).join('、')}{x.weak ? '・單一來源' : ''}）</Box>
            </li>
          ))}
        </Box>
      )}
      <Box data-testid="ca-voc-themes">
        <Table size="small">
          <TableHead><TableRow><TableCell>痛點主題</TableCell><TableCell sx={{ width: isMobile ? 64 : 96 }}>負面</TableCell><TableCell sx={{ width: isMobile ? 64 : 96 }}>消費者</TableCell>{!isMobile && <TableCell sx={{ width: 96 }}>業界觀點</TableCell>}{!isMobile && <TableCell>涉及品牌</TableCell>}<TableCell sx={{ width: isMobile ? 76 : 96 }}>依據</TableCell></TableRow></TableHead>
          <TableBody>
            {voc.themes.map((t) => (
              <TableRow key={t.id}>
                <TableCell>{t.topic}</TableCell>
                <TableCell sx={{ fontVariantNumeric: 'tabular-nums', color: t.negative ? '#b91c1c !important' : undefined, fontWeight: t.negative ? 700 : undefined }}>{t.negative}</TableCell>
                <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{t.sources}</TableCell>
                {!isMobile && <TableCell sx={{ fontVariantNumeric: 'tabular-nums', color: 'text.secondary' }}>{t.views || 0}</TableCell>}
                {!isMobile && <TableCell sx={{ color: 'text.secondary' }}>{[...t.brands.map((b) => `${b.name} ${b.sources}`), ...(t.industry ? [`產業整體 ${t.industry}`] : [])].join('、') || '—'}</TableCell>}
                <TableCell sx={{ whiteSpace: 'nowrap', color: t.multi ? undefined : 'text.secondary' }}>{t.multi ? '多來源' : t.sources ? '單一來源' : '業界觀點'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
      <Box>
        <Button size="small" onClick={() => setOpen((v) => !v)} aria-expanded={open} endIcon={<ExpandMore sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />} sx={{ px: 0.75, fontSize: 12.5 }}>
          {open ? '收合來源' : `查看來源（${items.length}）`}
        </Button>
        {open && (
          <Stack gap={1} mt={0.75} data-testid="ca-voc-sources">
            {items.map((x) => (
              <Box key={x.code} sx={{ borderTop: '1px solid #f1f0ee', pt: 0.75 }}>
                <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap">
                  <Tag c={SENT[x.sentiment].slice(1)} label={SENT[x.sentiment][0]} />
                  <Typography fontSize={12} color="text.secondary">{TYPE[x.sourceType] || ''}{x.publishedAt ? `・${fmtDay(x.publishedAt)}` : ''}</Typography>
                  <Link href={x.url} target="_blank" rel="noopener noreferrer" underline="hover" sx={{ fontSize: 13 }}>{mediaName(x.domain)}</Link>
                </Stack>
                <Typography fontSize={13} lineHeight={1.7}>{x.point}{x.quote && <Box component="span" sx={{ color: 'text.secondary' }}>：「{x.quote}」</Box>}</Typography>
              </Box>
            ))}
          </Stack>
        )}
      </Box>
    </Stack>
  );
}
