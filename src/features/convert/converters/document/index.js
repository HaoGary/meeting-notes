// 文件轉檔：PDF（PDF.js）、DOCX（mammoth）、XLSX（ExcelJS）、CSV（PapaParse）、TXT
// 全部在瀏覽器內完成，檔案不會上傳。各套件用到時才載入。
import { decodeText, throwIfAborted, tick } from '../../core/text';

const MARGINS = { narrow: 36, normal: 56, wide: 80 };

// ── 讀取來源 ─────────────────────────────────────────
async function loadExcel() { return (await import('exceljs')).default; }
async function loadPapa() { return (await import('papaparse')).default; }
async function loadMammoth() { const m = await import('mammoth/mammoth.browser.js'); return m.default || m; }
async function readDocx(fn) {
  try { return await fn(); } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new Error('無法讀取這個 DOCX 檔，檔案可能已損毀或有密碼保護');
  }
}
export async function loadPdfjs() {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  }
  return pdfjs;
}
export const pdfjsOptions = (data) => ({
  data,
  cMapUrl: `${import.meta.env.BASE_URL}pdfjs/cmaps/`,
  cMapPacked: true,
  standardFontDataUrl: `${import.meta.env.BASE_URL}pdfjs/standard_fonts/`,
  isEvalSupported: false,
});

// Excel 儲存格 → 文字（公式取計算結果、日期轉 YYYY-MM-DD、RichText 合併）
function cellText(v) {
  if (v == null) return '';
  if (v instanceof Date) {
    const iso = v.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 19).replace('T', ' ');
  }
  if (typeof v === 'object') {
    if ('result' in v) return cellText(v.result);
    if (v.richText) return v.richText.map((r) => r.text).join('');
    if ('text' in v) return String(v.text);
    if (v.error) return String(v.error);
    return '';
  }
  return String(v);
}
async function readSheets(file) {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(await file.arrayBuffer()); } catch { throw new Error('無法讀取這個 XLSX 檔，檔案可能已損毀或有密碼保護'); }
  return wb.worksheets.map((ws) => {
    const rows = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const cells = [];
      for (let c = 1; c <= ws.actualColumnCount || c <= row.cellCount; c += 1) cells.push(cellText(row.getCell(c).value));
      rows[n - 1] = cells;
    });
    for (let i = 0; i < rows.length; i += 1) if (!rows[i]) rows[i] = [];
    while (rows.length && rows[rows.length - 1].every((x) => x === '')) rows.pop();
    const cols = Math.max(0, ...rows.map((r) => r.length));
    return { name: ws.name, rows: rows.map((r) => [...r, ...Array(cols - r.length).fill('')]), cols };
  });
}
async function readCsv(file, params) {
  const Papa = await loadPapa();
  const { text, encoding } = decodeText(await file.arrayBuffer(), params.encoding || 'auto');
  const delimiter = { comma: ',', semicolon: ';', tab: '\t' }[params.delimiter] || '';
  const r = Papa.parse(text.replace(/\r?\n$/, ''), { delimiter, skipEmptyLines: false });
  if (r.errors.length && !r.data.length) throw new Error(`CSV 格式錯誤：${r.errors[0].message}`);
  return { rows: r.data, encoding };
}

// 分析來源檔：檔案資訊卡與參數面板會用到（頁數、工作表、編碼…）
export async function analyzeDocument(file, format) {
  if (format === 'pdf') {
    const pdfjs = await loadPdfjs();
    const task = pdfjs.getDocument(pdfjsOptions(new Uint8Array(await file.arrayBuffer())));
    try { return { pages: (await task.promise).numPages }; } catch { throw new Error('無法讀取這個 PDF，檔案可能已損毀或有密碼保護'); } finally { task.destroy(); }
  }
  if (format === 'xlsx') {
    const sheets = await readSheets(file);
    return { sheets: sheets.map((s) => ({ name: s.name, rows: s.rows.length, cols: s.cols })) };
  }
  if (format === 'csv') {
    const { rows, encoding } = await readCsv(file, {});
    return { rows: rows.length, cols: Math.max(0, ...rows.map((r) => r.length)), encoding };
  }
  if (format === 'txt') {
    const { text, encoding } = decodeText(await file.arrayBuffer());
    return { lines: text.split(/\r?\n/).length, chars: text.length, encoding };
  }
  return {};
}

// ── 輸出 ─────────────────────────────────────────────
async function pdfFromRows(rows, params, signal, onProgress) {
  const { PdfComposer } = await import('./pdfWriter');
  const cols = Math.max(0, ...rows.map((r) => r.length));
  const landscape = params.orientation === 'landscape' || (params.orientation === 'auto' && cols > 6);
  const pdf = await PdfComposer.create({ pageSize: params.pageSize, landscape, margin: MARGINS[params.margin] || 40, fontSize: 10, signal });
  onProgress(0.15);
  await pdf.table(rows, { header: params.header !== false, onProgress: (p) => onProgress(0.15 + p * 0.75) });
  return { pdf, bytes: await pdf.save() };
}
async function pdfFromText(text, params, signal, onProgress) {
  const { PdfComposer } = await import('./pdfWriter');
  const pdf = await PdfComposer.create({ pageSize: params.pageSize, landscape: params.orientation === 'landscape', margin: MARGINS[params.margin] || 56, fontSize: +params.fontSize || 11, signal });
  const paras = text.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < paras.length; i += 1) {
    await pdf.paragraph(paras[i] || ' ', { after: 0, lineHeight: 1.6 });
    if (i % 300 === 299) { onProgress(0.1 + (i / paras.length) * 0.8); await tick(); }
  }
  return { pdf, bytes: await pdf.save() };
}
const xmlEsc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
async function docxFromText(text) {
  const { zipSync, strToU8 } = await import('fflate');
  const paras = text.replace(/\r\n?/g, '\n').split('\n').map((p) => (
    `<w:p><w:r><w:t xml:space="preserve">${xmlEsc(p.replace(/\t/g, '    '))}</w:t></w:r></w:p>`)).join('');
  const files = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/_rels/document.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
    'word/styles.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft JhengHei"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults></w:styles>'),
    'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`),
  };
  return zipSync(files, { level: 6 });
}
// 依內容估算欄寬（中日文算兩個字寬）
const textWidth = (s) => [...String(s)].reduce((n, ch) => n + (/[⺀-￯]/.test(ch) ? 2 : 1), 0);
const NUM = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/;
async function xlsxFromRows(rows, name, params) {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet((name || 'Sheet1').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet1');
  rows.forEach((r, i) => {
    const isHead = params.header !== false && i === 0;
    ws.addRow(r.map((v) => (!isHead && params.numbers !== false && NUM.test(String(v).trim()) ? Number(v) : v)));
  });
  if (params.header !== false && rows.length) {
    const head = ws.getRow(1);
    head.font = { bold: true };
    head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }
  const cols = Math.max(0, ...rows.map((r) => r.length));
  for (let c = 0; c < cols; c += 1) {
    const w = Math.max(...rows.slice(0, 500).map((r) => textWidth(r[c] ?? '')), 4);
    ws.getColumn(c + 1).width = Math.min(60, w + 2);
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
async function csvFromRows(rows, params) {
  const Papa = await loadPapa();
  const csv = Papa.unparse(rows, { delimiter: params.outDelimiter === 'tab' ? '\t' : ',', newline: '\r\n' });
  return (params.bom !== false ? '﻿' : '') + csv;
}

// DOCX → HTML（mammoth）→ 依結構排版成 PDF
async function docxToPdf(file, params, signal, onProgress) {
  const mammoth = await loadMammoth();
  const buf = await file.arrayBuffer();
  const { value: html, messages } = await readDocx(() => mammoth.convertToHtml({ arrayBuffer: buf }));
  throwIfAborted(signal);
  onProgress(0.25);
  const { PdfComposer } = await import('./pdfWriter');
  const pdf = await PdfComposer.create({ pageSize: params.pageSize, landscape: params.orientation === 'landscape', margin: MARGINS[params.margin] || 56, fontSize: 11, signal });
  const dom = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const warnings = [];
  let skippedImages = 0;

  const runsOf = (el, bold = false) => {
    const out = [];
    el.childNodes.forEach((n) => {
      if (n.nodeType === 3) out.push({ text: n.textContent.replace(/\s+/g, ' '), bold });
      else if (n.nodeName === 'BR') out.push({ text: '\n', bold });
      else if (n.nodeName === 'IMG' || n.nodeName === 'TABLE' || n.nodeName === 'UL' || n.nodeName === 'OL') { /* 另行處理 */ } else out.push(...runsOf(n, bold || n.nodeName === 'STRONG' || n.nodeName === 'B'));
    });
    return out;
  };
  const images = async (el) => {
    for (const img of el.querySelectorAll(':scope img')) {
      const m = /^data:(image\/(png|jpeg));base64,(.+)$/.exec(img.getAttribute('src') || '');
      if (!m) { skippedImages += 1; continue; }
      const bytes = Uint8Array.from(atob(m[3]), (c) => c.charCodeAt(0));
      try { await pdf.image(bytes, m[1]); } catch { skippedImages += 1; }
    }
  };
  const list = async (el, depth) => {
    let n = 0;
    for (const li of el.children) {
      if (li.nodeName !== 'LI') continue;
      n += 1;
      const bullet = el.nodeName === 'OL' ? `${n}.` : depth % 2 ? '◦' : '•';
      await pdf.paragraph(runsOf(li), { indent: 18 + depth * 18, bullet, after: 3 });
      for (const sub of li.querySelectorAll(':scope > ul, :scope > ol')) await list(sub, depth + 1);
      await images(li);
    }
    pdf.y -= 4;
  };
  const blocks = [...dom.body.children];
  for (let i = 0; i < blocks.length; i += 1) {
    throwIfAborted(signal);
    const el = blocks[i];
    const tag = el.nodeName;
    if (/^H[1-6]$/.test(tag)) await pdf.heading(runsOf(el).map((r) => r.text).join(''), +tag[1]);
    else if (tag === 'UL' || tag === 'OL') await list(el, 0);
    else if (tag === 'TABLE') {
      const rows = [...el.querySelectorAll('tr')].map((tr) => [...tr.children].map((td) => runsOf(td).map((r) => r.text).join('').trim()));
      await pdf.table(rows, { header: !!el.querySelector('th') || rows.length > 1, fontSize: 9.5 });
    } else {
      const runs = runsOf(el);
      if (runs.some((r) => r.text.trim())) await pdf.paragraph(runs);
      else if (!el.querySelector('img')) pdf.y -= 6;
      await images(el);
    }
    if (i % 20 === 19) { onProgress(0.25 + (i / blocks.length) * 0.65); await tick(); }
  }
  if (skippedImages) warnings.push(`有 ${skippedImages} 張圖片格式不支援（例如 EMF、WMF），未放入 PDF。`);
  if (messages.some((m) => m.type === 'warning')) warnings.push('部分 Word 樣式無法對應，已以一般段落呈現。');
  if (pdf.missing) warnings.push(`有 ${pdf.missing} 個字元（例如表情符號）字型不支援，會顯示成方框。`);
  return { pdf, bytes: await pdf.save(), warnings };
}

async function pdfToText(file, signal, onProgress) {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument(pdfjsOptions(new Uint8Array(await file.arrayBuffer())));
  const doc = await task.promise;
  const pages = [];
  try {
    for (let p = 1; p <= doc.numPages; p += 1) {
      throwIfAborted(signal);
      const page = await doc.getPage(p);
      const { items } = await page.getTextContent();
      let text = ''; let lastY = null;
      for (const it of items) {
        if (!('str' in it)) continue;
        const y = it.transform[5];
        if (lastY !== null && Math.abs(y - lastY) > (it.height || 8) * 0.6 && !text.endsWith('\n')) text += '\n';
        text += it.str;
        if (it.hasEOL) text += '\n';
        lastY = y;
      }
      pages.push(text.replace(/[ \t]+\n/g, '\n').trim());
      page.cleanup();
      onProgress(p / doc.numPages * 0.95);
    }
  } finally { task.destroy(); }
  const text = pages.join('\n\n');
  return { text, empty: !text.replace(/\s/g, '') };
}

// ── 主流程 ───────────────────────────────────────────
export async function convertDocument({ file, src, target, params, onProgress, signal }) {
  const warnings = [];
  const done = (data, preview, extra = {}) => ({ blob: data instanceof Blob ? data : new Blob([data]), preview, warnings: [...warnings, ...(extra.warnings || [])] });
  onProgress(0.03);

  if (src === 'pdf' && target === 'txt') {
    const { text, empty } = await pdfToText(file, signal, onProgress);
    if (empty) throw new Error('這份 PDF 沒有可擷取的文字（可能是掃描檔或圖片），無法轉成 TXT。');
    return done(new Blob(['﻿', text], { type: 'text/plain' }), { kind: 'text', text });
  }
  if (src === 'docx') {
    if (target === 'txt') {
      const mammoth = await loadMammoth();
      const buf = await file.arrayBuffer();
      const { value } = await readDocx(() => mammoth.extractRawText({ arrayBuffer: buf }));
      const text = value.replace(/\n{3,}/g, '\n\n').trim();
      return done(new Blob(['﻿', text], { type: 'text/plain' }), { kind: 'text', text });
    }
    const r = await docxToPdf(file, params, signal, onProgress);
    return done(r.bytes, { kind: 'pdf' }, r);
  }

  // 表格類：XLSX / CSV
  let rows; let sheetName = file.name.replace(/\.[^.]+$/, '');
  if (src === 'xlsx') {
    const sheets = await readSheets(file);
    const s = sheets[+params.sheet || 0] || sheets[0];
    if (!s) throw new Error('這個活頁簿沒有工作表');
    rows = s.rows; sheetName = s.name;
    if (sheets.length > 1) warnings.push(`只轉換工作表「${s.name}」（共 ${sheets.length} 個工作表）。`);
  } else if (src === 'csv') {
    rows = (await readCsv(file, params)).rows;
  }
  throwIfAborted(signal);
  onProgress(0.1);
  if (rows) {
    if (!rows.length) throw new Error('沒有資料可以轉換');
    if (target === 'csv') { const csv = await csvFromRows(rows, params); return done(new Blob([csv], { type: 'text/csv' }), { kind: 'table', rows }); }
    if (target === 'txt') { const t = rows.map((r) => r.join('\t')).join('\r\n'); return done(new Blob(['﻿', t], { type: 'text/plain' }), { kind: 'text', text: t }); }
    if (target === 'xlsx') return done(await xlsxFromRows(rows, sheetName, params), { kind: 'table', rows });
    if (target === 'pdf') {
      if (rows.length > 20000) throw new Error(`資料共 ${rows.length.toLocaleString()} 列，超過 PDF 輸出上限（20,000 列），請先篩選後再轉換。`);
      const r = await pdfFromRows(rows, params, signal, onProgress);
      if (r.pdf.missing) warnings.push(`有 ${r.pdf.missing} 個字元（例如表情符號）字型不支援，會顯示成方框。`);
      return done(r.bytes, { kind: 'pdf' });
    }
  }

  if (src === 'txt') {
    const { text } = decodeText(await file.arrayBuffer(), params.encoding || 'auto');
    if (target === 'docx') return done(await docxFromText(text), { kind: 'text', text });
    if (target === 'pdf') {
      const r = await pdfFromText(text, params, signal, onProgress);
      if (r.pdf.missing) warnings.push(`有 ${r.pdf.missing} 個字元（例如表情符號）字型不支援，會顯示成方框。`);
      return done(r.bytes, { kind: 'pdf' });
    }
  }
  throw new Error('不支援這個轉換組合');
}
