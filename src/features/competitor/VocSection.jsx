// 市場口碑（市場數據頁）：重點卡片、主題排行與細節、來源佐證、AI 重點摘要；各品牌口碑
// 資料由 Worker 以 Tavily 蒐集、AI 分類、程式彙整（市場洞察結果的 voc）；畫面只顯示「來源數」，不寫評論數或市場比例
import { useState } from 'react';
import { Box, Button, Chip, Link, Stack, Typography } from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import ChevronRight from '@mui/icons-material/ChevronRight';
import ReportProblemOutlined from '@mui/icons-material/ReportProblemOutlined';
import FavoriteBorder from '@mui/icons-material/FavoriteBorder';
import ChatBubbleOutline from '@mui/icons-material/ChatBubbleOutline';
import ThumbUpOffAlt from '@mui/icons-material/ThumbUpOffAlt';
import CompareArrows from '@mui/icons-material/CompareArrows';
import HelpOutline from '@mui/icons-material/HelpOutline';
import LightbulbOutlined from '@mui/icons-material/LightbulbOutlined';
import { mediaName } from './ThreatTab';

const SENT = { negative: ['負面', '#b91c1c', '#fee2e2'], neutral: ['中立', '#4b5563', '#e5e7eb'], mixed: ['褒貶互見', '#9ca3af', '#f3f4f6'], positive: ['正面', '#047857', '#d1fae5'] };
const TYPE = { consumer: '消費者', expert: '評測', brand: '品牌宣傳', media: '媒體', ad: '廣告' };
const Tag = ({ c, label }) => <Chip size="small" label={label} sx={{ height: 20, fontSize: 11.5, fontWeight: 600, borderRadius: 1, color: c[0], bgcolor: c[1], '& .MuiChip-label': { px: 0.75 } }} />;
// 發布日期可能是 ISO（2026-09-21）或 RFC 格式（Mon, 21 Sep 2026 …）；無法解析就不顯示
const fmtDay = (t) => {
  if (!t) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(String(t))) return String(t).slice(0, 10).replace(/-/g, '/');
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
};
const SENT_ORDER = { negative: 0, mixed: 1, neutral: 2, positive: 3 };

// 情緒分布：樣本足夠才畫比例長條；不足時只顯示個數
function Sentiment({ b }) {
  const parts = [['negative', b.negative], ['mixed', b.mixed], ['neutral', b.neutral], ['positive', b.positive]];
  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <Typography fontSize={13.5} fontWeight={600}>{b.name}</Typography>
        <Typography fontSize={12.5} color="text.secondary">消費者來源 {b.consumer}：負面 {b.negative}・{b.mixed ? `褒貶互見 ${b.mixed}・` : ''}中立 {b.neutral}・正面 {b.positive}{b.sufficient ? '' : '・樣本不足'}</Typography>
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
          {[['negative', '負面'], ['mixed', '褒貶互見'], ['neutral', '中立'], ['positive', '正面']].filter(([k]) => k !== 'mixed' || voc.brands.some((b) => b.mixed)).map(([k, l]) => <Stack key={k} direction="row" alignItems="center" gap={0.5}><Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: SENT[k][1] }} /><Typography fontSize={12} color="text.secondary">{l}</Typography></Stack>)}
        </Stack>
      )}
    </Stack>
  );
}

const KIND_ICON = { 產業共通痛點: ReportProblemOutlined, 消費者核心需求: FavoriteBorder, 品牌口碑: ChatBubbleOutline, 選擇品牌的原因: ThumbUpOffAlt, 競品服務差異: CompareArrows, 未被滿足的需求: HelpOutline, 改善機會: LightbulbOutlined };
const ADVICE_KINDS = ['改善機會', '未被滿足的需求', '消費者核心需求', '產業共通痛點'];
const VIEWS = [['sources', '消費者關注'], ['negative', '負面痛點'], ['views', '業界觀點']];

function SummaryCard({ label, value, sub, color }) {
  return (
    <Box sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 1.5, bgcolor: '#f7f6f4', minWidth: 0 }}>
      <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
      <Typography fontSize={18} fontWeight={700} lineHeight={1.4} mt={0.25}>{value}</Typography>
      <Typography fontSize={13} color={color || 'text.secondary'} mt={0.25} sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{sub}</Typography>
    </Box>
  );
}

// 市場口碑（消費需求）：重點卡片、主題排行（可切換消費者關注／負面痛點／業界觀點，點選看細節與來源）、AI 重點摘要
export function VocNeeds({ voc, sites = [] }) {
  const [view, setView] = useState('sources');
  const [sel, setSel] = useState(null);
  const [open, setOpen] = useState(null); // 展開哪一組來源：consumer／views
  if (!voc) return null;
  if (!voc.themes?.length) return <Typography fontSize={13.5} color="text.secondary" data-testid="ca-voc">{voc.error ? `這次沒有取得市場口碑（${voc.error}）。` : '沒有找到足夠的公開評論。'}</Typography>;
  const themes = voc.themes;
  const topic = (id) => themes.find((t) => t.id === id)?.topic;
  const top = (k) => [...themes].sort((a, b) => (b[k] || 0) - (a[k] || 0))[0];
  const most = top('sources'); const neg = top('negative');
  const advice = ADVICE_KINDS.map((k) => (voc.insights || []).find((x) => x.kind === k && x.refs?.length)).find(Boolean); // 依改善機會、未被滿足的需求…的順序取第一則
  // 最關注與負面最多是同一個主題時合併成一張，不重複顯示
  const same = most?.sources > 0 && neg?.negative > 0 && most.id === neg.id;
  const cards = [
    ...(same ? [{ label: '最受關注・負面最多', value: most.topic, sub: `${most.sources} 個消費者來源・${neg.negative} 個負面`, color: '#b91c1c' }]
      : [...(most?.sources > 0 ? [{ label: '消費者最關注', value: most.topic, sub: `${most.sources} 個消費者來源`, color: 'primary.main' }] : []),
        ...(neg?.negative > 0 ? [{ label: '最多負面提及', value: neg.topic, sub: `${neg.negative} 個負面來源`, color: '#b91c1c' }] : [])]),
    ...(advice ? [{ label: '建議改善方向', value: topic(advice.refs[0]), sub: advice.text }] : []),
  ];
  // AI 口碑洞察不重複列出已放在「建議改善方向」的那一則
  const insights = (voc.insights || []).filter((x) => x !== advice);
  const ranked = [...themes].sort((a, b) => (b[view] || 0) - (a[view] || 0));
  const max = Math.max(1, ...ranked.map((t) => t[view] || 0));
  const cur = themes.find((t) => t.id === sel) || null;
  // 來源與上方數字同一口徑：消費者心得（＝消費者來源數）、業界觀點（評測、媒體）；廣告與品牌宣傳不列
  const ofTopic = cur ? (voc.items || []).filter((x) => x.topics?.includes(cur.topic)) : [];
  const bySent = (a, b) => (SENT_ORDER[a.sentiment] ?? 9) - (SENT_ORDER[b.sentiment] ?? 9);
  const groups = [
    ['consumer', '消費者心得', ofTopic.filter((x) => x.sourceType === 'consumer').sort(bySent)],
    ['views', '業界觀點', ofTopic.filter((x) => ['expert', 'media'].includes(x.sourceType)).sort(bySent)],
  ].filter(([, , l]) => l.length);
  // 細節數字由該主題的來源計算，與來源清單一致（主題彙總的 negative 只算消費者）
  const grp = (k) => (k === 'consumer' ? ofTopic.filter((x) => x.sourceType === 'consumer') : ofTopic.filter((x) => ['expert', 'media'].includes(x.sourceType)));
  const stat = Object.fromEntries(['consumer', 'views'].map((k) => [k, { n: grp(k).length, neg: grp(k).filter((x) => x.sentiment === 'negative').length }]));
  const siteName = Object.fromEntries([...sites.map((x) => [x.id, x.name]), ...(voc.brands || []).map((b) => [b.siteId, b.name]), ...(cur?.brands || []).map((b) => [b.siteId, b.name])]);
  const brandLine = (k) => {
    const c = {}; let ind = 0;
    for (const x of grp(k)) { if (x.siteId && siteName[x.siteId]) c[siteName[x.siteId]] = (c[siteName[x.siteId]] || 0) + 1; else if (x.scope === 'industry') ind += 1; }
    return [...Object.entries(c).map(([n, v]) => `${n} ${v}`), ...(ind ? [`產業整體 ${ind}`] : [])].join('、');
  };
  const related = cur ? (voc.insights || []).filter((x) => x.refs?.includes(cur.id)) : [];
  const pick = (id) => { setSel((v) => (v === id ? null : id)); setOpen(null); };
  return (
    <Stack gap={2.5} data-testid="ca-voc">
      {/* 重點卡片 */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: `repeat(${cards.length || 1}, 1fr)` }, gap: 1.5 }} data-testid="ca-voc-summary">
        {cards.map((c) => <SummaryCard key={c.label} {...c} />)}
      </Box>
      {/* 市場關注主題 */}
      <Box sx={{ borderTop: '1px solid #eceae6', pt: 2 }} data-testid="ca-voc-themes">
        <Typography fontSize={15} fontWeight={700} mb={1.25}>市場關注主題</Typography>
        <Stack direction="row" gap={0.75} flexWrap="wrap" role="tablist" aria-label="主題排序">
          {VIEWS.map(([k, l]) => (
            <Button key={k} role="tab" aria-selected={view === k} size="small" onClick={() => setView(k)}
              sx={{ borderRadius: 99, px: 1.75, fontSize: 13.5, color: view === k ? 'text.primary' : 'text.secondary', bgcolor: view === k ? '#efeeec' : 'transparent', fontWeight: view === k ? 700 : 400, '&:hover': { bgcolor: '#f3f2f0' } }}>{l}</Button>
          ))}
        </Stack>
        <Typography fontSize={12.5} color="text.secondary" mt={1} mb={1}>點選主題查看細節</Typography>
        <Stack gap={0.75}>
          {ranked.map((t) => {
            const n = t[view] || 0; const on = sel === t.id;
            return (
              <Box key={t.id}>
                <Stack component="button" type="button" onClick={() => pick(t.id)} aria-expanded={on} direction="row" alignItems="center" gap={1.5} data-testid="ca-voc-theme"
                  sx={{ border: 0, m: 0, font: 'inherit', color: 'inherit', textAlign: 'left', boxSizing: 'border-box', width: '100%', cursor: 'pointer', px: 1.5, py: 1, minHeight: 44, borderRadius: 1.5, bgcolor: on ? '#eef0ff' : '#f7f6f4', '&:hover': { bgcolor: on ? '#eef0ff' : '#f1f0ee' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
                  <Typography fontSize={14} sx={{ width: { xs: 84, sm: 112 }, flex: 'none' }}>{t.topic}</Typography>
                  <Box flex={1} sx={{ height: 10, borderRadius: 5 }}>{n > 0 && <Box sx={{ width: `${(n / max) * 100}%`, height: '100%', borderRadius: 5, bgcolor: view === 'negative' ? '#b91c1c' : view === 'views' ? '#6b7280' : '#4f46e5' }} />}</Box>
                  <Typography fontSize={14} fontWeight={600} sx={{ width: 24, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{n}</Typography>
                  <ChevronRight sx={{ fontSize: 18, color: 'text.secondary', transform: on ? 'rotate(90deg)' : 'none', transition: 'transform .2s' }} />
                </Stack>
                {on && (
                  <Box sx={{ border: '1px solid #e2e0dc', borderRadius: 1.5, p: { xs: 1.5, sm: 2 }, mt: 0.75 }} data-testid="ca-voc-detail">
                    <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1}>
                      <Typography fontSize={15} fontWeight={700}>{t.topic}</Typography>
                      <Tag c={t.multi ? ['#047857', '#d1fae5'] : ['#4b5563', '#efeeec']} label={t.multi ? '多來源' : t.sources ? '單一來源' : '業界觀點'} />
                    </Stack>
                    {/* 兩組分開計：消費者心得、業界觀點各自的來源數與其中負面（與下方來源按鈕同一口徑） */}
                    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 1, mt: 1.25, pb: 1.5, borderBottom: '1px solid #eceae6' }} data-testid="ca-voc-detail-stats">
                      {[['消費者心得', 'consumer'], ['業界觀點', 'views']].map(([l, k]) => {
                        const st = stat[k];
                        return (
                          <Box key={k}>
                            <Typography fontSize={12.5} color="text.secondary">{l}</Typography>
                            <Typography fontSize={22} fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{st.n}</Typography>
                            <Typography fontSize={12.5} color={st.neg ? '#b91c1c' : 'text.secondary'}>其中負面 {st.neg}</Typography>
                          </Box>
                        );
                      })}
                    </Box>
                    <Typography fontSize={12.5} color="text.secondary" mt={1.25}>涉及品牌</Typography>
                    <Typography fontSize={14} mt={0.25}>{brandLine('consumer') ? `消費者心得：${brandLine('consumer')}` : ''}{brandLine('consumer') && brandLine('views') ? '；' : ''}{brandLine('views') ? `業界觀點：${brandLine('views')}` : ''}{!brandLine('consumer') && !brandLine('views') ? '—' : ''}</Typography>
                    {related.map((x, i) => <Typography key={i} fontSize={14} mt={1} lineHeight={1.7}>{x.text}</Typography>)}
                    {groups.length > 0 && (
                      <Stack direction="row" gap={0.5} mt={1} flexWrap="wrap">
                        {groups.map(([k, l, list]) => (
                          <Button key={k} size="small" onClick={() => setOpen((v) => (v === k ? null : k))} aria-expanded={open === k} endIcon={<ExpandMore sx={{ transform: open === k ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />} sx={{ px: 0.75, fontSize: 12.5 }}>
                            {l}（{list.length}）
                          </Button>
                        ))}
                      </Stack>
                    )}
                    {groups.filter(([k]) => k === open).map(([k, , list]) => (
                      <Stack key={k} gap={1} mt={0.75} data-testid="ca-voc-sources">
                        {list.map((x) => (
                          <Box key={x.code} sx={{ borderTop: '1px solid #f1f0ee', pt: 0.75 }}>
                            <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap">
                              <Tag c={SENT[x.sentiment].slice(1)} label={SENT[x.sentiment][0]} />
                              <Typography fontSize={12} color="text.secondary">{TYPE[x.sourceType] || ''}{fmtDay(x.publishedAt) ? `・${fmtDay(x.publishedAt)}` : ''}</Typography>
                              <Link href={x.url} target="_blank" rel="noopener noreferrer" underline="hover" sx={{ fontSize: 13 }}>{mediaName(x.domain)}</Link>
                            </Stack>
                            <Typography fontSize={13} lineHeight={1.7}>{x.point}{x.quote && <Box component="span" sx={{ color: 'text.secondary' }}>：「{x.quote}」</Box>}</Typography>
                          </Box>
                        ))}
                      </Stack>
                    ))}
                  </Box>
                )}
              </Box>
            );
          })}
        </Stack>
      </Box>
      {/* AI 口碑洞察（AI 產生；程式產生的一律叫「重點」） */}
      {insights.length > 0 && (
        <Box sx={{ borderTop: '1px solid #eceae6', pt: 2 }} data-testid="ca-voc-insights">
          <Typography fontSize={15} fontWeight={700} mb={1.5}>AI 口碑洞察</Typography>
          <Stack gap={1.75}>
            {insights.map((x, i) => {
              const Icon = KIND_ICON[x.kind] || LightbulbOutlined;
              return (
                <Stack key={i} direction="row" gap={1.25} alignItems="flex-start">
                  <Icon sx={{ fontSize: 19, color: 'primary.main', mt: '2px' }} />
                  <Box minWidth={0}>
                    <Typography fontSize={14.5} fontWeight={700} lineHeight={1.6}>{x.text}</Typography>
                    <Typography fontSize={13} color="text.secondary">{x.kind}・{x.refs.map(topic).filter(Boolean).join('、')}{x.weak ? '・單一來源' : ''}</Typography>
                  </Box>
                </Stack>
              );
            })}
          </Stack>
        </Box>
      )}
    </Stack>
  );
}
