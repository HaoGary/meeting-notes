// 品牌與產品定位（市場數據 › 品牌定位）：定位矩陣、差異化機會、各網站比較卡片
// 資料來自 Worker 的 Positioning Agent（ca_results agent = 'positioning'）；每個欄位標示 已知事實／AI 推論／資料不足
// 價格數字由程式從擷取頁面統計，畫面只格式化；沒有依據的網站不放入矩陣，並說明原因
import { Fragment, useState } from 'react';
import { Box, Button, Link, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { useDevice } from '../../hooks/useDevice';
import { useEvidence } from './ResultTabs';
import { Section } from './OverviewTab';
import { fieldText } from './reportMarkdown';
import { Card, Tag, TONE, useChartWidth } from './ui';

// 促銷類型（與 Worker prices.js 的 PROMO_TYPES 相同）
export const PROMO_LABEL = { second: '第二件優惠', bogo: '買送', coupon: '優惠券／折扣碼', early: '早鳥', limited: '限時／限定', discount: '折扣金額' };
export const FIELD_LABELS = [['audience', '目標客群'], ['value', '核心價值'], ['products', '主力產品'], ['price', '價格定位'], ['differentiation', '差異化方向'], ['appeal', '品牌訴求']];
const MAIN_FIELDS = 5; // 卡片直接顯示前 5 列；品牌訴求收在「依據與來源」
const MOBILE_FIELDS = 3;
// 網站顏色：我方用主色，競品依序用資訊、正面、注意、中性色（文字標籤一律直接標示網站名稱，不只靠顏色辨識）
const COMP_TONES = ['positive', 'caution', 'info', 'neutral'];
export const siteTone = (sites) => { let i = 0; return Object.fromEntries(sites.map((s) => [s.siteId, s.isOwn ? TONE.brand : TONE[COMP_TONES[i++ % COMP_TONES.length]]])); };
const SRC = { consumer: '消費者', expert: '評測', media: '媒體', brand: '品牌宣傳', ad: '廣告' };
const KIND = { whitespace: '空白區隔', mismatch: '定位落差', gap: '競品主打' };
export const fmtNT = (n) => (n == null ? '—' : `NT$${Number(n).toLocaleString('zh-TW')}`);

// 同一格有多個網站時錯開，避免圓點與名稱重疊
export function layoutPoints(sites) {
  const placed = sites.filter((s) => s.position);
  const groups = new Map();
  for (const s of placed) { const k = `${s.position.x},${s.position.y}`; groups.set(k, [...(groups.get(k) || []), s]); }
  return placed.map((s) => { const g = groups.get(`${s.position.x},${s.position.y}`); const i = g.indexOf(s); return { ...s, dx: g.length > 1 ? (i - (g.length - 1) / 2) * 0.42 : 0 }; });
}

function Matrix({ data, tones }) {
  const [ref, w] = useChartWidth(480);
  const W = Math.min(w, 560); const pad = { l: 16, r: 16, t: 30, b: 40 };
  const H = Math.round(Math.min(W * 0.78, 420));
  const iw = W - pad.l - pad.r; const ih = H - pad.t - pad.b;
  const X = (v) => pad.l + ((v + 2.5) / 5) * iw; const Y = (v) => pad.t + ((2.5 - v) / 5) * ih;
  const pts = layoutPoints(data.sites);
  const { x, y } = data.axes;
  return (
    <Box ref={ref} sx={{ width: '100%' }}>
      <svg width={W} height={H} role="img" aria-label={`定位矩陣：橫軸${x.label}（${x.low}到${x.high}），縱軸${y.label}（${y.low}到${y.high}）`} data-testid="ca-pos-matrix" style={{ display: 'block', overflow: 'visible' }}>
        <rect x={pad.l} y={pad.t} width={iw} height={ih} rx="8" fill="#f9fafb" />
        <line x1={X(0)} x2={X(0)} y1={pad.t} y2={pad.t + ih} stroke="#d1d5db" strokeDasharray="4 4" />
        <line x1={pad.l} x2={pad.l + iw} y1={Y(0)} y2={Y(0)} stroke="#d1d5db" strokeDasharray="4 4" />
        {/* 縱軸兩端（上＝高端、下＝低端）、橫軸兩端（左＝低端、右＝高端） */}
        <text x={pad.l} y={pad.t - 10} fontSize="11.5" fill="#4b5563">↑ {y.high}</text>
        <text x={pad.l} y={pad.t + ih + 16} fontSize="11.5" fill="#4b5563">↓ {y.low}</text>
        <text x={pad.l} y={H - 6} fontSize="11.5" fill="#4b5563">← {x.low}</text>
        <text x={pad.l + iw} y={H - 6} fontSize="11.5" fill="#4b5563" textAnchor="end">{x.high} →</text>
        <text x={pad.l + iw} y={pad.t - 10} fontSize="11.5" fill="#6b7280" textAnchor="end">橫軸 {x.label}・縱軸 {y.label}</text>
        {pts.map((s) => {
          const cx = X(s.position.x + s.dx); const cy = Y(s.position.y); const t = tones[s.siteId];
          const textW = [...s.name].reduce((n, ch) => n + (/[\u0000-\u00ff]/.test(ch) ? 7.5 : 13), 0); // 名稱寬度估計：中文 13、英數 7.5
          const right = cx + 14 + textW <= W - 4 || cx - 14 - textW < 0;
          return (
            <g key={s.siteId} data-testid="ca-pos-point">
              <title>{`${s.position.weak ? '（依據較少）' : ''}${s.name}：${x.label}${s.position.x > 0 ? `偏${x.high}` : s.position.x < 0 ? `偏${x.low}` : '居中'}、${y.label}${s.position.y > 0 ? `偏${y.high}` : s.position.y < 0 ? `偏${y.low}` : '居中'}`}</title>
              {s.isOwn && <circle cx={cx} cy={cy} r="17" fill={t.fg} fillOpacity="0.12" />}
              {/* 依據較少：空心點（不只靠顏色，形狀也不同） */}
              {s.position.weak
                ? <circle cx={cx} cy={cy} r={s.isOwn ? 7 : 6} fill="#fff" stroke={t.fg} strokeWidth="2" strokeDasharray="3 2" data-testid="ca-pos-weak" />
                : <circle cx={cx} cy={cy} r={s.isOwn ? 8 : 7} fill={t.fg} stroke="#fff" strokeWidth="2" />}
              <text x={right ? cx + 14 : cx - 14} y={cy + 4.5} fontSize="13" fontWeight="700" fill={t.fg} textAnchor={right ? 'start' : 'end'}>{s.name}</text>
            </g>
          );
        })}
      </svg>
    </Box>
  );
}

function FieldValue({ f }) {
  if (!f || f.basis === 'insufficient' || !f.text) return <Typography fontSize={13.5} color="text.disabled">資料不足</Typography>;
  return (
    <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap">
      <Typography fontSize={13.5} color="text.primary" lineHeight={1.6}>{f.text}</Typography>
      {f.basis === 'inference' && <Tag tone="ai" label="推論" title="AI 依資料歸納，不是網站或評論直接寫明" />}
      {f.promo && <Tag tone="caution" label="業者宣傳" title="只依廣告或品牌自己的宣傳內容" />}
      {f.declared && <Tag tone="brand" label="我方設定" title="依專案設定中填寫的產品定位或目標客群" />}
    </Stack>
  );
}

function Sources({ site, pages, sites }) {
  const { chips, dialog } = useEvidence(pages, sites);
  const all = FIELD_LABELS.map(([k, l]) => [l, site.fields?.[k]]).filter(([, f]) => f?.evidence?.length);
  return (
    <Stack gap={1.25} data-testid="ca-pos-sources">
      {site.fields?.appeal && (
        <Box><Typography fontSize={12.5} color="text.secondary">品牌訴求</Typography><FieldValue f={site.fields.appeal} /></Box>
      )}
      {site.prices?.sufficient && (
        <Box data-testid="ca-pos-price">
          <Typography fontSize={12.5} color="text.secondary">擷取頁面中的價格（程式統計，{site.prices.count} 筆）</Typography>
          <Typography fontSize={13.5} sx={{ fontVariantNumeric: 'tabular-nums' }}>中位數 {fmtNT(site.prices.median)}・中間一半 {fmtNT(site.prices.p25)}～{fmtNT(site.prices.p75)}</Typography>
          <Typography fontSize={12.5} color="text.secondary">各網站擷取到的頁面與地區不同，僅供參考，不宜直接比價。</Typography>
        </Box>
      )}
      {site.promos?.counts && Object.keys(site.promos.counts).length > 0 && (
        <Box data-testid="ca-pos-promo">
          <Typography fontSize={12.5} color="text.secondary">頁面中的促銷（程式統計）</Typography>
          <Typography fontSize={13.5}>{Object.entries(site.promos.counts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${PROMO_LABEL[k] || k} ${n} 頁`).join('・')}</Typography>
          {Object.keys(site.promos.examples || {}).length > 0 && <Typography fontSize={12.5} color="text.secondary">例：{Object.values(site.promos.examples).slice(0, 2).map((e) => `「${e.text}」`).join('、')}</Typography>}
        </Box>
      )}
      {all.map(([label, f]) => {
        const pg = f.evidence.filter((e) => e.type === 'page');
        const links = f.evidence.filter((e) => e.type === 'voc');
        const other = [...new Set(f.evidence.filter((e) => ['setting', 'research', 'price'].includes(e.type)).map((e) => (e.type === 'setting' ? '專案設定' : e.type === 'price' ? '價格統計' : '網站架構分析')))];
        return (
          <Box key={label}>
            <Typography fontSize={12.5} color="text.secondary" mb={0.25}>{label}的依據</Typography>
            {pg.length > 0 && chips(pg)}
            {links.map((e, i) => (
              <Box key={i} mt={0.25}><Link href={e.url} target="_blank" rel="noopener noreferrer" underline="hover" sx={{ fontSize: 12.5 }}>{e.domain || '來源'}</Link><Typography component="span" fontSize={12.5} color="text.secondary">（{SRC[e.sourceType] || '網路'}）{e.point}</Typography></Box>
            ))}
            {other.length > 0 && <Typography fontSize={12.5} color="text.secondary" mt={0.25}>{other.join('、')}</Typography>}
          </Box>
        );
      })}
      {!all.length && <Typography fontSize={12.5} color="text.secondary">沒有可引用的依據。</Typography>}
      {dialog}
    </Stack>
  );
}

function SiteCard({ site, tone, pages, sites, compact }) {
  const [open, setOpen] = useState(false);
  const rows = FIELD_LABELS.slice(0, compact ? MOBILE_FIELDS : MAIN_FIELDS);
  const hidden = compact ? FIELD_LABELS.slice(MOBILE_FIELDS, MAIN_FIELDS) : [];
  return (
    <Card data-testid="ca-pos-card" sx={{ display: 'flex', flexDirection: 'column', ...(site.isOwn ? { borderColor: 'primary.main' } : {}) }}>
      <Stack direction="row" alignItems="center" gap={0.75} mb={1.25} minWidth={0}>
        <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: tone.fg, flex: 'none' }} />
        <Typography fontSize={15} fontWeight={700} noWrap title={site.name}>{site.name}</Typography>
        {site.isOwn && <Tag tone="brand" label="我方" />}
      </Stack>
      <Stack gap={1} flex={1}>
        {rows.map(([k, l]) => (
          <Box key={k}><Typography fontSize={12.5} color="text.secondary">{l}</Typography><FieldValue f={site.fields?.[k]} /></Box>
        ))}
        {open && hidden.map(([k, l]) => (
          <Box key={k}><Typography fontSize={12.5} color="text.secondary">{l}</Typography><FieldValue f={site.fields?.[k]} /></Box>
        ))}
      </Stack>
      <Button size="small" onClick={() => setOpen((v) => !v)} aria-expanded={open} endIcon={<ExpandMore sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />}
        sx={{ mt: 1, alignSelf: 'flex-start', px: 0.5, fontSize: 12.5 }}>依據與來源</Button>
      {open && <Box sx={{ mt: 0.5, pt: 1, borderTop: '1px solid', borderColor: 'divider' }}><Sources site={site} pages={pages} sites={sites} /></Box>}
    </Card>
  );
}

export default function PositioningSection({ data, pages, sites, market = false }) {
  const { isMobile } = useDevice();
  if (!data) return <Card data-testid="ca-pos-empty"><Typography fontSize={15} fontWeight={700} mb={0.5}>品牌與產品定位</Typography><Typography fontSize={13.5} color="text.secondary">完成 AI 分析後顯示（會整合網站架構、市場口碑與專案設定）。</Typography></Card>;
  if (data.insufficient) return <Card data-testid="ca-pos-empty"><Typography fontSize={15} fontWeight={700} mb={0.5}>品牌與產品定位</Typography><Typography fontSize={13.5} color="text.secondary">資料不足：{data.reason}</Typography></Card>;
  const tones = siteTone(data.sites || []);
  const notPlaced = (data.sites || []).filter((s) => !s.position);
  const own = (data.sites || []).find((s) => s.isOwn);
  const ordered = [...(data.sites || [])].sort((a, b) => (b.isOwn ? 1 : 0) - (a.isOwn ? 1 : 0));
  return (
    <Stack gap={1.5} data-testid="ca-positioning">
      <Card>
        <Typography fontSize={15} fontWeight={700}>品牌與產品定位</Typography>
        {data.summary && <Typography fontSize={13.5} lineHeight={1.7} mt={0.5} data-testid="ca-pos-summary">{data.summary}</Typography>}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1.25fr) minmax(0, 1fr)' }, gap: { xs: 1.5, md: 3 }, mt: 1.5, alignItems: 'start' }}>
          <Box minWidth={0}>
            <Matrix data={data} tones={tones} />
            {data.sites?.some((s) => s.position?.weak) && <Typography fontSize={12.5} color="text.secondary" mt={0.75} data-testid="ca-pos-weak-note">空心點：依據較少（{data.sites.filter((s) => s.position?.weak).map((s) => s.name).join('、')}），位置僅供參考</Typography>}
            {notPlaced.length > 0 && <Typography fontSize={12.5} color="text.secondary" mt={0.75} data-testid="ca-pos-unplaced">未放入矩陣：{notPlaced.map((s) => `${s.name}（${s.reason || '定位依據不足'}）`).join('、')}</Typography>}
          </Box>
          <Stack gap={1.5} minWidth={0}>
            <Box data-testid="ca-pos-opps">
              <Typography fontSize={14.5} fontWeight={700} mb={0.5}>差異化機會</Typography>
              {data.opportunities?.length ? data.opportunities.map((o, i) => (
                <Stack key={i} direction="row" gap={0.75} alignItems="baseline" mt={i ? 0.75 : 0}>
                  <Tag tone={o.kind === 'mismatch' ? 'caution' : 'info'} label={KIND[o.kind] || '機會'} />
                  <Typography fontSize={13.5} lineHeight={1.7}>{o.text}</Typography>
                </Stack>
              )) : <Typography fontSize={13.5} color="text.secondary">沒有足夠依據提出差異化機會。</Typography>}
            </Box>
            {!market && own && (data.guide?.fit?.length > 0 || data.guide?.avoid?.length > 0) && (
              <Box data-testid="ca-pos-guide">
                <Typography fontSize={14.5} fontWeight={700} mb={0.5}>定位原則</Typography>
                {data.guide.fit?.length > 0 && <Stack direction="row" gap={0.75} alignItems="baseline"><Tag tone="positive" label="建議強化" /><Typography fontSize={13.5} lineHeight={1.7}>{data.guide.fit.join('、')}</Typography></Stack>}
                {data.guide.avoid?.length > 0 && <Stack direction="row" gap={0.75} alignItems="baseline" mt={0.5}><Tag tone="neutral" label="不符定位" /><Typography fontSize={13.5} lineHeight={1.7}>避免{data.guide.avoid.join('、')}</Typography></Stack>}
              </Box>
            )}
          </Stack>
        </Box>
      </Card>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', lg: `repeat(${Math.min(ordered.length, 4)}, minmax(0, 1fr))` }, gap: 1.5, alignItems: 'start' }}>
        {ordered.map((s) => <Fragment key={s.siteId}><SiteCard site={s} tone={tones[s.siteId]} pages={pages} sites={sites} compact={isMobile} /></Fragment>)}
      </Box>
      <Typography fontSize={12.5} color="text.secondary">
        資料來源：網站頁面{data.sources?.voc ? `、網路評論（${String(data.sources.voc.fetchedAt).slice(0, 10).replace(/-/g, '/')}）` : ''}{own ? '、專案設定' : ''}。「推論」為 AI 依資料歸納。
      </Typography>
    </Stack>
  );
}

// 報告版（報告頁、列印）：靜態呈現，不需展開。矩陣＋差異化機會＋定位原則＋各網站比較表；推論與資料不足照樣標示
export function PositioningReport({ data, title, market = false }) {
  const tones = siteTone(data.sites || []);
  const ordered = [...(data.sites || [])].sort((a, b) => (b.isOwn ? 1 : 0) - (a.isOwn ? 1 : 0));
  const notPlaced = ordered.filter((s) => !s.position);
  const weak = ordered.filter((s) => s.position?.weak);
  return (
    <Section title={title}>
      <Box sx={{ p: 2 }} data-testid="ca-report-positioning">
        {data.summary && <Typography fontSize={14.5} lineHeight={1.7}>{data.summary}</Typography>}
        <Box sx={{ maxWidth: 560, mt: 1.5, breakInside: 'avoid' }}><Matrix data={data} tones={tones} /></Box>
        {weak.length > 0 && <Typography fontSize={12.5} color="text.secondary" mt={0.5}>空心點：依據較少（{weak.map((s) => s.name).join('、')}），位置僅供參考</Typography>}
        {notPlaced.length > 0 && <Typography fontSize={12.5} color="text.secondary" mt={0.5}>未放入矩陣：{notPlaced.map((s) => `${s.name}（${s.reason || '定位依據不足'}）`).join('、')}</Typography>}
        {data.opportunities?.length > 0 && (<>
          <Typography fontSize={15} fontWeight={700} mt={2} mb={0.5}>差異化機會</Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>{data.opportunities.map((o, i) => <li key={i}><Typography fontSize={14} lineHeight={1.7}><b>{KIND[o.kind] || '機會'}：</b>{o.text}</Typography></li>)}</Box>
        </>)}
        {!market && (data.guide?.fit?.length > 0 || data.guide?.avoid?.length > 0) && (<>
          <Typography fontSize={15} fontWeight={700} mt={2} mb={0.5}>定位原則</Typography>
          {data.guide.fit?.length > 0 && <Typography fontSize={14} lineHeight={1.7}><b>建議強化：</b>{data.guide.fit.join('、')}</Typography>}
          {data.guide.avoid?.length > 0 && <Typography fontSize={14} lineHeight={1.7}><b>不符定位：</b>避免{data.guide.avoid.join('、')}</Typography>}
        </>)}
        <TableContainer sx={{ mt: 2 }}>
          <Table size="small" aria-label="各網站品牌與產品定位">
            <TableHead><TableRow><TableCell sx={{ width: 110 }}>項目</TableCell>{ordered.map((s) => <TableCell key={s.siteId}>{s.name}{s.isOwn && !s.name.includes('我方') ? '（我方）' : ''}</TableCell>)}</TableRow></TableHead>
            <TableBody>
              {FIELD_LABELS.map(([k, l]) => (
                <TableRow key={k}><TableCell>{l}</TableCell>{ordered.map((s) => <TableCell key={s.siteId} sx={{ color: fieldText(s.fields?.[k]) === '資料不足' ? 'text.disabled' : 'inherit' }}>{fieldText(s.fields?.[k])}</TableCell>)}</TableRow>
              ))}
              {ordered.some((s) => s.prices?.sufficient) && (
                <TableRow><TableCell>價格中位數</TableCell>{ordered.map((s) => <TableCell key={s.siteId} sx={{ fontVariantNumeric: 'tabular-nums' }}>{s.prices?.sufficient ? `${fmtNT(s.prices.median)}（${s.prices.count} 筆）` : '—'}</TableCell>)}</TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
        <Typography fontSize={12.5} color="text.secondary" mt={1}>資料來源：網站頁面{data.sources?.voc ? `、網路評論（${String(data.sources.voc.fetchedAt).slice(0, 10).replace(/-/g, '/')}）` : ''}{ordered.some((s) => s.isOwn) ? '、專案設定' : ''}。「推論」為 AI 依資料歸納；起價為擷取頁面的程式統計，各站頁面不同，不宜直接比價。</Typography>
      </Box>
    </Section>
  );
}
