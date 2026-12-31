// 新聞收集狀態列：最後更新、立即更新（管理者）、用量與上限設定（管理者）
// - 更新中每 5 秒查詢一次狀態；排隊超過 2 分鐘仍沒有 Worker 執行時再喚醒一次（每分鐘最多一次）
import { useEffect, useRef, useState } from 'react';
import { Button, IconButton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import SyncIcon from '@mui/icons-material/Sync';
import TuneOutlined from '@mui/icons-material/TuneOutlined';
import { AppDialog, useToast } from '../../components/common/ui';
import { fmtTpe } from '../../utils/format';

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

export default function CollectBar({ api, topic, onDone }) {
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
  const text = !st ? '' : st.pending ? `${STATUS[latest?.status] || '更新中'}…` : last
    ? `新聞更新：${fmtTpe(last.finishedAt)}（新文章 ${last.newArticles}、新情報 ${last.itemsNew}、更新 ${last.itemsUpdated}）`
    : noSearch ? '這個主題沒有勾選新聞來源' : topic.frequency === 'manual' ? '手動更新的主題，尚未收集' : '尚未收集，等待排程更新';
  const warn = latest && !st?.pending && ['failed', 'skipped'].includes(latest.status) ? `最近一次${STATUS[latest.status]}：${latest.error || latest.note || ''}` : '';
  const usage = st?.usage;
  return (
    <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" sx={{ minHeight: 32 }}>
      <Typography fontSize={12.5} color="text.hint" sx={{ flex: '1 1 260px', minWidth: 0 }}>
        {text}{warn && <Typography component="span" display="block" fontSize={12} color="warning.dark">{warn}</Typography>}
      </Typography>
      {st?.canManage && usage && <Typography fontSize={12} color="text.hint">今日 {usage.searchesToday}/{usage.dailySearchCap} 次・本月 US${Number(usage.costMonth).toFixed(2)}/{Number(usage.monthlyCostCap)}</Typography>}
      {st?.canManage && <Tooltip title="用量上限"><IconButton size="small" aria-label="用量上限" onClick={() => setDlg(true)}><TuneOutlined fontSize="small" /></IconButton></Tooltip>}
      {st?.canManage && !noSearch && <Button size="small" startIcon={<SyncIcon />} onClick={request} disabled={st.pending}>{st.pending ? '更新中' : '立即更新'}</Button>}
      <SettingsDialog open={dlg} usage={usage} api={api} onClose={() => setDlg(false)} onSaved={(u) => { setDlg(false); setSt((s) => ({ ...s, usage: u })); }} />
    </Stack>
  );
}
