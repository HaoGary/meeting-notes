// 簡易 PDF 排版器（pdf-lib）：段落、標題、清單、表格、圖片，自動換行與分頁，嵌入中文字型
// 中文字型只在需要時下載一次（約 5 MB），產生 PDF 時只嵌入用到的字，檔案不會變大。
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { throwIfAborted, tick } from '../../core/text';

const PAGE_SIZES = { A4: [595.28, 841.89], Letter: [612, 792] };
const FONT_URL = `${import.meta.env.BASE_URL}fonts/noto-sans-tc-subset.ttf`;
let fontBytes = null;
async function loadFont() {
  if (!fontBytes) {
    fontBytes = fetch(FONT_URL).then((r) => {
      if (!r.ok) throw new Error('中文字型下載失敗，請檢查網路後再試一次');
      return r.arrayBuffer();
    }).catch((e) => { fontBytes = null; throw e; });
  }
  return fontBytes;
}

const GRAY = rgb(0.82, 0.84, 0.87);
const HEAD_BG = rgb(0.95, 0.96, 0.97);
const TEXT = rgb(0.07, 0.09, 0.15);
const MUTED = rgb(0.45, 0.47, 0.52);
const CJK = /[⺀-鿿豈-﫿＀-￯　-〿]/;

// 去掉 pdf-lib 無法繪製的控制字元，Tab 換成空白
const clean = (s) => String(s ?? '').replace(/\t/g, '    ').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '');

export class PdfComposer {
  static async create({ pageSize = 'A4', landscape = false, margin = 56, fontSize = 11, signal } = {}) {
    const c = new PdfComposer();
    c.signal = signal;
    c.doc = await PDFDocument.create();
    c.doc.registerFontkit(fontkit);
    c.font = await c.doc.embedFont(await loadFont(), { subset: true });
    const [w, h] = PAGE_SIZES[pageSize] || PAGE_SIZES.A4;
    c.size = landscape ? [h, w] : [w, h];
    c.margin = margin;
    c.baseSize = fontSize;
    c.missing = 0;
    c.newPage();
    return c;
  }

  get width() { return this.size[0] - this.margin * 2; }

  newPage() {
    this.page = this.doc.addPage(this.size);
    this.y = this.size[1] - this.margin;
  }
  ensure(h) { if (this.y - h < this.margin) this.newPage(); }

  measure(s, size) {
    try { return this.font.widthOfTextAtSize(s, size); } catch { return s.length * size; }
  }
  // 字型沒有的字（例如表情符號）會顯示成方框，記下數量提醒使用者
  countMissing(s) {
    const f = this.font.embedder?.font;
    if (!f?.hasGlyphForCodePoint) return;
    for (const ch of s) if (ch.trim() && !f.hasGlyphForCodePoint(ch.codePointAt(0))) this.missing += 1;
  }

  // 依寬度換行：中日文逐字換行，英文以單字為單位
  wrap(runs, size, maxWidth) {
    const units = [];
    for (const r of runs) {
      const t = clean(r.text);
      const parts = t.split(/(\n)/);
      for (const part of parts) {
        if (part === '\n') { units.push({ br: true }); continue; }
        const re = /[A-Za-z0-9_\-.,:;!?'"()[\]{}<>/@#$%^&*+=|~`]+\s*|\s+|./gu;
        let m;
        while ((m = re.exec(part))) units.push({ text: m[0], bold: r.bold });
      }
    }
    const lines = []; let line = []; let w = 0;
    const push = () => { lines.push(line); line = []; w = 0; };
    for (const u of units) {
      if (u.br) { push(); continue; }
      let uw = this.measure(u.text, size);
      if (w + uw > maxWidth && line.length) {
        if (/^\s+$/.test(u.text)) continue; // 行尾空白不換行
        push();
        if (/^\s+$/.test(u.text)) continue;
      }
      // 單一英文字比整行還寬時，硬切
      if (uw > maxWidth && !CJK.test(u.text)) {
        let chunk = '';
        for (const ch of u.text) {
          if (this.measure(chunk + ch, size) > maxWidth && chunk) { line.push({ ...u, text: chunk }); push(); chunk = ''; }
          chunk += ch;
        }
        u.text = chunk; uw = this.measure(chunk, size);
      }
      line.push(u); w += uw;
    }
    if (line.length || !lines.length) push();
    return lines;
  }

  drawLine(units, x, y, size, color = TEXT) {
    let cx = x;
    const merged = [];
    for (const u of units) {
      const last = merged[merged.length - 1];
      if (last && last.bold === u.bold) last.text += u.text; else merged.push({ ...u });
    }
    for (const u of merged) {
      const text = u.text.replace(/\s+$/, (s) => (u === merged[merged.length - 1] ? '' : s));
      if (!text) continue;
      this.countMissing(text);
      this.page.drawText(text, { x: cx, y, size, font: this.font, color });
      if (u.bold) this.page.drawText(text, { x: cx + size * 0.03, y, size, font: this.font, color }); // 單一字重：以重疊模擬粗體
      cx += this.measure(u.text, size);
    }
  }

  // 段落：runs = 字串或 [{ text, bold }]
  async paragraph(runs, { size = this.baseSize, bold = false, indent = 0, before = 0, after = size * 0.6, lineHeight = 1.55, bullet = null, color } = {}) {
    throwIfAborted(this.signal);
    const list = typeof runs === 'string' ? [{ text: runs, bold }] : runs.map((r) => ({ ...r, bold: r.bold || bold }));
    const lh = size * lineHeight;
    const x = this.margin + indent;
    const lines = this.wrap(list, size, this.width - indent);
    this.y -= before;
    lines.forEach((line, i) => {
      this.ensure(lh);
      this.y -= lh;
      const baseY = this.y + (lh - size) / 2 + size * 0.12;
      if (bullet && i === 0) this.drawLine([{ text: bullet }], x - this.measure(`${bullet} `, size), baseY, size, color);
      this.drawLine(line, x, baseY, size, color);
    });
    this.y -= after;
    if (lines.length > 80) await tick();
  }

  heading(text, level = 1) {
    const size = [0, 20, 16.5, 14, 12.5, 12, 11.5][level] || 12;
    return this.paragraph(text, { size, bold: true, before: level <= 2 ? size * 0.6 : size * 0.3, after: size * 0.4, lineHeight: 1.35 });
  }

  // 表格：rows 為二維陣列（第一列可當表頭）
  async table(rows, { header = true, fontSize, onProgress } = {}) {
    if (!rows.length) return;
    const cols = Math.max(...rows.map((r) => r.length));
    let size = fontSize || Math.max(6, Math.min(this.baseSize - 1, 13 - cols * 0.5));
    const pad = 4;
    const natural = Array.from({ length: cols }, (_, c) => {
      let max = 0;
      for (const r of rows.slice(0, 200)) max = Math.max(max, Math.min(260, this.measure(clean(r[c]).split('\n')[0] || '', size)));
      return max + pad * 2;
    });
    const minCol = Math.min(48, this.width / cols);
    let total = natural.reduce((a, b) => a + b, 0);
    let widths = natural.map((w) => Math.max(minCol, w));
    total = widths.reduce((a, b) => a + b, 0);
    widths = widths.map((w) => (w / total) * this.width);
    if (cols > 14) size = Math.max(5.5, size * 14 / cols);
    const lh = size * 1.35;

    const layoutRow = (r) => widths.map((w, c) => this.wrap([{ text: clean(r[c]) }], size, w - pad * 2));
    const rowHeight = (cells) => Math.max(1, ...cells.map((l) => l.length)) * lh + pad * 2;
    const drawSegment = (cells, isHead) => {
      const h = rowHeight(cells);
      const top = this.y;
      let x = this.margin;
      if (isHead) this.page.drawRectangle({ x, y: top - h, width: this.width, height: h, color: HEAD_BG });
      cells.forEach((lines, c) => {
        lines.forEach((line, i) => this.drawLine(line.map((u) => ({ ...u, bold: isHead })), x + pad, top - pad - (i + 1) * lh + (lh - size) / 2 + size * 0.15, size));
        this.page.drawRectangle({ x, y: top - h, width: widths[c], height: h, borderColor: GRAY, borderWidth: 0.5 });
        x += widths[c];
      });
      this.y = top - h;
    };
    const pageBreak = () => { this.newPage(); if (headCells) drawSegment(headCells, true); };
    // 一列太高放不下時跨頁分段繪製（例如儲存格內有大量文字），不會超出頁面
    const drawRow = (cells) => {
      let rest = cells;
      for (;;) {
        const need = rowHeight(rest);
        if (this.y - need >= this.margin) { drawSegment(rest, false); return; }
        const room = Math.floor((this.y - this.margin - pad * 2) / lh);
        const freshRoom = this.size[1] - this.margin * 2 - (headCells ? rowHeight(headCells) : 0);
        if (need <= freshRoom || room < 3) { pageBreak(); continue; }
        drawSegment(rest.map((l) => l.slice(0, room)), false);
        rest = rest.map((l) => l.slice(room));
        pageBreak();
      }
    };
    const headCells = header ? layoutRow(rows[0]) : null;
    if (headCells) { if (this.y - rowHeight(headCells) < this.margin) this.newPage(); drawSegment(headCells, true); }
    const body = header ? rows.slice(1) : rows;
    for (let i = 0; i < body.length; i += 1) {
      drawRow(layoutRow(body[i]));
      if (i % 200 === 199) { throwIfAborted(this.signal); onProgress?.((i + 1) / body.length); await tick(); }
    }
    this.y -= this.baseSize * 0.8;
  }

  async image(bytes, mime) {
    const img = mime === 'image/png' ? await this.doc.embedPng(bytes) : await this.doc.embedJpg(bytes);
    // 圖片像素以 96 DPI 換算成 pt，再限制在版面內
    const scale = Math.min(0.75, this.width / img.width, (this.size[1] - this.margin * 2) / img.height);
    const w = img.width * scale; const h = img.height * scale;
    this.ensure(h + 6);
    this.y -= h;
    this.page.drawImage(img, { x: this.margin, y: this.y, width: w, height: h });
    this.y -= 8;
  }

  async save({ pageNumbers = true } = {}) {
    if (pageNumbers) {
      const pages = this.doc.getPages();
      pages.forEach((p, i) => {
        const t = `${i + 1} / ${pages.length}`;
        p.drawText(t, { x: (this.size[0] - this.measure(t, 8)) / 2, y: this.margin / 2 - 4, size: 8, font: this.font, color: MUTED });
      });
    }
    return this.doc.save();
  }
}
