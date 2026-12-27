// AI 工具 › 競品分析：共用常數、狀態、驗證
import { TONE } from './tones.js';
export const MIN_SITES = 3;
export const MAX_SITES = 5;
export const PAGE_LIMITS = [10, 20, 30, 50];
export const DEPTH_LIMITS = [1, 2, 3, 4];

export const DEFAULT_SETTINGS = {
  maxPages: 20,
  maxDepth: 3,
  devices: ['desktop', 'mobile'],
  exclude: '',      // 每行一個路徑前綴，例如 /blog
  focus: ['function', 'rwd'],
  budgetUsd: 2,
  mode: 'own',      // own：比較我方與競品；market：市場研究（不比較我方）
  tasks: ['find', 'detail', 'convert'],
  scopePath: true,  // 起始網址有路徑（例如 /re4/zh-hant/）時只擷取該路徑下的頁面（Worker 依連結自動判斷）
};

// 分析任務：決定擷取時要覆蓋的頁面類型（覆蓋率檢查）
export const TASKS = [
  { key: 'find', label: '找到商品或內容', desc: '搜尋、列表', cats: ['search', 'listing'], need: '搜尋或列表頁' },
  { key: 'detail', label: '查看詳情', desc: '商品、行程詳情頁', cats: ['detail'], need: '詳情頁' },
  { key: 'convert', label: '轉換', desc: '購買、預訂、報名、詢價、聯絡', cats: ['form', 'contact'], need: '表單或聯絡頁' },
  { key: 'member', label: '會員', desc: '登入、註冊（不擷取需登入的頁面）', cats: ['auth'], need: '登入或會員頁' },
];
export const TASK = Object.fromEntries(TASKS.map((t) => [t.key, t]));
// 功能檢核項目需要的頁面類型（保留供其他程式使用；畫面不再據此顯示「未驗證」）
export const FEATURE_NEEDS = { '篩選與排序': ['listing', 'search'], '商品／服務詳情': ['detail'], '價格資訊': ['detail', 'listing'], '線上購買／預訂': ['detail', 'form'], '線上付款': ['form'], '詢問／聯絡表單': ['form', 'contact'], '會員登入／註冊': ['auth'], '訂單／紀錄查詢': ['auth'] };
// 畫面只顯示 有／部分／無：AI 依頁面文字與截圖判定，找不到即為「無」（not_found）
export const featureValue = (feature, value) => value;
// 未驗證項目：比較與建議兩處合併（每站去重）
// 與 Worker agents/verify.js 一致：看不到、無法確認的內容不是缺點（舊的分析結果也在畫面上套用）
export const UNVERIFIED_RE = /(未確認|無法確認|未能確認|無法驗證|無法核實|未驗證|無法判斷|證據不足|資料不足|無從得知|無法得知|看不到|未擷取|未能擷取|未被擷取|擷取未發現|擷取中未|未在擷取|擷取資料中未|擷取內容中未|資料缺口|未觀察到|不確定|unverified)/i;
// AI 說明裡的來源備註（例如「（依頁面截圖）」「（依手動截圖）」）不顯示
export const cleanSourceNote = (t) => String(t ?? '').replace(/[（(]依[^（）()]{0,8}截圖[）)]/g, '').trim();
export const cleanUnverified = (t, n = 80) => {
  const s = cleanSourceNote(t).replace(/[（(]\s*(unverified|observed)\s*[)）]/gi, '').replace(/\b(unverified|observed)\s*[:：]\s*/gi, '').replace(/\s{2,}/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};
export function unverifiedOf(...maps) {
  const out = {};
  for (const m of maps) for (const [id, list] of Object.entries(m || {})) for (const raw of list || []) { const t = cleanUnverified(raw); const cur = (out[id] ||= []); if (t && !cur.includes(t)) cur.push(t); }
  return out;
}
export const MAX_KEY_PAGES = 5;
// 手動上傳截圖（與資料庫 ca_add_manual_page、Storage bucket 限制一致）
// 手動截圖的格式、張數、大小檢查放在 manualFiles.js（登入後就會載入的 API 層只需要這部分，不必帶進整個常數檔）
export { MAX_MANUAL_SHOTS, MAX_MANUAL_MB, MANUAL_TYPES, MAX_PRICES, parsePriceTable, validateManualFiles, validatePrices } from './manualFiles.js';
// 頁面不存在（404、410）：不開放上傳，改用「補上關鍵頁面」換網址
export const isGonePage = (pg) => [404, 410].includes(pg?.httpStatus);

// 覆蓋率：依分析任務檢查各網站已擷取的頁面類型（categories：{ category: 頁數 }）
export function coverageOf(site, tasks = DEFAULT_SETTINGS.tasks) {
  const cats = site?.categories || {};
  return tasks.filter((k) => TASK[k]).map((k) => {
    const t = TASK[k]; const n = t.cats.reduce((sum, c) => sum + (cats[c] || 0), 0);
    return { key: k, label: t.label, need: t.need, count: n, ok: n > 0 };
  });
}
// 有頁面：爬蟲擷取的頁面，或手動上傳／瀏覽器擷取的頁面（categories 含所有完成的頁面）
export const hasSitePages = (site) => (site?.pagesDone || 0) > 0 || Object.values(site?.categories || {}).some((n) => n > 0);
export const manualPagesOf = (site, pages) => (pages || []).filter((x) => x.siteId === site?.id && x.source === 'manual').length;
// 爬蟲失敗或取消、但已用手動上傳補上頁面 → 顯示「已補資料」（分析仍會使用這些頁面）
export const displaySiteStatus = (status, manual) => (manual > 0 && ['failed', 'cancelled'].includes(status) ? 'supplemented' : status);
export const missingCoverage = (project) => (project?.sites || [])
  .filter(hasSitePages)
  .map((s) => ({ site: s, missing: coverageOf(s, project.settings?.tasks).filter((c) => !c.ok) }))
  .filter((x) => x.missing.length);

// 關鍵頁面：每行一個網址，必須與網站同網域、最多 5 個
export function parseKeyPages(text, siteUrl) {
  const host = hostOf(normalizeUrl(siteUrl) || siteUrl);
  const urls = [];
  for (const raw of String(text || '').split('\n').map((x) => x.trim()).filter(Boolean)) {
    const u = normalizeUrl(raw);
    if (!u) return { error: `網址格式不正確：${raw.slice(0, 60)}` };
    if (hostOf(u) !== host) return { error: `必須是同一個網站（${host}）：${raw.slice(0, 60)}` };
    if (!urls.includes(u)) urls.push(u); // 先標準化再去重複（/a 與 /a/ 視為同一頁）
  }
  if (urls.length > MAX_KEY_PAGES) return { error: `關鍵頁面最多 ${MAX_KEY_PAGES} 個` };
  return { urls };
}

// Design System、UI/UX 分析已移除；舊專案設定中的 'design'、'uiux' 會在編輯時自動去掉
export const FOCUS = [
  { key: 'function', label: '功能與流程', desc: '功能清單、操作流程、表單與互動' },
  { key: 'rwd', label: '響應式設計', desc: 'Desktop 與 Mobile 版面差異' },
];

// 專案狀態
export const PROJECT_STATUS = {
  draft: { label: '尚未開始', color: TONE.neutral.fg, bg: TONE.neutral.bg },
  crawling: { label: '擷取中', color: TONE.info.fg, bg: TONE.info.bg, busy: true },
  crawled: { label: '擷取完成', color: TONE.brand.fg, bg: TONE.brand.bg },
  partial: { label: '部分失敗', color: TONE.caution.fg, bg: TONE.caution.bg },
  analyzing: { label: 'AI 分析中', color: TONE.ai.fg, bg: TONE.ai.bg, busy: true },
  completed: { label: '分析完成', color: TONE.positive.fg, bg: TONE.positive.bg },
  failed: { label: '失敗', color: TONE.negative.fg, bg: TONE.negative.bg },
  cancelled: { label: '已取消', color: TONE.neutral.fg, bg: TONE.neutral.bg },
};

export const SITE_STATUS = {
  pending: { label: '等待開始', color: TONE.neutral.fg },
  queued: { label: '排隊中', color: TONE.neutral.fg },
  crawling: { label: '擷取中', color: TONE.info.fg },
  done: { label: '完成', color: TONE.positive.fg },
  partial: { label: '部分失敗', color: TONE.caution.fg },
  failed: { label: '無法擷取', color: TONE.negative.fg },
  cancelled: { label: '已取消', color: TONE.neutral.fg },
  supplemented: { label: '已補資料', color: TONE.info.fg },
};

export const PAGE_CATEGORIES = {
  home: '首頁', listing: '列表頁', detail: '內容／商品頁', article: '文章', about: '關於我們',
  contact: '聯絡我們', form: '表單', search: '搜尋', auth: '登入／會員', other: '其他',
};

export const AGENTS = [
  { key: 'master', label: 'Master Agent', desc: '統籌任務、分配工作、整合報告', scope: 'project' },
  { key: 'research', label: 'Website Research Agent', desc: '網站架構、頁面分類與導覽', scope: 'site' },
  { key: 'function', label: 'Function Analysis Agent', desc: '功能清單、操作流程、表單與互動', scope: 'site', focus: 'function' },
  { key: 'rwd', label: 'RWD Agent', desc: 'Desktop／Mobile 響應式差異', scope: 'site', focus: 'rwd' },
  { key: 'compare', label: 'Competitor Comparison Agent', desc: '跨網站比較：關鍵差異、各站優弱勢、重要功能', scope: 'project' },
  { key: 'positioning', label: 'Positioning Agent', desc: '品牌與產品定位：客群、核心價值、價格與定位矩陣', scope: 'project' },
  { key: 'optimize', label: 'Optimization Agent', desc: '改善建議與優先級', scope: 'project' },
  // 流程規劃：Worker 記在 agent = function、site_id = null（資料表的 agent 欄位有固定清單）
  { key: 'flowplan', label: 'Flow Planning Agent', desc: '跨競品功能整合與建議流程', scope: 'project', focus: 'function', runAgent: 'function' },
];
export const AGENT = Object.fromEntries(AGENTS.map((a) => [a.key, a]));

export const AGENT_STATUS = {
  pending: { label: '等待中', color: TONE.neutral.fg, bg: TONE.neutral.bg },
  running: { label: '執行中', color: TONE.info.fg, bg: TONE.info.bg },
  done: { label: '完成', color: TONE.positive.fg, bg: TONE.positive.bg },
  failed: { label: '失敗', color: TONE.negative.fg, bg: TONE.negative.bg },
  skipped: { label: '已略過', color: TONE.neutral.fg, bg: TONE.neutral.bg },
  disabled: { label: '尚未啟用', color: TONE.caution.fg, bg: TONE.caution.bg },
};


// 網址正規化：小寫主機、去掉 fragment 與追蹤參數、去掉結尾斜線（根目錄除外）
const TRACKING = /^(utm_|mtm_|pk_|gad_|fbclid$|gclid$|gbraid$|wbraid$|dclid$|mc_|_ga$|_gl$|yclid$|msclkid$|ttclid$|twclid$|igshid$|srsltid$|li_fat_id$)/i;
export function normalizeUrl(input) {
  let s = String(input || '').trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol) || !u.hostname.includes('.') || /\s/.test(u.hostname)) return null;
  u.hash = '';
  u.hostname = u.hostname.toLowerCase();
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  let out = u.toString();
  if (u.pathname !== '/' && out.endsWith('/') && !u.search) out = out.slice(0, -1);
  return out;
}
export const originOf = (url) => { try { return new URL(url).origin; } catch { return ''; } };
export const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

// 建立專案的驗證（前後端共用）；回傳 { name, urls: [{ url, name, isOwn, keyPages }] } 或 errors
// mode：own 必須剛好 1 個我方網站；market 不可標記我方
// 截圖分析：比較對象 2–5 個（名稱必填、不可重複、最多一個我方）、分析需求必填
export const MAX_SHOTS_PER_TARGET = 6;
export const isShotsProject = (p) => p?.settings?.mode === 'shots';
export function validateShots({ brief, targets }) {
  const errors = {};
  const b = String(brief || '').trim();
  if (!b) errors.brief = '請描述分析需求'; else if (b.length > 1000) errors.brief = '分析需求最多 1,000 字';
  const rows = (targets || []).filter((t) => String(t.name || '').trim() || t.isOwn);
  const seen = new Set();
  errors.targets = rows.map((t) => { const n = String(t.name || '').trim(); if (!n) return '請輸入名稱'; if (n.length > 40) return '名稱最多 40 字'; if (seen.has(n.toLowerCase())) return '名稱重複'; seen.add(n.toLowerCase()); return null; });
  if (rows.length < 2) errors.count = '請輸入至少 2 個比較對象'; else if (rows.length > 5) errors.count = '最多 5 個比較對象';
  else if (rows.filter((t) => t.isOwn).length > 1) errors.count = '只能標記一個「我方」';
  const ok = !errors.brief && !errors.count && !errors.targets.some(Boolean);
  return { ok, errors, value: { brief: b, targets: rows.map((t) => ({ name: String(t.name).trim(), isOwn: !!t.isOwn })) } };
}

export function validateProject({ name, urls, mode = 'own' }) {
  const errors = { urls: [], keyPages: [] };
  if (!String(name || '').trim()) errors.name = '請輸入專案名稱';
  else if (name.trim().length > 60) errors.name = '專案名稱最多 60 字';
  const rows = (urls || []).filter((r) => String(r.url || '').trim() || String(r.name || '').trim());
  const seen = new Map();
  const clean = rows.map((r, i) => {
    const url = normalizeUrl(r.url);
    if (!String(r.url || '').trim()) errors.urls[i] = '請輸入網址';
    else if (!url) errors.urls[i] = '網址格式不正確，例如 https://www.example.com';
    else if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(new URL(url).hostname)) errors.urls[i] = '不支援內部網路位址';
    else {
      const host = hostOf(url);
      if (seen.has(host)) errors.urls[i] = `與第 ${seen.get(host) + 1} 個網址是同一個網站`;
      else seen.set(host, i);
    }
    const kp = url ? parseKeyPages(Array.isArray(r.keyPages) ? r.keyPages.join('\n') : r.keyPages, url) : { urls: [] };
    if (kp.error) errors.keyPages[i] = kp.error;
    return { url, name: String(r.name || '').trim().slice(0, 40) || (url ? hostOf(url) : ''), isOwn: mode === 'own' && !!r.isOwn, keyPages: kp.urls || [] };
  });
  if (clean.length < MIN_SITES) errors.count = `請輸入至少 ${MIN_SITES} 個網站`;
  if (clean.length > MAX_SITES) errors.count = `最多 ${MAX_SITES} 個網站`;
  if (clean.filter((r) => r.isOwn).length > 1) errors.count = '只能標記一個「我方網站」';
  else if (mode === 'own' && clean.length >= MIN_SITES && !clean.some((r) => r.isOwn)) errors.count = '請選擇一個我方網站，或改用市場研究模式';
  const ok = !errors.name && !errors.count && !errors.urls.some(Boolean) && !errors.keyPages.some(Boolean);
  return ok ? { ok, value: { name: name.trim(), urls: clean } } : { ok, errors };
}

export function validateSettings(s) {
  const errors = {};
  if (!PAGE_LIMITS.includes(Number(s.maxPages))) errors.maxPages = '請選擇頁數上限';
  if (!DEPTH_LIMITS.includes(Number(s.maxDepth))) errors.maxDepth = '請選擇探索深度';
  if (!s.devices?.length) errors.devices = '至少選擇一種裝置';
  if (!s.focus?.some((k) => FOCUS.some((f) => f.key === k))) errors.focus = '至少選擇一個分析重點';
  const b = Number(s.budgetUsd);
  if (!Number.isFinite(b) || b < 0.5 || b > 20) errors.budgetUsd = '預算需介於 US$0.5～20';
  if (!(s.tasks || DEFAULT_SETTINGS.tasks).some((k) => TASK[k])) errors.tasks = '至少選擇一個分析任務';
  if (String(s.positioning || '').length > 150) errors.positioning = '最多 150 字';
  if (String(s.audience || '').length > 150) errors.audience = '最多 150 字';
  if (String(s.testKeyword || '').length > 30) errors.testKeyword = '最多 30 字';
  const bad = String(s.exclude || '').split('\n').map((x) => x.trim()).filter(Boolean).find((x) => !x.startsWith('/'));
  if (bad) errors.exclude = `「${bad}」需以 / 開頭`;
  return errors;
}

export const isBusy = (status) => !!PROJECT_STATUS[status]?.busy;
export const fmtUsd = (n) => `US$${Number(n || 0).toFixed(2)}`;

// 只保留目前支援的分析重點
export const cleanFocus = (focus = []) => focus.filter((k) => FOCUS.some((f) => f.key === k));

// 依據標籤用的簡短路徑：去掉查詢參數（以「?…」表示），過長的路徑截斷；完整網址放在提示文字
export function shortPath(path, max = 24) {
  const [p, q] = String(path || '/').split('?');
  let s = p;
  try { s = decodeURIComponent(p); } catch { /* 保留原字串 */ }
  if (s.length > max) s = `${s.slice(0, max - 1)}…`;
  return q ? `${s}?…` : s;
}

// 報告列印：寬表格每張最多 3 個網站，平均分組（4 → 2+2、5 → 3+2）
export function chunkSites(sites, max = 3) {
  const n = Math.max(1, Math.ceil(sites.length / max));
  const size = Math.ceil(sites.length / n);
  return Array.from({ length: n }, (_, i) => sites.slice(i * size, (i + 1) * size)).filter((x) => x.length);
}

// 功能差異預設只顯示 10 項核心功能（UX 角度：找得到 → 看得懂 → 做得到 → 有人幫 → 信得過），依此順序排列；其餘可按「顯示全部」查看
export const CORE_FEATURES = ['站內搜尋', '篩選與排序', '商品／服務詳情', '價格資訊', '線上購買／預訂', '線上付款', '會員登入／註冊', '客服電話／門市資訊', '詢問／聯絡表單', '評價／口碑'];

// 標題結尾的標點（句號、逗號等）去掉，避免畫面出現「。：」（Worker 的 flowplan.js 有同樣規則，兩邊分開部署）
export const noEndPunct = (t) => String(t || '').replace(/[。．.，,、；;：:！!？?\s]+$/u, '');

// ── 報告章節（分析結果頁、報告頁、匯出到 Notion 共用） ──
// 1 整體分析摘要、2 競品比較、3 功能差異（有領先／相近／較弱判定的新格式才獨立成章）、
// 4 優先改善建議（沒有我方網站時為「值得參考的做法」）、5 建議功能與流程（有流程規劃時）、6 市場數據與產品機會（非截圖分析且有市場洞察時）
// 沒有的章節不佔編號，後面依序遞補。results：各 Agent 結果（{ agent: { siteId | 'project': data } }）
const usable = (d) => (d && !d.insufficient ? d : null);
export const isMarketMode = (project) => project?.settings?.mode === 'market' || !(project?.sites || []).some((s) => s.isOwn ?? s.is_own);
export const hasFeatureChapter = (c) => {
  if (!c) return false;
  const names = c.keyFeatures?.items?.length ? c.keyFeatures.items.map((x) => x.feature) : CORE_FEATURES;
  const core = (c.matrix || []).some((m) => names.includes(m.feature));
  const verdicts = (c.rows || []).some((r) => r.cells && Object.values(r.cells).some((x) => x?.verdict && x.verdict !== 'unknown'));
  return core && verdicts;
};
export function reportChapters({ project, results = {} }) {
  const shots = project?.settings?.mode === 'shots';
  const list = [
    { key: 'summary', title: '整體分析摘要' },
    // 競品比較、功能差異、優先改善建議整合為一章（功能矩陣、依主題合併的改善建議、各網站詳細分析；截圖分析另有體驗面向）
    { key: 'diff', title: isMarketMode(project) ? '競品差異與值得參考的做法' : '競品差異與改善機會' },
    results.function?.project?.kind === 'flowplan' && { key: 'flowplan', title: '建議功能與流程' },
    !shots && usable(results.positioning?.project) && { key: 'positioning', title: '品牌與產品定位' },
    !shots && usable(results.market?.project) && { key: 'market', title: '市場數據與產品機會' },
  ].filter(Boolean);
  return list.map((x, i) => ({ ...x, no: i + 1, label: `${i + 1}. ${x.title}` }));
}
export const chapterLabel = (chapters, key) => chapters.find((x) => x.key === key)?.label || null;

// 資料覆蓋不足提示：有網站擷取失敗或沒有成功擷取的頁面時，在結論前明示（結論不含這些網站）
export function coverageNote(sites = []) {
  const bad = sites.filter((x) => x.status === 'failed' || x.pagesDone === 0);
  if (!bad.length) return null;
  return `資料不完整：${bad.map((x) => `${x.name} ${x.status === 'failed' ? '擷取失敗' : '沒有成功擷取的頁面'}`).join('；')}。`;
}

// AI 額度不足：Worker 把 OpenAI 429 quota／billing 錯誤寫成固定訊息（worker/src/agents/runtime.js）
export const QUOTA_RE = /額度不足|用量上限/;
const QUOTA_LABEL = { master: '結論摘要', research: '網站架構分析', function: '功能分析', rwd: '響應式分析', compare: '競品比較', positioning: '品牌與產品定位', optimize: '改善建議', market: 'AI 市場洞察', threat: '威脅分析', news: '新聞搜尋', voc: '市場口碑' };
// 每個 Agent（＋網站）只看最近一次執行；最近一次因額度不足失敗才提示（之後重跑成功就不再提示）
export function quotaFailure(p) {
  const latest = new Map();
  for (const r of p?.agentRuns || []) {
    const k = `${r.agent}|${r.siteId || ''}`; const t = r.finishedAt || r.startedAt || 0;
    if (!latest.has(k) || t >= (latest.get(k).finishedAt || latest.get(k).startedAt || 0)) latest.set(k, r);
  }
  const failed = [...latest.values()].filter((r) => QUOTA_RE.test(r.error || ''));
  const jobFailed = QUOTA_RE.test(p?.analysisJob?.error || '');
  if (!failed.length && !jobFailed) return null;
  const at = Math.max(0, ...failed.map((r) => r.finishedAt || r.startedAt || 0), p?.analysisJob?.finishedAt || 0);
  return { key: `${p.id}:${at}`, at, items: [...new Set(failed.map((r) => QUOTA_LABEL[r.agent] || r.agent))] };
}


// 報告頁「各分頁結論」：每個分頁一句結論，沿用各分頁已產生的結論（不另外呼叫 AI）
// threats：最新一期威脅（null＝沒有執行過威脅分析）
// 背景敘述（分析範圍、頁數）不是結論：略過，取下一句
const BACKGROUND = /^(本次|這次|此次)?(比較|分析|擷取)\s*\d+\s*個(網站|比較對象)|^(共|成功)?擷取\s*\d+\s*頁|^本(次|報告)(分析|比較)(了|涵蓋)/;
export const firstSentence = (t, max = 90) => {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  const parts = s.match(/[^。！？]+[。！？]?/g) || [];
  const one = (parts.find((x) => !BACKGROUND.test(x.trim())) || parts[0] || s).trim();
  if (one.length <= max) return one;
  // 太長：在分號處截斷（保留完整子句）；沒有分號才在逗號或字數處截斷
  const semi = one.lastIndexOf('；', max);
  if (semi > max * 0.4) return `${one.slice(0, semi)}。`;
  const comma = one.lastIndexOf('，', max - 1);
  return `${one.slice(0, comma > max * 0.5 ? comma : max - 1)}…`;
};
const LEVEL_TXT = { high: '高', medium: '中', low: '低' };
export function tabConclusions({ project, results = {}, threats = null }) {
  const shots = project?.settings?.mode === 'shots';
  const c = usable(results.compare?.project); const m = usable(results.master?.project);
  const mk = !shots && usable(results.market?.project); const pos = !shots && usable(results.positioning?.project);
  const plan = results.function?.project?.kind === 'flowplan' ? results.function.project : null;
  const top = threats?.length ? [...threats].sort((a, b) => (b.score || 0) - (a.score || 0))[0] : null;
  return [
    (m?.summary || c?.summary) && { key: 'results', tab: '分析結果', text: firstSentence(m?.summary || c?.summary) },
    mk?.summary && { key: 'market', tab: '市場數據', text: firstSentence(mk.summary) },
    pos?.summary && { key: 'positioning', tab: '品牌定位', text: firstSentence(pos.summary) },
    threats && { key: 'threats', tab: '威脅預警', text: top ? `優先處理**「${top.name}」**（${LEVEL_TXT[top.level] || ''}風險 ${top.score ?? ''}）；共 ${threats.length} 個威脅。` : '最近一次威脅分析沒有偵測到需要注意的威脅。' },
    plan?.summary && { key: 'function', tab: '功能流程', text: firstSentence(plan.summary) },
  ].filter(Boolean);
}
