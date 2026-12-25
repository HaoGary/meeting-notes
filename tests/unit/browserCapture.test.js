// 瀏覽器擷取（書籤小工具）：書籤程式碼、收到資料的白名單與長度上限、網域比對、頁面類型猜測
import { describe, expect, it } from 'vitest';
import { buildBookmarklet, normalizeCapture, guessCategory, sameSite, deviceOf, CAPTURE_LIMITS } from '../../src/features/competitor/browserCapture.js';

describe('瀏覽器擷取', () => {
  it('書籤：開啟後台擷取視窗（帶專案與網站），資料只送給後台的網址來源', () => {
    const code = buildBookmarklet({ appUrl: 'https://gary.github.io/meeting-notes/', projectId: 'p1', siteId: 's1' });
    expect(code.startsWith('javascript:')).toBe(true);
    const js = decodeURIComponent(code.slice(11));
    expect(js).toContain('"https://gary.github.io/meeting-notes/#ca-capture-p1~s1"');
    expect(js).toContain('"https://gary.github.io"'); // postMessage 的目標來源
    expect(() => new Function(js)).not.toThrow(); // 語法正確
  });
  it('收到的資料：只接受字串與預期欄位、移除控制字元、套用長度上限；網址不是 http(s) 不接受', () => {
    expect(normalizeCapture({ url: 'javascript:alert(1)' })).toBeNull();
    expect(normalizeCapture(null)).toBeNull();
    const d = normalizeCapture({ url: 'https://www.kkday.com/zh-tw/product/1', title: '北海道\u0007一日遊', text: 'x'.repeat(9000), evil: '<script>',
      meta: { headings: [{ level: 1, text: '標題' }, { level: 7, text: 'bad' }, { level: 2, text: '' }], nav: ['首頁', 1, { a: 1 }], ctas: Array(30).fill('預訂'), forms: -1, priceLike: 'yes' }, viewport: 390 });
    expect(d.title).toBe('北海道一日遊');
    expect(d.text).toHaveLength(CAPTURE_LIMITS.text);
    expect(d.meta.headings).toEqual([{ level: 1, text: '標題' }]);
    expect(d.meta.nav).toEqual(['首頁']); expect(d.meta.ctas).toHaveLength(20);
    expect([d.meta.forms, d.meta.priceLike]).toEqual([0, false]);
    expect('evil' in d).toBe(false);
    expect(deviceOf(d.viewport)).toBe('mobile'); expect(deviceOf(1280)).toBe('desktop');
  });
  it('網域比對與資料庫相同（去掉 www.）；頁面類型依網址猜測', () => {
    expect(sameSite('https://www.kkday.com/zh-tw/product/1', 'https://kkday.com')).toBe(true);
    expect(sameSite('https://kkday.com.evil.example/', 'https://kkday.com')).toBe(false);
    expect(guessCategory('https://www.kkday.com/zh-tw')).toBe('home');
    expect(guessCategory('https://www.kkday.com/zh-tw/product/productlist/北海道')).toBe('search');
    expect(guessCategory('https://www.kkday.com/zh-tw/product/123456')).toBe('detail');
    expect(guessCategory('https://gamma-tour.example/tours/hokkaido-5d')).toBe('detail');
    expect(guessCategory('https://x.example/about-us')).toBe('about');
  });
});
