// 威脅評分（程式計算，不經 AI；AI 只負責歸納威脅與撰寫說明）
// 可能性 L、影響 I、證據可信度 C 皆為 1–5；分數 = L × I（1–25）；高 15–25、中 8–14、低 1–7
// 可信度 ≤ 2：最高只能列為「中」並標示待驗證；只有 AI 推論（沒有事件）：最高只能列為「低」
export const LEVELS = [{ level: 'high', min: 15 }, { level: 'medium', min: 8 }, { level: 'low', min: 1 }];
const RANK = { low: 0, medium: 1, high: 2 };
export const levelOf = (score) => LEVELS.find((x) => score >= x.min).level;
const clamp = (n) => Math.max(1, Math.min(5, n));

/**
 * events: [{ status, source_key, site_id, kind, detail }]
 * ctx: { tiers: { sourceKey: tier }, keyFeature, ownLacks, hasOwn, marketLevel, feature }
 */
export function scoreThreat(events, ctx = {}) {
  const basis = [];
  const sources = [...new Set(events.map((e) => e.source_key))];
  // 新聞：同一事件有 2 家以上不同媒體報導，視為多個來源（可信度 +1、可能性 3）
  const newsDomains = new Set(events.filter((e) => e.source_key === 'tavily_news').flatMap((e) => e.detail?.domains || [e.detail?.domain]).filter(Boolean));
  const multi = sources.length >= 2 || newsDomains.size >= 2;
  const sites = new Set(events.map((e) => e.site_id).filter(Boolean));
  // 可能性
  let L;
  if (!events.length) { L = 1; basis.push('可能性 1：只有 AI 推論，沒有事件依據'); }
  else if (events.some((e) => e.status === 'confirmed')) { L = 5; basis.push('可能性 5：已確認事件（連續兩次分析或官方統計）'); }
  else if (multi) { L = 3; basis.push(newsDomains.size >= 2 && sources.length < 2 ? `可能性 3：${newsDomains.size} 家媒體報導的潛在事件` : '可能性 3：多個來源的潛在事件'); }
  else if (sources[0] === 'run_diff') { L = 3; basis.push('可能性 3：只在最新一次分析觀察到，尚未確認'); }
  else { L = 2; basis.push('可能性 2：單一來源的潛在事件'); }
  // 影響
  let I = 1; basis.push('影響 基礎 1');
  if (ctx.keyFeature) { I++; basis.push('影響 +1：產業重要功能'); }
  if (ctx.ownLacks) { I++; basis.push('影響 +1：我方未完整提供'); }
  if (sites.size >= 2 || ctx.marketLevel) { I++; basis.push(ctx.marketLevel ? '影響 +1：產業層級變化' : `影響 +1：${sites.size} 個競品`); }
  if (events.some((e) => e.detail?.magnitude === 'full')) { I++; basis.push('影響 +1：變化幅度大（從未發現到完整提供，或年增率下滑超過 20%）'); }
  I = clamp(I);
  // 證據可信度
  const best = events.length ? Math.max(...events.map((e) => ctx.tiers?.[e.source_key] ?? 1)) : 1;
  let C = best + (multi ? 1 : 0);
  C = clamp(C);
  basis.push(`可信度 ${C}：最佳來源等級 ${best}${multi ? '，多個來源 +1' : ''}`);
  // 各維度的白話說明（畫面顯示；不含規則代號）
  const official = events.some((e) => ['einvoice', 'tax_registry'].includes(e.source_key));
  const explain = {
    likelihood: !events.length ? '只有 AI 推論，沒有事件依據'
      : events.some((e) => e.status === 'confirmed') ? (official ? '政府統計資料' : '連續兩次分析都看到這項變化')
        : newsDomains.size >= 2 ? `${newsDomains.size} 家媒體報導，尚未核對競品官網`
          : sources.includes('tavily_news') ? '只有 1 家媒體報導，尚未核對競品官網'
            : '只在最新一次分析看到，下次分析確認',
    impact: [
      ctx.keyFeature ? '屬於產業重要功能' : null,
      ctx.hasOwn && ctx.feature ? (ctx.ownLacks ? '我方未完整提供' : '我方已提供') : null,
      ctx.marketLevel ? '產業整體的變化' : sites.size >= 2 ? `${sites.size} 個競品都有` : sites.size === 1 ? '只有 1 個競品' : null,
      events.some((e) => e.detail?.magnitude === 'full') ? '變化幅度大' : null,
    ].filter(Boolean).join('；') || '沒有加分條件',
    credibility: `${best >= 5 ? '實際擷取的網站頁面或政府統計' : best >= 3 ? '新聞媒體' : '來源等級較低'}${multi ? '，多個來源互相印證' : ''}`,
  };
  let score = L * I; let level = levelOf(score); let needsVerification = false;
  if (!events.length && level !== 'low') { level = 'low'; basis.push('只有 AI 推論：等級上限為低'); }
  if (C <= 2) { needsVerification = true; if (level === 'high') { level = 'medium'; basis.push('可信度 ≤ 2：等級上限為中'); } }
  if (events.length && events.every((e) => e.status === 'potential')) needsVerification = true;
  score = Math.max(1, Math.min(25, score));
  return { likelihood: L, impact: I, credibility: C, score, level, needsVerification, basis, explain };
}

/** 與上一期比較：等級上升或分數增加 ≥ 3 為升級；下降同理 */
export function changeOf(cur, prev) {
  if (!prev) return 'new';
  if (RANK[cur.level] > RANK[prev.level] || cur.score - prev.score >= 3) return 'upgraded';
  if (RANK[cur.level] < RANK[prev.level] || prev.score - cur.score >= 3) return 'downgraded';
  return 'unchanged';
}
