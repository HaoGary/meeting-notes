// 個人帳號設定：個人資料、變更密碼、登入裝置
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, IconButton, List, ListItem, ListItemIcon, ListItemText, Paper, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import LaptopMacOutlined from '@mui/icons-material/LaptopMacOutlined';
import PhoneIphoneOutlined from '@mui/icons-material/PhoneIphoneOutlined';
import LogoutOutlined from '@mui/icons-material/LogoutOutlined';
import PageHeader from '../../components/common/PageHeader';
import { AppDialog, UserAvatar, fmtRel, useToast, ConfirmDialog } from '../../components/common/ui';
import { useForm } from '../../hooks/useForm';
import { changePasswordSchema, profileSchema } from '../../utils/validators';
import { Field, PasswordChecklist, PasswordField } from '../../components/auth/AuthForm';
import WalletLedger from '../../features/wallet/WalletLedger';
import { useWallet, fmtTwd, fmtLastDay } from '../../features/wallet/wallet';

// action：區塊的主要按鈕，放在標題同一行右側
function Section({ title, desc, action, children }) {
  return (
    <Paper variant="outlined" sx={{ borderRadius: 1.5, overflow: 'hidden' }}>
      <Box sx={{ px: { xs: 2.5, sm: 3 }, pt: '18px', pb: { xs: '14px', sm: 2 }, borderBottom: 1, borderColor: 'divider' }}>
        <Stack direction="row" alignItems="center" gap={1} sx={{ minHeight: action ? 36 : 0 }}>
          <Typography fontWeight={650} fontSize={{ xs: 15, sm: 16 }} flex={1} minWidth={0}>{title}</Typography>
          {action && <Stack direction="row" alignItems="center" gap={1} sx={{ flex: 'none' }}>{action}</Stack>}
        </Stack>
        {desc && <Typography fontSize={{ xs: 12.5, sm: 13 }} color="text.secondary" mt={0.25}>{desc}</Typography>}
      </Box>
      <Box sx={{ px: { xs: 2.5, sm: 3 }, pt: { xs: '18px', sm: 2.5 }, pb: { xs: 2.5, sm: 3 } }}>{children}</Box>
    </Paper>
  );
}
const ReadOnly = ({ label, value, hint }) => (
  <Box>
    <Typography fontSize={13} fontWeight={600} mb={0.75}>{label}</Typography>
    <TextField fullWidth value={value} disabled slotProps={{ input: { sx: { bgcolor: 'grey.50' } } }} />
    {hint && <Typography fontSize={12} color="text.disabled" mt={0.75}>{hint}</Typography>}
  </Box>
);

function EmailDialog({ api, open, onClose, onDone }) {
  const empty = { email: '', password: '' };
  const [v, setV] = useState(empty);
  const [err, setErr] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setV(empty); setErr({}); } }, [open]); // eslint-disable-line
  const submit = async (e) => {
    e?.preventDefault(); setBusy(true); setErr({});
    try { onDone(await api.account.requestEmailChange(v)); }
    catch (x) { setErr(x.data?.fields || { form: x.message }); }
    setBusy(false);
  };
  return (
    <AppDialog open={open} title="變更 Email" onClose={onClose} maxWidth="xs"
      actions={<><Button color="inherit" onClick={onClose}>取消</Button>
        <Button variant="contained" onClick={submit} disabled={busy || !v.email || !v.password}
          startIcon={busy && <CircularProgress size={16} sx={{ color: 'inherit' }} />}>寄送確認信</Button></>}>
      <Stack component="form" noValidate onSubmit={submit} gap={2} sx={{ pt: 1 }}>
        <Typography fontSize={13.5}>系統會寄確認信到新的 Email，點擊信中連結後才會生效；之後請用新的 Email 登入。</Typography>
        <Field id="email-change-new" label="新的 Email" type="email" autoFocus value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })}
          error={!!err.email} helperText={err.email} placeholder="name@company.com" autoComplete="email" />
        <PasswordField id="email-change-password" label="目前密碼（確認身分）" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })}
          error={!!err.password} helperText={err.password} autoComplete="current-password" />
        {err.form && <Alert severity="error">{err.form}</Alert>}
      </Stack>
    </AppDialog>
  );
}

function ProfileSection({ api, user, onUpdated }) {
  const toast = useToast();
  const [emailOpen, setEmailOpen] = useState(false);
  const [pendingEmail, setPendingEmail] = useState('');
  const form = useForm({ name: user.name }, profileSchema);
  const dirty = form.values.name.trim() !== user.name;
  const submit = form.handleSubmit(async (v) => {
    try { await api.account.updateProfile(v); toast('已更新個人資料'); onUpdated(); }
    catch (e) { if (e.data?.fields) Object.entries(e.data.fields).forEach(([k, m]) => form.setFieldError(k, m)); else toast(e.message, 'error'); }
  });
  return (
    <Section title="個人資料" action={<>
      {dirty && <Button color="inherit" onClick={() => form.reset({ name: user.name })}>取消</Button>}
      <Button type="submit" form="acc-profile-form" variant="contained" disabled={!dirty || form.submitting}
        startIcon={form.submitting && <CircularProgress size={16} sx={{ color: 'inherit' }} />}>{form.submitting ? '儲存中…' : '儲存變更'}</Button>
    </>}>
      <Stack direction="row" alignItems="center" gap={1.75} mb={{ xs: 2, sm: 2.25 }}>
        <UserAvatar user={{ ...user, name: form.values.name || user.name }} size={56} />
        <Box>
          <Typography fontWeight={650} fontSize={16}>{form.values.name || user.name}</Typography>
          <Typography fontSize={13} color="text.secondary">{user.roleName}</Typography>
        </Box>
      </Stack>
      <Stack component="form" id="acc-profile-form" noValidate onSubmit={submit} gap={{ xs: 2, sm: 2.25 }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: { xs: 2, sm: 2.5 } }}>
          <Box>
            <Typography component="label" htmlFor="acc-name" fontSize={13} fontWeight={600} sx={{ display: 'block', mb: 1 }}>姓名</Typography>
            <TextField fullWidth {...form.field('name')} slotProps={{ htmlInput: { id: 'acc-name' }, formHelperText: { sx: { mx: 0 } } }} />
          </Box>
          <ReadOnly label="帳號" value={user.username} hint="帳號無法自行變更" />
          <Box sx={{ gridColumn: { sm: '1 / -1' } }}>
            <Typography fontSize={13} fontWeight={600} mb={1}>Email</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.25} alignItems={{ sm: 'center' }}>
              <TextField fullWidth value={user.email} disabled slotProps={{ input: { sx: { bgcolor: 'grey.50' } }, htmlInput: { 'aria-label': '目前的 Email' } }} />
              <Button variant="outlined" onClick={() => setEmailOpen(true)} sx={{ flex: 'none', height: 40 }}>變更 Email</Button>
            </Stack>
            {pendingEmail && <Typography fontSize={12.5} color="warning.dark" mt={0.75}>已寄出確認信到 {pendingEmail}，點擊信中連結後才會變更</Typography>}
          </Box>
        </Box>
      </Stack>
      <EmailDialog api={api} open={emailOpen} onClose={() => setEmailOpen(false)} onDone={(r) => {
        setEmailOpen(false);
        if (r.pending) { setPendingEmail(r.email); toast(`已寄出確認信到 ${r.email}，請點擊信中連結完成變更`, 'success'); }
        else { toast('Email 已變更', 'success'); onUpdated(); }
      }} />
    </Section>
  );
}

function PasswordSection({ api, onChanged }) {
  const toast = useToast();
  const empty = { current: '', password: '', confirm: '' };
  const form = useForm(empty, changePasswordSchema, { dependents: { password: ['confirm'] } });
  const submit = form.handleSubmit(async (v) => {
    try {
      await api.account.changePassword(v);
      toast('密碼已變更，其他裝置已登出');
      form.reset(empty); onChanged();
    } catch (e) { if (e.data?.fields) Object.entries(e.data.fields).forEach(([k, m]) => form.setFieldError(k, m)); else toast(e.message, 'error'); }
  });
  return (
    <Section title="變更密碼" action={
      <Button type="submit" form="acc-password-form" variant="contained" disabled={form.submitting}
        startIcon={form.submitting && <CircularProgress size={16} sx={{ color: 'inherit' }} />}>{form.submitting ? '處理中…' : '變更密碼'}</Button>}>
      <Stack component="form" id="acc-password-form" noValidate onSubmit={submit} gap={{ xs: 2, sm: 2.25 }}>
        <PasswordField id="acc-current" label="目前密碼" autoComplete="current-password" {...form.field('current')} />
        <PasswordField id="acc-new" label="新密碼" autoComplete="new-password" {...form.field('password')} below={<PasswordChecklist value={form.values.password} />} />
        <PasswordField id="acc-confirm" label="確認新密碼" autoComplete="new-password" {...form.field('confirm')} />
      </Stack>
    </Section>
  );
}

function SessionsSection({ api, refreshKey }) {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const load = () => api.account.listSessions().then(setList).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); }, [refreshKey]); // eslint-disable-line
  const revoke = async (s) => {
    try { await api.account.revokeSession(s.id); toast(`已登出「${s.device}」`); load(); } catch (e) { toast(e.message, 'error'); }
  };
  const revokeAll = async () => {
    setConfirmAll(false);
    try { const r = await api.account.revokeOtherSessions(); toast(`已登出 ${r.count} 台其他裝置`); load(); } catch (e) { toast(e.message, 'error'); }
  };
  const others = (list || []).filter((s) => !s.current).length;
  return (
    <Section title="登入裝置" action={list && <Button color="error" variant="outlined" disabled={!others} onClick={() => setConfirmAll(true)}>全部登出{others ? `（${others}）` : ''}</Button>}>
      {!list ? <Stack alignItems="center" py={2}><CircularProgress size={22} /></Stack> : (
        <>
          <List disablePadding sx={{ border: 1, borderColor: 'divider', borderRadius: 2 }}>
            {list.map((s, i) => (
              // 有「登出」鈕時保留右側空間（56px），文字不會壓到按鈕；長文字自動換行
              <ListItem key={s.id} divider={i < list.length - 1} sx={{ py: 1.5, pr: s.current ? 2 : 7 }}
                secondaryAction={!s.current && (
                  <Tooltip title="登出此裝置"><IconButton onClick={() => revoke(s)} aria-label={`登出 ${s.device}`}><LogoutOutlined fontSize="small" /></IconButton></Tooltip>
                )}>
                <ListItemIcon sx={{ minWidth: 44 }}>
                  {/iPhone|iOS|Android/.test(s.device) ? <PhoneIphoneOutlined color="action" /> : <LaptopMacOutlined color="action" />}
                </ListItemIcon>
                <ListItemText
                  primary={<Stack direction="row" alignItems="center" columnGap={1} rowGap={0.5} flexWrap="wrap">{s.device}{s.current && <Chip size="small" color="success" label="目前裝置" sx={{ height: 20, fontSize: 11 }} />}</Stack>}
                  secondary={`${s.current ? '使用中' : `最後活動 ${fmtRel(s.lastActiveAt)}`}・登入於 ${new Date(s.createdAt).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}${s.remember ? '・記住我' : ''}`}
                  sx={{ minWidth: 0 }} slotProps={{ primary: { fontSize: 14, fontWeight: 500, component: 'div' }, secondary: { fontSize: 12.5, sx: { overflowWrap: 'anywhere' } } }} />
              </ListItem>
            ))}
          </List>
        </>
      )}
      <ConfirmDialog open={confirmAll} title="全部登出" onClose={() => setConfirmAll(false)}
        confirmText="全部登出" onConfirm={revokeAll}>
        <Typography>除了目前這台裝置，其他 {others} 台裝置都會立即登出，需要重新輸入密碼才能再次登入。</Typography>
      </ConfirmDialog>
    </Section>
  );
}

// AI 點數：餘額摘要與明細（後端尚未啟用時不顯示）
function WalletSection({ api }) {
  const { data, unavailable } = useWallet(api);
  if (unavailable) return null;
  const stat = (label, value, color) => (
    <Box sx={{ minWidth: 120 }}>
      <Typography fontSize={12.5} color="text.secondary">{label}</Typography>
      <Typography fontSize={18} fontWeight={650} sx={{ fontVariantNumeric: 'tabular-nums', color }}>{value}</Typography>
    </Box>
  );
  return (
    <Box id="wallet">
      <Section title="AI 點數" desc="使用圖轉向量、AI 圖像工作室等 AI 工具會扣點（1 點＝NT$1）；送出時先預扣，完成後依實際費用多退少補，失敗全額退回。每筆加值效期 1 個月，未用完到期失效、不退款。">
        {data && (
          <Stack direction="row" flexWrap="wrap" columnGap={4} rowGap={1.5} mb={2.5}>
            {stat('可用點數', fmtTwd(data.balance), data.balance < (data.lowBalance ?? 20) ? 'warning.dark' : 'text.primary')}
            {data.held > 0 && stat('處理中預扣', fmtTwd(data.held))}
            {data.debt > 0 && stat('欠款', fmtTwd(data.debt), 'error.main')}
            {data.nextExpiry && stat(`${fmtLastDay(data.nextExpiry.at)} 後到期`, fmtTwd(data.nextExpiry.amount))}
          </Stack>
        )}
        <WalletLedger api={api} refreshKey={data?.balance} />
      </Section>
    </Box>
  );
}

export default function AccountSettingsPage({ api, user, onUpdated, showWallet = false }) {
  const [refreshKey, setRefreshKey] = useState(0);
  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={[{ label: '帳號設定' }]} title="帳號設定" subtitle="管理您的個人資料、密碼與登入裝置" />
      <Stack gap={{ xs: 2, sm: 2.5 }} sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12, maxWidth: 820 }}>
        <ProfileSection api={api} user={user} onUpdated={onUpdated} />
        <PasswordSection api={api} onChanged={() => setRefreshKey((k) => k + 1)} />
        <SessionsSection api={api} refreshKey={refreshKey} />
        {showWallet && <WalletSection api={api} />}
      </Stack>
    </Box>
  );
}

