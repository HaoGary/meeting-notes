// 後台版型：上方 AppBar + 左側導覽選單（只負責切換頁面）。
// 正式整合時，這層會由既有專案的 Layout 取代，會議功能只註冊選單項目與路由。
import { useEffect, useState } from 'react';
import {
  AppBar, Avatar, Badge, Box, ButtonBase, Collapse, Divider, Drawer, IconButton, List, ListItemButton, ListItemIcon, ListItemText, ListSubheader,
  Menu, MenuItem, Stack, Toolbar, Tooltip, Typography,
} from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import MenuOpen from '@mui/icons-material/MenuOpen';
import CloseIcon from '@mui/icons-material/Close';
import EventNoteOutlined from '@mui/icons-material/EventNoteOutlined';
import InsightsOutlined from '@mui/icons-material/InsightsOutlined';
import CurrencyExchangeOutlined from '@mui/icons-material/CurrencyExchangeOutlined';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown';
import AdminPanelSettingsOutlined from '@mui/icons-material/AdminPanelSettingsOutlined';
import TableViewOutlined from '@mui/icons-material/TableViewOutlined';
import DynamicFormOutlined from '@mui/icons-material/DynamicFormOutlined';
import DataObjectOutlined from '@mui/icons-material/DataObjectOutlined';
import PaidOutlined from '@mui/icons-material/PaidOutlined';
import ShieldOutlined from '@mui/icons-material/ShieldOutlined';
import LogoutOutlined from '@mui/icons-material/LogoutOutlined';
import ManageAccountsOutlined from '@mui/icons-material/ManageAccountsOutlined';
import PeopleAltOutlined from '@mui/icons-material/PeopleAltOutlined';
import PolylineOutlined from '@mui/icons-material/PolylineOutlined';
import GridOnOutlined from '@mui/icons-material/GridOnOutlined';
import TransformOutlined from '@mui/icons-material/TransformOutlined';
import CloudSyncOutlined from '@mui/icons-material/CloudSyncOutlined';
import TravelExploreOutlined from '@mui/icons-material/TravelExploreOutlined';
import PaletteOutlined from '@mui/icons-material/PaletteOutlined';
import PolicyOutlined from '@mui/icons-material/PolicyOutlined';
import { features } from '../../services/config';
import { useDevice } from '../../hooks/useDevice';

// 畫面高度用 dvh（扣掉 Safari、Chrome 手機版的網址列與工具列）；不支援時退回 100vh
const APP_H = 'var(--app-h, 100vh)';
export const APPBAR_H = 56;
const FULL_W = 232;
const MINI_W = 68;

// 選單設定：新增頁面只需在此加一筆；perm 為需要的權限（可為陣列，符合其一即可；後端仍會再驗證）
export const NAV_CLOSED_KEY = 'nav.closedGroups';
export const NAV = [
  { section: '會議管理', items: [
    { key: 'meetings', label: '會議紀錄', icon: EventNoteOutlined, match: ['meetings', 'meeting'] },
  ] },
  { section: '文件工具', items: [
    { key: 'vectorize', label: '圖片向量化', icon: PolylineOutlined },
    { key: 'pixel-fix', label: '像素圖修復', icon: GridOnOutlined },
    { key: 'convert', label: '多媒體轉檔', icon: TransformOutlined },
    { key: 'notion-sync', label: 'Notion 文件同步', icon: CloudSyncOutlined, perm: 'tools.notion_sync', hidden: !features.notionSync },
  ] },
  { section: '表單中心', items: [
    { key: 'data', label: '表單資料', icon: TableViewOutlined, perm: 'forms.data_view', match: ['data', 'data-list', 'data-record'] },
    { key: 'forms', label: '表單管理', icon: DynamicFormOutlined, perm: 'forms.design', match: ['forms', 'form-design'] },
    { key: 'attributes', label: '屬性管理', icon: DataObjectOutlined, perm: 'forms.design' },
  ] },
  { section: 'AI工具', items: [
    { key: 'competitor', label: '競品分析', icon: TravelExploreOutlined, perm: 'ai.competitor_view', match: ['competitor', 'competitor-project'], hidden: !features.aiCompetitor },
    { key: 'image-studio', label: 'AI 圖像工作室', icon: PaletteOutlined, perm: ['ai.image_studio', 'system.permissions'] }, // 「使用 AI 圖像工作室」或系統管理者
    { key: 'market-intel', label: 'AI 市場情報', icon: InsightsOutlined, perm: ['market.view', 'market.manage'] },
    { key: 'fx-rates', label: '匯率資訊', icon: CurrencyExchangeOutlined }, // 所有登入者；資料來源：臺灣銀行牌告匯率
    // 有檢視權限看所有人；有任一 AI 工具權限的人看自己的紀錄
    { key: 'ai-usage', label: 'AI 使用歷程', icon: HistoryOutlined, perm: ['ai.usage_view', 'tools.vectorize_ai', 'ai.image_studio', 'ai.competitor_manage', 'market.manage', 'system.permissions'] },
  ] },
  { section: '系統設定', items: [
    { key: 'accounts', label: '帳號管理', icon: PeopleAltOutlined, perm: 'system.accounts' },
    { key: 'permissions', label: '權限管理', icon: ShieldOutlined, perm: 'system.permissions' },
    { key: 'costs', label: '平台費用管理', icon: PaidOutlined, perm: '__sysadmin' },
    // 公開的靜態頁（public/privacy.html，不需登入），另開分頁
    { key: 'privacy', label: '隱私權政策', icon: PolicyOutlined, href: './privacy.html' },
  ] },
];

export default function AppShell({ page, onNavigate, badges = {}, user, permissions = [], onLogout, notifications, wallet, children }) {
  // 後台頁面只在內容區捲動；鎖住整頁捲動，避免彈出選單撐高頁面時出現第二條捲軸
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);
  // 桌面（≥1200）：完整側邊選單，可手動收合
  // 平板（768–1199）：預設收合成圖示列，可展開
  // 手機（≤767）：漢堡選單＋抽屜式選單
  const { isMobile, isDesktop } = useDevice();
  const desktop = !isMobile; // 是否使用常駐側邊欄
  const [mini, setMini] = useState(!isDesktop);
  useEffect(() => { setMini(!isDesktop); }, [isDesktop]);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userEl, setUserEl] = useState(null);
  const collapsed = desktop && mini;
  const width = collapsed ? MINI_W : FULL_W;

  const go = (key) => { onNavigate(key); setMobileOpen(false); };
  // 類別收合：記住使用者收合的類別（同一瀏覽器）；切換到某類別的頁面時自動展開該類別；圖示列（收合選單）一律顯示全部圖示
  const [closed, setClosed] = useState(() => { try { return new Set(JSON.parse(localStorage.getItem(NAV_CLOSED_KEY) || '[]')); } catch { return new Set(); } });
  const saveClosed = (next) => { setClosed(next); try { localStorage.setItem(NAV_CLOSED_KEY, JSON.stringify([...next])); } catch { /* 無法儲存時只在本次有效 */ } };
  const toggleGroup = (section) => { const next = new Set(closed); if (next.has(section)) next.delete(section); else next.add(section); saveClosed(next); };
  useEffect(() => {
    const g = NAV.find((x) => x.items.some((it) => (it.match || [it.key]).includes(page)));
    if (g && closed.has(g.section)) { const next = new Set(closed); next.delete(g.section); saveClosed(next); }
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps

  const nav = (
    <Box component="nav" aria-label="主選單" sx={{ width: desktop ? width : '100%', transition: 'width .2s', overflowX: 'hidden', height: '100%', display: 'flex', flexDirection: 'column' }}>
      {!desktop && (
        <Stack direction="row" alignItems="center" gap={1.25} sx={{ height: APPBAR_H, pl: 2.5, pr: 1, borderBottom: 1, borderColor: 'divider' }}>
          <Typography fontWeight={600} fontSize={15}>選單</Typography>
          <Box flex={1} />
          <IconButton onClick={() => setMobileOpen(false)} aria-label="關閉選單"><CloseIcon /></IconButton>
        </Stack>
      )}
      {/* 選單可捲動但不顯示捲軸（捲軸占空間）；不出現水平捲動 */}
      <Box sx={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', py: 2, scrollbarWidth: 'none', msOverflowStyle: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
        {NAV.map((g) => ({ ...g, items: g.items.filter((it) => !it.hidden && (!it.perm || [].concat(it.perm).some((k) => permissions.includes(k)))) })).filter((g) => g.items.length).map((g) => {
          const open = collapsed || !closed.has(g.section);
          const listId = `nav-group-${g.section}`;
          const hasActive = g.items.some((it) => (it.match || [it.key]).includes(page));
          const groupBadge = g.items.reduce((n, it) => n + ((it.badgeKey && badges[it.badgeKey]) || 0), 0);
          return (
          // 選單群組不用 <ul>：群組標題與收合容器不是清單項目（無障礙檢查要求 ul 只含 li）
          <List key={g.section} component="div" dense
            subheader={!collapsed && (
              <ListSubheader component="div" disableSticky disableGutters sx={{ bgcolor: 'transparent', lineHeight: '18px', mb: 0.5 }}>
                <ButtonBase onClick={() => toggleGroup(g.section)} aria-expanded={open} aria-controls={listId}
                  sx={{ width: '100%', justifyContent: 'flex-start', gap: 0.5, py: 0.75, px: 1.25, borderRadius: 1, fontSize: 12, fontWeight: 600, color: !open && hasActive ? 'primary.main' : 'text.hint', '&:hover': { bgcolor: 'action.hover', color: 'text.secondary' }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
                  <Box component="span" sx={{ flex: 1, textAlign: 'left' }}>{g.section}</Box>
                  {!open && groupBadge > 0 && <Badge badgeContent={groupBadge} color="primary" sx={{ mr: 1.25, '& .MuiBadge-badge': { position: 'static', transform: 'none' } }} />}
                  <KeyboardArrowDown sx={{ fontSize: 18, transition: 'transform .2s', transform: open ? 'none' : 'rotate(-90deg)' }} />
                </ButtonBase>
              </ListSubheader>
            )}
            sx={{ px: 1.25, pt: 0, pb: open ? 2 : 1, '&:last-of-type': { pb: 0 } }}>
            <Collapse in={open} timeout={200} unmountOnExit={false} id={listId}>
            {g.items.map((it) => {
              const active = (it.match || [it.key]).includes(page);
              const Icon = it.icon;
              const badge = it.badgeKey ? badges[it.badgeKey] : 0;
              return (
                <Tooltip key={it.key} title={collapsed ? it.label : ''} placement="right">
                  <ListItemButton selected={active} {...(it.href ? { component: 'a', href: it.href, target: '_blank', rel: 'noopener' } : { onClick: () => go(it.key) })}
                    sx={{ mb: collapsed ? 0.75 : 0.5, py: 1, px: collapsed ? 0 : 1.75, minHeight: { xs: 48, sm: 40 }, justifyContent: collapsed ? 'center' : 'flex-start',
                      '&.Mui-selected': { bgcolor: 'primary.light', color: 'primary.dark', '& .MuiListItemIcon-root': { color: 'primary.main' } },
                      '&.Mui-selected:hover': { bgcolor: 'primary.light' } }}>
                    <ListItemIcon sx={{ minWidth: collapsed ? 0 : 34 }}>
                      <Badge badgeContent={collapsed ? badge : 0} color="primary"><Icon fontSize="small" /></Badge>
                    </ListItemIcon>
                    {!collapsed && <ListItemText primary={it.label} slotProps={{ primary: { fontSize: 14, fontWeight: active ? 600 : 500 } }} />}
                    {!collapsed && badge > 0 && <Badge badgeContent={badge} color="primary" sx={{ mr: 1 }} />}
                  </ListItemButton>
                </Tooltip>
              );
            })}
            </Collapse>
          </List>
          );
        })}
      </Box>
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', height: APP_H, overflow: 'hidden', bgcolor: 'background.default' }}>
      <AppBar position="fixed" color="inherit" elevation={0}
        sx={{ zIndex: (t) => t.zIndex.drawer + 1, bgcolor: 'background.paper', borderBottom: 1, borderColor: 'divider' }}>
        <Toolbar sx={{ minHeight: `${APPBAR_H}px !important`, pl: { xs: 1, md: 2 }, pr: { xs: 1.5, md: 3 }, gap: { xs: 0.5, md: 1 } }}>
          <Tooltip title={desktop ? (mini ? '展開選單' : '收合選單') : '開啟選單'}>
            <IconButton onClick={() => (desktop ? setMini((x) => !x) : setMobileOpen(true))} aria-label={desktop ? (mini ? '展開選單' : '收合選單') : '開啟選單'}
              aria-expanded={desktop ? !mini : mobileOpen}>
              {desktop && !mini ? <MenuOpen /> : <MenuIcon />}
            </IconButton>
          </Tooltip>
          <Box flex={1} />
          {wallet}
          {notifications}
          <Divider orientation="vertical" flexItem sx={{ my: 1.5, mx: 0.5 }} />
          <Stack direction="row" alignItems="center" gap={1.25} onClick={(e) => setUserEl(e.currentTarget)}
            sx={{ cursor: 'pointer', borderRadius: 2, pl: 0.5, pr: 0.5, py: 0.5, '&:hover': { bgcolor: 'action.hover' } }}>
            <Avatar sx={{ width: 32, height: 32, fontSize: 13, bgcolor: user.color }}>{user.name.replace(/[A-Za-z]+ /, '').slice(0, 1)}</Avatar>
            <Box sx={{ display: { xs: 'none', sm: 'block' }, lineHeight: 1.2 }}>
              <Typography fontSize={14} fontWeight={600}>{user.name}</Typography>
              <Typography fontSize={11} color="text.hint">{user.roleName}</Typography>
            </Box>
            <KeyboardArrowDown fontSize="small" sx={{ color: 'text.disabled', display: { xs: 'none', sm: 'block' } }} />
          </Stack>
          <Menu anchorEl={userEl} open={!!userEl} onClose={() => setUserEl(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
            <Box sx={{ px: 2, py: 1.25, minWidth: 220 }}>
              <Typography fontWeight={600} fontSize={14}>{user.name}</Typography>
              <Typography fontSize={12.5} color="text.secondary">{user.email}</Typography>
              <Stack direction="row" alignItems="center" gap={0.5} mt={0.75}><AdminPanelSettingsOutlined sx={{ fontSize: 15, color: 'text.disabled' }} /><Typography fontSize={12} color="text.hint">{user.roleName}</Typography></Stack>
            </Box>
            <Divider />
            <MenuItem onClick={() => { setUserEl(null); onNavigate('account'); }} sx={{ fontSize: 14, py: 1.1 }}><ManageAccountsOutlined fontSize="small" sx={{ mr: 1.25, color: 'text.secondary' }} />帳號設定</MenuItem>
            <MenuItem onClick={() => { setUserEl(null); onLogout?.(); }} sx={{ fontSize: 14, py: 1.1 }}><LogoutOutlined fontSize="small" sx={{ mr: 1.25, color: 'text.secondary' }} />登出</MenuItem>
          </Menu>
        </Toolbar>
      </AppBar>

      {desktop ? (
        <Drawer variant="permanent"
          sx={{ width, flexShrink: 0, transition: 'width .2s', '& .MuiDrawer-paper': { width, transition: 'width .2s', top: APPBAR_H, height: `calc(100% - ${APPBAR_H}px)`, borderColor: 'divider', bgcolor: '#fbfbfc', overflow: 'hidden' } }}>
          {nav}
        </Drawer>
      ) : (
        <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} ModalProps={{ keepMounted: true }} sx={{ zIndex: (t) => t.zIndex.drawer + 2 }}
          slotProps={{ paper: { sx: { width: FULL_W, maxWidth: '85vw', overflow: 'hidden' } } }}>{nav}</Drawer>
      )}

      <Box component="main" sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', pt: `${APPBAR_H}px`, height: APP_H }}>
        {children}
      </Box>
    </Box>
  );
}
