// AI 點數明細：加值、預扣、結算、退回、調整、到期失效（新到舊，一次 30 筆，可載入更多）
import { useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import { KIND_LABEL, TOOL_LABEL, fmtTwd } from './wallet';

const PAGE = 30;
const when = (t) => new Date(t).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

export default function WalletLedger({ api, userId = null, refreshKey = 0, maxHeight }) {
  const [rows, setRows] = useState(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    let live = true; setRows(null); setError(null);
    api.wallet.ledger({ userId, limit: PAGE })
      .then((r) => { if (live) { setRows(r); setMore(r.length === PAGE); } })
      .catch((e) => live && setError(e.message || '讀取點數紀錄失敗'));
    return () => { live = false; };
  }, [api, userId, refreshKey]);
  const loadMore = async () => {
    setBusy(true);
    try { const r = await api.wallet.ledger({ userId, before: rows[rows.length - 1].id, limit: PAGE }); setRows((x) => [...x, ...r]); setMore(r.length === PAGE); }
    catch (e) { setError(e.message || '讀取點數紀錄失敗'); } finally { setBusy(false); }
  };
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!rows) return <Stack alignItems="center" py={2}><CircularProgress size={22} /></Stack>;
  if (!rows.length) return <Typography fontSize={13.5} color="text.secondary" py={1}>還沒有點數紀錄</Typography>;
  return (
    <Box>
      <Box component="ul" aria-label="點數紀錄" sx={{ listStyle: 'none', m: 0, p: 0, border: 1, borderColor: 'divider', borderRadius: 2, maxHeight, overflow: maxHeight ? 'auto' : undefined }}>
        {rows.map((r, i) => {
          const amt = Number(r.amount);
          const title = [KIND_LABEL[r.kind] || r.kind, TOOL_LABEL[r.tool]].filter(Boolean).join('・');
          const sub = [when(r.created_at), r.note, r.created_by_name && `由 ${r.created_by_name}`].filter(Boolean).join('・');
          return (
            <Box component="li" key={r.id} sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5, px: 2, py: 1.25, borderTop: i ? 1 : 0, borderColor: 'divider' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography fontSize={14} fontWeight={500}>{title}</Typography>
                <Typography fontSize={12.5} color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{sub}</Typography>
              </Box>
              <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                <Typography fontSize={14} fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums', color: amt > 0 ? 'success.main' : amt < 0 ? 'text.primary' : 'text.secondary' }}>
                  {amt === 0 ? fmtTwd(0) : fmtTwd(amt, { sign: true })}
                </Typography>
                <Typography fontSize={12} color="text.disabled" sx={{ fontVariantNumeric: 'tabular-nums' }}>餘額 {fmtTwd(r.balance_after)}</Typography>
              </Box>
            </Box>
          );
        })}
      </Box>
      {more && <Stack alignItems="center" mt={1.5}><Button onClick={loadMore} disabled={busy}>{busy ? '載入中…' : '載入更多'}</Button></Stack>}
    </Box>
  );
}
