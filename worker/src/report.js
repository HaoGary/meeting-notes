// 報告 PDF（ca_jobs.kind = 'report_pdf'）
// - 內容全部取自資料庫中該次分析的結果（ca_results、ca_reports），不另外呼叫 AI
// - 以 Playwright 產生 A4 PDF（Docker 映像已安裝 Noto CJK 字型），存到 {projectId}/reports/run-{n}.pdf
// - 每條結論附依據（網站・頁面路徑・裝置）；網站概覽附首頁截圖縮圖
import { CORE_FEATURES } from './agents/compare.js';
import sharp from 'sharp';
import { isUnverified, unverifiedText } from './agents/verify.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PRIORITY_MATRIX = false;
// 摘要關鍵數字：依需求不在報告中呈現（保留程式）
const KEY_NUMBERS = false;

const PRIORITY = { P0: ['P0・立即處理', '#b91c1c', '#fef2f2'], P1: ['P1・近期改善', '#b45309', '#fffbeb'], P2: ['P2・持續優化', '#0369a1', '#f0f9ff'] };
const VAL = { yes: ['●', '有', '#059669'], partial: ['◐', '部分', '#d97706'], not_found: ['○', '無', '#9ca3af'], no: ['○', '沒有', '#9ca3af'], unverified: ['?', '未驗證', '#9ca3af'] };
// 功能檢核項目需要的頁面類型（保留供其他程式使用；報告不再據此顯示「未驗證」）
export const FEATURE_NEEDS = { '篩選與排序': ['listing', 'search'], '商品／服務詳情': ['detail'], '價格資訊': ['detail', 'listing'], '線上購買／預訂': ['detail', 'form'], '線上付款': ['form'], '詢問／聯絡表單': ['form', 'contact'], '會員登入／註冊': ['auth'], '訂單／紀錄查詢': ['auth'] };
const fmtUsd = (n) => `US$${Number(n || 0).toFixed(Number(n) < 1 ? 3 : 2)}`;
const fmtTime = (t) => new Date(t).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const ok = (d) => d && !d.insufficient;
// 依據用的簡短路徑：去掉查詢參數（以「?…」表示），過長截斷
const shortPath = (path, max = 32) => { const [p, q] = String(path || '/').split('?'); let s = p; try { s = decodeURIComponent(p); } catch { /* 保留 */ } if (s.length > max) s = `${s.slice(0, max - 1)}…`; return q ? `${s}?…` : s; };

/**
 * data: { project, sites:[{id,name,url,is_own}], report, agents:{agent:{siteId|'project':data}}, pages: Map(id→{path,site_id}), thumbs:{siteId:dataUrl} }
 */
export function buildReportHtml({ project, sites, report, agents, pages, thumbs = {}, shots = {} }) {
  const siteName = (id) => sites.find((s) => s.id === id)?.name || '';
  const ev = (list) => {
    const items = (list || []).map((e) => { const id = typeof e === 'string' ? e : e.pageId; const p = pages.get(id); if (!p) return null; return `${siteName(p.site_id)}・${shortPath(p.path)}${e.device ? `・${e.device === 'mobile' ? 'Mobile' : 'Desktop'}` : ''}`; }).filter(Boolean);
    return items.length ? `<div class="ev">依據：${items.map(esc).join('；')}</div>` : '';
  };
  const compare = ok(agents.compare?.project) ? agents.compare.project : null;
  const optimize = ok(agents.optimize?.project) ? agents.optimize.project : null;
  const master = ok(agents.master?.project) ? agents.master.project : null;
  const items = optimize?.items || [];
  const h2 = (t) => `<h2>${esc(t)}</h2>`;
  const out = [];
  const shotsMode = project.settings?.mode === 'shots';
  const ordered = [...sites].sort((a, b) => Number(!!b.is_own) - Number(!!a.is_own)); // 我方放第一欄
  // 比較總覽矩陣、功能覆蓋率、優先級矩陣（與後台畫面相同的判定，沿用既有結果）
  const VERDICT = { lead: ['▲', '領先', '#047857', '#ecfdf5'], par: ['●', '相近', '#4b5563', '#f3f4f6'], lag: ['▼', '較弱', '#b91c1c', '#fef2f2'], unknown: ['？', '資料不足', '#9ca3af', '#f9fafb'] };
  const vbadge = (v) => { const x = VERDICT[v] || VERDICT.unknown; return `<span class="vb" style="color:${x[2]};background:${x[3]}">${x[0]} ${x[1]}</span>`; };
  const verdictRows = (compare?.rows || []).filter((r) => r.cells);
  const hasVerdicts = verdictRows.some((r) => Object.values(r.cells).some((x) => x?.verdict && x.verdict !== 'unknown'));
  const vcount = (s) => { const n = { lead: 0, par: 0, lag: 0, unknown: 0 }; for (const r of verdictRows) n[r.cells[s.id]?.verdict || 'unknown'] += 1; return n; };
  const SCORE = { yes: 1, partial: 0.5, not_found: 0, no: 0 };
  const coverage = (list, s) => { const v = list.map((m) => m.values?.[s.id]); return !v.length || v.some((x) => x == null || !(x in SCORE)) ? null : Math.round((v.reduce((n, x) => n + SCORE[x], 0) / v.length) * 100); };
  const ownSite = ordered.find((s) => s.is_own);
  const ownGap = (m) => !!ownSite && ['not_found', 'no'].includes(m.values?.[ownSite.id]) && ordered.some((s) => !s.is_own && m.values?.[s.id] === 'yes');
  const limitations = [...(master?.limitations || [])];
  for (const [agent, label] of [['compare', '競品比較'], ['optimize', '優化建議'], ['master', '結論摘要']]) if (agents[agent]?.project?.insufficient) limitations.push(`${label}資料不足：${agents[agent].project.reason}`);
  const gaps = [...new Set([...limitations, ...(compare?.dataGaps || []), ...(optimize?.dataGaps || [])])];
  // 未驗證項目（擷取範圍內無法確認，不列為缺點）：比較與建議兩處合併
  const unverified = {};
  for (const m of [compare?.unverified, optimize?.unverified]) for (const [id, list] of Object.entries(m || {})) for (const t of list || []) { const cur = (unverified[id] ||= []); if (!cur.includes(t)) cur.push(t); }
  for (const [id, d] of Object.entries(agents.function || {})) if (d && !d.insufficient) {
    const cur = (unverified[id] ||= []);
    for (const t of [...(d.forms || []).flatMap((f) => (f.issues || []).filter(isUnverified)), ...(d.unverified || [])]) if (!cur.includes(t)) cur.push(t);
  }
  for (const id of Object.keys(unverified)) unverified[id] = [...new Set(unverified[id].map((t) => unverifiedText(t)))];
  const unverifiedCount = Object.values(unverified).reduce((n, l) => n + l.length, 0);

  out.push(`<header class="cover"><h1>${esc(project.name)}</h1>
    <div class="meta">產出時間 ${esc(fmtTime(report.created_at))}・${sites.length} 個網站</div>
    ${shotsMode && project.settings?.brief ? `<div class="meta">截圖分析・分析需求：${esc(project.settings.brief)}</div>` : ''}
    <div class="chips">${sites.map((s) => `<span class="chip${s.is_own ? ' own' : ''}">${esc(s.name)}${s.is_own && !s.name.includes('我方') ? '（我方）' : ''}</span>`).join('')}</div></header>`);

  // 1. 整體分析摘要
  out.push(h2('1. 整體分析摘要'));
  out.push(`<p class="lead">${esc(master?.summary || compare?.summary || report.summary || '資料不足')}</p>`);
  if (master?.keyPoints?.length) out.push(`<ul>${master.keyPoints.slice(0, 3).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`);
  {
    const kn = [];
    if (hasVerdicts) {
      if (ownSite) { const n = vcount(ownSite); kn.push(['我方比較面向', `領先 ${n.lead}・相近 ${n.par}・較弱 ${n.lag}`]); }
      else { const leads = ordered.map((s) => [s, vcount(s).lead]); const max = Math.max(...leads.map((x) => x[1])); const tops = leads.filter((x) => x[1] === max); if (max > 0) kn.push(['領先面向最多', `${tops.map((x) => x[0].name).join('、')}（${tops.length > 1 ? '各 ' : ''}${max}／${verdictRows.length}）`]); }
    }
    const core = (compare?.matrix || []).filter((m) => (compare?.keyFeatures?.items?.length ? compare.keyFeatures.items.map((x) => x.feature) : CORE_FEATURES).includes(m.feature));
    if (core.length) kn.push(ownSite ? ['功能差距', `${core.filter(ownGap).length} 項`] : ['核心功能有差異', `${core.filter((m) => new Set(ordered.map((s) => m.values[s.id] ?? 'none')).size > 1).length}／${core.length} 項`]);
    if (items.length) kn.push(!sites.some((s) => s.is_own) ? ['值得參考的做法', `${items.length} 項`] : ['P0 建議', `${items.filter((x) => x.priority === 'P0').length} 項`]);
    if (KEY_NUMBERS && kn.length) out.push(`<div class="kn">${kn.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>`);
  }
  const market = project.settings?.mode === 'market' || !sites.some((s) => s.is_own); // 市場研究模式：不分 P0–P2，依採用網站數排序（與前端 isMarketMode 相同）
  if (items.length && !market) out.push(`<div class="small">改善建議：${Object.keys(PRIORITY).map((k) => `${k} ${items.filter((x) => x.priority === k).length} 項`).join('・')}${gaps.length ? `；資料不足／分析限制 ${gaps.length} 項（見附錄）` : ''}</div>`);

  // 第 2～5 節共用的對照表樣式：網站色標頭（可再分兩欄）、第一欄淡粉底、全格線
  const COLORS = ['#8b3f86', '#3a8fd4', '#2458b5', '#0f766e', '#b45309'];
  const siteLabel = (s) => `${esc(s.name)}${s.is_own && !s.name.includes('我方') ? '（我方）' : ''}`;
  const siteHead = (first, sub) => `<thead><tr><th${sub ? ' rowspan="2"' : ''} style="width:14%">${first}</th>${ordered.map((s, i) => `<th${sub ? ' colspan="2"' : ''} style="background:${COLORS[i % COLORS.length]};color:#fff">${siteLabel(s)}</th>`).join('')}</tr>${sub ? `<tr>${ordered.map(() => `<th class="pro">${sub[0]}</th><th class="con">${sub[1]}</th>`).join('')}</tr>` : ''}</thead>`;
  const pts = (arr) => (arr?.length ? `<ol class="pts">${arr.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>` : '<span class="muted">—</span>');

  // 章節與後台畫面（分析結果／報告頁）一致：1 摘要、2 競品比較、3 功能差異、4 優先改善建議（值得參考的做法）、5 建議功能與流程、6 市場數據與產品機會
  const differs = (m) => new Set(ordered.map((s) => m.values[s.id] ?? 'none')).size > 1;
  const diffFeatures = (compare?.matrix || []).filter(differs);
  // 功能差異：比較 Agent 依產業挑選的 10 項重要功能（舊結果沒有時用預設的核心功能）
  const keyNames = compare?.keyFeatures?.items?.length ? compare.keyFeatures.items.map((x) => x.feature) : CORE_FEATURES;
  const coreFeatures = (compare?.matrix || []).filter((m) => keyNames.includes(m.feature));
  const catsOf = Object.fromEntries(ordered.map((s) => [s.id, new Set([...pages.values()].filter((p) => p.site_id === s.id && p.status === 'done').map((p) => p.category))]));
  const valOf = (m, s) => VAL[m.values[s.id]]; // 畫面不顯示「未驗證」：AI 依頁面與截圖判定，找不到即為「無」
  const featureRow = (m) => `<tr><td class="lab">${esc(m.feature)}${ownGap(m) ? '<span class="gap">我方缺少</span>' : ''}</td>${ordered.map((s) => { const v = valOf(m, s); return `<td class="c" style="color:${v ? v[2] : '#d1d5db'}${ownGap(m) && s.is_own ? ';background:#fffbeb' : ''}"><span style="display:inline-block;width:5.5em;text-align:left">${v ? `${v[0]} ${v[1]}` : '—'}</span></td>`; }).join('')}</tr>`;
  // 依群組列出（群組列只顯示群組名稱）
  const featureTable = (list) => {
    const groups = [];
    for (const m of compare.matrix) { let g = groups.find((x) => x.name === m.group); if (!g) groups.push((g = { name: m.group, all: [], show: [] })); g.all.push(m); if (list.includes(m)) g.show.push(m); }
    return `<table class="grid">${siteHead('功能')}<tbody>${groups.filter((g) => g.show.length).map((g) => `<tr class="grp-row"><td class="lab" colspan="${ordered.length + 1}"><b>${esc(g.name)}</b></td></tr>${g.show.map(featureRow).join('')}`).join('')}</tbody></table>`;
  };
  const featureBlock = () => (coreFeatures.length ? `${featureTable(coreFeatures)}<div class="note">${compare?.keyFeatures?.items?.length ? `依${esc(compare.keyFeatures.basis || '網站內容')}由 AI 挑選的重要功能` : '10 項核心功能'}（完整檢核見附錄）。</div>` : '<p class="muted">沒有核心功能的檢核結果。</p>');
  const featureSection = !!(coreFeatures.length && hasVerdicts); // 與畫面相同：有判定的新格式才獨立成第 3 章

  // 單站發現（與畫面第 2 節相同，只列響應式；第 2 節已引用的不重複）
  const cited = new Set(compare?.cited || []);
  const SEV = { high: '高', medium: '中', low: '低' }; const SO = { high: 0, medium: 1, low: 2 };
  const rwdCell = (s) => {
    const d = agents.rwd?.[s.id];
    if (!d) return '<td colspan="2" class="muted">未分析</td>';
    if (d.insufficient) return '<td colspan="2" class="muted">資料不足</td>';
    const list = (d.issues || []).map((x, i) => ({ src: `rwd:issue:${i}`, t: x.title, sev: x.severity, ev: x.evidence }));
    if (!list.length) return '<td colspan="2" class="muted">沒有明顯問題</td>';
    const fresh = list.filter((x) => !cited.has(`${s.id}|${x.src}`)).sort((x, y) => (SO[x.sev] ?? 2) - (SO[y.sev] ?? 2));
    if (!fresh.length) return '<td colspan="2" class="muted">重點已列於上方</td>';
    return `<td colspan="2" class="l">${fresh.slice(0, 2).map((x) => `<div>【影響${SEV[x.sev] || '低'}】${esc(x.t)}${ev(x.ev)}</div>`).join('')}${fresh.length > 2 ? `<div class="small">另有 ${fresh.length - 2} 項（見後台詳細分析）</div>` : ''}</td>`;
  };

  // 2. 競品比較：各面向優缺點、整體評估、響應式（一張表）＋體驗分數；舊格式的功能差異也在此節
  out.push(h2('2. 競品比較'));
  if (!compare) out.push(`<p class="muted">資料不足：${esc(agents.compare?.project?.reason || '沒有進行競品比較')}</p>`);
  // 領先／相近／較弱矩陣依需求不輸出（2026/12/14）
  {
    const txt = (arr) => (arr || []).slice(0, 3).map((x) => x.text ?? x);
    const rows = [];
    for (const r of compare?.rows || []) rows.push(`<tr><td class="lab"><b>${esc(r.topic)}</b></td>${ordered.map((s) => {
      const c = r.cells?.[s.id] || { verdict: 'unknown' };
      if (c.verdict === 'unknown') return '<td colspan="2" class="muted">資料不足</td>';
      if (!c.pros && !c.cons) return `<td colspan="2">${esc(c.text)}</td>`;
      return `<td class="l">${pts(c.pros)}</td><td class="l">${pts(c.cons)}</td>`;
    }).join('')}</tr>`);
    if (compare?.perSite && Object.keys(compare.perSite).length) rows.push(`<tr><td class="lab"><b>整體評估</b></td>${ordered.map((s) => {
      const ps = compare.perSite[s.id];
      return ps ? `<td class="l">${pts(txt(ps.strengths))}</td><td class="l">${pts(txt(ps.weaknesses))}</td>` : '<td colspan="2" class="muted">資料不足</td>';
    }).join('')}</tr>`);
    if (!shotsMode) rows.push(`<tr><td class="lab"><b>響應式</b></td>${ordered.map(rwdCell).join('')}</tr>`);
    if (compare?.rows?.length || compare?.perSite) {
      out.push(`<table class="grid pc">${siteHead('比較面向', ['優點', '缺點'])}<tbody>${rows.join('')}</tbody></table><div class="note">優點、缺點為 AI 依擷取頁面與截圖整理；「—」表示此面向沒有觀察到。</div>`);
    } else if (compare?.highlights?.length) {
      out.push(compare.highlights.map((x) => `<div class="item"><div class="t">${esc(x.title)}</div><div>${esc(x.detail)}</div>${ev(x.evidence)}</div>`).join(''));
    }
  }
  if (compare?.dimensions?.length) {
    out.push('<h3>體驗分數（0–100）</h3>');
    out.push(`<table class="grid">${siteHead('面向')}<tbody>${compare.dimensions.map((d) => {
      const vals = ordered.map((s) => d.scores[s.id]); const top = Math.max(...vals.map((v) => v ?? -1));
      return `<tr><td class="lab">${esc(d.label)}</td>${vals.map((v) => `<td class="c${v != null && v === top ? ' b' : ''}">${v ?? '—'}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table><div class="note">AI 依截圖判讀；「—」為資料不足或沒有有效依據；每列最高分以粗體標示；評分理由見附錄。</div>`);
  }
  if (!featureSection && compare?.matrix?.length) { out.push('<h3>功能差異</h3>'); out.push(featureBlock()); }

  // 3. 功能差異
  if (featureSection) { out.push(h2('3. 功能差異')); out.push(featureBlock()); }

  // 4. 優先改善建議（市場研究模式：值得參考的做法）；沒有獨立的功能差異章時為第 3 章（與畫面相同）
  let chap = featureSection ? 4 : 3;
  out.push(h2(market ? `${chap}. 值得參考的做法` : optimize?.target ? `${chap}. 優先改善建議（${optimize.target.name}）` : `${chap}. 優先改善建議`));
  // 優先級矩陣：依需求不在報告中呈現（保留程式，PRIORITY_MATRIX 改為 true 即可恢復）
  if (PRIORITY_MATRIX && items.length) {
    const n = sites.length; const COST = ['低', '中', '高'];
    const yOf = market ? (it) => { const k = (it.sites || []).length; return !k ? null : k >= n ? 0 : k >= Math.ceil(n / 2) ? 1 : 2; } : (it) => ({ 高: 0, 中: 1, 低: 2 }[it.impact] ?? null);
    const placed = items.map((it) => ({ it, y: yOf(it), x: COST.indexOf(it.cost) })).filter((p) => p.y != null && p.x >= 0);
    if (placed.length >= 2) {
      const rows = market ? [`全部 ${n} 站採用`, `${Math.ceil(n / 2)} 站以上`, '少數網站'] : ['影響高', '影響中', '影響低'];
      out.push(`<table class="grid pm"><thead><tr><th style="width:16%"></th>${COST.map((c) => `<th>成本${c}</th>`).join('')}</tr></thead><tbody>${rows.map((label, y) => `<tr><td class="lab"><b>${label}</b></td>${COST.map((c, x) => `<td class="l"${y === 0 && x === 0 ? ' style="background:#f0fdf4"' : ''}>${placed.filter((p) => p.y === y && p.x === x).map(({ it }) => `<span class="pmi"${market ? '' : ` style="color:${(PRIORITY[it.priority] || PRIORITY.P2)[1]}"`}>${market ? '' : `${esc(it.priority)}・`}${esc(it.title)}</span>`).join('')}</td>`).join('')}</tr>`).join('')}</tbody></table>${placed.length < items.length ? `<div class="note">另有 ${items.length - placed.length} 項缺少判定，只列在下表。</div>` : ''}`);
    }
  }
  if (!optimize) out.push('<p class="muted">資料不足：AI 沒有產生改善建議</p>');
  else if (!items.length) out.push('<p class="muted">沒有產生有足夠依據的改善建議</p>');
  else if (market) {
    out.push('<div class="small">市場研究模式：整理各網站值得參考的做法。</div>');
    out.push(`<table class="grid"><thead><tr><th style="width:26%">做法</th><th>常見缺口／參考做法／效益</th><th style="width:10%">面向</th><th style="width:7%">成本</th></tr></thead><tbody>${items.slice().sort((a, b) => (b.sites?.length || 0) - (a.sites?.length || 0)).map((x) => `<tr><td class="l"><b>${esc(x.title)}</b></td>
        <td class="l"><div><b>缺口</b> ${esc(x.problem)}</div><div><b>做法</b> ${esc(x.solution)}</div><div><b>效益</b> ${esc(x.benefit)}</div></td><td>${esc(x.area)}</td><td>${esc(x.cost)}</td></tr>`).join('')}</tbody></table>`);
  } else if (items.some((x) => x.current)) {
    // 比較模式（P0 階段 B）：我方現況 → 競品做法縮圖、差距、影響任務、驗證指標、判斷依據
    const img = (list, label) => { const e = (list || []).find((x) => shots[x.pageId]); return e ? `<figure><img src="${shots[e.pageId]}" alt=""><figcaption>${esc(label)}・${esc(shortPath(pages.get(e.pageId)?.path))}</figcaption></figure>` : `<figure class="none"><div class="noimg">${esc(label)}：沒有截圖</div></figure>`; };
    out.push('<div class="small">優先順序由系統依影響程度與依據計算：影響高且可信度不是低 → P0（最多 3 項）；影響中，或影響高但可信度低 → P1；其他 → P2。</div>');
    if (optimize.rejected) out.push(`<div class="small">已剔除 ${optimize.rejected} 項依據不足或語氣為假設的建議。</div>`);
    out.push(items.map((x) => {
      const [, color] = PRIORITY[x.priority] || PRIORITY.P2;
      return `<div class="rec2"><div class="rh"><span class="pri" style="color:${color};border-color:${color}">${x.priority}</span><b>${esc(x.title)}</b><span class="small">${esc(x.area)}・成本${esc(x.cost)}</span></div>
        <div class="thumbs">${img(x.ownEvidence, '我方現況')}${x.competitor ? img(x.compEvidence, '競品做法') : ''}</div>
        <table class="kv"><tbody><tr><th>我方現況</th><td>${esc(x.current)}</td></tr>${x.competitor ? `<tr><th>競品做法</th><td>${esc(x.competitor)}</td></tr>` : ''}
        <tr><th>差距</th><td>${esc(x.gap)}</td></tr>${x.solution ? `<tr><th>改善做法</th><td>${esc(x.solution)}</td></tr>` : ''}<tr><th>影響任務</th><td>${esc(x.taskLabel || x.task)}</td></tr>
        <tr><th>驗證指標</th><td>${esc(x.metric)}</td></tr><tr><th>判斷依據</th><td>${esc(x.basis)}</td></tr></tbody></table></div>`;
    }).join(''));
  } else {
    if (!optimize.target) out.push('<div class="small">未指定我方網站：以下為各競品值得參考的做法。</div>');
    out.push(`<table class="grid"><thead><tr><th style="width:9%;white-space:nowrap">優先級</th><th style="width:24%">建議</th><th>問題／方案／效益</th><th style="width:10%">面向</th><th style="width:7%">成本</th></tr></thead><tbody>${items.map((x) => {
      const [, color] = PRIORITY[x.priority] || PRIORITY.P2;
      return `<tr><td class="lab"><span style="color:${color};border:1px solid ${color};background:#fff;font-weight:700;padding:0 6px;border-radius:10px">${x.priority}</span></td><td class="l"><b>${esc(x.title)}</b></td>
        <td class="l"><div><b>問題</b> ${esc(x.problem)}</div><div><b>方案</b> ${esc(x.solution)}</div><div><b>效益</b> ${esc(x.benefit)}</div></td><td>${esc(x.area)}</td><td>${esc(x.cost)}</td></tr>`;
    }).join('')}</tbody></table>`);
  }

  // 5. 建議功能與流程（流程規劃 Agent；畫面上的流程圖在 PDF 以步驟清單呈現）
  const plan = agents.function?.project?.kind === 'flowplan' ? agents.function.project : null;
  if (plan) {
    chap += 1;
    out.push(h2(`${chap}. 建議功能與流程`));
    const SRC = { observed: '競品觀察', ai: 'AI 規劃建議' };
    const TYPE = { start: '起點', action: '操作', system: '系統', decision: '判斷', end: '終點' };
    if (plan.summary) out.push(`<p>${esc(plan.summary)}</p>`);
    if (plan.principles?.length) out.push(`<ul>${plan.principles.map((x) => `<li><b>${esc(String(x.text || '').replace(/[。．.]$/, ''))}</b>${x.reason ? `：${esc(x.reason)}` : ''}</li>`).join('')}</ul>`);
    const feats = plan.features || [];
    if (feats.length) {
      const groups = [];
      for (const f of feats) { let g = groups.find((x) => x.name === f.group); if (!g) groups.push((g = { name: f.group, items: [] })); g.items.push(f); }
      out.push('<h3>建議功能</h3>');
      out.push(`<table class="grid"><thead><tr><th style="width:22%">功能</th><th>說明</th><th style="width:9%">等級</th><th style="width:14%">來源</th></tr></thead><tbody>${groups.map((g) => `<tr class="grp-row"><td class="lab" colspan="4"><b>${esc(g.name)}</b></td></tr>${g.items.map((f) => `<tr><td class="l"><b>${esc(f.name)}</b></td><td class="l">${esc(f.desc)}</td><td>${esc(f.level)}</td><td>${esc(SRC[f.source] || '')}</td></tr>`).join('')}`).join('')}</tbody></table>`);
    }
    if (plan.flows?.length) {
      out.push('<h3>建議流程</h3>');
      for (const fl of plan.flows) {
        const byId = new Map((fl.nodes || []).map((n) => [n.id, n]));
        const branches = (id) => (fl.edges || []).filter((e) => e.from === id && e.kind !== 'next' && byId.get(e.to)).map((e) => `${e.label ? `${esc(e.label)} → ` : '→ '}${esc(byId.get(e.to).label)}`);
        out.push(`<div class="flow"><div class="t"><b>${esc(fl.name)}</b></div>${fl.goal ? `<div class="small">${esc(fl.goal)}</div>` : ''}${fl.rationale?.length ? `<ul>${fl.rationale.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
          <ol class="steps">${(fl.nodes || []).map((n) => { const br = branches(n.id); return `<li><span class="small">［${TYPE[n.type] || ''}］</span>${esc(n.label)}${n.detail ? `<span class="small">：${esc(n.detail)}</span>` : ''}${n.source === 'ai' ? '<span class="small">（AI 規劃建議）</span>' : ''}${br.length ? `<div class="small">${br.join('；')}</div>` : ''}</li>`; }).join('')}</ol></div>`);
      }
      out.push('<div class="note">流程圖請見後台「功能流程」頁籤；此處依節點順序列出步驟，分支條件列在步驟下方。</div>');
    }
  }

  // 6. 市場數據與產品機會（市場洞察；數字來自資料庫計算的市場指標）
  const mk = !shotsMode && ok(agents.market?.project) ? agents.market.project : null;
  if (mk) {
    chap += 1;
    out.push(h2(`${chap}. 市場數據與產品機會`));
    const cur = project.industries?.codes || [];
    if (cur.length && [...cur].sort().join() !== [...(mk.industryCodes || [])].sort().join()) out.push('<div class="small">注意：確認的產業在產生市場洞察後已變更，以下內容依產生當時的產業。</div>');
    out.push(`<div class="small">依據產業：${esc(mk.industries.map((x) => x.name).join('、'))}${mk.period ? `・${esc(mk.period.from)}～${esc(mk.period.to)}` : ''}・資料來源：財政部電子發票開放資料、稅籍登記（電子發票口徑，不等於產業營業額）</div>`);
    for (const w of mk.warnings || []) out.push(`<div class="small">⚠ ${esc(w)}</div>`);
    if (mk.summary) out.push(`<p>${esc(mk.summary)}<span class="small">（AI 推論）</span></p>`);
    const metrics = (mk.metrics || []).filter((m) => ['amount', 'yoyPeriod', 'avgPerInvoice', 'carrierShare', 'businesses', 'peak', 'low', 'topCities', 'fastestCity'].includes(m.key));
    if (metrics.length) out.push(`<table class="grid"><thead><tr><th style="width:20%">產業</th><th style="width:30%">市場指標</th><th>數值</th><th style="width:18%">期間</th></tr></thead><tbody>${metrics.map((m) => `<tr><td class="l">${esc(m.industry)}</td><td class="l">${esc(m.label)}</td><td class="l">${esc(m.text)}</td><td>${esc(m.period || '')}</td></tr>`).join('')}</tbody></table>`);
    const sg = mk.suggestions || [];
    if (!sg.length) out.push('<p class="muted">沒有通過依據檢查的功能建議</p>');
    else out.push(`<table class="grid"><thead><tr><th style="width:8%">優先級</th><th style="width:18%">建議功能</th><th>市場發現／理由／驗證</th><th style="width:16%">競品現況</th>${mk.target ? '<th style="width:9%">我方現況</th>' : ''}<th style="width:8%">依據</th></tr></thead><tbody>${sg.map((x) => {
      const [, color] = PRIORITY[x.priority] || PRIORITY.P2;
      return `<tr><td class="lab"><span style="color:${color};border:1px solid ${color};background:#fff;font-weight:700;padding:0 6px;border-radius:10px">${x.priority}</span></td><td class="l"><b>${esc(x.feature)}</b></td>
        <td class="l"><div><b>市場</b> ${esc(x.marketFinding)}</div><div class="small">${x.metrics.map((m) => `${esc(m.label)} ${esc(m.text)}`).join('；')}</div><div><b>理由</b> ${esc(x.reason)}</div><div><b>價值</b> ${esc(x.value)}</div><div><b>驗證</b> ${esc(x.validation)}</div></td>
        <td class="l">${x.competitorRef ? `${esc(x.competitorRef.sites.join('、'))}${ev(x.competitorRef.evidence)}` : '<span class="muted">沒有競品依據</span>'}</td>${mk.target ? `<td>${esc(x.ownStatus || '無法判斷')}</td>` : ''}<td>${esc(x.strength)}${x.strengthReasons?.length ? `<div class="small">${esc(x.strengthReasons.join('、'))}</div>` : ''}</td></tr>`;
    }).join('')}</tbody></table>`);
    out.push('<div class="note">市場指標由系統依政府資料計算；建議與機會為 AI 推論；依據強度由系統依引用的市場指標數、競品頁面依據、採用的競品數、指標與建議類型的關聯計算，不符合時降一級。</div>');
    if (mk.opportunities?.length) out.push(`<h3>市場機會</h3><ul>${mk.opportunities.map((x) => `<li><b>${esc(x.title)}</b>：${esc(x.detail)}<span class="small">（${x.metrics.map((m) => `${esc(m.label)} ${esc(m.text)}`).join('；')}）</span></li>`).join('')}</ul>`);
    const tv = [...(mk.hypotheses || []).map((h) => `${h.text}${h.validation ? `；驗證：${h.validation}` : ''}`), ...(mk.toVerify || [])];
    if (tv.length) out.push(`<h3>待驗證</h3><ul>${tv.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`);
  }

  // 附錄
  out.push('<h2 style="break-before:page">附錄</h2>');
  let ax = 0; const ah = (t) => `<h3>${'ABCDEF'[ax++]}. ${t}</h3>`; // 附錄編號依實際有的項目排列
  out.push(ah('網站概覽'));
  out.push(`<div class="sites">${ordered.map((s) => {
    const ux = ok(agents.uiux?.[s.id]) ? agents.uiux[s.id] : null; const rs = ok(agents.research?.[s.id]) ? agents.research[s.id] : null;
    return `<div class="site">${thumbs[s.id] ? `<img src="${thumbs[s.id]}" alt="">` : '<div class="noimg">沒有首頁截圖</div>'}
      <div class="sname">${esc(s.name)}${s.is_own ? '<span class="tag">我方</span>' : ''}</div>${/^shots:/.test(s.url) ? '' : `<div class="url">${esc(s.url)}</div>`}
      ${rs?.stats ? `<div class="small">分析 ${rs.stats.pageCount} 頁${rs.stats.failed ? `・失敗 ${rs.stats.failed} 頁` : ''}</div>` : ''}
      <div class="small">${esc(ux?.summary || rs?.summary || '')}</div></div>`;
  }).join('')}</div>`);
  // 每個分數的理由與依據（UI/UX 六項＋響應式）
  const LABELS = { firstImpression: '第一印象', navigation: '導覽', readability: '可讀性', cta: '行動呼籲', trust: '信任感', accessibility: '無障礙', rwd: '響應式' };
  const CONF = { high: '高', medium: '中', low: '低' };
  const scoreRows = ordered.map((s) => {
    const ux = ok(agents.uiux?.[s.id]) ? agents.uiux[s.id] : null; const rw = ok(agents.rwd?.[s.id]) ? agents.rwd[s.id] : null;
    const rows = [...(ux ? Object.keys(LABELS).filter((k) => k !== 'rwd').map((k) => [k, ux.scores?.[k], ux.scoreDetails?.[k]]) : []), ...(rw ? [['rwd', rw.score, rw.scoreDetail]] : [])];
    return rows.length ? `<div class="block"><h3>${esc(s.name)}</h3><table><thead><tr><th style="width:70px">面向</th><th class="c" style="width:44px">分數</th><th class="c" style="width:50px">信心度</th><th>理由與依據</th></tr></thead><tbody>${rows.map(([k, n, d]) =>
      `<tr><td>${LABELS[k]}</td><td class="c">${n ?? '—'}</td><td class="c">${esc(CONF[d?.confidence] || '—')}</td><td>${n == null ? `<div class="muted">${esc(d?.note || '資料不足，未評分')}</div>` : ''}${esc(d?.reason || '')}${ev(d?.evidence)}</td></tr>`).join('')}</tbody></table></div>` : '';
  }).filter(Boolean);
  if (scoreRows.length) { out.push(ah('評分理由與依據')); out.push(scoreRows.join('')); }
  if (compare?.matrix?.length) { out.push(ah('完整功能檢核')); out.push(featureTable(compare.matrix)); }
  if (gaps.length) { out.push(ah('資料不足與分析限制')); out.push(`<ul>${gaps.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`); }
  out.push('<div class="foot">分析依據為擷取當下的公開頁面與截圖；評分與建議屬 AI 判讀，每條結論都附有依據頁面，建議搭配實際數據（轉換率、使用者訪談）一起評估。</div>');

  return `<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${esc(project.name)}｜競品網站分析報告</title><style>
  @page { size: A4; margin: 16mm 14mm 18mm; }
  * { box-sizing: border-box; }
  body { font-family: "Noto Sans CJK TC", "Noto Sans TC", "PingFang TC", sans-serif; color: #111827; font-size: 10.5pt; line-height: 1.7; margin: 0; }
  h1 { font-size: 22pt; margin: 4px 0; } h2 { font-size: 14pt; margin: 22px 0 8px; padding-bottom: 4px; border-bottom: 2px solid #e5e7eb; break-after: avoid; }
  h3 { font-size: 11.5pt; margin: 14px 0 6px; break-after: avoid; }
  .kicker, .meta, .note, .small, .url, .muted, .grp { color: #6b7280; } .kicker { font-size: 9pt; } .meta { font-size: 9.5pt; }
  .vb { display: inline-block; padding: 1px 8px; border-radius: 4px; font-weight: 700; font-size: 9pt; white-space: nowrap; }
  .kn { display: flex; gap: 28px; margin: 8px 0 4px; } .kn span { display: block; font-size: 8.5pt; color: #6b7280; } .kn b { font-size: 11pt; }
  .gap { display: inline-block; margin-left: 6px; padding: 0 5px; border-radius: 4px; font-size: 8pt; font-weight: 700; color: #92400e; background: #fef3c7; }
  tr.grp-row td { background: #f9f8f6; color: #6b7280; }
  .pm td.l { vertical-align: top; height: 42px; } .pmi { display: inline-block; margin: 2px 4px 2px 0; padding: 1px 6px; border-radius: 4px; background: #f3f4f6; font-size: 8.5pt; font-weight: 600; }
  .note, .small { font-size: 8.5pt; } .url { font-size: 8.5pt; word-break: break-all; } .grp { font-size: 8pt; margin-left: 6px; }
  .chips { margin-top: 8px; } .chip { display: inline-block; border: 1px solid #d1d5db; border-radius: 12px; padding: 1px 10px; margin: 0 6px 6px 0; font-size: 9pt; }
  .chip.own { background: #4f46e5; color: #fff; border-color: #4f46e5; }
  .cover { padding-bottom: 10px; border-bottom: 1px solid #e5e7eb; } .lead { font-size: 11pt; }
  .sites { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; } .site { border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px; break-inside: avoid; }
  .site img, .noimg { width: 100%; aspect-ratio: 16 / 10; object-fit: cover; object-position: top; border-radius: 4px; border: 1px solid #f3f4f6; }
  .noimg { display: flex; align-items: center; justify-content: center; background: #f9fafb; color: #9ca3af; font-size: 8.5pt; }
  .sname { font-weight: 700; margin-top: 6px; } .tag { background: #eef2ff; color: #4338ca; font-size: 8pt; border-radius: 4px; padding: 0 5px; margin-left: 6px; }
  table { width: 100%; border-collapse: collapse; font-size: 9.5pt; } th { background: #f9fafb; text-align: left; font-weight: 600; }
  th, td { border-bottom: 1px solid #e5e7eb; padding: 5px 6px; } tr { break-inside: avoid; } .c { text-align: center; } .b { font-weight: 800; }
  .item, .rec, .block { break-inside: avoid; margin-bottom: 10px; } .item .t, .rec .t { font-weight: 700; }
  .rec { border-left: 4px solid; padding-left: 10px; } .ev { color: #6b7280; font-size: 8.5pt; margin-top: 2px; }
  .lbl { font-weight: 700; font-size: 9.5pt; margin-top: 4px; }
  table.grid { border: 1.5px solid #d1d5db; } table.grid th, table.grid td { border: 1px solid #d1d5db; text-align: center; vertical-align: middle; padding: 7px 8px; }
  table.grid th { background: #e5e7eb; font-size: 10.5pt; } table.grid td.lab { background: #fcefee; }
  table.pc th.pro { background: #5aa96b; color: #fff; } table.pc th.con { background: #eceef1; } table.grid td.l { text-align: left; vertical-align: top; }
  .flow { break-inside: avoid; margin-bottom: 12px; } .flow ul { margin: 4px 0; } ol.steps { margin: 4px 0 0; padding-left: 20px; } ol.steps li { margin-bottom: 3px; }
  ol.pts { margin: 0; padding-left: 16px; } ol.pts li { margin-bottom: 2px; } .good { color: #047857; } .bad { color: #b91c1c; }
  ul { margin: 4px 0; padding-left: 20px; } li { margin-bottom: 3px; }
  .foot { margin-top: 24px; color: #9ca3af; font-size: 8.5pt; }
  .rec2 { border: 1px solid #d1d5db; border-radius: 6px; padding: 8px 10px; margin-bottom: 10px; break-inside: avoid; }
  .rec2 .rh { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; } .pri { border: 1px solid; border-radius: 10px; padding: 0 6px; font-weight: 700; font-size: 9pt; }
  .thumbs { display: flex; gap: 8px; margin-bottom: 6px; } .thumbs figure { margin: 0; width: 38%; } .thumbs img, .thumbs .noimg { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; object-position: top; border: 1px solid #e5e7eb; border-radius: 4px; }
  .thumbs figcaption { font-size: 8pt; color: #6b7280; } table.kv th { width: 72px; background: none; color: #6b7280; vertical-align: top; } table.kv td, table.kv th { border-bottom: 1px solid #f3f4f6; padding: 3px 6px; }
  </style></head><body>${out.join('\n')}</body></html>`;
}

// 首頁 Desktop 截圖縮圖（上方 16:10 範圍）
async function thumbOf(store, page) {
  const path = page?.shots?.desktop || page?.shots?.mobile;
  if (!path) return null;
  try {
    const buf = await store.download(path);
    const img = sharp(buf); const meta = await img.metadata();
    const h = Math.min(meta.height, Math.round(meta.width * 10 / 16));
    const out = await img.extract({ left: 0, top: 0, width: meta.width, height: h }).resize({ width: 640 }).jpeg({ quality: 70 }).toBuffer();
    return `data:image/jpeg;base64,${out.toString('base64')}`;
  } catch { return null; }
}

export async function processPdfJob(job, { store, browser, log = console.log }) {
  const project = await store.getProject(job.project_id);
  const report = await store.getReport(job.project_id, job.run_no);
  if (!report) return { status: 'failed', error: '這次分析沒有報告' };
  const sites = await store.sitesOf(job.project_id);
  const rows = await store.resultsOf(job.project_id, job.run_no);
  const agents = {};
  for (const r of rows) (agents[r.agent] ||= {})[r.site_id || 'project'] = r.data;
  const pageRows = await store.pagesForAnalysis(job.project_id);
  const pages = new Map(pageRows.map((p) => [p.id, p]));
  const thumbs = {};
  for (const s of sites) {
    const shotsMode = project.settings?.mode === 'shots'; // 截圖分析：以第一張上傳的截圖當縮圖
    const home = pageRows.filter((p) => p.site_id === s.id && p.status === 'done' && (shotsMode || p.source !== 'manual')).sort((a, b) => (a.meta?.step ?? 0) - (b.meta?.step ?? 0) || a.depth - b.depth)[0];
    const t = await thumbOf(store, home); if (t) thumbs[s.id] = t;
  }
  // 建議縮圖：每項建議的我方、競品第一張有截圖的依據頁
  const shots = {};
  for (const x of (ok(agents.optimize?.project) ? agents.optimize.project.items : []) || []) {
    for (const list of [x.ownEvidence, x.compEvidence]) {
      const e = (list || []).find((y) => pages.get(y.pageId)?.shots && Object.keys(pages.get(y.pageId).shots).length);
      if (e && !(e.pageId in shots)) { const t = await thumbOf(store, pages.get(e.pageId)); if (t) shots[e.pageId] = t; }
    }
  }
  const html = buildReportHtml({ project, sites, report, agents, pages, thumbs, shots });
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    const pdf = await page.pdf({ format: 'A4', printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: `<div style="width:100%;font-size:8px;color:#9ca3af;padding:0 14mm;display:flex;justify-content:space-between;font-family:sans-serif"><span>${esc(project.name)}｜第 ${report.run_no} 次分析</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
      margin: { top: '16mm', bottom: '18mm', left: '14mm', right: '14mm' } });
    const path = `${job.project_id}/reports/run-${job.run_no}.pdf`;
    await store.upload(path, pdf, 'application/pdf');
    await store.setReportPdf(job.project_id, job.run_no, path);
    log(`[pdf] 第 ${job.run_no} 次分析報告 ${Math.round(pdf.length / 1024)} KB`);
    return { status: 'done' };
  } finally { await ctx.close().catch(() => {}); }
}
