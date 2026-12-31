// AI 工具 › 競品分析（預覽模式）
// - 不會真的連線到外部網站：擷取為「模擬流程」，依時間推進進度，頁面清單依網址產生
// - AI 分析在預覽模式一律「尚未啟用」（沒有 Worker 與 OpenAI Key），不會產生分析結果
// - 唯一有分析結果的是「示範專案」（demo: true），使用虛構網域，畫面會標示「示範資料」
// 規則（驗證、狀態轉換、權限）與正式版 RPC 相同，見 docs/ai-competitor-analysis.md
import { AGENTS, DEFAULT_SETTINGS, MAX_KEY_PAGES, MAX_MANUAL_SHOTS, MAX_SHOTS_PER_TARGET, validateShots, PAGE_CATEGORIES, originOf, parseKeyPages, validateManualFiles, validatePrices, validateProject, validateSettings } from '../features/competitor/constants';

// 手動上傳的截圖（預覽模式）：只保留在這次瀏覽（object URL），重新整理後只剩線框示意
const manualBlobs = new Map();
const replacedBlobs = new Map(); // 更換截圖（系統擷取頁面）：id → { device: url }

const uid = (p = 'ca') => `${p}${Math.random().toString(36).slice(2, 10)}`;
const PAGE_MS = 650;     // 模擬：每頁擷取時間
const SITEMAP_MS = 900;  // 模擬：讀取 robots.txt / sitemap

// 依網址產生「模擬」的網站頁面（同一網址每次結果相同）
const TEMPLATE = [
  ['/', 'home', 'sitemap'], ['/about', 'about', 'sitemap'], ['/products', 'listing', 'sitemap'], ['/products/featured', 'detail', 'link'],
  ['/products/new', 'detail', 'link'], ['/contact', 'contact', 'sitemap'], ['/blog', 'listing', 'sitemap'], ['/blog/guide', 'article', 'link'],
  ['/search', 'search', 'link'], ['/login', 'auth', 'link'], ['/faq', 'article', 'sitemap'], ['/booking', 'form', 'link'],
  ['/news', 'listing', 'sitemap'], ['/news/latest', 'article', 'link'], ['/old-campaign', 'other', 'sitemap'], ['/careers', 'about', 'link'],
  ['/privacy', 'other', 'sitemap'], ['/terms', 'other', 'sitemap'], ['/products/compare', 'detail', 'link'], ['/support', 'contact', 'link'],
  ['/blog/tips', 'article', 'link'], ['/stores', 'listing', 'link'], ['/members', 'auth', 'link'], ['/gift', 'detail', 'link'],
  ['/events', 'listing', 'sitemap'], ['/events/winter', 'detail', 'link'], ['/partners', 'about', 'link'], ['/sitemap', 'other', 'link'],
  ['/accessibility', 'other', 'link'], ['/press', 'article', 'link'],
];
const TITLES = { '/': '首頁', '/about': '關於我們', '/products': '產品列表', '/contact': '聯絡我們', '/blog': '部落格', '/search': '搜尋', '/login': '會員登入', '/faq': '常見問題', '/booking': '線上預約', '/news': '最新消息', '/privacy': '隱私權政策', '/terms': '服務條款' };
// 關鍵頁面（預覽模式）：依網址猜測頁面類型
const keyCategory = (path) => (/\/(tours?|products?|itinerar|detail|item)/i.test(path) ? 'detail' : /search|[?&]q=/i.test(path) ? 'search' : /book|order|apply|form|reserve/i.test(path) ? 'form' : /login|member/i.test(path) ? 'auth' : 'other');
const keyItems = (site) => (site.keyPages || []).map((url) => {
  const path = (() => { try { const u = new URL(url); return u.pathname + u.search; } catch { return url; } })();
  return { path, category: keyCategory(path), source: 'key', url, title: `關鍵頁面 ${path}｜${site.name}`, depth: 0, fail: null };
});
function planPages(site, settings) {
  const exclude = String(settings.exclude || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const list = TEMPLATE.filter(([p]) => !exclude.some((e) => p === e || p.startsWith(`${e}/`)))
    .filter(([p]) => p.split('/').length - 1 <= settings.maxDepth)
    .slice(0, settings.maxPages);
  return [...keyItems(site), ...list.map(([path, category, source]) => ({
    path, category, source,
    url: site.origin + (path === '/' ? '/' : path),
    title: `${TITLES[path] || path.split('/').pop().replace(/-/g, ' ')}｜${site.name}`,
    depth: path === '/' ? 0 : path.split('/').length - 1,
    // 模擬失敗：過期活動頁 404；網址含 blocked 的網站整站被防爬擋下
    fail: site.origin.includes('blocked') ? { http: 403, error: '網站啟用防機器人驗證，已停止擷取（不嘗試繞過）' }
      : path === '/old-campaign' ? { http: 404, error: '頁面不存在（404）' } : null,
  })).filter((x) => !(site.keyPages || []).includes(x.url))];
}

// 預覽模式的產業清單（財政部稅務行業中類名稱；消費資料以合併代碼表示批發業與零售業）
export const MOCK_INDUSTRIES = [['45-46', '批發業'], ['47-48', '零售業'], ['55', '住宿業'], ['56', '餐飲業'], ['59', '影片及電視節目業；聲音錄製及音樂發行業'], ['63', '資訊服務業'],
  ['68', '不動產經營及相關服務業'], ['77', '租賃業'], ['79', '旅行及相關服務業'], ['85', '教育業'], ['86', '醫療保健業'], ['93', '運動、娛樂及休閒服務業'], ['96', '未分類其他服務業']];

export function createCompetitorApi({ getDb, persist, me, can, delay, ApiError }) {
  // 測試用（只在預覽模式）：設定 globalThis.__caFail = { results: 2 } 時，接下來 2 次讀取分析結果會失敗，用來測試載入失敗與重試
  const failOnce = (name) => { const f = globalThis.__caFail; if (f?.[name] > 0) { f[name] -= 1; throw new ApiError(503, '模擬：伺服器暫時無法回應'); } };
  const store = () => {
    const db = getDb();
    if (!db.competitor) { db.competitor = buildCompetitorSeed(); persist(); }
    return db.competitor;
  };
  const userName = (id) => getDb().users?.find((u) => u.id === id)?.name || null;
  const guard = async (perm = 'ai.competitor_view') => {
    const u = await me();
    if (!can(u, perm)) throw new ApiError(403, perm === 'ai.competitor_manage' ? '沒有「建立與執行競品分析」權限' : '沒有「檢視競品分析」權限', { code: 'FORBIDDEN' });
    return u;
  };
  const find = (s, id) => {
    const p = s.projects.find((x) => x.id === id);
    if (!p) throw new ApiError(404, '找不到這個分析專案', { code: 'NOT_FOUND' });
    return p;
  };
  const sitesOf = (s, pid) => s.sites.filter((x) => x.projectId === pid).sort((a, b) => a.sort - b.sort);

  // ── 模擬擷取：依經過時間推進，完成的頁面寫入 pages ──
  function tick(s, p) {
    if (p.status !== 'crawling' || !p.crawl) return;
    const now = Date.now();
    let allDone = true;
    for (const site of sitesOf(s, p.id)) {
      const plan = p.crawl.plans[site.id];
      if (!plan) continue;
      const start = p.crawl.startedAt + plan.offset;
      if (now < start) { site.status = 'queued'; allDone = false; continue; }
      if (now < start + SITEMAP_MS) { site.status = 'crawling'; allDone = false; continue; }
      site.status = 'crawling';
      site.pagesFound = Math.max(site.pagesFound, plan.items.length + plan.keep);
      const done = Math.min(plan.items.length, Math.floor((now - start - SITEMAP_MS) / PAGE_MS));
      for (let i = plan.cursor; i < done; i++) {
        const it = plan.items[i];
        const ex = s.pages.find((x) => x.siteId === site.id && x.url === it.url);
        const pg = ex || { id: uid('pg'), siteId: site.id, projectId: p.id, url: it.url };
        Object.assign(pg, {
          path: it.path, title: it.fail ? null : it.title, category: it.category, depth: it.depth, source: it.source,
          status: it.fail ? 'failed' : 'done', httpStatus: it.fail?.http || 200, error: it.fail?.error || null,
          textLength: it.fail ? 0 : 1200 + ((it.path.length * 397) % 4800), links: it.fail ? 0 : 18 + (it.path.length % 30), images: it.fail ? 0 : 4 + (it.path.length % 12),
          forms: it.category === 'form' || it.category === 'contact' || it.category === 'auth' ? 1 : 0,
          shots: it.fail ? null : p.settings.devices, crawledAt: start + SITEMAP_MS + (i + 1) * PAGE_MS, simulated: true,
          via: it.path === '/products/new' && !it.fail ? 'more' : null, // 示範：由「載入更多」互動取得
        });
        if (!ex) s.pages.push(pg);
        // 403 防爬：第一頁就失敗並停止這個網站
        if (it.fail?.http === 403) { plan.cursor = plan.items.length; plan.items = plan.items.slice(0, i + 1); break; }
      }
      plan.cursor = Math.max(plan.cursor, done);
      const pages = s.pages.filter((x) => x.siteId === site.id && x.source !== 'manual');
      site.pagesDone = pages.filter((x) => x.status === 'done').length;
      site.pagesFailed = pages.filter((x) => x.status === 'failed').length;
      if (plan.cursor >= plan.items.length) {
        site.status = site.pagesDone === 0 ? 'failed' : site.pagesFailed ? 'partial' : 'done';
        site.error = site.pagesDone === 0 ? (pages[0]?.error || '無法擷取任何頁面') : null;
        site.pagesFound = pages.length;
        delete p.crawl.plans[site.id];
      } else allDone = false;
    }
    if (allDone) {
      const sites = sitesOf(s, p.id);
      p.status = sites.every((x) => x.status === 'failed') ? 'failed' : sites.some((x) => x.status !== 'done') ? 'partial' : 'crawled';
      p.crawl = null;
      p.updatedAt = now;
    }
    persist();
  }

  const summary = (s, p) => {
    tick(s, p);
    const sites = sitesOf(s, p.id);
    return {
      id: p.id, name: p.name, description: p.description, status: p.status, demo: !!p.demo, runNo: p.runNo || 0,
      sites: sites.map((x) => ({ id: x.id, name: x.name, origin: x.origin, url: x.url, isOwn: x.isOwn, status: x.status })),
      progress: { found: sites.reduce((n, x) => n + x.pagesFound, 0), done: sites.reduce((n, x) => n + x.pagesDone, 0), failed: sites.reduce((n, x) => n + x.pagesFailed, 0) },
      createdByName: userName(p.createdBy), createdAt: p.createdAt, updatedAt: p.updatedAt,
    };
  };

  const config = () => {
    const s = store();
    return { ...s.config };
  };

  return {
    async config() {
      const u = await guard(); await delay(60);
      return structuredClone({
        ...config(),
        // 預覽模式沒有 Worker 與 OpenAI Key：如實回報「尚未啟用」
        worker: { online: false, lastSeen: null, version: null, mode: 'preview' },
        ai: { enabled: false, reason: '預覽模式沒有 Worker 與 OpenAI API Key，AI 分析不會執行。', models: { fast: 'gpt-6.1-terra', strong: 'gpt-5.5' } },
        canConfigure: can(u, 'system.permissions'),
        canManage: can(u, 'ai.competitor_manage'),
        canBudget: can(u, 'ai.competitor_budget'),
      });
    },
    async saveConfig(defaults) {
      const u = await guard();
      if (!can(u, 'system.permissions')) throw new ApiError(403, '只有系統管理員可以修改設定', { code: 'FORBIDDEN' });
      await delay(120);
      const errors = validateSettings({ ...DEFAULT_SETTINGS, ...defaults, focus: DEFAULT_SETTINGS.focus, devices: DEFAULT_SETTINGS.devices });
      const r = Number(defaults.retentionDays);
      if (![30, 60, 90, 180].includes(r)) errors.retentionDays = '請選擇保留天數';
      if (Object.keys(errors).length) throw new ApiError(422, Object.values(errors)[0], { code: 'VALIDATION', errors });
      const s = store();
      s.config.defaults = { maxPages: Number(defaults.maxPages), maxDepth: Number(defaults.maxDepth), budgetUsd: Number(defaults.budgetUsd) };
      s.config.retentionDays = r;
      persist();
      return structuredClone(config());
    },
    async list() {
      await guard(); await delay(120);
      const s = store();
      return structuredClone(s.projects.map((p) => summary(s, p)).sort((a, b) => b.updatedAt - a.updatedAt));
    },
    async get(id) {
      await guard(); await delay(80);
      const s = store(); const p = find(s, id);
      const base = summary(s, p);
      const runs = s.agentRuns.filter((r) => r.projectId === id && r.runNo === p.runNo);
      return structuredClone({
        ...base, settings: p.settings,
        sites: sitesOf(s, id).map((x) => ({ ...x, keyPages: x.keyPages || [],
          categories: s.pages.filter((g) => g.siteId === x.id && g.status === 'done').reduce((m, g) => ({ ...m, [g.category]: (m[g.category] || 0) + 1 }), {}) })),
        agentRuns: runs,
        crawlStartedAt: p.crawlStartedAt || null,
        costUsd: runs.reduce((n, r) => n + (r.costUsd || 0), 0),
      });
    },
    async create({ name, description, urls, settings }) {
      const u = await guard('ai.competitor_manage'); await delay(200);
      const v = validateProject({ name, urls, mode: settings?.mode || DEFAULT_SETTINGS.mode });
      if (!v.ok) throw new ApiError(422, v.errors.name || v.errors.count || '請修正網址欄位', { code: 'VALIDATION', errors: v.errors });
      // 沒有「設定 AI 分析預算」權限：一律套用系統預設預算（與正式版 ca_budget_guard 相同）
      const st = { ...DEFAULT_SETTINGS, ...settings, ...(can(u, 'ai.competitor_budget') ? {} : { budgetUsd: config().defaults.budgetUsd }) };
      const se = validateSettings(st);
      if (Object.keys(se).length) throw new ApiError(422, Object.values(se)[0], { code: 'VALIDATION', errors: { settings: se } });
      const s = store(); const now = Date.now();
      const p = { id: uid('cp'), name: v.value.name, description: String(description || '').trim().slice(0, 200), status: 'draft', settings: { ...st, maxPages: Number(st.maxPages), maxDepth: Number(st.maxDepth), budgetUsd: Number(st.budgetUsd) }, runNo: 0, createdBy: u.id, createdAt: now, updatedAt: now };
      s.projects.push(p);
      v.value.urls.forEach((x, i) => s.sites.push({ id: uid('cs'), projectId: p.id, sort: i, url: x.url, origin: originOf(x.url), name: x.name, isOwn: x.isOwn, keyPages: x.keyPages || [], status: 'pending', pagesFound: 0, pagesDone: 0, pagesFailed: 0, error: null }));
      persist();
      return structuredClone(summary(s, p));
    },
    // 截圖分析（與正式版 ca_create_shots 相同規則）
    async createShots({ name, description, targets, settings }) {
      const u = await guard('ai.competitor_manage'); await delay(200);
      if (!String(name || '').trim()) throw new ApiError(422, '請輸入專案名稱', { code: 'VALIDATION', errors: { name: '請輸入專案名稱' } });
      const v = validateShots({ brief: settings?.brief, targets });
      if (!v.ok) throw new ApiError(422, v.errors.brief || v.errors.count || '請修正比較對象名稱', { code: 'VALIDATION', errors: v.errors });
      const st = { ...DEFAULT_SETTINGS, ...settings, mode: 'shots', brief: v.value.brief, ...(can(u, 'ai.competitor_budget') ? {} : { budgetUsd: config().defaults.budgetUsd }) };
      const s = store(); const now = Date.now();
      const p = { id: uid('cp'), name: String(name).trim().slice(0, 60), description: String(description || '').trim().slice(0, 200), status: 'draft', settings: { ...st, budgetUsd: Number(st.budgetUsd) }, runNo: 0, createdBy: u.id, createdAt: now, updatedAt: now };
      s.projects.push(p);
      v.value.targets.forEach((x, i) => { const sid = uid('cs'); s.sites.push({ id: sid, projectId: p.id, sort: i, url: `shots://${sid}`, origin: `shots://${sid}`, name: x.name, isOwn: x.isOwn, keyPages: [], status: 'pending', pagesFound: 0, pagesDone: 0, pagesFailed: 0, error: null }); });
      persist();
      return structuredClone(summary(s, p));
    },
    async update(id, { name, description, settings }) {
      const u = await guard('ai.competitor_manage'); await delay(150);
      const s = store(); const p = find(s, id);
      if (p.demo) throw new ApiError(409, '示範專案不能修改');
      if (['crawling', 'analyzing'].includes(p.status)) throw new ApiError(409, '執行中的專案不能修改設定，請先取消');
      if (name !== undefined) {
        if (!String(name).trim()) throw new ApiError(422, '請輸入專案名稱', { code: 'VALIDATION', errors: { name: '請輸入專案名稱' } });
        p.name = String(name).trim().slice(0, 60);
      }
      if (description !== undefined) p.description = String(description || '').trim().slice(0, 200);
      if (settings) {
        const st = { ...p.settings, ...settings, ...(can(u, 'ai.competitor_budget') ? {} : { budgetUsd: p.settings.budgetUsd }) };
        const se = validateSettings(st);
        if (Object.keys(se).length) throw new ApiError(422, Object.values(se)[0], { code: 'VALIDATION', errors: { settings: se } });
        const hasOwn = sitesOf(s, id).some((x) => x.isOwn);
        if (st.mode === 'own' && !hasOwn) throw new ApiError(422, '這個專案沒有我方網站，只能使用市場研究模式', { code: 'VALIDATION' });
        if (st.mode === 'market' && hasOwn) throw new ApiError(422, '這個專案有我方網站，請使用比較我方模式', { code: 'VALIDATION' });
        p.settings = { ...st, maxPages: Number(st.maxPages), maxDepth: Number(st.maxDepth), budgetUsd: Number(st.budgetUsd) };
      }
      p.updatedAt = Date.now(); persist();
      return structuredClone(summary(s, p));
    },
    async remove(id) {
      await guard('ai.competitor_manage'); await delay(150);
      const s = store(); const p = find(s, id);
      if (['crawling', 'analyzing'].includes(p.status)) throw new ApiError(409, '執行中的專案不能刪除，請先取消');
      const siteIds = new Set(sitesOf(s, id).map((x) => x.id));
      s.projects = s.projects.filter((x) => x.id !== id);
      s.sites = s.sites.filter((x) => x.projectId !== id);
      s.pages = s.pages.filter((x) => !siteIds.has(x.siteId));
      s.agentRuns = s.agentRuns.filter((x) => x.projectId !== id);
      s.results = s.results.filter((x) => x.projectId !== id);
      s.reports = s.reports.filter((x) => x.projectId !== id);
      persist();
      return { ok: true };
    },
    // 啟動擷取；retryFailed：只重新擷取失敗的頁面與網站，成功的頁面保留
    async startCrawl(id, { retryFailed = false } = {}) {
      await guard('ai.competitor_manage'); await delay(200);
      const s = store(); const p = find(s, id);
      if (p.demo) throw new ApiError(409, '示範專案不能重新擷取');
      if (p.settings.mode === 'shots') throw new ApiError(409, '截圖分析不需要擷取網站');
      if (['crawling', 'analyzing'].includes(p.status)) throw new ApiError(409, '專案正在執行中');
      const sites = sitesOf(s, id);
      const plans = {};
      let offset = 0;
      for (const site of sites) {
        const all = planPages(site, p.settings);
        let items = all;
        if (retryFailed) {
          const ok = new Set(s.pages.filter((x) => x.siteId === site.id && x.status === 'done').map((x) => x.url));
          items = all.filter((x) => !ok.has(x.url));
          if (!items.length) continue;
        } else {
          s.pages = s.pages.filter((x) => x.siteId !== site.id || x.source === 'manual'); // 手動上傳的截圖保留
          Object.assign(site, { pagesFound: 0, pagesDone: 0, pagesFailed: 0, error: null });
        }
        site.status = 'queued';
        plans[site.id] = { items, cursor: 0, offset, keep: retryFailed ? site.pagesDone : 0 };
        offset += 300;
      }
      if (!Object.keys(plans).length) throw new ApiError(409, '沒有需要重新擷取的頁面');
      p.status = 'crawling'; p.crawl = { startedAt: Date.now(), plans }; p.crawlStartedAt = p.crawl.startedAt; p.updatedAt = Date.now();
      persist();
      return structuredClone(summary(s, p));
    },
    async cancel(id) {
      await guard('ai.competitor_manage'); await delay(120);
      const s = store(); const p = find(s, id);
      tick(s, p);
      if (p.status !== 'crawling') throw new ApiError(409, '專案目前沒有執行中的任務');
      for (const site of sitesOf(s, id)) if (['queued', 'crawling'].includes(site.status)) site.status = 'cancelled';
      p.status = 'cancelled'; p.crawl = null; p.updatedAt = Date.now();
      persist();
      return structuredClone(summary(s, p));
    },
    // 補上關鍵頁面：只擷取這幾頁（與正式版 ca_add_key_pages 相同規則）
    async addKeyPages(siteId, urls) {
      await guard('ai.competitor_manage'); await delay(150);
      const s = store(); const site = s.sites.find((x) => x.id === siteId);
      if (!site) throw new ApiError(404, '找不到這個網站', { code: 'NOT_FOUND' });
      const p = find(s, site.projectId);
      if (p.demo) throw new ApiError(409, '示範專案不能重新擷取');
      if (p.settings.mode === 'shots') throw new ApiError(409, '截圖分析不需要關鍵頁面，請直接上傳截圖');
      tick(s, p);
      if (['crawling', 'analyzing'].includes(p.status)) throw new ApiError(409, '專案正在執行中');
      const r = parseKeyPages((urls || []).join('\n'), site.url);
      if (r.error) throw new ApiError(422, r.error, { code: 'VALIDATION' });
      if (!r.urls.length) throw new ApiError(422, '請輸入至少一個關鍵頁面網址', { code: 'VALIDATION' });
      const merged = [...new Set([...(site.keyPages || []), ...r.urls])];
      if (merged.length > MAX_KEY_PAGES) throw new ApiError(422, `關鍵頁面最多 ${MAX_KEY_PAGES} 個（含已設定的）`, { code: 'VALIDATION' });
      site.keyPages = merged; site.status = 'queued';
      p.status = 'crawling'; p.crawl = { startedAt: Date.now(), plans: { [site.id]: { items: keyItems({ ...site, keyPages: r.urls }), cursor: 0, offset: 0, keep: site.pagesDone } } };
      p.crawlStartedAt = p.crawl.startedAt; p.updatedAt = Date.now();
      persist();
      return structuredClone(summary(s, p));
    },
    // 手動上傳截圖（與正式版 ca_add_manual_page 相同規則）：items [{ file, device, category, note, forUrl }]
    async addManualPages(projectId, siteId, items) {
      await guard('ai.competitor_manage'); await delay(200);
      const s = store(); const site = s.sites.find((x) => x.id === siteId);
      if (!site) throw new ApiError(404, '找不到這個網站', { code: 'NOT_FOUND' });
      const p = find(s, site.projectId);
      if (p.demo) throw new ApiError(409, '示範專案不能上傳截圖');
      tick(s, p);
      if (['crawling', 'analyzing'].includes(p.status)) throw new ApiError(409, '專案正在執行中，請完成後再上傳');
      const have = s.pages.filter((x) => x.siteId === siteId && x.source === 'manual').length;
      const shotsMode = p.settings.mode === 'shots';
      const err = validateManualFiles((items || []).map((x) => x.file), have, shotsMode ? MAX_SHOTS_PER_TARGET : MAX_MANUAL_SHOTS);
      if (err) throw new ApiError(422, err, { code: 'VALIDATION' });
      for (const it of items) {
        if (!PAGE_CATEGORIES[it.category]) throw new ApiError(422, '請選擇頁面類型', { code: 'VALIDATION' });
        if (it.forUrl && !shotsMode && originOf(it.forUrl)?.replace(/\/\/www\./, '//') !== site.origin.replace(/\/\/www\./, '//')) throw new ApiError(422, '原始網址需與網站同網域', { code: 'VALIDATION' });
      }
      for (const it of items) {
        const id = uid('pg');
        let path = '/（手動上傳）'; try { if (it.forUrl) { const u = new URL(it.forUrl); path = u.pathname + u.search; } } catch { /* 保留預設 */ }
        s.pages.push({ id, siteId, projectId: p.id, url: `manual://${id}`, path, title: `${it.note || '手動上傳截圖'}${it.step ? `（步驟 ${it.step}）` : ''}`, category: it.category, depth: 1, source: 'manual', status: 'done',
          httpStatus: null, error: null, textLength: 0, links: 0, images: 0, forms: 0, shots: [it.device || 'desktop'], note: it.note || null, forUrl: it.forUrl || null, prices: validatePrices(it.prices || []).prices, crawledAt: Date.now() });
        try { if (typeof URL.createObjectURL === 'function') manualBlobs.set(id, URL.createObjectURL(it.file)); } catch { /* 沒有預覽 */ }
      }
      p.updatedAt = Date.now();
      persist();
      return { added: items.length, total: have + items.length, max: MAX_MANUAL_SHOTS };
    },
    async removeManualPage(pageId) {
      await guard('ai.competitor_manage'); await delay(120);
      const s = store(); const pg = s.pages.find((x) => x.id === pageId);
      if (!pg) throw new ApiError(404, '找不到這個頁面', { code: 'NOT_FOUND' });
      if (pg.source !== 'manual') throw new ApiError(422, '只能刪除手動上傳的截圖', { code: 'VALIDATION' });
      const p = find(s, pg.projectId); tick(s, p);
      if (['crawling', 'analyzing'].includes(p.status)) throw new ApiError(409, '專案正在執行中');
      s.pages = s.pages.filter((x) => x.id !== pageId); manualBlobs.delete(pageId);
      persist();
      return { ok: true };
    },
    // 編輯手動頁面（與正式版 ca_update_manual_page 相同規則）
    async updateManualPage(projectId, siteId, pageId, patch = {}, file = null) {
      await guard('ai.competitor_manage'); await delay(150);
      const s = store(); const pg = s.pages.find((x) => x.id === pageId);
      if (!pg) throw new ApiError(404, '找不到這個頁面', { code: 'NOT_FOUND' });
      if (pg.source !== 'manual') throw new ApiError(422, '只能編輯手動上傳的截圖', { code: 'VALIDATION' });
      const p = find(s, pg.projectId); tick(s, p);
      if (p.demo) throw new ApiError(409, '示範專案不能編輯');
      if (['crawling', 'analyzing'].includes(p.status)) throw new ApiError(409, '專案正在執行中，請完成後再編輯');
      if (file) { const err = validateManualFiles([file], 0, 1); if (err) throw new ApiError(422, err, { code: 'VALIDATION' }); }
      const pr = validatePrices(patch.prices || []); if (pr.error) throw new ApiError(422, pr.error, { code: 'VALIDATION' });
      if (patch.category && !PAGE_CATEGORIES[patch.category]) throw new ApiError(422, '請選擇頁面類型', { code: 'VALIDATION' });
      const site = s.sites.find((x) => x.id === pg.siteId);
      if (patch.forUrl && p.settings.mode !== 'shots' && originOf(patch.forUrl)?.replace(/\/\/www\./, '//') !== site.origin.replace(/\/\/www\./, '//')) throw new ApiError(422, '原始網址需與網站同網域', { code: 'VALIDATION' });
      let path = '/（手動上傳）'; try { if (patch.forUrl) { const u = new URL(patch.forUrl); path = u.pathname + u.search; } } catch { /* 保留預設 */ }
      Object.assign(pg, { category: patch.category || pg.category, shots: [patch.device || pg.shots[0] || 'desktop'], note: patch.note || null, forUrl: patch.forUrl || null, path, title: patch.note || '手動上傳截圖', prices: pr.prices });
      if (file) { try { if (typeof URL.createObjectURL === 'function') manualBlobs.set(pageId, URL.createObjectURL(file)); } catch { /* 沒有預覽 */ } }
      p.updatedAt = Date.now(); persist();
      return { ok: true };
    },
    // 更換系統擷取頁面的截圖
    async replacePageShot(projectId, siteId, pageId, device, file) {
      await guard('ai.competitor_manage'); await delay(150);
      const s = store(); const pg = s.pages.find((x) => x.id === pageId);
      if (!pg) throw new ApiError(404, '找不到這個頁面', { code: 'NOT_FOUND' });
      if (pg.source === 'manual') throw new ApiError(422, '手動上傳的截圖請用編輯更換', { code: 'VALIDATION' });
      if (pg.status !== 'done') throw new ApiError(422, '擷取失敗的頁面請用手動上傳', { code: 'VALIDATION' });
      const p = find(s, pg.projectId); tick(s, p);
      if (p.demo) throw new ApiError(409, '示範專案不能更換截圖');
      if (['crawling', 'analyzing'].includes(p.status)) throw new ApiError(409, '專案正在執行中，請完成後再更換');
      const err = validateManualFiles([file], 0, 1); if (err) throw new ApiError(422, err, { code: 'VALIDATION' });
      pg.replaced = [...new Set([...(pg.replaced || []), device])];
      if (!pg.shots.includes(device)) pg.shots = [...pg.shots, device];
      try { if (typeof URL.createObjectURL === 'function') replacedBlobs.set(pageId, { ...(replacedBlobs.get(pageId) || {}), [device]: URL.createObjectURL(file) }); } catch { /* 沒有預覽 */ }
      p.updatedAt = Date.now(); persist();
      return { ok: true };
    },
    // 刪除系統擷取的頁面
    async removePage(pageId) {
      await guard('ai.competitor_manage'); await delay(120);
      const s = store(); const pg = s.pages.find((x) => x.id === pageId);
      if (!pg) throw new ApiError(404, '找不到這個頁面', { code: 'NOT_FOUND' });
      if (pg.source === 'manual') throw new ApiError(422, '手動上傳的截圖請用刪除截圖', { code: 'VALIDATION' });
      const p = find(s, pg.projectId); tick(s, p);
      if (p.demo) throw new ApiError(409, '示範專案不能刪除頁面');
      if (['crawling', 'analyzing'].includes(p.status)) throw new ApiError(409, '專案正在執行中');
      s.pages = s.pages.filter((x) => x.id !== pageId); replacedBlobs.delete(pageId);
      const site = s.sites.find((x) => x.id === pg.siteId);
      if (site) { const rest = s.pages.filter((x) => x.siteId === site.id && x.source !== 'manual'); site.pagesDone = rest.filter((x) => x.status === 'done').length; site.pagesFailed = rest.filter((x) => x.status === 'failed').length; }
      persist();
      return { ok: true };
    },
    async startAnalysis(id) {
      await guard('ai.competitor_manage'); await delay(150);
      const s = store(); const p = find(s, id);
      tick(s, p);
      if (p.demo) throw new ApiError(409, '示範專案不能重新分析');
      if (p.settings.mode === 'shots') {
        const missing = sitesOf(s, id).filter((x) => !s.pages.some((g) => g.siteId === x.id && g.source === 'manual'));
        if (missing.length) throw new ApiError(409, `請先為「${missing.map((x) => x.name).join('、')}」上傳至少 1 張截圖`);
      } else if (!['crawled', 'partial', 'completed'].includes(p.status)) throw new ApiError(409, '請先完成網站擷取');
      // 預覽模式：沒有 Worker 與 OpenAI Key，如實拒絕，不產生任何分析結果
      throw new ApiError(409, 'AI 分析尚未啟用：需要部署 Worker 並設定 OpenAI API Key。', { code: 'AI_DISABLED' });
    },
    async pages(id, { siteId } = {}) {
      await guard(); await delay(100);
      failOnce('pages');
      const s = store(); const p = find(s, id); tick(s, p);
      const ids = new Set(sitesOf(s, id).filter((x) => !siteId || x.id === siteId).map((x) => x.id));
      return structuredClone(s.pages.filter((x) => ids.has(x.siteId)).sort((a, b) => (a.depth - b.depth) || a.path.localeCompare(b.path)))
        .map((x) => (manualBlobs.has(x.id) ? { ...x, shotUrls: { [x.shots[0]]: manualBlobs.get(x.id) } } : replacedBlobs.has(x.id) ? { ...x, shotUrls: { ...(x.shotUrls || {}), ...replacedBlobs.get(x.id) } } : x));
    },
    async startMarketInsight(id) {
      await guard('ai.competitor_manage'); await delay(150);
      const s = store(); const p = find(s, id);
      tick(s, p);
      if (p.demo) throw new ApiError(409, '示範專案不能重新分析');
      if (p.settings.mode === 'shots') throw new ApiError(409, '截圖分析專案不提供市場洞察');
      if (!p.runNo) throw new ApiError(409, '請先完成 AI 分析');
      if (!p.industries) throw new ApiError(409, '請先確認產業');
      // 預覽模式：沒有 Worker 與 OpenAI Key，如實拒絕
      throw new ApiError(409, 'AI 分析尚未啟用：需要部署 Worker 並設定 OpenAI API Key。', { code: 'AI_DISABLED' });
    },
    // ── 威脅預警：預覽模式只有示範專案有示範資料；其他專案沒有偵測結果（不產生假資料） ──
    async startThreatAnalysis(id) {
      await guard('ai.competitor_manage'); await delay(150);
      const s = store(); const p = find(s, id);
      tick(s, p);
      if (p.demo) throw new ApiError(409, '示範專案不能重新分析');
      if (p.settings.mode === 'shots') throw new ApiError(409, '截圖分析專案不提供威脅分析');
      if (!p.runNo) throw new ApiError(409, '請先完成 AI 分析，才能偵測競品變化');
      throw new ApiError(409, 'AI 分析尚未啟用：需要部署 Worker 並設定 OpenAI API Key。', { code: 'AI_DISABLED' });
    },
    async threats(id) {
      await guard(); await delay(100);
      const s = store(); const p = find(s, id);
      if (!p.demo) return { run: null, lastRun: null, threats: [], events: [], sources: THREAT_SOURCES };
      return structuredClone(demoThreats(p, s.pages.filter((x) => x.projectId === id)));
    },
    async threatHistory(id) {
      await guard(); await delay(60);
      const s = store(); const p = find(s, id);
      if (!p.demo) return [];
      const at = (d) => new Date(p.createdAt + d * 864e5).toISOString();
      return [{ runNo: 1, finishedAt: at(1), high: 0, medium: 1, low: 1 }, { runNo: 2, finishedAt: at(2.5), high: 1, medium: 1, low: 0 }];
    },
    async results(id, { runNo } = {}) {
      await guard(); await delay(120);
      failOnce('results');
      const s = store(); const p = find(s, id);
      const n = runNo || p.runNo;
      const rows = s.results.filter((x) => x.projectId === id && x.runNo === n);
      const out = {};
      for (const r of rows) { out[r.agent] = out[r.agent] || {}; out[r.agent][r.siteId || 'project'] = r.data; }
      if (globalThis.__noDigest) delete out.report; // 測試舊版報告版面（沒有綜合報告的分析）
      return structuredClone({ runNo: n, demo: !!p.demo, agents: out, report: s.reports.find((x) => x.projectId === id && x.runNo === n) || null });
    },
    async history(id) {
      await guard(); await delay(80);
      const s = store(); find(s, id);
      return structuredClone(s.reports.filter((x) => x.projectId === id).sort((a, b) => b.runNo - a.runNo)
        .map((r) => ({ runNo: r.runNo, createdAt: r.createdAt, costUsd: r.costUsd, sites: r.siteCount, findings: r.findingCount, pdf: !!r.pdfPath })));
    },
    // ── 產業（市場數據）：預覽模式以示範資料呈現，不連政府資料 ──
    async industryOptions() {
      await guard(); await delay(60);
      return MOCK_INDUSTRIES.map(([code, name]) => ({ code, name, level: code.includes('-') ? 'group' : 'mid', parent: null, hasConsumption: true, from: '2023-01', to: '2026-10' }));
    },
    async industries(id) {
      const u = await guard(); await delay(80);
      const s = store(); const p = find(s, id);
      const nameOf = (c) => MOCK_INDUSTRIES.find((x) => x[0] === c)?.[1] || null;
      // 示範專案：網站上找到統一編號、稅籍登記為旅行業；其他專案在預覽模式沒有辨識結果
      const recognized = p.demo ? {
        runNo: p.runNo,
        sites: sitesOf(s, id).map((x, i) => (i === 0 ? { siteId: x.id, ban: '示範', codes: [{ code: '791111', name: '旅行社' }] } : { siteId: x.id, ban: null, codes: [] })),
        suggested: [{ code: '79', name: nameOf('79'), source: 'registry' }],
      } : null;
      return structuredClone({
        confirmed: p.industries ? { items: p.industries.codes.map((c) => ({ code: c, name: nameOf(c), hasConsumption: true })), confirmedAt: new Date(p.industries.confirmedAt).toISOString(), confirmedBy: userName(p.industries.confirmedBy) } : null,
        recognized, canEdit: can(u, 'ai.competitor_manage'),
      });
    },
    async setIndustries(id, codes) {
      const u = await guard('ai.competitor_manage'); await delay(120);
      const s = store(); const p = find(s, id);
      const norm = [...new Set((codes || []).map((c) => String(c).trim()).filter(Boolean).map((c) => (/^4[78]/.test(c) ? '47-48' : /^4[56]/.test(c) ? '45-46' : c.length > 2 && !c.includes('-') ? c.slice(0, 2) : c)))];
      if (!norm.length) throw new ApiError(422, '請至少選擇一個產業', { errors: { industries: '請至少選擇一個產業' } });
      if (norm.length > 5) throw new ApiError(422, '最多選擇 5 個產業', { errors: { industries: '最多選擇 5 個產業' } });
      if (norm.some((c) => !MOCK_INDUSTRIES.some((x) => x[0] === c))) throw new ApiError(422, '所選產業沒有電子發票消費資料', { errors: { industries: '所選產業沒有電子發票消費資料' } });
      p.industries = { codes: norm, confirmedBy: u.id, confirmedAt: Date.now() };
      persist();
      return this.industries(id);
    },
  };
}

// ── 威脅預警示範資料（只用於示範專案；虛構網域） ──
const THREAT_SOURCES = [
  { key: 'run_diff', name: '歷次分析比對（功能檢核）', kind: 'run_diff', tier: 5, url: null, license: '自有資料', method: '比對同一專案前後兩次 AI 分析的功能檢核結果（依據為自行擷取的頁面與截圖）' },
  { key: 'einvoice', name: '消費通路發票統計', kind: 'gov', tier: 5, url: 'https://www.einvoice.nat.gov.tw/portal/ods/ODS318E/einvoice_open_data', license: '政府資料開放授權條款', method: '財政部電子發票開放資料：同業電子發票金額年增率（電子發票口徑，不等於營業額）' },
  { key: 'tax_registry', name: '全國營業（稅籍）登記資料集', kind: 'gov', tier: 5, url: 'https://data.gov.tw/dataset/9400', license: '政府資料開放授權條款', method: '財政部稅籍登記：營業中家數（系統每月取快照）' },
];
function demoThreats(p, pages) {
  const day = (d) => new Date(p.createdAt + d * 864e5).toISOString().slice(0, 10);
  const at = (d) => new Date(p.createdAt + d * 864e5).toISOString();
  const page = (siteId, path) => pages.find((x) => x.siteId === siteId && x.path === path) || pages.find((x) => x.siteId === siteId);
  const pe = (siteId, path) => { const g = page(siteId, path); return { type: 'page', pageId: g?.id, label: g?.title || path, url: g?.url || null, path: g?.path || path, fetchedAt: at(2.5), tier: 5 }; };
  const events = [
    { id: 'te1', siteId: 'cs_b', source: 'run_diff', kind: 'feature_added', subject: 'feature:線上付款', title: '示範旅行社 B 新增「線上付款」', before: '未發現', after: '有', detail: { feature: '線上付款', observed: '預約後可直接以信用卡付款', fromRun: 1, toRun: 2, confirmedRun: 3, magnitude: 'full' }, occurredFrom: day(0), occurredAt: day(1), dateEstimated: true, status: 'confirmed', evidence: [pe('cs_b', '/booking')], detectedAt: at(1) },
    { id: 'te2', siteId: 'cs_c', source: 'run_diff', kind: 'feature_upgraded', subject: 'feature:線上付款', title: '示範旅行社 C 的「線上付款」由部分提供變為完整提供', before: '部分提供', after: '有', detail: { feature: '線上付款', observed: '行程頁新增立即付款按鈕', fromRun: 2, toRun: 3, confirmedRun: null, magnitude: 'partial' }, occurredFrom: day(1), occurredAt: day(2.5), dateEstimated: true, status: 'potential', evidence: [pe('cs_c', '/products/featured')], detectedAt: at(2.5) },
    { id: 'te3', siteId: 'cs_c', source: 'run_diff', kind: 'feature_added', subject: 'feature:即時客服／聊天', title: '示範旅行社 C 新增「即時客服／聊天」', before: '未發現', after: '部分提供', detail: { feature: '即時客服／聊天', observed: '頁面右下角出現線上客服入口', fromRun: 2, toRun: 3, confirmedRun: null, magnitude: 'partial' }, occurredFrom: day(1), occurredAt: day(2.5), dateEstimated: true, status: 'potential', evidence: [pe('cs_c', '/')], detectedAt: at(2.5) },
    { id: 'te4', siteId: 'cs_b', source: 'tavily_news', kind: 'promotion', subject: 'news:cs_b', title: '示範旅行社 B 推機票買一送一', before: null, after: null, detail: { cluster: '機票買一送一', domains: ['udn.com', 'ctee.com.tw'], note: '2 家媒體報導' }, occurredFrom: null, occurredAt: day(2), dateEstimated: false, status: 'potential',
      evidence: [{ type: 'news', url: 'https://udn.com/news/demo', domain: 'udn.com', label: '示範旅行社 B 推機票買一送一', tier: 3 }, { type: 'news', url: 'https://www.ctee.com.tw/news/demo', domain: 'ctee.com.tw', label: '示範旅行社 B 機票優惠', tier: 3 }], detectedAt: at(2) },
  ];
  const threats = [
    { id: 'tt1', key: 'feature:線上付款', name: '競品陸續推出線上付款', category: 'new_feature', force: 'rivalry', status: 'confirmed', siteIds: ['cs_b', 'cs_c'], markets: [], firstDetectedAt: at(1), latestEventAt: day(2.5), resolvedAt: null,
      likelihood: 5, impact: 5, credibility: 5, score: 25, level: 'high', needsVerification: false, change: 'upgraded',
      basis: { rules: ['可能性 5：已確認事件（連續兩次分析或官方統計）', '影響 基礎 1', '影響 +1：產業重要功能', '影響 +1：我方未完整提供', '影響 +1：2 個競品', '影響 +1：變化幅度大（從未發現到完整提供，或年增率下滑超過 20%）', '可信度 5：最佳來源等級 5'],
        explain: { likelihood: '連續兩次分析都看到這項變化', impact: '屬於產業重要功能；我方未完整提供；2 個競品都有；變化幅度大', credibility: '實際擷取的網站頁面或政府統計' },
        detail: { change: '示範旅行社 B、C 在預約流程加入線上付款', why: '我方擷取頁面未發現線上付款，預約後仍需人工聯絡', purpose: '讓想立即成交的顧客直接完成付款', owner: '產品', gap: '' } },
      impactText: '想立即成交的顧客會選擇可直接付款的網站，因此我方的預約可能在等待聯絡時流失', strategy: '在預約流程加入線上付款，保留人工確認', features: ['預約後線上付款', '付款狀態查詢'], validation: '追蹤預約後的付款完成率',
      eventIds: ['te1', 'te2'], previous: { score: 12, level: 'medium', runNo: 1 } },
    { id: 'tt2', key: 'feature:即時客服／聊天', name: '競品加入線上客服入口', category: 'user_needs', force: 'rivalry', status: 'potential', siteIds: ['cs_c'], markets: [], firstDetectedAt: at(2.5), latestEventAt: day(2.5), resolvedAt: null,
      likelihood: 3, impact: 3, credibility: 5, score: 9, level: 'medium', needsVerification: true, change: 'new',
      basis: ['可能性 3：只在最新一次分析觀察到，尚未確認', '影響 基礎 1', '影響 +1：我方未完整提供', '影響 +1：產業重要功能', '可信度 5：最佳來源等級 5'],
      impactText: '若確認，詢問行程的顧客偏好**即時回覆**', strategy: '若確認，評估行程頁加入**即時客服**', features: ['行程頁即時客服'], validation: '下次分析確認入口是否仍在',
      eventIds: ['te3'], previous: null },
    { id: 'tt3', key: 'news:cs_b', name: '示範旅行社 B 推機票買一送一', category: 'pricing', force: 'rivalry', status: 'potential', siteIds: ['cs_b'], markets: [], firstDetectedAt: at(2), latestEventAt: day(2), resolvedAt: null,
      likelihood: 3, impact: 1, credibility: 4, score: 3, level: 'low', needsVerification: true, change: 'new',
      basis: { rules: [], explain: { likelihood: '2 家媒體報導，尚未核對競品官網', impact: '只有 1 個競品', credibility: '新聞媒體，多個來源互相印證' },
        detail: { change: '示範旅行社 B 推出限時機票買一送一', why: '我方搜尋結果未見優惠標籤', purpose: '讓比價旅客在搜尋階段看到我方優惠', owner: '行銷', gap: '示範旅行社 B 官網活動頁是否上線' } },
      impactText: '比價中的旅客先看到機票優惠，因此可能不再搜尋我方行程', strategy: '搜尋結果加入「優惠中」標籤與篩選', features: [], validation: '追蹤優惠標籤點擊與詢問數',
      eventIds: ['te4'], previous: null },
  ];
  return { run: { id: 'tr2', runNo: 2, analysisRunNo: p.runNo, trigger: 'manual', eventCount: 4, threatCount: 3, newCount: 2, upgradedCount: 1, costUsd: 0.03, finishedAt: at(2.5) },
    lastRun: { runNo: 2, status: 'done', error: null, startedAt: at(2.5), finishedAt: at(2.5) }, threats, events, sources: THREAT_SOURCES };
}

// ── 示範專案（只在預覽模式出現，虛構網域，畫面標示「示範資料」）──
export function buildCompetitorSeed(now = Date.now()) {
  const pid = 'cp_demo';
  const created = now - 3 * 864e5;
  const sites = [
    { id: 'cs_a', name: '示範旅行社 A（我方）', origin: 'https://tour-a.example', isOwn: true },
    { id: 'cs_b', name: '示範旅行社 B', origin: 'https://tour-b.example' },
    { id: 'cs_c', name: '示範旅行社 C', origin: 'https://tour-c.example' },
  ].map((x, i) => ({ ...x, projectId: pid, sort: i, url: `${x.origin}/`, isOwn: !!x.isOwn, status: 'done', pagesFound: 0, pagesDone: 0, pagesFailed: 0, error: null }));
  const settings = { ...DEFAULT_SETTINGS, maxPages: 12 };
  const pages = [];
  for (const site of sites) {
    for (const it of planPages(site, settings)) {
      pages.push({ id: `pg_${site.id}_${it.path.replace(/\W+/g, '_') || 'home'}`, siteId: site.id, projectId: pid, url: it.url, path: it.path, title: it.fail ? null : it.title, category: it.category, depth: it.depth, source: it.source,
        status: it.fail ? 'failed' : 'done', httpStatus: it.fail?.http || 200, error: it.fail?.error || null, textLength: 1800, links: 24, images: 8, forms: ['form', 'contact', 'auth'].includes(it.category) ? 1 : 0,
        shots: it.fail ? null : ['desktop', 'mobile'], crawledAt: created + 3600e3, simulated: true, via: it.path === '/products/new' && !it.fail ? 'more' : null });
    }
    const mine = pages.filter((x) => x.siteId === site.id);
    site.pagesFound = mine.length; site.pagesDone = mine.filter((x) => x.status === 'done').length; site.pagesFailed = mine.filter((x) => x.status === 'failed').length;
    site.status = site.pagesFailed ? 'partial' : 'done';
  }
  const pg = (siteId, path) => `pg_${siteId}_${path.replace(/\W+/g, '_') || 'home'}`;
  const runAt = created + 2 * 3600e3;
  const agentRuns = [];
  let k = 0;
  for (const a of AGENTS) {
    const targets = a.scope === 'site' ? sites.map((x) => x.id) : [null];
    for (const siteId of targets) {
      const tin = a.scope === 'site' ? 9000 + (k * 1300) % 7000 : 22000; const tout = a.scope === 'site' ? 1800 : 5200;
      const strong = a.scope === 'project';
      agentRuns.push({ id: `ar${k++}`, projectId: pid, runNo: 1, agent: a.runAgent || a.key, siteId, status: 'done', model: strong ? 'gpt-5.5' : 'gpt-5-mini',
        tokensIn: tin, tokensOut: tout, costUsd: +(strong ? tin / 1e6 * 2.5 + tout / 1e6 * 15 : tin / 1e6 * 0.25 + tout / 1e6 * 2).toFixed(4),
        startedAt: runAt + k * 20e3, finishedAt: runAt + k * 20e3 + 45e3, error: null });
    }
  }
  // 示範：競品 B 的網站架構沿用單站分析快取（費用 0）
  Object.assign(agentRuns.find((r) => r.agent === 'research' && r.siteId === sites[1].id) || {}, { costUsd: 0, tokensIn: 0, tokensOut: 0, note: '沿用快取（來源：示範專案第 1 次分析）' });
  const R = (agent, siteId, data) => ({ projectId: pid, runNo: 1, agent, siteId, data });
  const results = [];
  const ux = {
    cs_a: { scores: { firstImpression: 72, navigation: 64, readability: 70, cta: 58, trust: 75, accessibility: 61 },
      scoreDetails: { firstImpression: { confidence: 'high', reason: '首頁首屏主視覺與品牌一致，但行動版搜尋框落在第二屏。', evidence: [{ pageId: pg('cs_a', '/'), device: 'desktop' }, { pageId: pg('cs_a', '/'), device: 'mobile' }] },
        cta: { confidence: 'medium', reason: '預約按鈕顏色與一般連結相近，行動版被輪播擠到第二屏。', evidence: [{ pageId: pg('cs_a', '/'), device: 'mobile' }] } }, summary: '首頁主視覺清楚，但行程搜尋入口不夠明顯，行動版的主要按鈕被輪播圖擠到第二屏。',
      strengths: [{ text: '品牌識別一致', evidence: [{ pageId: pg('cs_a', '/'), device: 'desktop' }] }, { text: '行程卡片資訊完整（天數、價格、出發日）', evidence: [] }],
      dataGaps: ['擷取頁面中沒有登入後頁面，無法評估會員流程'],
      issues: [
        { id: 'a1', title: '行動版首屏看不到行程搜尋', severity: 'high', detail: '390 寬時輪播圖高度 520px，搜尋框落在第二屏。', recommendation: '行動版把搜尋框移到輪播上方或縮小輪播高度至 240px。', evidence: [{ pageId: pg('cs_a', '/'), device: 'mobile' }] },
        { id: 'a2', title: '線上預約表單欄位過多', severity: 'medium', detail: '預約頁一次顯示 14 個欄位，沒有分組。', recommendation: '分成「行程」「聯絡人」「備註」三步。', evidence: [{ pageId: pg('cs_a', '/booking'), device: 'desktop' }] },
        { id: 'a3', title: '內文對比不足', severity: 'low', detail: '灰色內文 #9ca3af 在白底對比 2.5:1。', recommendation: '內文改用 #4b5563 以上深度。', evidence: [{ pageId: pg('cs_a', '/blog/guide'), device: 'desktop' }] },
      ] },
    cs_b: { scores: { firstImpression: 81, navigation: 78, readability: 74, cta: 83, trust: 70, accessibility: 66 }, summary: '首屏即有目的地搜尋與熱門行程，CTA 明確；價格標示一致。',
      strengths: ['首屏搜尋 + 熱門目的地快捷', '行程頁固定底部「立即預訂」'],
      issues: [{ id: 'b1', title: '頁尾連結過多', severity: 'low', detail: '頁尾 60+ 連結，行動版需大量捲動。', recommendation: '行動版改為摺疊分組。', evidence: [{ pageId: pg('cs_b', '/'), device: 'mobile' }] }] },
    cs_c: { scores: { firstImpression: 68, navigation: 71, readability: 80, cta: 62, trust: 84, accessibility: null }, summary: '內容型網站風格，評價與保證資訊完整，轉換入口較弱。',
      strengths: ['旅客評價與保障說明清楚', '文章排版易讀'],
      issues: [{ id: 'c1', title: '行程頁缺少價格摘要', severity: 'medium', detail: '價格在頁面下方表格內。', recommendation: '在標題區顯示起價與可出發日期。', evidence: [{ pageId: pg('cs_c', '/products/featured'), device: 'desktop' }] }] },
  };
  for (const [sid, d] of Object.entries(ux)) results.push(R('uiux', sid, d));
  const research = {
    cs_a: { summary: '12 頁，主導覽 6 項，以行程列表為核心。', navigation: ['國外旅遊', '國內旅遊', '主題行程', '最新消息', '關於我們', '聯絡我們'], sitemap: true },
    cs_b: { summary: '12 頁，主導覽 5 項，首頁即提供搜尋。', navigation: ['找行程', '目的地', '優惠', '會員', '客服'], sitemap: true },
    cs_c: { summary: '12 頁，內容與文章比重高。', navigation: ['行程', '旅遊誌', '評價', '關於', '聯絡'], sitemap: true },
  };
  for (const [sid, d] of Object.entries(research)) results.push(R('research', sid, d));
  const fn = {
    cs_a: { features: [['站內搜尋', '搜尋', 'partial'], ['線上購買／預訂', '轉換', 'yes'], ['會員登入／註冊', '會員', 'yes'], ['線上付款', '轉換', 'not_found'], ['即時客服／聊天', '服務', 'not_found'], ['評價／口碑', '信任', 'not_found']],
      flows: [{ name: '預約行程', steps: ['首頁', '行程列表', '行程頁', '是否已登入', '登入', '預約表單', '送出'], frictions: ['表單 14 欄一次填寫', '送出後無確認信說明'], evidence: [pg('cs_a', '/booking')],
        // 結構化流程圖（節點＋連線）：條件分支、合併與返回路徑
        nodes: [
          { id: 'n1', type: 'start', label: '進入首頁', detail: null, pageId: pg('cs_a', '/'), friction: null },
          { id: 'n2', type: 'step', label: '行程列表', detail: '依目的地篩選行程', pageId: pg('cs_a', '/products'), friction: null },
          { id: 'n3', type: 'step', label: '行程頁', detail: '查看行程內容與出發日期', pageId: pg('cs_a', '/products/featured'), friction: null },
          { id: 'n4', type: 'decision', label: '是否已登入', detail: '預約前需登入會員', pageId: null, friction: null },
          { id: 'n5', type: 'step', label: '會員登入', detail: '帳號密碼登入', pageId: pg('cs_a', '/login'), friction: null },
          { id: 'n6', type: 'step', label: '填寫預約表單', detail: '14 個欄位一次填寫', pageId: pg('cs_a', '/booking'), friction: '表單 14 欄一次填寫' },
          { id: 'n7', type: 'end', label: '送出預約', detail: '送出後沒有確認信說明', pageId: null, friction: null },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2', label: null, kind: 'next' }, { id: 'e2', source: 'n2', target: 'n3', label: null, kind: 'next' },
          { id: 'e3', source: 'n3', target: 'n4', label: null, kind: 'next' },
          { id: 'e4', source: 'n4', target: 'n5', label: '未登入', kind: 'branch' }, { id: 'e5', source: 'n4', target: 'n6', label: '已登入', kind: 'branch' },
          { id: 'e6', source: 'n5', target: 'n6', label: null, kind: 'next' }, { id: 'e7', source: 'n6', target: 'n3', label: '返回修改', kind: 'back' },
          { id: 'e8', source: 'n6', target: 'n7', label: null, kind: 'next' },
        ] }],
      forms: [{ name: '線上預約', pageId: pg('cs_a', '/booking'), fields: 14, required: 9, issues: ['沒有欄位分組', '錯誤訊息只在送出後顯示'] }] },
    cs_b: { features: [['站內搜尋', '搜尋', 'yes'], ['線上購買／預訂', '轉換', 'yes'], ['會員登入／註冊', '會員', 'yes'], ['線上付款', '轉換', 'yes'], ['即時客服／聊天', '服務', 'yes'], ['評價／口碑', '信任', 'partial']],
      flows: [{ name: '預約行程', steps: ['首頁搜尋', '結果列表', '行程頁', '選日期與人數', '付款'], frictions: ['付款前強制登入'], evidence: [pg('cs_b', '/booking')] }],
      forms: [{ name: '預約與付款', pageId: pg('cs_b', '/booking'), fields: 8, required: 6, issues: [] }] },
    cs_c: { features: [['站內搜尋', '搜尋', 'yes'], ['線上購買／預訂', '轉換', 'partial'], ['會員登入／註冊', '會員', 'not_found'], ['線上付款', '轉換', 'not_found'], ['即時客服／聊天', '服務', 'partial'], ['評價／口碑', '信任', 'yes']],
      flows: [{ name: '詢問行程', steps: ['行程頁', '聯絡表單', '專人回覆'], frictions: ['無法直接預訂'], evidence: [pg('cs_c', '/contact')] }],
      forms: [{ name: '行程詢問', pageId: pg('cs_c', '/contact'), fields: 6, required: 4, issues: ['沒有預估回覆時間'] }] },
  };
  for (const [sid, d] of Object.entries(fn)) results.push(R('function', sid, { ...d, features: d.features.map(([name, category, value]) => ({ name, category, value })) }));
  for (const [sid, sc, issue] of [['cs_a', 62, '輪播在行動版佔滿首屏'], ['cs_b', 84, '頁尾連結未摺疊'], ['cs_c', 76, '表格在行動版需要橫向捲動']]) {
    results.push(R('rwd', sid, { score: sc, breakpoints: [390, 768, 1024, 1440], issues: [{ title: issue, severity: sc < 70 ? 'high' : 'low', evidence: [{ pageId: pg(sid, '/'), device: 'mobile' }] }] }));
  }
  const ids = sites.map((x) => x.id);
  const scoreOf = (key) => Object.fromEntries(ids.map((id) => [id, ux[id].scores[key]]));
  results.push(R('compare', null, {
    // 比較 Agent 依產業挑選的 10 項重要功能（示範）
    keyFeatures: { basis: '旅行及相關服務業', items: [['站內搜尋', '先依目的地與日期找行程'], ['線上購買／預訂', '選好行程直接報名'], ['線上付款', '報名後立即完成付款'], ['評價／口碑', '比較行程前參考旅客評價'], ['即時客服／聊天', '出團前即時詢問細節'], ['價格資訊', '比較行程起價'], ['商品／服務詳情', '確認行程內容與住宿'], ['客服電話／門市資訊', '電話洽詢或到門市'], ['保障／認證資訊', '確認旅行社合法與保障'], ['常見問題', '查詢退費與簽證規定']].map(([feature, reason]) => ({ feature, reason, source: 'ai' })) },
    summary: 'B 在轉換流程（搜尋、付款、客服）最完整；C 在信任與內容領先；我方（A）品牌一致但轉換入口與行動版體驗落後。',
    dimensions: [['firstImpression', '第一印象'], ['navigation', '導覽'], ['readability', '可讀性'], ['cta', '行動呼籲'], ['trust', '信任感'], ['accessibility', '無障礙']].map(([key, label]) => ({ key, label, scores: scoreOf(key) }))
      .concat([{ key: 'rwd', label: '響應式', scores: { cs_a: 62, cs_b: 84, cs_c: 76 } }]),
    matrix: fn.cs_a.features.map(([name, group], i) => ({ group, feature: name, values: Object.fromEntries(ids.map((id) => [id, fn[id].features[i][2]])) })),
    rows: [
      { topic: '首屏搜尋入口', takeaway: 'B 首屏即可搜尋；我方行動版搜尋落在第二屏。', cells: {
        cs_a: { verdict: 'lag', pros: ['桌機版搜尋框位置明顯'], cons: ['行動版搜尋框在第二屏', '輪播佔滿首屏'], evidence: [{ siteId: 'cs_a', pageId: pg('cs_a', '/'), device: 'mobile' }] },
        cs_b: { verdict: 'lead', pros: ['首屏即有搜尋', '熱門目的地快捷入口'], cons: [], evidence: [{ siteId: 'cs_b', pageId: pg('cs_b', '/'), device: 'mobile' }] },
        cs_c: { verdict: 'par', pros: ['首屏有搜尋欄'], cons: ['搜尋欄顏色不顯眼'], evidence: [{ siteId: 'cs_c', pageId: pg('cs_c', '/'), device: 'desktop' }] } } },
      { topic: '線上預訂與付款', takeaway: 'B 可直接付款；我方只能送出預約，C 只能詢問。', cells: {
        cs_a: { verdict: 'par', pros: ['可線上送出預約'], cons: ['未發現線上付款', '預約表單 14 欄一次填寫'], evidence: [{ siteId: 'cs_a', pageId: pg('cs_a', '/booking'), device: 'desktop' }] },
        cs_b: { verdict: 'lead', pros: ['預約後直接線上付款'], cons: ['付款前強制登入'], evidence: [{ siteId: 'cs_b', pageId: pg('cs_b', '/booking'), device: 'desktop' }] },
        cs_c: { verdict: 'lag', pros: ['專人回覆行程詢問'], cons: ['無法直接預訂'], evidence: [{ siteId: 'cs_c', pageId: pg('cs_c', '/contact'), device: 'desktop' }] } } },
      { topic: '信任與保障', takeaway: 'C 的評價與保障資訊最完整。', cells: {
        cs_a: { verdict: 'par', pros: ['品牌識別一致'], cons: ['未見旅客評價'], evidence: [{ siteId: 'cs_a', pageId: pg('cs_a', '/'), device: 'desktop' }] },
        cs_b: { verdict: 'unknown', pros: [], cons: [], text: '資料不足', evidence: [] },
        cs_c: { verdict: 'lead', pros: ['旅客評價完整', '保障說明清楚'], cons: [], evidence: [{ siteId: 'cs_c', pageId: pg('cs_c', '/products/featured'), device: 'desktop' }] } } },
    ],
    highlights: [{ title: '首屏搜尋入口', detail: 'B 首屏即可搜尋目的地；我方（A）行動版搜尋在第二屏。', evidence: [{ siteId: 'cs_a', pageId: pg('cs_a', '/'), device: 'mobile' }, { siteId: 'cs_b', pageId: pg('cs_b', '/'), device: 'mobile' }] }],
    perSite: { cs_a: { strengths: ux.cs_a.strengths, weaknesses: ['行動版首屏缺搜尋', '沒有線上付款'] }, cs_b: { strengths: ux.cs_b.strengths, weaknesses: ['付款前強制登入'] }, cs_c: { strengths: ux.cs_c.strengths, weaknesses: ['無法直接預訂'] } },
    unverified: { cs_a: ['預約行程：送出後是否寄確認信無法確認'], cs_b: ['信任與保障：擷取頁面中沒有評價或保障頁，無法確認'] },
    tech: { cs_a: { pages: 6, lcp: 4800, cls: 0.18, ttfb: 620, bytes: 6.2e6, jsErrorPages: 2 }, cs_b: { pages: 7, lcp: 2100, cls: 0.02, ttfb: 410, bytes: 2.4e6, jsErrorPages: 0 }, cs_c: { pages: 5, lcp: 2900, cls: 0.05, ttfb: 880, bytes: 3.1e6, jsErrorPages: 1 } },
  }));
  // 比較模式的建議（P0 階段 B）：我方現況、競品做法、差距、影響任務、驗證指標；優先順序依影響程度與可信度計算
  const rec = (x) => ({ ...x, problem: x.current, benefit: x.metric, evidence: [...x.ownEvidence, ...x.compEvidence], basis: `影響${x.impact}・可信度${x.confidence}（我方 ${x.ownShots} 張、競品 ${x.compShots} 張截圖）・成本${x.cost}` });
  results.push(R('optimize', null, { target: { siteId: 'cs_a', name: sites[0].name }, rejected: 1, unverified: {}, items: [
    rec({ id: 'o1', priority: 'P0', defectType: '已確認缺點', methods: ['啟發式評估（辨識優於記憶）', '競品差距'], location: ['首頁'], severity: '高', userImpact: '手機使用者要先滑過輪播才找得到搜尋', businessImpact: '可能影響手機搜尋行程的比例', verify: '',  area: 'UI/UX', title: '行動版首屏加入行程搜尋', current: '行動版首屏只有輪播，搜尋入口在第二屏。', competitor: 'B 首屏即有搜尋框與熱門目的地。', gap: '我方搜尋入口晚一屏出現。', solution: '輪播縮小，搜尋框置於首屏。', task: 'find', taskLabel: '找到商品或內容', metric: '搜尋使用率、進入行程頁比例', impact: '高', cost: '低', confidence: '高', ownShots: 1, compShots: 1, ownEvidence: [{ siteId: 'cs_a', pageId: pg('cs_a', '/'), device: 'mobile' }], compEvidence: [{ siteId: 'cs_b', pageId: pg('cs_b', '/'), device: 'mobile' }] }),
    rec({ id: 'o2', priority: 'P0', defectType: '已確認缺點', methods: ['功能完整性（表單）', '任務流程'], location: ['預約行程'], severity: '中', userImpact: '送出後才知道哪一欄填錯，要重新檢查', businessImpact: '可能影響預約表單完成數', verify: '',  area: '功能', title: '預約表單分步驟並即時驗證', current: '14 個欄位一次填寫，錯誤訊息送出後才出現。', competitor: null, gap: '填寫負擔重，錯誤回饋太晚。', solution: '分三步，欄位離開時即時驗證。', task: 'convert', taskLabel: '轉換', metric: '表單完成率', impact: '高', cost: '中', confidence: '中', ownShots: 1, compShots: 0, ownEvidence: [{ siteId: 'cs_a', pageId: pg('cs_a', '/booking') }], compEvidence: [] }),
    rec({ id: 'o3', priority: 'P1', defectType: '潛在缺點', methods: ['競品差距'], location: ['擷取頁面中未見'], severity: null, userImpact: '送出預約後要等客服聯絡才能付款', businessImpact: '可能影響想立即成交的預約', verify: '我方是否已有「線上付款」（擷取頁面中未見）',  area: '功能', title: '加入線上付款', current: '擷取頁面中未發現線上付款，只能送出預約。', competitor: 'B 預約後可直接線上付款。', gap: '成交需等客服聯繫。', solution: '提供訂金線上付款。', task: 'convert', taskLabel: '轉換', metric: '線上成交數', impact: '中', cost: '高', confidence: '高', ownShots: 1, compShots: 1, ownEvidence: [{ siteId: 'cs_a', pageId: pg('cs_a', '/booking') }], compEvidence: [{ siteId: 'cs_b', pageId: pg('cs_b', '/booking') }] }),
    rec({ id: 'o4', priority: 'P1', defectType: '潛在缺點', methods: ['競品差距'], location: ['擷取頁面中未見'], severity: null, userImpact: '', businessImpact: '', verify: '我方是否已有「評價／口碑」（擷取頁面中未見）',  area: '信任', title: '行程頁加入旅客評價', current: '行程頁沒有評價或保障說明。', competitor: 'C 行程頁顯示評價摘要與保障條款。', gap: '缺少購買前的信任資訊。', solution: '行程頁加入評價摘要。', task: 'detail', taskLabel: '查看詳情', metric: '行程頁停留時間、預約點擊率', impact: '中', cost: '中', confidence: '高', ownShots: 1, compShots: 1, ownEvidence: [{ siteId: 'cs_a', pageId: pg('cs_a', '/products/featured') }], compEvidence: [{ siteId: 'cs_c', pageId: pg('cs_c', '/products/featured') }] }),
    rec({ id: 'o5', priority: 'P2', defectType: '已確認缺點', methods: ['啟發式評估（簡潔的設計）'], location: ['行程詳情'], severity: '低', userImpact: '長文閱讀吃力', businessImpact: '', verify: '',  area: 'UI/UX', title: '統一內文顏色與對比', current: '內文灰色對比不足 4.5:1。', competitor: null, gap: '長文閱讀吃力。', solution: '定義文字色階並套用。', task: 'detail', taskLabel: '查看詳情', metric: '文章頁閱讀完成率', impact: '低', cost: '低', confidence: '中', ownShots: 1, compShots: 0, ownEvidence: [{ siteId: 'cs_a', pageId: pg('cs_a', '/blog/guide') }], compEvidence: [] }),
  ] }));
  // 流程規劃（跨競品整合的建議流程）：記在 function／project
  const E = (sid, path, device = 'desktop') => ({ siteId: sid, pageId: pg(sid, path), device });
  const N = (id, type, label, extra = {}) => ({ id, type, label, detail: null, feature: null, source: type === 'start' || type === 'end' ? null : 'ai', evidence: [], sites: [], pageId: null, ...extra });
  const O = (ev, sitesN) => ({ source: 'observed', evidence: ev, sites: sitesN, pageId: ev[0].pageId });
  results.push(R('function', null, { kind: 'flowplan', model: 'gpt-5.5', dataGaps: [],
    summary: '整合 B 的首屏搜尋與線上付款、C 的評價與保障資訊，並把 A 的 14 欄預約表單拆成分步填寫；付款前不強制登入，改為訪客結帳後再引導加入會員。',
    principles: [{ text: '搜尋入口固定在首屏。', reason: 'B 首屏即可搜尋，A 行動版搜尋落在第二屏' }, { text: '付款前不強制登入', reason: 'B 付款前強制登入是主要卡關點，改為訪客結帳' }, { text: '表單分步並即時驗證', reason: 'A 的 14 欄一次填寫，錯誤送出後才出現' }],
    groups: ['找到行程', '了解行程', '預訂與付款', '售後與客服'],
    features: [
      { key: 'F1', group: '找到行程', name: '首屏目的地搜尋', desc: '首屏放目的地與日期搜尋，行動版同樣置頂。', level: '必要', ...O([E('cs_b', '/', 'mobile'), E('cs_c', '/')], ['示範旅行社 B', '示範旅行社 C']), merged: ['B 首屏搜尋＋熱門目的地', 'C 首屏搜尋欄'] },
      { key: 'F2', group: '找到行程', name: '熱門目的地快捷', desc: '搜尋框下方列出熱門目的地，一鍵帶入條件。', level: '輔助', ...O([E('cs_b', '/', 'mobile')], ['示範旅行社 B']), merged: ['B 熱門目的地入口'] },
      { key: 'F3', group: '找到行程', name: '查無結果建議', desc: '沒有符合的行程時推薦相近日期或目的地。', level: '輔助', source: 'ai', evidence: [], sites: [], merged: [] },
      { key: 'F4', group: '了解行程', name: '價格與出發日摘要', desc: '行程頁標題區顯示起價與可出發日期。', level: '必要', ...O([E('cs_a', '/products/featured')], ['示範旅行社 A（我方）']), merged: ['A 行程卡片資訊'] },
      { key: 'F5', group: '了解行程', name: '旅客評價與保障', desc: '行程頁顯示評價摘要與保障條款。', level: '輔助', ...O([E('cs_c', '/products/featured')], ['示範旅行社 C']), merged: ['C 評價與保障說明'] },
      { key: 'F6', group: '預訂與付款', name: '分步預訂表單', desc: '行程、聯絡人、備註三步，欄位即時驗證。', level: '必要', ...O([E('cs_a', '/booking')], ['示範旅行社 A（我方）']), merged: ['A 線上預約表單（改為分步）'] },
      { key: 'F7', group: '預訂與付款', name: '線上付款', desc: '預訂後直接線上付款。', level: '必要', ...O([E('cs_b', '/booking')], ['示範旅行社 B']), merged: ['B 預約後直接付款'] },
      { key: 'F8', group: '預訂與付款', name: '訪客結帳', desc: '不需先登入，付款後再引導建立帳號。', level: '輔助', source: 'ai', evidence: [], sites: [], merged: [] },
      { key: 'F9', group: '售後與客服', name: '行程詢問表單', desc: '無法直接預訂的行程提供詢問與預估回覆時間。', level: '選用', ...O([E('cs_c', '/contact')], ['示範旅行社 C']), merged: ['C 行程詢問'] },
    ],
    flows: [{ name: '搜尋到完成預訂', goal: '旅客從首頁找到行程並完成付款',
      rationale: ['合併 B 的首屏搜尋與 A 的行程資訊，少一次頁面切換', '付款前不強制登入，移除 B 的主要卡關點', '補上查無結果與付款失敗的處理'],
      nodes: [N('n1', 'start', '進入首頁'), N('n2', 'action', '輸入目的地與日期', { feature: 'F1', ...O([E('cs_b', '/', 'mobile')], ['示範旅行社 B']) }),
        N('n3', 'decision', '有符合的行程？'), N('n4', 'system', '推薦相近日期', { feature: 'F3', detail: '沒有結果時推薦前後一週或相近目的地' }),
        N('n5', 'action', '查看行程頁', { feature: 'F4', ...O([E('cs_a', '/products/featured')], ['示範旅行社 A（我方）']) }),
        N('n6', 'action', '分步填寫預訂', { feature: 'F6', detail: '行程 → 聯絡人 → 備註，欄位即時驗證', ...O([E('cs_a', '/booking')], ['示範旅行社 A（我方）']) }),
        N('n7', 'action', '線上付款', { feature: 'F7', ...O([E('cs_b', '/booking')], ['示範旅行社 B']) }),
        N('n8', 'decision', '付款成功？'), N('n9', 'system', '寄送確認信', { detail: '付款完成後寄送訂單確認與行前通知' }),
        N('n10', 'action', '改用詢問表單', { feature: 'F9', ...O([E('cs_c', '/contact')], ['示範旅行社 C']) }), N('n11', 'end', '完成預訂')],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2', kind: 'next', label: null }, { id: 'e2', source: 'n2', target: 'n3', kind: 'next', label: null },
        { id: 'e3', source: 'n3', target: 'n5', kind: 'branch', label: '有' }, { id: 'e4', source: 'n3', target: 'n4', kind: 'branch', label: '沒有' },
        { id: 'e5', source: 'n4', target: 'n5', kind: 'next', label: null }, { id: 'e6', source: 'n5', target: 'n6', kind: 'next', label: null },
        { id: 'e7', source: 'n5', target: 'n10', kind: 'alt', label: '想先詢問' }, { id: 'e8', source: 'n6', target: 'n7', kind: 'next', label: null },
        { id: 'e9', source: 'n7', target: 'n8', kind: 'next', label: null }, { id: 'e10', source: 'n8', target: 'n9', kind: 'branch', label: '成功' },
        { id: 'e11', source: 'n8', target: 'n7', kind: 'error', label: '失敗重試' }, { id: 'e12', source: 'n9', target: 'n11', kind: 'next', label: null },
        { id: 'e13', source: 'n6', target: 'n5', kind: 'back', label: '返回修改' }] }],
  }));
  results.push(R('master', null, { summary: '本次比較 3 個網站、36 頁。建議優先處理行動版首屏搜尋與預約表單（P0），再評估線上付款與評價機制（P1）。', keyPoints: ['B 的轉換流程最完整', 'C 的信任資訊最完整'], limitations: ['C 的無障礙項目資料不足，未評分'] }));
  // 市場洞察（示範）：依據旅行業（79）；數值為示範市場資料，畫面標示「示範資料」
  const M = (id, label, text) => ({ id, label: `旅行及相關服務業・${label}`, text });
  // 威脅分析的已檢查項目（示範資料；與 demoThreats 第 2 次威脅分析對應）
  results.push(R('threat', null, { threats: [], checks: { tiRunNo: 2, checkedAt: new Date(created + 2.5 * 864e5).toISOString(), industriesConfirmed: true,
    feature: { comparableRuns: 3, required: 2, events: 3, competitors: 2 },
    market: [{ code: '79', name: '旅行及相關服務業', hasData: true, yoyPeriod: 0.048, yoyMonth: 0.021, latestMonth: '2026-10', threshold: { yoyPeriod: -0.1, yoyMonth: -0.15 }, triggered: false }],
    entrants: [{ code: '79', name: '旅行及相關服務業', hasData: true, recent: 412, previous: 398, index: 1.04, threshold: 1.15, minRecent: 30, triggered: false }], errors: [],
    news: { enabled: true, queries: 3, found: 14, used: 0, error: null } } }));
  // 品牌與產品定位（示範資料：虛構的網站與來源網址）
  const PE = (sid, path) => ({ type: 'page', pageId: pg(sid, path) });
  const VE = (url, domain, sourceType, point) => ({ type: 'voc', url, domain, title: point, sourceType, point });
  const F = (text, basis, evidence = [], extra = {}) => (basis === 'insufficient' ? { text: null, basis, evidence: [] } : { text, basis, evidence, ...extra });
  results.push(R('positioning', null, {
    summary: '示範旅行社 A 以團體行程與專人服務為主，示範旅行社 B 偏向線上自助預訂，示範旅行社 C 以旅遊內容與評價建立信任。',
    axes: { x: { key: 'style', label: '旅遊型態', low: '團體旅遊', high: '自由行' }, y: { key: 'service', label: '服務方式', low: '專人服務', high: '數位自助' } },
    sites: [
      { siteId: 'cs_a', name: sites[0].name, isOwn: true, position: { x: -2, y: -1, evidence: [PE('cs_a', '/')] }, reason: null,
        prices: { count: 48, pages: [pg('cs_a', '/')], sufficient: true, min: 9900, p25: 28900, median: 39900, p75: 59900, max: 168000 }, promos: { counts: { early: 4, second: 2 }, examples: { early: { text: '賞櫻早鳥折3千', pageId: pg('cs_a', '/') }, second: { text: '第二人折扣', pageId: pg('cs_a', '/') } } },
        fields: { audience: F('跟團旅客與家庭出遊', 'fact', [PE('cs_a', '/')]), value: F('行程安排周到、專人協助', 'inference', [PE('cs_a', '/booking'), VE('https://blog.example/a', 'blog.example', 'consumer', '領隊服務細心')]),
          products: F('海外團體旅遊', 'fact', [PE('cs_a', '/')]), price: F('中高價位團體行程', 'fact', [{ type: 'setting', key: 'positioning', text: '中高價位團體旅遊' }], { declared: true }),
          differentiation: F('專人諮詢與小包團', 'inference', [PE('cs_a', '/booking')]), appeal: F('', 'insufficient') } },
      { siteId: 'cs_b', name: sites[1].name, isOwn: false, position: { x: 1, y: 2, weak: true, evidence: [PE('cs_b', '/')] }, reason: null,
        prices: { count: 36, pages: [pg('cs_b', '/')], sufficient: true, min: 1990, p25: 12900, median: 25900, p75: 42900, max: 129000 },
        fields: { audience: F('自主規劃行程的旅客', 'fact', [PE('cs_b', '/')]), value: F('線上即時預訂', 'fact', [PE('cs_b', '/booking')]),
          products: F('行程、票券與團體旅遊', 'fact', [PE('cs_b', '/')]), price: F('旺季價格偏高', 'inference', [VE('https://forum.example/t/2', 'forum.example', 'consumer', '旺季價格偏高')]),
          differentiation: F('數位化自主預訂', 'inference', [PE('cs_b', '/booking')]), appeal: F('首頁即可搜尋與預訂', 'fact', [PE('cs_b', '/')]) } },
      { siteId: 'cs_c', name: sites[2].name, isOwn: false, position: null, reason: '定位依據不足', prices: { count: 3, pages: [], sufficient: false },
        fields: { audience: F('重視評價與旅遊資訊的旅客', 'inference', [PE('cs_c', '/')]), value: F('評價與保障說明完整', 'fact', [PE('cs_c', '/')]),
          products: F('', 'insufficient'), price: F('', 'insufficient'), differentiation: F('以內容建立信任', 'inference', [PE('cs_c', '/')]), appeal: F('', 'insufficient') } },
    ],
    opportunities: [
      { kind: 'gap', text: '示範旅行社 B 主打線上自助預訂，我方預訂仍以表單與專人聯繫為主', evidence: [PE('cs_b', '/booking'), PE('cs_a', '/booking')] },
      { kind: 'whitespace', text: '「團體旅遊 × 數位自助」沒有競品，可評估團體行程的線上選位與付款', evidence: [PE('cs_a', '/')] },
    ],
    guide: { fit: ['強化團體行程資訊與專人諮詢', '行程頁補上包含項目比較'], avoid: ['票券與單品販售', '純自由行商品'] },
    sources: { voc: { fetchedAt: '2026-12-18T02:00:00Z', items: 6 }, prices: true }, dataGaps: [], model: 'gpt-5.5',
  }));
  // 價格來源（示範資料：虛構的網址）：官網價格統計＋官方線上預訂頁驗證後的商品價格、同規格比價、與上次相比的調價
  const PI = (siteId, product, price, url) => ({ siteId, product, spec: '5日', channel: 'official', price, originalPrice: null, promoPrice: null, unit: '人', conditions: null, currency: 'TWD', sourceUrl: url, sourceType: 'serper', status: 'verified', capturedAt: '2026-12-18T02:00:00Z' });
  const ST = (count, min, p25, median, p75, max) => ({ count, pages: [], promo: 0, structured: 0, sufficient: true, min, p25, median, p75, max });
  results.push(R('pricing', null, {
    v: 1, fetchedAt: '2026-12-18T02:00:00Z', serper: { enabled: true, searches: 2, cached: false, queries: 2, shopping: false }, limitations: [], searchCache: null,
    sites: {
      cs_a: { official: { count: 48, structured: 0 }, searched: false, sources: [], items: [], stats: ST(48, 9900, 28900, 39900, 59900, 168000) },
      cs_b: { official: { count: 36, structured: 0 }, searched: false, sources: [], items: [], stats: ST(36, 1990, 12900, 25900, 42900, 129000) },
      cs_c: { official: { count: 3, structured: 0 }, searched: true, items: [PI('cs_c', '北海道破冰船', 45900, 'https://tour-c.example/p/hokkaido'), PI('cs_c', '九州賞櫻', 36900, 'https://tour-c.example/p/kyushu'), ...[28900, 32900, 51900].map((v, i) => PI('cs_c', `精選行程${i + 1}`, v, 'https://tour-c.example/p/list'))],
        sources: [{ url: 'https://tour-c.example/p/list', title: '行程列表', channel: 'official', status: 'verified', items: 5 }, { url: 'https://booking.example/tour-c', title: '線上預訂', channel: 'official_order', status: 'unverified', error: '網站啟用防機器人驗證，未讀取（不嘗試繞過）', items: 0 }],
        stats: ST(5, 28900, 32900, 36900, 45900, 51900) },
    },
    groups: [{ product: '北海道破冰船', spec: '5日', channel: 'official', prices: [{ siteId: 'cs_b', price: 39900, sourceUrl: 'https://tour-b.example/p/1', conditions: null }, { siteId: 'cs_a', price: 42900, sourceUrl: 'https://tour-a.example/p/1', conditions: null }, { siteId: 'cs_c', price: 45900, sourceUrl: 'https://tour-c.example/p/hokkaido', conditions: null }] }],
    changes: [{ siteId: 'cs_b', product: '北海道破冰船', spec: '5日', from: 45900, to: 39900, pct: -13.1, sourceUrl: 'https://tour-b.example/p/1' }],
  }));
  results.push(R('market', null, {
    demo: true, industries: [{ code: '79', name: '旅行及相關服務業' }], industryCodes: ['79'], period: { from: '2025-11', to: '2026-10', months: 12 },
    warnings: ['旅行及相關服務業：旅行業多數交易以代收轉付收據開立，不使用統一發票，電子發票金額會明顯低估實際市場規模；請看趨勢與淡旺季，不要當成市場規模。'],
    // 市場口碑（示範資料：虛構的來源網址）
    voc: { enabled: true, cached: false, fetchedAt: '2026-12-18T02:00:00Z', searches: 12, found: 24, extracted: 3,
      counts: { sources: 24, usable: 21, consumer: 14, views: 5, brand: 2, ad: 3 },
      brands: [{ siteId: 'cs_a', name: '示範旅行社 A（我方）', consumer: 11, positive: 3, negative: 6, neutral: 2, mixed: 0, sufficient: true }, { siteId: 'cs_b', name: '示範旅行社 B', consumer: 3, positive: 2, negative: 1, neutral: 0, mixed: 0, sufficient: false }],
      themes: [
        { id: 'V1', topic: '客服與售後', sources: 7, views: 1, domains: 4, negative: 5, positive: 1, neutral: 1, industry: 1, multi: true, brands: [{ siteId: 'cs_a', name: '示範旅行社 A（我方）', sources: 5, negative: 4 }, { siteId: 'cs_b', name: '示範旅行社 B', sources: 1, negative: 1 }], samples: ['R1', 'R2'] },
        { id: 'V2', topic: '資訊透明', sources: 4, views: 2, domains: 3, negative: 3, positive: 0, neutral: 1, industry: 2, multi: true, brands: [{ siteId: 'cs_a', name: '示範旅行社 A（我方）', sources: 2, negative: 2 }], samples: ['R3'] },
        { id: 'V3', topic: '價格', sources: 2, views: 0, domains: 1, negative: 1, positive: 1, neutral: 0, industry: 0, multi: false, brands: [{ siteId: 'cs_b', name: '示範旅行社 B', sources: 2, negative: 1 }], samples: ['R4'] },
      ],
      items: [
        { code: 'R1', siteId: 'cs_a', scope: 'brand', sourceType: 'consumer', sentiment: 'negative', topics: ['客服與售後'], point: '報名後客服回覆慢', quote: '等了三天才有人回電', title: '示範旅行社 A 報名心得', url: 'https://forum.example/t/1', domain: 'forum.example', publishedAt: '2026-11-02', snippet: '' },
        { code: 'R2', siteId: 'cs_a', scope: 'brand', sourceType: 'consumer', sentiment: 'positive', topics: ['客服與售後'], point: '領隊服務細心', quote: '', title: '示範旅行社 A 出團分享', url: 'https://blog.example/a', domain: 'blog.example', publishedAt: 'Tue, 15 Sep 2026 08:00:00 GMT', snippet: '' },
        { code: 'R6', siteId: 'cs_a', scope: 'brand', sourceType: 'brand', sentiment: 'positive', topics: ['客服與售後'], point: '官方客服 24 小時服務', quote: '', title: '示範旅行社 A 官方公告', url: 'https://a.example/news', domain: 'a.example', publishedAt: null, snippet: '' },
        { code: 'R3', siteId: null, scope: 'industry', sourceType: 'expert', sentiment: 'negative', topics: ['資訊透明'], point: '團費包含項目不易比較', quote: '', title: '跟團旅遊比較指南', url: 'https://review.example/guide', domain: 'review.example', publishedAt: '2026-08-01', snippet: '' },
        { code: 'R4', siteId: 'cs_b', scope: 'brand', sourceType: 'consumer', sentiment: 'negative', topics: ['價格'], point: '旺季價格偏高', quote: '', title: '示範旅行社 B 價格', url: 'https://forum.example/t/2', domain: 'forum.example', publishedAt: '2026-10-20', snippet: '' },
        { code: 'R5', siteId: null, scope: 'industry', sourceType: 'ad', sentiment: 'neutral', topics: ['價格'], point: '優惠碼整理', quote: '', title: '旅行社優惠碼', url: 'https://ad.example/p', domain: 'ad.example', publishedAt: null, snippet: '' },
      ],
      insights: [{ kind: '產業共通痛點', text: '報名後的客服回覆速度是最常被提到的不滿', refs: ['V1'], weak: false }, { kind: '消費者核心需求', text: '旅客希望團費包含項目能清楚比較', refs: ['V2'], weak: false }, { kind: '競品服務差異', text: '競品旺季價格被認為偏高', refs: ['V3'], weak: true }] },
    target: { siteId: 'cs_a', name: '示範旅行社 A' },
    summary: '旅遊消費在春季與年底明顯走高，北部集中度高；競品已提供線上付款與行動版首屏搜尋，建議優先補上這兩項並配合旺季檔期。',
    metrics: [], opportunities: [{ title: '旺季前導購', detail: '消費集中在春季與年底，旺季前是推出主題行程與早鳥方案的時機。', metrics: [M('D8', '旺季月份（季節指數最高）', '3 月（指數 1.68）、12 月（指數 1.63）')], sites: ['示範旅行社 B'], evidence: [], kind: 'inference' }],
    hypotheses: [{ text: '北部以外的旅客需求仍有成長空間', validation: '比對各縣市來源訂單占比', metrics: [M('D10', '消費金額前 3 名縣市（商家所在地）', '臺北市 30.2%、新北市 21.9%、臺中市 15.9%')], kind: 'hypothesis' }],
    suggestions: [
      { feature: '補上線上付款', marketFinding: '旅遊消費持續成長，且使用載具比例高，線上交易習慣成熟。', metrics: [M('D4', '近 12 個月年增率', '+4.8%'), M('D6', '使用載具的金額占比', '42.0%')],
        competitorRef: { sites: ['示範旅行社 B'], evidence: [{ pageId: pg('cs_b', '/booking'), device: 'desktop' }] }, type: '線上交易', ownStatus: '未發現', ownEvidence: [], strength: '中', strengthReasons: ['只有 1 個競品採用'], priority: 'P0', reason: '競品已能線上付款，我方只能填詢問表單。', value: '縮短成交流程，減少旺季客服負擔', validation: '線上成交訂單數', kind: 'inference' },
      { feature: '首屏加入旺季主題行程', marketFinding: '旺季月份集中，首屏可依季節切換主打行程。', metrics: [M('D8', '旺季月份（季節指數最高）', '3 月（指數 1.68）、12 月（指數 1.63）')],
        competitorRef: null, type: '季節活動', ownStatus: '部分', ownEvidence: [{ pageId: pg('cs_a', '/'), device: 'desktop' }], strength: '弱', strengthReasons: ['沒有競品頁面依據'], priority: 'P1', reason: '目前首屏為固定輪播，未依季節調整。', value: '提高旺季主題行程的曝光', validation: '首屏點擊率', kind: 'inference' },
    ],
    toVerify: ['電子發票未涵蓋代收轉付收據，市場規模需搭配觀光署統計確認'], rejected: 1, generatedAt: new Date(runAt + 12 * 60e3).toISOString(), model: 'gpt-5.5',
  }));
  // 綜合報告（報告 Agent 的二次分析結果）：示範資料
  const P = (sid, path) => ({ type: 'page', pageId: pg(sid, path), siteId: sid, device: null });
  const MT = (label, text) => ({ type: 'metric', label: `旅行及相關服務業・${label}`, text, source: '財政部電子發票開放資料' });
  const TH = { type: 'threat', name: '競品陸續推出線上付款', level: 'high', score: 25 };
  results.push(R('report', null, {
    v: 4, // Worker 0.46.0：核心結論（跨分頁 3–5 項）＋各分頁重點（1–3 項），每項「結論標題：簡短說明」
    findings: [
      { kind: '風險', title: '競品陸續補上線上付款', detail: 'B 預約後可直接付款，C 也改為完整提供（高風險 25）；我方預約仍需等待聯絡，想立即成交的顧客會流向競品。', basis: 'inference', urgency: 'high', refs: ['G1', 'T1'], sources: [P('cs_b', '/booking'), TH] },
      { kind: '差異', title: '轉換卡在首屏搜尋與 14 欄表單', detail: '行動版首屏沒有搜尋、預約表單 14 個欄位一次填寫，B、C 首屏即可搜尋；內容優勢無法轉成詢問。', basis: 'fact', urgency: null, refs: ['C2', 'C3'], sources: [P('cs_a', '/'), P('cs_a', '/booking')] },
      { kind: '機會', title: '旺季前是補齊轉換的時機', detail: '旺季在 3 月、12 月，旺季前上線主題行程入口並補齊付款，可放大行程資訊完整的優勢。', basis: 'inference', urgency: null, refs: ['D1', 'C1'], sources: [MT('旺季月份', '3 月、12 月'), P('cs_a', '/products')] },
    ],
    tabs: {
      results: [
        { title: '行程卡片資訊比競品完整', detail: '我方行程卡片同時列出天數、價格與出發日，B 只列價格，比價時更容易判斷。', basis: 'fact', refs: ['C1'], sources: [P('cs_a', '/products')] },
      ],
      market: [
        { title: '消費集中在 3 月與 12 月', detail: '季節指數最高的兩個月份分別為 1.68、1.63，淡季在夏季；旺季前 1–2 個月是上架主題行程的時機。', basis: 'fact', refs: ['D1'], sources: [MT('旺季月份', '3 月、12 月')] },
        { title: '新設業者較前期增加 23.3%', detail: '近 12 個月新設 296 家、前 12 個月 240 家，增幅高於全部行業同期，競爭加劇。', basis: 'fact', refs: ['D2'], sources: [MT('新設業者', '296 家')] },
        { title: '客服回覆是口碑最大弱點', detail: '公開評論中客服與售後的負面來源最多（7 個來源、5 個負面），集中在報名後回覆慢。', basis: 'fact', refs: ['V1'], sources: [{ type: 'link', url: 'https://forum.example/t/1', domain: 'forum.example', title: '示範旅行社 A 報名心得' }] },
      ],
      positioning: [
        { title: '「團體旅遊 × 數位自助」沒有競品', detail: '我方偏團體與專人服務、B 偏自由行與線上自助、C 依據不足；團體行程的線上選位與付款是空白區隔。', basis: 'inference', refs: ['B1'], sources: [P('cs_a', '/'), P('cs_b', '/booking')] },
      ],
      threats: [
        { title: 'C 新增線上客服入口', detail: '中風險（9）；目前只在最新一次分析觀察到，詢問行程的顧客可能偏好即時回覆。', basis: 'inference', refs: ['T2'], sources: [{ type: 'threat', name: '競品加入線上客服入口', level: 'medium', score: 9 }] },
      ],
      function: [
        { title: '競品付款前不強制登入', detail: 'B 的預約流程可先付款再建立帳號；建議流程採訪客結帳，減少付款前流失。', basis: 'fact', refs: ['L1'], sources: [P('cs_b', '/booking')] },
      ],
    },
    limitations: ['C 的無障礙項目資料不足，未評分'], target: { siteId: 'cs_a', name: sites[0].name }, generatedAt: new Date(runAt + 12 * 60e3).toISOString(),
  }));
  const costUsd = agentRuns.reduce((n, r) => n + r.costUsd, 0);
  const reports = [{ id: 'rp_demo_1', projectId: pid, runNo: 1, createdAt: runAt + 10 * 60e3, costUsd, siteCount: 3, findingCount: 5 + 5, pdfPath: null }];
  return {
    config: { defaults: { maxPages: DEFAULT_SETTINGS.maxPages, maxDepth: DEFAULT_SETTINGS.maxDepth, budgetUsd: DEFAULT_SETTINGS.budgetUsd }, retentionDays: 90 },
    projects: [{ id: pid, demo: true, name: '示範：旅遊網站比較', description: '示範資料（虛構網站），用來預覽分析結果畫面。', status: 'completed', settings, runNo: 1, createdBy: 'u1', createdAt: created, updatedAt: runAt + 10 * 60e3, crawlStartedAt: created + 1800e3 }],
    sites, pages, agentRuns, results, reports,
  };
}

