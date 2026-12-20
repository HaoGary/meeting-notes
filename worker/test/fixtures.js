// 測試用：本機假網站（robots、sitemap、404、防爬頁、外部連結）與記憶體 store
import http from 'node:http';
import { randomUUID } from 'node:crypto';

const layout = (title, body, extra = '') => `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<meta name="description" content="${title} 說明"><style>body{font-family:Arial;color:#222;margin:0}header{background:#0e7490;color:#fff;padding:16px}a.btn{background:#f59e0b;color:#fff;padding:12px 24px;border-radius:6px;display:inline-block}
.card{border:1px solid #ddd;border-radius:12px;padding:16px;margin:8px}</style></head><body><header><nav><a href="/">首頁</a> <a href="/tours">行程</a> <a href="/about">關於</a> <a href="/contact">聯絡</a></nav></header>
<main><h1>${title}</h1>${body}</main>${extra}</body></html>`;

export function startSite({ blocked = false, refuseAfterHome = false } = {}) {
  const hits = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    hits.push((req.method !== 'GET' ? `${req.method} ` : '') + url.pathname + url.search);
    const send = (code, body, type = 'text/html; charset=utf-8') => { res.writeHead(code, { 'Content-Type': type }); res.end(body); };
    if (blocked && url.pathname !== '/robots.txt') return send(403, '<html><title>Just a moment...</title><body>Checking your browser before accessing. Verify you are human.</body></html>');
    if (refuseAfterHome && !['/', '/robots.txt'].includes(url.pathname) && !url.pathname.startsWith('/sitemap')) return send(403, '<html><title>Forbidden</title><body>Forbidden</body></html>');
    const origin = `http://${req.headers.host}`;
    switch (url.pathname) {
      case '/robots.txt': return send(200, `User-agent: *\nDisallow: /private\nAllow: /private/ok\n\nUser-agent: BadBot\nDisallow: /\n\nSitemap: ${origin}/sitemap_index.xml\n`, 'text/plain');
      case '/sitemap_index.xml': return send(200, `<?xml version="1.0"?><sitemapindex><sitemap><loc>${origin}/sitemap-pages.xml</loc></sitemap></sitemapindex>`, 'application/xml');
      case '/sitemap-pages.xml': return send(200, `<?xml version="1.0"?><urlset>${['/', '/about', '/tours', '/tours/japan?utm_source=x', '/blog/guide', '/old-page', '/private/secret', '/files/brochure.pdf', '/contact'].map((p) => `<url><loc>${origin}${p}</loc></url>`).join('')}</urlset>`, 'application/xml');
      case '/': return send(200, layout('首頁', `<p>${'精選旅遊行程。'.repeat(30)}</p><a class="btn" href="/tours">立即搜尋</a><a href="/tours/korea#top">韓國</a><a href="https://external.example/">外部</a><a href="/private/secret">私人</a><a href="/booking">預約</a>${[1, 2, 3, 4].map((i) => `<a href="/search?q=${i}">搜尋${i}</a>`).join('')}`));
      case '/about': return send(200, layout('關於我們', '<p>公司介紹</p>'));
      case '/tours': return send(200, layout('行程列表', [1, 2, 3, 4, 5, 6, 7].map((i) => `<div class="card"><a href="/tours/t${i}">行程 ${i}</a> NT$ 25,000 起</div>`).join('')));
      case '/tours/japan': case '/tours/korea': return send(200, layout('日本行程', '<p>NT$ 45,000 起</p><a class="btn" href="/booking">立即預訂</a>'));
      case '/blog/guide': return send(200, layout('旅遊指南', `<article><p>${'文章內容。'.repeat(400)}</p></article>`));
      case '/contact': return send(200, layout('聯絡我們', '<form><label>姓名<input name="name" required></label><label>Email<input type="email" name="email" required></label><textarea name="msg"></textarea><button type="submit">送出</button></form>'));
      case '/search': return send(200, layout('搜尋結果', `<p>結果 ${url.searchParams.get('q')}</p>`));
      // 區塊網站（起始路徑限制測試）：/sec 底下的連結佔多數；/gone 為已下架頁
      case '/sec': return send(200, layout('區塊首頁', '<p>區塊介紹</p><a href="/sec/a">A 詳情</a><a href="/sec/b">B</a><a href="/sec/c">C</a><a href="/outside">外部區塊</a><a href="/sec/gone">已下架</a>'));
      case '/sec/a': case '/sec/b': case '/sec/c': return send(200, layout(`區塊 ${url.pathname}`, '<p>NT$ 12,000 起，區塊內容頁面。</p>'));
      case '/sec/gone': return send(200, layout('無團號資料｜AOJ05', '<p>查無此行程</p>'));
      // 分類測試（依鳳凰、喜鴻實際頁面簡化）：搜尋欄＋分頁的區域頁、出發日列表、同商品不同日期、0 字頁
      case '/hall': return send(200, layout('區域館', '<form><select name="depart"><option>不限</option></select><input placeholder="請選擇目的地"><input placeholder="請輸入日期"><input placeholder="請輸入日期"><input name="group_keyword"><button type="submit">搜尋</button></form><p>' + '冬季限定行程介紹。'.repeat(80) + '</p><a href="/dep/A1">團 A1</a><a href="/dep/A2">團 A2</a><a href="/blank">空白</a><button>Previous</button><button>Next</button><button>1</button><button>2</button><button>3</button>'));
      case '/dep/A1': case '/dep/A2': return send(200, layout('關島自由行4天', '<table><tr><td>2026.12.16</td><td>31,400</td><td><button>報名</button></td></tr></table>'));
      case '/blank': return send(200, '<!doctype html><html><head><title>每日行程</title></head><body><main></main></body></html>');
      // 覆蓋率測試（依希望好茶實際結構簡化）：首頁連到多個新聞列表與新聞內容；加盟表單連結沒有關鍵字網址
      case '/drink': return send(200, layout('飲料首頁', [1, 2, 3, 4, 5].map((i) => `<a href="/load_page/get_news_list/${i}">消息 ${i}</a>`).join('') + [1, 2, 3, 4, 5, 6].map((i) => `<a href="/load_page/get_news_content/1/${i}">新聞 ${i}</a>`).join('') + '<a href="/load_page/get_menu_page">飲品菜單</a><a href="/load_page/get_has_navi_page/2/11">加盟洽詢</a>'));
      // 方案 1：由程式延遲產生內容、捲動才載入的內容、檔案下載連結
      case '/lazy': return send(200, '<!doctype html><html><head><title>延遲載入</title></head><body><main id="m"></main><div style="height:3000px"></div><div id="tail">底部</div><a href="/files/report">下載報告</a><a href="/lazy2">下一頁</a>'
        + '<script>setTimeout(()=>{document.getElementById("m").innerHTML="<h1>行程列表</h1><p>"+"由程式產生的內容。".repeat(20)+"</p>"},1500);'
        + 'new IntersectionObserver((es)=>{if(es[0].isIntersecting){const p=document.createElement("p");p.textContent="捲動後才載入的推薦行程";document.getElementById("m").appendChild(p)}}).observe(document.getElementById("tail"));</script></body></html>');
      case '/files/report': res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="report.bin"' }); return res.end('binary');
      case '/lazy2': return send(200, '<!doctype html><html><head><title>第二頁</title></head><body><main><p>' + '第二頁內容。'.repeat(20) + '</p></main></body></html>');
      // 方案 2：安全互動（搜尋表單、POST 表單、聯絡表單、分頁籤、details、載入更多）
      case '/i': return send(200, layout('互動首頁', `
        <form action="/i/stores" method="get"><select name="city"><option value="">請選擇縣市</option><option value="tpe">台北</option></select><input name="q" placeholder="關鍵字"><button type="submit">搜尋</button></form>
        <form action="/i/post-search" method="post"><select name="c"><option value="1">A</option></select><button type="submit">搜尋</button></form>
        <form action="/i/contact" method="get"><input name="name" placeholder="姓名"><input type="email" name="email"><button type="submit">送出</button></form>
        <div><button role="tab" aria-selected="false" id="t2" onclick="document.getElementById('p2').hidden=false">優惠方案</button><div id="p2" hidden>分頁籤裡的優惠內容</div></div>
        <details><summary>常見問題</summary><p>展開後的退費說明</p></details>
        <div id="list"></div><button type="button" onclick="document.getElementById('list').innerHTML='<a href=/i/more-item>更多商品</a>'">載入更多</button>
        <button type="button" onclick="location.href='/i/buy'">立即購買</button>`));
      // 任務走查：搜尋欄輸入關鍵字 → 結果頁 → 第一筆詳情
      case '/walk': return send(200, layout('走查首頁', '<form action="/walk/search" method="get"><input name="q" placeholder="搜尋目的地"><button type="submit">搜尋</button></form>'));
      case '/walk/search': return send(200, layout(`搜尋結果 ${url.searchParams.get('q') || ''}`, `<p>找到 2 個行程</p><a href="/walk/tours/1">日本五日 NT$ 32,900 起 12/20 出發</a><a href="/walk/tours/2">日本六日</a>`));
      case '/walk2': return send(200, layout('走查首頁（沒有 form 的搜尋元件）', '<div class="sb"><input id="kw" placeholder="旅遊關鍵字 / 團號"><a href="#" target="_blank" onclick="window.open(\'/walk2/search?q=\' + encodeURIComponent(document.getElementById(\'kw\').value)); return false;">搜 尋</a></div>'));
      case '/walk2/search': return send(200, layout(`搜尋結果 ${url.searchParams.get('q') || ''}`, '<a href="/walk2/tours/1">日本五日 NT$ 32,900</a>'));
      case '/walk2/tours/1': return send(200, layout('日本五日', '<p>團費 NT$ 32,900</p>'));
      case '/walk/tours/1': return send(200, layout('日本五日', '<p>團費 NT$ 32,900</p><button>立即報名</button>'));
      case '/walk/tours/2': return send(200, layout('日本六日', '<p>行程內容</p>'));
      case '/i/stores': return send(200, layout(`門市搜尋結果 ${url.searchParams.get('city') || ''}`, '<ul>' + [1, 2, 3, 4, 5, 6].map((i) => `<li><div class="item">門市 ${i}</div></li>`).join('') + '</ul>'));
      case '/i/more-item': return send(200, layout('更多商品', '<p>NT$ 1,200 起</p>'));
      case '/i/post-search': case '/i/contact': case '/i/buy': return send(200, layout('不應到達', '<p>x</p>'));
      // 門市頁優先、列表分頁不佔額度（希望好茶實測：最新消息分頁佔滿 10 頁，門市據點與菜單沒擷取到）
      case '/w': return send(200, layout('飲料首頁', '<a href="/w/news_catalogs/store">門市資訊</a><a href="/w/load_page/get_news_list">最新消息</a><a href="/index.php/w/load_page/get_news_list/1">最新消息</a><a href="/w/load_page/get_drink_list">飲品</a><a href="/w/load_page/get_address_list/all">門市據點</a><a href="/w/shops-near">找店</a>'));
      case '/w/load_page/get_news_list': case '/index.php/w/load_page/get_news_list/1':
        return send(200, layout('最新消息', '<ul>' + [1, 2, 3, 4, 5, 6].map((i) => `<li><a href="/w/load_page/get_news_content/${i}">消息 ${i}</a></li>`).join('') + '</ul>' + [1, 2, 3, 10].map((i) => `<a href="/w/load_page/get_news_list/${i}">${i}</a><a href="/w/load_page/get_news_list/1/${i}">p${i}</a>`).join('')));
      case '/w/load_page/get_drink_list': return send(200, layout('飲品', '<ul>' + [1, 2, 3, 4, 5, 6].map((i) => `<li><a href="/w/drink/${i}">飲品 ${i}</a></li>`).join('') + '</ul>'));
      case '/w/load_page/get_address_list/all': return send(200, layout('門市據點', '<ul>' + [1, 2, 3, 4, 5, 6].map((i) => `<li>門市 ${i} 台中市</li>`).join('') + '</ul><a href="/w/load_page/get_address_list/all/all/all/2">2</a><a href="/w/load_page/get_address_list/all/all/all/3">3</a>'));
      case '/w/news_catalogs/store': return send(200, layout('門市消息', '<ul>' + [1, 2, 3, 4, 5, 6].map((i) => `<li><a href="/w/news/${i}">新店開幕 ${i}</a></li>`).join('') + '</ul>'));
      case '/w/shops-near': return send(200, layout('找店', '<p>附近門市</p>'));
      case '/m': return send(200, layout('菜單首頁', '<a href="/m/menu">菜單</a><a href="/m/report">檢驗報告</a><a href="/m/contact-us">聯絡我們</a>'));
      case '/m/menu': return send(200, layout('菜單', ['north', 'south', 'east', 'west', 'central'].map((x) => `<a href="/m/menu/${x}-menu">${x}</a>`).join('')));
      case '/m/report': return send(200, '<!doctype html><html><head><title>檢驗報告</title></head><body><main><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="400" height="600" alt=""></main></body></html>');
      case '/m/contact-us': return send(200, layout('聯絡我們', '<form><input name="name" required><input type="email" name="email"><button type="submit">送出</button></form>'));
      case '/load_page/get_menu_page': return send(200, layout('飲品菜單', '<ul>' + [1, 2, 3, 4, 5, 6, 7].map((i) => `<li><div class="item">飲品 ${i}</div></li>`).join('') + '</ul>'));
      case '/load_page/get_has_navi_page/2/11': return send(200, layout('加盟創業', '<form><input name="name" placeholder="姓名" required><input type="tel" name="tel" placeholder="電話" required><input type="email" name="email"><input name="city"><button type="submit">確認送出</button></form>'));
      case '/outside': return send(200, layout('其他區塊', '<p>不在範圍內</p>'));
      case '/booking': return send(200, layout('線上預約', '<form>' + Array.from({ length: 8 }, (_, i) => `<input name="f${i}" placeholder="欄位${i}" ${i < 5 ? 'required' : ''}>`).join('') + '<button>送出</button></form>'));
      default:
        if (url.pathname.startsWith('/w/load_page/get_address_list/all/')) return send(200, layout(`門市據點 ${url.pathname}`, '<ul>' + [7, 8, 9, 10, 11, 12].map((i) => `<li>門市 ${i}</li>`).join('') + '</ul>'));
        if (/^\/w\/load_page\/get_news_list\//.test(url.pathname)) return send(200, layout(`最新消息 ${url.pathname}`, '<ul>' + [1, 2, 3, 4, 5, 6].map((i) => `<li><a href="/w/load_page/get_news_content/${i}">消息 ${i}</a></li>`).join('') + '</ul>'));
        if (url.pathname.startsWith('/w/load_page/get_news_content/') || url.pathname.startsWith('/w/drink/')) return send(200, layout(`內容 ${url.pathname}`, `<p>${'內容說明。'.repeat(40)}</p>`));
        if (url.pathname.startsWith('/m/menu/')) return send(200, layout(`分區菜單 ${url.pathname}`, '<ul>' + [1, 2, 3, 4, 5, 6, 7].map((i) => `<li><div class="item">飲品 ${i}</div></li>`).join('') + '</ul>'));
        if (url.pathname.startsWith('/load_page/get_news_list/')) return send(200, layout(`消息列表 ${url.pathname.slice(-1)}`, [1, 2, 3].map((i) => `<a href="/load_page/get_news_content/1/${i + 10 * Number(url.pathname.slice(-1))}">新聞</a>`).join('')));
        if (url.pathname.startsWith('/load_page/get_news_content/')) return send(200, layout(`新聞 ${url.pathname}`, `<p>${'最新消息內容。'.repeat(40)}</p>`));
        if (url.pathname.startsWith('/tours/t')) return send(200, layout(`行程 ${url.pathname.slice(8)}`, '<p>NT$ 30,000 起</p>'));
        return send(404, layout('找不到頁面', '<p>404</p>'));
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, hits, close: () => new Promise((r) => server.close(r)) })));
}

export function memoryStore({ project, sites }) {
  const db = { project, sites: Object.fromEntries(sites.map((s) => [s.id, { pages_found: 0, pages_done: 0, pages_failed: 0, ...s }])), pages: [], files: {}, jobs: [], finished: [], touches: 0, cancelAt: Infinity, cleanup: [], config: { retentionDays: 90 } };
  return {
    db,
    heartbeat: async () => {},
    claim: async () => { const j = db.jobs.find((x) => x.status === 'queued'); if (!j) return null; j.status = 'running'; j.attempts = (j.attempts || 0) + 1; return j; },
    touch: async () => ++db.touches >= db.cancelAt,
    finish: async (id, status, error) => { db.finished.push({ id, status, error }); const j = db.jobs.find((x) => x.id === id); if (j) j.status = status; },
    siteCounts: async (siteId) => {
      const ps = db.pages.filter((p) => p.site_id === siteId); const s = db.sites[siteId];
      s.pages_done = ps.filter((p) => p.status === 'done' && p.source !== 'manual').length; s.pages_failed = ps.filter((p) => p.status === 'failed').length; s.pages_found = Math.max(s.pages_found, ps.length);
    },
    getConfig: async () => db.config,
    getProject: async (id) => { if (id !== db.project.id) throw new Error('not found'); return db.project; },
    getSite: async (id) => db.sites[id],
    updateSite: async (id, patch) => Object.assign(db.sites[id], patch),
    deletePages: async (ids) => { db.pages = db.pages.filter((p) => !ids.includes(p.id)); },
    listPages: async (siteId) => db.pages.filter((p) => p.site_id === siteId && p.source !== 'manual').map(({ id, url, status, category }) => ({ id, url, status, category })),
    upsertPage: async (row) => { const i = db.pages.findIndex((p) => p.id === row.id); if (i >= 0) db.pages[i] = { ...db.pages[i], ...row }; else db.pages.push({ id: randomUUID(), ...row }); },
    upload: async (path, body, type) => { db.files[path] = { size: body.length, type }; return path; },
    cleanupPrefixes: async () => db.cleanup.map((prefix) => ({ prefix })),
    doneCleanup: async (prefix) => { db.cleanup = db.cleanup.filter((x) => x !== prefix); },
    removePrefix: async (prefix, keep) => { let n = 0; for (const k of Object.keys(db.files)) if (k.startsWith(prefix) && !keep(k)) { delete db.files[k]; n++; } return n; },
    keptPaths: async () => new Set(db.pages.flatMap((p) => [...Object.values(p.shots || {}), p.html_path].filter(Boolean))),
    expiredPages: async () => [], clearShots: async () => {}, removeFiles: async () => {},
    // AI 分析
    _init: ((db.agentRuns = []), (db.results = []), null),
    createAgentRun: async (row) => { const id = randomUUID(); db.agentRuns.push({ id, ...row }); return id; },
    updateAgentRun: async (id, patch) => Object.assign(db.agentRuns.find((r) => r.id === id), patch),
    lastProjectResult: async (pid, agent, runNo) => db.results.filter((r) => r.project_id === pid && r.agent === agent && !r.site_id && r.run_no > 0 && r.run_no <= runNo).sort((a, b) => b.run_no - a.run_no)[0] || null,
    saveResult: async (row) => { db.results = db.results.filter((r) => !(r.project_id === row.project_id && r.run_no === row.run_no && r.agent === row.agent && (r.site_id || null) === (row.site_id || null))); db.results.push(row); },
    pagesForAnalysis: async () => db.pages,
    pageTimes: async () => new Map(db.pages.map((p) => [p.id, p.crawled_at || null])),
    sitesOf: async () => Object.values(db.sites),
    download: async (path) => db.blobs?.[path],
    resultsOf: async (pid, runNo) => db.results.filter((r) => r.project_id === pid && r.run_no === runNo),
    runsOf: async (pid, runNo) => db.agentRuns.filter((r) => r.project_id === pid && r.run_no === runNo),
    getReport: async (pid, runNo) => (db.reports || []).find((r) => r.project_id === pid && r.run_no === runNo) || null,
    setReportPdf: async (pid, runNo, path) => { (db.reports || []).find((r) => r.project_id === pid && r.run_no === runNo).pdf_path = path; },
    functionHistory: async (pid) => db.results.filter((r) => r.project_id === pid && r.agent === 'function' && r.run_no >= 1 && r.site_id).map((r) => ({ created_at: new Date().toISOString(), ...r })).sort((a, b) => a.run_no - b.run_no),
    threat: (() => {
      const ti = db.ti = { runs: [], events: [], threats: [], versions: [], sources: [{ key: 'run_diff', tier: 5 }, { key: 'einvoice', tier: 5 }, { key: 'tax_registry', tier: 5 }, { key: 'tavily_news', tier: 3 }] };
      return {
        lastRunNo: async (pid) => Math.max(0, ...ti.runs.filter((r) => r.project_id === pid).map((r) => r.run_no)),
        createRun: async (row) => { const id = randomUUID(); ti.runs.push({ id, ...row }); return id; },
        finishRun: async (id, patch) => Object.assign(ti.runs.find((r) => r.id === id), patch),
        sources: async () => ti.sources,
        upsertEvents: async (pid, rows) => {
          for (const r of rows) { const e = ti.events.find((x) => x.project_id === pid && x.fingerprint === r.fingerprint); if (e) Object.assign(e, r); else ti.events.push({ id: randomUUID(), project_id: pid, ...r }); }
          return ti.events.filter((e) => e.project_id === pid);
        },
        deleteStaleEvents: async (pid, key, keep) => { ti.events = ti.events.filter((e) => !(e.project_id === pid && e.source_key === key && !keep.includes(e.fingerprint))); },
        threatsOf: async (pid) => ti.threats.filter((t) => t.project_id === pid).map((t) => ({ id: t.id, key: t.key, resolved_at: t.resolved_at || null, latest: ti.versions.filter((v) => v.threat_id === t.id).at(-1) || null })),
        activeThreats: async (pid) => ti.threats.filter((t) => t.project_id === pid && !t.resolved_at).map((t) => { const v = ti.versions.filter((x) => x.threat_id === t.id).at(-1); return v ? { id: t.id, name: t.name, category: t.category, status: t.status, score: v.score, level: v.level, impactText: v.impact_text, strategy: v.strategy, eventIds: v.event_ids || [] } : null; }).filter(Boolean),
        eventsByIds: async (pid, ids) => ti.events.filter((e) => e.project_id === pid && ids.includes(e.id)),
        upsertThreat: async (row) => { const t = ti.threats.find((x) => x.project_id === row.project_id && x.key === row.key); if (t) { Object.assign(t, row); return t.id; } const id = randomUUID(); ti.threats.push({ id, ...row }); return id; },
        insertVersion: async (row) => { ti.versions.push(row); },
        resolveThreats: async (ids) => { for (const t of ti.threats) if (ids.includes(t.id)) t.resolved_at = new Date().toISOString(); },
      };
    })(),
    saveReport: async (row) => { db.reports = (db.reports || []).filter((r) => !(r.project_id === row.project_id && r.run_no === row.run_no)); db.reports.push(row); },
  };
}
