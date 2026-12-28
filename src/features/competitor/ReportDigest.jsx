// 報告頁：核心結論＋各分頁重點（報告 Agent 的二次分析結果）。Notion 頁面風格的文件，不進入各分頁也能掌握關鍵發現
// - 核心結論：跨分頁整合的 3–5 項；各分頁重點：每個分頁 1–3 項（只引用該分頁的資料，不重複核心結論）
// - 每項「粗體結論標題：簡短說明」，附依據（截圖、市場指標、新聞、威脅預警）；推論另外標示；排序、去重、依據檢查由 Worker 程式處理
// - 版本：v4（Worker 0.46.0，標題＋說明、各分頁重點）；v3 為一段文字（粗體沿用）；v2／v1 只取有事實或推論依據的前 5 項，待驗證的不列；
//   沒有各分頁重點的舊報告，各分頁改為沿用各分頁的一句結論
import { Fragment, useState } from 'react';
import { Box, Link, Stack, Typography } from '@mui/material';
import { hostOf } from './constants';

export const MAX_FINDINGS = 5;
// 舊報告轉成核心結論：只用 AI 已產生的內容（不另外推論），待驗證（hypothesis）的不列
export function coreFindings(d) {
  if (!d || d.insufficient) return [];
  if (d.v === 3 || d.v === 4) return (d.findings || []).slice(0, MAX_FINDINGS);
  const ok = (x) => x && x.basis !== 'hypothesis' && x.type !== 'hypothesis';
  if (d.v === 2) {
    const pick = (list, kind, body, n) => (list || []).filter(ok).slice(0, n).map((x) => ({ kind, title: x.title, detail: body(x), basis: x.basis, sources: x.sources || [], urgency: x.urgency || null }));
    return [...pick(d.risks?.filter((x) => x.urgency === 'high'), '風險', (x) => x.detail, 1), ...pick(d.insights, '差異', (x) => x.point, 3), ...pick(d.risks?.filter((x) => x.urgency !== 'high'), '風險', (x) => x.detail, 1), ...pick(d.opportunities, '機會', (x) => x.detail, 1)].slice(0, MAX_FINDINGS);
  }
  return (d.findings || []).filter(ok).slice(0, MAX_FINDINGS).map((x) => ({ kind: '影響', text: x.text, basis: x.type, sources: x.sources || [] }));
}
// v3 一律顯示（沒有通過依據檢查的結論時說明）；舊報告有可用的結論才顯示，否則改用完整報告版面
export const usableDigest = (d) => !!(d && !d.insufficient && (d.v >= 3 || coreFindings(d).length > 0));
// 各分頁重點（v4）：依分頁順序，只列有內容的分頁；舊報告回傳 null（改用各分頁的一句結論）
export const TAB_ORDER = [['results', '分析結果'], ['market', '市場數據'], ['positioning', '品牌定位'], ['threats', '威脅預警'], ['function', '功能流程']];
export function digestTabs(d) {
  if (d?.v !== 4 || !d.tabs) return null;
  return TAB_ORDER.map(([key, tab]) => ({ key, tab, items: (d.tabs[key] || []).slice(0, 3) })).filter((x) => x.items.length);
}

// Notion 色彩（文字、次要文字、分隔線）與標籤色
const N = { text: '#37352f', muted: '#787774', line: '#e9e9e7' };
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

// 一項重點：「粗體標題：說明」（v3 舊報告為含粗體的一段文字）；推論以次要文字標示；依據放在下一行
function Point({ x, ev, sites, onGoThreats }) {
  return (
    <Box component="li" sx={{ fontSize: 16, lineHeight: 1.75, color: N.text, pl: 0.25, '& b': { fontWeight: 700 } }}>
      {x.title ? <><b>{x.title}</b>：{x.detail}</> : <Bold text={x.text} />}
      {x.basis === 'inference' && <Box component="span" sx={{ fontSize: 13.5, color: N.muted, ml: 0.5 }}>（推論）</Box>}
      {x.sources?.length > 0 && <Box sx={{ mt: 0.25, ml: -0.75 }}><Sources list={x.sources} ev={ev} sites={sites} onGoThreats={onGoThreats} /></Box>}
    </Box>
  );
}
const H2 = ({ children }) => <Typography component="h2" sx={{ fontSize: { xs: 21, sm: 24 }, fontWeight: 600, lineHeight: 1.3, color: N.text, mt: { xs: 3.5, sm: 4.5 }, mb: 1.5 }}>{children}</Typography>;

export default function ReportDigest({ digest: d, project: p, ev, createdAt, onGoThreats, tabs = [], onGo }) {
  const sites = p.sites || [];
  const list = coreFindings(d);
  const perTab = digestTabs(d); // v4：AI 整理的各分頁重點；舊報告：各分頁的一句結論
  const time = createdAt ? new Date(createdAt).toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
  const tabName = (t) => (onGo ? <Link component="button" type="button" underline="hover" onClick={() => onGo(t.key)} sx={{ font: 'inherit', color: 'inherit', textAlign: 'left', verticalAlign: 'baseline' }}>{t.tab}</Link> : t.tab);
  return (
    <Box component="article" id="ca-report" aria-label={`${p.name} 核心結論`} data-testid="ca-digest"
      sx={{ bgcolor: '#fff', border: 1, borderColor: 'divider', borderRadius: { xs: 0, sm: 1 }, borderLeftWidth: { xs: 0, sm: 1 }, borderRightWidth: { xs: 0, sm: 1 }, mx: { xs: -1.5, sm: 'auto' }, width: { xs: 'auto', sm: '100%' }, maxWidth: 1080,
        fontFamily: 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans TC", sans-serif', '@media print': { border: 0 } }}>
      <Box sx={{ maxWidth: 760, mx: 'auto', px: 'clamp(20px, 6vw, 96px)', pt: 'clamp(28px, 5vw, 56px)', pb: 'clamp(28px, 5vw, 64px)', boxSizing: 'content-box' }}>
        {p.demo && <Typography fontSize={13} color={N.muted} mb={0.5}>示範資料</Typography>}
        <Typography component="h1" sx={{ fontSize: { xs: 28, sm: 36 }, fontWeight: 700, lineHeight: 1.25, color: N.text }}>{p.name}</Typography>
        <Typography sx={{ fontSize: 14, color: N.muted, mt: 1 }} data-testid="ca-digest-props">{time}・{sites.map((s) => `${s.name}${s.isOwn && !s.name.includes('我方') ? '（我方）' : ''}`).join('、')}</Typography>
        <H2>核心結論</H2>
        {list.length ? (
          <Stack component="ol" gap={1.75} sx={{ m: 0, pl: 3 }} data-testid="ca-digest-findings">
            {list.map((x, i) => <Point key={i} x={x} ev={ev} sites={sites} onGoThreats={onGoThreats} />)}
          </Stack>
        ) : <Typography sx={{ fontSize: 16, color: N.muted }}>這次的分析資料沒有足夠依據形成核心結論，請到各分頁查看分析內容。</Typography>}
        {/* 各分頁重點：分頁名稱（可前往）＋該分頁 1–3 項；以標題層級與留白區隔，不加線框 */}
        {(perTab ? perTab.length > 0 : tabs.length > 0) && (<>
          <H2>各分頁重點</H2>
          <Stack gap={2.5} data-testid="ca-digest-tabs">
            {perTab ? perTab.map((t) => (
              <Box key={t.key} data-testid="ca-digest-tab">
                <Typography component="h3" sx={{ fontSize: 17, fontWeight: 600, color: N.text, mb: 0.5 }}>{tabName(t)}</Typography>
                <Stack component="ul" gap={1.25} sx={{ m: 0, pl: 3 }}>{t.items.map((x, i) => <Point key={i} x={x} ev={ev} sites={sites} onGoThreats={onGoThreats} />)}</Stack>
              </Box>
            )) : tabs.map((t) => (
              <Box key={t.key} data-testid="ca-digest-tab">
                <Typography component="h3" sx={{ fontSize: 17, fontWeight: 600, color: N.text, mb: 0.5 }}>{tabName(t)}</Typography>
                <Typography sx={{ fontSize: 16, lineHeight: 1.75, color: N.text, '& b': { fontWeight: 700 } }}><Bold text={t.text} /></Typography>
              </Box>
            ))}
          </Stack>
        </>)}
        {d.limitations?.length > 0 && <Limitations list={d.limitations} />}
      </Box>
      {ev?.dialog}
    </Box>
  );
}

// 資料限制（畫面）：各網站「未擷取到…」合併成一句、其他限制只取重點；完整內容按「詳細」展開（Markdown／PDF 保留完整內容）
export function shortLimitations(list = []) {
  const missing = []; const other = [];
  for (const t of list) {
    const m = String(t).match(/^(.+?)：未擷取到/);
    if (m) { if (!missing.includes(m[1])) missing.push(m[1]); } else other.push(String(t).split(/[，,]/)[0]);
  }
  return [missing.length ? `部分頁面類型未擷取到（${missing.join('、')}）` : null, ...other].filter(Boolean).join('；');
}

function Limitations({ list }) {
  const [open, setOpen] = useState(false);
  const short = shortLimitations(list); const full = list.join('；');
  return (
    <Box sx={{ mt: 4 }} data-testid="ca-digest-limitations">
      <Typography sx={{ fontSize: 13.5, color: N.muted }}>
        資料限制：{open ? full : short}
        {short !== full && <>{' '}<Link component="button" type="button" underline="hover" onClick={() => setOpen((v) => !v)} sx={{ fontSize: 13.5, verticalAlign: 'baseline' }}>{open ? '收合' : '詳細'}</Link></>}
      </Typography>
    </Box>
  );
}
