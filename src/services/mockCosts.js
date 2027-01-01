// 平台費用管理（預覽模式）：規則與正式版 SQL（20261201090000_platform_costs.sql）相同
// - 只有角色為 admin 的系統管理員可以呼叫
// - Recraft 依 AI 向量化使用紀錄自動估算；其他為手動登錄 / 匯入
// - 換算新台幣使用「使用日期當天或之前最近一筆」匯率
const DAY = 864e5;
const iso = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const uid = () => `c${Math.random().toString(36).slice(2, 10)}`;

// 示範資料：近 5 個月（各類別都有，方便預覽圖表）；示範用服務在名稱中標示
export function buildCostSeed(now = Date.now()) {
  const services = [
    { id: 'recraft', name: 'Recraft', category: 'third_party', billing: 'usage', currency: 'USD', unitPrice: 0.01, unitLabel: '次', autoSource: 'recraft_vectorize', note: 'AI 圖片向量化；自動依使用紀錄估算', active: true, billingUrl: 'https://www.recraft.ai/app/api' },
    { id: 'higgsfield', name: 'Higgsfield', category: 'ai_model', billing: 'usage', currency: 'USD', unitPrice: null, unitLabel: '張', autoSource: 'higgsfield_image', note: 'AI 圖像工作室生圖；依生成紀錄的官方預估金額自動估算', active: true, billingUrl: 'https://cloud.higgsfield.ai' },
    { id: 'google-gemini', name: 'Google Gemini API', category: 'ai_model', billing: 'usage', currency: 'USD', unitPrice: null, unitLabel: '張', autoSource: 'gemini_image', note: 'AI 圖像工作室 Nano Banana 3；依生成紀錄的預估金額自動估算', active: true, billingUrl: 'https://aistudio.google.com/billing' },
    { id: 'supabase', name: 'Supabase', category: 'database', billing: 'subscription', currency: 'USD', unitPrice: null, unitLabel: '月', autoSource: null, note: '資料庫、驗證、Edge Functions；請依帳單登錄', active: true },
    { id: 'github-pages', name: 'GitHub Pages', category: 'hosting', billing: 'subscription', currency: 'USD', unitPrice: null, unitLabel: '月', autoSource: null, note: '網站主機（目前免費）', active: true },
    { id: 'claude-api', name: 'Claude API（示範）', category: 'ai_model', billing: 'usage', currency: 'USD', unitPrice: null, unitLabel: '1M tokens', autoSource: null, note: '示範資料', active: true, balance: 200, balanceAt: now - 3 * DAY, balanceAlert: 30 },
    { id: 'tavily', name: 'Tavily', category: 'third_party', billing: 'usage', currency: 'USD', unitPrice: 0.008, unitLabel: null, autoSource: 'tavily', note: '新聞搜尋；依使用額度自動估算', active: true, billingUrl: 'https://app.tavily.com/billing', quotaLimit: 1000, quotaUsed: 860, quotaAt: now - 3600e3, quotaPlan: 'Researcher', quotaPeriod: 'month' },
    { id: 'firecrawl', name: 'Firecrawl（示範）', category: 'crawler', billing: 'subscription', currency: 'USD', unitPrice: null, unitLabel: '月', autoSource: null, note: '示範資料', active: true },
    { id: 'agents', name: 'Agents 執行（示範）', category: 'agents', billing: 'usage', currency: 'USD', unitPrice: null, unitLabel: '次', autoSource: null, note: '示範資料', active: true },
    { id: 'sendgrid', name: '郵件寄送（示範）', category: 'other', billing: 'subscription', currency: 'TWD', unitPrice: null, unitLabel: '月', autoSource: null, note: '示範資料', active: true },
  ];
  const records = [];
  const today = new Date(now); today.setHours(12, 0, 0, 0);
  const start = new Date(today.getFullYear(), today.getMonth() - 4, 1, 12);
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let t = start.getTime(); t <= today.getTime(); t += DAY) {
    const d = new Date(t); const date = iso(t); const old = t < today.getTime() - 3 * DAY;
    // Claude API：兩個模型、依 token 估算
    for (const [model, price, base] of [['claude-sonnet', 9, 0.9], ['claude-haiku', 2.4, 1.6]]) {
      const tokens = Math.round((base + rnd()) * 1e6 * (d.getDay() % 6 ? 1 : 0.35));
      const amount = +(tokens / 1e6 * price).toFixed(4);
      records.push({ id: uid(), date, serviceId: 'claude-api', item: '文字生成', model, count: Math.round(tokens / 1800), tokens, unitCost: price, amount, currency: 'USD', status: old ? 'actual' : 'estimated', source: old ? 'import' : 'manual', note: old ? '依 Anthropic 用量報表匯入' : '依 token 用量估算', updatedAt: t + 3600e3 });
    }
    if (d.getDay() % 6) {
      const runs = 20 + Math.round(rnd() * 40);
      records.push({ id: uid(), date, serviceId: 'agents', item: '排程任務', model: 'agent-runner', count: runs, tokens: null, unitCost: 0.02, amount: +(runs * 0.02).toFixed(2), currency: 'USD', status: 'estimated', source: 'manual', note: '依執行次數估算', updatedAt: t + 3600e3 });
    }
    if (d.getDate() === 1) {
      const month = date.slice(0, 7);
      records.push({ id: uid(), date, serviceId: 'supabase', item: `Pro 方案 ${month}`, model: null, count: 1, tokens: null, unitCost: 25, amount: 25, currency: 'USD', status: 'actual', source: 'manual', note: '依帳單登錄', updatedAt: t + 7200e3 });
      records.push({ id: uid(), date, serviceId: 'firecrawl', item: `Hobby 方案 ${month}`, model: null, count: 1, tokens: null, unitCost: 16, amount: 16, currency: 'USD', status: 'actual', source: 'manual', note: '依帳單登錄', updatedAt: t + 7200e3 });
      records.push({ id: uid(), date, serviceId: 'github-pages', item: `網站主機 ${month}`, model: null, count: 1, tokens: null, unitCost: 0, amount: 0, currency: 'USD', status: 'actual', source: 'manual', note: '免費方案', updatedAt: t + 7200e3 });
      records.push({ id: uid(), date, serviceId: 'sendgrid', item: `基本方案 ${month}`, model: null, count: 1, tokens: null, unitCost: 300, amount: 300, currency: 'TWD', status: 'actual', source: 'manual', note: '依帳單登錄', updatedAt: t + 7200e3 });
    }
    // Recraft 過去的使用量（之後的由使用紀錄自動同步）
    const n = Math.round(rnd() * 12);
    if (n && old) records.push({ id: uid(), date, serviceId: 'recraft', item: 'AI 圖片向量化', model: 'Recraft Vectorize', count: n, tokens: null, unitCost: 0.01, amount: +(n * 0.01).toFixed(2), currency: 'USD', status: 'estimated', source: 'auto', sourceRef: `recraft:${date}`, note: '依系統使用紀錄估算（成功次數 × 單價），實際金額以 Recraft 帳單為準', updatedAt: t + 600e3 });
  }
  const rates = [
    { id: uid(), currency: 'USD', rate: 32.1, effectiveDate: iso(start.getTime()), note: '初始匯率', createdAt: start.getTime() },
    { id: uid(), currency: 'USD', rate: 32.6, effectiveDate: iso(today.getTime() - 45 * DAY), note: '依台灣銀行即期賣出', createdAt: today.getTime() - 45 * DAY },
  ];
  return { services, records, rates, syncRuns: [] };
}

export function createCostsApi({ getDb, persist, me, delay, ApiError }) {
  const store = () => { const db = getDb(); if (!db.costs) { db.costs = buildCostSeed(); persist(); } return db.costs; };
  const guard = async () => {
    const u = await me();
    if (u.roleId !== 'admin') throw new ApiError(403, '只有系統管理員可以查看平台費用', { code: 'FORBIDDEN' });
    return u;
  };
  const rateOf = (c, currency, date) => {
    if (currency === 'TWD') return 1;
    const r = c.rates.filter((x) => x.currency === currency && x.effectiveDate <= date).sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))[0];
    return r ? r.rate : null;
  };
  const enrich = (c, r) => {
    const s = c.services.find((x) => x.id === r.serviceId) || {};
    const rate = rateOf(c, r.currency, r.date);
    return { ...r, serviceName: s.name || r.serviceId, category: s.category || 'other', billing: s.billing, rate, amountTwd: rate == null ? null : Math.round(r.amount * rate * 100) / 100 };
  };
  const validate = (c, rec) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rec.date || '')) throw new ApiError(422, '請輸入使用日期');
    if (!c.services.some((s) => s.id === rec.serviceId)) throw new ApiError(422, '請選擇服務');
    if (!String(rec.item || '').trim()) throw new ApiError(422, '請輸入使用項目');
    if (!(Number(rec.amount) >= 0)) throw new ApiError(422, '金額需為 0 以上的數字');
    if (!/^[A-Z]{3}$/.test(rec.currency || '')) throw new ApiError(422, '幣別需為 3 個英文字母（例如 USD）');
    if (!['actual', 'estimated'].includes(rec.status)) throw new ApiError(422, '請選擇費用狀態');
  };
  return {
    async overview() {
      await delay(120); await guard();
      const c = store();
      const now = new Date(); const today = iso(now.getTime());
      const month = today.slice(0, 8) + '01';
      const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1, 12); const lastMonth = iso(lm.getTime());
      const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      const rows = c.records.map((r) => enrich(c, r));
      const sum = (f) => { let total = 0; let estimated = 0; for (const r of rows) if (f(r)) { total += r.amountTwd || 0; if (r.status === 'estimated') estimated += r.amountTwd || 0; } return { total, estimated }; };
      const m = sum((r) => r.date >= month && r.date <= today);
      const usage = sum((r) => r.date >= month && r.date <= today && r.billing === 'usage').total;
      const subMissing = c.services.filter((s) => s.billing === 'subscription' && s.active && !rows.some((r) => r.serviceId === s.id && r.date >= month))
        .reduce((a, s) => a + rows.filter((r) => r.serviceId === s.id && r.date >= lastMonth && r.date < month).reduce((x, r) => x + (r.amountTwd || 0), 0), 0);
      const elapsed = now.getDate();
      const latest = {};
      for (const run of c.syncRuns) if (!latest[run.source] || latest[run.source].ranAt < run.ranAt) latest[run.source] = run;
      const manual = c.records.filter((r) => r.source !== 'auto').map((r) => r.updatedAt || 0);
      return {
        today: sum((r) => r.date === today), month: m, lastMonth: sum((r) => r.date >= lastMonth && r.date < month), allTime: sum(() => true),
        forecast: { total: Math.round((m.total + usage / Math.max(elapsed, 1) * (days - elapsed) + subMissing) * 100) / 100, estimated: 0 },
        asOf: today, daysInMonth: days, missingRates: rows.filter((r) => r.rate == null).length,
        sources: Object.values(latest), manualUpdatedAt: manual.length ? Math.max(...manual) : null,
      };
    },
    async list({ from, to, category, model, status }) {
      await delay(150); await guard();
      const c = store();
      return c.records.map((r) => enrich(c, r))
        .filter((r) => r.date >= from && r.date <= to && (!category || r.category === category) && (!model || r.model === model) && (!status || r.status === status))
        .sort((a, b) => b.date.localeCompare(a.date) || a.serviceName.localeCompare(b.serviceName));
    },
    async sync() {
      await delay(400); const u = await guard();
      const c = store(); const db = getDb();
      const svc = c.services.find((s) => s.autoSource === 'recraft_vectorize' && s.active);
      let n = 0;
      if (svc) {
        const byDay = {};
        for (const x of db.aiUsage || []) { const d = iso(x.at); byDay[d] = (byDay[d] || 0) + 1; }
        for (const [date, count] of Object.entries(byDay)) {
          const ref = `${svc.id}:${date}`;
          const amount = +(count * (svc.unitPrice || 0)).toFixed(4);
          const ex = c.records.find((r) => r.sourceRef === ref);
          if (ex) {
            // 示範資料原有的次數保留在 seedCount，再加上實際使用紀錄的次數（重複同步結果相同）
            if (ex.seedCount == null) ex.seedCount = ex.count;
            ex.count = ex.seedCount + count; ex.unitCost = svc.unitPrice; ex.amount = +(ex.count * (svc.unitPrice || 0)).toFixed(4); ex.updatedAt = Date.now();
          } else c.records.push({ id: uid(), date, serviceId: svc.id, item: 'AI 圖片向量化', model: 'Recraft Vectorize', count, tokens: null, unitCost: svc.unitPrice, amount, currency: svc.currency, status: 'estimated', source: 'auto', sourceRef: ref, seedCount: 0, note: '依系統使用紀錄估算（成功次數 × 單價），實際金額以 Recraft 帳單為準', updatedAt: Date.now() });
          n += 1;
        }
      }
      c.syncRuns.push({ source: 'recraft_vectorize', ranAt: Date.now(), status: 'success', records: n, message: '依 AI 向量化使用紀錄估算', ranBy: u.id });
      // AI 圖像工作室：去背併入 Recraft、生圖記在 Higgsfield（只算已完成；規則同正式版 sync_platform_costs）
      const upsert = (ref, rec) => { const ex = c.records.find((r) => r.sourceRef === ref); if (ex) Object.assign(ex, rec, { updatedAt: Date.now() }); else c.records.push({ id: uid(), sourceRef: ref, tokens: null, status: 'estimated', source: 'auto', updatedAt: Date.now(), ...rec }); n += 1; };
      const done = (db.imageStudioUsage || []).filter((x) => x.status === 'completed');
      if (svc) {
        const bg = {}; for (const x of done.filter((y) => y.kind === 'remove_bg')) { const d = iso(x.at); bg[d] = (bg[d] || 0) + 1; }
        for (const [date, count] of Object.entries(bg)) upsert(`${svc.id}:bg:${date}`, { date, serviceId: svc.id, item: 'AI 圖像工作室去背', model: 'Recraft Remove Background', count, unitCost: svc.unitPrice, amount: +(count * (svc.unitPrice || 0)).toFixed(4), currency: svc.currency, note: '依圖像工作室使用紀錄估算（完成次數 × 單價），實際金額以 Recraft 帳單為準' });
      }
      const hf = c.services.find((s) => s.autoSource === 'higgsfield_image' && s.active);
      if (hf) {
        const g = {}; for (const x of done.filter((y) => y.kind === 'generate' && y.provider !== 'google')) { const k = `${iso(x.at)}|${x.model}`; g[k] = g[k] || { count: 0, amount: 0 }; g[k].count += x.images; g[k].amount += x.usd || 0; }
        for (const [k, v] of Object.entries(g)) { const [date, model] = k.split('|'); upsert(`${hf.id}:${date}:${model}`, { date, serviceId: hf.id, item: 'AI 圖像工作室生圖', model, count: v.count, unitCost: null, amount: +v.amount.toFixed(6), currency: 'USD', note: '依生成紀錄估算（送出時的官方預估金額，張數為圖片數），實際金額以 Higgsfield 帳單為準' }); }
      }
      const gm = c.services.find((s) => s.autoSource === 'gemini_image' && s.active);
      if (gm) {
        const g = {}; for (const x of done.filter((y) => y.kind === 'generate' && y.provider === 'google')) { const k = iso(x.at); g[k] = g[k] || { count: 0, amount: 0 }; g[k].count += x.images; g[k].amount += x.usd || 0; }
        for (const [date, v] of Object.entries(g)) upsert(`${gm.id}:${date}:gemini-nano-banana-3`, { date, serviceId: gm.id, item: 'AI 圖像工作室生圖', model: 'gemini-nano-banana-3', count: v.count, unitCost: null, amount: +v.amount.toFixed(6), currency: 'USD', note: '依生成紀錄估算（解析度單價，不含思考與輸入 token），實際金額以 Google 帳單為準' });
      }
      persist();
      return { records: n };
    },
    async models() {
      await delay(60); await guard();
      return [...new Set(store().records.map((r) => r.model).filter(Boolean))].sort();
    },
    async services() { await delay(60); await guard(); return store().services.map((s) => ({ ...s })); },
    // 使用中的 API（規則同 SQL cost_api_status）：用量計費且有紀錄、帳單網址或餘額的服務
    async apiStatus() {
      await delay(80); await guard();
      const c = store(); const today = iso(Date.now()); const month = `${today.slice(0, 8)}01`;
      const rows = c.records.map((r) => enrich(c, r));
      return c.services.filter((s) => s.active && s.billing === 'usage').map((s) => {
        const mine = rows.filter((r) => r.serviceId === s.id); const m = mine.filter((r) => r.date >= month && r.date <= today);
        const sum = (list, f) => list.reduce((a, r) => a + (Number(f(r)) || 0), 0);
        const since = s.balanceAt ? iso(s.balanceAt) : null;
        return { id: s.id, name: s.name, category: s.category, billing: s.billing, currency: s.currency, unitLabel: s.unitLabel, billingUrl: s.billingUrl || null, autoSource: s.autoSource,
          monthAmount: sum(m, (r) => r.amount), monthTwd: Math.round(sum(m, (r) => r.amountTwd) * 100) / 100, monthCount: sum(m, (r) => r.count), monthTokens: sum(m, (r) => r.tokens),
          totalAmount: sum(mine, (r) => r.amount), totalTwd: Math.round(sum(mine, (r) => r.amountTwd) * 100) / 100, totalCount: sum(mine, (r) => r.count), totalTokens: sum(mine, (r) => r.tokens),
          lastUsed: mine.map((r) => r.date).sort().pop() || null, balance: s.balance ?? null, balanceAt: s.balanceAt || null, balanceAlert: s.balanceAlert ?? null,
          spentSince: since ? sum(mine.filter((r) => r.date > since), (r) => r.amount) : null,
          quotaPlan: s.quotaPlan || null, quotaLimit: s.quotaLimit ?? null, quotaAt: s.quotaAt || null, quotaPeriod: s.quotaPeriod || null,
          quotaUsed: s.quotaLimit == null ? null : s.quotaAt ? s.quotaUsed : sum(s.quotaPeriod === 'month' ? m : mine, (r) => r.count),
          _has: mine.length > 0 || !!s.billingUrl || s.balance != null };
      }).filter((x) => x._has).map(({ _has, ...x }) => x).sort((a, b) => b.monthTwd - a.monthTwd || a.name.localeCompare(b.name));
    },
    async saveBalance(id, { balance, balanceAlert, billingUrl }) {
      await delay(100); await guard();
      if (billingUrl && !/^https:\/\//.test(billingUrl)) throw new ApiError(422, '帳單網址需以 https:// 開頭');
      if (balanceAlert != null && balanceAlert < 0) throw new ApiError(422, '提醒門檻不能小於 0');
      const c = store(); const svc = c.services.find((x) => x.id === id);
      if (!svc) throw new ApiError(404, '找不到服務');
      Object.assign(svc, { balance: balance ?? null, balanceAt: balance == null ? null : Date.now(), balanceAlert: balanceAlert ?? null, billingUrl: billingUrl || null });
      persist();
    },
    async saveService(svc, { isNew } = {}) {
      await delay(120); await guard();
      const c = store();
      if (!/^[a-z0-9][a-z0-9_-]{1,39}$/.test(svc.id || '')) throw new ApiError(422, '服務代碼需為 2–40 個小寫英數字、- 或 _');
      if (!String(svc.name || '').trim()) throw new ApiError(422, '請輸入服務名稱');
      if (isNew && c.services.some((s) => s.id === svc.id)) throw new ApiError(409, '服務代碼已存在');
      const i = c.services.findIndex((s) => s.id === svc.id);
      const next = { autoSource: null, ...(i >= 0 ? c.services[i] : {}), ...svc, name: svc.name.trim() };
      if (i >= 0) c.services[i] = next; else c.services.push(next);
      persist();
    },
    async saveRecord(rec) {
      await delay(120); await guard();
      const c = store(); validate(c, rec);
      if (rec.id) {
        const ex = c.records.find((r) => r.id === rec.id);
        if (!ex) throw new ApiError(404, '找不到這筆費用');
        if (ex.source === 'auto') throw new ApiError(422, '自動計算的費用不可修改或刪除，請重新同步', { code: 'AUTO_RECORD' });
        Object.assign(ex, { ...rec, amount: Number(rec.amount), source: ex.source, updatedAt: Date.now() });
      } else c.records.push({ ...rec, id: uid(), amount: Number(rec.amount), source: 'manual', updatedAt: Date.now() });
      persist();
    },
    async importRecords(list) {
      await delay(200); await guard();
      const c = store(); list.forEach((r) => validate(c, r));
      for (const r of list) c.records.push({ ...r, id: uid(), amount: Number(r.amount), source: 'import', updatedAt: Date.now() });
      persist();
      return { count: list.length };
    },
    async deleteRecord(id) {
      await delay(100); await guard();
      const c = store(); const ex = c.records.find((r) => r.id === id);
      if (ex?.source === 'auto') throw new ApiError(422, '自動計算的費用不可修改或刪除，請重新同步', { code: 'AUTO_RECORD' });
      c.records = c.records.filter((r) => r.id !== id); persist();
    },
    async rates() { await delay(60); await guard(); return [...store().rates].sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || a.currency.localeCompare(b.currency)); },
    async addRate({ currency, rate, effectiveDate, note }) {
      await delay(100); await guard();
      if (!/^[A-Z]{3}$/.test(currency || '') || currency === 'TWD') throw new ApiError(422, '幣別需為 3 個英文字母，且不可為 TWD');
      if (!(Number(rate) > 0)) throw new ApiError(422, '匯率需大於 0');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate || '')) throw new ApiError(422, '請選擇生效日期');
      const c = store();
      const ex = c.rates.find((r) => r.currency === currency && r.effectiveDate === effectiveDate);
      if (ex) Object.assign(ex, { rate: Number(rate), note }); else c.rates.push({ id: uid(), currency, rate: Number(rate), effectiveDate, note, createdAt: Date.now() });
      persist();
    },
    async deleteRate(id) { await delay(80); await guard(); const c = store(); c.rates = c.rates.filter((r) => r.id !== id); persist(); },
  };
}
