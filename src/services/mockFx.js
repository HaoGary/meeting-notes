// 匯率資訊（預覽模式）：規則同 migration 20270126090000 與 Edge Function fx-rates
// - 示範數值以固定公式產生（非真實牌告），畫面標示預覽；週末不產生資料（與臺灣銀行相同）
// - 所有登入者可讀；手動更新需要「管理市場情報」，60 秒內只同步一次
const DAY = 864e5;
const BASE = { USD: [32.5, 0.03], HKD: [4.16, 0.02], GBP: [43.2, 0.05], AUD: [21.5, 0.04], CAD: [23.6, 0.04], SGD: [24.9, 0.03], CHF: [39.8, 0.04], JPY: [0.212, 0.03],
  ZAR: [1.78, 0.08], SEK: [3.05, 0.05], NZD: [19.2, 0.05], THB: [0.98, 0.06], PHP: [0.57, 0.1], IDR: [0.00205, 0.1], EUR: [37.1, 0.04], KRW: [0.0236, 0.08], VND: [0.00131, 0.1], MYR: [7.3, 0.08], CNY: [4.55, 0.02] };
const NO_SPOT = new Set(['PHP', 'IDR', 'KRW', 'VND', 'MYR']);
const tpe = (t) => new Date(t + 8 * 3600e3).toISOString().slice(0, 10);
const r = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
function quote(code, t) {
  const [b, s] = BASE[code]; const day = Math.floor(t / DAY);
  const mid = b * (1 + 0.01 * Math.sin(day / 9 + code.charCodeAt(0)) + 0.004 * Math.sin(day / 2.3 + code.charCodeAt(1)));
  const d = mid < 1 ? 5 : mid < 10 ? 4 : 3;
  return { cb: r(mid * (1 - s), d), cs: r(mid * (1 + s), d), sb: NO_SPOT.has(code) ? null : r(mid * 0.998, d), ss: NO_SPOT.has(code) ? null : r(mid * 1.002, d), at: null };
}
const businessDays = (from, to) => { const out = []; for (let t = from; t <= to; t += DAY) { const w = new Date(t + 8 * 3600e3).getUTCDay(); if (w !== 0 && w !== 6) out.push(t); } return out; };

export function createFxApi({ getDb, persist, me, delay, ApiError, can }) {
  const state = () => { const db = getDb(); if (!db.fx) { db.fx = { at: Date.now(), ok: true, lastOkAt: Date.now(), preview: true }; persist(); } return db.fx; };
  const guard = async () => { const u = await me(); if (!u) throw new ApiError(401, '請先登入'); return u; };
  const days = (n) => businessDays(Date.now() - n * DAY, Date.now());
  return {
    async latest() {
      const u = await guard(); await delay(80); const st = state(); const ds = days(10); const last = ds[ds.length - 1]; const prev = ds[ds.length - 2];
      return { rates: Object.keys(BASE).sort().map((code) => ({ code, date: tpe(last), rate: quote(code, last), prevDate: tpe(prev), prev: quote(code, prev) })),
        status: { ...st, date: tpe(last), currencies: Object.keys(BASE).length, canRefresh: can(u, 'market.manage') } };
    },
    async history(code, n = 30) {
      await guard(); await delay(60);
      if (!/^[A-Z]{3}$/.test(code || '') || !BASE[code]) throw new ApiError(422, '幣別代碼不正確');
      return days(Math.min(Math.max(n, 1), 400)).map((t) => [tpe(t), quote(code, t)]);
    },
    async refresh() {
      const u = await guard(); await delay(300);
      if (!can(u, 'market.manage')) throw new ApiError(403, '沒有「管理市場情報」權限，無法手動更新匯率', { code: 'FORBIDDEN' });
      const st = state();
      if (Date.now() - st.at < 60_000) return { synced: false, reason: 'recent', status: st };
      Object.assign(st, { at: Date.now(), ok: true, lastOkAt: Date.now() }); persist();
      return { synced: true, status: st };
    },
  };
}
