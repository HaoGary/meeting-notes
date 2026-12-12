// 分析結果、報告的手機版（< 600px）：寬表格改成直向的「窄表格」，不需要左右滑動
// 設計規則：沿用桌機表格外觀（DOC_TABLE_SX）—— 淺灰細格線 #e2e0dc、淺灰表頭 #f4f3f1（粗體）、白底、直角、左欄粗體；
// 網站以色點＋名稱識別（顏色與桌機表頭相同 SITE_COLORS）；優點／缺點分兩欄、編號列表（與桌機相同）
import { Box, Chip, Stack, Typography } from '@mui/material';
import { VAL, ValIcon, VerdictBadge } from './ResultTabs';
import { featureValue } from './constants';

export const SITE_COLORS = ['#8b3f86', '#3a8fd4', '#2458b5', '#0f766e', '#b45309'];
const colorOf = (sites, s) => SITE_COLORS[sites.indexOf(s) % SITE_COLORS.length];
const LINE = '#e2e0dc';
const HEAD = '#f4f3f1';
const card = { border: `1px solid ${LINE}`, bgcolor: '#fff' };
const headSx = { px: 1.5, py: 1, bgcolor: HEAD, borderBottom: `1px solid ${LINE}` };
export function SiteTag({ site, sites, right }) {
  return (
    <Stack direction="row" alignItems="center" gap={0.75} sx={{ minHeight: 24 }}>
      <Box aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: colorOf(sites, site), flex: 'none' }} />
      <Typography fontSize={14} fontWeight={700} sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{site.name}</Typography>
      {site.isOwn && !site.name.includes('我方') && <Chip size="small" label="我方" color="primary" sx={{ height: 20, fontSize: 11, fontWeight: 600 }} />}
      {right}
    </Stack>
  );
}

// 編號列表（與桌機表格相同）
function Numbered({ items }) {
  if (!items?.length) return <Typography fontSize={14} color="text.disabled">—</Typography>;
  return (
    <Box component="ol" sx={{ m: 0, pl: 2.25, '& li': { fontSize: 14, lineHeight: 1.65, overflowWrap: 'anywhere' } }}>
      {items.map((t, i) => <li key={i}>{t}</li>)}
    </Box>
  );
}
const cellSx = { px: 1.5, py: 1.25, minWidth: 0 };
// 「比較面向」窄表格：表頭＝面向名稱；每個網站一列（網站名稱），下方優點｜缺點兩欄
function TopicTable({ title, sites, cellOf, testid }) {
  return (
    <Box sx={card} data-testid={testid}>
      <Box sx={headSx}><Typography fontSize={14} fontWeight={700}>{title}</Typography></Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', bgcolor: HEAD, borderBottom: `1px solid ${LINE}` }}>
        {['優點', '缺點'].map((k, i) => <Typography key={k} fontSize={13} fontWeight={600} color="text.secondary" sx={{ px: 1.5, py: 0.75, borderLeft: i ? `1px solid ${LINE}` : 0 }}>{k}</Typography>)}
      </Box>
      {sites.map((s) => {
        const x = cellOf(s);
        return (
          <Box key={s.id} sx={{ borderBottom: `1px solid ${LINE}`, '&:last-child': { borderBottom: 0 } }}>
            <Box sx={{ px: 1.5, pt: 1, pb: x.text != null || x.split ? 0.25 : 1 }}><SiteTag site={s} sites={sites} right={x.right} /></Box>
            {x.text != null
              ? <Typography fontSize={14} color={x.muted ? 'text.disabled' : 'text.primary'} sx={{ px: 1.5, pb: 1.25, pl: 3.25 }}>{x.text}</Typography>
              : x.split && (
                <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
                  <Box sx={{ ...cellSx, pt: 0.5 }}><Numbered items={x.pros} /></Box>
                  <Box sx={{ ...cellSx, pt: 0.5, borderLeft: `1px solid ${LINE}` }}><Numbered items={x.cons} /></Box>
                </Box>
              )}
          </Box>
        );
      })}
    </Box>
  );
}

// 手機對照矩陣（體驗分數、功能差異）：一列一個面向、每個網站一欄（以色點對照下方圖例）
// 欄寬固定 44px，5 個網站在 360px 寬仍放得下，不需左右滑動，也比「每個網站一列」少很多高度
function Matrix({ title, note, legend, sites, rows, empty, testid }) {
  const cols = `minmax(0, 1fr) repeat(${sites.length}, 44px)`;
  return (
    <Box sx={card} data-testid={testid}>
      <Box sx={headSx}>
        <Typography fontSize={14} fontWeight={700}>{title}{note && <Box component="span" sx={{ fontWeight: 400, ml: 0.75 }}>・{note}</Box>}</Typography>
        <Stack direction="row" columnGap={1.25} rowGap={0.25} flexWrap="wrap" mt={0.5}>
          {sites.map((s, i) => <Stack key={s.id} direction="row" alignItems="center" gap={0.5} minWidth={0}><Box aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: colorOf(sites, s), flex: 'none' }} /><Typography fontSize={12} color="text.secondary">{i + 1}. {s.name}</Typography></Stack>)}
        </Stack>
        {legend && <Box mt={0.5}>{legend}</Box>}
      </Box>
      <Box role="table" aria-label={title}>
        <Box role="row" sx={{ display: 'grid', gridTemplateColumns: cols, alignItems: 'center', px: 1.5, py: 0.6, bgcolor: HEAD, borderBottom: `1px solid ${LINE}` }}>
          <Box role="columnheader" />
          {sites.map((s, i) => (
            <Stack key={s.id} role="columnheader" aria-label={s.name} direction="row" alignItems="center" justifyContent="center" gap={0.4}>
              <Box aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: colorOf(sites, s) }} /><Typography aria-hidden fontSize={12} color="text.secondary">{i + 1}</Typography>
            </Stack>
          ))}
        </Box>
        {rows.map((r) => (
          <Box key={r.key} role="row" sx={{ display: 'grid', gridTemplateColumns: cols, alignItems: 'center', minHeight: 40, px: 1.5, py: 0.5, borderBottom: `1px solid ${LINE}`, '&:last-child': { borderBottom: 0 } }}>
            <Typography role="rowheader" fontSize={14} fontWeight={600} lineHeight={1.4} pr={1}>{r.label}</Typography>
            {r.cells.map((c, i) => <Stack key={i} role="cell" alignItems="center" justifyContent="center">{c}</Stack>)}
          </Box>
        ))}
        {!rows.length && empty && <Typography fontSize={13} color="text.disabled" sx={{ px: 1.5, py: 1.25 }}>{empty}</Typography>}
      </Box>
    </Box>
  );
}

// 第 2 節：比較面向 → 每個面向一張卡，內含各網站的判定與優缺點
export function MobileDiff({ c, sites, results, features, scoreDetailOf }) {
  const best = (scores) => Math.max(...sites.map((s) => scores[s.id] ?? -1));
  return (
    <Stack gap={1.5} data-testid="ca-mobile-diff">
      {(c.rows || []).map((r, i) => (
        <TopicTable key={i} title={r.topic} sites={sites} cellOf={(s) => {
          const cell = r.cells?.[s.id] || { verdict: 'unknown' };
          const right = <VerdictBadge v={cell.verdict} />;
          if (cell.verdict === 'unknown') return { right };
          if (!cell.pros && !cell.cons) return { right, text: cell.text || '—', muted: !cell.text };
          return { right, split: true, pros: cell.pros, cons: cell.cons };
        }} />
      ))}
      {c.dimensions?.length > 0 && (
        <Matrix title="體驗分數（0–100）" note="最高分粗體" sites={sites} testid="ca-mobile-scores"
          rows={c.dimensions.map((dm) => { const top = best(dm.scores); return { key: dm.key, label: dm.label, cells: sites.map((s) => { const n = dm.scores[s.id] ?? null; return (
            <Typography key={s.id} fontSize={14} fontWeight={n != null && n === top ? 800 : 400} color={n == null ? 'text.disabled' : 'text.primary'} sx={{ fontVariantNumeric: 'tabular-nums' }}
              title={scoreDetailOf ? scoreDetailOf(results, s.id, dm.key)?.reason : undefined} aria-label={`${s.name} ${n ?? '無分數'}`}>{n ?? '—'}</Typography>
          ); }) }; })} />
      )}
      {c.matrix?.length > 0 && (
        <Matrix title={`功能差異（核心 ${features.length} 項）`} sites={sites} testid="ca-mobile-features"
          legend={<Stack direction="row" gap={1.25} flexWrap="wrap">{['yes', 'partial', 'not_found'].map((v) => <Stack key={v} direction="row" alignItems="center" gap={0.4}><ValIcon v={v} /><Typography fontSize={12} color="text.secondary">{VAL[v].label}</Typography></Stack>)}</Stack>}
          empty="沒有核心功能的檢核結果"
          rows={features.map((m) => ({ key: m.feature, label: m.feature, cells: sites.map((s) => { const v = featureValue(m.feature, m.values[s.id], s); return <ValIcon key={s.id} v={v} title={`${s.name}：${(VAL[v] || VAL.none).label}`} />; }) }))} />
      )}
    </Stack>
  );
}

// 整體評估（與桌機表格的「整體評估」列相同）：主要優勢｜待改善
export function MobileSites({ c, sites }) {
  const txt = (arr) => (arr || []).slice(0, 3).map((x) => (typeof x === 'string' ? x : x.text));
  return (
    <TopicTable title="整體評估" sites={sites} testid="ca-mobile-sites" cellOf={(s) => {
      const ps = c.perSite?.[s.id];
      return ps ? { split: true, pros: txt(ps.strengths), cons: txt(ps.weaknesses) } : { text: '資料不足', muted: true };
    }} />
  );
}

// 重點發現（響應式等，與桌機表格的列相同）：每個面向一張窄表格，每個網站一列
export function MobileFindings({ sites, data, cited, renderItem }) {
  const labels = [...new Set(data.flatMap(({ areas }) => areas.map(([l]) => l)))];
  return (
    <Stack gap={1.5} data-testid="ca-mobile-findings">
      {labels.map((label) => (
        <Box key={label} sx={card}>
          <Box sx={headSx}><Typography fontSize={14} fontWeight={700}>{label}</Typography></Box>
          {data.map(({ s, areas }) => {
            const a = areas.find(([l]) => l === label)?.[2];
            if (!a) return null;
            const fresh = a.items.filter((x) => !cited.has(`${s.id}|${x.src}`));
            const note = a.state === 'none' ? '未分析' : a.state === 'insufficient' ? '資料不足' : !a.items.length ? '沒有明顯問題' : !fresh.length ? '重點已列於上方' : null;
            return (
              <Box key={s.id} sx={{ px: 1.5, py: 1, borderBottom: `1px solid ${LINE}`, '&:last-child': { borderBottom: 0 } }}>
                <SiteTag site={s} sites={sites} />
                <Box mt={0.5} pl={1.75}>{note ? <Typography fontSize={14} color="text.disabled">{note}</Typography> : renderItem(fresh)}</Box>
              </Box>
            );
          })}
        </Box>
      ))}
    </Stack>
  );
}
