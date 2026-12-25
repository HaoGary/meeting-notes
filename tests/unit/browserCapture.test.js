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

// 爬蟲失敗但已用手動／瀏覽器擷取補上頁面：網站狀態顯示「已補資料」、覆蓋率要列出
import { displaySiteStatus, manualPagesOf, hasSitePages, missingCoverage, SITE_STATUS } from '../../src/features/competitor/constants.js';
describe('補資料的網站', () => {
  const pages = [{ siteId: 'k', source: 'manual' }, { siteId: 'k', source: 'manual' }, { siteId: 'k', source: 'crawl' }, { siteId: 'x', source: 'manual' }];
  it('手動頁面數只算這個網站的 manual 頁面', () => {
    expect(manualPagesOf({ id: 'k' }, pages)).toBe(2);
    expect(manualPagesOf({ id: 'z' }, pages)).toBe(0);
    expect(manualPagesOf({ id: 'k' }, null)).toBe(0);
  });
  it('爬蟲失敗或取消、但有手動頁面 → 已補資料；其他狀態不變', () => {
    expect(displaySiteStatus('failed', 1)).toBe('supplemented');
    expect(displaySiteStatus('cancelled', 2)).toBe('supplemented');
    expect(displaySiteStatus('failed', 0)).toBe('failed');
    expect(displaySiteStatus('done', 3)).toBe('done');
    expect(displaySiteStatus('crawling', 3)).toBe('crawling');
    expect(SITE_STATUS.supplemented.label).toBe('已補資料');
  });
  it('只有手動頁面（已擷取 0）的網站也算有頁面，覆蓋率會檢查它', () => {
    const kk = { id: 'k', pagesDone: 0, status: 'failed', categories: { home: 1 } };
    expect(hasSitePages(kk)).toBe(true);
    expect(hasSitePages({ pagesDone: 0, categories: {} })).toBe(false);
    const miss = missingCoverage({ sites: [kk], settings: { tasks: ['find'] } });
    expect(miss.map((m) => m.site.id)).toEqual(['k']);
  });
});
