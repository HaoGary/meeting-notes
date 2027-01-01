// AI 深度研究報告：精簡 Markdown 解析（標題、段落、清單、表格、粗體、連結）
// - 輸出結構化資料，由 React 元件渲染；不使用 innerHTML，連結只接受 http(s)
const LINK = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g;
export function parseInline(s) {
  const out = []; let last = 0;
  const push = (t, v, href) => { if (v) out.push(href ? { t, v, href } : { t, v }); };
  for (const m of String(s || '').matchAll(LINK)) {
    push('text', s.slice(last, m.index));
    if (m[3]) push('b', m[3]);
    else if (/^https?:\/\//i.test(m[2])) push('a', m[1], m[2]);
    else push('text', m[1]);
    last = m.index + m[0].length;
  }
  push('text', String(s || '').slice(last));
  return out;
}
const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
export function parseMarkdown(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = []; let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(l);
    if (h) { blocks.push({ type: 'heading', level: h[1].length, text: h[2].trim() }); i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || '')) {
      const head = cells(l); const rows = []; i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(cells(lines[i])); i++; }
      blocks.push({ type: 'table', head, rows }); continue;
    }
    const ul = /^\s*[-*]\s+/; const ol = /^\s*\d+[.)]\s+/;
    if (ul.test(l) || ol.test(l)) {
      const re = ul.test(l) ? ul : ol; const items = [];
      while (i < lines.length && re.test(lines[i])) { items.push(lines[i].replace(re, '').trim()); i++; }
      blocks.push({ type: re === ul ? 'ul' : 'ol', items }); continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4})\s/.test(lines[i]) && !/^\s*([-*]|\d+[.)])\s+/.test(lines[i]) && !/^\s*\|.*\|\s*$/.test(lines[i])) { para.push(lines[i].trim()); i++; }
    blocks.push({ type: 'p', text: para.join(' ') });
  }
  return blocks;
}

// ── AI 深度研究 ──
// 舊報告清理（規則同 Worker 0.57.0 cleanReport）：文末參考資料清單、vertexaisearch 轉址、[cite: n] 與多餘反引號
const REDIRECT = /^https?:\/\/vertexaisearch\.cloud\.google\.com\/grounding-api-redirect\//;
export const isRedirect = (u) => REDIRECT.test(String(u || ''));
export function cleanResearch(md) {
  let s = String(md || '').replace(/\r\n/g, '\n');
  s = s.replace(/\n+(?:#{1,4}\s*|\*\*)?(?:Sources|References|參考資料|參考來源|資料來源|引用來源)(?:\*\*)?\s*[:：]?\s*(?:\*\*)?\n[\s\S]*$/i, '');
  s = s.replace(/(?:\n\s*\d+\.\s*\[[^\]]*\]\(https?:\/\/vertexaisearch[^)]*\)\s*)+\s*$/g, '');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, t, u) => (REDIRECT.test(u) ? t : m));
  s = s.replace(/\[cite:\s*[\d,\s]+\]/gi, '').replace(/`(?=\[)/g, '').replace(/(\))`/g, '$1');
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
// 用量統計：輸入含工具讀取網頁的 token；輸出含推理 token
export function researchStats(r) {
  const u = r?.usage; if (!u) return null;
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const input = n(u.total_input_tokens) + n(u.total_tool_use_tokens);
  const m = u.metrics || {};
  return {
    input, output: n(u.total_output_tokens) + n(u.total_thought_tokens),
    searches: m.searches ?? (Array.isArray(u.grounding_tool_count) ? u.grounding_tool_count.reduce((a, x) => a + n(x?.count), 0) : 0),
    cacheRate: m.cacheRate ?? (n(u.total_input_tokens) ? Math.round((n(u.total_cached_tokens) / n(u.total_input_tokens)) * 1000) / 10 : 0),
    durationSec: m.durationSec ?? (r.startedAt && r.finishedAt ? Math.round((r.finishedAt - r.startedAt) / 1000) : null),
  };
}
// 相似問題（程式判斷，不呼叫 AI）：同主題 30 天內已完成的研究，字元二元組 Jaccard ≥ 0.45
const grams = (s) => { const t = String(s || '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, ''); const g = new Set(); for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
export function similarResearch(q, items, now = Date.now(), threshold = 0.45) {
  const a = grams(q); if (a.size < 4) return null;
  let best = null;
  for (const x of items || []) {
    if (x.status !== 'done' || !x.finishedAt || now - x.finishedAt > 30 * 864e5) continue;
    const b = grams(x.question); let inter = 0; for (const g of a) if (b.has(g)) inter++;
    const j = inter / (a.size + b.size - inter);
    if (j >= threshold && (!best || j > best.j)) best = { ...x, j };
  }
  return best;
}
