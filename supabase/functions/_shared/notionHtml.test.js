// node --test supabase/functions/_shared/notionHtml.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { notionToHtml, contentKey, countBlocks, richText } from './notionHtml.js';

const rt = (text, annotations = {}, href = null) => ({ plain_text: text, annotations, href });
const blk = (type, data, extra = {}) => ({ id: extra.id || Math.random().toString(36).slice(2), type, [type]: data, ...extra });

test('文字格式：粗體、斜體、底線、刪除線、程式碼、超連結、跳脫 HTML', () => {
  const h = richText([rt('粗', { bold: true }), rt('斜', { italic: true }), rt('底', { underline: true }), rt('刪', { strikethrough: true }), rt('a<b>', { code: true }), rt('連結', {}, 'https://x.com/?a=1&b=2'), rt('壞', {}, 'javascript:alert(1)')]);
  assert.match(h, /<b>粗<\/b>/); assert.match(h, /<i>斜<\/i>/); assert.match(h, /<u>底<\/u>/); assert.match(h, /<s>刪<\/s>/);
  assert.match(h, /a&lt;b&gt;/); assert.match(h, /<a href="https:\/\/x.com\/\?a=1&amp;b=2">連結<\/a>/);
  assert.doesNotMatch(h, /javascript/);
});

test('標題、清單（巢狀、編號、待辦）、表格、圖片、引言、程式碼', () => {
  const blocks = [
    blk('heading_1', { rich_text: [rt('標題一')] }),
    blk('heading_2', { rich_text: [rt('標題二')] }),
    blk('bulleted_list_item', { rich_text: [rt('甲')] }, { children: [blk('bulleted_list_item', { rich_text: [rt('甲-1')] })] }),
    blk('bulleted_list_item', { rich_text: [rt('乙')] }),
    blk('numbered_list_item', { rich_text: [rt('一')] }),
    blk('to_do', { rich_text: [rt('待辦')], checked: true }),
    blk('table', { table_width: 2, has_column_header: true }, { children: [
      blk('table_row', { cells: [[rt('欄 A')], [rt('欄 B')]] }), blk('table_row', { cells: [[rt('1')], [rt('2')]] })] }),
    blk('image', { type: 'file', file: { url: 'https://s3/x.png?sig=1' }, caption: [rt('說明')] }, { id: 'img1' }),
    blk('image', { type: 'external', external: { url: 'https://cdn/y.png' }, caption: [] }, { id: 'img2' }),
    blk('quote', { rich_text: [rt('引言')] }),
    blk('code', { rich_text: [rt('const a = 1 < 2;')], language: 'js' }),
    blk('unknown_type', { rich_text: [rt('其他')] }),
  ];
  const { html, unsupported, missingImages } = notionToHtml({ title: '測試', blocks, images: { img1: 'data:image/png;base64,AAAA' } });
  assert.match(html, /<h1>標題一<\/h1><h2>標題二<\/h2>/);
  assert.match(html, /<ul><li>甲<ul><li>甲-1<\/li><\/ul><\/li><li>乙<\/li><\/ul><ol><li>一<\/li><\/ol>/);
  assert.match(html, /☑ 待辦/);
  assert.match(html, /<th[^>]*>欄 A<\/th>/); assert.match(html, /<td[^>]*>2<\/td>/);
  assert.match(html, /<img src="data:image\/png;base64,AAAA"/);
  assert.match(html, /<a href="https:\/\/cdn\/y.png">圖片（無法內嵌，請開啟連結）<\/a>/);
  assert.match(html, /const a = 1 &lt; 2;/);
  assert.equal(missingImages, 1);
  assert.deepEqual(unsupported, ['unknown_type']);
  assert.equal(countBlocks(blocks), 15);
});

test('內容指紋：圖片簽章網址變動不影響，文字變動會改變', () => {
  const a = [blk('image', { type: 'file', file: { url: 'https://s3/x.png?sig=1', expiry_time: '1' } }, { id: 'i' })];
  const b = [blk('image', { type: 'file', file: { url: 'https://s3/x.png?sig=2', expiry_time: '2' } }, { id: 'i' })];
  assert.equal(contentKey({ title: 't', blocks: a }), contentKey({ title: 't', blocks: b }));
  const c = [blk('paragraph', { rich_text: [rt('甲')] }, { id: 'p' })];
  const d = [blk('paragraph', { rich_text: [rt('乙')] }, { id: 'p' })];
  assert.notEqual(contentKey({ title: 't', blocks: c }), contentKey({ title: 't', blocks: d }));
  assert.notEqual(contentKey({ title: 't', blocks: c }), contentKey({ title: 'u', blocks: c }));
});
