// 智慧防詐查詢（預覽模式）：規則同 Edge Function fraud-check 與 migration 20270112090000_fraud_check.sql
// - 不連線 Tavily、Gemini：外部證據為示範資料（標示「示範」），其餘號碼一律「資料不足」
// - 號碼解析：預覽模式只支援常見寫法（正式版用 libphonenumber）
// - 未快取的查詢扣 AI 點數；快取 7 天；限流每分鐘 10、每日 50；通報 30 天內同號碼 1 次、每日 10 次
const DAY = 864e5;
const CATEGORY_LABEL = { impersonation: '假冒機關／親友', investment: '假投資', shopping: '假網購／解除分期', loan: '假貸款', romance: '假交友', phishing: '釣魚簡訊／連結', harassment: '騷擾／推銷', other: '其他' };
const LEVEL_LABEL = { high: '高風險', medium: '中風險', low: '低風險訊號', insufficient: '資料不足' };
const DEMO = {
  '+886912345678': [{ url: 'https://165.npa.gov.tw/', domain: '165.npa.gov.tw', title: '（示範）民眾通報假冒檢警來電', date: '2026-12-20', category: 'official', fraud: true, type: 'impersonation', reason: '（示範）官方宣導列出此號碼' }],
  '+886223456789': ['forum.example.com', 'news.example.org', 'blog.example.net'].map((d, i) => ({ url: `https://${d}/post`, domain: d, title: `（示範）網友分享接到假投資來電 ${i + 1}`, date: `2026-1${i}-0${i + 1}`, category: 'third_party', fraud: true, type: 'investment', reason: '（示範）文章指出此號碼推銷假投資' })),
};

export function normalizeMock(input) {
  let s = String(input ?? '').trim();
  if (!s || s.length > 32 || /[^\d+\-().\s]/.test(s)) return null;
  s = s.replace(/[\s().-]/g, '');
  if (/^(002|005|006|007|009|019)\d{6,}/.test(s)) s = `+${s.slice(3)}`; else if (/^00\d{6,}/.test(s)) s = `+${s.slice(2)}`; else if (/^886\d{8,10}$/.test(s)) s = `+${s}`;
  let m;
  if ((m = /^(?:\+886|0)(9\d{8})$/.exec(s))) { const d = `0${m[1]}`; return { e164: `+886${m[1]}`, national: `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}`, international: `+886 ${m[1].slice(0, 3)} ${m[1].slice(3, 6)} ${m[1].slice(6)}`, country: 'TW', type: '手機' }; }
  if ((m = /^(?:\+886|0)(2\d{8}|[3-8]\d{7,8})$/.exec(s))) { const d = `0${m[1]}`; const a = d.startsWith('02') ? 2 : 2; return { e164: `+886${m[1]}`, national: `${d.slice(0, a)} ${d.slice(a, a + 4)} ${d.slice(a + 4)}`, international: `+886 ${m[1]}`, country: 'TW', type: '市話' }; }
  if ((m = /^(?:\+886|0)(800\d{6})$/.exec(s))) return { e164: `+886${m[1]}`, national: `0${m[1]}`, international: `+886 ${m[1]}`, country: 'TW', type: '免付費電話' };
  if (/^\+[1-9]\d{7,14}$/.test(s) && !s.startsWith('+886')) return { e164: s, national: s, international: s, country: null, type: '無法判斷' };
  return null;
}

export function createFraudApi({ getDb, persist, me, delay, ApiError, can, walletOps, userName }) {
  const store = () => { const db = getDb(); if (!db.fraud) { db.fraud = { lookups: {}, reports: [], log: [] }; persist(); } return db.fraud; };
  const reportsOf = (f, e164) => {
    const rows = f.reports.filter((r) => r.e164 === e164 && r.status !== 'rejected');
    const ok = rows.filter((r) => r.status === 'approved');
    const uniq = (l) => new Set(l.map((r) => r.reporter)).size;
    return { approved: uniq(ok.filter((r) => r.kind === 'report')), disputes: uniq(ok.filter((r) => r.kind === 'dispute')), pending: rows.filter((r) => r.status === 'pending').length,
      categories: [...new Set(ok.filter((r) => r.kind === 'report' && r.category).map((r) => r.category))] };
  };
  const score = (evidence, rep) => {
    const off = evidence.filter((e) => e.fraud && e.category === 'official'); const third = evidence.filter((e) => e.fraud && e.category === 'third_party').slice(0, 3);
    let s = Math.min(80, off.length * 70) + third.length * 20 + Math.min(40, rep.approved * 10) - Math.min(45, rep.disputes * 15);
    s = Math.max(0, Math.min(100, s));
    const signals = off.length + third.length + rep.approved;
    const level = !signals ? 'insufficient' : s >= 70 ? 'high' : s >= 40 ? 'medium' : 'low';
    return { level, score: level === 'insufficient' ? null : s, signals: { official: off.length, thirdParty: third.length, reports: rep.approved, disputes: rep.disputes } };
  };
  const conclusion = (level, sig) => {
    if (level === 'insufficient') return { summary: '目前查無足夠的公開涉詐資料，這不代表號碼安全。', advice: '若對方要求轉帳、提供帳號密碼或驗證碼，請先掛斷，再撥打 165 查證。', ai: false };
    const parts = [sig.official && `${sig.official} 筆官方紀錄`, sig.thirdParty && `${sig.thirdParty} 個網站的公開資訊`, sig.reports && `${sig.reports} 筆審核通過的使用者通報`].filter(Boolean).join('、');
    return { summary: `有 ${parts}提到這個號碼涉及詐騙${sig.disputes ? `；另有 ${sig.disputes} 筆申訴認為紀錄有誤` : ''}。`, advice: level === 'high' ? '建議不要回撥或依指示操作，必要時撥打 165 或 110。' : '請提高警覺，不要提供個資或轉帳，先撥打 165 查證。', ai: false };
  };
  const guard = async (perm = 'tools.fraud_check') => { const u = await me(); if (!can(u, perm)) throw new ApiError(403, perm === 'tools.fraud_check' ? '沒有「智慧防詐查詢」權限，請聯絡系統管理員' : '沒有「審核防詐通報」權限', { code: 'FORBIDDEN' }); return u; };
  return {
    async lookup(number) {
      await delay(500); const u = await guard();
      const p = normalizeMock(number);
      if (!p) throw new ApiError(422, '號碼格式不正確：請輸入台灣手機（09 開頭）、市話（含區碼）或含國碼的國際號碼', { code: 'BAD_NUMBER' });
      const f = store(); const now = Date.now();
      const mine = f.log.filter((x) => x.userId === u.id && x.at > now - DAY);
      if (mine.filter((x) => x.at > now - 60e3).length >= 10) throw new ApiError(429, '查詢太頻繁，請 1 分鐘後再試', { code: 'RATE_MINUTE' });
      if (mine.length >= 50) throw new ApiError(429, '今天的查詢次數已達上限（每人每日 50 次），請明天再試', { code: 'RATE_DAY' });
      const cache = f.lookups[p.e164]; const fresh = cache && cache.expiresAt > now;
      let wallet = null;
      if (!fresh) {
        const evidence = DEMO[p.e164] || [];
        wallet = walletOps.charge(u.id, 'fraud', 0.01, evidence.length ? 0.0095 : 0.008); // 搜尋 1 credit＋有結果時 AI 分類
        f.lookups[p.e164] = { evidence, searchedAt: new Date(now).toISOString(), expiresAt: now + 7 * DAY };
      }
      f.log.push({ userId: u.id, at: now, cached: !!fresh, usd: fresh ? null : (DEMO[p.e164] ? 0.0095 : 0.008) });
      persist();
      const c = f.lookups[p.e164]; const rep = reportsOf(f, p.e164); const r = score(c.evidence, rep);
      const types = [...new Set([...c.evidence.filter((e) => e.fraud && e.type).map((e) => e.type), ...rep.categories])];
      return {
        number: p, level: r.level, levelLabel: LEVEL_LABEL[r.level], score: r.score, reports: { approved: rep.approved, disputes: rep.disputes, pending: rep.pending },
        types: types.map((t) => ({ key: t, label: CATEGORY_LABEL[t] })), evidence: c.evidence.filter((e) => e.fraud).map((e) => ({ ...e, stale: Date.now() - Date.parse(e.date || 0) > 365 * DAY })),
        related: 0, signals: r.signals, conclusion: conclusion(r.level, r.signals), searchedAt: c.searchedAt, cached: !!fresh, expiresAt: new Date(c.expiresAt).toISOString(),
        searchError: null, wallet, preview: true,
        notes: ['來電號碼可能被偽造，顯示的號碼不一定是實際撥打者。', '門號可能已重新分配給他人，較舊的紀錄僅供參考。'],
      };
    },
    async report({ e164, kind, category = null, note = '' }) {
      await delay(150); const u = await guard(); const f = store(); const n = String(note || '').trim();
      if (!/^\+[1-9]\d{6,14}$/.test(e164 || '')) throw new ApiError(422, '號碼格式不正確', { code: 'BAD_NUMBER' });
      if (!['report', 'dispute'].includes(kind)) throw new ApiError(422, '類型不正確', { code: 'BAD_KIND' });
      if (kind === 'report' && !CATEGORY_LABEL[category]) throw new ApiError(422, '請選擇詐騙類型', { code: 'BAD_CATEGORY' });
      if (kind === 'dispute' && !n) throw new ApiError(422, '請說明為什麼這筆紀錄有誤', { code: 'NEED_NOTE' });
      if (n.length > 300) throw new ApiError(422, '說明最多 300 字', { code: 'NOTE_TOO_LONG' });
      if (f.reports.some((r) => r.reporter === u.id && r.e164 === e164 && r.kind === kind && r.status !== 'rejected' && r.createdAt > Date.now() - 30 * DAY))
        throw new ApiError(409, kind === 'report' ? '你已通報過這個號碼（30 天內只能通報 1 次）' : '你已申訴過這個號碼，審核中', { code: 'DUPLICATE' });
      if (f.reports.filter((r) => r.reporter === u.id && r.createdAt > Date.now() - DAY).length >= 10) throw new ApiError(429, '今天的通報次數已達上限（每人每日 10 次）', { code: 'RATE_DAY' });
      const id = `fr${Math.random().toString(36).slice(2, 10)}`;
      f.reports.push({ id, e164, kind, category: kind === 'report' ? category : null, note: n || null, reporter: u.id, status: 'pending', createdAt: Date.now() });
      persist(); return { ok: true, id, status: 'pending' };
    },
    async reviewList(status = 'pending') {
      await delay(100); const u = await guard('tools.fraud_review'); const f = store();
      return f.reports.filter((r) => !status || r.status === status).sort((a, b) => b.createdAt - a.createdAt).map((r) => ({
        id: r.id, e164: r.e164, kind: r.kind, category: r.category, note: r.note, status: r.status, review_note: r.reviewNote || null, created_at: new Date(r.createdAt).toISOString(),
        reviewed_at: r.reviewedAt ? new Date(r.reviewedAt).toISOString() : null, reporter_name: userName(r.reporter), reviewer_name: r.reviewedBy ? userName(r.reviewedBy) : null, mine: r.reporter === u.id,
        approved_reports: f.reports.filter((o) => o.e164 === r.e164 && o.kind === 'report' && o.status === 'approved').length,
      }));
    },
    async review(id, status, note = '') {
      await delay(120); const u = await guard('tools.fraud_review'); const f = store();
      if (!['approved', 'rejected'].includes(status)) throw new ApiError(422, '審核結果不正確', { code: 'BAD_STATUS' });
      const r = f.reports.find((x) => x.id === id);
      if (!r) throw new ApiError(404, '找不到這筆通報', { code: 'NOT_FOUND' });
      if (r.reporter === u.id) throw new ApiError(403, '不能審核自己提出的通報', { code: 'OWN_REPORT' });
      if (r.status !== 'pending') throw new ApiError(409, '這筆通報已審核過', { code: 'ALREADY_REVIEWED' });
      Object.assign(r, { status, reviewNote: String(note || '').trim().slice(0, 200) || null, reviewedBy: u.id, reviewedAt: Date.now() });
      persist(); return { ok: true, status };
    },
  };
}
