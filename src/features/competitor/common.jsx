// 競品分析：共用小元件（狀態、網站標記、空狀態、預覽模式提示）
import { Alert, Box, LinearProgress, Stack, Typography } from '@mui/material';
import LanguageOutlined from '@mui/icons-material/LanguageOutlined';
import { AGENT_STATUS, PROJECT_STATUS, SITE_STATUS, hostOf } from './constants';
import { TONE } from './tones.js';
import { Tag } from './ui';

export function ProjectStatusChip({ status, size = 'small' }) {
  const s = PROJECT_STATUS[status] || PROJECT_STATUS.draft;
  return <Tag c={[s.color, s.bg]} label={s.label} />;
}

export function Dot({ color, pulse }) {
  return <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: color, flex: 'none', display: 'inline-block',
    ...(pulse && { animation: 'caPulse 1.2s ease-in-out infinite', '@keyframes caPulse': { '50%': { opacity: 0.35 } } }) }} />;
}

export function SiteStatus({ status }) {
  const s = SITE_STATUS[status] || SITE_STATUS.pending;
  return <Stack direction="row" alignItems="center" gap={0.75}><Dot color={s.color} pulse={status === 'crawling'} /><Typography fontSize={13.5} color={s.color} fontWeight={600}>{s.label}</Typography></Stack>;
}

export function AgentStatus({ status }) {
  const s = AGENT_STATUS[status] || AGENT_STATUS.pending;
  // 標籤樣式（與專案狀態一致）；執行中加上閃爍圓點
  return <Tag c={[s.color, s.bg]}>{status === 'running' && <Dot color={s.color} pulse />}{s.label}</Tag>;
}

// 網站名稱＋網域（我方網站加標記）
export function SiteLabel({ site, size = 'md', noWrap = true, hideHost = false }) {
  const sm = size === 'sm';
  return (
    <Stack direction="row" alignItems="center" gap={1} minWidth={0}>
      <Box sx={{ width: sm ? 22 : 30, height: sm ? 22 : 30, borderRadius: 1.5, bgcolor: site.isOwn ? 'primary.light' : TONE.neutral.bg, color: site.isOwn ? 'primary.main' : 'text.secondary', display: 'grid', placeItems: 'center', flex: 'none' }}>
        <LanguageOutlined sx={{ fontSize: sm ? 14 : 18 }} />
      </Box>
      <Box minWidth={0}>
        <Stack direction="row" alignItems="center" gap={0.75} minWidth={0}>
          <Typography fontSize={sm ? 13 : 14} fontWeight={600} noWrap={noWrap}>{site.name}</Typography>
          {site.isOwn && <Tag tone="brand" label="我方" />}
        </Stack>
        {!sm && !hideHost && !isShotsTarget(site) && <Typography fontSize={12.5} color="text.disabled" noWrap>{hostOf(site.origin || site.url)}</Typography>}
      </Box>
    </Stack>
  );
}

export function Progress({ done, found, failed = 0 }) {
  const pct = found ? Math.round(((done + failed) / found) * 100) : 0;
  return (
    <Box>
      <LinearProgress variant={found ? 'determinate' : 'indeterminate'} value={pct} sx={{ height: 6, borderRadius: 3, bgcolor: 'primary.light' }} aria-label={`擷取進度 ${pct}%`} />
      <Typography fontSize={12.5} color="text.secondary" mt={0.5}>
        {found ? `${done + failed} / ${found} 頁` : '讀取 Sitemap…'}{failed ? <Box component="span" sx={{ color: 'warning.dark' }}>・{failed} 頁失敗</Box> : null}
      </Typography>
    </Box>
  );
}

export function Empty({ icon: Icon, title, children, action }) {
  return (
    <Stack alignItems="center" textAlign="center" gap={1} sx={{ py: 7, px: 2 }}>
      {Icon && <Icon sx={{ fontSize: 40, color: 'text.disabled' }} />}
      <Typography fontWeight={700} fontSize={15}>{title}</Typography>
      {children && <Typography fontSize={13.5} color="text.secondary" maxWidth={480}>{children}</Typography>}
      {action && <Box mt={1}>{action}</Box>}
    </Stack>
  );
}

// 預覽模式（mock）或示範資料的明確標示：不讓模擬內容被誤認為真實分析
export function PreviewNotice({ demo, preview }) {
  if (demo) return <Alert severity="info" sx={{ '& .MuiAlert-message': { fontSize: 13.5 } }}><b>示範資料</b>・虛構網站與範例結果，僅供預覽。</Alert>;
  if (preview) return <Alert severity="warning" sx={{ '& .MuiAlert-message': { fontSize: 13.5 } }}><b>預覽模式</b>・不連線外部網站，也不執行 AI 分析。</Alert>;
  return null;
}

// 截圖分析的比較對象沒有網址（shots://）：顯示名稱
export const isShotsTarget = (s) => /^shots:/.test(s?.url || s?.origin || '');
export const shortHost = (s) => (isShotsTarget(s) ? s.name : hostOf(s.origin || s.url));

// 彈窗資訊列：「欄位名稱：內容」，只有欄位名稱粗體，每項一行；note 為次要說明（放最下方）
export function FieldList({ items, note, ...rest }) {
  return (
    <Stack gap={0.75} {...rest}>
      {items.filter(([, v]) => v != null && v !== '').map(([k, v, extra], i) => (
        <Typography key={`${k}-${i}`} fontSize={13.5} lineHeight={1.7}><b>{k}：</b>{v}{extra}</Typography>
      ))}
      {note && <Typography fontSize={12.5} lineHeight={1.7} color="text.secondary" mt={0.25}>{note}</Typography>}
    </Stack>
  );
}

// 缺少的頁面類型：每個網站一行（網站名稱：缺少的類型）
export const MissingList = ({ missing }) => (
  <FieldList items={missing.map(({ site, missing: m }) => [site.name, m.map((c) => c.label).join('、')])} />
);
