// AI 點數（預覽模式）：規則與正式版 SQL（20270109090000_ai_wallet.sql）相同
// - 1 點＝NT$1；扣點＝美金成本 × 匯率 × 加成倍率，四捨五入到 0.01、最少 0.01
// - 每筆加值效期 1 個月（到隔月同日結束，台北時間）；先到期的先扣；未用完到期失效、不退款
// - 預扣 → 結算（多退少補，補扣不足記欠款）→ 失敗全額退回；下次加值先抵扣欠款
import { buildCostSeed } from './mockCosts';

const r2 = (n) => Math.round(Number(n) * 100) / 100;
const uid = () => `w${Math.random().toString(36).slice(2, 10)}`;
const TPE = 8 * 3600e3;
export const WALLET_DEFAULT = { markup: 1.1, lowBalance: 20, validMonths: 1, noticeDays: 7, holdDays: 7 };

// 台北時間「今天」之後 n 個月同日的隔天 00:00（＝到該日結束）
export function walletExpiry(now = Date.now(), months = 1) {
  const d = new Date(now + TPE);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, d.getUTCDate() + 1) - TPE;
}
export const walletTwd = (usd, rate, markup) => (!(Number(usd) > 0) ? 0 : Math.max(0.01, r2(Number(usd) * rate * markup)));

export function createWalletApi({ getDb, persist, me, delay, ApiError, can, profileName, users }) {
  const store = () => {
    const db = getDb();
    if (!db.wallet) {
      // 示範：每位使用者先有 NT$500（一個月效期）
      const now = Date.now();
      const lots = users().map((u) => ({ id: uid(), userId: u.id, amount: 500, remaining: 500, expiresAt: walletExpiry(now), kind: 'topup', note: '示範加值', createdAt: now }));
      db.wallet = { cfg: { ...WALLET_DEFAULT }, debts: {}, lots, holds: [], ledger: lots.map((l, i) => ({ id: i + 1, userId: l.userId, kind: 'topup', amount: 500, balanceAfter: 500, tool: null, ref: null, note: '示範加值', createdAt: now, createdBy: null })), seq: lots.length };
      persist();
    }
    return db.wallet;
  };
  const rate = () => {
    const db = getDb(); if (!db.costs) { db.costs = buildCostSeed(); persist(); } // 與平台費用管理共用匯率
    const rates = (db.costs.rates || []).filter((x) => x.currency === 'USD').sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate));
    return rates[0]?.rate ?? 33.11;
  };
  const live = (w, userId) => w.lots.filter((l) => l.userId === userId && l.remaining > 0 && l.expiresAt > Date.now()).sort((a, b) => a.expiresAt - b.expiresAt || a.createdAt - b.createdAt);
  const available = (w, userId) => r2(live(w, userId).reduce((n, l) => n + l.remaining, 0) - (w.debts[userId] || 0));
  const log = (w, userId, kind, amount, extra = {}) => {
    w.seq += 1;
    w.ledger.push({ id: w.seq, userId, kind, amount: r2(amount), balanceAfter: available(w, userId), tool: null, ref: null, note: null, createdAt: Date.now(), createdBy: null, ...extra });
  };
  const take = (w, userId, amount) => {
    let left = r2(amount); const alloc = [];
    for (const l of live(w, userId)) {
      if (left <= 0) break;
      const use = r2(Math.min(l.remaining, left)); l.remaining = r2(l.remaining - use); alloc.push({ lot: l.id, amount: use }); left = r2(left - use);
    }
    if (left > 0) { w.debts[userId] = r2((w.debts[userId] || 0) + left); alloc.push({ lot: null, amount: left }); }
    return alloc;
  };
  const give = (w, userId, alloc, amount) => {
    let left = r2(amount);
    for (const a of [...alloc.filter((x) => !x.lot), ...alloc.filter((x) => x.lot).reverse()]) {
      if (left <= 0) break;
      const back = r2(Math.min(a.amount, left));
      if (!a.lot) w.debts[userId] = r2(Math.max(0, (w.debts[userId] || 0) - back));
      else { const l = w.lots.find((x) => x.id === a.lot); if (l) l.remaining = r2(Math.min(l.amount, l.remaining + back)); }
      left = r2(left - back);
    }
  };
  const releaseHold = (w, h, note) => {
    give(w, h.userId, h.allocations, h.amount);
    Object.assign(h, { status: 'released', charged: 0, finishedAt: Date.now() });
    log(w, h.userId, 'release', h.amount, { tool: h.tool, ref: h.ref, note });
  };
  // 回傳是否有變動（沒有變動就不寫入儲存空間）
  const maintain = (w, userId) => {
    const stale = Date.now() - (w.cfg.holdDays ?? 7) * 864e5;
    const holds = w.holds.filter((h) => h.userId === userId && h.status === 'held' && h.createdAt < stale);
    holds.forEach((h) => releaseHold(w, h, '逾時未完成，自動退回'));
    const lots = w.lots.filter((l) => l.userId === userId && l.remaining > 0 && l.expiresAt <= Date.now());
    lots.forEach((l) => { const amt = l.remaining; l.remaining = 0; log(w, userId, 'expire', -amt, { note: '加值到期，未使用的點數失效' }); });
    return holds.length + lots.length > 0;
  };
  const summaryOf = (w, userId) => {
    const ls = live(w, userId); const first = ls[0]?.expiresAt;
    return {
      balance: available(w, userId),
      held: r2(w.holds.filter((h) => h.userId === userId && h.status === 'held').reduce((n, h) => n + h.amount, 0)),
      debt: w.debts[userId] || 0,
      nextExpiry: first ? { amount: r2(ls.filter((l) => l.expiresAt === first).reduce((n, l) => n + l.remaining, 0)), at: new Date(first).toISOString() } : null,
      rate: rate(), markup: w.cfg.markup, lowBalance: w.cfg.lowBalance, noticeDays: w.cfg.noticeDays,
    };
  };
  const guardManage = async () => { const u = await me(); if (!can(u, 'ai.wallet_topup')) throw new ApiError(403, '沒有「管理 AI 點數」權限', { code: 'FORBIDDEN' }); return u; };
  const out = (l) => ({ id: l.id, kind: l.kind, amount: l.amount, balance_after: l.balanceAfter, tool: l.tool, ref: l.ref, note: l.note, created_at: new Date(l.createdAt).toISOString(), created_by_name: l.createdBy ? profileName(l.createdBy) : null });

  // 給其他預覽 API 使用（對應 Edge Function 呼叫 wallet_hold／wallet_settle／wallet_release）
  const internal = {
    hold(userId, tool, ref, usd) {
      const w = store(); maintain(w, userId);
      const ex = w.holds.find((h) => h.tool === tool && h.ref === ref);
      if (ex) return { ok: true, amount: ex.amount, balance: available(w, userId), repeat: true };
      const rt = rate(); const mk = w.cfg.markup; const twd = walletTwd(usd, rt, mk); const avail = available(w, userId);
      if (avail <= 0 || avail < twd) throw new ApiError(402, `AI 點數不足（餘額 NT$${avail.toFixed(2)}，這次需要 NT$${twd.toFixed(2)}），請洽管理員加值`, { code: 'INSUFFICIENT_BALANCE' });
      const h = { id: uid(), userId, tool, ref, amount: twd, usdEst: usd ?? null, rate: rt, markup: mk, allocations: take(w, userId, twd), status: 'held', createdAt: Date.now() };
      w.holds.push(h); log(w, userId, 'hold', -twd, { tool, ref }); persist();
      return { ok: true, amount: twd, balance: available(w, userId) };
    },
    settle(tool, ref, usd = null) {
      const w = store(); const h = w.holds.find((x) => x.tool === tool && x.ref === ref);
      if (!h) return { ok: false, code: 'NO_HOLD' };
      if (h.status !== 'held') return { ok: true, status: h.status, charged: h.charged, repeat: true };
      const actual = usd == null ? h.amount : walletTwd(usd, h.rate, h.markup); const diff = r2(h.amount - actual);
      if (diff > 0) give(w, h.userId, h.allocations, diff); else if (diff < 0) h.allocations.push(...take(w, h.userId, -diff));
      Object.assign(h, { status: 'settled', charged: actual, finishedAt: Date.now() });
      log(w, h.userId, 'settle', diff, { tool, ref, note: diff > 0 ? `實扣 NT$${actual}，退回差額` : diff < 0 ? `實扣 NT$${actual}，補扣差額` : `實扣 NT$${actual}` });
      maintain(w, h.userId); persist();
      return { ok: true, charged: actual, balance: available(w, h.userId) };
    },
    release(tool, ref) {
      const w = store(); const h = w.holds.find((x) => x.tool === tool && x.ref === ref);
      if (!h || h.status !== 'held') return { ok: true };
      releaseHold(w, h, '未完成，全額退回'); persist();
      return { ok: true, balance: available(w, h.userId) };
    },
    // 一次完成（預覽模式同步完成的工作）：預扣後立即結算
    charge(userId, tool, usd, actualUsd = usd) {
      const ref = uid(); internal.hold(userId, tool, ref, usd);
      const r = internal.settle(tool, ref, actualUsd);
      return { charged: r.charged, balance: r.balance };
    },
  };

  return {
    internal,
    async summary() { await delay(60); const u = await me(); const w = store(); if (maintain(w, u.id)) persist(); return summaryOf(w, u.id); },
    async ledger({ userId = null, before = null, limit = 30 } = {}) {
      await delay(80); const u = await me(); const target = userId || u.id;
      if (target !== u.id && !can(u, 'ai.wallet_topup')) throw new ApiError(403, '沒有「管理 AI 點數」權限', { code: 'FORBIDDEN' });
      const n = Math.min(Math.max(limit || 30, 1), 200);
      return store().ledger.filter((l) => l.userId === target && (before == null || l.id < before)).sort((a, b) => b.id - a.id).slice(0, n).map(out);
    },
    async adminList() {
      await delay(100); await guardManage(); const w = store(); let changed = false;
      const list = users().map((x) => { changed = maintain(w, x.id) || changed; return { userId: x.id, ...summaryOf(w, x.id) }; });
      if (changed) persist();
      return list;
    },
    async topup(userId, amount, note) {
      await delay(120); const u = await guardManage(); const w = store();
      const a = Number(amount);
      if (!(a >= 1 && a <= 100000) || r2(a) !== a) throw new ApiError(422, '加值金額需為 NT$1–100,000（最多小數 2 位）', { code: 'BAD_AMOUNT' });
      if (!users().some((x) => x.id === userId)) throw new ApiError(404, '找不到這位使用者', { code: 'NOT_FOUND' });
      maintain(w, userId);
      const pay = Math.min(w.debts[userId] || 0, a); if (pay > 0) w.debts[userId] = r2(w.debts[userId] - pay);
      w.lots.push({ id: uid(), userId, amount: a, remaining: r2(a - pay), expiresAt: walletExpiry(Date.now(), w.cfg.validMonths), kind: 'topup', note: note?.trim() || null, createdAt: Date.now() });
      log(w, userId, 'topup', a, { note: [note?.trim(), pay > 0 ? `先抵扣欠款 NT$${pay}` : null].filter(Boolean).join('；') || null, createdBy: u.id });
      persist(); return summaryOf(w, userId);
    },
    async adjust(userId, amount, note) {
      await delay(120); const u = await guardManage(); const w = store();
      const a = Number(amount);
      if (!note?.trim()) throw new ApiError(422, '請填寫調整原因', { code: 'NEED_NOTE' });
      if (!a || Math.abs(a) > 100000 || r2(a) !== a) throw new ApiError(422, '調整金額需為 ±NT$0.01–100,000', { code: 'BAD_AMOUNT' });
      maintain(w, userId);
      if (a > 0) w.lots.push({ id: uid(), userId, amount: a, remaining: a, expiresAt: walletExpiry(Date.now(), w.cfg.validMonths), kind: 'adjust', note: note.trim(), createdAt: Date.now() });
      else { if (available(w, userId) < -a) throw new ApiError(422, '扣回金額不可超過可用點數', { code: 'TOO_MUCH' }); take(w, userId, -a); }
      log(w, userId, 'adjust', a, { note: note.trim(), createdBy: u.id });
      persist(); return summaryOf(w, userId);
    },
    // 手動加值總額：只算加值（不含調整），本月以台北時間計算
    async topupTotals() {
      await delay(60); await guardManage();
      const d = new Date(Date.now() + TPE); const month = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - TPE;
      const list = store().ledger.filter((l) => l.kind === 'topup');
      return { month: r2(list.filter((l) => l.createdAt >= month).reduce((n, l) => n + l.amount, 0)), all: r2(list.reduce((n, l) => n + l.amount, 0)), count: list.length };
    },
    async saveSettings({ markup, lowBalance }) {
      await delay(100); const u = await me();
      if (u.roleId !== 'admin') throw new ApiError(403, '只有系統管理員可以修改 AI 點數設定', { code: 'FORBIDDEN' });
      const m = Number(markup); const lb = Number(lowBalance);
      if (!(m >= 1 && m <= 3)) throw new ApiError(422, '加成倍率需為 1–3', { code: 'BAD_SETTING' });
      if (!(lb >= 0 && lb <= 10000)) throw new ApiError(422, '低餘額提醒需為 NT$0–10,000', { code: 'BAD_SETTING' });
      const w = store(); w.cfg = { ...w.cfg, markup: Math.round(m * 1000) / 1000, lowBalance: r2(lb) }; persist();
      return { ...w.cfg };
    },
  };
}
