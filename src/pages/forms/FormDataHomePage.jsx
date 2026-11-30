// 表單中心 › 表單資料（需 forms.data_view）：選擇要查看或填寫的表單
import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Chip, InputAdornment, Paper, Skeleton, Stack, TextField, Typography } from '@mui/material';
import Search from '@mui/icons-material/Search';
import DescriptionOutlined from '@mui/icons-material/DescriptionOutlined';
import ChevronRight from '@mui/icons-material/ChevronRight';
import PageHeader from '../../components/common/PageHeader';
import { loadErrorMessage } from '../../components/common/ui';

export const dataForbidden = (e) => loadErrorMessage(e, { forbidden: '需要「檢視表單資料」權限才能使用，請聯絡系統管理員。' });

export default function FormDataHomePage({ api, onOpen }) {
  const [forms, setForms] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { api.forms.records.forms().then(setForms).catch((e) => setError(dataForbidden(e))); }, [api]);
  const groups = useMemo(() => {
    const k = q.trim().toLowerCase();
    const list = (forms || []).filter((f) => !k || f.name.toLowerCase().includes(k) || (f.description || '').toLowerCase().includes(k));
    const m = new Map();
    for (const f of list) { if (!m.has(f.tabName)) m.set(f.tabName, []); m.get(f.tabName).push(f); }
    return [...m.entries()];
  }, [forms, q]);

  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={[{ label: '表單中心' }, { label: '表單資料' }]} title="表單資料" subtitle="選擇表單，查看、搜尋或新增填寫的資料。" />
      <Box sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12 }}>
        {error && <Alert severity="error">{error}</Alert>}
        {!error && (
          <TextField placeholder="搜尋表單" value={q} onChange={(e) => setQ(e.target.value)} sx={{ width: { xs: '100%', sm: 320 }, mb: 2.5, bgcolor: 'background.paper' }}
            slotProps={{ input: { startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }, htmlInput: { 'aria-label': '搜尋表單' } }} />
        )}
        {!forms && !error && <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(3, 1fr)' }, gap: 2 }}>{[0, 1, 2].map((i) => <Skeleton key={i} variant="rounded" height={104} />)}</Box>}
        {forms && !groups.length && <Typography color="text.disabled" sx={{ py: 6, textAlign: 'center' }}>{forms.length ? '沒有符合的表單' : '目前沒有已發布的表單'}</Typography>}
        <Stack gap={3.5}>
          {groups.map(([tab, list]) => (
            <Box key={tab} component="section" aria-label={tab}>
              <Typography fontSize={13} fontWeight={600} color="text.secondary" mb={1.25}>{tab}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(3, 1fr)' }, gap: { xs: 1.5, sm: 2 } }}>
                {list.map((f) => (
                  <Paper key={f.id} variant="outlined" component="button" onClick={() => onOpen(f.id)} aria-label={`${f.name}，${f.recordCount} 筆資料`}
                    sx={{ borderRadius: 1.5, p: 2, textAlign: 'left', cursor: 'pointer', font: 'inherit', bgcolor: 'background.paper', display: 'flex', gap: 1.5, alignItems: 'flex-start',
                      transition: 'border-color .15s, box-shadow .15s', '&:hover': { borderColor: 'primary.main', boxShadow: '0 1px 6px rgba(79,70,229,.12)' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
                    <Box sx={{ width: 40, height: 40, borderRadius: 1.5, bgcolor: '#eef2ff', color: 'primary.main', display: 'grid', placeItems: 'center', flex: 'none' }}><DescriptionOutlined /></Box>
                    <Box flex={1} minWidth={0}>
                      <Stack direction="row" alignItems="center" gap={1}>
                        <Typography fontWeight={650} fontSize={15} noWrap>{f.name}</Typography>
                        {f.status === 'inactive' && <Chip size="small" label="已停用" sx={{ height: 20, fontSize: 11.5, color: '#b45309', bgcolor: '#fffbeb' }} />}
                      </Stack>
                      <Typography fontSize={12.5} color="text.secondary" noWrap>{f.description || '—'}</Typography>
                      <Typography fontSize={12.5} color="text.disabled" mt={0.75}>{f.recordCount.toLocaleString()} 筆資料{f.publishedVersion ? `・v${f.publishedVersion.versionNo}` : ''}</Typography>
                    </Box>
                    <ChevronRight sx={{ color: 'text.disabled', alignSelf: 'center' }} />
                  </Paper>
                ))}
              </Box>
            </Box>
          ))}
        </Stack>
      </Box>
    </Box>
  );
}
