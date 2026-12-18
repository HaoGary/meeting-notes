// SWOT：彙整現有分析結果（不重新呼叫 AI、不改寫內容）
// S／W：競品比較的我方優點、缺點（頁面依據）；O：市場數據的市場機會；T：威脅預警的威脅清單
// 沒有標示我方網站（市場研究）時不產生；缺少某項分析時該格標示原因，不由 AI 補內容
export const SWOT_MAX = 4;
const LV = { high: '高', medium: '中', low: '低' };
const okData = (x) => (x && !x.insufficient ? x : null);

export function buildSwot({ project, results = {}, threats = null }) {
  const own = (project?.sites || []).find((s) => s.isOwn || s.is_own);
  if (!own) return null;
  const c = okData(results.compare?.project);
  const per = c?.perSite?.[own.id];
  const sw = (list) => (!c ? { items: [], empty: '沒有競品比較結果' }
    : { items: (list || []).slice(0, SWOT_MAX).map((x) => (typeof x === 'string' ? { text: x, evidence: [] } : { text: x.text, evidence: (x.evidence || []).slice(0, 1) })).filter((x) => x.text), more: Math.max(0, (list || []).length - SWOT_MAX), empty: '比較結果沒有列出' });
  const mk = okData(results.market?.project);
  const opps = mk?.opportunities || [];
  const ts = (threats || []).slice().sort((a, b) => (b.score || 0) - (a.score || 0));
  return {
    own: own.name,
    S: sw(per?.strengths),
    W: sw(per?.weaknesses),
    O: !mk ? { items: [], empty: '尚未完成市場數據分析' }
      : { items: opps.slice(0, SWOT_MAX).map((x) => ({ text: x.title, sub: x.detail || '' })), more: Math.max(0, opps.length - SWOT_MAX), empty: '市場數據沒有找到相關機會', go: 'market' },
    T: threats == null ? { items: [], empty: '尚未分析威脅' }
      : { items: ts.slice(0, SWOT_MAX).map((t) => ({ text: t.name, sub: `${LV[t.level] || ''}風險 ${t.score ?? ''}${t.status === 'potential' ? '・待確認' : ''}` })), more: Math.max(0, ts.length - SWOT_MAX), empty: '最近一次威脅分析沒有偵測到需要注意的威脅', go: 'threats' },
  };
}

export const SWOT_CELLS = [
  ['S', '優勢', '我方相對競品做得好的地方', '#047857', '#ecfdf5'],
  ['W', '劣勢', '我方相對競品不足的地方', '#b45309', '#fffbeb'],
  ['O', '機會', '市場數據顯示的機會', '#1d4ed8', '#eff6ff'],
  ['T', '威脅', '競品動態與市場變化', '#b91c1c', '#fef2f2'],
];
