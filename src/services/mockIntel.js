// 預覽模式：AI 市場情報（第 1、2 階段）
// - 追蹤主題 CRUD 規則同 migration 20270116100000_market_intel.sql（每人 10 個、清單去重限長、只能改自己的；管理者可改全部）
// - 指標數值為「預覽模式示範資料（非真實數值）」：以固定公式產生，畫面標示來源，正式環境由中央銀行、關務署、EIA、世界銀行、證交所同步
// - 新聞情報：管理者按「立即更新」時產生示範情報（標題前加【示範】、來源為 example.com），正式環境由 Worker 搜尋與 AI 分析
import { MOCK_INDUSTRIES } from './mockCompetitor';

const DAY = 864e5;
const INDICATORS = [
  ['fx:USD', 'fx', '美元／新台幣', 'TWD', 32.2], ['fx:JPY', 'fx', '日圓／新台幣', 'TWD', 0.215], ['fx:CNY', 'fx', '人民幣／新台幣', 'TWD', 4.45],
  ['fx:EUR', 'fx', '歐元／新台幣', 'TWD', 35.1], ['fx:KRW', 'fx', '韓元／新台幣', 'TWD', 0.0232], ['fx:HKD', 'fx', '港幣／新台幣', 'TWD', 4.13],
  ['fx:THB', 'fx', '泰銖／新台幣', 'TWD', 0.94], ['fx:SGD', 'fx', '新加坡幣／新台幣', 'TWD', 24.2],
  ['oil:Brent', 'commodity', '布蘭特原油', 'USD/桶', 74], ['oil:WTI', 'commodity', '西德州原油', 'USD/桶', 70], ['gold', 'commodity', '黃金', 'USD/盎司', 2600],
];
const COMPANIES = [['2731', '雄獅', '觀光餐旅', 3e6], ['2702', '華園', '觀光餐旅', 2.2e5], ['2618', '長榮航', '航運業', 2.1e7], ['2610', '華航', '航運業', 1.9e7], ['2330', '台積電', '半導體業', 2.6e8]];
const DEMO = '預覽模式示範資料（非真實數值）';
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
// 固定公式：同一指標同一天數值相同（緩慢趨勢＋週期波動），只供預覽畫面
const valueOf = (key, base, t) => { const h = hash(key); const d = t / DAY; return base * (1 + 0.04 * Math.sin(d / (40 + (h % 30))) + 0.015 * Math.sin(d / 7 + h) + ((h % 7) - 3) * 0.00004 * (d - 20400)); };
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const LIST = (v, max, len) => [...new Map((Array.isArray(v) ? v : []).map((x) => String(x).trim().slice(0, len)).filter(Boolean).map((x) => [x.toLowerCase(), x])).values()].slice(0, max);

// 測試用（只在預覽模式）：localStorage mock.intel.track = '1' 時記錄 API 呼叫到 window.__miCalls（驗證沒有重複請求）
const track = (name, arg) => { try { if (localStorage.getItem('mock.intel.track') === '1') (window.__miCalls ||= []).push([name, arg]); } catch { /* ignore */ } };

export function createIntelApi({ getDb, persist, me, delay, ApiError, can, userName, walletOps = null }) {
  // AI 點數（規則同 migration 20270124090000）：研究預扣 US$3、新聞收集預扣 US$0.2，完成後依費用結算，沒有費用全額退回
  const settle = (ref, usd) => { if (!walletOps) return; if (usd > 0) walletOps.settle('market_intel', ref, usd); else walletOps.release('market_intel', ref); };
  const store = () => { const db = getDb(); if (!db.intel) { db.intel = { topics: [], runs: [] }; persist(); } if (!db.intel.items) { db.intel.items = []; db.intel.collect = []; db.intel.settings = { dailySearchCap: 40, monthlyCostCap: 15, retentionDays: 180 }; } return db.intel; };
  const guard = async (perm = 'market.view') => { const u = await me(); if (!can(u, perm) && !can(u, 'market.manage')) throw new ApiError(403, '沒有「檢視市場情報」權限', { code: 'FORBIDDEN' }); return u; };
  const json = (t, u) => ({ ...structuredClone(t), mine: t.owner === u.id, ownerName: userName(t.owner) });
  const today = () => Date.parse(`${iso(Date.now())}T00:00:00Z`);
  return {
    async topics() { const u = await guard(); await delay(60); const admin = can(u, 'market.manage'); return store().topics.filter((t) => admin || t.owner === u.id || t.shared).sort((a, b) => (b.owner === u.id) - (a.owner === u.id) || b.updatedAt - a.updatedAt).map((t) => json(t, u)); },
    async saveTopic(p) {
      const u = await guard(); await delay(120); const s = store(); const name = String(p.name || '').trim();
      if (!name || name.length > 60) throw new ApiError(422, '主題名稱需要 1–60 字', { code: 'BAD_NAME' });
      let t = p.id ? s.topics.find((x) => x.id === p.id) : null;
      if (p.id && !t) throw new ApiError(404, '找不到追蹤主題');
      if (t && t.owner !== u.id && !can(u, 'market.manage')) throw new ApiError(403, '只能修改自己的追蹤主題', { code: 'FORBIDDEN' });
      if (!t) {
        if (s.topics.filter((x) => x.owner === u.id).length >= 10) throw new ApiError(422, '每人最多 10 個追蹤主題', { code: 'TOO_MANY' });
        t = { id: `mt${Math.random().toString(36).slice(2, 10)}`, owner: u.id, createdAt: Date.now() }; s.topics.push(t);
      }
      Object.assign(t, {
        name, shared: !!p.shared, frequency: ['daily', 'weekly', 'manual'].includes(p.frequency) ? p.frequency : 'daily',
        industries: LIST(p.industries, 10, 10), regions: LIST(p.regions, 8, 10).length ? LIST(p.regions, 8, 10) : ['TW'],
        brands: LIST(p.brands, 20, 40), products: LIST(p.products, 20, 40), keywords: LIST(p.keywords, 20, 40), excludes: LIST(p.excludes, 20, 40),
        sources: LIST(p.sources, 4, 10).length ? LIST(p.sources, 4, 10) : ['news', 'gov', 'finance'],
        indicators: LIST(p.indicators, 12, 30).filter((k) => INDICATORS.some((i) => i[0] === k)), companies: LIST(p.companies, 20, 6).filter((c) => /^[0-9A-Z]{4,6}$/.test(c)),
        alerts: p.alerts && typeof p.alerts === 'object' ? p.alerts : {}, projectId: p.projectId || null, active: p.active !== false, updatedAt: Date.now(),
      });
      persist(); return json(t, u);
    },
    async deleteTopic(id) {
      const u = await guard(); await delay(80); const s = store(); const t = s.topics.find((x) => x.id === id);
      if (!t) throw new ApiError(404, '找不到追蹤主題');
      if (t.owner !== u.id && !can(u, 'market.manage')) throw new ApiError(403, '只能刪除自己的追蹤主題', { code: 'FORBIDDEN' });
      s.topics = s.topics.filter((x) => x.id !== id); if (s.items) { s.items = s.items.filter((x) => x.topicId !== id); s.collect = s.collect.filter((x) => x.topicId !== id); } persist(); return { ok: true };
    },
    async indicators() {
      await guard(); await delay(60); const t = today() - DAY;
      return INDICATORS.map(([key, category, name, unit, base]) => ({ key, category, name, unit, source: DEMO, note: null, latest: Math.round(valueOf(key, base, t) * 1e4) / 1e4, latestDate: iso(t) }));
    },
    async series(keys, { from, to } = {}) {
      track('series', keys);
      await guard(); await delay(120);
      const t1 = Date.parse(`${to || iso(Date.now() - DAY)}T00:00:00Z`); const t0 = Date.parse(`${from || iso(t1 - 365 * DAY)}T00:00:00Z`);
      return (keys || []).slice(0, 20).map((key) => {
        const ind = INDICATORS.find((i) => i[0] === key); const co = key.startsWith('rev:') ? COMPANIES.find((c) => `rev:${c[0]}` === key) : null;
        const points = [];
        // 測試用（只在預覽模式）：localStorage mock.intel.lowfreq = '1' 時，黃金改為每月一點、日圓改為每旬一點（模擬世界銀行、關務署的低頻資料）
        let lowfreq = false; try { lowfreq = localStorage.getItem('mock.intel.lowfreq') === '1'; } catch { /* ignore */ }
        if (ind && lowfreq && key === 'gold') { for (let t = t0; t <= t1; t += DAY) { const d = iso(t); if (d.endsWith('-01') && t < t1 - 30 * DAY) points.push([d, Math.round(valueOf(key, ind[4], t) * 100) / 100, { src: 'wb', period: d.slice(0, 7) }]); } }
        else if (ind && lowfreq && key === 'fx:JPY') { for (let t = t0; t <= t1; t += DAY) { const d = iso(t); const dd = d.slice(8); if (['01', '11', '21'].includes(dd)) points.push([d, Math.round(valueOf(key, ind[4], t) * 1e4) / 1e4, { src: 'customs', period: `${d.slice(0, 7)}${{ '01': '上旬', 11: '中旬', 21: '下旬' }[dd]}` }]); } }
        else if (ind) { for (let t = t0; t <= t1; t += DAY) if (new Date(t).getUTCDay() % 6) points.push([iso(t), Math.round(valueOf(key, ind[4], t) * 1e4) / 1e4, null]); }
        if (co) {
          const d = new Date(t0); d.setUTCDate(1);
          for (let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); t <= t1; t = Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth() + 1, 1)) {
            const v = Math.round(valueOf(key, co[3], t)); const ly = Math.round(valueOf(key, co[3], t - 365 * DAY)); const pv = Math.round(valueOf(key, co[3], t - 30 * DAY));
            points.push([iso(t), v, { name: co[1], industry: co[2], mom: Math.round(((v - pv) / pv) * 1e4) / 100, yoy: Math.round(((v - ly) / ly) * 1e4) / 100 }]);
          }
        }
        if (co && lowfreq) points.splice(0, points.length - 1); // 測試：月營收只有最新一期（同正式環境剛上線時）
        return { key, source: DEMO, points };
      });
    },
    async companies(q, codes) {
      await guard(); await delay(60); const s = String(q || '').trim();
      return COMPANIES.filter(([code, name]) => (!codes || codes.includes(code)) && (!s || code.startsWith(s) || name.includes(s))).map(([code, name, industry]) => ({ code, name, industry, month: iso(today() - 40 * DAY).slice(0, 7) }));
    },
    async industryOptions() { await guard(); await delay(40); return MOCK_INDUSTRIES.map(([code, name]) => ({ code, name, level: code.includes('-') ? 'group' : 'mid', hasConsumption: true })); },
    async syncStatus() {
      const u = await guard(); await delay(40);
      return { canManage: can(u, 'market.manage'), sources: [{ key: 'fx_commodity', name: '匯率、原油、黃金' }, { key: 'twse_revenue', name: '上市公司每月營業收入' }], runs: store().runs.slice(-10).reverse(), preview: true };
    },
    async wake() { const s = store(); s.wakes = (s.wakes || 0) + 1; persist(); return { started: false, preview: true }; }, // 預覽：只記錄次數（測試用）
    async requestSync() {
      await guard('market.manage'); await delay(80); const s = store();
      s.runs.push({ dataset: 'fx_commodity', status: 'done', rows: 0, createdAt: Date.now(), finishedAt: Date.now(), warning: '預覽模式不連線外部資料來源' }); persist();
      return { queued: ['fx_commodity', 'twse_revenue'], preview: true };
    },
    // ── 第 2 階段：新聞情報 ──
    async items(topicId, { days = 30, region = null, importance = null, category = null, hidden = false } = {}) {
      track('items', { days, region, importance, category });
      const u = await guard(); await delay(80); topicOf(u, topicId); const since = iso(Date.now() - days * DAY);
      return store().items.filter((i) => i.topicId === topicId && !!i.hidden === (hidden && can(u, 'market.manage')) && i.lastSeen >= since && (!region || i.region === region) && (!importance || i.importance === importance) && (!category || i.category === category))
        .sort((a, b) => ({ high: 0, medium: 1, low: 2 })[a.importance] - ({ high: 0, medium: 1, low: 2 })[b.importance] || b.lastSeen.localeCompare(a.lastSeen)).map((i) => structuredClone(i));
    },
    async trends(topicId, weeks = 26) {
      const u = await guard(); await delay(80); topicOf(u, topicId);
      const monday = (t) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); };
      const from = iso(monday(Date.now()) - (weeks - 1) * 7 * DAY); const agg = new Map();
      for (const i of store().items.filter((x) => x.topicId === topicId && !x.hidden && x.firstSeen >= from)) {
        const k = `${iso(monday(Date.parse(i.firstSeen)))}|${i.category}`; const g = agg.get(k) || { week: k.split('|')[0], category: i.category, items: 0, high: 0 }; g.items++; if (i.importance === 'high') g.high++; agg.set(k, g);
      }
      const runs = store().collect.filter((r) => r.topicId === topicId && r.status === 'done');
      return { from, firstRunAt: runs.length ? Math.min(...runs.map((r) => r.historyFrom || r.finishedAt)) : null, runs: runs.length, weeks: [...agg.values()] };
    },
    async collectStatus(topicId) {
      const u = await guard(); await delay(60); topicOf(u, topicId); const s = store(); const today = iso(Date.now());
      const mine = s.collect.filter((r) => r.topicId === topicId);
      return { canManage: can(u, 'market.manage'), pending: false, preview: true, runs: mine.slice(-10).reverse(),
        usage: { ...s.settings, searchesToday: s.collect.filter((r) => iso(r.createdAt) === today).reduce((n, r) => n + r.searches, 0), costMonth: 0 } };
    },
    async requestCollect(topicId) {
      const u = await guard('market.manage'); await delay(300); const t = topicOf(u, topicId); const s = store();
      const runId = `mr${Date.now()}`; walletOps?.hold(u.id, 'market_intel', runId, 0.2);
      const fresh = demoItems(t, s.items.some((i) => i.topicId === topicId));
      s.items.push(...fresh);
      // 示範綜合分析（預覽模式：引用這次的示範情報，非 AI 產出）
      const ref = (i) => ({ id: i.id, title: i.title });
      const mine = s.items.filter((i) => i.topicId === topicId);
      if (mine.length >= 3) {
        t.digest = { summary: '【示範】競品密集推出促銷，價格競爭升溫；需求面訊號仍以單一來源為主。', model: 'gpt-6.1-terra', costUsd: 0.01, at: new Date().toISOString(), items: mine.length, cited: 3,
          themes: [{ title: '【示範】促銷集中出現', stance: 'mixed', reason: '多則情報顯示競品同期推出優惠，可能帶動比價行為。', refs: mine.slice(0, 2).map(ref), pending: false },
            { title: '【示範】需求訊號待確認', stance: 'opportunity', reason: '需求相關消息多為單一來源，需以自家訂單驗證。', refs: mine.slice(2, 3).map(ref), pending: true }],
          affected: [{ text: '【示範】價格敏感客群', refs: mine.slice(0, 1).map(ref), pending: false }],
          shortTerm: [{ text: '【示範】限時優惠檔期', refs: mine.slice(0, 1).map(ref), pending: false }],
          watch: [{ text: '【示範】促銷是否常態化', refs: mine.slice(1, 2).map(ref), pending: false }],
          actions: [{ text: '【示範】比較自家與競品同檔期價格', refs: mine.slice(0, 2).map(ref), pending: false }] };
        t.digestAt = Date.now();
      }
      s.collect.push({ id: runId, topicId, status: 'done', trigger: 'manual', requestedBy: u.id, model: 'gpt-6.1-terra', costUsd: 0.05, searches: 6, found: fresh.length * 2, newArticles: fresh.length * 2, analyzed: fresh.length * 2, itemsNew: fresh.length, itemsUpdated: 0,
        note: '預覽模式：示範情報（非真實新聞）', createdAt: Date.now(), finishedAt: Date.now(), historyFrom: Date.now() - 20 * 7 * DAY });
      settle(runId, 0.05); persist(); return { id: 'preview', preview: true };
    },
    async wakeCollect() { return null; },
    // 第 4 階段：AI 深度研究（預覽模式：送出約 3 秒後產生示範報告，不連線 Gemini）
    research: {
      async list(topicId) {
        const u = await guard(); await delay(60); topicOf(u, topicId); const r = researchStore();
        for (const x of r.items) if (['queued', 'running'].includes(x.status) && Date.now() - x.createdAt > 3000 && !x.cancelRequested) { Object.assign(x, demoResearch(x)); settle(x.id, x.costUsd); }
        persist();
        return { items: r.items.filter((x) => x.topicId === topicId).sort((a, b) => b.createdAt - a.createdAt).map(({ report, sources, ...x }) => ({ ...x, sourceCount: (sources || []).length, mine: x.requestedById === u.id })),
          usage: researchUsage(), canManage: can(u, 'market.manage') };
      },
      async get(id) {
        const u = await guard(); await delay(60); const x = researchStore().items.find((i) => i.id === id);
        if (!x) throw new ApiError(404, '找不到研究'); topicOf(u, x.topicId); return { ...x, mine: x.requestedById === u.id };
      },
      async request(topicId, question) {
        const u = await guard('market.manage'); await delay(120); const t = topicOf(u, topicId); const q = String(question || '').trim();
        if (q.length < 10 || q.length > 1000) throw new ApiError(422, '研究問題需為 10–1000 個字', { code: 'VALIDATION' });
        const us = researchUsage();
        if (us.pending >= 2) throw new ApiError(409, '已有 2 件研究在進行中，請等完成後再送出', { code: 'PENDING' });
        if (us.monthCostUsd + (us.pending + 1) * 3 > us.monthlyCapUsd) throw new ApiError(422, `本月研究費用已接近上限（已用約 US$${us.monthCostUsd.toFixed(2)}／上限 US$${us.monthlyCapUsd}），請調整上限或下個月再試`, { code: 'OVER_CAP' });
        const rid = `rs${Date.now().toString(36)}`;
        walletOps?.hold(u.id, 'market_intel', rid, 3);
        const x = { id: rid, topicId: t.id, question: q, status: 'queued', agent: 'deep-research-preview-04-2026', cancelRequested: false, costUsd: null, error: null,
          requestedBy: userName(u.id), requestedById: u.id, createdAt: Date.now(), startedAt: null, finishedAt: null, report: null, sources: [], usage: null };
        researchStore().items.push(x); persist(); return { id: x.id };
      },
      async cancel(id) {
        await guard('market.manage'); await delay(60); const x = researchStore().items.find((i) => i.id === id);
        if (!x) throw new ApiError(404, '找不到研究');
        if (!['queued', 'running'].includes(x.status)) throw new ApiError(409, '這份研究已結束');
        Object.assign(x, { status: 'cancelled', cancelRequested: true, finishedAt: Date.now(), costUsd: 0 }); settle(x.id, 0); persist(); return { ok: true };
      },
      async remove(id) {
        await guard('market.manage'); await delay(60); const r = researchStore(); const x = r.items.find((i) => i.id === id);
        if (!x) throw new ApiError(404, '找不到研究');
        if (['queued', 'running'].includes(x.status)) throw new ApiError(409, '研究進行中，請先取消');
        r.items = r.items.filter((i) => i.id !== id); persist(); return { ok: true };
      },
      async saveCap(cap) {
        await guard('market.manage'); await delay(60);
        if (!(cap >= 0 && cap <= 500)) throw new ApiError(422, '每月上限需介於 US$0–500');
        researchStore().cap = cap; persist(); return researchUsage();
      },
      wake: async () => null,
    },
    async hideItem(id, hidden = true) { await guard('market.manage'); await delay(60); const i = store().items.find((x) => x.id === id); if (!i) throw new ApiError(404, '找不到情報'); i.hidden = !!hidden; persist(); return { ok: true }; },
    async saveSettings(v) {
      await guard('market.manage'); await delay(80); const s = store();
      const n = { dailySearchCap: Number(v.dailySearchCap), monthlyCostCap: Number(v.monthlyCostCap), retentionDays: Number(v.retentionDays) };
      if (!(n.dailySearchCap >= 0 && n.dailySearchCap <= 1000) || !(n.monthlyCostCap >= 0 && n.monthlyCostCap <= 1000) || !(n.retentionDays >= 30 && n.retentionDays <= 1095)) throw new ApiError(422, '上限需介於：每日搜尋 0–1000 次、每月費用 US$0–1000、保留 30–1095 天', { code: 'BAD_SETTINGS' });
      Object.assign(s.settings, n); persist(); return { ...s.settings, searchesToday: 0, costMonth: 0 };
    },
  };
  function researchStore() { const s = store(); if (!s.research) s.research = { items: [], cap: 20 }; return s.research; }
  function researchUsage() {
    const r = researchStore(); const m = new Date(); const from = new Date(m.getFullYear(), m.getMonth(), 1).getTime();
    return { monthCostUsd: r.items.filter((x) => x.finishedAt && x.finishedAt >= from).reduce((a, x) => a + (x.costUsd || 0), 0), pending: r.items.filter((x) => ['queued', 'running'].includes(x.status)).length, reservePerTask: 3, monthlyCapUsd: r.cap };
  }
  function topicOf(u, id) { const t = store().topics.find((x) => x.id === id); if (!t || !(t.owner === u.id || t.shared || can(u, 'market.manage'))) throw new ApiError(404, '找不到追蹤主題', { code: 'NOT_FOUND' }); return t; }
}

// 示範情報：第一次產生 20 週的歷史（讓趨勢分頁可預覽），之後每次 2 則新的
const DEMO_VARIANTS = ['早鳥優惠', '會員回饋', '聯名方案', '限時折扣', '新會員禮', '團購方案', '分期零利率'];
const DEMO_TEMPLATES = [
  ['competitor', '{t} 推出{v}搶市', '{t} 宣布推出{v}。', 'high', 'risk', 2],
  ['price', '{t} 調整部分商品價格', '{t} 公告自下月起調整部分商品售價。', 'medium', 'risk', 1],
  ['demand', '{t} 相關搜尋與詢問增加', '多家媒體報導 {t} 相關詢問增加。', 'medium', 'opportunity', 2],
  ['policy', '主管機關公布 {t} 相關新規', '主管機關公布與 {t} 有關的管理規定草案。', 'high', 'mixed', 1],
  ['product', '{t} 新品上市', '{t} 推出新產品線。', 'low', 'neutral', 1],
  ['macro', '匯率變動影響 {t} 成本', '報導指出匯率變動影響 {t} 進口成本。', 'medium', 'risk', 3],
];
function demoItems(t, hasHistory) {
  const terms = [...t.brands, ...t.products, ...t.keywords]; const term = terms[0] || t.name;
  const now = Date.now(); const out = [];
  const add = (k, ageDays) => {
    const [category, title0, fact0, level, stance, domains] = DEMO_TEMPLATES[k % DEMO_TEMPLATES.length]; const v = DEMO_VARIANTS[Math.floor(k / DEMO_TEMPLATES.length) % DEMO_VARIANTS.length];
    const title = title0.replace('{v}', v); const fact = fact0.replace('{v}', v); const date = iso(now - ageDays * DAY); const name = terms[k % Math.max(1, terms.length)] || term;
    const importance = domains >= 2 ? level : level === 'high' ? 'medium' : level === 'medium' ? 'low' : 'low';
    out.push({ id: `mi${Math.random().toString(36).slice(2, 10)}`, topicId: t.id, title: `【示範】${title.replace('{t}', name)}`, category, region: t.regions[k % t.regions.length] || 'TW',
      fact: fact.replace('{t}', name), why: `與「${t.name}」的${['價格', '需求', '競爭'][k % 3]}直接相關。`, impact: '可能影響比價顧客的選擇。', opportunity: stance === 'opportunity' || stance === 'mixed' ? '可搶先推出對應方案。' : '',
      risk: stance === 'risk' || stance === 'mixed' ? '顧客可能轉向其他業者。' : '', action: '檢視自家方案與價格並評估是否跟進。', gap: domains < 2 ? '目前只有單一來源報導' : '', importance, aiImpact: level, stance, domains,
      confirmed: domains >= 2, firstSeen: date, lastSeen: date, hidden: false, model: 'preview', updatedAt: now,
      sources: Array.from({ length: domains }, (_, j) => ({ title: `示範報導 ${j + 1}：${title.replace('{t}', name)}`, url: `https://example.com/demo/${k}-${j}`, domain: 'example.com', date })) });
  };
  if (!hasHistory) { for (let w = 0; w < 20; w++) for (let n = 0; n < (w < 4 ? 3 : 1); n++) add(w * 3 + n, w * 7 + n * 2 + 1); } else { add(Math.floor(now / 1e3) % 6, 0); add((Math.floor(now / 1e3) + 1) % 6, 0); }
  return out;
}

// 示範研究報告（預覽模式，非真實研究）
function demoResearch(x) {
  const report = `> 預覽模式示範報告：內容為固定範本，不是真實研究結果。

## 摘要
- 研究問題：${x.question}
- 正式環境會由 Gemini Deep Research 交叉查證多個來源後產生報告，約需 5–20 分鐘。
- 每個事實與數字都會附上出處連結。

## 主要發現
1. **需求面**：示範內容，正式環境會引用政府統計與主要媒體。
2. **競爭面**：示範內容，正式環境會比較主要業者的產品與價格。

## 關鍵數據
| 項目 | 數值 | 來源 |
|---|---|---|
| 示範指標 A | 123 | [示範來源](https://example.com/a) |
| 示範指標 B | 45.6% | [示範來源](https://example.com/b) |

## 機會與風險
- 機會：示範內容。
- 風險：示範內容。

## 建議行動
1. 示範建議一。
2. 示範建議二。

## 資料限制
- 預覽模式不連線 Gemini，內容不代表真實市場情況。`;
  return { status: 'done', startedAt: x.createdAt + 500, finishedAt: Date.now(), report, sources: [{ title: '示範來源', url: 'https://example.com/a' }, { title: '示範來源', url: 'https://example.com/b' }], costUsd: 1.2,
    usage: { total_input_tokens: 120000, total_cached_tokens: 12000, total_output_tokens: 9000, total_thought_tokens: 11000, total_tool_use_tokens: 40000, metrics: { searches: 12, cacheRate: 10, durationSec: 420, promptVersion: 2 } } };
}
