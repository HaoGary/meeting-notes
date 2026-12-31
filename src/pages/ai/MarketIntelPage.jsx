// AI 市場情報中心：情報總覽／產業趨勢／市場數據／機會與風險／AI 深度研究
// - 依追蹤主題顯示；主題可自己建立或與同事共用
// - 情報總覽、產業趨勢（第 2 階段）、市場數據（第 1 階段）；機會與風險、AI 深度研究在後續階段上線（顯示說明，不顯示假資料）
import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, CircularProgress, IconButton, ListItemIcon, Menu, MenuItem, Stack, Tab, Tabs, TextField, Tooltip, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditOutlined from '@mui/icons-material/EditOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import InsightsOutlined from '@mui/icons-material/InsightsOutlined';
import PageHeader from '../../components/common/PageHeader';
import { ConfirmDialog, useToast } from '../../components/common/ui';
import TopicDialog from '../../features/market-intel/TopicDialog';
import MarketDataTab from '../../features/market-intel/MarketDataTab';
import OverviewTab from '../../features/market-intel/OverviewTab';
import TrendsTab from '../../features/market-intel/TrendsTab';
import { REGION_LABEL, TABS } from '../../features/market-intel/intel';

const NEXT = {
  opportunity: ['機會與風險', '彙整未被滿足的需求、消費者痛點、進入機會與政策、經濟、供應鏈風險，以象限圖與風險矩陣呈現並提出具體行動。', '第 3 階段'],
  research: ['AI 深度研究', '輸入自訂研究主題，由 Manus 規劃研究方向、蒐集多個來源交叉查證，產出結構化研究結果，可儲存、重新研究並匯出 PDF。', '第 4 階段'],
};

export default function MarketIntelPage({ api, canManage }) {
  const toast = useToast();
  const [tab, setTab] = useState('overview');
  const [topics, setTopics] = useState(null);
  const [selected, setSelected] = useState('');
  const [dialog, setDialog] = useState(null); // { topic }
  const [confirm, setConfirm] = useState(null);
  const [menu, setMenu] = useState(null);
  const [err, setErr] = useState('');
  const [industryName, setIndustryName] = useState({});
  const load = () => api.intel.topics().then((l) => { setTopics(l); setSelected((cur) => (l.some((t) => t.id === cur) ? cur : l[0]?.id || '')); }).catch((e) => { setErr(e.message || '讀取失敗'); setTopics([]); });
  useEffect(() => { load(); api.intel.industryOptions().then((l) => setIndustryName(Object.fromEntries(l.map((i) => [i.code, i.name])))).catch(() => {}); }, [api]); // eslint-disable-line react-hooks/exhaustive-deps
  const topic = useMemo(() => topics?.find((t) => t.id === selected) || null, [topics, selected]);
  const canEdit = topic && (topic.mine || canManage);
  const remove = async () => {
    try { await api.intel.deleteTopic(confirm.id); toast('已刪除追蹤主題'); setConfirm(null); load(); } catch (e) { toast(e.message, 'error'); }
  };
  const summary = topic ? [topic.regions.map((r) => REGION_LABEL[r] || r).join('、'), ...topic.industries.map((c) => industryName[c] || c), ...topic.brands].filter(Boolean).slice(0, 6).join('・') : '';
  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={[{ label: '市場情報' }, { label: 'AI 市場情報中心' }]} title="AI 市場情報中心"
        actions={<Button variant="contained" startIcon={<AddIcon />} onClick={() => setDialog({ topic: null })}>新增追蹤主題</Button>} />
      <Box sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12, maxWidth: 1200 }}>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        {!topics ? <Stack alignItems="center" py={6}><CircularProgress size={24} /></Stack> : !topics.length ? (
          <Stack alignItems="center" textAlign="center" gap={1.5} sx={{ py: 8, px: 2, border: 1, borderStyle: 'dashed', borderColor: 'divider', borderRadius: 2 }}>
            <InsightsOutlined sx={{ fontSize: 44, color: 'text.hint' }} />
            <Typography fontWeight={650}>先建立追蹤主題</Typography>
            <Typography fontSize={13.5} color="text.hint" maxWidth={460}>選擇要追蹤的產業、地區、品牌與關鍵字，系統會自動蒐集新聞、以 AI 整理市場情報與趨勢，並依主題整理市場數據。</Typography>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setDialog({ topic: null })}>新增追蹤主題</Button>
          </Stack>
        ) : (
          <>
            <Stack direction="row" alignItems="center" gap={1} mb={1}>
              <TextField select size="small" label="追蹤主題" value={selected} onChange={(e) => setSelected(e.target.value)} sx={{ minWidth: 220, maxWidth: '70%' }}>
                {topics.map((t) => <MenuItem key={t.id} value={t.id}>{t.name}{t.mine ? '' : `（${t.ownerName || '共用'}）`}</MenuItem>)}
              </TextField>
              {canEdit && (
                <Tooltip title="主題操作"><IconButton aria-label="主題操作" onClick={(e) => setMenu(e.currentTarget)}><MoreVertIcon /></IconButton></Tooltip>
              )}
              <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
                <MenuItem onClick={() => { setMenu(null); setDialog({ topic }); }}><ListItemIcon><EditOutlined fontSize="small" /></ListItemIcon>編輯</MenuItem>
                <MenuItem onClick={() => { setMenu(null); setConfirm(topic); }} sx={{ color: 'error.main' }}><ListItemIcon><DeleteOutline fontSize="small" color="error" /></ListItemIcon>刪除</MenuItem>
              </Menu>
            </Stack>
            {summary && <Typography fontSize={12.5} color="text.hint" mb={1.5} noWrap>{summary}</Typography>}
            <Tabs value={tab} onChange={(_, x) => setTab(x)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { minWidth: 0, px: 1.5 } }}>
              {TABS.map(([k, l]) => <Tab key={k} value={k} label={l} />)}
            </Tabs>
            {tab === 'data' ? <MarketDataTab api={api} topic={topic} canManage={canManage} industryName={industryName} />
              : tab === 'overview' ? <OverviewTab api={api} topic={topic} canManage={canManage} />
              : tab === 'trends' ? <TrendsTab api={api} topic={topic} canManage={canManage} /> : (
              <Stack alignItems="center" textAlign="center" gap={1} sx={{ py: 6, px: 2, bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: 2 }} data-testid="mi-next">
                <Typography fontWeight={650}>{NEXT[tab][0]}</Typography>
                <Typography fontSize={13.5} color="text.secondary" maxWidth={520}>{NEXT[tab][1]}</Typography>
                <Typography fontSize={12} color="text.hint">開發中（{NEXT[tab][2]}）</Typography>
              </Stack>
            )}
          </>
        )}
      </Box>
      <TopicDialog open={!!dialog} topic={dialog?.topic} api={api} onClose={() => setDialog(null)}
        onSaved={(t) => { setDialog(null); toast(dialog?.topic ? '已更新追蹤主題' : '已建立追蹤主題'); setSelected(t.id); load(); }} />
      <ConfirmDialog open={!!confirm} title="刪除追蹤主題" onClose={() => setConfirm(null)} onConfirm={remove}>
        確定刪除「{confirm?.name}」？這個主題的情報與更新紀錄會一併刪除；指標與新聞文章是全站共用的，不會被刪除。
      </ConfirmDialog>
    </Box>
  );
}
