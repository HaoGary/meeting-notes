// 維修公告：影響目前頁面時
// - 一般使用者：全畫面公告，擋住所有操作（只能重新檢查或登出）
// - 系統管理員：不擋，頁面上方顯示提醒條，可前往權限管理關閉
import { Alert, Button, Dialog, DialogActions, DialogContent, Typography } from '@mui/material';
import BuildCircleOutlined from '@mui/icons-material/BuildCircleOutlined';
import { useState } from 'react';
import { affects, pagesLabel, refreshMaintenance, useMaintenance } from './maintenance';

export default function MaintenanceGate({ api, routePage, isSysAdmin, onLogout, onOpenSettings, onGoHome }) {
  const { notice } = useMaintenance(api, routePage);
  const [checking, setChecking] = useState(false);
  if (!affects(notice, routePage)) return null;
  if (isSysAdmin) {
    return (
      <Alert severity="warning" icon={<BuildCircleOutlined fontSize="small" />} role="status" data-testid="maintenance-banner"
        sx={{ borderRadius: 0, py: 0.25, alignItems: 'center' }}
        action={routePage !== 'permissions' && <Button color="inherit" size="small" onClick={onOpenSettings} sx={{ fontWeight: 700 }}>前往設定</Button>}>
        維修公告啟動中（影響：{pagesLabel(notice.pages)}）。系統管理員不受影響，其他使用者無法操作這些頁面。
      </Alert>
    );
  }
  const recheck = async () => { setChecking(true); try { await refreshMaintenance(api); } finally { setChecking(false); } };
  return (
    <Dialog open fullWidth maxWidth="xs" disableEscapeKeyDown onClose={() => {}} aria-labelledby="maintenance-title" aria-describedby="maintenance-message"
      slotProps={{ backdrop: { sx: { bgcolor: 'rgba(17,24,39,.55)', backdropFilter: 'blur(2px)' } } }}>
      <DialogContent sx={{ pt: 3.5, pb: 1, textAlign: 'center' }}>
        <Typography id="maintenance-title" component="h2" fontSize={18} fontWeight={700} color="text.primary">{notice.title}</Typography>
        <Typography id="maintenance-message" fontSize={14} color="text.secondary" mt={1.25} sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', textAlign: 'left' }}>{notice.message}</Typography>
      </DialogContent>
      <DialogActions sx={{ justifyContent: 'center' }}>
        {/* 兩個按鈕：首頁不受影響時「回會議紀錄」，否則「登出」（一定有離開的方式） */}
        {affects(notice, 'meetings') ? <Button variant="outlined" onClick={onLogout}>登出</Button> : <Button variant="outlined" onClick={onGoHome}>回會議紀錄</Button>}
        <Button variant="contained" onClick={recheck} disabled={checking}>{checking ? '檢查中…' : '重新檢查'}</Button>
      </DialogActions>
    </Dialog>
  );
}
