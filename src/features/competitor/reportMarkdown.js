// 報告匯出（貼到 Notion）：依報告頁相同的章節與資料，產生「區塊」再轉成 Markdown 與 HTML
// - 複製：同時放入 text/html（Notion 貼上時表格、標題、清單會保留格式）與 text/plain（Markdown）
// - 下載：.md 檔，可用 Notion「匯入 → Markdown」
// - 內容全部取自已存的分析結果，不另外呼叫 AI；章節編號與畫面相同
import { buildActionPlan } from './actionPlan';
import { SWOT_CELLS, buildSwot } from './swot';
import { CORE_FEATURES, chapterLabel, coverageNote, hasFeatureChapter, isMarketMode, reportChapters } from './constants';

const ok = (d) => (d && !d.insufficient ? d : null);
const VAL = { yes: '有', partial: '部分', not_found: '無', no: '沒有', unverified: '未驗證' };
const SEV = { high: '高', medium: '中', low: '低' };
const SEV_ORDER = { high: 0, medium: 1, low: 2 };
const SRC = { observed: '競品觀察', ai: 'AI 規劃建議' };
const NODE = { start: '起點', action: '操作', system: '系統', decision: '判斷', end: '終點' };
const fmtTime = (t) => (t ? new Date(t).toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '');
const hostOf = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return ''; } };
const siteName = (s) => `${s.name}${s.isOwn && !s.name.includes('我方') ? '（我方）' : ''}`;
const txt = (x) => (typeof x === 'string' ? x : x?.text || '');
// 表格儲存格內的多點：以「1. …；2. …」串成一行（Markdown 表格不支援換行與巢狀清單）
const joinPts = (arr) => ((arr || []).length ? arr.map((t, i) => `${i + 1}. ${txt(t)}`).join('；') : '—');

/** 依報告頁的章節產生區塊 */
export function buildReportBlocks({ project: p, results, threats = null, digest = null }) {
  if (digest) return buildDigestBlocks({ project: p, results, threats, digest });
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
  const chapters = reportChapters({ project: p, results });
  const chap = (key) => chapterLabel(chapters, key);
  // 整合行動清單（與畫面相同）：市場洞察的功能建議、威脅對應到改善建議
  const mkp = ok(results.market?.project);
  const actionPlan = buildActionPlan({ items: o?.items || [], suggestions: mkp?.suggestions || [], threats: threats || [], market: isMarketMode(p) });
  const items = actionPlan.items.filter((x) => !x.offTopic); const extra = actionPlan.items.filter((x) => x.offTopic); // 主題以外的發現另列
  const LV = { high: '高', medium: '中', low: '低' };
  const refText = (x) => [...x.refs.market.map((m) => `市場：${m.marketFinding}${m.metrics?.length ? `（${m.metrics.map((y) => `${y.label} ${y.text}`).join('；')}）` : ''}`),
    ...x.refs.threats.map((t) => `威脅：${t.name}（${LV[t.level]} ${t.score}）`), ...(x.raisedFrom ? [`原為 ${x.raisedFrom}，因高風險威脅調升`] : [])].join('；');
  const keyNames = c?.keyFeatures?.items?.length ? c.keyFeatures.items.map((x) => x.feature) : CORE_FEATURES;
  const core = (c?.matrix || []).filter((x) => keyNames.includes(x.feature));
  const featureSection = hasFeatureChapter(c);

  // 封面
  h(1, p.name);
  para(`產出時間 ${fmtTime(results.report?.createdAt)}・${p.sites.length} 個${shots ? '比較對象（截圖分析）' : '網站'}`);
  if (shots && p.settings?.brief) para(`**分析需求：**${p.settings.brief}`);
  para(sites.map((s) => `${siteName(s)}${/^shots:/.test(s.url || '') ? '' : `（${hostOf(s.url)}）`}`).join('、'));

  // 1. 整體分析摘要
  h(2, chap('summary'));
  const cov = coverageNote(p.sites);
  if (cov) para(`**${cov}**`);
  para(m?.summary || c?.summary || '摘要尚未產生');
  ul((m?.keyPoints || []).slice(0, 3));
  const swot = market ? null : buildSwot({ project: p, results, threats });
  if (swot) {
    h(3, 'SWOT');
    table(['', '重點'], SWOT_CELLS.map(([k, label]) => { const x = swot[k]; return [`${k} ${label}`, x.items.length ? x.items.map((y, i) => `${i + 1}. ${y.text}${y.sub ? `（${y.sub}）` : ''}`).join('；') + (x.more ? `；另有 ${x.more} 項` : '') : x.empty]; }));
  }

  // 2. 競品比較：一個網站一組「優點／缺點」欄
  h(2, chap('compare'));
  if (!c) para(`資料不足：${results.compare?.project?.reason || '沒有進行競品比較'}`);
  else {
    const head = ['比較面向', ...sites.flatMap((s) => [`${siteName(s)}・優點`, `${siteName(s)}・缺點`])];
    const rows = [];
    for (const r of c.rows || []) rows.push([r.topic, ...sites.flatMap((s) => {
      const cell = r.cells?.[s.id] || { verdict: 'unknown' };
      if (cell.verdict === 'unknown') return ['資料不足', ''];
      if (!cell.pros && !cell.cons) return [cell.text || '—', ''];
      return [joinPts(cell.pros), joinPts(cell.cons)];
    })]);
    if (c.perSite) rows.push(['整體評估', ...sites.flatMap((s) => { const ps = c.perSite[s.id]; return ps ? [joinPts((ps.strengths || []).slice(0, 3)), joinPts((ps.weaknesses || []).slice(0, 3))] : ['資料不足', '']; })]);
    if (!shots) {
      const cited = new Set(c.cited || []);
      rows.push(['響應式', ...sites.flatMap((s) => {
        const d = results.rwd?.[s.id];
        if (!d) return ['未分析', ''];
        if (d.insufficient) return ['資料不足', ''];
        const list = (d.issues || []).map((x, i) => ({ src: `rwd:issue:${i}`, ...x })).filter((x) => !cited.has(`${s.id}|${x.src}`)).sort((a, b) => (SEV_ORDER[a.severity] ?? 2) - (SEV_ORDER[b.severity] ?? 2));
        if (!(d.issues || []).length) return ['沒有明顯問題', ''];
        if (!list.length) return ['重點已列於上方', ''];
        return [list.slice(0, 2).map((x) => `【影響${SEV[x.severity] || '低'}】${x.title}`).join('；') + (list.length > 2 ? `；另有 ${list.length - 2} 項` : ''), ''];
      })]);
    }
    table(head, rows);
    if (c.dimensions?.length) {
      h(3, '體驗分數（0–100）');
      table(['面向', ...sites.map(siteName)], c.dimensions.map((d) => [d.label, ...sites.map((s) => (d.scores?.[s.id] ?? '—'))]));
    }
    if (!featureSection && c.matrix?.length) { h(3, '功能差異'); featureTable(); }
  }
  function featureTable() {
    const reason = (name) => c.keyFeatures?.items?.find((x) => x.feature === name)?.reason;
    table(['功能', ...sites.map(siteName), ...(c.keyFeatures?.items?.length ? ['挑選理由'] : [])],
      core.map((x) => [x.feature, ...sites.map((s) => VAL[x.values?.[s.id]] || '無分析'), ...(c.keyFeatures?.items?.length ? [reason(x.feature) || ''] : [])]));
    note(c.keyFeatures?.items?.length ? `依${c.keyFeatures.basis || '網站內容'}由 AI 挑選的重要功能。` : '10 項核心功能。');
  }

  // 3. 功能差異
  if (featureSection) { h(2, chap('features')); featureTable(); }

  // 4. 優先改善建議／值得參考的做法
  h(2, chap('actions'));
  if (!o) para(`沒有產生${market ? '可參考的做法' : '改善建議'}`);
  else if (!items.length) para(extra.length ? '沒有和主題相關的建議' : '沒有依據足夠的建議');
  else if (market) {
    const list = items.slice().sort((a, b) => (b.sites?.length || 0) - (a.sites?.length || 0));
    table(['做法', '常見缺口', '參考做法', '效益', '面向', '成本', '相關依據'], list.map((x) => [x.title, x.problem, x.solution, x.benefit, x.area, x.cost, refText(x)]));
  } else if (items.some((x) => x.current)) {
    for (const x of items) {
      h(3, `${x.priority}｜${x.title}`);
      table(['項目', '內容'], [['我方現況', x.current], ...(x.competitor ? [['競品做法', x.competitor]] : []), ['差距', x.gap], ...(x.solution ? [['改善做法', x.solution]] : []),
        ['影響任務', x.taskLabel || x.task], ['驗證指標', x.metric], ['判斷依據', String(x.basis || '').replace(/（[^）]*截圖）/, '')], ['面向・成本', `${x.area}・成本${x.cost}`], ...(refText(x) ? [['相關依據', refText(x)]] : [])]);
    }
  } else {
    table(['優先級', '建議', '問題', '改善方案', '預期效益', '面向', '成本', '相關依據'], items.map((x) => [x.priority, x.title, x.problem, x.solution, x.benefit, x.area, x.cost, refText(x)]));
  }
  if (extra.length) {
    h(3, `其他發現（${extra.length}）`);
    table(['優先級', '建議', '現況', '改善做法', '面向・成本'], extra.map((x) => [x.priority, x.title, x.current || x.problem, x.solution, `${x.area}・成本${x.cost}`]));
  }
  const om = actionPlan.others;
  if (o && (om.market.length || om.threats.length)) {
    h(3, `其他來源建議（${om.market.length + om.threats.length}）`);
    table(['來源', '建議', '依據'], [...om.market.map((x) => [`市場 ${x.priority || ''}`.trim(), x.feature, `${x.reason ? `${x.reason}｜` : ''}${x.marketFinding}${x.metrics?.length ? `（${x.metrics.map((y) => `${y.label} ${y.text}`).join('；')}）` : ''}`]),
      ...om.threats.map((t) => ['威脅', t.name, String(t.strategy || '').replace(/\*\*/g, '')])]);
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
}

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

// 綜合報告（報告 Agent）：與畫面相同的 6 章；附錄沿用原報告的比較明細、功能差異、建議流程
const TYPE_TXT = { fact: '事實', inference: '推論' };
const URG_TXT = { high: '高', medium: '中', low: '低' };
const srcText = (list = [], sites = []) => {
  const name = (id) => sites.find((s) => s.id === id)?.name || '';
  const parts = list.map((s) => (s.type === 'page' ? `${name(s.siteId) || '頁面'}截圖` : s.type === 'metric' ? `財政部・${String(s.label || '').split('・').pop()}`
    : s.type === 'news' || s.type === 'link' ? (s.domain || '新聞') : s.type === 'threat' ? '威脅預警' : '')).filter(Boolean);
  return parts.length ? `〔${parts.join('・')}〕` : '';
};
function buildDigestBlocks({ project: p, results, threats, digest: d }) {
  const B = [];
  const sites = p.sites || [];
  const s = (x) => srcText(x.sources, sites);
  B.push({ t: 'h1', text: p.name });
  B.push({ t: 'p', text: `產出時間 ${fmtTime(results.report?.createdAt)}・${sites.map(siteName).join('、')}` });
  const cov = coverageNote(sites);
  B.push({ t: 'h2', text: '1. 核心摘要' });
  if (cov) B.push({ t: 'p', text: `**${cov}**` });
  if (d.headline) B.push({ t: 'p', text: `**${d.headline}**` });
  if (d.findings.length) B.push({ t: 'ol', items: d.findings.map((x) => `【${TYPE_TXT[x.type]}】${x.text}${s(x)}`) });
  if (d.insights.length) {
    B.push({ t: 'h2', text: '2. 關鍵洞察' });
    for (const x of d.insights) { B.push({ t: 'h3', text: x.title }); B.push({ t: 'ul', items: [`發現：${x.finding}`, `原因：${x.why}`, `影響：${x.impact}${s(x)}`] }); }
  }
  if (d.strengths.length || d.weaknesses.length) {
    B.push({ t: 'h2', text: '3. 競爭優劣勢' });
    const n = Math.max(d.strengths.length, d.weaknesses.length);
    B.push({ t: 'table', head: ['優勢', '劣勢'], rows: Array.from({ length: n }, (_, i) => [d.strengths[i] ? `${d.strengths[i].text}${s(d.strengths[i])}` : '', d.weaknesses[i] ? `${d.weaknesses[i].text}${s(d.weaknesses[i])}` : '']) });
  }
  if (d.market.length) {
    B.push({ t: 'h2', text: '4. 市場機會與潛在威脅' });
    B.push({ t: 'table', head: ['類型', '內容', '急迫性'], rows: d.market.map((x) => [x.kind === 'threat' ? '威脅' : '機會', `${x.text}${s(x)}`, URG_TXT[x.urgency] || '—']) });
  }
  if (d.recommendations.length) {
    B.push({ t: 'h2', text: '5. 改善與策略建議' });
    B.push({ t: 'table', head: ['優先', '建議', '解決什麼', '成本'], rows: d.recommendations.map((x) => [x.priority, x.title, `${x.solves}${x.raised ? '（因高風險威脅提前）' : ''}${s(x)}`, x.cost || '—']) });
  }
  B.push({ t: 'h2', text: '6. 綜合結論' });
  if (d.conclusion?.situation) B.push({ t: 'p', text: d.conclusion.situation });
  if (d.conclusion?.nextSteps?.length) { B.push({ t: 'p', text: '**下一步**' }); B.push({ t: 'ol', items: d.conclusion.nextSteps }); }
  if (d.limitations?.length) B.push({ t: 'note', text: `資料限制：${d.limitations.join('；')}` });
  // 附錄：原報告中的比較明細、功能差異、建議流程（同一份資料，不重新分析）
  const old = buildReportBlocks({ project: p, results, threats });
  const chapters = reportChapters({ project: p, results });
  const keep = [['compare', '附錄 A. 比較明細'], ['features', '附錄 B. 功能差異'], ['flowplan', '附錄 C. 建議功能與流程']];
  for (const [key, title] of keep) {
    const label = chapterLabel(chapters, key); if (!label) continue;
    const i = old.findIndex((b) => b.t === 'h2' && b.text === label); if (i < 0) continue;
    const j = old.findIndex((b, k) => k > i && b.t === 'h2');
    B.push({ t: 'h2', text: title }, ...old.slice(i + 1, j < 0 ? undefined : j));
  }
  B.push({ t: 'note', text: '事實取自擷取的頁面與政府公開資料；推論與建議由 AI 整合各分析結果產生，優先順序由系統依影響、急迫性與成本計算。' });
  return B;
}
