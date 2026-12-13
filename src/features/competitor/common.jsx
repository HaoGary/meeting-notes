// 競品分析：共用小元件（狀態、網站標記、空狀態、預覽模式提示）
import { Alert, Box, Chip, LinearProgress, Stack, Typography } from '@mui/material';
import LanguageOutlined from '@mui/icons-material/LanguageOutlined';
import { AGENT_STATUS, PROJECT_STATUS, SITE_STATUS, hostOf } from './constants';

export function ProjectStatusChip({ status, size = 'small' }) {
  const s = PROJECT_STATUS[status] || PROJECT_STATUS.draft;
  return <Chip size={size} label={s.label} sx={{ height: 22, fontSize: 12, fontWeight: 600, color: s.color, bgcolor: s.bg }} />;
}

export function Dot({ color, pulse }) {
  return <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: color, flex: 'none', display: 'inline-block',
    ...(pulse && { animation: 'caPulse 1.2s ease-in-out infinite', '@keyframes caPulse': { '50%': { opacity: 0.35 } } }) }} />;
}

export function SiteStatus({ status }) {
  const s = SITE_STATUS[status] || SITE_STATUS.pending;
  return <Stack direction="row" alignItems="center" gap={0.75}><Dot color={s.color} pulse={status === 'crawling'} /><Typography fontSize={13} color={s.color} fontWeight={500}>{s.label}</Typography></Stack>;
}

export function AgentStatus({ status }) {
  const s = AGENT_STATUS[status] || AGENT_STATUS.pending;
  // 標籤樣式（與專案狀態一致）；執行中加上閃爍圓點
  return <Chip size="small" label={s.label} icon={status === 'running' ? <Box component="span" sx={{ display: 'inline-flex', ml: '8px !important' }}><Dot color={s.color} pulse /></Box> : undefined}
    sx={{ height: 22, fontSize: 12, fontWeight: 600, color: s.color, bgcolor: s.bg, flex: 'none', '& .MuiChip-label': { px: 1 }, '& .MuiChip-icon': { mr: -0.5 } }} />;
}

// 網站名稱＋網域（我方網站加標記）
export function SiteLabel({ site, size = 'md', noWrap = true, hideHost = false }) {
  const sm = size === 'sm';
  return (
    <Stack direction="row" alignItems="center" gap={1} minWidth={0}>
      <Box sx={{ width: sm ? 22 : 30, height: sm ? 22 : 30, borderRadius: 1.5, bgcolor: site.isOwn ? '#eef2ff' : '#f3f4f6', color: site.isOwn ? 'primary.main' : 'text.secondary', display: 'grid', placeItems: 'center', flex: 'none' }}>
        <LanguageOutlined sx={{ fontSize: sm ? 14 : 18 }} />
      </Box>
      <Box minWidth={0}>
        <Stack direction="row" alignItems="center" gap={0.75} minWidth={0}>
          <Typography fontSize={sm ? 13 : 14} fontWeight={600} noWrap={noWrap}>{site.name}</Typography>
          {site.isOwn && <Chip size="small" label="我方" color="primary" sx={{ height: 18, fontSize: 11, fontWeight: 600 }} />}
        </Stack>
        {!sm && !hideHost && !isShotsTarget(site) && <Typography fontSize={12} color="text.disabled" noWrap>{hostOf(site.origin || site.url)}</Typography>}
      </Box>
    </Stack>
  );
}

export function Progress({ done, found, failed = 0 }) {
  const pct = found ? Math.round(((done + failed) / found) * 100) : 0;
  return (
    <Box>
      <LinearProgress variant={found ? 'determinate' : 'indeterminate'} value={pct} sx={{ height: 6, borderRadius: 3, bgcolor: '#eef2ff' }} aria-label={`擷取進度 ${pct}%`} />
      <Typography fontSize={12} color="text.secondary" mt={0.5}>
        {found ? `${done + failed} / ${found} 頁` : '讀取 Sitemap…'}{failed ? <Box component="span" sx={{ color: 'warning.dark' }}>・{failed} 頁失敗</Box> : null}
      </Typography>
    </Box>
  );
}

export function Empty({ icon: Icon, title, children, action }) {
  return (
    <Stack alignItems="center" textAlign="center" gap={1} sx={{ py: 7, px: 2 }}>
      {Icon && <Icon sx={{ fontSize: 40, color: 'text.disabled' }} />}
      <Typography fontWeight={700} fontSize={16}>{title}</Typography>
      {children && <Typography fontSize={13.5} color="text.secondary" maxWidth={480}>{children}</Typography>}
      {action && <Box mt={1}>{action}</Box>}
    </Stack>
  );
}

// 預覽模式（mock）或示範資料的明確標示：不讓模擬內容被誤認為真實分析
export function PreviewNotice({ demo, preview }) {
  if (demo) return <Alert severity="info" sx={{ '& .MuiAlert-message': { fontSize: 13 } }}><b>示範資料</b>・此專案使用虛構網站與範例分析結果，只用來預覽畫面，不是真實分析。</Alert>;
  if (preview) return <Alert severity="warning" sx={{ '& .MuiAlert-message': { fontSize: 13 } }}><b>預覽模式</b>・網站擷取為模擬流程（不會連線到外部網站），AI 分析不會執行。</Alert>;
  return null;
}

// 截圖分析的比較對象沒有網址（shots://）：顯示名稱
export const isShotsTarget = (s) => /^shots:/.test(s?.url || s?.origin || '');
export const shortHost = (s) => (isShotsTarget(s) ? s.name : hostOf(s.origin || s.url));
