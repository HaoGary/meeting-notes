// AI 點數：前端換算與預覽模式錢包（規則同 migration 20270109090000_ai_wallet.sql）
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { usdToTwd, fmtTwd } from '../../src/features/wallet/wallet';
import { createWalletApi, walletExpiry, walletTwd } from '../../src/services/mockWallet';

class ApiError extends Error { constructor(status, message, extra = {}) { super(message); this.status = status; Object.assign(this, extra); } }

describe('換算', () => {
  it('美金 × 匯率 × 倍率，四捨五入到 0.01、最少 0.01；0 或未知不扣', () => {
    const w = { rate: 33.11, markup: 1.1 };
    expect(usdToTwd(0.0336, w)).toBe(1.22); // 0.0336 × 33.11 × 1.1 = 1.2237
    expect(usdToTwd(0.0001, w)).toBe(0.01);
    expect(usdToTwd(0, w)).toBe(0);
    expect(usdToTwd(null, w)).toBeNull();
    expect(usdToTwd(0.01, null)).toBeNull();
    expect(walletTwd(0.0336, 33.11, 1.1)).toBe(1.22);
  });
  it('金額格式', () => {
    expect(fmtTwd(1234.5)).toBe('NT$1,234.50');
    expect(fmtTwd(-3.2)).toBe('-NT$3.20');
    expect(fmtTwd(5, { sign: true })).toBe('+NT$5.00');
  });
  it('效期：到下個月同日結束（台北時間）', () => {
    // 2026/12/30 10:00 台北 → 2027/01/31 00:00 台北（＝1/30 16:00 UTC）
    expect(new Date(walletExpiry(Date.UTC(2026, 11, 30, 2))).toISOString()).toBe('2027-01-30T16:00:00.000Z');
    // 台北已經跨日（UTC 12/31 17:00 ＝ 台北 1/1 01:00）→ 2027/02/02 00:00 台北
    expect(new Date(walletExpiry(Date.UTC(2026, 11, 31, 17))).toISOString()).toBe('2027-02-01T16:00:00.000Z');
  });
});

describe('預覽模式錢包', () => {
  let db; let user; let api;
  const users = [{ id: 'u1', name: 'Gary', roleId: 'admin' }, { id: 'u2', name: 'Amy', roleId: 'designer' }];
  beforeEach(() => {
    db = { users, costs: { rates: [{ currency: 'USD', rate: 33.11, effectiveDate: '2026-12-30' }], services: [], records: [] } };
    user = users[0];
    api = createWalletApi({
      getDb: () => db, persist: () => {}, me: async () => user, delay: async () => {}, ApiError,
      can: (u, k) => u.roleId === 'admin' && k === 'ai.wallet_topup', profileName: (id) => users.find((x) => x.id === id)?.name, users: () => users,
    });
  });
  afterEach(() => vi.useRealTimers());

  it('示範加值 NT$500；預扣後結算多退少補，失敗全額退回', async () => {
    expect((await api.summary()).balance).toBe(500);
    const h = api.internal.hold('u1', 'image_studio', 'r1', 0.0336);
    expect(h).toMatchObject({ ok: true, amount: 1.22, balance: 498.78 });
    expect(api.internal.hold('u1', 'image_studio', 'r1', 0.0336)).toMatchObject({ repeat: true }); // 重送不重複扣
    expect(api.internal.settle('image_studio', 'r1', 0.02)).toMatchObject({ charged: 0.73, balance: 499.27 }); // 退回差額
    expect(api.internal.settle('image_studio', 'r1', 0.5)).toMatchObject({ repeat: true }); // 重複結算只生效一次
    api.internal.hold('u1', 'vectorize', 'v1', 0.01);
    expect(api.internal.release('vectorize', 'v1').balance).toBe(499.27);
    const kinds = (await api.ledger()).map((r) => r.kind);
    expect(kinds).toEqual(['release', 'hold', 'settle', 'hold', 'topup']);
  });

  it('點數不足：402，不建立預扣', async () => {
    await api.summary();
    await api.adjust('u2', -499.5, '測試扣回');
    expect(() => api.internal.hold('u2', 'image_studio', 'x', 0.1)).toThrow(/AI 點數不足（餘額 NT\$0\.50，這次需要 NT\$3\.64）/);
    expect(db.wallet.holds.filter((h) => h.userId === 'u2')).toHaveLength(0);
  });

  it('結算補扣不足記為欠款；欠款時不能送出新工作；加值先抵扣欠款', async () => {
    await api.summary();
    await api.adjust('u2', -499, '測試扣回'); // 剩 1
    api.internal.hold('u2', 'image_studio', 'a', 0.0001); // 預扣 0.01
    api.internal.settle('image_studio', 'a', 0.1); // 實扣 3.64，補扣 3.63，只剩 0.99 → 欠 2.64
    user = users[0];
    expect((await api.adminList()).find((x) => x.userId === 'u2')).toMatchObject({ balance: -2.64, debt: 2.64 });
    expect(() => api.internal.hold('u2', 'image_studio', 'b', 0.0001)).toThrow(/點數不足/);
    const r = await api.topup('u2', 10, '');
    expect(r).toMatchObject({ balance: 7.36, debt: 0 });
    expect((await api.ledger({ userId: 'u2' }))[0].note).toBe('先抵扣欠款 NT$2.64');
  });

  it('先到期的加值先扣；到期未用完失效並記錄', async () => {
    vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 11, 30, 2));
    await api.summary(); // 示範加值 12/30（1/31 到期）
    vi.setSystemTime(Date.UTC(2027, 0, 10, 2));
    await api.topup('u1', 100, '一月加值'); // 2/11 到期
    api.internal.charge('u1', 'image_studio', 0.1); // 3.64 從 12/30 那筆扣
    const lots = db.wallet.lots.filter((l) => l.userId === 'u1');
    expect(lots.map((l) => l.remaining)).toEqual([496.36, 100]);
    vi.setSystemTime(Date.UTC(2027, 0, 31, 1)); // 台北 1/31 09:00：12/30 那筆已到期
    const s = await api.summary();
    expect(s.balance).toBe(100);
    expect((await api.ledger())[0]).toMatchObject({ kind: 'expire', amount: -496.36, note: '加值到期，未使用的點數失效' });
  });

  it('權限：一般使用者不能加值或看別人的紀錄；調整需填原因；扣回不可超過可用點數；倍率限 1–3', async () => {
    user = users[1];
    await expect(api.topup('u1', 10)).rejects.toThrow('沒有「管理 AI 點數」權限');
    await expect(api.ledger({ userId: 'u1' })).rejects.toThrow('沒有「管理 AI 點數」權限');
    await expect(api.saveSettings({ markup: 1.2, lowBalance: 20 })).rejects.toThrow('只有系統管理員');
    user = users[0];
    await expect(api.adjust('u2', 5, ' ')).rejects.toThrow('請填寫調整原因');
    await expect(api.adjust('u2', -600, '扣回')).rejects.toThrow('扣回金額不可超過可用點數');
    await expect(api.topup('u2', 0.5)).rejects.toThrow('NT$1–100,000');
    await expect(api.saveSettings({ markup: 4, lowBalance: 20 })).rejects.toThrow('加成倍率需為 1–3');
    expect(await api.saveSettings({ markup: 1.2, lowBalance: 30 })).toMatchObject({ markup: 1.2, lowBalance: 30 });
    expect(api.internal.hold('u1', 'image_studio', 'm', 0.0336).amount).toBe(1.33); // 0.0336 × 33.11 × 1.2 = 1.3349952
  });
});
