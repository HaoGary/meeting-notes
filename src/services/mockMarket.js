// 預覽模式的市場數據（示範資料，非真實統計）：介面與正式版 RPC（mk_overview／mk_trend／mk_by_city／mk_seasonality／mk_sync_status）相同。
// 依產業代碼產生固定的月資料（2023-01～2026-10，6 個縣市），計算方式與資料庫 RPC 一致，方便預覽畫面與測試。
const CITIES = [['A', '臺北市', 30], ['F', '新北市', 22], ['B', '臺中市', 16], ['E', '高雄市', 13], ['D', '臺南市', 9], ['H', '桃園市', 10]];
const FIRST = '2023-01';
const LATEST = '2026-10';
// 各產業的規模（每月全國金額，元）與季節型態（12 個月的倍數）
const PROFILE = {
  '79': { base: 9e7, season: [0.85, 0.75, 1.7, 0.85, 0.75, 1.05, 0.75, 0.73, 0.9, 0.97, 1.05, 1.6], growth: 0.04, avg: 6900 },
  '56': { base: 4e10, season: [0.95, 0.9, 0.95, 0.97, 1.02, 1.03, 1.1, 1.12, 1.0, 1.0, 0.96, 1.0], growth: 0.12, avg: 320 },
  '55': { base: 6e9, season: [1.1, 1.2, 0.9, 0.9, 0.85, 0.95, 1.2, 1.25, 0.85, 1.0, 0.9, 0.9], growth: 0.06, avg: 3600 },
};
const DEFAULT_PROFILE = { base: 2e9, season: Array(12).fill(1), growth: 0.03, avg: 800 };
const SOURCES = [
  { key: 'consumption', name: '消費通路發票統計', agency: '財政部財政資訊中心', url: 'https://www.einvoice.nat.gov.tw/portal/ods/ODS318E/einvoice_open_data', definition: '電子發票開立金額與張數加總；平均每張金額 = 金額 ÷ 張數。只涵蓋開立電子發票的交易，未開立發票（如代收轉付收據）不在統計內，不等於產業營業額。', updateFreq: '每月', notes: null, lastSyncedAt: null },
  { key: 'business_counts', name: '全國營業(稅籍)登記資料集', agency: '財政部財政資訊中心', url: 'https://data.gov.tw/dataset/9400', definition: '依營業中的稅籍登記資料，以主行業代號與營業地址縣市彙總家數。', updateFreq: '每日（系統每月取一次快照）', notes: null, lastSyncedAt: null },
];

const ym = (y, m) => `${y}-${String(m).padStart(2, '0')}`;
const addMonths = (s, n) => { const [y, m] = s.split('-').map(Number); const t = y * 12 + (m - 1) + n; return ym(Math.floor(t / 12), (t % 12) + 1); };
const monthsBetween = (a, b) => { const [y1, m1] = a.split('-').map(Number); const [y2, m2] = b.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1) + 1; };
const toYm = (d) => (d ? String(d).slice(0, 7) : null);
const r4 = (x) => Math.round(x * 1e4) / 1e4;
const norm = (c) => (/^4[78]/.test(c) ? '47-48' : /^4[56]/.test(c) ? '45-46' : c.length > 2 && !c.includes('-') ? c.slice(0, 2) : c);

// 每個產業 × 月 × 縣市 → { amount, invoices }（固定公式，同一輸入結果相同）
function rows(codes) {
  const out = [];
  for (const code of codes) {
    const p = PROFILE[code] || DEFAULT_PROFILE;
    for (let s = FIRST; s <= LATEST; s = addMonths(s, 1)) {
      const [y, m] = s.split('-').map(Number);
      const t = (y - 2023) + (m - 1) / 12;
      const wiggle = 1 + 0.03 * Math.sin((y * 12 + m) * 1.7 + code.length);
      const total = p.base * p.season[m - 1] * (1 + p.growth) ** t * wiggle;
      for (const [cc, name, w] of CITIES) {
        const amount = Math.round(total * w / 100 * (1 + 0.04 * Math.cos(w + y + m)));
        out.push({ month: s, city: name, cityCode: cc, code, amount, invoices: Math.max(1, Math.round(amount / (p.avg * (1 + 0.05 * Math.sin(w))))) });
      }
    }
  }
  return out;
}
const sum = (list, k) => list.reduce((n, x) => n + x[k], 0);
const byMonth = (list) => { const m = new Map(); for (const x of list) { const o = m.get(x.month) || { amount: 0, invoices: 0 }; o.amount += x.amount; o.invoices += x.invoices; m.set(x.month, o); } return m; };

export function createMarketApi({ guard, delay }) {
  const args = (industries, from, to) => {
    const codes = [...new Set((industries || []).map(norm))];
    if (!codes.length) throw Object.assign(new Error('請選擇產業'), { status: 400 });
    const t = toYm(to) || LATEST;
    const f = toYm(from) || addMonths(t, -11);
    return { codes, f: f < FIRST ? f : f, t, months: monthsBetween(f, t) };
  };
  const period = (a) => ({ from: a.f, to: a.t, months: a.months });
  return {
    demo: true,
    async overview(industries, { from, to } = {}) {
      await guard(); await delay(120);
      const a = args(industries, from, to); const all = rows(a.codes);
      const cur = all.filter((x) => x.month >= a.f && x.month <= a.t);
      const ly = all.filter((x) => x.month >= addMonths(a.f, -12) && x.month <= addMonths(a.t, -12));
      const nCur = new Set(cur.map((x) => x.month)).size; const nLy = new Set(ly.map((x) => x.month)).size;
      const bm = byMonth(all); const amt = (s) => bm.get(s)?.amount ?? null;
      const series = [...byMonth(cur)].sort((x, y) => y[1].amount - x[1].amount || x[0].localeCompare(y[0]));
      const cities = new Map(); for (const x of cur) cities.set(x.city, (cities.get(x.city) || 0) + x.amount);
      const top = [...cities].sort((x, y) => y[1] - x[1])[0];
      const total = sum(cur, 'amount'); const inv = sum(cur, 'invoices');
      const biz = { '79': 4338, '56': 182932, '55': 14210 };
      const bcount = a.codes.reduce((n, c) => n + (biz[c] || 0), 0);
      return {
        industries: a.codes, hasData: nCur > 0, demo: true, period: { ...period(a), monthsWithData: nCur }, latestMonth: LATEST,
        amount: total, invoices: inv, avgPerInvoice: inv ? Math.round(total / inv * 10) / 10 : null, carrierShare: 0.42,
        mom: amt(addMonths(a.t, -1)) && amt(a.t) != null ? r4((amt(a.t) - amt(addMonths(a.t, -1))) / amt(addMonths(a.t, -1))) : null,
        yoyMonth: amt(addMonths(a.t, -12)) && amt(a.t) != null ? r4((amt(a.t) - amt(addMonths(a.t, -12))) / amt(addMonths(a.t, -12))) : null,
        yoyPeriod: nCur === a.months && nLy === a.months ? r4((total - sum(ly, 'amount')) / sum(ly, 'amount')) : null,
        peakMonth: series.length ? { month: series[0][0], amount: series[0][1].amount } : null,
        lowMonth: series.length ? { month: series.at(-1)[0], amount: series.at(-1)[1].amount } : null,
        topCity: top ? { city: top[0], amount: top[1], share: r4(top[1] / total) } : null,
        businesses: bcount ? { count: bcount, statDate: '2026-12-12' } : null,
        sources: SOURCES,
      };
    },
    async trend(industries, { from, to } = {}) {
      await guard(); await delay(100);
      const a = args(industries, from, to); const bm = byMonth(rows(a.codes));
      const out = [];
      for (let s = a.f; s <= a.t; s = addMonths(s, 1)) {
        const c = bm.get(s); if (!c) continue;
        const p = bm.get(addMonths(s, -1)); const l = bm.get(addMonths(s, -12));
        out.push({ month: s, amount: c.amount, invoices: c.invoices, avgPerInvoice: Math.round(c.amount / c.invoices * 10) / 10, amountLastYear: l?.amount ?? null,
          mom: p ? r4((c.amount - p.amount) / p.amount) : null, yoy: l ? r4((c.amount - l.amount) / l.amount) : null });
      }
      return { industries: a.codes, period: period(a), latestMonth: LATEST, rows: out, sources: SOURCES.slice(0, 1) };
    },
    async byCity(industries, { from, to } = {}) {
      await guard(); await delay(100);
      const a = args(industries, from, to); const all = rows(a.codes);
      const agg = (f, t) => { const m = new Map(); for (const x of all.filter((r) => r.month >= f && r.month <= t)) { const o = m.get(x.cityCode) || { city: x.city, amount: 0, invoices: 0, months: new Set() }; o.amount += x.amount; o.invoices += x.invoices; o.months.add(x.month); m.set(x.cityCode, o); } return m; };
      const cur = agg(a.f, a.t); const ly = agg(addMonths(a.f, -12), addMonths(a.t, -12));
      const total = [...cur.values()].reduce((n, x) => n + x.amount, 0);
      const list = [...cur].sort((x, y) => y[1].amount - x[1].amount).map(([cc, x], i) => {
        const l = ly.get(cc);
        return { rank: i + 1, cityCode: cc, city: x.city, amount: x.amount, invoices: x.invoices, avgPerInvoice: Math.round(x.amount / x.invoices * 10) / 10, share: r4(x.amount / total),
          yoy: x.months.size === a.months && l?.months.size === a.months ? r4((x.amount - l.amount) / l.amount) : null };
      });
      return { industries: a.codes, period: period(a), location: 'merchant', rows: list, sources: SOURCES.slice(0, 1) };
    },
    async seasonality(industries) {
      await guard(); await delay(100);
      const a = args(industries); const bm = byMonth(rows(a.codes));
      const cells = [...bm].map(([s, v]) => ({ year: Number(s.slice(0, 4)), month: Number(s.slice(5)), amount: v.amount, invoices: v.invoices }));
      const years = [...new Set(cells.map((c) => c.year))].filter((y) => cells.filter((c) => c.year === y).length === 12);
      const full = cells.filter((c) => years.includes(c.year));
      const mean = full.length ? sum(full, 'amount') / full.length : 0;
      const index = years.length ? Array.from({ length: 12 }, (_, i) => { const v = full.filter((c) => c.month === i + 1); const avg = sum(v, 'amount') / v.length; return { month: i + 1, avgAmount: Math.round(avg), index: Math.round(avg / mean * 1000) / 1000 }; }) : [];
      return { industries: a.codes, latestMonth: LATEST, cells, completeYears: years, index, sources: SOURCES.slice(0, 1) };
    },
    async newEntrants(industries) {
      await guard(); await delay(80);
      const a = args(industries);
      if (!a.codes.length) return { industries: a.codes, hasData: false };
      // 示範：近 24 個月每月新設家數（固定數列，非真實統計）
      const to = '2026-11'; const months = Array.from({ length: 24 }, (_, i) => addMonths(to, i - 23));
      const monthly = months.map((m, i) => ({ month: m, businesses: [18, 22, 15, 20, 24, 19, 17, 21, 23, 16, 20, 25, 21, 26, 19, 24, 28, 22, 20, 27, 30, 23, 25, 31][i] }));
      const recent = monthly.slice(12).reduce((n, x) => n + x.businesses, 0); const previous = monthly.slice(0, 12).reduce((n, x) => n + x.businesses, 0);
      const base = { recent: 41000, previous: 40000, ratio: 1.025 };
      return { industries: a.codes, hasData: true, statDate: '2026-12-12', demo: true,
        period: { recentFrom: months[12], recentTo: to, previousFrom: months[0], previousTo: months[11] },
        recent, previous, ratio: r4(recent / previous), baseline: base, index: r4(recent / previous / base.ratio),
        topCities: [{ city: '臺北市', recent: 96 }, { city: '新北市', recent: 58 }, { city: '臺中市', recent: 41 }], monthly };
    },
    async population(county, ageFrom = 0, ageTo = null) {
      await guard(); await delay(80);
      // 示範：縣市人口（萬人）與年齡比例（非真實統計）
      const C = [['新北市', 400], ['臺中市', 285], ['高雄市', 272], ['臺北市', 248], ['桃園市', 233], ['臺南市', 185], ['彰化縣', 122], ['屏東縣', 79], ['雲林縣', 66], ['新竹縣', 59], ['苗栗縣', 53], ['嘉義縣', 48], ['南投縣', 48], ['宜蘭縣', 45], ['新竹市', 45], ['基隆市', 36], ['花蓮縣', 32], ['嘉義市', 26], ['臺東縣', 21], ['金門縣', 14], ['澎湖縣', 11], ['連江縣', 1]];
      const W = [3.2, 3.8, 4.2, 4.8, 5.6, 6.6, 7.2, 7.6, 8.2, 8.0, 7.6, 7.2, 7.0, 6.2, 4.8, 3.4, 2.2, 1.2, 0.5, 0.2, 0.05]; const sumW = W.reduce((a, b) => a + b, 0);
      const from = Math.floor(Math.min(100, ageFrom || 0) / 5) * 5; const to = ageTo == null || ageTo >= 100 ? 100 : Math.max(from, Math.floor(ageTo / 5) * 5);
      const tilt = (i) => 1 + (i % 5) * 0.01;
      const bandsOf = (n, i) => W.map((w, b) => { const v = Math.round((n * 1e4 * w) / sumW); return { band: b * 5, male: Math.round(v * 0.49 * tilt(i)), female: Math.round(v * 0.51) }; });
      const rows = C.map(([c, n], i) => { const bs = bandsOf(n, i); const total = bs.reduce((x, b) => x + b.male + b.female, 0); const target = bs.filter((b) => b.band >= from && b.band <= to).reduce((x, b) => x + b.male + b.female, 0); return { county: c, total, target, bs, yoy: r4(((i % 7) - 3) / 100 + (from >= 60 ? 0.035 : 0)) }; });
      if (county && !rows.some((r) => r.county === county)) throw Object.assign(new Error('找不到這個縣市'), { status: 400 });
      const nat = rows.reduce((x, r) => x + r.target, 0);
      const sel = county ? rows.filter((r) => r.county === county) : rows;
      const bands = W.map((_, b) => ({ band: b * 5, male: sel.reduce((x, r) => x + r.bs[b].male, 0), female: sel.reduce((x, r) => x + r.bs[b].female, 0) }));
      const target = sel.reduce((x, r) => x + r.target, 0);
      return { hasData: true, demo: true, statMonth: '2026-11', prevMonth: '2025-11', county: county || null, ageFrom: from, ageTo: to >= 100 ? null : to + 4,
        totals: { total: sel.reduce((x, r) => x + r.total, 0), target, targetPrev: Math.round(target / (1 + (from >= 60 ? 0.035 : 0.002))) },
        counties: rows.sort((a, b) => b.target - a.target).map((r) => ({ county: r.county, total: r.total, target: r.target, share: r4(r.target / r.total), ofNation: r4(r.target / nat), yoy: r.yoy })),
        bands, source: { name: '村里戶數、單一年齡人口', agency: '內政部戶政司', url: 'https://data.gov.tw/dataset/32973', note: '示範資料' } };
    },
    async status() {
      await guard(); await delay(60);
      return { sources: SOURCES, coverage: { consumption: { from: FIRST, to: LATEST, rows: null }, businessCounts: { statDate: '2026-12-12', snapshots: 1 } }, canManage: false, runs: [], demo: true };
    },
  };
}
