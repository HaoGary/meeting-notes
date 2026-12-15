// 威脅事件偵測（程式判斷，不經 AI）
// 1. 功能變化：比對同一專案歷次分析的功能檢核（ca_results agent = function），只計「升級」：
//    未發現 → 部分／有（feature_added）、部分 → 有（feature_upgraded）；只看競品（不含我方網站）
//    下一次分析仍維持 → 已確認（confirmed）；只在最新一次出現 → 潛在（potential）；下一次又退回 → 不列為事件
//    事件日期無法精確得知：以前後兩次分析的日期為推估區間（date_estimated）
// 2. 市場變化：已確認產業的電子發票金額年增率明顯下滑（官方統計，confirmed）
const RANK = { not_found: 0, partial: 1, yes: 2 };
const VALUE_TEXT = { not_found: '未發現', partial: '部分提供', yes: '有' };
export const DECLINE = { yoyPeriod: -0.10, yoyMonth: -0.15 }; // 年增率低於此值列為市場衰退事件
const day = (t) => (t ? new Date(t).toISOString().slice(0, 10) : null);

/**
 * history: [{ run_no, site_id, data, created_at }]（agent = function、run_no ≥ 1）
 * 回傳事件列（不含 id），fingerprint 同一變化每次相同
 */
export function detectFeatureEvents({ history, sites, pagesById = new Map() }) {
  const out = [];
  for (const site of sites.filter((s) => !s.is_own)) {
    const runs = history.filter((r) => r.site_id === site.id && Array.isArray(r.data?.features) && !r.data?.insufficient).sort((a, b) => a.run_no - b.run_no);
    for (let i = 1; i < runs.length; i++) {
      const prev = runs[i - 1]; const cur = runs[i]; const next = runs[i + 1] || null;
      const prevBy = new Map(prev.data.features.map((f) => [f.name, f]));
      const nextBy = next ? new Map(next.data.features.map((f) => [f.name, f])) : null;
      for (const f of cur.data.features) {
        const p = prevBy.get(f.name);
        if (!p || !(f.value in RANK) || !(p.value in RANK) || RANK[f.value] <= RANK[p.value]) continue;
        let status = 'potential';
        if (nextBy) {
          const n = nextBy.get(f.name);
          if (!n || RANK[n.value] < RANK[f.value]) continue; // 下一次退回：可能是擷取範圍不同，不列為事件
          status = 'confirmed';
        }
        const kind = p.value === 'not_found' ? 'feature_added' : 'feature_upgraded';
        const evidence = (f.evidence || []).map((e) => {
          const pg = pagesById.get(e.pageId);
          return { type: 'page', pageId: e.pageId, label: pg?.title || pg?.path || '擷取頁面', url: pg?.url || null, path: pg?.path || null, fetchedAt: cur.created_at, tier: 5 };
        });
        out.push({
          site_id: site.id, source_key: 'run_diff', kind, subject: `feature:${f.name}`,
          title: kind === 'feature_added' ? `${site.name} 新增「${f.name}」` : `${site.name} 的「${f.name}」由部分提供變為完整提供`,
          before_value: VALUE_TEXT[p.value], after_value: VALUE_TEXT[f.value],
          detail: { feature: f.name, category: f.category || null, observed: f.detail || '', fromRun: prev.run_no, toRun: cur.run_no, confirmedRun: next?.run_no || null, magnitude: p.value === 'not_found' && f.value === 'yes' ? 'full' : 'partial' },
          occurred_from: day(prev.created_at), occurred_at: day(cur.created_at), date_estimated: true, status, evidence,
          fingerprint: `feat:${site.id}:${f.name}:${prev.run_no}-${cur.run_no}`,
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
