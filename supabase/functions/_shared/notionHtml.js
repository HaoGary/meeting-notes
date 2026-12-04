// Notion 區塊 → HTML（給 Google Drive 轉成 Google 文件）
// 純 JavaScript、不依賴任何套件：Edge Function（Deno）與單元測試（node --test）共用。
//
// blocks：Notion API /v1/blocks/{id}/children 的結果，有子區塊的放在 block.children
// images：{ [blockId]: 'data:image/png;base64,...' }，沒有的圖片改成連結
//
// 支援：段落、標題 1–3、項目／編號／待辦清單（可巢狀）、引言、提示框、程式碼、分隔線、
//       表格、圖片、切換區塊、書籤／嵌入／檔案連結、子頁面、欄位（攤平）、方程式
// 文字格式：粗體、斜體、底線、刪除線、行內程式碼、超連結、@提及（以文字呈現）

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const safeHref = (u) => (/^(https?:|mailto:)/i.test(String(u || '')) ? esc(u) : null);

export function richText(list = []) {
  return list.map((t) => {
    let s = esc(t.plain_text ?? t.text?.content ?? '').replace(/\n/g, '<br>');
    const a = t.annotations || {};
    if (a.code) s = `<code style="font-family:'Roboto Mono',monospace;background:#f3f4f6">${s}</code>`;
    if (a.bold) s = `<b>${s}</b>`;
    if (a.italic) s = `<i>${s}</i>`;
    if (a.underline) s = `<u>${s}</u>`;
    if (a.strikethrough) s = `<s>${s}</s>`;
    const href = safeHref(t.href || t.text?.link?.url);
    if (href) s = `<a href="${href}">${s}</a>`;
    return s;
  }).join('');
}

const plain = (list = []) => list.map((t) => t.plain_text ?? t.text?.content ?? '').join('');
const fileUrl = (f) => f?.file?.url || f?.external?.url || null;
const caption = (b) => richText(b[b.type]?.caption || []);
const linkPara = (url, label) => {
  const href = safeHref(url);
  return href ? `<p><a href="${href}">${label ? esc(label) : href}</a></p>` : '';
};

function listHtml(items, ctx) {
  const tag = items[0].type === 'numbered_list_item' ? 'ol' : 'ul';
  const lis = items.map((b) => {
    const d = b[b.type] || {};
    let text = richText(d.rich_text);
    if (b.type === 'to_do') text = `${d.checked ? '☑' : '☐'} ${text}`;
    return `<li>${text}${b.children?.length ? blocksHtml(b.children, ctx) : ''}</li>`;
  }).join('');
  return tag === 'ul' && items[0].type === 'to_do' ? `<ul style="list-style:none">${lis}</ul>` : `<${tag}>${lis}</${tag}>`;
}

function tableHtml(b) {
  const d = b.table || {};
  const rows = (b.children || []).filter((r) => r.type === 'table_row');
  const body = rows.map((r, i) => `<tr>${(r.table_row?.cells || []).map((cell, j) => {
    const head = (d.has_column_header && i === 0) || (d.has_row_header && j === 0);
    return head ? `<th style="border:1px solid #999;background:#f3f4f6">${richText(cell)}</th>` : `<td style="border:1px solid #999">${richText(cell)}</td>`;
  }).join('')}</tr>`).join('');
  return `<table style="border-collapse:collapse">${body}</table>`;
}

function blockHtml(b, ctx) {
  const d = b[b.type] || {};
  const kids = () => (b.children?.length ? blocksHtml(b.children, ctx) : '');
  switch (b.type) {
    case 'paragraph': return `<p>${richText(d.rich_text) || '&nbsp;'}</p>${kids()}`;
    case 'heading_1': return `<h1>${richText(d.rich_text)}</h1>${kids()}`;
    case 'heading_2': return `<h2>${richText(d.rich_text)}</h2>${kids()}`;
    case 'heading_3': return `<h3>${richText(d.rich_text)}</h3>${kids()}`;
    case 'quote': return `<blockquote>${richText(d.rich_text)}${kids()}</blockquote>`;
    case 'callout': {
      const icon = d.icon?.emoji ? `${esc(d.icon.emoji)} ` : '';
      return `<table style="border-collapse:collapse;width:100%"><tr><td style="background:#f7f6f3;border:1px solid #e5e5e5;padding:8px">${icon}${richText(d.rich_text)}${kids()}</td></tr></table>`;
    }
    case 'code': return `<pre style="font-family:'Roboto Mono',monospace;background:#f3f4f6">${esc(plain(d.rich_text))}</pre>`;
    case 'equation': return `<p><code>${esc(d.expression)}</code></p>`;
    case 'divider': return '<hr>';
    case 'toggle': return `<p><b>▸ ${richText(d.rich_text)}</b></p>${kids()}`;
    case 'table': return tableHtml(b);
    case 'image': {
      const src = ctx.images?.[b.id];
      const cap = caption(b);
      if (src) return `<p><img src="${esc(src)}" style="max-width:100%"></p>${cap ? `<p><i>${cap}</i></p>` : ''}`;
      ctx.missingImages += 1;
      return linkPara(fileUrl(d), cap ? plain(d.caption) : '圖片（無法內嵌，請開啟連結）');
    }
    case 'bookmark': case 'embed': case 'link_preview': return linkPara(d.url, plain(d.caption || []) || d.url);
    case 'video': case 'file': case 'pdf': case 'audio': return linkPara(fileUrl(d), plain(d.caption || []) || d.name || '附件');
    case 'child_page': return `<p>📄 ${esc(d.title)}</p>`;
    case 'child_database': return `<p>🗂 ${esc(d.title)}（資料庫不會同步）</p>`;
    case 'column_list': case 'column': case 'synced_block': return kids();
    case 'table_of_contents': case 'breadcrumb': return '';
    default:
      ctx.unsupported.add(b.type);
      return d.rich_text ? `<p>${richText(d.rich_text)}</p>${kids()}` : kids();
  }
}

const LIST_TYPES = new Set(['bulleted_list_item', 'numbered_list_item', 'to_do']);
function blocksHtml(blocks, ctx) {
  let out = '';
  for (let i = 0; i < blocks.length;) {
    const b = blocks[i];
    if (LIST_TYPES.has(b.type)) {
      let j = i;
      while (j < blocks.length && blocks[j].type === b.type) j += 1;
      out += listHtml(blocks.slice(i, j), ctx);
      i = j;
    } else { out += blockHtml(b, ctx); i += 1; }
  }
  return out;
}

// 回傳 { html, unsupported: [類型], missingImages: 數量 }
/** @param {{ title?: string, blocks?: any[], images?: Record<string, string> }} p */
export function notionToHtml({ title = '', blocks = [], images = {} }) {
  const ctx = { images, unsupported: new Set(), missingImages: 0 };
  const body = blocksHtml(blocks, ctx);
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head><body>${body}</body></html>`;
  return { html, unsupported: [...ctx.unsupported], missingImages: ctx.missingImages };
}

// 內容指紋用的穩定字串：只保留會影響文件內容的欄位
// （圖片簽章網址每小時會變，只取不含查詢字串的路徑；不含編輯時間、編輯者）
/** @param {{ title?: string, blocks?: any[] }} p */
export function contentKey({ title = '', blocks = [] }) {
  const norm = (list) => list.map((b) => {
    const d = { ...(b[b.type] || {}) };
    if (d.file?.url) d.file = { url: String(d.file.url).split('?')[0] };
    delete d.file?.expiry_time;
    return [b.type, d, b.children ? norm(b.children) : null];
  });
  return JSON.stringify([title, norm(blocks)]);
}

/** @param {any[]} blocks @returns {number} */
export function countBlocks(blocks = []) {
  return blocks.reduce((n, b) => n + 1 + countBlocks(b.children || []), 0);
}
