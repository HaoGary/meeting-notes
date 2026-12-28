// 價格（Worker 程式統計＋Serper 來源驗證，ca_results agent = 'pricing'）：畫面只格式化，不推測
// - 價格區間圖（市場數據 › 品牌定位）：每個品牌一列，圓點＝中位數、粗線＝中間一半、細線＝最低到最高；至少 2 個品牌有資料才顯示
// - 同規格比價（分析結果）：同名稱、同規格、同通路且至少 2 個品牌才比較；最多 3 組
// - 價格異動（威脅預警）：與上次分析相比變動 10% 以上
import { Box, Link, Stack, Typography } from '@mui/material';
import { Card, Tag, TONE, useChartWidth } from './ui';
import { fmtNT, siteTone } from './PositioningSection';

const CHANNEL = { official: '官網', official_order: '官方線上點餐', shopping: 'Google Shopping' };
const toneOf = (sites) => siteTone((sites || []).map((s) => ({ siteId: s.id, isOwn: !!s.isOwn })));
const nameOf = (sites, id) => (sites || []).find((s) => s.id === id)?.name || '—';
const textW = (t) => [...String(t)].reduce((n, ch) => n + (/[\u0000-\u00ff]/.test(ch) ? 7 : 12.5), 0);

/** 價格區間：至少 2 個品牌有足夠價格才回傳資料列 */
export function rangeRows(pricing, sites) {
  const rows = (sites || []).map((s) => ({ site: s, st: pricing?.sites?.[s.id]?.stats })).filter((r) => r.st?.sufficient);
  return rows.length >= 2 ? rows : [];
}
/** 價格來源說明：官網頁面、已驗證、待確認 */
export function sourceSummary(pricing) {
  const all = Object.values(pricing?.sites || {});
  const verified = all.reduce((n, x) => n + (x.items || []).filter((i) => i.status !== 'manual').length, 0);
  const manual = all.reduce((n, x) => n + (x.items || []).filter((i) => i.status === 'manual').length, 0);
  const pending = all.reduce((n, x) => n + (x.sources || []).filter((s) => s.status === 'unverified').length, 0);
  return { verified, manual, pending };
}

/** 沒有足夠價格的品牌（截圖比較對象除外）與原因 */
export function missingSites(pricing, sites) {
  return (sites || []).filter((s) => pricing?.sites?.[s.id] && !pricing.sites[s.id].stats?.sufficient)
    .map((s) => { const x = pricing.sites[s.id]; return { name: s.name, reason: x.skipped ? '官網擋自動讀取' : (x.sources || []).some((y) => y.status === 'unverified') ? '來源頁無法讀取' : '' }; });
}

export function PriceRangeChart({ pricing, sites }) {
  const [ref, w] = useChartWidth(560);
  const rows = rangeRows(pricing, sites);
  if (!rows.length) return null;
  const tones = toneOf(sites);
  const lo = Math.min(...rows.map((r) => r.st.min)); const hi = Math.max(...rows.map((r) => r.st.max));
  const log = hi / Math.max(lo, 1) > 20; // 價格差距大（例如一日遊到長線團）時用對數刻度
  const W = Math.min(w, 760);
  const compact = W < 480; // 手機：名稱與中位數在上一行，區間線用滿寬度
  const labelW = compact ? 0 : Math.min(140, Math.max(...rows.map((r) => textW(r.site.name))) + 12);
  const valueW = compact ? 0 : 92; const rowH = compact ? 46 : 34; const pad = { t: 8, b: 26 }; const side = compact ? 8 : 0;
  const iw = Math.max(80, W - labelW - valueW - side * 2);
  const H = pad.t + rows.length * rowH + pad.b;
  const f = (v) => (log ? Math.log10(Math.max(v, 1)) : v);
  const X = (v) => side + labelW + ((f(v) - f(lo)) / Math.max(1e-9, f(hi) - f(lo))) * iw;
  const ticks = compact ? [lo, hi] : log ? [lo, Math.sqrt(lo * hi), hi] : [lo, (lo + hi) / 2, hi];
  const { verified, manual, pending } = sourceSummary(pricing);
  const missing = missingSites(pricing, sites);
  return (
    <Card data-testid="ca-price-range">
      <Typography fontSize={15} fontWeight={700}>各品牌價格區間</Typography>
      <Typography fontSize={12.5} color="text.secondary" mt={0.25}>圓點為中位數、粗線為中間一半的價格、細線為最低到最高{log ? '；價格差距大，採對數刻度' : ''}</Typography>
      <Box ref={ref} sx={{ width: '100%', mt: 1 }}>
        <svg width={W} height={H} role="img" aria-label={`各品牌價格區間：${rows.map((r) => `${r.site.name}中位數${fmtNT(r.st.median)}`).join('、')}`} style={{ display: 'block', overflow: 'visible' }}>
          {/* 手機：名稱與中位數在區間線上方、靠左右兩端，整條格線會穿過文字 → 只畫底部刻度短線 */}
          {compact && <line x1={X(lo)} x2={X(hi)} y1={H - pad.b} y2={H - pad.b} stroke="#e5e7eb" />}
          {ticks.map((t, i) => <g key={i}><line x1={X(t)} x2={X(t)} y1={compact ? H - pad.b - 4 : pad.t} y2={compact ? H - pad.b + 4 : H - pad.b} stroke={compact ? '#d1d5db' : '#e5e7eb'} /><text x={X(t)} y={H - 8} fontSize="11.5" fill="#6b7280" textAnchor={i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'}>{fmtNT(Math.round(t))}</text></g>)}
          {rows.map((r, i) => {
            const y = pad.t + i * rowH + rowH / 2 + (compact ? 8 : 0); const c = tones[r.site.id]?.fg || TONE.neutral.fg; const ty = compact ? y - 14 : y + 4;
            return (
              <g key={r.site.id} data-testid="ca-price-row">
                <title>{`${r.site.name}：中位數 ${fmtNT(r.st.median)}，中間一半 ${fmtNT(r.st.p25)}～${fmtNT(r.st.p75)}，最低 ${fmtNT(r.st.min)}、最高 ${fmtNT(r.st.max)}（${r.st.count} 筆）`}</title>
                <rect x={0} y={y - rowH / 2 - (compact ? 8 : 0)} width={W} height={rowH} fill="transparent" />
                <text x={compact ? side : 0} y={ty} fontSize="12.5" fill="#111827" fontWeight={r.site.isOwn ? 700 : 400}>{r.site.name}</text>
                <line x1={X(r.st.min)} x2={X(r.st.max)} y1={y} y2={y} stroke={c} strokeOpacity="0.35" strokeWidth="2" />
                <line x1={X(r.st.p25)} x2={Math.max(X(r.st.p75), X(r.st.p25) + 2)} y1={y} y2={y} stroke={c} strokeWidth="8" strokeLinecap="round" />
                <circle cx={X(r.st.median)} cy={y} r="5" fill="#fff" stroke={c} strokeWidth="2.5" />
                <text x={W - side} y={ty} fontSize="12.5" fill="#374151" textAnchor="end" style={{ fontVariantNumeric: 'tabular-nums' }}>{compact ? '中位數 ' : ''}{fmtNT(r.st.median)}</text>
              </g>
            );
          })}
        </svg>
      </Box>
      <Typography fontSize={12.5} color="text.secondary" mt={0.75} data-testid="ca-price-sources">
        價格來源：官網頁面{verified ? `、官方線上點餐等已驗證來源 ${verified} 筆` : ''}{manual ? `、手動輸入 ${manual} 筆` : ''}{pending ? `；${pending} 個來源待確認（無法讀取，未採用）` : ''}。{missing.length ? `未取得：${missing.map((m) => `${m.name}${m.reason ? `（${m.reason}）` : ''}`).join('、')}。` : ''}各品牌擷取到的商品不同，區間僅供參考。
      </Typography>
    </Card>
  );
}

function GroupBars({ g, sites, tones }) {
  const [ref, w] = useChartWidth(420);
  const max = Math.max(...g.prices.map((p) => p.price));
  const labelW = Math.min(120, Math.max(...g.prices.map((p) => textW(nameOf(sites, p.siteId)))) + 10);
  const W = Math.min(w, 560); const valueW = Math.max(...g.prices.map((p) => textW(`${fmtNT(p.price)}${p.manual ? '（手動）' : ''}`))) + 12; const iw = Math.max(60, W - labelW - valueW); const rowH = 26;
  return (
    <Box ref={ref} sx={{ width: '100%' }}>
      <svg width={W} height={g.prices.length * rowH} role="img" aria-label={`${g.product}${g.spec ? `（${g.spec}）` : ''}價格：${g.prices.map((p) => `${nameOf(sites, p.siteId)} ${fmtNT(p.price)}`).join('、')}`} style={{ display: 'block' }}>
        {g.prices.map((p, i) => {
          const y = i * rowH; const bw = Math.max(2, (p.price / max) * iw); const c = tones[p.siteId]?.fg || TONE.neutral.fg;
          return (
            <g key={p.siteId}>
              <title>{`${nameOf(sites, p.siteId)}：${fmtNT(p.price)}${p.conditions ? `（${p.conditions}）` : ''}`}</title>
              <text x={0} y={y + 17} fontSize="12.5" fill="#111827">{nameOf(sites, p.siteId)}</text>
              <rect x={labelW} y={y + 6} width={bw} height={14} rx="4" fill={c} fillOpacity="0.85" />
              <text x={labelW + bw + 6} y={y + 17} fontSize="12.5" fill="#374151" style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtNT(p.price)}{p.manual ? '（手動）' : ''}</text>
            </g>
          );
        })}
      </svg>
    </Box>
  );
}

export function PriceCompare({ pricing, sites }) {
  const groups = pricing?.groups || [];
  if (!groups.length) return null;
  const tones = toneOf(sites);
  return (
    <Card data-testid="ca-price-compare">
      <Typography fontSize={15} fontWeight={700}>同規格商品比價</Typography>
      <Typography fontSize={12.5} color="text.secondary" mt={0.25}>只比較名稱、規格與通路相同的商品；價格來自已驗證的官方頁面或手動輸入</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: `repeat(${Math.min(groups.length, 3)}, minmax(0, 1fr))` }, gap: 2, mt: 1.25 }}>
        {groups.map((g, i) => (
          <Box key={i} minWidth={0} data-testid="ca-price-group">
            <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap" mb={0.5}>
              <Typography fontSize={14.5} fontWeight={700}>{g.product}</Typography>
              {g.spec ? <Tag tone="info" label={g.spec} /> : <Tag tone="caution" label="規格未標示" />}
              <Typography fontSize={12.5} color="text.secondary">{CHANNEL[g.channel] || g.channel}</Typography>
            </Stack>
            <GroupBars g={g} sites={sites} tones={tones} />
          </Box>
        ))}
      </Box>
    </Card>
  );
}

export function PriceChanges({ pricing, sites }) {
  const changes = pricing?.changes || [];
  if (!changes.length) return null;
  return (
    <Card data-testid="ca-price-changes">
      <Typography fontSize={15} fontWeight={700}>價格異動</Typography>
      <Typography fontSize={12.5} color="text.secondary" mt={0.25}>與上次分析相比，同商品、同規格、同通路變動 10% 以上</Typography>
      <Stack gap={0.75} mt={1}>
        {changes.slice(0, 6).map((c, i) => (
          <Stack key={i} direction="row" gap={1} alignItems="baseline" flexWrap="wrap">
            <Tag tone={c.pct < 0 ? 'negative' : 'neutral'} label={c.pct < 0 ? '降價' : '漲價'} />
            {c.manual && <Tag tone="caution" label="手動輸入" />}
            <Typography fontSize={13.5}><b>{nameOf(sites, c.siteId)}</b> {c.product}{c.spec ? `（${c.spec}）` : ''}：{fmtNT(c.from)} → {fmtNT(c.to)}（{c.pct > 0 ? '+' : ''}{c.pct}%）</Typography>
            {c.sourceUrl && <Link href={c.sourceUrl} target="_blank" rel="noopener noreferrer" fontSize={12.5}>來源</Link>}
          </Stack>
        ))}
      </Stack>
    </Card>
  );
}
