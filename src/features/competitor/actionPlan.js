// 整合行動清單：以「改善建議／值得參考的做法」（optimize）為主體，把市場洞察的功能建議（market）與威脅（threat）對應到同一個項目
// - 由程式比對，不經 AI、不重新分析：建議標題的關鍵詞（去掉動詞、頁面等泛用字後的雙字詞）重疊，或引用相同的競品頁面
// - 每個市場建議、威脅只對應到最相近的 1 個項目；對不上的完整保留在「其他來源建議」，不會遺失
// - 優先級只有一套（optimize 的 P0–P2）；對應到高風險威脅的 P2 項目調升為 P1（市場研究模式不分優先級）
// 畫面（分析結果、報告、市場數據、威脅預警）與匯出到 Notion 共用；PDF 匯出按鈕已移除，Worker 的 PDF 未套用
const VERBS = /^(?:優化|強化|簡化|建立|完善|補上|補強|補足|新增|提供|加入|突出|改善|釐清|拆分|分流|串接|整合|增加|加強|提升|設計|規劃|調整|統一|標示|呈現|顯示|推出|提高|降低)+/;
const TAIL = /(?:頁面|頁|功能)$/;
const GENERIC = new Set(['資訊', '內容', '體驗', '使用', '顧客', '網站', '設計', '流程', '頁面', '服務']);
export const MATCH = { shared: 2, dice: 0.4 }; // 至少 2 個共同關鍵詞，且相似度 ≥ 0.4

export function keyText(t) {
  return String(t || '').replace(/\*\*/g, '').replace(/[\s「」『』（）()、，,。．.：:；;！!？?／/・\-—]+/g, '').replace(VERBS, '').replace(TAIL, '');
}
export function bigrams(t) {
  const s = keyText(t); const out = new Set();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}
// 相似度：Dice 係數；shared 不計泛用字
export function similarity(a, b) {
  const A = bigrams(a); const B = bigrams(b);
  if (!A.size || !B.size) return { dice: 0, shared: 0 };
  const both = [...A].filter((x) => B.has(x));
  return { dice: (2 * both.length) / (A.size + B.size), shared: both.filter((x) => !GENERIC.has(x)).length };
}
const pageIds = (list) => new Set((list || []).map((e) => e?.pageId).filter(Boolean));

// texts：來源的比對文字（多個時取最高）；pages：來源引用的頁面
function bestItem(items, texts, pages) {
  let best = null;
  for (const it of items) {
    const itPages = pageIds([...(it.compEvidence || []), ...(it.ownEvidence || []), ...(it.evidence || [])]);
    const samePage = [...pages].some((id) => itPages.has(id));
    for (const t of texts) {
      const s = similarity(t, it.title);
      const ok = (s.shared >= MATCH.shared && s.dice >= MATCH.dice) || (samePage && s.shared >= 1);
      if (ok && (!best || s.dice > best.dice)) best = { it, dice: s.dice, by: s.shared >= MATCH.shared && s.dice >= MATCH.dice ? 'text' : 'page' };
    }
  }
  return best;
}

/**
 * items：optimize.items；suggestions：market.suggestions；threats：ca_threats 的 threats（最新一期）；market：市場研究模式
 * 回傳 { items: [{ ...item, refs: { market: [...], threats: [...] }, raisedFrom }], others: { market: [...], threats: [...] }, counts }
 */
export function buildActionPlan({ items = [], suggestions = [], threats = [], market = false } = {}) {
  const refs = new Map(items.map((it) => [it, { market: [], threats: [] }]));
  const others = { market: [], threats: [] };
  for (const s of suggestions) {
    const b = bestItem(items, [s.feature], pageIds(s.competitorRef?.evidence));
    if (b) refs.get(b.it).market.push({ ...s, matchedBy: b.by }); else others.market.push(s);
  }
  for (const t of threats) {
    const b = bestItem(items, [t.name, ...(t.features || [])], new Set());
    if (b) refs.get(b.it).threats.push({ ...t, matchedBy: b.by }); else others.threats.push(t);
  }
  const out = items.map((it) => {
    const r = refs.get(it);
    const raise = !market && it.priority === 'P2' && r.threats.some((t) => t.level === 'high');
    return { ...it, priority: raise ? 'P1' : it.priority, raisedFrom: raise ? 'P2' : null, refs: r };
  });
  return { items: out, others, counts: { market: suggestions.length - others.market.length, threats: threats.length - others.threats.length } };
}

// 某個市場建議或威脅對應到的行動（市場數據、威脅預警頁顯示「已併入」用）
export function actionOf(plan, kind, source) {
  return plan.items.find((it) => it.refs[kind].some((x) => (kind === 'threats' ? x.id === source.id : x.feature === source.feature))) || null;
}
