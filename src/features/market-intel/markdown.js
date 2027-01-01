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
