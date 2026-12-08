// 分析結果的手機版（< 600px）：寬表格改成直向卡片，不需要左右滑動
// 設計規則（與桌機版同一套視覺語言）：
// - 網站以左側 4px 色條＋名稱識別（顏色與桌機版表頭相同 SITE_COLORS），我方加「我方」標籤
// - 優點／缺點以文字標籤＋圖示區分（不只靠顏色）；✓ #047857、✕ #b91c1c，文字一律 text.primary（對比 ≥ 4.5:1）
// - 卡片：圓角 8px、外框 #e5e7eb、內距 12px；卡片間距 12px；可點區域高度 ≥ 44px
import { Box, Chip, Stack, Typography } from '@mui/material';
import CheckRounded from '@mui/icons-material/CheckRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import { VAL, ValIcon, VerdictBadge } from './ResultTabs';
import { featureValue } from './constants';

export const SITE_COLORS = ['#8b3f86', '#3a8fd4', '#2458b5', '#0f766e', '#b45309'];
const colorOf = (sites, s) => SITE_COLORS[sites.indexOf(s) % SITE_COLORS.length];
const card = { border: 1, borderColor: '#e5e7eb', borderRadius: 2, bgcolor: '#fff', overflow: 'hidden' };
// 分數、功能差異：每個網站一列（名稱｜值），值靠右對齊方便比較
const rowsGrid = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', columnGap: 1.5, rowGap: 0.5, alignItems: 'center' };
function SiteDot({ site, sites }) {
  return (
    <Stack direction="row" alignItems="center" gap={0.75} minWidth={0}>
      <Box aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: colorOf(sites, site), flex: 'none' }} />
      <Typography fontSize={13} color="text.secondary" noWrap>{site.name}</Typography>
    </Stack>
  );
}

export function SiteTag({ site, sites, right }) {
  return (
    <Stack direction="row" alignItems="center" gap={1} sx={{ minHeight: 28 }}>
      <Box aria-hidden sx={{ width: 4, alignSelf: 'stretch', borderRadius: 2, bgcolor: colorOf(sites, site), flex: 'none' }} />
      <Typography fontSize={14} fontWeight={700} sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{site.name}</Typography>
      {site.isOwn && !site.name.includes('我方') && <Chip size="small" label="我方" color="primary" sx={{ height: 20, fontSize: 11, fontWeight: 600 }} />}
      {right}
    </Stack>
  );
}

// 優點／缺點清單
function Marked({ items, kind }) {
  if (!items?.length) return null;
  const ok = kind === 'pro';
  const Icon = ok ? CheckRounded : CloseRounded;
  return (
    <Box component="ul" aria-label={ok ? '優點' : '缺點'} sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {items.map((t, i) => (
        <Box component="li" key={i} sx={{ position: 'relative', display: 'flex', gap: 0.75, alignItems: 'flex-start', py: 0.25 }}>
          <Icon aria-hidden sx={{ fontSize: 16, mt: 0.35, color: ok ? '#047857' : '#b91c1c', flex: 'none' }} />
          <Typography fontSize={13.5} lineHeight={1.6}><Box component="span" sx={{ position: 'absolute', left: 0, top: 0, width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}>{ok ? '優點：' : '缺點：'}</Box>{t}</Typography>
        </Box>
      ))}
    </Box>
  );
}

// 第 2 節：比較面向 → 每個面向一張卡，內含各網站的判定與優缺點
export function MobileDiff({ c, sites, results, features, hidden, allFeatures, onToggleFeatures, scoreDetailOf }) {
  const best = (scores) => Math.max(...sites.map((s) => scores[s.id] ?? -1));
  return (
    <Stack gap={1.5} data-testid="ca-mobile-diff">
      {(c.rows || []).map((r, i) => (
        <Box key={i} sx={card}>
          <Box sx={{ px: 1.5, py: 1.25, bgcolor: '#fcefee' }}>
            <Typography fontSize={15} fontWeight={700}>{r.topic}</Typography>
            {r.takeaway && <Typography fontSize={13} color="text.secondary" mt={0.25} lineHeight={1.6}>{r.takeaway}</Typography>}
          </Box>
          <Stack divider={<Box sx={{ borderTop: 1, borderColor: '#f0f1f3' }} />}>
            {sites.map((s) => {
              const cell = r.cells?.[s.id] || { verdict: 'unknown' };
              return (
                <Box key={s.id} sx={{ px: 1.5, py: 1.1 }}>
                  <SiteTag site={s} sites={sites} right={<VerdictBadge v={cell.verdict} />} />
                  {cell.verdict === 'unknown' ? null : (!cell.pros && !cell.cons)
                    ? <Typography fontSize={13.5} mt={0.5} pl={1.5}>{cell.text}</Typography>
                    : <Box mt={0.5} pl={1.5}><Marked items={cell.pros} kind="pro" /><Marked items={cell.cons} kind="con" />{!cell.pros?.length && !cell.cons?.length && <Typography fontSize={13} color="text.disabled">—</Typography>}</Box>}
                </Box>
              );
            })}
          </Stack>
        </Box>
      ))}
      {c.dimensions?.length > 0 && (
        <Box sx={card}>
          <Typography fontSize={13} fontWeight={700} color="text.secondary" sx={{ px: 1.5, py: 1, bgcolor: '#f3f4f6' }}>體驗分數（0–100）・最高分粗體</Typography>
          <Stack divider={<Box sx={{ borderTop: 1, borderColor: '#f0f1f3' }} />}>
            {c.dimensions.map((dm) => { const top = best(dm.scores); return (
              <Box key={dm.key} sx={{ px: 1.5, py: 1 }}>
                <Typography fontSize={13.5} fontWeight={600} mb={0.5}>{dm.label}</Typography>
                <Box sx={rowsGrid}>
                  {sites.flatMap((s) => { const n = dm.scores[s.id] ?? null; return [
                    <SiteDot key={`${s.id}n`} site={s} sites={sites} />,
                    <Typography key={`${s.id}v`} fontSize={14} textAlign="right" fontWeight={n != null && n === top ? 800 : 500} color={n == null ? 'text.disabled' : 'text.primary'} sx={{ fontVariantNumeric: 'tabular-nums' }} title={scoreDetailOf ? scoreDetailOf(results, s.id, dm.key)?.reason : undefined}>{n ?? '—'}</Typography>,
                  ]; })}
                </Box>
              </Box>
            ); })}
          </Stack>
        </Box>
      )}
      {c.matrix?.length > 0 && (
        <Box sx={card}>
          <Stack direction="row" alignItems="center" gap={1} sx={{ px: 1.5, py: 1, bgcolor: '#f3f4f6' }}>
            <Typography fontSize={13} fontWeight={700} color="text.secondary" flex={1}>功能差異</Typography>
            {hidden > 0 && <Box component="button" type="button" onClick={onToggleFeatures} sx={{ border: 0, bgcolor: 'transparent', p: 0, minHeight: 32, cursor: 'pointer', color: 'primary.main', fontSize: 12.5 }}>{allFeatures ? '只看有差異的' : `顯示全部（+${hidden}）`}</Box>}
          </Stack>
          <Stack divider={<Box sx={{ borderTop: 1, borderColor: '#f0f1f3' }} />}>
            {features.map((m) => (
              <Box key={m.feature} sx={{ px: 1.5, py: 1 }}>
                <Typography fontSize={13.5} fontWeight={600} mb={0.5}>{m.feature}</Typography>
                <Box sx={rowsGrid}>
                  {sites.flatMap((s) => { const v = featureValue(m.feature, m.values[s.id], s); const x = VAL[v] || VAL.none; return [
                    <SiteDot key={`${s.id}n`} site={s} sites={sites} />,
                    <Stack key={`${s.id}v`} direction="row" alignItems="center" justifyContent="flex-end" gap={0.5}><ValIcon v={v} /><Typography fontSize={13} color={['yes', 'partial'].includes(v) ? 'text.primary' : 'text.disabled'} sx={{ minWidth: 40 }}>{x.label}</Typography></Stack>,
                  ]; })}
                </Box>
              </Box>
            ))}
            {!features.length && <Typography fontSize={13} color="text.disabled" sx={{ px: 1.5, py: 1.25 }}>各網站功能檢核結果相同</Typography>}
          </Stack>
        </Box>
      )}
    </Stack>
  );
}

// 第 3 節：每個網站一張卡（主要優勢、待改善、未驗證項目）
export function MobileSites({ c, sites, unverified = {} }) {
  const txt = (arr) => (arr || []).slice(0, 3).map((x) => (typeof x === 'string' ? x : x.text));
  return (
    <Stack gap={1.5} data-testid="ca-mobile-sites">
      {sites.map((s) => {
        const ps = c.perSite?.[s.id];
        return (
          <Box key={s.id} sx={{ ...card, px: 1.5, py: 1.25 }}>
            <SiteTag site={s} sites={sites} />
            {!ps ? <Typography fontSize={13} color="text.disabled" mt={0.75} pl={1.5}>資料不足</Typography> : (
              <Stack gap={1} mt={0.75} pl={1.5}>
                <Box><Typography fontSize={12} fontWeight={700} color="#047857" mb={0.25}>主要優勢</Typography>{txt(ps.strengths).length ? <Marked items={txt(ps.strengths)} kind="pro" /> : <Typography fontSize={13} color="text.disabled">—</Typography>}</Box>
                <Box><Typography fontSize={12} fontWeight={700} color="#b91c1c" mb={0.25}>待改善</Typography>{txt(ps.weaknesses).length ? <Marked items={txt(ps.weaknesses)} kind="con" /> : <Typography fontSize={13} color="text.disabled">—</Typography>}</Box>
              </Stack>
            )}
            {unverified[s.id]?.length > 0 && (
              <Box mt={1} pl={1.5} data-testid="ca-mobile-unverified">
                <Typography fontSize={12} fontWeight={700} color="text.secondary" mb={0.25}>未驗證項目</Typography>
                <Box component="ul" sx={{ m: 0, pl: 2, '& li': { fontSize: 13, color: 'text.secondary', lineHeight: 1.6 } }}>{unverified[s.id].slice(0, 6).map((t, i) => <li key={i}>{t}</li>)}</Box>
              </Box>
            )}
          </Box>
        );
      })}
    </Stack>
  );
}

// 第 4 節：每個網站一張卡，內分面向
export function MobileFindings({ sites, data, cited, renderItem }) {
  return (
    <Stack gap={1.5} data-testid="ca-mobile-findings">
      {data.map(({ s, areas }) => (
        <Box key={s.id} sx={{ ...card, px: 1.5, py: 1.25 }}>
          <SiteTag site={s} sites={sites} />
          <Stack gap={1} mt={0.75} pl={1.5}>
            {areas.map(([label, , a]) => {
              const fresh = a.items.filter((x) => !cited.has(`${s.id}|${x.src}`));
              const note = a.state === 'none' ? '未分析' : a.state === 'insufficient' ? '資料不足' : !a.items.length ? '沒有明顯問題' : !fresh.length ? '重點已列於上方' : null;
              return (
                <Box key={label}>
                  <Typography fontSize={12} fontWeight={700} color="text.secondary" mb={0.25}>{label}</Typography>
                  {note ? <Typography fontSize={13} color="text.disabled">{note}</Typography> : renderItem(fresh)}
                </Box>
              );
            })}
          </Stack>
        </Box>
      ))}
    </Stack>
  );
}
