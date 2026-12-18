// 網站截圖：各網站擷取的頁面清單（分類、狀態、來源）＋截圖檢視
import { useEffect, useMemo, useState } from 'react';
import { Box, Button, Chip, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import ErrorOutline from '@mui/icons-material/ErrorOutline';
import { useDevice } from '../../hooks/useDevice';
import { PAGE_CATEGORIES, isGonePage, shortPath } from './constants';
import { Empty, SiteLabel } from './common';
import { DeviceToggle, ShotFrame } from './Screenshot';

// 方案 2：由安全互動取得的頁面（送出搜尋表單、展開分頁籤、載入更多）
const VIA_LABEL = { search: '互動取得・搜尋', expand: '互動取得・展開', more: '互動取得・更多' };

export function SitePicker({ sites, value, onChange }) {
  return (
    <Box sx={{ display: 'flex', gap: 0.75, overflowX: 'auto', pb: 0.25, '&::-webkit-scrollbar': { display: 'none' } }} role="tablist" aria-label="選擇網站">
      {sites.map((s) => (
        <Chip key={s.id} role="tab" aria-selected={value === s.id} onClick={() => onChange(s.id)} label={s.name}
          color={value === s.id ? 'primary' : 'default'} variant={value === s.id ? 'filled' : 'outlined'} sx={{ flex: 'none', height: 32, fontSize: 13 }} />
      ))}
    </Box>
  );
}

// 擷取訊息精簡顯示（完整內容滑過時看）
const shortError = (e) => (/標題相同/.test(e) ? '重複頁面，已略過' : /沒有內容/.test(e) ? '沒有內容，已略過' : e);

export default function SitesTab({ project: p, pages, onManual, onRemoveManual }) {
  const { isDesktop } = useDevice();
  const [siteId, setSiteId] = useState(p.sites[0]?.id);
  const [cat, setCat] = useState('');
  const [status, setStatus] = useState('');
  const [sel, setSel] = useState(null);
  const [device, setDevice] = useState(p.settings.devices[0] || 'desktop');
  const site = p.sites.find((s) => s.id === siteId) || p.sites[0];
  const list = useMemo(() => (pages || []).filter((x) => x.siteId === site?.id && (!cat || x.category === cat) && (!status || x.status === status)), [pages, site, cat, status]);
  useEffect(() => { if (!list.find((x) => x.id === sel)) setSel(list.find((x) => x.status === 'done')?.id || list[0]?.id || null); }, [list, sel]);
  const page = list.find((x) => x.id === sel);
  const counts = useMemo(() => {
    const c = {}; for (const x of (pages || []).filter((y) => y.siteId === site?.id)) c[x.category] = (c[x.category] || 0) + 1; return c;
  }, [pages, site]);

  if (!site) return null;
  const all = (pages || []).filter((x) => x.siteId === site.id);
  return (
    <Stack gap={1.5}>
      <SitePicker sites={p.sites} value={site.id} onChange={(id) => { setSiteId(id); setCat(''); setStatus(''); }} />
      {!all.length ? (
        <Paper variant="outlined" sx={{ borderRadius: 1.5 }}>
          {/^shots:/.test(site.url || site.origin || '')
            ? <Empty icon={ErrorOutline} title="尚未上傳截圖" action={onManual && <Button variant="outlined" onClick={() => onManual(site)}>上傳截圖</Button>}>為「{site.name}」上傳截圖後，這裡會列出截圖。</Empty>
            : <Empty icon={ErrorOutline} title={site.status === 'failed' ? '無法擷取這個網站' : '尚未擷取頁面'}>{site.error || '啟動擷取後，這裡會列出探索到的頁面與截圖。'}</Empty>}
        </Paper>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: isDesktop ? '400px minmax(0, 1fr)' : 'minmax(0, 1fr)', gap: 1.5, alignItems: 'start' }}>
          <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden', minWidth: 0 }}>
            <Box sx={{ p: 1.5, borderBottom: 1, borderColor: 'divider' }}>
              <Stack direction="row" alignItems="center" gap={1}>
                <Box flex={1} minWidth={0}><SiteLabel site={site} /></Box>
                {onManual && <Button size="small" onClick={() => onManual(site)} sx={{ flex: 'none' }}>{/^shots:/.test(site.url || site.origin || '') ? '上傳截圖' : '手動上傳'}</Button>}
              </Stack>
              <Stack direction="row" gap={1} mt={1.5}>
                <TextField select size="small" fullWidth value={cat} onChange={(e) => setCat(e.target.value)} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '頁面分類' } } }}>
                  <MenuItem value="">所有分類（{all.length}）</MenuItem>
                  {Object.entries(PAGE_CATEGORIES).filter(([k]) => counts[k]).map(([k, l]) => <MenuItem key={k} value={k}>{l}（{counts[k]}）</MenuItem>)}
                </TextField>
                <TextField select size="small" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ width: { xs: 112, sm: 140 }, flex: 'none' }} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': '擷取狀態' } } }}>
                  <MenuItem value="">全部</MenuItem><MenuItem value="done">成功</MenuItem><MenuItem value="failed">失敗</MenuItem>
                </TextField>
              </Stack>
            </Box>
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, maxHeight: isDesktop ? 560 : 320, overflow: 'auto' }}>
              {list.map((x) => (
                <Box component="li" key={x.id}>
                  <Box component="button" onClick={() => setSel(x.id)} aria-current={sel === x.id ? 'true' : undefined}
                    sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer', display: 'flex', gap: 1, alignItems: 'flex-start', px: 1.5, py: 1.1, borderBottom: 1, borderColor: 'divider',
                      bgcolor: sel === x.id ? '#eef2ff' : 'transparent', '&:hover': { bgcolor: sel === x.id ? '#eef2ff' : '#f9fafb' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
                    <Box flex={1} minWidth={0}>
                      <Typography fontSize={13.5} fontWeight={600} noWrap color={x.status === 'failed' ? 'text.secondary' : 'text.primary'}>{x.title || x.path}</Typography>
                      <Typography fontSize={12} color="text.disabled" noWrap title={x.url || x.path} sx={{ fontFamily: 'ui-monospace, monospace' }}>{shortPath(x.path, 40)}</Typography>
                      {x.error && <Typography fontSize={12} color={x.status === 'skipped' ? 'text.secondary' : 'error.main'} noWrap title={x.error}>{shortError(x.error)}</Typography>}
                    </Box>
                    <Stack alignItems="flex-end" gap={0.5} flex="none">
                      <Chip size="small" label={PAGE_CATEGORIES[x.category] || x.category} sx={{ height: 20, fontSize: 11 }} />
                      <Typography fontSize={11} color={x.status === 'failed' ? 'error.main' : 'text.disabled'}>{x.status === 'failed' ? `失敗・${x.httpStatus || ''}` : x.status === 'skipped' ? '略過' : x.source === 'manual' ? '手動上傳' : VIA_LABEL[x.via] ? VIA_LABEL[x.via] : x.source === 'key' ? '關鍵頁面' : x.source === 'start' ? '起始頁' : x.source === 'sitemap' ? 'Sitemap' : '連結'}</Typography>
                    </Stack>
                  </Box>
                </Box>
              ))}
              {!list.length && <Box component="li" sx={{ py: 5, textAlign: 'center', color: 'text.disabled', fontSize: 13 }}>沒有符合條件的頁面</Box>}
            </Box>
          </Paper>
          <Paper variant="outlined" sx={{ borderRadius: 1.5, p: 1.5, minWidth: 0 }}>
            {page ? (
              <>
                <Stack direction="row" alignItems="center" gap={1} mb={1.5} flexWrap="wrap">
                  <Box flex={1} minWidth={0}>
                    <Typography fontWeight={700} fontSize={15} noWrap title={page.title || page.path}>{page.title || page.path}</Typography>
                    {/^https?:/.test(page.url) && <Typography component="a" href={page.url} target="_blank" rel="noopener noreferrer" fontSize={12} color="text.secondary" noWrap title={page.url} sx={{ display: 'block' }}>{page.url}</Typography>}
                  </Box>
                  <DeviceToggle value={device} onChange={setDevice} devices={page.source === 'manual' ? page.shots : p.settings.devices} />
                </Stack>
                {/* 擷取失敗：頁面不存在改用關鍵頁面換網址；其他（被擋、需登入）可手動上傳截圖 */}
                {page.status === 'failed' && (isGonePage(page)
                  ? <Typography fontSize={12.5} color="text.secondary" mb={1.25} data-testid="gone-hint">頁面不存在（{page.httpStatus}），可在「總覽」的關鍵頁面換網址。</Typography>
                  : onManual && (
                    <Stack direction="row" alignItems="center" gap={1} mb={1.25} flexWrap="wrap">
                      <Typography fontSize={12.5} color="text.secondary" flex={1} minWidth={0}>擷取失敗，可改用手動上傳截圖。</Typography>
                      <Button size="small" variant="outlined" onClick={() => onManual(site, { category: page.category === 'other' ? undefined : page.category, forUrl: /^https?:/.test(page.url) ? page.url : '' })}>手動上傳</Button>
                    </Stack>
                  ))}
                {page.source === 'manual' && (
                  <Stack direction="row" alignItems="center" gap={1} mb={1.25} flexWrap="wrap">
                    <Chip size="small" label="手動上傳" sx={{ height: 22, fontSize: 12, bgcolor: '#eef2ff', color: '#4338ca' }} />
                    <Typography fontSize={12.5} color="text.secondary" flex={1} minWidth={0} noWrap title={page.forUrl || ''}>{page.forUrl ? `原始網址：${page.forUrl}` : '沒有原始網址'}</Typography>
                    {onRemoveManual && <Button size="small" color="error" onClick={() => onRemoveManual(page)}>刪除</Button>}
                  </Stack>
                )}
                <ShotFrame page={page} device={page.source === 'manual' ? page.shots?.[0] || device : device} />
              </>
            ) : <Typography color="text.disabled" fontSize={13} textAlign="center" py={6}>選擇頁面查看截圖</Typography>}
          </Paper>
        </Box>
      )}
    </Stack>
  );
}
