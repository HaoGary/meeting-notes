// 市場口碑（市場數據頁）：公開評論的重點摘要、情緒分布、痛點排行與來源佐證
// 資料由 Worker 以 Tavily 蒐集、AI 分類、程式彙整（市場洞察結果的 voc）；畫面只顯示「來源數」，不寫評論數或市場比例
import { useState } from 'react';
import { Box, Button, Chip, Link, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { useDevice } from '../../hooks/useDevice';
import { Section } from './OverviewTab';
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

export default function VocSection({ voc }) {
  const { isMobile } = useDevice();
  const [open, setOpen] = useState(false);
  if (!voc) return null;
  const items = (voc.items || []).filter((x) => x.sourceType !== 'ad');
  const topic = (id) => voc.themes?.find((t) => t.id === id)?.topic;
  return (
    <Section title="市場口碑" extra={<Typography fontSize={12.5} color="text.secondary">公開評論・近 12 個月{voc.fetchedAt ? `・${fmtDay(voc.fetchedAt)} 蒐集` : ''}</Typography>}>
      <Stack gap={2} sx={{ p: { xs: 1.5, sm: 2 }, ...DOC_TABLE_SX }} data-testid="ca-voc">
        {!voc.themes?.length ? <Typography fontSize={13.5} color="text.secondary">沒有找到足夠的公開評論。</Typography> : (<>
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
          {!!voc.brands?.length && (
            <Stack gap={1.25} data-testid="ca-voc-sentiment">
              <Typography fontSize={13.5} fontWeight={700}>情緒分布</Typography>
              {voc.brands.map((b) => <Sentiment key={b.siteId} b={b} />)}
            </Stack>
          )}
          <Box data-testid="ca-voc-themes">
            <Typography fontSize={13.5} fontWeight={700} mb={0.75}>痛點排行</Typography>
            <Table size="small">
              <TableHead><TableRow><TableCell>主題</TableCell><TableCell sx={{ width: isMobile ? 64 : 96 }}>負面</TableCell><TableCell sx={{ width: isMobile ? 64 : 96 }}>來源</TableCell>{!isMobile && <TableCell>涉及品牌</TableCell>}<TableCell sx={{ width: isMobile ? 76 : 96 }}>依據</TableCell></TableRow></TableHead>
              <TableBody>
                {voc.themes.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell>{t.topic}</TableCell>
                    <TableCell sx={{ fontVariantNumeric: 'tabular-nums', color: t.negative ? '#b91c1c !important' : undefined, fontWeight: t.negative ? 700 : undefined }}>{t.negative}</TableCell>
                    <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{t.sources}</TableCell>
                    {!isMobile && <TableCell sx={{ color: 'text.secondary' }}>{[...t.brands.map((b) => `${b.name} ${b.sources}`), ...(t.industry ? [`產業整體 ${t.industry}`] : [])].join('、') || '—'}</TableCell>}
                    <TableCell sx={{ whiteSpace: 'nowrap', color: t.multi ? undefined : 'text.secondary' }}>{t.multi ? '多來源' : '單一來源'}</TableCell>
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
        </>)}
        <Typography fontSize={12} color="text.secondary">
          來源數是搜尋到的公開文章數，不是評論數或市場比例；廣告不計入，品牌自己的宣傳不計入口碑統計。{voc.themes?.some((t) => !t.multi) ? '單一來源的主題僅供參考。' : ''}
        </Typography>
      </Stack>
    </Section>
  );
}
