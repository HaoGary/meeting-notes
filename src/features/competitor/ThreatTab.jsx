// 威脅預警（競品威脅分析 P0）
// 事件由 Worker 程式偵測（歷次功能檢核比對、電子發票年增率），AI 只歸納威脅與撰寫說明；可能性、影響、可信度與等級由程式依規則計算。
// 每個威脅都列出依據事件與原始頁面／資料集連結；只出現在最新一次分析的變化標示「潛在」。
import { Fragment, useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, Link, Stack, Typography } from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import ShieldOutlined from '@mui/icons-material/ShieldOutlined';
import { Section } from './OverviewTab';

export const LEVEL = { high: ['高', '#b91c1c', '#fee2e2'], medium: ['中', '#b45309', '#fef3c7'], low: ['低', '#4b5563', '#f3f4f6'] };
export const STATUS = { confirmed: ['已確認', '#1d4ed8', '#dbeafe', '連續兩次分析都觀察到，或來自官方統計'], potential: ['潛在', '#b45309', '#fef3c7', '只在最新一次分析觀察到，可能是擷取範圍不同，需下次分析確認'], inferred: ['AI 推論', '#6d28d9', '#ede9fe', '沒有事件依據，只有 AI 推論'] };
export const CHANGE = { new: '本期新增', upgraded: '升級', downgraded: '降級', unchanged: '' };
export const CATEGORY = { new_feature: '新功能', new_entrant: '新進入者', pricing: '價格策略', exposure: '曝光與流量', user_needs: '使用者需求', industry_trend: '產業趨勢', technology: '技術', regulation: '法規', expansion: '市場擴張', supply_chain: '供應鏈' };
export const FORCE = { rivalry: '現有競爭者', new_entrants: '新進入者', substitutes: '替代品', supplier: '供應商議價', buyer: '顧客議價', environment: '總體環境' };
// 分數區間（與 Worker src/threat/score.js 相同）
export const levelOfScore = (score) => (score >= 15 ? 'high' : score >= 8 ? 'medium' : 'low');

const Tag = ({ c, label, title }) => <Chip size="small" label={label} title={title} sx={{ height: 22, fontSize: 12, fontWeight: 600, borderRadius: 1, color: c[0], bgcolor: c[1], '& .MuiChip-label': { px: 0.75 } }} />;
const No = ({ n, level }) => (
  <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 22, height: 22, px: 0.5, borderRadius: 11, fontSize: 12, fontWeight: 700, color: '#fff', bgcolor: LEVEL[level][1], flex: 'none' }}>{n}</Box>
);
const Row = ({ k, children }) => (
  <Stack direction={{ xs: 'column', sm: 'row' }} gap={{ xs: 0.25, sm: 2 }} alignItems="flex-start">
    <Typography fontSize={13} fontWeight={600} color="text.secondary" sx={{ width: { sm: 72 }, flex: 'none', lineHeight: 1.7 }}>{k}</Typography>
    <Box sx={{ fontSize: 13.5, lineHeight: 1.7, minWidth: 0, overflowWrap: 'anywhere', flex: 1 }}>{children}</Box>
  </Stack>
);
const fmtDay = (t) => (t ? String(t).slice(0, 10).replace(/-/g, '/') : '—');
const eventDate = (e) => (e.dateEstimated ? `${fmtDay(e.occurredFrom)}～${fmtDay(e.occurredAt)}（推估）` : fmtDay(e.occurredAt));

function Evidence({ list }) {
  if (!list?.length) return <Box component="span" color="text.disabled">沒有依據</Box>;
  return list.map((x, i) => (
    <Box key={i} component="span" sx={{ display: 'inline-block', mr: 1.25 }}>
      {x.url ? <Link href={x.url} target="_blank" rel="noopener noreferrer" underline="hover" sx={{ fontSize: 13 }}>{x.label}{x.path && x.type === 'page' ? `（${x.path}）` : ''}</Link> : <span>{x.label}</span>}
      {x.period && <Box component="span" sx={{ color: 'text.secondary', fontSize: 12.5 }}>・{x.period}</Box>}
    </Box>
  ));
}

// 5×5 風險矩陣：縱軸可能性、橫軸影響；格內為威脅編號
function Matrix({ threats }) {
  const at = (l, i) => threats.map((t, k) => ({ t, n: k + 1 })).filter((x) => x.t.likelihood === l && x.t.impact === i);
  return (
    <Box data-testid="ca-threat-matrix" sx={{ maxWidth: 420 }}>
      <Box sx={{ display: 'grid', gridTemplateColumns: '28px repeat(5, minmax(0, 1fr))', gap: '3px' }}>
        {[5, 4, 3, 2, 1].map((l) => (
          <Fragment key={l}>
            <Typography fontSize={12} color="text.secondary" sx={{ alignSelf: 'center', textAlign: 'center' }}>{l}</Typography>
            {[1, 2, 3, 4, 5].map((i) => {
              const lv = levelOfScore(l * i); const items = at(l, i);
              return (
                <Box key={i} title={`可能性 ${l} × 影響 ${i} = ${l * i}（${LEVEL[lv][0]}）`} sx={{ aspectRatio: '1.25', minHeight: 36, borderRadius: 1, bgcolor: LEVEL[lv][2], display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 0.25, p: 0.25 }}>
                  {items.map((x) => <No key={x.t.id} n={x.n} level={x.t.level} />)}
                </Box>
              );
            })}
          </Fragment>
        ))}
        <span />
        {[1, 2, 3, 4, 5].map((i) => <Typography key={i} fontSize={12} color="text.secondary" textAlign="center">{i}</Typography>)}
      </Box>
      <Stack direction="row" justifyContent="space-between" sx={{ pl: '31px', mt: 0.25 }}>
        <Typography fontSize={12} color="text.secondary">縱軸：可能性</Typography>
        <Typography fontSize={12} color="text.secondary">橫軸：影響</Typography>
      </Stack>
    </Box>
  );
}

function ThreatItem({ t, n, events, siteName, open, onToggle }) {
  const evs = t.eventIds.map((id) => events.find((e) => e.id === id)).filter(Boolean);
  const meta = [CATEGORY[t.category], FORCE[t.force], t.siteIds.map(siteName).filter(Boolean).join('、'), t.markets?.map((m) => m.name).join('、')].filter(Boolean).join('・');
  return (
    <Box sx={{ borderTop: '1px solid #eceae6', '&:first-of-type': { borderTop: 0 } }} data-testid="ca-threat-item">
      <Stack component="button" type="button" onClick={onToggle} aria-expanded={open} direction="row" gap={1.25} alignItems="flex-start"
        sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer', px: { xs: 1.5, sm: 2 }, py: 1.5, display: 'flex', gap: 1.25, '&:hover': { bgcolor: '#fafaf9' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
        <Box sx={{ pt: 0.25 }}><No n={n} level={t.level} /></Box>
        <Box flex={1} minWidth={0}>
          <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap">
            <Typography fontSize={14.5} fontWeight={700} sx={{ mr: 0.5 }}>{t.name}</Typography>
            <Tag c={LEVEL[t.level].slice(1)} label={`${LEVEL[t.level][0]}・${t.score}`} title="分數＝可能性 × 影響（由系統依規則計算）" />
            <Tag c={STATUS[t.status].slice(1, 3)} label={STATUS[t.status][0]} title={STATUS[t.status][3]} />
            {CHANGE[t.change] && <Typography fontSize={12.5} fontWeight={600} color={t.change === 'downgraded' ? 'text.secondary' : '#b91c1c'}>{CHANGE[t.change]}{t.previous && t.change !== 'new' ? `（上期 ${LEVEL[t.previous.level][0]}・${t.previous.score}）` : ''}</Typography>}
          </Stack>
          <Typography fontSize={12.5} color="text.secondary" mt={0.25}>{meta}</Typography>
        </Box>
        <ExpandMore sx={{ color: 'text.secondary', transition: 'transform .2s', transform: open ? 'rotate(180deg)' : 'none', mt: 0.25 }} />
      </Stack>
      {open && (
        <Stack gap={0.75} sx={{ px: { xs: 1.5, sm: 2 }, pb: 2, pl: { sm: 6 } }}>
          {t.needsVerification && <Alert severity="warning" sx={{ fontSize: 13, py: 0 }}>待驗證：{t.status === 'potential' ? '依據只在最新一次分析出現，' : ''}請以下方驗證方式確認後再投入資源。</Alert>}
          <Row k="可能影響">{t.impactText || '—'}</Row>
          <Row k="因應策略">{t.strategy || '—'}</Row>
          {!!t.features?.length && <Row k="建議功能">{t.features.join('、')}</Row>}
          <Row k="驗證方式">{t.validation || '—'}</Row>
          <Row k="評分">
            可能性 {t.likelihood} × 影響 {t.impact} ＝ {t.score}・證據可信度 {t.credibility}
            <Box component="ul" sx={{ m: 0, mt: 0.25, pl: 2.25, color: 'text.secondary', fontSize: 12.5 }}>{t.basis.map((b) => <li key={b}>{b}</li>)}</Box>
          </Row>
          <Row k="依據事件">
            <Stack gap={0.75}>
              {evs.map((e) => (
                <Box key={e.id}>
                  <Typography fontSize={13.5}>{e.title}{e.before ? `（${e.before} → ${e.after}）` : e.after ? `（${e.after}）` : ''}</Typography>
                  <Typography fontSize={12.5} color="text.secondary">{eventDate(e)}・{STATUS[e.status][0]}</Typography>
                  <Evidence list={e.evidence} />
                </Box>
              ))}
            </Stack>
          </Row>
          <Row k="首次偵測">{fmtDay(t.firstDetectedAt)}</Row>
        </Stack>
      )}
    </Box>
  );
}

export default function ThreatTab({ api, project: p, ctl = {} }) {
  const [data, setData] = useState(null);
  const [history, setHistory] = useState([]);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState({});
  const [showMethod, setShowMethod] = useState(false);
  const load = useCallback(async () => {
    try {
      const [d, h] = await Promise.all([api.threats(p.id), api.threatHistory(p.id)]);
      setData(d); setHistory(h); setErr(null);
    } catch (e) { setErr(e); }
  }, [api, p.id]);
  useEffect(() => { load(); }, [load, p.status, p.runNo]);

  const siteName = (id) => p.sites.find((s) => s.id === id)?.name;
  const action = ctl.canRun && (
    <Button size="small" variant={data?.run ? 'outlined' : 'contained'} startIcon={ctl.running ? <CircularProgress size={14} /> : <ShieldOutlined />} disabled={ctl.running || !!ctl.disabledReason || err?.code === 'DB_OUTDATED'}
      onClick={ctl.onRun} title={ctl.disabledReason || ''} data-testid="ca-threat-run">
      {ctl.running ? '分析中' : data?.run ? '重新分析威脅' : '分析威脅'}
    </Button>
  );
  if (!data && !err) return <CircularProgress size={24} />;
  const threats = data?.threats || [];
  const events = data?.events || [];
  const run = data?.run;
  const count = (lv) => threats.filter((t) => t.level === lv).length;
  const pad = { px: { xs: 1.5, sm: 2 }, py: { xs: 1.5, sm: 2 } };

  return (
    <Stack gap={2} data-testid="ca-threats">
      <Section title="威脅預警" extra={action}>
        <Box sx={pad}>
          {err && <Alert severity={err.code === 'DB_OUTDATED' ? 'warning' : 'error'} action={err.code === 'DB_OUTDATED' ? null : <Button color="inherit" size="small" onClick={load}>重新載入</Button>}>{err.message}</Alert>}
          {data?.lastRun?.status === 'failed' && <Alert severity="error" sx={{ mb: 1.5, fontSize: 13 }}>第 {data.lastRun.runNo} 次威脅分析失敗：{data.lastRun.error || '原因不明'}{run ? `（以下為第 ${run.runNo} 次的結果）` : ''}</Alert>}
          {data && !run && (
            <Typography fontSize={13.5} lineHeight={1.8} color="text.secondary">
              {ctl.running ? '威脅分析進行中，完成後會顯示在這裡。' : '比對歷次分析的功能檢核找出競品新增或強化的功能，並結合已確認產業的電子發票統計，整理成威脅與因應建議。需要至少兩次以 Worker 0.25.1 以後版本完成的 AI 分析（較早的分析判定方式不同，無法區分是網站改版還是分析方式改變，不納入比對）。'}
              {!ctl.running && ctl.disabledReason ? `（${ctl.disabledReason}）` : ''}
            </Typography>
          )}
          {run && (
            <Stack direction={{ xs: 'column', md: 'row' }} gap={{ xs: 2, md: 4 }} alignItems={{ md: 'flex-start' }}>
              <Box flex={1} minWidth={0}>
                <Typography fontSize={14} lineHeight={1.8}>
                  {threats.length ? <>目前有 <b>{threats.length}</b> 個威脅：高 {count('high')}、中 {count('medium')}、低 {count('low')}{run.newCount || run.upgradedCount ? `；本期新增 ${run.newCount}、升級 ${run.upgradedCount}` : ''}。</> : '這次沒有偵測到需要注意的威脅。'}
                </Typography>
                <Typography fontSize={12.5} color="text.secondary" mt={0.5}>第 {run.runNo} 次威脅分析・依第 {run.analysisRunNo} 次競品分析・{fmtDay(run.finishedAt)}・事件 {run.eventCount} 個</Typography>
                <Stack direction="row" gap={0.75} flexWrap="wrap" mt={1.25}>
                  {Object.entries(STATUS).map(([k, v]) => <Tag key={k} c={v.slice(1, 3)} label={v[0]} title={v[3]} />)}
                </Stack>
                <Typography fontSize={12.5} color="text.secondary" mt={1} lineHeight={1.7}>等級由系統依規則計算（分數＝可能性 × 影響；高 15–25、中 8–14、低 1–7），AI 只負責歸納威脅與撰寫建議。</Typography>
              </Box>
              {!!threats.length && <Matrix threats={threats} />}
            </Stack>
          )}
        </Box>
      </Section>

      {!!threats.length && (
        <Section title={`威脅清單（${threats.length}）`}>
          {threats.map((t, i) => <ThreatItem key={t.id} t={t} n={i + 1} events={events} siteName={siteName} open={!!open[t.id]} onToggle={() => setOpen((o) => ({ ...o, [t.id]: !o[t.id] }))} />)}
        </Section>
      )}

      {!!events.length && (
        <Section title={`事件時間軸（${events.length}）`}>
          <Box sx={pad}>
            <Typography fontSize={12.5} color="text.secondary" mb={1.25} lineHeight={1.7}>功能變化只認「穩定的升級」：之前每次分析都沒有、之後每次都維持；判定有起伏（例如有→沒有→有）的不列入。發生日期以前後兩次分析的日期推估；只出現在最新一次的變化列為「潛在」。</Typography>
            <Stack gap={1.5} data-testid="ca-threat-events">
              {events.map((e) => (
                <Stack key={e.id} direction={{ xs: 'column', sm: 'row' }} gap={{ xs: 0.25, sm: 2 }}>
                  <Typography fontSize={12.5} color="text.secondary" sx={{ width: { sm: 190 }, flex: 'none', lineHeight: 1.8, fontVariantNumeric: 'tabular-nums' }}>{eventDate(e)}</Typography>
                  <Box minWidth={0} flex={1}>
                    <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap">
                      <Typography fontSize={13.5} fontWeight={600}>{e.title}</Typography>
                      <Tag c={STATUS[e.status].slice(1, 3)} label={STATUS[e.status][0]} title={STATUS[e.status][3]} />
                    </Stack>
                    {(e.before || e.after) && <Typography fontSize={13} color="text.secondary">{e.before ? `${e.before} → ${e.after}` : e.after}{e.detail?.note ? `（${e.detail.note}）` : ''}</Typography>}
                    <Box mt={0.25}><Evidence list={e.evidence} /></Box>
                  </Box>
                </Stack>
              ))}
            </Stack>
          </Box>
        </Section>
      )}

      {history.length >= 2 && (
        <Section title="各期威脅數">
          <Stack gap={0.75} sx={pad} data-testid="ca-threat-history">
            {history.map((h) => {
              const max = Math.max(...history.map((x) => x.high + x.medium + x.low), 1);
              return (
                <Stack key={h.runNo} direction="row" gap={1.5} alignItems="center">
                  <Typography fontSize={12.5} color="text.secondary" sx={{ width: 120, flex: 'none' }}>第 {h.runNo} 次・{fmtDay(h.finishedAt)}</Typography>
                  <Stack direction="row" sx={{ flex: 1, height: 14, gap: '2px' }} title={`高 ${h.high}、中 ${h.medium}、低 ${h.low}`}>
                    {['high', 'medium', 'low'].map((lv) => h[lv] > 0 && <Box key={lv} sx={{ width: `${(h[lv] / max) * 100}%`, bgcolor: LEVEL[lv][1], borderRadius: '2px', opacity: lv === 'low' ? 0.55 : 1 }} />)}
                  </Stack>
                  <Typography fontSize={12.5} sx={{ width: 120, flex: 'none', fontVariantNumeric: 'tabular-nums' }}>高 {h.high}・中 {h.medium}・低 {h.low}</Typography>
                </Stack>
              );
            })}
          </Stack>
        </Section>
      )}

      {data && (
        <Section title="資料來源與評分方式" open={showMethod} onToggle={() => setShowMethod((v) => !v)}>
          <Stack gap={1} sx={pad}>
            {data.sources.map((s) => (
              <Row key={s.key} k={`等級 ${s.tier}`}>
                {s.url ? <Link href={s.url} target="_blank" rel="noopener noreferrer" underline="hover">{s.name}</Link> : s.name}
                <Typography fontSize={12.5} color="text.secondary">{s.method}{s.license ? `・${s.license}` : ''}</Typography>
              </Row>
            ))}
            <Typography fontSize={12.5} color="text.secondary" lineHeight={1.8} mt={0.5}>
              可能性：已確認事件 5、只在最新一次分析觀察到 3、單一來源潛在事件 2、只有 AI 推論 1。
              影響：基礎 1，產業重要功能、我方未完整提供、兩個以上競品或產業層級、變化幅度大各加 1（最高 5）。
              證據可信度：依最佳來源等級，多個來源加 1；可信度 2 以下最高只列為中並標示待驗證。
              新聞提及次數或搜尋熱度不視為市場占有率。
            </Typography>
          </Stack>
        </Section>
      )}
    </Stack>
  );
}
