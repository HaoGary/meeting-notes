// 智慧防詐查詢（預覽模式）：規則同 Edge Function fraud-check 與 migration 20270112090000_fraud_check.sql
// - 不連線 Tavily、Gemini：外部證據為示範資料（標示「示範」），其餘號碼一律「資料不足」
// - 號碼解析：預覽模式只支援常見寫法（正式版用 libphonenumber）
// - 未快取的查詢扣 AI 點數；快取 7 天；限流每分鐘 10、每日 50；通報送出即計分，30 天內同號碼 1 次、每日 10 次
// - 簡訊分析：規則同 lib/text.ts；預覽模式不呼叫 AI、不扣點
// - 網址查詢：規則同 lib/url.ts；政府清單只放兩筆取自數位產業署公開資料的真實網域；不查 RDAP、不搜尋、不扣點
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

// ── 網址（同 supabase/functions/fraud-check/lib/url.ts）──
const MODA_DEMO = { 'tobuyersepc24.com': { label: '連至PChome 24H購物網站首頁', listedOn: '2023-06-29' }, 'newebpay55.democrat': { label: '疑似假冒藍新科技股份有限公司', listedOn: '2026-10-08' } };
const TWO_PART = /\.(com|net|org|gov|edu|idv|mil|co|ac|or|ne|go|gob|nic)\.[a-z]{2}$/;
const registrable = (h) => { const p = h.split('.'); return p.length <= 2 ? h : p.slice(TWO_PART.test(h) ? -3 : -2).join('.'); };
export function parseUrlMock(input) {
  let s = String(input ?? '').trim().replace(/^[<"'（(]+|[>"'）)。，,]+$/g, '');
  if (!s || s.length > 2048 || /\s/.test(s)) return null;
  s = s.replace(/^hxxps?/i, (m) => m.replace(/x/gi, 't')).replace(/\[\.\]/g, '.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  let u; try { u = new URL(s); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  if (!isIp && (!host.includes('.') || !/^[a-z0-9.-]+$/.test(host))) return null;
  return { input: String(input).slice(0, 300), href: `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname.slice(0, 120)}`, host, hostUnicode: host, domain: isIp ? host : registrable(host), isIp,
    scheme: u.protocol.replace(':', ''), hasAt: /^[a-z]+:\/\/[^/]*@/i.test(s), punycode: host.split('.').some((x) => x.startsWith('xn--')) };
}
const candidates = (p) => { if (p.isIp) return [p.host]; const parts = p.host.split('.'); const min = p.domain.split('.').length; return parts.slice(0, parts.length - min + 1).map((_, i) => parts.slice(i).join('.')); };
const SHORTENERS = new Set(['bit.ly', 'reurl.cc', 'tinyurl.com', 'pse.is', 'lihi.cc', 'ppt.cc', 'goo.gl', 't.co', 'is.gd', 'cutt.ly', 'rebrand.ly', 'shorturl.at', 'tiny.cc', 'ow.ly', 'rb.gy', 's.id', 'lurl.cc']);
const ABUSED_TLD = new Set(['top', 'xyz', 'shop', 'vip', 'icu', 'buzz', 'cyou', 'cfd', 'sbs', 'click', 'link', 'rest', 'live', 'online', 'site', 'store', 'fun', 'monster', 'bond', 'lol', 'win', 'work', 'support', 'help', 'cc', 'ws', 'tk', 'ml', 'ga', 'cf', 'gq']);
const BRANDS = [
  ['PChome', /pchome|pc24h|24hpc/, ['pchome.com.tw']], ['蝦皮', /shopee|shoppe/, ['shopee.tw', 'shopee.com']], ['momo', /momoshop|momo-?buy/, ['momoshop.com.tw']],
  ['中華郵政', /post-?gov|chunghwa-?post|twpost|taiwan-?post|postserv/, ['post.gov.tw']], ['監理服務', /mvdis|thb-?gov|fine-?pay/, ['mvdis.gov.tw', 'thb.gov.tw']],
  ['LINE', /line-?(me|login|pay|tw)|linepay/, ['line.me']], ['Apple', /apple-?id|icloud-?|appleid/, ['apple.com', 'icloud.com']], ['中國信託', /ctbc/, ['ctbcbank.com', 'ctbc.com.tw']],
  ['國泰世華', /cathaybk|cathay-?bank/, ['cathaybk.com.tw']], ['玉山銀行', /esunbank|e-?sun/, ['esunbank.com', 'esunbank.com.tw']], ['證券交易所', /twse/, ['twse.com.tw']], ['藍新金流', /newebpay/, ['newebpay.com']],
];
function urlSignals(p) {
  const out = []; const tld = p.host.split('.').pop();
  if (p.isIp) out.push({ key: 'ip', label: '直接使用 IP 位址', detail: '正規網站很少用 IP 位址當網址', weight: 20 });
  if (p.punycode) out.push({ key: 'punycode', label: '國際化網域（可能用相似字元）', detail: `實際網域為 ${p.host}`, weight: 25 });
  if (p.hasAt) out.push({ key: 'at', label: '網址含有 @ 混淆', detail: '@ 前面的文字會被忽略，實際前往後面的網域', weight: 20 });
  if (!p.isIp && SHORTENERS.has(p.domain)) out.push({ key: 'shortener', label: '短網址', detail: '看不到實際目的地，請勿直接點開', weight: 10 });
  if (!p.isIp && ABUSED_TLD.has(tld) && !SHORTENERS.has(p.domain)) out.push({ key: 'tld', label: `常被濫用的網域尾碼（.${tld}）`, detail: '不代表一定是詐騙，但需提高警覺', weight: 10 });
  if (!p.isIp && p.host.split('.').length - p.domain.split('.').length >= 3) out.push({ key: 'subdomain', label: '子網域層數過多', detail: p.host, weight: 10 });
  const flat = p.host.replace(/\./g, '-');
  const b = BRANDS.find(([, re, off]) => re.test(flat) && !off.some((d) => p.host === d || p.host.endsWith(`.${d}`)));
  if (b) out.push({ key: 'brand', label: `疑似仿冒「${b[0]}」`, detail: `網址含有品牌名稱，但不是官方網域（${b[2].join('、')}）`, weight: 30 });
  return out;
}

// ── 簡訊（同 lib/text.ts）──
const URL_RE = /\b(?:(?:https?|hxxps?):\/\/[^\s<>"'，。、）)]+|(?:[a-z0-9-]+\.)+(?:com|net|org|tw|cc|top|xyz|shop|vip|info|me|io|co|app|link|click|live|site|online|store|icu|buzz|cyou|asia|biz|cn|hk|jp)(?:\/[^\s<>"'，。、）)]*)?)/gi;
const PHONE_RE = /(?:\+?886[\s-]?|0)(?:9\d{2}[\s-]?\d{3}[\s-]?\d{3}|[2-8][\s-]?\d{3,4}[\s-]?\d{4})|\b0800[\s-]?\d{3}[\s-]?\d{3}\b/g;
const maskText = (text) => {
  const tag = new Map();
  return text.slice(0, 2000).replace(URL_RE, (u) => { const p = parseUrlMock(u); return p ? `〔網址:${p.host}〕` : '〔網址〕'; })
    .replace(/[A-Z][12]\d{8}/g, '〔身分證〕').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '〔Email〕')
    .replace(PHONE_RE, (p) => { const k = p.replace(/[\s-]/g, ''); if (!tag.has(k)) tag.set(k, `〔電話${String.fromCharCode(65 + tag.size)}〕`); return tag.get(k); })
    .replace(/\d[\d\s-]{9,}\d/g, '〔帳號〕');
};
const RULES = [
  ['transfer', '要求轉帳、匯款或操作 ATM', 'other', /轉帳|匯款|匯到|ATM|網銀|操作提款機|儲值|入金/], ['otp', '索取驗證碼或密碼', 'phishing', /驗證碼|OTP|簡訊碼|密碼|安全碼|卡片背面/],
  ['installment', '解除分期付款／設定錯誤', 'shopping', /解除分期|分期付款.{0,6}(錯誤|設定)|重複扣款|升級.{0,4}(VIP|會員).{0,6}扣款|設定錯誤/],
  ['authority', '自稱檢警、法院或監管帳戶', 'impersonation', /檢察官|地檢署|法院|警察局|偵查|涉案|洗錢|監管帳戶|凍結|拘票|通緝/],
  ['invest', '保證獲利或投資群組', 'investment', /保證獲利|穩賺|零風險|高報酬|飆股|老師帶|投資群|股票群|內線|出金|保證金|虛擬貨幣|USDT/],
  ['giftcard', '要求購買遊戲點數或禮物卡', 'other', /遊戲點數|點數卡|MyCard|GASH|禮物卡|Apple ?Gift|Google ?Play ?卡/i],
  ['parcel', '包裹異常或補繳費用', 'phishing', /包裹.{0,8}(異常|無法|退回|滯留)|補繳|運費不足|地址.{0,4}(錯誤|不完整)|關稅/],
  ['account', '帳戶異常、即將停用', 'phishing', /帳戶.{0,6}(異常|凍結|停用|鎖定)|帳號.{0,6}(異常|停用|驗證)|重新驗證|即將(停用|失效|到期)/],
  ['prize', '中獎、退稅或補助', 'phishing', /中獎|得獎|領獎|退稅|退款|補助金|紓困|普發/], ['loan', '免審核貸款或先付手續費', 'loan', /免審核|免保人|快速撥款|低利貸|貸款.{0,8}(手續費|保證金|代辦)|信用瑕疵/],
  ['urgent', '製造急迫感或要求保密', 'other', /立即|馬上|今天內|24小時內|逾期|否則|不要告訴|保密|別跟家人/], ['moveapp', '要求改用 LINE 或加好友私聊', 'romance', /加(我)?(LINE|賴|好友)|LINE ?ID|私訊|加入群組|換個平台/i],
  ['family', '冒充親友急需用錢', 'impersonation', /換(新)?號碼|猜猜我是誰|我是你.{0,2}(兒子|女兒|朋友|同學)|急需用錢|借我/], ['link', '要求點擊連結登入', 'phishing', /點(擊|選)?(以下|下方)?連結|請登入|登入.{0,4}(驗證|更新)|點此/],
];
const ruleFlags = (m) => RULES.map(([key, label, type, re]) => { const x = re.exec(m); if (!x) return null; const i = Math.max(0, x.index - 12); return { key, label, type, quote: m.slice(i, x.index + x[0].length + 12).replace(/\s+/g, ' ').trim() }; }).filter(Boolean);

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
  const limit = (f, u) => {
    const now = Date.now(); const mine = f.log.filter((x) => x.userId === u.id && x.at > now - DAY);
    if (mine.filter((x) => x.at > now - 60e3).length >= 10) throw new ApiError(429, '查詢太頻繁，請 1 分鐘後再試', { code: 'RATE_MINUTE' });
    if (mine.length >= 50) throw new ApiError(429, '今天的查詢次數已達上限（每人每日 50 次），請明天再試', { code: 'RATE_DAY' });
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
        throw new ApiError(409, kind === 'report' ? '你已通報過這個號碼（30 天內只能通報 1 次）' : '你已申訴過這個號碼（30 天內只能申訴 1 次）', { code: 'DUPLICATE' });
      if (f.reports.filter((r) => r.reporter === u.id && r.createdAt > Date.now() - DAY).length >= 10) throw new ApiError(429, '今天的通報次數已達上限（每人每日 10 次）', { code: 'RATE_DAY' });
      const id = `fr${Math.random().toString(36).slice(2, 10)}`;
      f.reports.push({ id, e164, kind, category: kind === 'report' ? category : null, note: n || null, reporter: u.id, status: 'approved', createdAt: Date.now() });
      persist(); return { ok: true, id, status: 'approved' };
    },
    async url(input) {
      await delay(400); const u = await guard(); const f = store(); limit(f, u);
      const p = parseUrlMock(input);
      if (!p) throw new ApiError(422, '網址格式不正確：請貼上完整網址或網域（例如 example.com）', { code: 'BAD_URL' });
      const hit = candidates(p).map((d) => (MODA_DEMO[d] ? { domain: d, ...MODA_DEMO[d] } : null)).filter(Boolean);
      const signals = urlSignals(p);
      let s = (hit.length ? 80 : 0) + signals.reduce((n, x) => n + x.weight, 0); s = Math.min(100, s);
      const level = !hit.length && !signals.length ? 'insufficient' : s >= 70 ? 'high' : s >= 40 ? 'medium' : 'low';
      f.log.push({ userId: u.id, at: Date.now(), cached: true, kind: 'url', level }); persist();
      return {
        url: { input: p.input, href: p.href, host: p.host, hostUnicode: p.hostUnicode, domain: p.domain, scheme: p.scheme },
        level, levelLabel: LEVEL_LABEL[level], score: level === 'insufficient' ? null : s,
        blocklist: hit.map((b) => ({ domain: b.domain, source: 'moda', sourceLabel: '數位產業署停止解析網址清單', sourcePage: 'https://data.gov.tw/dataset/165027', label: b.label, listedOn: b.listedOn })),
        signals, registered: null, rdapError: '預覽模式不查詢網域註冊日期', evidence: [],
        conclusion: { summary: level === 'insufficient' ? '政府涉詐網址清單與網址特徵都沒有發現異常，但這不代表網站安全。' : hit.length ? '這個網域在「數位產業署停止解析網址清單」中，已被政府停止解析。' : `網址有 ${signals.length} 項可疑特徵。`,
          advice: level === 'high' ? '請不要開啟或輸入任何資料；若已輸入帳密或卡號，請立即聯絡銀行並撥打 165。' : level === 'insufficient' ? '仍請確認網址拼字與官方網站一致，不要在不明網站輸入帳密或卡號。' : '請先透過官方 App 或自行輸入官方網址查證，不要從簡訊連結登入。' },
        searchedAt: new Date().toISOString(), cached: false, searchError: '預覽模式不搜尋公開資料，只比對示範清單與網址特徵', wallet: null, preview: true,
        sources: [{ source: 'moda', label: '數位產業署停止解析網址清單', syncedAt: null, rows: Object.keys(MODA_DEMO).length, error: '預覽模式只有 2 筆示範資料' }],
        notes: ['系統不會開啟被查詢的網站，只分析網址本身與公開資料。', p.scheme === 'http' ? '這個網址沒有使用 https 加密連線。' : null].filter(Boolean),
      };
    },
    async text(input) {
      await delay(400); const u = await guard(); const f = store();
      const text = String(input ?? '').trim();
      if (text.length < 4) throw new ApiError(422, '請貼上簡訊或對話內容', { code: 'EMPTY_TEXT' });
      if (text.length > 2000) throw new ApiError(422, '內容最多 2000 字，請只貼上可疑的部分', { code: 'TEXT_TOO_LONG' });
      limit(f, u);
      const masked = maskText(text); const flags = ruleFlags(masked);
      const urls = [...new Set((text.match(URL_RE) || []).map(parseUrlMock).filter(Boolean).map((p) => p.href))].slice(0, 5).map(parseUrlMock);
      const phones = [...new Set((text.match(PHONE_RE) || []).map((x) => x.replace(/[\s-]/g, '')))].slice(0, 5).map((raw) => { const p = normalizeMock(raw); return p && { raw, e164: p.e164, national: p.national, reports: reportsOf(f, p.e164).approved }; }).filter(Boolean);
      const blocked = urls.map((p) => ({ href: p.href, host: p.host, blocked: candidates(p).some((d) => MODA_DEMO[d]) ? '數位產業署停止解析網址清單' : null }));
      const nb = blocked.filter((x) => x.blocked).length; const np = phones.filter((x) => x.reports > 0).length;
      let s = Math.min(60, flags.length * 15) + (nb ? 80 : 0) + (np ? 20 : 0); s = Math.min(100, s);
      const level = !(flags.length + nb + np) ? 'insufficient' : s >= 70 ? 'high' : s >= 40 ? 'medium' : 'low';
      const types = [...new Set(flags.map((x) => x.type).filter((t) => t !== 'other'))];
      f.log.push({ userId: u.id, at: Date.now(), cached: true, kind: 'text', level, tactics: types }); persist();
      return {
        level, levelLabel: LEVEL_LABEL[level], score: level === 'insufficient' ? null : s, types: types.map((t) => ({ key: t, label: CATEGORY_LABEL[t] })),
        flags: flags.map(({ key, label, quote }) => ({ key, label, quote })), ai: null,
        conclusion: level === 'insufficient' ? { summary: '沒有發現常見的詐騙特徵，但這不代表訊息安全。', advice: '若對方要求轉帳、提供驗證碼或點連結登入，請先撥打 165 查證。', ai: false }
          : { summary: `訊息出現 ${flags.length} 項常見詐騙特徵：${flags.slice(0, 3).map((x) => x.label).join('、')}${flags.length > 3 ? '等' : ''}。`, advice: level === 'high' ? '很可能是詐騙，請不要回覆、點連結或轉帳，可撥打 165 查證。' : '請提高警覺，先透過官方管道查證，不要提供個資或轉帳。', ai: false },
        urls: blocked, phones, aiError: '預覽模式不呼叫 AI，只用規則判斷', wallet: null, preview: true,
        notes: ['原文不會保存，送 AI 分析前已遮蔽電話、帳號、身分證與 Email。', 'AI 判讀僅供參考，請以官方查證為準。'],
      };
    },
    async trends() {
      await delay(80); const u = await guard();
      if (u.roleId !== 'admin') throw new ApiError(403, '只有系統管理員可以查看手法統計', { code: 'FORBIDDEN' });
      const rows = store().log.filter((x) => x.kind === 'text' && x.at > Date.now() - 30 * DAY);
      const levels = {}; const tac = {};
      for (const r of rows) { levels[r.level] = (levels[r.level] || 0) + 1; for (const t of r.tactics || []) tac[t] = (tac[t] || 0) + 1; }
      return { total: rows.length, levels, tactics: Object.entries(tac).map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count), notes: [] };
    },
    // 通報紀錄：某號碼／自己的／全部（系統管理員）；通報人姓名只給系統管理員
    async records({ e164 = null, scope = 'mine', limit = 100 } = {}) {
      await delay(80); const u = await guard(); const f = store(); const admin = u.roleId === 'admin';
      if (!e164 && scope === 'all' && !admin) throw new ApiError(403, '只有系統管理員可以查看全部通報', { code: 'FORBIDDEN' });
      return f.reports.filter((r) => r.status !== 'rejected' && (e164 ? r.e164 === e164 : scope === 'all' ? true : r.reporter === u.id))
        .sort((a, b) => b.createdAt - a.createdAt).slice(0, limit)
        .map((r) => ({ id: r.id, e164: r.e164, kind: r.kind, category: r.category, note: r.note, created_at: new Date(r.createdAt).toISOString(), mine: r.reporter === u.id, reporter_name: admin ? userName(r.reporter) : null }));
    },
  };
}
