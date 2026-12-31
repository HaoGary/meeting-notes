// 規則引擎：AI 只負責判斷「這筆結果是否在說該號碼涉詐、類型、原因」，分數與等級由程式計算
// - 來源分三類：官方（政府網域）、第三方公開網頁、使用者通報（送出即計入、同一人只算一次）
// - 同一網域只算一次；超過 1 年的外部資料權重減半並標示
// - 查無資料或沒有涉詐證據 → 「資料不足」，永遠不顯示「安全」
// 外部服務（搜尋、AI）失敗：流程會退點並改用其他資料
export class SearchError extends Error { constructor(message: string, public code: string) { super(message); } }

export type Evidence = { url: string; domain: string; title: string; date: string | null; category: 'official' | 'third_party'; fraud: boolean; type: string | null; reason: string | null; stale?: boolean };
export type Reports = { approved: number; disputes: number; pending: number; categories: string[] };
export type Level = 'high' | 'medium' | 'low' | 'insufficient';

export const LEVEL_LABEL: Record<Level, string> = { high: '高風險', medium: '中風險', low: '低風險訊號', insufficient: '資料不足' };
export const CATEGORY_LABEL: Record<string, string> = {
  impersonation: '假冒機關／親友', investment: '假投資', shopping: '假網購／解除分期', loan: '假貸款', romance: '假交友',
  phishing: '釣魚簡訊／連結', harassment: '騷擾／推銷', other: '其他',
};
export const FRAUD_TYPES = Object.keys(CATEGORY_LABEL);
const OFFICIAL = /(^|\.)gov\.tw$|(^|\.)police\.gov\.tw$|^165\.npa\.gov\.tw$/;

export const domainOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
export const categoryOf = (domain: string): Evidence['category'] => (OFFICIAL.test(domain) ? 'official' : 'third_party');
export const isStale = (date: string | null, now = Date.now()) => !!date && Number.isFinite(Date.parse(date)) && now - Date.parse(date) > 365 * 864e5;

// 同網域去重：保留涉詐的、較新的那筆
export function dedupe(list: Evidence[]) {
  const by = new Map<string, Evidence>();
  for (const e of list) {
    const cur = by.get(e.domain);
    if (!cur || (e.fraud && !cur.fraud) || (e.fraud === cur.fraud && (e.date || '') > (cur.date || ''))) by.set(e.domain, e);
  }
  return [...by.values()];
}

export function score(evidence: Evidence[], reports: Reports, now = Date.now()) {
  const ev = dedupe(evidence).map((e) => ({ ...e, stale: isStale(e.date, now) }));
  const w = (e: Evidence & { stale: boolean }) => (e.stale ? 0.5 : 1);
  const off = ev.filter((e) => e.fraud && e.category === 'official');
  const third = ev.filter((e) => e.fraud && e.category === 'third_party').sort((a, b) => w(b) - w(a)).slice(0, 3);
  let s = 0;
  s += Math.min(80, off.reduce((n, e) => n + 70 * w(e), 0)); // 一筆有效的官方紀錄即為高風險
  s += third.reduce((n, e) => n + 20 * w(e), 0);
  s += Math.min(40, reports.approved * 10);
  s -= Math.min(45, reports.disputes * 15);
  s = Math.max(0, Math.min(100, Math.round(s)));
  const signals = off.length + third.length + reports.approved;
  const level: Level = !signals ? 'insufficient' : s >= 70 ? 'high' : s >= 40 ? 'medium' : 'low';
  const types = [...new Set([...ev.filter((e) => e.fraud && e.type).map((e) => e.type as string), ...reports.categories])].filter((t) => CATEGORY_LABEL[t]);
  return { level, score: level === 'insufficient' ? null : s, evidence: ev, types, signals: { official: off.length, thirdParty: third.length, reports: reports.approved, disputes: reports.disputes } };
}

// 沒有 AI 時的保守判斷：結果同時含有號碼與涉詐字詞才算涉詐（類型不明）
const FRAUD_WORDS = /詐騙|詐欺|涉詐|假冒|釣魚|騙子|165|反詐|scam|fraud/i;
export const keywordFraud = (text: string, variants: string[]) => FRAUD_WORDS.test(text) && variants.some((v) => text.replace(/[\s-]/g, '').includes(v.replace(/[\s-]/g, '')));

// 程式產生的結論（AI 沒有啟用或失敗時使用）；不得誇大
export function fallbackSummary(level: Level, sig: { official: number; thirdParty: number; reports: number; disputes: number }) {
  if (level === 'insufficient') return { summary: '目前查無足夠的公開涉詐資料，這不代表號碼安全。', advice: '若對方要求轉帳、提供帳號密碼或驗證碼，請先掛斷，再撥打 165 查證。' };
  const parts = [sig.official && `${sig.official} 筆官方紀錄`, sig.thirdParty && `${sig.thirdParty} 個網站的公開資訊`, sig.reports && `${sig.reports} 筆審核通過的使用者通報`].filter(Boolean).join('、');
  return {
    summary: `有 ${parts}提到這個號碼涉及詐騙${sig.disputes ? `；另有 ${sig.disputes} 筆申訴認為紀錄有誤` : ''}。`,
    advice: level === 'high' ? '建議不要回撥或依指示操作，必要時撥打 165 或 110。' : '請提高警覺，不要提供個資或轉帳，先撥打 165 查證。',
  };
}
