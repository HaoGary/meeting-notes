// 預覽模式：AI 市場情報中心（第 1 階段）
// - 追蹤主題 CRUD 規則同 migration 20270116100000_market_intel.sql（每人 10 個、清單去重限長、只能改自己的；管理者可改全部）
// - 指標數值為「預覽模式示範資料（非真實數值）」：以固定公式產生，畫面標示來源，正式環境由 FinMind／TWSE 同步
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

export function createIntelApi({ getDb, persist, me, delay, ApiError, can, userName }) {
  const store = () => { const db = getDb(); if (!db.intel) { db.intel = { topics: [], runs: [] }; persist(); } return db.intel; };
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
      s.topics = s.topics.filter((x) => x.id !== id); persist(); return { ok: true };
    },
    async indicators() {
      await guard(); await delay(60); const t = today() - DAY;
      return INDICATORS.map(([key, category, name, unit, base]) => ({ key, category, name, unit, source: DEMO, note: null, latest: Math.round(valueOf(key, base, t) * 1e4) / 1e4, latestDate: iso(t) }));
    },
    async series(keys, { from, to } = {}) {
      await guard(); await delay(120);
      const t1 = Date.parse(`${to || iso(Date.now() - DAY)}T00:00:00Z`); const t0 = Date.parse(`${from || iso(t1 - 365 * DAY)}T00:00:00Z`);
      return (keys || []).slice(0, 20).map((key) => {
        const ind = INDICATORS.find((i) => i[0] === key); const co = key.startsWith('rev:') ? COMPANIES.find((c) => `rev:${c[0]}` === key) : null;
        const points = [];
        if (ind) { for (let t = t0; t <= t1; t += DAY) if (new Date(t).getUTCDay() % 6) points.push([iso(t), Math.round(valueOf(key, ind[4], t) * 1e4) / 1e4, null]); }
        if (co) {
          const d = new Date(t0); d.setUTCDate(1);
          for (let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); t <= t1; t = Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth() + 1, 1)) {
            const v = Math.round(valueOf(key, co[3], t)); const ly = Math.round(valueOf(key, co[3], t - 365 * DAY)); const pv = Math.round(valueOf(key, co[3], t - 30 * DAY));
            points.push([iso(t), v, { name: co[1], industry: co[2], mom: Math.round(((v - pv) / pv) * 1e4) / 100, yoy: Math.round(((v - ly) / ly) * 1e4) / 100 }]);
          }
        }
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
    async requestSync() {
      await guard('market.manage'); await delay(80); const s = store();
      s.runs.push({ dataset: 'fx_commodity', status: 'done', rows: 0, createdAt: Date.now(), finishedAt: Date.now(), warning: '預覽模式不連線 FinMind／TWSE' }); persist();
      return { queued: ['fx_commodity', 'twse_revenue'], preview: true };
    },
  };
}
