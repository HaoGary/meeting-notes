// 「分析結果」頁、報告共用：依據（頁面＋裝置）晶片與縮圖、依據失效檢查、功能狀態與比較判定的標示
// （舊版的功能與流程分頁、判定標籤、依據按鈕等已不再顯示，已移除）
import { useMemo, useState } from 'react';
import { Box, Chip, Stack, Tooltip, Typography } from '@mui/material';
import CheckCircle from '@mui/icons-material/CheckCircle';
import RemoveCircleOutline from '@mui/icons-material/RemoveCircleOutline';
import HighlightOff from '@mui/icons-material/HighlightOff';
import ImageSearchOutlined from '@mui/icons-material/ImageSearchOutlined';
import HelpOutline from '@mui/icons-material/HelpOutline';
import { shortPath } from './constants';
import { SHOT_UNAVAILABLE, ShotDialog } from './Screenshot';
import { IS_SUPABASE } from '../../services/config';
import { useDoc } from './doc';
import { TONE } from './ui';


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
            : <Stack alignItems="center" justifyContent="center" sx={{ height: '100%', color: 'text.disabled', fontSize: 12.5, px: 1, textAlign: 'center' }}>{pg ? (IS_SUPABASE ? SHOT_UNAVAILABLE : '模擬截圖（預覽模式）') : ev && pages ? '依據已更新，請重新分析' : '沒有截圖'}</Stack>}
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


// 功能狀態：✓ 有、◐ 部分、未觀察到（擷取的頁面中沒有看到，不代表網站沒有）
export const VAL = {
  yes: { icon: CheckCircle, color: '#059669', label: '有' },
  partial: { icon: RemoveCircleOutline, color: '#d97706', label: '部分' },
  not_found: { icon: HighlightOff, color: '#d1d5db', label: '未觀察到' }, // 擷取的頁面中沒有看到，不代表網站沒有
  no: { icon: HighlightOff, color: '#d1d5db', label: '沒有' },
  none: { icon: HelpOutline, color: '#e5e7eb', label: '無分析' },
  unverified: { icon: HelpOutline, color: '#9ca3af', label: '未驗證' },
};

// 比較判定：領先／相近／較弱
export const VERDICT = {
  lead: { label: '領先', mark: '▲', color: TONE.positive.fg, bg: TONE.positive.surface },
  par: { label: '相近', mark: '●', color: TONE.neutral.fg, bg: TONE.neutral.bg },
  lag: { label: '較弱', mark: '▼', color: TONE.negative.fg, bg: TONE.negative.surface },
  unknown: { label: '資料不足', mark: '？', color: '#9ca3af', bg: TONE.neutral.surface },
};
