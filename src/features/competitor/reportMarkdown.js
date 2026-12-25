// 報告匯出（貼到 Notion）：依報告頁相同的章節與資料，產生「區塊」再轉成 Markdown 與 HTML
// - 複製：同時放入 text/html（Notion 貼上時表格、標題、清單會保留格式）與 text/plain（Markdown）
// - 下載：.md 檔，可用 Notion「匯入 → Markdown」
// - 內容全部取自已存的分析結果，不另外呼叫 AI；章節編號與畫面相同
import { buildActionPlan } from './actionPlan';
import { SWOT_CELLS, buildSwot, hasSwotItems } from './swot';
import { appendixChapters, chapterLabel, isMarketMode, reportChapters } from './constants';
import { coreMatrix } from './coreMatrix';
import { featureSplit, groupThemes } from './opportunity';

const ok = (d) => (d && !d.insufficient ? d : null);
const VAL = { yes: '有', no: '無' }; // 功能狀態只分有／無（coreMatrix 已轉換）
const cleanNote = (t) => String(t || '').replace(/[（(]依[^（）()]{0,8}截圖[）)]/g, '').trim(); // 來源備註不輸出
const VERDICT_TXT = { lead: '▲領先', par: '●相近', lag: '▼較弱' };
const SRC = { observed: '競品觀察', ai: 'AI 規劃建議' };
const NODE = { start: '起點', action: '操作', system: '系統', decision: '判斷', end: '終點' };
const fmtTime = (t) => (t ? new Date(t).toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '');
const hostOf = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return ''; } };
const siteName = (s) => `${s.name}${s.isOwn && !s.name.includes('我方') ? '（我方）' : ''}`;
const txt = (x) => (typeof x === 'string' ? x : x?.text || '');
// 表格儲存格內的多點：以「1. …；2. …」串成一行（Markdown 表格不支援換行與巢狀清單）
const joinPts = (arr) => ((arr || []).length ? arr.map((t, i) => `${i + 1}. ${txt(t)}`).join('；') : '—');

/** 依報告頁的章節產生區塊 */
// appendix：綜合報告之後的附錄（分析明細）：不含封面與整體摘要，章節改為「附錄 A.」編號，SWOT 獨立一章
export function buildReportBlocks({ project: p, results, threats = null, digest = null, appendix = false }) {
  if (digest) return [...buildDigestBlocks({ project: p, results, threats, digest }), ...buildReportBlocks({ project: p, results, threats, appendix: true })];
  const B = [];
  const h = (level, text) => B.push({ t: `h${level}`, text });
  const para = (text) => text && B.push({ t: 'p', text });
  const ul = (items) => items?.length && B.push({ t: 'ul', items });
  const ol = (items) => items?.length && B.push({ t: 'ol', items });
  const table = (head, rows) => rows?.length && B.push({ t: 'table', head, rows });
  const note = (text) => text && B.push({ t: 'note', text });

  const c = ok(results.compare?.project); const o = ok(results.optimize?.project); const m = ok(results.master?.project);
  const sites = [...p.sites].sort((a, b) => Number(!!b.isOwn) - Number(!!a.isOwn));
  const shots = p.settings?.mode === 'shots';
  const market = isMarketMode(p);
  const swotData = market ? null : buildSwot({ project: p, results, threats });
  const chapters = appendix ? appendixChapters({ project: p, results, swot: hasSwotItems(swotData) }) : reportChapters({ project: p, results });
  const chap = (key) => chapterLabel(chapters, key);
  // 整合行動清單（與畫面相同）：市場洞察的功能建議、威脅對應到改善建議
  const mkp = ok(results.market?.project);
  const actionPlan = buildActionPlan({ items: o?.items || [], suggestions: mkp?.suggestions || [], threats: threats || [], market: isMarketMode(p) });
  const LV = { high: '高', medium: '中', low: '低' };
  const refText = (x) => [...x.refs.market.map((m) => `市場：${m.marketFinding}${m.metrics?.length ? `（${m.metrics.map((y) => `${y.label} ${y.text}`).join('；')}）` : ''}`),
    ...x.refs.threats.map((t) => `威脅：${t.name}（${LV[t.level]} ${t.score}）`), ...(x.raisedFrom ? [`原為 ${x.raisedFrom}，因高風險威脅調升`] : [])].join('；');
  const core = coreMatrix(c);

  if (appendix && !chapters.length) return B;
  // 封面（附錄不重複）
  if (!appendix) {
  h(1, p.name);
  para(`產出時間 ${fmtTime(results.report?.createdAt)}・${p.sites.length} 個${shots ? '比較對象（截圖分析）' : '網站'}`);
  if (shots && p.settings?.brief) para(`**分析需求：**${p.settings.brief}`);
  para(sites.map((s) => `${siteName(s)}${/^shots:/.test(s.url || '') ? '' : `（${hostOf(s.url)}）`}`).join('、'));

  }
  // 1. 整體分析摘要（附錄不含：綜合報告已有結論；SWOT 改為獨立一章）
  if (!appendix) {
    h(2, chap('summary'));
    para(m?.summary || c?.summary || '摘要尚未產生');
    ul((m?.keyPoints || []).slice(0, 3));
  }
  const swot = appendix && !hasSwotItems(swotData) ? null : swotData;
  if (swot) {
    if (appendix) h(2, chap('swot')); else h(3, 'SWOT');
    table(['', '重點'], SWOT_CELLS.map(([k, label]) => { const x = swot[k]; return [`${k} ${label}`, x.items.length ? x.items.map((y, i) => `${i + 1}. ${y.text}${y.sub ? `（${y.sub}）` : ''}`).join('；') + (x.more ? `；另有 ${x.more} 項` : '') : x.empty]; }));
  }

  // 2. 競品差異與改善機會：功能差異 →（截圖分析才有）體驗面向 → 依主題整合的改善建議（內容與畫面相同）
  if (chap('diff')) h(2, chap('diff'));
  const fsplit = featureSplit(core, sites);
  const themes = groupThemes(actionPlan);
  if (!c && !o) para(`資料不足：${results.compare?.project?.reason || '沒有進行競品比較'}`);
  else {
    if (core.length) {
      h(3, '功能差異');
      featureTable(fsplit.diff);
      if (fsplit.same.length) note(`各站狀態相同：${fsplit.same.map((x) => `${x.feature}（${VAL[x.values?.[sites[0].id]] || '無'}）`).join('、')}。`);
    }
    const topics = shots ? (c?.rows || []).filter((r) => r.cells) : []; // 網站分析不再輸出體驗面向（Worker 0.43.2）
    if (topics.length) {
      h(3, '體驗面向');
      table(['比較面向', ...sites.map(siteName)], topics.map((r) => [r.topic, ...sites.map((s) => {
        const cell = r.cells?.[s.id] || { verdict: 'unknown' };
        if (cell.verdict === 'unknown') return '資料不足';
        const pros = cell.pros?.length ? cleanNote(joinPts(cell.pros)) : ''; const cons = cell.cons?.length ? cleanNote(joinPts(cell.cons)) : '';
        return [VERDICT_TXT[cell.verdict] || '', pros && `做法：${pros}`, cons && `待改善：${cons}`, !pros && !cons && cell.text].filter(Boolean).join('；');
      })]));
    }
    h(3, market ? '值得參考的做法' : '整合改善建議');
    if (!o) para(`沒有產生${market ? '可參考的做法' : '改善建議'}`);
    else if (!themes.length) para('沒有依據足夠的建議');
    for (const t of themes) {
      B.push({ t: 'h4', text: `${t.id !== 'keep' && t.priority ? `${t.priority}｜` : ''}${t.name}` });
      note(`成本：${t.cost}・整合 ${t.entries.length} 項・來源：${t.sources.join('、')}`);
      for (const e of t.entries) {
        const x = e.it;
        if (e.kind === 'market') { para(`**市場 ${x.priority || ''}｜${x.feature}**：${x.reason ? `${x.reason}｜` : ''}${x.marketFinding}${x.metrics?.length ? `（${x.metrics.map((y) => `${y.label} ${y.text}`).join('；')}）` : ''}`); continue; }
        if (e.kind === 'threat') { para(`**威脅｜${x.name}**：${String(x.strategy || '').replace(/\*\*/g, '')}`); continue; }
        para(`**${market ? '' : `${x.priority}｜`}${x.title}**（${e.source}）`);
        if (market) table(['項目', '內容'], [['常見缺口', x.problem], ['參考做法', x.solution], ['效益', x.benefit], ['面向・成本', `${x.area}・成本${x.cost}`], ...(refText(x) ? [['相關依據', refText(x)]] : [])]);
        else if (x.current) table(['項目', '內容'], [...(x.defectType ? [['類型', x.defectType], ['判斷方法', (x.methods || []).join('、')]] : []), ['我方現況', x.current], ...(x.competitor ? [['競品做法', x.competitor]] : []), ['差距', x.gap], ...(x.userImpact ? [['使用者影響', x.userImpact]] : []), ...(x.businessImpact ? [['商業影響', `${x.businessImpact}（推論）`]] : []), ...(x.verify ? [['先確認', x.verify]] : []), ...(x.solution ? [['改善做法', x.solution]] : []),
          ['影響任務', x.taskLabel || x.task], ['驗證指標', x.metric], ['判斷依據', String(x.basis || '').replace(/（[^）]*截圖）/, '')], ['面向・成本', `${x.area}・成本${x.cost}`], ...(refText(x) ? [['相關依據', refText(x)]] : [])]);
        else table(['項目', '內容'], [['問題', x.problem], ['改善方案', x.solution], ['預期效益', x.benefit], ['面向・成本', `${x.area}・成本${x.cost}`], ...(refText(x) ? [['相關依據', refText(x)]] : [])]);
      }
    }
  }
  function featureTable(list) {
    const reason = (name) => c.keyFeatures?.items?.find((x) => x.feature === name)?.reason;
    table(['功能', ...sites.map(siteName), ...(c.keyFeatures?.items?.length ? ['挑選理由'] : [])],
      list.map((x) => [x.feature, ...sites.map((s) => VAL[x.values?.[s.id]] || '無'), ...(c.keyFeatures?.items?.length ? [reason(x.feature) || ''] : [])]));
  }

  // 5. 建議功能與流程
  const plan = results.function?.project?.kind === 'flowplan' ? results.function.project : null;
  if (plan) {
    h(2, chap('flowplan'));
    para(plan.summary);
    ul((plan.principles || []).map((x) => `**${String(x.text || '').replace(/[。．.]$/, '')}**${x.reason ? `：${x.reason}` : ''}`));
    if (plan.features?.length) {
      h(3, '建議功能');
      table(['情境', '功能', '說明', '等級', '來源'], plan.features.map((f) => [f.group, f.name, f.desc, f.level, SRC[f.source] || '']));
    }
    if (plan.flows?.length) {
      h(3, '建議流程');
      for (const fl of plan.flows) {
        const byId = new Map((fl.nodes || []).map((n) => [n.id, n]));
        B.push({ t: 'h4', text: fl.name });
        para(fl.goal);
        ul(fl.rationale);
        ol((fl.nodes || []).map((n) => {
          const br = (fl.edges || []).filter((e) => e.from === n.id && e.kind !== 'next' && byId.get(e.to)).map((e) => `${e.label ? `${e.label} → ` : '→ '}${byId.get(e.to).label}`);
          return `［${NODE[n.type] || ''}］${n.label}${n.detail ? `：${n.detail}` : ''}${n.source === 'ai' ? '（AI 規劃建議）' : ''}${br.length ? `（${br.join('；')}）` : ''}`;
        }));
      }
    }
  }

  // 品牌與產品定位（每個欄位標示推論、資料不足；起價為程式統計）
  const pos = !shots && ok(results.positioning?.project) ? results.positioning.project : null;
  if (pos && chap('positioning')) positioningBlocks(pos, { h, para, ul, table, note, market });

  // 6. 市場數據與產品機會
  const mk = !shots && ok(results.market?.project) ? results.market.project : null;
  if (mk) {
    h(2, chap('market'));
    note(`依據產業：${(mk.industries || []).map((x) => x.name).join('、')}${mk.period ? `・${mk.period.from}～${mk.period.to}` : ''}・資料來源：財政部電子發票開放資料、稅籍登記（電子發票口徑，不等於產業營業額）`);
    for (const w of mk.warnings || []) note(`⚠ ${w}`);
    const sg = mk.suggestions || [];
    if (sg.length && o) { /* 功能建議已整合到行動清單（與畫面相同，不另列去向） */ } else if (sg.length) table(['優先級', '建議功能', '市場發現', '理由', '驗證方式', '競品現況', '依據強度'],
      sg.map((x) => [x.priority, x.feature, `${x.marketFinding}${x.metrics?.length ? `（${x.metrics.map((y) => `${y.label} ${y.text}`).join('；')}）` : ''}`, x.reason, x.validation, x.competitorRef?.sites?.join('、') || '沒有競品依據', `${x.strength || ''}${x.strengthReasons?.length ? `（${x.strengthReasons.join('、')}）` : ''}`]));
    else para('沒有通過依據檢查的功能建議');
    if (mk.opportunities?.length) { h(3, '市場機會'); ul(mk.opportunities.map((x) => `**${x.title}**：${x.detail}`)); }
  }
  note('分析依據為擷取當下的公開頁面與截圖；評分與建議屬 AI 判讀，建議搭配實際數據一起評估。');
  return B;

  function positioningBlocks(d, o) {
    const sitesP = [...(d.sites || [])].sort((a, b) => (b.isOwn ? 1 : 0) - (a.isOwn ? 1 : 0));
    o.h(2, chap('positioning'));
    o.para(d.summary);
    const dir = (v, ax) => (v > 0 ? `偏${ax.high}` : v < 0 ? `偏${ax.low}` : '居中');
    if (d.axes) {
      o.h(3, `定位矩陣（${d.axes.x.label} × ${d.axes.y.label}）`);
      o.ul(sitesP.map((x) => (x.position ? `${siteName(x)}：${d.axes.x.label}${dir(x.position.x, d.axes.x)}、${d.axes.y.label}${dir(x.position.y, d.axes.y)}${x.position.weak ? '（依據較少，僅供參考）' : ''}` : `${siteName(x)}：未放入矩陣（${x.reason || '定位依據不足'}）`)));
    }
    if (d.opportunities?.length) { o.h(3, '差異化機會'); o.ul(d.opportunities.map((x) => `**${POS_KIND[x.kind] || '機會'}**：${x.text}`)); }
    if (!o.market && (d.guide?.fit?.length || d.guide?.avoid?.length)) {
      o.h(3, '定位原則');
      o.ul([d.guide.fit?.length && `**建議強化**：${d.guide.fit.join('、')}`, d.guide.avoid?.length && `**不符定位**：避免${d.guide.avoid.join('、')}`].filter(Boolean));
    }
    o.table(['項目', ...sitesP.map(siteName)], [
      ...POS_FIELDS.map(([k, l]) => [l, ...sitesP.map((x) => fieldText(x.fields?.[k]))]),
      ...(sitesP.some((x) => x.prices?.sufficient) ? [['起價中位數', ...sitesP.map((x) => (x.prices?.sufficient ? `NT$${Number(x.prices.median).toLocaleString('zh-TW')}（${x.prices.count} 筆）` : '—'))]] : []),
    ]);
    o.note('「推論」為 AI 依資料歸納；起價為擷取頁面的程式統計，各站頁面不同，不宜直接比價。');
  }
}
const POS_FIELDS = [['audience', '目標客群'], ['value', '核心價值'], ['products', '主力產品'], ['price', '價格定位'], ['differentiation', '差異化方向'], ['appeal', '品牌訴求']];
const POS_KIND = { whitespace: '空白區隔', mismatch: '定位落差', gap: '競品主打' };
export const fieldText = (f) => (!f || f.basis === 'insufficient' || !f.text ? '資料不足' : `${f.text}${f.basis === 'inference' ? '（推論）' : ''}${f.declared ? '（我方設定）' : ''}${f.promo ? '（業者宣傳）' : ''}`);

// ── 轉換：Markdown ──
const mdCell = (v) => String(v ?? '').replace(/\r?\n+/g, ' ').replace(/\|/g, '\\|').trim() || ' ';
export function toMarkdown(blocks) {
  return blocks.map((b) => {
    if (/^h[1-4]$/.test(b.t)) return `${'#'.repeat(Number(b.t[1]))} ${b.text}`;
    if (b.t === 'p') return b.text;
    if (b.t === 'note') return `> ${b.text}`;
    if (b.t === 'ul') return b.items.map((x) => `- ${x}`).join('\n');
    if (b.t === 'ol') return b.items.map((x, i) => `${i + 1}. ${x}`).join('\n');
    if (b.t === 'table') return [`| ${b.head.map(mdCell).join(' | ')} |`, `| ${b.head.map(() => '---').join(' | ')} |`, ...b.rows.map((r) => `| ${r.map(mdCell).join(' | ')} |`)].join('\n');
    return '';
  }).filter(Boolean).join('\n\n') + '\n';
}

// ── 轉換：HTML（貼到 Notion 時保留表格與標題；**粗體** 轉 <b>） ──
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
export function toHtml(blocks) {
  return blocks.map((b) => {
    if (/^h[1-4]$/.test(b.t)) return `<${b.t}>${inline(b.text)}</${b.t}>`;
    if (b.t === 'p') return `<p>${inline(b.text)}</p>`;
    if (b.t === 'note') return `<blockquote>${inline(b.text)}</blockquote>`;
    if (b.t === 'ul' || b.t === 'ol') return `<${b.t}>${b.items.map((x) => `<li>${inline(x)}</li>`).join('')}</${b.t}>`;
    if (b.t === 'table') return `<table><thead><tr>${b.head.map((x) => `<th>${inline(x)}</th>`).join('')}</tr></thead><tbody>${b.rows.map((r) => `<tr>${r.map((x) => `<td>${inline(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    return '';
  }).join('');
}

/** 複製到剪貼簿：優先放 HTML＋Markdown；不支援 ClipboardItem 時只放 Markdown */
export async function copyReport(blocks) {
  const md = toMarkdown(blocks);
  if (typeof window !== 'undefined' && window.ClipboardItem && navigator.clipboard?.write) {
    await navigator.clipboard.write([new window.ClipboardItem({ 'text/html': new Blob([toHtml(blocks)], { type: 'text/html' }), 'text/plain': new Blob([md], { type: 'text/plain' }) })]);
  } else await navigator.clipboard.writeText(md);
  return md;
}

/** 下載 .md 檔 */
export function downloadMarkdown(blocks, name) {
  const url = URL.createObjectURL(new Blob([toMarkdown(blocks)], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = `${String(name || '競品分析報告').replace(/[\\/:*?"<>|]+/g, '_')}.md`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// 綜合報告（報告 Agent）：與畫面相同的 Notion 頁面結構（標題、屬性、提示框、H2／H3、清單、表格），不含附錄
const TYPE_TXT = { fact: '事實', inference: '推論', hypothesis: '待驗證' };
const URG_TXT = { high: '高', medium: '中', low: '低' };
const srcText = (list = [], sites = []) => {
  const name = (id) => sites.find((s) => s.id === id)?.name || '';
  const parts = list.map((s) => (s.type === 'page' ? `${name(s.siteId) || '頁面'}截圖` : s.type === 'metric' ? `${/內政部/.test(s.source || '') ? '內政部' : '財政部'}・${String(s.label || '').split('・').pop()}`
    : s.type === 'news' || s.type === 'link' ? (s.domain || '新聞') : s.type === 'threat' ? '威脅預警' : '')).filter(Boolean);
  return parts.length ? `〔${parts.join('・')}〕` : '';
};
function buildDigestBlocks({ project: p, results, digest: d }) {
  const B = [];
  const sites = p.sites || [];
  const s = (x) => srcText(x.sources, sites);
  B.push({ t: 'h1', text: p.name });
  B.push({ t: 'p', text: `產出時間：${fmtTime(results.report?.createdAt) || '—'}` });
  B.push({ t: 'p', text: `網站：${sites.map(siteName).join('、')}` });
  if (p.description) B.push({ t: 'p', text: `分析說明：${p.description}` });
  if (d.v === 2) return [...B, ...digestV2Blocks(d, s)];
  B.push({ t: 'h2', text: '核心摘要' });
  if (d.headline) B.push({ t: 'note', text: `**${d.headline}**` });
  if (d.findings.length) B.push({ t: 'ul', items: d.findings.map((x) => `【${TYPE_TXT[x.type]}】${x.text}${s(x)}`) });
  if (d.insights.length) {
    B.push({ t: 'h2', text: '關鍵洞察' });
    for (const x of d.insights) { B.push({ t: 'h3', text: x.title }); B.push({ t: 'ul', items: [`**發現**　${x.finding}`, `**原因**　${x.why}`, `**影響**　${x.impact}${s(x)}`] }); }
  }
  if (d.strengths.length || d.weaknesses.length) {
    B.push({ t: 'h2', text: '競爭優劣勢' });
    const n = Math.max(d.strengths.length, d.weaknesses.length);
    B.push({ t: 'table', head: ['優勢', '劣勢'], rows: Array.from({ length: n }, (_, i) => [d.strengths[i] ? `${d.strengths[i].text}${s(d.strengths[i])}` : '', d.weaknesses[i] ? `${d.weaknesses[i].text}${s(d.weaknesses[i])}` : '']) });
  }
  if (d.market.length) {
    B.push({ t: 'h2', text: '市場機會與潛在威脅' });
    B.push({ t: 'table', head: ['類型', '內容', '急迫性'], rows: d.market.map((x) => [x.kind === 'threat' ? '威脅' : '機會', `${x.text}${s(x)}`, URG_TXT[x.urgency] || '—']) });
  }
  if (d.recommendations.length) {
    B.push({ t: 'h2', text: '改善與策略建議' });
    B.push({ t: 'table', head: ['優先', '建議', '解決什麼', '成本'], rows: d.recommendations.map((x) => [x.priority, x.title, `${x.solves}${x.raised ? '（因高風險威脅提前）' : ''}${x.offTopic ? '（主題以外）' : ''}${s(x)}`, x.cost || '—']) });
  }
  B.push({ t: 'h2', text: '綜合結論' });
  if (d.conclusion?.situation) B.push({ t: 'p', text: d.conclusion.situation });
  if (d.conclusion?.nextSteps?.length) { B.push({ t: 'h3', text: '下一步' }); B.push({ t: 'ol', items: d.conclusion.nextSteps }); }
  if (d.limitations?.length) B.push({ t: 'p', text: `資料限制：${d.limitations.join('；')}` });
  return B;
}

// 綜合報告 v2（Worker 0.43.0 起）：核心結論、關鍵洞察、我方機會、潛在風險、行動建議；「**重點名稱**：內容」
function digestV2Blocks(d, s) {
  const B = [];
  const line = (x, body) => `【${TYPE_TXT[x.basis] || '推論'}】**${x.title}**：${body}${s(x)}`;
  B.push({ t: 'h2', text: '核心結論' });
  if (d.conclusion) B.push({ t: 'note', text: d.conclusion });
  if (d.insights?.length) { B.push({ t: 'h2', text: '關鍵洞察' }); B.push({ t: 'ul', items: d.insights.map((x) => `${line(x, x.point)}${x.soWhat ? `　為何重要：${x.soWhat}` : ''}`) }); }
  if (d.opportunities?.length) { B.push({ t: 'h2', text: '我方機會' }); B.push({ t: 'ul', items: d.opportunities.map((x) => line(x, x.detail)) }); }
  if (d.risks?.length) { B.push({ t: 'h2', text: '潛在風險' }); B.push({ t: 'ul', items: d.risks.map((x) => `${['high', 'medium'].includes(x.urgency) ? `〔${URG_TXT[x.urgency]}風險〕` : ''}${line(x, x.detail)}`) }); }
  if (d.actions?.length) {
    B.push({ t: 'h2', text: '行動建議' });
    B.push({ t: 'ol', items: d.actions.map((x) => `${x.priority} **${x.title}**：${x.why}${s(x)}${[x.metric && `成效指標：${x.metric}`, x.cost && `成本${x.cost}`, x.raised && '因高風險威脅提前', x.offTopic && '主題以外'].filter(Boolean).map((t) => `・${t}`).join('')}`) });
  }
  if (d.limitations?.length) B.push({ t: 'p', text: `資料限制：${d.limitations.join('；')}` });
  return B;
}
