// 智慧防詐查詢：簡訊對話分析、網址查詢
// - 簡訊原文不保存；結果分「規則判斷」與「AI 判讀」，AI 引用的句子都來自原文
// - 網址不會被開啟；只比對政府涉詐網址清單、網域註冊日期、網址特徵與公開資料
// - 沒有任何訊號時顯示「資料不足」，不顯示安全
import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, IconButton, InputAdornment, Link, Paper, Stack, TextField, Typography } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import OpenInNew from '@mui/icons-material/OpenInNew';
import PhoneOutlined from '@mui/icons-material/PhoneOutlined';
import LinkIcon from '@mui/icons-material/Link';
import Close from '@mui/icons-material/Close';
import { fmtTwd, notifyWallet } from '../../features/wallet/wallet';
import { CAT_LABEL, Card, OFFICIAL_165, Overview, SOURCE, Stat, when } from './fraudUi';

const chip = { height: 22, fontSize: 12 };
const TEXT_MAX = 2000;

function Conclusion({ c, notes, aiLabel = 'AI 分析' }) {
  return (
    <Card title="結論與建議" action={<Chip size="small" variant="outlined" label={c.ai ? aiLabel : '規則判斷'} sx={chip} />}>
      <Typography fontSize={14.5} sx={{ overflowWrap: 'anywhere' }} data-testid="fraud-summary">{c.summary}</Typography>
      <Typography fontSize={14} color="text.secondary" mt={1}>{c.advice}</Typography>
      {!!notes?.length && (
        <Box component="ul" sx={{ m: 0, mt: 1.5, pl: 2.25, color: 'text.secondary', fontSize: 12.5, '& li + li': { mt: 0.25 } }}>
          {notes.map((n) => <li key={n}>{n}</li>)}
        </Box>
      )}
    </Card>
  );
}

function Verify165() {
  return (
    <Card title="官方查證">
      <Typography fontSize={13.5} color="text.secondary" mb={1.5}>以警政署 165 全民防騙網或 165 專線的資料為準。</Typography>
      <Stack direction={{ xs: 'column', sm: 'row', md: 'column', lg: 'row' }} gap={1}>
        <Button variant="outlined" href={OFFICIAL_165} target="_blank" rel="noopener noreferrer" endIcon={<OpenInNew />} sx={{ flex: 1 }}>165 全民防騙網</Button>
        <Button variant="outlined" color="inherit" href="tel:165" startIcon={<PhoneOutlined />} sx={{ flex: 1 }}>撥打 165</Button>
      </Stack>
    </Card>
  );
}

const Types = ({ types }) => (types.length
  ? <Stack direction="row" gap={0.5} flexWrap="wrap">{types.map((t) => <Chip key={t.key} size="small" label={t.label} sx={{ ...chip, bgcolor: 'background.paper' }} />)}</Stack>
  : <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500, fontSize: 13.5 }}>無</Box>);

// 系統管理員：近 30 天簡訊分析的手法統計（不含原文與查詢者）
function Trends({ api }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { api.fraud.trends().then(setD).catch((e) => setErr(e.message || '讀取失敗')); }, [api]);
  return (
    <Card title="近 30 天常見手法" action={<Chip size="small" variant="outlined" label="系統管理員" sx={chip} />}>
      {err ? <Alert severity="error">{err}</Alert> : !d ? <Stack alignItems="center" py={1}><CircularProgress size={18} /></Stack> : !d.total ? (
        <Typography fontSize={13.5} color="text.secondary">最近 30 天還沒有簡訊分析紀錄。</Typography>
      ) : (
        <Stack gap={1.5}>
          <Typography fontSize={13} color="text.secondary">共分析 {d.total} 則；{['high', 'medium', 'low'].map((k) => d.levels?.[k] ? `${{ high: '高風險', medium: '中風險', low: '低風險訊號' }[k]} ${d.levels[k]}` : null).filter(Boolean).join('・') || '皆無明顯詐騙特徵'}</Typography>
          {!!d.tactics.length && (
            <Stack component="ul" aria-label="手法統計" gap={0.75} sx={{ listStyle: 'none', m: 0, p: 0 }}>
              {d.tactics.map((t) => {
                const pct = Math.round((t.count / d.tactics[0].count) * 100);
                return (
                  <Box component="li" key={t.key} sx={{ display: 'grid', gridTemplateColumns: '7.5em 1fr 2.5em', alignItems: 'center', gap: 1, fontSize: 13 }}>
                    <span>{CAT_LABEL[t.key] || t.key}</span>
                    <Box sx={{ height: 8, borderRadius: 4, bgcolor: 'action.hover', overflow: 'hidden' }}><Box sx={{ width: `${pct}%`, height: 1, bgcolor: 'primary.main', borderRadius: 4 }} /></Box>
                    <Box component="span" sx={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{t.count}</Box>
                  </Box>
                );
              })}
            </Stack>
          )}
          {!!d.notes.length && (
            <Box>
              <Typography fontSize={13} fontWeight={600} mb={0.75}>AI 辨識的手法摘要</Typography>
              <Stack component="ul" aria-label="手法摘要" gap={0.5} sx={{ listStyle: 'none', m: 0, p: 0 }}>
                {d.notes.slice(0, 10).map((n, i) => (
                  <Box component="li" key={`${n.at}${i}`} sx={{ fontSize: 13, display: 'flex', gap: 1 }}>
                    <Box component="span" sx={{ flex: 1, overflowWrap: 'anywhere' }}>{n.note}</Box>
                    <Box component="span" sx={{ color: 'text.secondary', flex: 'none', fontSize: 12 }}>{when(n.at).split(' ')[0]}</Box>
                  </Box>
                ))}
              </Stack>
            </Box>
          )}
        </Stack>
      )}
    </Card>
  );
}

function TextResult({ r, onPhone, onUrl }) {
  return (
    <Stack gap={2} data-testid="fraud-result">
      {r.aiError && <Alert severity="warning">{r.aiError}</Alert>}
      <Overview level={r.level} levelLabel={r.levelLabel} score={r.score} caption="簡訊／對話分析" title={r.ai ? r.ai.likelihoodLabel : `${r.flags.length} 項可疑特徵`}
        subtitle={r.ai?.pattern || null}
        footer={r.wallet && <Typography fontSize={12} color="text.secondary" mt={1.5}>本次分析扣 {fmtTwd(r.wallet.charged)}（餘額 {fmtTwd(r.wallet.balance)}）。</Typography>}>
        <Stat label="規則特徵">{r.flags.length} 項</Stat>
        <Stat label="AI 判讀">{r.ai ? r.ai.likelihoodLabel : '未使用'}</Stat>
        <Stat label="電話／網址">{r.phones.length}／{r.urls.length}</Stat>
        <Stat label="疑似類型"><Types types={r.types} /></Stat>
      </Overview>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 3fr) minmax(0, 2fr)' }, gap: 2, alignItems: 'start' }}>
        <Stack gap={2} minWidth={0}>
          <Conclusion c={r.conclusion} notes={r.notes} />
          <Card title={`可疑特徵（${r.flags.length + (r.ai?.redFlags.length || 0)}）`}>
            {!r.flags.length && !r.ai?.redFlags.length ? <Typography fontSize={13.5} color="text.secondary">沒有發現常見的詐騙特徵。這不代表訊息安全。</Typography> : (
              <Stack component="ul" aria-label="可疑特徵" gap={1} sx={{ listStyle: 'none', m: 0, p: 0 }}>
                {r.flags.map((f) => (
                  <Box component="li" key={f.key} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, p: 1.25 }}>
                    <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap">
                      <Chip size="small" variant="outlined" label="規則" sx={chip} /><Typography fontSize={14} fontWeight={600}>{f.label}</Typography>
                    </Stack>
                    <Typography fontSize={13} color="text.secondary" mt={0.5} sx={{ overflowWrap: 'anywhere' }}>「{f.quote}」</Typography>
                  </Box>
                ))}
                {r.ai?.redFlags.map((f, i) => (
                  <Box component="li" key={`ai${i}`} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, p: 1.25 }}>
                    <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap">
                      <Chip size="small" color="primary" variant="outlined" label="AI 判讀" sx={chip} /><Typography fontSize={14} fontWeight={600}>{f.why}</Typography>
                    </Stack>
                    <Typography fontSize={13} color="text.secondary" mt={0.5} sx={{ overflowWrap: 'anywhere' }}>「{f.quote}」</Typography>
                  </Box>
                ))}
              </Stack>
            )}
          </Card>
        </Stack>
        <Stack gap={2} minWidth={0}>
          <Card title="訊息中的電話與網址">
            {!r.phones.length && !r.urls.length ? <Typography fontSize={13.5} color="text.secondary">訊息中沒有電話或網址。</Typography> : (
              <Stack gap={1}>
                {r.phones.map((p) => (
                  <Stack key={p.e164} direction="row" alignItems="center" gap={1} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, px: 1.25, py: 0.75 }}>
                    <PhoneOutlined fontSize="small" color="action" />
                    <Typography fontSize={14} flex={1} sx={{ fontVariantNumeric: 'tabular-nums' }}>{p.national}</Typography>
                    {p.reports > 0 && <Chip size="small" color="warning" label={`通報 ${p.reports}`} sx={chip} />}
                    <Button size="small" onClick={() => onPhone(p.e164)}>查詢</Button>
                  </Stack>
                ))}
                {r.urls.map((u) => (
                  <Stack key={u.href} direction="row" alignItems="center" gap={1} sx={{ border: 1, borderColor: u.blocked ? '#fecaca' : 'divider', bgcolor: u.blocked ? '#fef2f2' : undefined, borderRadius: 1.5, px: 1.25, py: 0.75 }}>
                    <LinkIcon fontSize="small" color="action" />
                    <Box flex={1} minWidth={0}>
                      <Typography fontSize={14} sx={{ overflowWrap: 'anywhere' }}>{u.host}</Typography>
                      {u.blocked && <Typography fontSize={12} sx={{ color: '#b91c1c' }}>列於「{u.blocked}」</Typography>}
                    </Box>
                    <Button size="small" onClick={() => onUrl(u.href)}>查詢</Button>
                  </Stack>
                ))}
                <Typography fontSize={12} color="text.secondary">請勿直接點開訊息中的網址或回撥電話。</Typography>
              </Stack>
            )}
          </Card>
          <Verify165 />
        </Stack>
      </Box>
    </Stack>
  );
}

export function TextTab({ api, isAdmin, onPhone, onUrl }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState(null);
  const [runs, setRuns] = useState(0);
  const submit = async (e) => {
    e?.preventDefault();
    if (text.trim().length < 4 || busy) return;
    setBusy(true); setErr('');
    try { const r = await api.fraud.text(text); setResult(r); setRuns((n) => n + 1); if (r.wallet) notifyWallet(r.wallet); }
    catch (x) { setErr(x.message || '分析失敗'); setResult(null); if (x.status === 402) notifyWallet(); }
    finally { setBusy(false); }
  };
  return (
    <Stack gap={2}>
      <Paper variant="outlined" component="form" onSubmit={submit} sx={{ borderRadius: 2, p: { xs: 1.5, sm: 2 } }}>
        <TextField fullWidth multiline minRows={4} maxRows={12} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="貼上可疑的簡訊、LINE 或社群對話內容"
          slotProps={{ htmlInput: { 'aria-label': '簡訊或對話內容', maxLength: TEXT_MAX } }} />
        <Stack direction={{ xs: 'column-reverse', sm: 'row' }} alignItems={{ sm: 'center' }} gap={1} mt={1}>
          <Typography fontSize={12} color="text.secondary" flex={1}>原文不會保存，送 AI 前會先遮蔽電話、帳號、身分證與 Email。每次分析扣 AI 點數。（{text.length}／{TEXT_MAX}）</Typography>
          <Stack direction="row" gap={1}>
            {text && <Button color="inherit" onClick={() => { setText(''); setResult(null); setErr(''); }}>清除</Button>}
            <Button type="submit" variant="contained" disabled={text.trim().length < 4 || busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <SearchIcon />} sx={{ px: 3 }}>{busy ? '分析中…' : '分析'}</Button>
          </Stack>
        </Stack>
      </Paper>
      {err && <Alert severity="error">{err}</Alert>}
      {result && <TextResult r={result} onPhone={onPhone} onUrl={onUrl} />}
      {isAdmin && <Trends key={runs} api={api} />}
    </Stack>
  );
}

function UrlResult({ r }) {
  return (
    <Stack gap={2} data-testid="fraud-result">
      {r.searchError && <Alert severity="warning">{r.searchError}</Alert>}
      <Overview level={r.level} levelLabel={r.levelLabel} score={r.score} caption={r.url.domain !== r.url.host ? `主網域 ${r.url.domain}` : '網域'}
        title={r.url.hostUnicode} subtitle={r.url.hostUnicode !== r.url.host ? `實際網域：${r.url.host}` : r.url.href}
        footer={r.wallet && <Typography fontSize={12} color="text.secondary" mt={1.5}>本次查詢扣 {fmtTwd(r.wallet.charged)}（餘額 {fmtTwd(r.wallet.balance)}）；24 小時內再查同一網域不扣點。</Typography>}>
        <Stat label="政府涉詐清單">{r.blocklist.length ? <Box component="span" sx={{ color: '#b91c1c' }}>已列入</Box> : '未列入'}</Stat>
        <Stat label="網址特徵">{r.signals.length} 項</Stat>
        <Stat label="網域註冊日期"><Box component="span" sx={{ fontSize: 13.5 }}>{r.registered || '無法取得'}</Box></Stat>
        <Stat label="最近更新"><Box component="span" sx={{ fontSize: 13.5 }}>{when(r.searchedAt)}</Box>{r.cached && <Chip size="small" label="快取" sx={{ ml: 0.75, height: 20, fontSize: 11 }} />}</Stat>
      </Overview>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 3fr) minmax(0, 2fr)' }, gap: 2, alignItems: 'start' }}>
        <Stack gap={2} minWidth={0}>
          <Conclusion c={{ ...r.conclusion, ai: false }} notes={r.notes} />
          <Card title={`網址特徵（${r.signals.length}）`}>
            {r.signals.length ? (
              <Stack component="ul" aria-label="網址特徵" gap={1} sx={{ listStyle: 'none', m: 0, p: 0 }}>
                {r.signals.map((x) => (
                  <Box component="li" key={x.key + x.label} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, p: 1.25 }}>
                    <Typography fontSize={14} fontWeight={600}>{x.label}</Typography>
                    <Typography fontSize={12.5} color="text.secondary" mt={0.25} sx={{ overflowWrap: 'anywhere' }}>{x.detail}</Typography>
                  </Box>
                ))}
              </Stack>
            ) : <Typography fontSize={13.5} color="text.secondary">沒有發現常見的可疑網址特徵。</Typography>}
            {r.rdapError && <Typography fontSize={12.5} color="text.secondary" mt={1}>網域註冊日期：{r.rdapError}</Typography>}
          </Card>
          <Card title={`公開資料（${r.evidence.length}）`}>
            {r.evidence.length ? (
              <Stack gap={1.25}>
                {r.evidence.map((e) => (
                  <Box key={e.url} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, p: 1.5 }}>
                    <Chip size="small" color={SOURCE[e.category].color} variant={e.category === 'official' ? 'filled' : 'outlined'} label={SOURCE[e.category].label} sx={{ ...chip, mb: 0.5 }} />
                    <Box><Link href={e.url} target="_blank" rel="noopener noreferrer nofollow" underline="hover" sx={{ fontSize: 14, fontWeight: 500, overflowWrap: 'anywhere', display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>{e.title || e.domain}<OpenInNew sx={{ fontSize: 14 }} /></Link></Box>
                    <Typography fontSize={12.5} color="text.secondary" mt={0.25}>{[e.domain, e.date || '日期不明', e.reason].filter(Boolean).join('・')}</Typography>
                  </Box>
                ))}
              </Stack>
            ) : <Typography fontSize={13.5} color="text.secondary">沒有找到提到這個網域涉詐的公開資料。</Typography>}
          </Card>
        </Stack>
        <Stack gap={2} minWidth={0}>
          <Card title="政府涉詐網址清單">
            {r.blocklist.length ? (
              <Stack gap={1}>
                {r.blocklist.map((b) => (
                  <Box key={b.domain + b.source} sx={{ border: 1, borderColor: '#fecaca', bgcolor: '#fef2f2', borderRadius: 1.5, p: 1.25 }}>
                    <Chip size="small" color="primary" label="官方紀錄" sx={{ ...chip, mb: 0.5 }} />
                    <Typography fontSize={14} fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{b.domain}</Typography>
                    <Typography fontSize={12.5} color="text.secondary">{[b.label, b.listedOn && `停止解析 ${b.listedOn}`].filter(Boolean).join('・')}</Typography>
                    <Link href={b.sourcePage} target="_blank" rel="noopener noreferrer" underline="hover" fontSize={12.5} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>{b.sourceLabel}<OpenInNew sx={{ fontSize: 13 }} /></Link>
                  </Box>
                ))}
              </Stack>
            ) : <Typography fontSize={13.5} color="text.secondary">沒有列在政府清單中。新的詐騙網址可能還沒被收錄。</Typography>}
            {!!r.sources?.length && (
              <Box component="ul" sx={{ m: 0, mt: 1.5, pl: 2.25, color: 'text.secondary', fontSize: 12, '& li + li': { mt: 0.25 } }}>
                {r.sources.map((s) => <li key={s.source}>{s.label}：{s.syncedAt ? `${when(s.syncedAt)} 更新` : '尚未同步'}{s.rows ? `，${s.rows.toLocaleString()} 筆` : ''}{s.error ? `（${s.error}）` : ''}</li>)}
              </Box>
            )}
          </Card>
          <Verify165 />
        </Stack>
      </Box>
    </Stack>
  );
}

export function UrlTab({ api, request }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState(null);
  const run = async (value) => {
    if (!value.trim()) return;
    setBusy(true); setErr('');
    try { const r = await api.fraud.url(value.trim()); setResult(r); if (r.wallet) notifyWallet(r.wallet); }
    catch (x) { setErr(x.message || '查詢失敗'); setResult(null); if (x.status === 402) notifyWallet(); }
    finally { setBusy(false); }
  };
  // 從簡訊分析一鍵帶入
  useEffect(() => { if (request?.value) { setQ(request.value); run(request.value); } }, [request?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Stack gap={2}>
      <Paper variant="outlined" component="form" onSubmit={(e) => { e.preventDefault(); if (!busy) run(q); }} sx={{ borderRadius: 2, p: { xs: 1.5, sm: 2 } }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
          <TextField fullWidth value={q} onChange={(e) => setQ(e.target.value)} placeholder="貼上網址或網域，例如 https://example.com/login"
            slotProps={{ htmlInput: { 'aria-label': '網址', inputMode: 'url', maxLength: 2048, autoComplete: 'off', spellCheck: false },
              input: { startAdornment: <InputAdornment position="start"><LinkIcon fontSize="small" /></InputAdornment>,
                endAdornment: q && <InputAdornment position="end"><IconButton size="small" aria-label="清除" onClick={() => { setQ(''); setResult(null); setErr(''); }}><Close fontSize="small" /></IconButton></InputAdornment> } }} />
          <Button type="submit" variant="contained" disabled={!q.trim() || busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <SearchIcon />} sx={{ flex: 'none', px: 3 }}>{busy ? '查詢中…' : '查詢'}</Button>
        </Stack>
        <Typography fontSize={12} color="text.secondary" mt={1}>系統不會開啟網址，只比對政府涉詐網址清單、網域註冊日期與網址特徵。首次查詢扣 AI 點數；24 小時內再查同一網域不扣點。</Typography>
      </Paper>
      {err && <Alert severity="error">{err}</Alert>}
      {result && <UrlResult r={result} />}
    </Stack>
  );
}
