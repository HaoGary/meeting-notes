// 報告 PDF（ca_jobs.kind = 'report_pdf'）
// - 內容全部取自資料庫中該次分析的結果（ca_results、ca_reports），不另外呼叫 AI
// - 以 Playwright 產生 A4 PDF（Docker 映像已安裝 Noto CJK 字型），存到 {projectId}/reports/run-{n}.pdf
// - 每條結論附依據（網站・頁面路徑・裝置）；網站概覽附首頁截圖縮圖
import sharp from 'sharp';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PRIORITY = { P0: ['P0・立即處理', '#b91c1c', '#fef2f2'], P1: ['P1・近期改善', '#b45309', '#fffbeb'], P2: ['P2・持續優化', '#0369a1', '#f0f9ff'] };
const VAL = { yes: ['●', '有', '#059669'], partial: ['◐', '部分', '#d97706'], not_found: ['○', '未發現', '#9ca3af'], no: ['○', '沒有', '#9ca3af'] };
const fmtUsd = (n) => `US$${Number(n || 0).toFixed(Number(n) < 1 ? 3 : 2)}`;
const fmtTime = (t) => new Date(t).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const ok = (d) => d && !d.insufficient;
// 依據用的簡短路徑：去掉查詢參數（以「?…」表示），過長截斷
const shortPath = (path, max = 32) => { const [p, q] = String(path || '/').split('?'); let s = p; try { s = decodeURIComponent(p); } catch { /* 保留 */ } if (s.length > max) s = `${s.slice(0, max - 1)}…`; return q ? `${s}?…` : s; };

/**
 * data: { project, sites:[{id,name,url,is_own}], report, agents:{agent:{siteId|'project':data}}, pages: Map(id→{path,site_id}), thumbs:{siteId:dataUrl} }
 */
export function buildReportHtml({ project, sites, report, agents, pages, thumbs = {} }) {
  const siteName = (id) => sites.find((s) => s.id === id)?.name || '';
  const ev = (list) => {
    const items = (list || []).map((e) => { const id = typeof e === 'string' ? e : e.pageId; const p = pages.get(id); if (!p) return null; return `${siteName(p.site_id)}・${shortPath(p.path)}${e.device ? `・${e.device === 'mobile' ? 'Mobile' : 'Desktop'}` : ''}`; }).filter(Boolean);
    return items.length ? `<div class="ev">依據：${items.map(esc).join('；')}</div>` : '';
  };
  const compare = ok(agents.compare?.project) ? agents.compare.project : null;
  const optimize = ok(agents.optimize?.project) ? agents.optimize.project : null;
  const master = ok(agents.master?.project) ? agents.master.project : null;
  const items = optimize?.items || [];
  let sec = 0; const h2 = (t) => `<h2>${['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'][sec++]}、${esc(t)}</h2>`;
  const out = [];

  out.push(`<header class="cover"><h1>${esc(project.name)}</h1>
    <div class="meta">產出時間 ${esc(fmtTime(report.created_at))}・${sites.length} 個網站</div>
    <div class="chips">${sites.map((s) => `<span class="chip${s.is_own ? ' own' : ''}">${esc(s.name)}${s.is_own && !s.name.includes('我方') ? '（我方）' : ''}</span>`).join('')}</div></header>`);

  out.push(h2('結論摘要'));
  out.push(`<p class="lead">${esc(master?.summary || compare?.summary || report.summary || '—')}</p>`);
  if (master?.keyPoints?.length) out.push(`<ul>${master.keyPoints.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`);

  out.push(h2('網站概覽'));
  out.push(`<div class="sites">${sites.map((s) => {
    const ux = ok(agents.uiux?.[s.id]) ? agents.uiux[s.id] : null; const rs = ok(agents.research?.[s.id]) ? agents.research[s.id] : null;
    return `<div class="site">${thumbs[s.id] ? `<img src="${thumbs[s.id]}" alt="">` : '<div class="noimg">沒有首頁截圖</div>'}
      <div class="sname">${esc(s.name)}${s.is_own ? '<span class="tag">我方</span>' : ''}</div><div class="url">${esc(s.url)}</div>
      ${rs?.stats ? `<div class="small">分析 ${rs.stats.pageCount} 頁${rs.stats.failed ? `・失敗 ${rs.stats.failed} 頁` : ''}</div>` : ''}
      <div class="small">${esc(ux?.summary || rs?.summary || '')}</div></div>`;
  }).join('')}</div>`);

  if (compare?.dimensions?.length) {
    out.push(h2('體驗分數比較'));
    out.push(`<table><thead><tr><th>面向</th>${sites.map((s) => `<th class="c">${esc(s.name)}</th>`).join('')}</tr></thead><tbody>${compare.dimensions.map((d) => {
      const vals = sites.map((s) => d.scores[s.id]); const top = Math.max(...vals.map((v) => v ?? -1));
      return `<tr><td>${esc(d.label)}</td>${vals.map((v) => `<td class="c${v != null && v === top ? ' b' : ''}">${v ?? '—'}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table><div class="note">0–100，AI 依截圖與頁面結構判讀；「—」為資料不足未評分；每列最高分以粗體標示。</div>`);
  }
  if (compare?.rows?.length) {
    const V = { lead: ['▲ 領先', '#047857'], par: ['● 相近', '#4b5563'], lag: ['▼ 較弱', '#b91c1c'], unknown: ['？ 資料不足', '#9ca3af'] };
    out.push(h2('競品分析矩陣'));
    out.push(`<table><thead><tr><th style="width:22%">比較面向</th>${sites.map((s) => `<th>${esc(s.name)}</th>`).join('')}</tr></thead><tbody>${compare.rows.map((r) => `<tr><td><b>${esc(r.topic)}</b><div class="small">${esc(r.takeaway)}</div></td>${sites.map((s) => {
      const c = r.cells?.[s.id] || { verdict: 'unknown', text: '資料不足', evidence: [] }; const [label, color] = V[c.verdict] || V.unknown;
      return `<td><div style="color:${color};font-weight:700;font-size:9pt">${label}</div>${c.verdict !== 'unknown' ? `<div>${esc(c.text)}</div>${ev(c.evidence)}` : ''}</td>`;
    }).join('')}</tr>`).join('')}</tbody></table><div class="note">領先／相近／較弱為同一面向內各網站互相比較的 AI 判讀，每格附依據頁面。</div>`);
  } else if (compare?.highlights?.length) {
    out.push(h2('關鍵差異'));
    out.push(compare.highlights.map((x) => `<div class="item"><div class="t">${esc(x.title)}</div><div>${esc(x.detail)}</div>${ev(x.evidence)}</div>`).join(''));
  }
  if (compare?.matrix?.length) {
    out.push(h2('功能比較'));
    out.push(`<table><thead><tr><th>功能</th>${sites.map((s) => `<th class="c">${esc(s.name)}</th>`).join('')}</tr></thead><tbody>${compare.matrix.map((m) => `<tr><td>${esc(m.feature)}<span class="grp">${esc(m.group)}</span></td>${sites.map((s) => { const v = VAL[m.values[s.id]]; return `<td class="c" style="color:${v ? v[2] : '#d1d5db'}">${v ? `${v[0]} ${v[1]}` : '—'}</td>`; }).join('')}</tr>`).join('')}</tbody></table>
      <div class="note">「未發現」代表擷取的頁面中沒有看到，不代表網站沒有此功能。</div>`);
  }
  if (compare?.perSite && Object.keys(compare.perSite).length) {
    out.push(h2('各網站優勢與弱點'));
    out.push(sites.filter((s) => compare.perSite[s.id]).map((s) => {
      const ps = compare.perSite[s.id];
      const list = (arr) => (arr?.length ? `<ul>${arr.map((x) => `<li>${esc(x.text ?? x)}${x.evidence ? ev(x.evidence) : ''}</li>`).join('')}</ul>` : '<div class="muted">沒有足夠依據</div>');
      return `<div class="block"><h3>${esc(s.name)}</h3><div class="lbl good">優勢</div>${list(ps.strengths)}<div class="lbl bad">弱點</div>${list(ps.weaknesses)}</div>`;
    }).join(''));
  }
  if (items.length) {
    out.push(h2(optimize.target ? `改善建議（${optimize.target.name}）` : '改善建議（可參考的競品做法）'));
    for (const k of Object.keys(PRIORITY)) {
      const list = items.filter((x) => x.priority === k); if (!list.length) continue;
      const [label, color, bg] = PRIORITY[k];
      out.push(`<h3 style="color:${color}">${label}</h3>`);
      out.push(list.map((x, i) => `<div class="rec" style="border-color:${bg}"><div class="t">${i + 1}. ${esc(x.title)}<span class="small">　${esc(x.area)}・開發成本${esc(x.cost)}</span></div>
        <div><b>問題：</b>${esc(x.problem)}</div><div><b>方案：</b>${esc(x.solution)}</div><div><b>效益：</b>${esc(x.benefit)}</div>${ev(x.evidence)}</div>`).join(''));
    }
  }
  const limitations = [...(master?.limitations || [])];
  for (const [agent, label] of [['compare', '競品比較'], ['optimize', '優化建議'], ['master', '結論摘要']]) if (agents[agent]?.project?.insufficient) limitations.push(`${label}資料不足：${agents[agent].project.reason}`);
  const gaps = [...new Set([...(compare?.dataGaps || []), ...(optimize?.dataGaps || [])])];
  if (limitations.length || gaps.length) {
    out.push(h2('分析限制與資料不足'));
    out.push(`<ul>${[...new Set(limitations)].map((t) => `<li>${esc(t)}</li>`).join('')}${gaps.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`);
  }
  // 附錄：每個分數的理由與依據（UI/UX 六項＋響應式）
  const LABELS = { firstImpression: '第一印象', navigation: '導覽', readability: '可讀性', cta: '行動呼籲', trust: '信任感', accessibility: '無障礙', rwd: '響應式' };
  const CONF = { high: '高', medium: '中', low: '低' };
  const scoreRows = sites.map((s) => {
    const ux = ok(agents.uiux?.[s.id]) ? agents.uiux[s.id] : null; const rw = ok(agents.rwd?.[s.id]) ? agents.rwd[s.id] : null;
    const rows = [...(ux ? Object.keys(LABELS).filter((k) => k !== 'rwd').map((k) => [k, ux.scores?.[k], ux.scoreDetails?.[k]]) : []), ...(rw ? [['rwd', rw.score, rw.scoreDetail]] : [])];
    return rows.length ? `<div class="block"><h3>${esc(s.name)}</h3><table><thead><tr><th style="width:70px">面向</th><th class="c" style="width:44px">分數</th><th class="c" style="width:50px">信心度</th><th>理由與依據</th></tr></thead><tbody>${rows.map(([k, n, d]) =>
      `<tr><td>${LABELS[k]}</td><td class="c">${n ?? '—'}</td><td class="c">${esc(CONF[d?.confidence] || '—')}</td><td>${n == null ? `<div class="muted">${esc(d?.note || '資料不足，未評分')}</div>` : ''}${esc(d?.reason || '')}${ev(d?.evidence)}</td></tr>`).join('')}</tbody></table></div>` : '';
  }).filter(Boolean);
  if (scoreRows.length) { out.push(h2('附錄：評分理由與依據')); out.push(scoreRows.join('')); }
  out.push('<div class="foot">分析依據為擷取當下的公開頁面與截圖；評分與建議屬 AI 判讀，每條結論都附有依據頁面，建議搭配實際數據（轉換率、使用者訪談）一起評估。</div>');

  return `<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${esc(project.name)}｜競品網站分析報告</title><style>
  @page { size: A4; margin: 16mm 14mm 18mm; }
  * { box-sizing: border-box; }
  body { font-family: "Noto Sans CJK TC", "Noto Sans TC", "PingFang TC", sans-serif; color: #111827; font-size: 10.5pt; line-height: 1.7; margin: 0; }
  h1 { font-size: 22pt; margin: 4px 0; } h2 { font-size: 14pt; margin: 22px 0 8px; padding-bottom: 4px; border-bottom: 2px solid #e5e7eb; break-after: avoid; }
  h3 { font-size: 11.5pt; margin: 14px 0 6px; break-after: avoid; }
  .kicker, .meta, .note, .small, .url, .muted, .grp { color: #6b7280; } .kicker { font-size: 9pt; } .meta { font-size: 9.5pt; }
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
  .lbl { font-weight: 700; font-size: 9.5pt; margin-top: 4px; } .good { color: #047857; } .bad { color: #b91c1c; }
  ul { margin: 4px 0; padding-left: 20px; } li { margin-bottom: 3px; }
  .foot { margin-top: 24px; color: #9ca3af; font-size: 8.5pt; }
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
    const home = pageRows.filter((p) => p.site_id === s.id && p.status === 'done').sort((a, b) => a.depth - b.depth)[0];
    const t = await thumbOf(store, home); if (t) thumbs[s.id] = t;
  }
  const html = buildReportHtml({ project, sites, report, agents, pages, thumbs });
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
