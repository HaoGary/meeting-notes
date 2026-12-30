// AI 向量化（Recraft）面板：說明、今日額度、執行按鈕；有「權限管理」者可調整每日上限。
import { useState } from 'react';
import { Alert, Box, Button, Divider, InputBase, LinearProgress, Stack, Typography } from '@mui/material';
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import CloudUploadOutlined from '@mui/icons-material/CloudUploadOutlined';

// costTwd：每次扣的 AI 點數（台幣；AI 點數未啟用時為 null，不顯示）
export default function AiPanel({ quota, busy, done, onRun, onSetLimit, image, aiSize, costTwd = null }) {
  const [editing, setEditing] = useState(false);
  const [limit, setLimit] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const remaining = quota?.remaining ?? 0;
  const pct = quota?.limit ? Math.min(100, (quota.used / quota.limit) * 100) : 100;

  const save = async () => {
    const n = Number(limit);
    if (!Number.isInteger(n) || n < 0 || n > 1000) return setErr('請輸入 0–1000 的整數');
    setSaving(true); setErr('');
    try { await onSetLimit(n); setEditing(false); } catch (e) { setErr(e.message); } finally { setSaving(false); }
  };

  return (
    <Box>
      <Box sx={{ px: 2, py: 1.75 }}>
        <Stack direction="row" alignItems="center" gap={0.75} mb={0.75}>
          <AutoAwesomeOutlined sx={{ fontSize: 18, color: 'primary.main' }} />
          <Typography fontSize={14} fontWeight={600}>Recraft AI 向量化</Typography>
        </Stack>
        <Typography fontSize={12.5} color="text.secondary" lineHeight={1.7}>
          線條較乾淨，適合標誌、插畫。無參數可調。
        </Typography>
        <Alert severity="info" icon={<CloudUploadOutlined fontSize="small" />} sx={{ mt: 1.25, py: 0.25, fontSize: 12.5, '& .MuiAlert-message': { py: 0.75 } }}>
          圖片會上傳至 Recraft（不保存）
        </Alert>
      </Box>
      <Divider />

      <Box sx={{ px: 2, py: 1.75 }}>
        <Stack direction="row" alignItems="baseline" gap={1}>
          <Typography fontSize={13.5} flex={1}>今日剩餘次數</Typography>
          <Typography fontSize={20} fontWeight={700} color={remaining ? 'text.primary' : 'error.main'} sx={{ fontVariantNumeric: 'tabular-nums' }} data-testid="ai-remaining">
            {quota ? remaining : '—'}
          </Typography>
          <Typography fontSize={13} color="text.disabled">/ {quota?.limit ?? '—'} 次</Typography>
        </Stack>
        <LinearProgress variant="determinate" value={pct} color={remaining ? 'primary' : 'error'} sx={{ mt: 1, height: 6, borderRadius: 3, bgcolor: 'action.hover' }} />
        <Typography fontSize={12} color="text.disabled" mt={0.75}>午夜重置；失敗不計次，同一張圖不重複計費。</Typography>

        {quota?.canConfigure && (
          editing ? (
            <Box mt={1.25}>
              {/* 窄面板：輸入框（含單位）一列、按鈕另一列靠右，避免文字被擠成直排 */}
              <Typography component="label" htmlFor="ai-daily-limit" fontSize={12.5} color="text.secondary" display="block" mb={0.5}>每人每日上限</Typography>
              <InputBase id="ai-daily-limit" autoFocus value={limit} onChange={(e) => { setLimit(e.target.value.replace(/\D/g, '')); setErr(''); }}
                onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false); }}
                endAdornment={<Typography fontSize={13} color="text.secondary" sx={{ whiteSpace: 'nowrap', pl: 1 }}>次</Typography>}
                inputProps={{ 'aria-label': '每人每日上限', inputMode: 'numeric', maxLength: 4 }}
                sx={{ width: '100%', fontSize: 14, height: 36, px: 1.25, borderRadius: 1.5, border: 1, borderColor: err ? 'error.main' : 'primary.main' }} />
              {err && <Typography fontSize={12} color="error" mt={0.5}>{err}</Typography>}
              <Typography fontSize={12} color="text.disabled" mt={0.5}>每次 US$0.01；設為 0 即暫停使用。</Typography>
              <Stack direction="row" gap={1} justifyContent="flex-end" mt={1}>
                <Button size="small" color="inherit" onClick={() => { setEditing(false); setErr(''); }} sx={{ color: 'text.secondary', whiteSpace: 'nowrap' }}>取消</Button>
                <Button size="small" variant="contained" disableElevation disabled={saving} onClick={save} sx={{ whiteSpace: 'nowrap' }}>儲存</Button>
              </Stack>
            </Box>
          ) : (
            <Button size="small" sx={{ mt: 1, px: 0, minWidth: 0 }} onClick={() => { setLimit(String(quota.limit)); setEditing(true); }}>調整每日上限</Button>
          )
        )}
      </Box>
      <Divider />

      <Box sx={{ px: 2, py: 1.75 }}>
        <Button fullWidth variant="contained" size="large" startIcon={<AutoAwesomeOutlined />} disabled={!image || busy || done || !quota || remaining <= 0} onClick={onRun}>
          {done ? '已完成 AI 轉換' : busy ? '轉換中…' : 'AI 轉換（使用 1 次）'}
        </Button>
        {costTwd != null && (
          <Typography fontSize={12} color="text.secondary" mt={0.75} data-testid="ai-cost">{`每次約扣 NT$${costTwd.toFixed(2)} AI 點數（失敗全額退回）`}</Typography>
        )}
        {aiSize && (
          <Typography fontSize={12} color="text.disabled" mt={0.75}>
            {`以 ${aiSize.width}×${aiSize.height} 送出${aiSize.scaled ? '，輸出維持原圖尺寸' : ''}`}
          </Typography>
        )}
        {quota && remaining <= 0 && !done && <Typography fontSize={12.5} color="error" mt={0.75}>今日次數已用完，可改用本機引擎。</Typography>}
      </Box>
    </Box>
  );
}
