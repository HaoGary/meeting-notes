// 報告頁：核心結論（報告 Agent 的二次分析結果）。Notion 頁面風格的文件，讓讀者 30 秒內掌握重點
// - 只列 3–5 項最重要的結論（差異、影響、風險、機會），每項 1–2 句；關鍵詞與數字以粗體標示
// - 每一項附依據（截圖、市場指標、新聞、威脅預警）；推論另外標示；排序、去重、依據檢查由 Worker 程式處理
// - Worker 0.45.0 起產生 v3（findings）；舊報告（v2 的洞察／風險／機會、v1 的核心發現）只取有事實或推論依據的前 5 項，待驗證的不列
import { Fragment } from 'react';
import { Box, Link, Stack, Typography } from '@mui/material';
import { hostOf } from './constants';

export const MAX_FINDINGS = 5;
// 舊報告轉成核心結論：只用 AI 已產生的內容（不另外推論），待驗證（hypothesis）的不列
export function coreFindings(d) {
  if (!d || d.insufficient) return [];
  if (d.v === 3) return (d.findings || []).slice(0, MAX_FINDINGS);
  const ok = (x) => x && x.basis !== 'hypothesis' && x.type !== 'hypothesis';
  if (d.v === 2) {
    const pick = (list, kind, body, n) => (list || []).filter(ok).slice(0, n).map((x) => ({ kind, text: `**${x.title}**：${body(x)}`, basis: x.basis, sources: x.sources || [], urgency: x.urgency || null }));
    return [...pick(d.risks?.filter((x) => x.urgency === 'high'), '風險', (x) => x.detail, 1), ...pick(d.insights, '差異', (x) => x.point, 3), ...pick(d.risks?.filter((x) => x.urgency !== 'high'), '風險', (x) => x.detail, 1), ...pick(d.opportunities, '機會', (x) => x.detail, 1)].slice(0, MAX_FINDINGS);
  }
  return (d.findings || []).filter(ok).slice(0, MAX_FINDINGS).map((x) => ({ kind: '影響', text: x.text, basis: x.type, sources: x.sources || [] }));
}
// v3 一律顯示（沒有通過依據檢查的結論時說明）；舊報告有可用的結論才顯示，否則改用完整報告版面
export const usableDigest = (d) => !!(d && !d.insufficient && (d.v === 3 || coreFindings(d).length > 0));

// Notion 色彩（文字、次要文字、分隔線）與標籤色
const N = { text: '#37352f', muted: '#787774', line: '#e9e9e7' };
const KIND = { 差異: ['#337ea9', '#e7f3f8'], 影響: ['#9065b0', '#f4f0f7'], 風險: ['#d44c47', '#fdebec'], 機會: ['#448361', '#edf3ec'] };
const Pill = ({ label, c }) => <Box component="span" sx={{ display: 'inline-block', px: '6px', borderRadius: '3px', fontSize: 13, lineHeight: '20px', fontWeight: 500, color: c[0], bgcolor: c[1], mr: 0.75, whiteSpace: 'nowrap', verticalAlign: '1px' }}>{label}</Box>;
// **粗體** → <b>
export const Bold = ({ text }) => String(text || '').split(/\*\*(.+?)\*\*/g).map((t, i) => (i % 2 ? <b key={i}>{t}</b> : <Fragment key={i}>{t}</Fragment>));

// 依據：截圖（可放大）、市場指標（財政部／內政部）、新聞（連結）、威脅預警
function Sources({ list = [], ev, sites, onGoThreats }) {
  if (!list.length) return null;
  const siteName = (id) => sites.find((s) => s.id === id)?.name || '';
  const btn = { fontSize: 'inherit', verticalAlign: 'baseline', color: 'inherit', textDecorationColor: '#d3d1cb' };
  const seen = {}; // 同一網站的第 2 張以後只顯示編號（避免重複的網站名稱）
  const parts = list.map((s, i) => {
    if (s.type === 'page') {
      const k = s.siteId || ''; seen[k] = (seen[k] || 0) + 1;
      const label = seen[k] > 1 ? `截圖 ${seen[k]}` : `${siteName(s.siteId) || '頁面'}截圖`;
      return ev?.hasPage(s.pageId)
        ? <Link key={i} component="button" type="button" underline="always" onClick={() => ev.show(s)} aria-label={`${siteName(s.siteId) || '頁面'}截圖 ${seen[k]}`} sx={btn}>{label}</Link>
        : <span key={i}>{label}</span>;
    }
    if (s.type === 'metric') return <span key={i} title={`${s.label} ${s.text}`}>{/內政部/.test(s.source || '') ? '內政部' : '財政部'}・{String(s.label || '').split('・').pop()}</span>;
    if (s.type === 'news' || s.type === 'link') return s.url ? <Link key={i} href={s.url} target="_blank" rel="noopener noreferrer" underline="always" title={s.title || ''} sx={btn}>{s.domain || hostOf(s.url) || '新聞'}</Link> : <span key={i}>{s.domain || '新聞'}</span>;
    if (s.type === 'threat') return onGoThreats ? <Link key={i} component="button" type="button" underline="always" onClick={onGoThreats} sx={btn}>威脅預警</Link> : <span key={i}>威脅預警</span>;
    return null;
  }).filter(Boolean);
  return (
    <Box component="span" sx={{ fontSize: 13.5, color: N.muted, ml: 0.75 }} data-testid="ca-digest-sources">
      {parts.map((p, i) => <Fragment key={i}>{i > 0 && '・'}{p}</Fragment>)}
    </Box>
  );
}

export default function ReportDigest({ digest: d, project: p, ev, createdAt, onGoThreats, tabs = [], onGo }) {
  const sites = p.sites || [];
  const list = coreFindings(d);
  const time = createdAt ? new Date(createdAt).toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
  return (
    <Box component="article" id="ca-report" aria-label={`${p.name} 核心結論`} data-testid="ca-digest"
      sx={{ bgcolor: '#fff', border: 1, borderColor: 'divider', borderRadius: { xs: 0, sm: 1 }, borderLeftWidth: { xs: 0, sm: 1 }, borderRightWidth: { xs: 0, sm: 1 }, mx: { xs: -1.5, sm: 'auto' }, width: { xs: 'auto', sm: '100%' }, maxWidth: 1080,
        fontFamily: 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans TC", sans-serif', '@media print': { border: 0 } }}>
      <Box sx={{ maxWidth: 760, mx: 'auto', px: 'clamp(20px, 6vw, 96px)', pt: 'clamp(28px, 5vw, 56px)', pb: 'clamp(28px, 5vw, 64px)', boxSizing: 'content-box' }}>
        {p.demo && <Typography fontSize={13} color={N.muted} mb={0.5}>示範資料</Typography>}
        <Typography component="h1" sx={{ fontSize: { xs: 28, sm: 36 }, fontWeight: 700, lineHeight: 1.25, color: N.text }}>{p.name}</Typography>
        <Typography sx={{ fontSize: 14, color: N.muted, mt: 1 }} data-testid="ca-digest-props">{time}・{sites.map((s) => `${s.name}${s.isOwn && !s.name.includes('我方') ? '（我方）' : ''}`).join('、')}</Typography>
        <Typography component="h2" sx={{ fontSize: { xs: 21, sm: 24 }, fontWeight: 600, lineHeight: 1.3, color: N.text, mt: { xs: 3, sm: 4 }, mb: 1.5 }}>核心結論</Typography>
        {list.length ? (
          <Stack component="ol" gap={1.75} sx={{ m: 0, pl: 3 }} data-testid="ca-digest-findings">
            {list.map((x, i) => (
              <Box component="li" key={i} sx={{ fontSize: 16.5, lineHeight: 1.7, color: N.text, pl: 0.25, '& b': { fontWeight: 700 } }}>
                {KIND[x.kind] && <Pill label={x.kind} c={KIND[x.kind]} />}
                <Bold text={x.text} />
                {x.basis === 'inference' && <Box component="span" sx={{ fontSize: 13.5, color: N.muted, ml: 0.5 }}>（推論）</Box>}
                <Sources list={x.sources} ev={ev} sites={sites} onGoThreats={onGoThreats} />
              </Box>
            ))}
          </Stack>
        ) : <Typography sx={{ fontSize: 16, color: N.muted }}>這次的分析資料沒有足夠依據形成核心結論，請到各分頁查看分析內容。</Typography>}
        {/* 各分頁結論：每個分頁一句（沿用各分頁的結論），點分頁名稱前往 */}
        {tabs.length > 0 && (<>
          <Typography component="h2" sx={{ fontSize: { xs: 19, sm: 21 }, fontWeight: 600, lineHeight: 1.3, color: N.text, mt: { xs: 3.5, sm: 4.5 }, mb: 1 }}>各分頁結論</Typography>
          <Box component="dl" sx={{ m: 0 }} data-testid="ca-digest-tabs">
            {tabs.map((t) => (
              <Stack key={t.key} direction={{ xs: 'column', sm: 'row' }} gap={{ xs: 0.25, sm: 1.5 }} sx={{ py: 1, borderTop: `1px solid ${N.line}`, '&:first-of-type': { borderTop: 0 } }}>
                <Box component="dt" sx={{ width: { sm: 96 }, flex: 'none', fontSize: 14.5, fontWeight: 600, color: N.text, lineHeight: 1.7 }}>
                  {onGo ? <Link component="button" type="button" underline="hover" onClick={() => onGo(t.key)} sx={{ font: 'inherit', color: 'inherit', textAlign: 'left' }}>{t.tab}</Link> : t.tab}
                </Box>
                <Box component="dd" sx={{ m: 0, minWidth: 0, fontSize: 15, lineHeight: 1.7, color: N.text, '& b': { fontWeight: 700 } }}><Bold text={t.text} /></Box>
              </Stack>
            ))}
          </Box>
        </>)}
        {d.limitations?.length > 0 && <Typography sx={{ fontSize: 13.5, color: N.muted, mt: 3, pt: 1.5, borderTop: `1px solid ${N.line}` }}>資料限制：{d.limitations.join('；')}</Typography>}
      </Box>
      {ev?.dialog}
    </Box>
  );
}
