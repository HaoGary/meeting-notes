// 新聞收集狀態列：左側放篩選（children）；右側最後更新（細節在提示框）、用量上限與立即更新（管理者）
// - 更新中每 5 秒查詢一次狀態；排隊超過 2 分鐘仍沒有 Worker 執行時再喚醒一次（每分鐘最多一次）
import { useEffect, useRef, useState } from 'react';
import { Box, Button, IconButton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import WarningAmberOutlined from '@mui/icons-material/WarningAmberOutlined';
import SyncIcon from '@mui/icons-material/Sync';
import TuneOutlined from '@mui/icons-material/TuneOutlined';
import { AppDialog, useToast } from '../../components/common/ui';
import { fmtTpeShort } from '../../utils/format';

const STATUS = { queued: '排隊中', running: '更新中', done: '完成', failed: '失敗', skipped: '未執行' };

function SettingsDialog({ open, usage, api, onClose, onSaved }) {
  const toast = useToast();
  const [v, setV] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open && usage) setV({ dailySearchCap: usage.dailySearchCap, monthlyCostCap: usage.monthlyCostCap, retentionDays: usage.retentionDays }); }, [open, usage]);
  const save = async () => {
    setBusy(true);
    try { const u = await api.intel.saveSettings({ dailySearchCap: Number(v.dailySearchCap), monthlyCostCap: Number(v.monthlyCostCap), retentionDays: Number(v.retentionDays) }); toast('已儲存上限設定'); onSaved(u); } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const field = (k, label, helper, step = 1) => <TextField key={k} label={label} type="number" size="small" value={v[k] ?? ''} onChange={(e) => setV((x) => ({ ...x, [k]: e.target.value }))} helperText={helper} inputProps={{ step, min: 0 }} fullWidth />;
  return (
    <AppDialog open={open} onClose={onClose} title="用量上限" actions={<><Button onClick={onClose}>取消</Button><Button variant="contained" onClick={save} disabled={busy}>儲存</Button></>}>
      <Stack gap={2} pt={0.5}>
        <Typography fontSize={13} color="text.secondary">今日已搜尋 {usage?.searchesToday ?? 0} 次；本月費用 US${Number(usage?.costMonth || 0).toFixed(2)}（搜尋＋AI 分析，全部主題合計）。超過上限時當天或當月不再自動更新。</Typography>
        {field('dailySearchCap', '每日搜尋上限（次）', 'Tavily 每次約 US$0.008；0–1000')}
        {field('monthlyCostCap', '每月費用上限（US$）', '0–1000', 0.5)}
        {field('retentionDays', '文章保留天數', '超過天數且沒有被情報引用的文章會刪除；30–1095')}
      </Stack>
    </AppDialog>
  );
}

export default function CollectBar({ api, topic, onDone, children }) {
  const toast = useToast();
  const [st, setSt] = useState(null);
  const [dlg, setDlg] = useState(false);
  const wakeAt = useRef(0);
  const load = () => api.intel.collectStatus(topic.id).then((s) => { setSt((prev) => { if (prev?.pending && !s.pending) onDone?.(); return s; }); return s; }).catch(() => {});
  useEffect(() => { setSt(null); load(); }, [topic.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!st?.pending) return undefined;
    const t = setInterval(() => {
      load();
      const q = st.runs?.[0];
      if (q?.status === 'queued' && Date.now() - q.createdAt > 120_000 && Date.now() - wakeAt.current > 60_000) { wakeAt.current = Date.now(); api.intel.wakeCollect(); }
    }, 5000);
    return () => clearInterval(t);
  }, [st?.pending, topic.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const request = async () => { try { await api.intel.requestCollect(topic.id); toast('已排入更新'); const s = await load(); if (s && !s.pending) onDone?.(); } catch (e) { toast(e.message, 'error'); } };

  const last = st?.runs?.find((r) => r.status === 'done');
  const latest = st?.runs?.[0];
  const noSearch = !topic.sources.includes('news') && !topic.sources.includes('web');
  // 排隊超過 5 分鐘仍沒有 Worker 領取：多半是 Worker 版本過舊（0.54.0 以前不處理新聞收集）或喚醒服務未設定
  const stale = st?.pending && latest?.status === 'queued' && Date.now() - latest.createdAt > 5 * 60_000;
  const text = !st ? '' : stale ? '等待 Worker 處理' : st.pending ? '更新中…' : last ? `更新於 ${fmtTpeShort(last.finishedAt)}` : noSearch ? '未勾選新聞來源' : '尚未更新';
  const warn = stale ? `已排隊 ${Math.round((Date.now() - latest.createdAt) / 60_000)} 分鐘仍未執行：請確認 Worker 已更新到 0.54.0 以上` : latest && !st?.pending && ['failed', 'skipped'].includes(latest.status) ? `最近一次${STATUS[latest.status]}：${latest.error || latest.note || ''}` : '';
  const usage = st?.usage;
  const detail = [
    last && `新文章 ${last.newArticles}・新情報 ${last.itemsNew}・更新 ${last.itemsUpdated}`,
    warn,
    st?.canManage && usage && `今日搜尋 ${usage.searchesToday}/${usage.dailySearchCap} 次・本月 US$${Number(usage.costMonth).toFixed(2)}/${Number(usage.monthlyCostCap)}`,
  ].filter(Boolean);
  return (
    <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" sx={{ minHeight: 32 }}>
      {children}
      <Stack direction="row" alignItems="center" gap={1} sx={{ ml: 'auto', width: { xs: children ? '100%' : 'auto', sm: 'auto' }, justifyContent: { xs: 'space-between', sm: 'flex-end' } }}>
        <Tooltip title={detail.length ? <Box sx={{ whiteSpace: 'pre-line' }}>{detail.join('\n')}</Box> : ''}>
          <Stack direction="row" alignItems="center" gap={0.5} tabIndex={detail.length ? 0 : -1} aria-label={[text, ...detail].join('；')}>
            {warn && <WarningAmberOutlined sx={{ fontSize: 16, color: 'warning.main' }} />}
            <Typography fontSize={12.5} color="text.hint" noWrap>{text}</Typography>
          </Stack>
        </Tooltip>
        {st?.canManage && (
          <Stack direction="row" alignItems="center" gap={0.5}>
            <Tooltip title="用量上限"><IconButton size="small" aria-label="用量上限" onClick={() => setDlg(true)}><TuneOutlined fontSize="small" /></IconButton></Tooltip>
            {!noSearch && <Button size="small" startIcon={<SyncIcon />} onClick={request} disabled={st.pending}>{st.pending ? '更新中' : '立即更新'}</Button>}
          </Stack>
        )}
      </Stack>
      <SettingsDialog open={dlg} usage={usage} api={api} onClose={() => setDlg(false)} onSaved={(u) => { setDlg(false); setSt((s) => ({ ...s, usage: u })); }} />
    </Stack>
  );
}
