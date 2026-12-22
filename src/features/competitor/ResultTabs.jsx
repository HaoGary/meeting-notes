// 詳細分析：功能與流程；以及「分析結果」頁共用的元件（依據、分數、判定標籤）
// 每一條發現都附依據（頁面＋裝置），點擊可查看對應截圖
import { useMemo, useState } from 'react';
import {
  Alert, Box, Chip, Popover, Stack, Tooltip, Typography,
} from '@mui/material';
import CheckCircle from '@mui/icons-material/CheckCircle';
import RemoveCircleOutline from '@mui/icons-material/RemoveCircleOutline';
import HighlightOff from '@mui/icons-material/HighlightOff';
import ImageSearchOutlined from '@mui/icons-material/ImageSearchOutlined';
import HelpOutline from '@mui/icons-material/HelpOutline';
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded';
import { SEVERITY, UNVERIFIED_RE, cleanUnverified, shortPath } from './constants';
import { SitePicker } from './SitesTab';
import { Section } from './OverviewTab';
import FlowDiagram from './LazyFlowDiagram';
import { SHOT_UNAVAILABLE, ShotDialog } from './Screenshot';
import { IS_SUPABASE } from '../../services/config';
import { useDoc } from './doc';


// 分析結果引用、但目前已不存在的依據頁面（分析後重新擷取，頁面被取代或移除）
// 回傳 { total, missing }：引用的頁面數（不重複）與找不到的頁面數；pages 尚未載入時回傳 null
export function staleEvidence(results, pages) {
  if (!pages || !results) return null;
  const ids = new Set(pages.map((x) => x.id));
  const used = new Set();
  const walk = (v) => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) {
      if (/^(evidence|ownEvidence|compEvidence)$/.test(k) && Array.isArray(x)) {
        for (const e of x) { const id = e?.pageId || (typeof e === 'string' ? e : null); if (id) used.add(id); }
      } else walk(x);
    }
  };
  walk(results);
  return { total: used.size, missing: [...used].filter((id) => !ids.has(id)).length };
}

export function useEvidence(pages, sites) {
  const doc = useDoc(); // 報告（文件式排版）：截圖縮圖放大，充分利用內容寬度
  const siteName = (id) => sites?.find((x) => x.id === id)?.name;
  const byId = useMemo(() => Object.fromEntries((pages || []).map((x) => [x.id, x])), [pages]);
  const [open, setOpen] = useState(null);
  const [broken, setBroken] = useState({}); // 縮圖載入失敗的網址（例如網址過期）
  const chips = (list = []) => (
    <Stack direction="row" gap={0.5} flexWrap="wrap">
      {list.map((ev, i) => {
        const pg = byId[ev.pageId || ev];
        // 依據頁面已不存在（分析後重新擷取，頁面被取代）：標示「依據已更新」，不讓人點了才發現沒有截圖
        if (!pg) return pages ? (
          <Tooltip key={i} title="頁面已重新擷取，重新分析後會更新">
            <Chip size="small" variant="outlined" label="依據已更新" data-testid="ca-stale-chip" sx={{ height: 22, fontSize: 11.5, color: 'text.disabled', borderStyle: 'dashed' }} />
          </Tooltip>
        ) : null;
        return (
          <Tooltip key={i} title={<span>{pg.title && <>{pg.title}<br /></>}{pg.url || pg.path}</span>}>
            <Chip size="small" icon={<ImageSearchOutlined sx={{ fontSize: '15px !important' }} />} variant="outlined" onClick={() => setOpen({ page: pg, device: ev.device || 'desktop' })}
              aria-label={`查看依據截圖：${sites ? `${siteName(pg.siteId) || ''} ` : ''}${pg.title || pg.path}${ev.device ? ` ${ev.device === 'mobile' ? 'Mobile' : 'Desktop'}` : ''}`}
              label={`${sites ? `${siteName(pg.siteId) || ''}・` : ''}${shortPath(pg.path)}${ev.device ? `・${ev.device === 'mobile' ? 'Mobile' : 'Desktop'}` : ''}`} sx={{ height: 22, fontSize: 11.5, fontFamily: 'ui-monospace, monospace', maxWidth: '100%' }} />
          </Tooltip>
        );
      })}
    </Stack>
  );
  // 依據縮圖（改善建議用）：第一張有截圖的依據頁；點擊放大
  const thumb = (list = [], label) => {
    const ev = list.find((e) => byId[e.pageId]?.shots?.length) || list.find((e) => byId[e.pageId]) || list[0];
    const pg = ev && byId[ev.pageId];
    const device = ev?.device && pg?.shots?.includes(ev.device) ? ev.device : pg?.shots?.[0] || 'desktop';
    const url = pg?.shotUrls?.[device];
    return (
      <Box component="figure" sx={{ m: 0, minWidth: 0, ...(doc ? { flex: '1 1 0', maxWidth: 440 } : { width: { xs: 'auto', sm: 220 }, flex: { xs: '1 1 0', sm: 'none' }, maxWidth: 220 }) }}>
        <Box component={pg ? 'button' : 'div'} type={pg ? 'button' : undefined} onClick={pg ? () => setOpen({ page: pg, device }) : undefined} aria-label={pg ? `放大截圖：${label}・${pg.title || pg.path}` : undefined}
          sx={{ all: 'unset', boxSizing: 'border-box', display: 'block', width: '100%', aspectRatio: '16 / 10', border: 1, borderColor: 'divider', borderRadius: 1, overflow: 'hidden', bgcolor: '#f3f4f6', cursor: pg ? 'zoom-in' : 'default', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
          {url && broken[url] !== true ? <Box component="img" src={url} alt="" loading="lazy" onError={() => setBroken((b) => ({ ...b, [url]: true }))} sx={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top', display: 'block' }} />
            : <Stack alignItems="center" justifyContent="center" sx={{ height: '100%', color: 'text.disabled', fontSize: 12, px: 1, textAlign: 'center' }}>{pg ? (IS_SUPABASE ? SHOT_UNAVAILABLE : '模擬截圖（預覽模式）') : ev && pages ? '依據已更新，請重新分析' : '沒有截圖'}</Stack>}
        </Box>
        <Typography component="figcaption" fontSize={11.5} color="text.secondary" mt={0.4} noWrap title={pg?.url}>{label}{pg ? `・${siteName(pg.siteId) || ''} ${shortPath(pg.path)}` : ''}</Typography>
      </Box>
    );
  };
  const dialog = <ShotDialog key={open?.page.id + open?.device} page={open?.page} device={open?.device} onClose={() => setOpen(null)} />;
  // 開啟依據截圖（報告的來源連結用）；頁面已不存在時回傳 false
  const show = (ev) => { const pg = byId[ev?.pageId]; if (!pg) return false; setOpen({ page: pg, device: ev.device && pg.shots?.includes(ev.device) ? ev.device : pg.shots?.[0] || 'desktop' }); return true; };
  const hasPage = (id) => !!byId[id];
  return { chips, thumb, dialog, show, hasPage };
}

export const Sev = ({ s }) => { const v = SEVERITY[s] || SEVERITY.low; return <Chip size="small" label={`影響${v.label}`} sx={{ height: 20, fontSize: 11, fontWeight: 600, color: v.color, bgcolor: v.bg }} />; };
// 項目可以是文字，或 { text, evidence }（正式分析結果）；有 chips 時顯示依據
const Bullets = ({ items = [], color, chips }) => (
  <Box component="ul" sx={{ m: 0, pl: 2.25, '& li': { fontSize: 13.5, mb: 0.5, color } }}>
    {items.map((t, i) => (
      <li key={i}>{typeof t === 'string' ? t : t.text}{chips && t?.evidence?.length > 0 && <Box mt={0.4}>{chips(t.evidence)}</Box>}</li>
    ))}
  </Box>
);

// 資料不足、無法判斷的項目（AI 不自行推測，明確列出）
export const DataGaps = ({ items, title = '資料不足／無法判斷' }) => (items?.length ? (
  <Section title={title}><Box sx={{ px: 2, py: 1.5 }}><Bullets items={items} color="text.secondary" /></Box></Section>
) : null);

// 單一網站的結果資料不足時
const Insufficient = ({ site, d }) => <Alert severity="warning" sx={{ fontSize: 13 }}>{site.name}資料不足：{d.reason}</Alert>;

const CONF = { high: '高', medium: '中', low: '低' };
// 分數的理由與依據（UI/UX：scoreDetails[key]；響應式：scoreDetail）
export const scoreDetailOf = (results, siteId, key) => (key === 'rwd' ? results.rwd?.[siteId]?.scoreDetail : results.uiux?.[siteId]?.scoreDetails?.[key]) || null;
export const scoreTip = (n, det) => [n == null ? (det?.note || '資料不足，無法評分') : null, det?.confidence ? `信心度：${CONF[det.confidence] || det.confidence}` : null, det?.reason || null].filter(Boolean).join('\n');

function usePickSite(project, data) {
  const sites = project.sites.filter((s) => data?.[s.id]);
  const [id, setId] = useState(sites[0]?.id);
  const site = sites.find((s) => s.id === id) || sites[0];
  return { sites, site, setId, d: site ? data[site.id] : null };
}

// ── 功能與流程 ──
export const VAL = {
  yes: { icon: CheckCircle, color: '#059669', label: '有' },
  partial: { icon: RemoveCircleOutline, color: '#d97706', label: '部分' },
  not_found: { icon: HighlightOff, color: '#d1d5db', label: '未觀察到' }, // 擷取的頁面中沒有看到，不代表網站沒有
  no: { icon: HighlightOff, color: '#d1d5db', label: '沒有' },
  none: { icon: HelpOutline, color: '#e5e7eb', label: '無分析' },
  unverified: { icon: HelpOutline, color: '#9ca3af', label: '未驗證' },
};
export const ValIcon = ({ v, title }) => { const x = VAL[v] || VAL.none; const I = x.icon; return <Tooltip title={title || x.label}><I sx={{ fontSize: 20, color: x.color }} aria-label={x.label} /></Tooltip>; };

// 畫面不顯示「未驗證／無法確認」類內容：卡關點只列實際看到的阻礙；資料不足說明不顯示
const visibleFrictions = (fl) => (fl.frictions || []).filter((t) => !UNVERIFIED_RE.test(t)).map((t) => cleanUnverified(t, 200));

export function FunctionTab({ project, results, pages }) {
  const { sites, site, setId, d } = usePickSite(project, results.function);
  const ev = useEvidence(pages);
  const pagesById = useMemo(() => Object.fromEntries((pages || []).map((x) => [x.id, x])), [pages]);
  if (!d) return null;
  if (d.insufficient) return <Stack gap={1.5}><SitePicker sites={sites} value={site.id} onChange={setId} /><Insufficient site={site} d={d} /></Stack>;
  const groups = [...new Set(d.features.map((f) => f.category))];
  return (
    <Stack gap={1.5}>
      <SitePicker sites={sites} value={site.id} onChange={setId} />
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '320px minmax(0, 1fr)' }, gap: 1.5, alignItems: 'start' }}>
        <Section title="功能清單">
          {groups.map((g) => (
            <Box key={g} sx={{ px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
              <Typography fontSize={12} color="text.disabled" fontWeight={600} mb={0.5}>{g}</Typography>
              {d.features.filter((f) => f.category === g).map((f) => (
                <Stack key={f.name} direction="row" alignItems="center" gap={1} py={0.4}><ValIcon v={f.value} title={f.detail ? `${VAL[f.value]?.label || ''}：${f.detail}` : undefined} /><Typography fontSize={13.5} color={['no', 'not_found'].includes(f.value) ? 'text.disabled' : 'text.primary'}>{f.name}</Typography></Stack>
              ))}
            </Box>
          ))}
        </Section>
        <Stack gap={1.5}>
          {d.summary && <Section title="摘要"><Typography fontSize={14} lineHeight={1.8} p={2}>{d.summary}</Typography></Section>}
          <Section title="操作流程">
            {!d.flows.length && <Typography fontSize={13} color="text.disabled" p={2}>擷取的頁面不足以還原操作流程。</Typography>}
            {d.flows.map((fl, i) => (
              <Box key={`${fl.name}-${i}`} sx={{ p: 2, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                <FlowDiagram flow={fl} pagesById={pagesById} chips={ev.chips} />
                {visibleFrictions(fl).length > 0 && (
                  <Stack gap={1} sx={{ mt: 1.5, px: 1.75, py: 1.5, bgcolor: '#fff7ed', borderRadius: 2 }}>
                    <Typography fontSize={13} fontWeight={700} color="#9a3412">卡關點</Typography>
                    {visibleFrictions(fl).map((t, k) => (
                      <Stack key={k} direction="row" gap={1} alignItems="flex-start">
                        <WarningAmberRounded sx={{ fontSize: 16, color: '#d97706', mt: '2px', flex: 'none' }} />
                        <Typography fontSize={13} lineHeight={1.6}>{t}</Typography>
                      </Stack>
                    ))}
                  </Stack>
                )}
              </Box>
            ))}
          </Section>
        </Stack>
      </Box>
      {ev.dialog}
    </Stack>
  );
}

// ── 共用：領先／相近／較弱標籤、依據按鈕（依據收在「依據 n」裡，點開才顯示） ──
export const VERDICT = {
  lead: { label: '領先', mark: '▲', color: '#047857', bg: '#ecfdf5' },
  par: { label: '相近', mark: '●', color: '#4b5563', bg: '#f3f4f6' },
  lag: { label: '較弱', mark: '▼', color: '#b91c1c', bg: '#fef2f2' },
  unknown: { label: '資料不足', mark: '？', color: '#9ca3af', bg: '#f9fafb' },
};
export const VerdictBadge = ({ v }) => { const x = VERDICT[v] || VERDICT.unknown; return <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.4, px: 0.75, height: 20, borderRadius: 1, fontSize: 11.5, fontWeight: 700, color: x.color, bgcolor: x.bg, whiteSpace: 'nowrap' }}><span aria-hidden>{x.mark}</span>{x.label}</Box>; };

export function EvidenceButton({ list, chips }) {
  const [anchor, setAnchor] = useState(null);
  if (!list?.length) return null;
  return (
    <>
      <Box component="button" type="button" onClick={(e) => setAnchor(e.currentTarget)} aria-label={`查看依據（${list.length} 個）`}
        sx={{ border: 0, bgcolor: 'transparent', p: 0, mt: 0.5, cursor: 'pointer', color: 'primary.main', fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 0.4, '&:hover': { textDecoration: 'underline' } }}>
        <ImageSearchOutlined sx={{ fontSize: 14 }} />依據 {list.length}
      </Box>
      <Popover open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        <Box sx={{ p: 1.5, maxWidth: 420 }}><Typography fontSize={12} color="text.secondary" mb={0.75}>點選查看截圖</Typography>{chips(list)}</Box>
      </Popover>
    </>
  );
}
