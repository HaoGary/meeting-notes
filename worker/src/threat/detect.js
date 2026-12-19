// 威脅事件偵測（程式判斷，不經 AI）
// 1. 功能變化：比對同一專案歷次分析的功能檢核（ca_results agent = function），只計「穩定的升級」（見 detectFeatureEvents）
//    未發現 → 部分／有（feature_added）、部分 → 有（feature_upgraded）；只看競品（不含我方網站）
//    事件日期無法精確得知：以前後兩次分析的日期為推估區間（date_estimated）
// 2. 市場變化：已確認產業的電子發票金額年增率明顯下滑（官方統計，confirmed）
import { FUNCTION_METHOD } from '../agents/function.js';

const RANK = { not_found: 0, partial: 1, yes: 2 };
const VALUE_TEXT = { not_found: '未發現', partial: '部分提供', yes: '有' };
export const DECLINE = { yoyPeriod: -0.10, yoyMonth: -0.15 }; // 年增率低於此值列為市場衰退事件
const day = (t) => (t ? new Date(t).toISOString().slice(0, 10) : null);

/**
 * history: [{ run_no, site_id, data, created_at }]（agent = function、run_no ≥ 1）
 * AI 功能判定在不同次分析間會有起伏（例如 部分→未發現→部分），所以只認「穩定的升級」：
 *   第 i 次達到某個值 v，且之前每一次都低於 v（以前從未達到過）、之後每一次都維持 ≥ v
 *   之後至少還有 1 次分析 → 已確認；第 i 次就是最新一次 → 潛在
 *   同一網站、同一功能、同一個值只產生 1 個事件；曾經達到又退回的值不列（判定不穩定）
 * 只比對判定方式相同（data.method = FUNCTION_METHOD）的分析；0.25.1 以前的分析沒有標記，不納入
 * pageTimes（Map pageId → 最後擷取時間）：提供時只認「同一頁面重新擷取後才看到的變化」
 *   新結果的依據頁面必須在前一次分析就已看到（前一次的 inputPages），且在前一次分析之後重新擷取過；
 *   否則是擷取範圍變化（新補的截圖、新擷取的頁面）或同一份截圖的判定起伏，不是競品改版
 */
export function detectFeatureEvents({ history, sites, pagesById = new Map(), method = FUNCTION_METHOD, pageTimes = null }) {
  const changed = (prev, cur) => {
    if (!pageTimes) return true;
    const before = new Set(prev.run.data.inputPages || []); const at = new Date(prev.run.created_at).getTime();
    return (cur.f.evidence || []).some((e) => before.has(e.pageId) && pageTimes.get(e.pageId) && new Date(pageTimes.get(e.pageId)).getTime() > at);
  };
  const out = [];
  for (const site of sites.filter((s) => !s.is_own)) {
    const runs = history.filter((r) => r.site_id === site.id && Array.isArray(r.data?.features) && !r.data?.insufficient && r.data.method === method).sort((a, b) => a.run_no - b.run_no);
    if (runs.length < 2) continue;
    const names = [...new Set(runs.flatMap((r) => r.data.features.map((f) => f.name)))];
    for (const name of names) {
      const series = runs.map((r) => ({ run: r, f: r.data.features.find((x) => x.name === name) })).filter((x) => x.f && x.f.value in RANK);
      let yesAt = -1;
      for (const v of ['yes', 'partial']) {
        const i = series.findIndex((x) => RANK[x.f.value] >= RANK[v]);
        if (i < 1) continue; // 第一次分析就有，或從未達到
        if (series.slice(i).some((x) => RANK[x.f.value] < RANK[v])) continue; // 之後又退回：判定不穩定
        if (v === 'yes') yesAt = i;
        else if (i === yesAt) continue; // 未發現→有 只產生 1 個事件
        const prev = series[i - 1]; const cur = series[i]; const next = series[i + 1] || null;
        if (!changed(prev, cur)) continue; // 擷取範圍變化或判定起伏：不列為競品事件
        const before = prev.f.value; const after = v; // 顯示穩定維持的值（這次判定較高但之後退回的不採用）
        const kind = before === 'not_found' ? 'feature_added' : 'feature_upgraded';
        const evidence = (cur.f.evidence || []).map((e) => {
          const pg = pagesById.get(e.pageId);
          return { type: 'page', pageId: e.pageId, label: pg?.title || pg?.path || '擷取頁面', url: pg?.url || null, path: pg?.path || null, fetchedAt: cur.run.created_at, tier: 5 };
        });
        out.push({
          site_id: site.id, source_key: 'run_diff', kind, subject: `feature:${name}`,
          title: kind === 'feature_added' ? `${site.name} 新增「${name}」` : `${site.name} 的「${name}」由部分提供變為完整提供`,
          before_value: VALUE_TEXT[before], after_value: VALUE_TEXT[after],
          detail: { feature: name, category: cur.f.category || null, observed: cur.f.detail || '', fromRun: prev.run.run_no, toRun: cur.run.run_no, confirmedRun: next?.run.run_no || null, laterRuns: series.length - i - 1, magnitude: before === 'not_found' && after === 'yes' ? 'full' : 'partial' },
          occurred_from: day(prev.run.created_at), occurred_at: day(cur.run.created_at), date_estimated: true, status: next ? 'confirmed' : 'potential', evidence,
          fingerprint: `feat:${site.id}:${name}:${v}`,
        });
      }
    }
  }
  return out;
}

const monthEnd = (ym) => { const m = /^(\d{4})-(\d{2})/.exec(String(ym || '')); if (!m) return null; return new Date(Date.UTC(+m[1], +m[2], 0)).toISOString().slice(0, 10); };
const pct = (n) => `${(n * 100).toFixed(1)}%`;

/** industries: store.marketMetrics 的結果 [{ code, name, overview }] */
export function detectMarketEvents({ industries, now = new Date() }) {
  const out = [];
  for (const ind of industries || []) {
    const o = ind.overview || {};
    if (!o.hasData) continue;
    const hits = [];
    if (o.yoyPeriod != null && o.yoyPeriod <= DECLINE.yoyPeriod) hits.push(`近 12 個月年增率 ${pct(o.yoyPeriod)}`);
    if (o.yoyMonth != null && o.yoyMonth <= DECLINE.yoyMonth) hits.push(`最新月（${o.latestMonth}）年增率 ${pct(o.yoyMonth)}`);
    if (!hits.length) continue;
    const period = o.latestMonth || o.period?.to || null;
    out.push({
      site_id: null, source_key: 'einvoice', kind: 'market_decline', subject: `market:${ind.code}:decline`,
      title: `${ind.name} 電子發票金額明顯下滑`, before_value: null, after_value: hits.join('；'),
      detail: { industry: ind.code, industryName: ind.name, yoyPeriod: o.yoyPeriod ?? null, yoyMonth: o.yoyMonth ?? null, period: o.period || null, magnitude: Math.min(o.yoyPeriod ?? 0, o.yoyMonth ?? 0) <= -0.2 ? 'full' : 'partial',
        note: '電子發票口徑，不等於營業額或市場規模' },
      occurred_from: null, occurred_at: monthEnd(period), date_estimated: false, status: 'confirmed',
      evidence: [{ type: 'dataset', label: '財政部電子發票開放資料', url: 'https://www.einvoice.nat.gov.tw/portal/ods/ODS318E/einvoice_open_data', period: o.period ? `${o.period.from}～${o.period.to}` : period, fetchedAt: now.toISOString(), tier: 5 }],
      fingerprint: `mkt:${ind.code}:decline:${period || 'na'}`,
    });
  }
  return out;
}

// 3. 新進入者：稅籍登記設立日期（mk_new_entrants）
//    產業近 12 個月新設立家數 ÷ 前 12 個月，再除以全部行業同期比值（相對指數）≥ ENTRANTS.index，且近 12 個月 ≥ ENTRANTS.minRecent 家
//    稅籍資料只含營業中店家，前 12 個月偏少；以全部行業同期比值相除抵銷大部分偏差（初始門檻，需以實際資料調整）
export const ENTRANTS = { index: 1.15, minRecent: 30, strong: 1.5 };
export function detectEntrantEvents({ entrants, names = {}, now = new Date() }) {
  const out = [];
  for (const e of entrants || []) {
    if (!e?.hasData || e.index == null || e.index < ENTRANTS.index || (e.recent || 0) < ENTRANTS.minRecent) continue;
    const p = e.period || {};
    const name = names[e.code] || e.code;
    const cities = (e.topCities || []).map((c) => `${c.city} ${c.recent} 家`).join('、');
    out.push({
      site_id: null, source_key: 'tax_registry', kind: 'new_registrations', subject: `market:${e.code}:entrants`,
      title: `${name} 新設立家數增加得比整體快`,
      before_value: `前 12 個月 ${e.previous} 家`, after_value: `近 12 個月 ${e.recent} 家（相對整體 ${Number(e.index).toFixed(2)} 倍）`,
      detail: { industry: e.code, industryName: name, recent: e.recent, previous: e.previous, ratio: e.ratio, baseline: e.baseline, index: e.index, topCities: e.topCities || [], period: p,
        magnitude: e.index >= ENTRANTS.strong ? 'full' : 'partial', note: `稅籍登記設立日期，只含營業中店家；相對指數＝產業比值 ÷ 全部行業比值${cities ? `；新設立最多：${cities}` : ''}` },
      occurred_from: p.recentFrom ? `${p.recentFrom}-01` : null, occurred_at: monthEnd(p.recentTo), date_estimated: false, status: 'confirmed',
      evidence: [{ type: 'dataset', label: '全國營業(稅籍)登記資料集', url: 'https://data.gov.tw/dataset/9400', period: p.recentFrom ? `${p.recentFrom}～${p.recentTo}` : null, fetchedAt: now.toISOString(), tier: 5 }],
      fingerprint: `ent:${e.code}:${p.recentTo || e.statDate || 'na'}`,
    });
  }
  return out;
}
