// 爬蟲失敗但已用手動上傳補上頁面：網站狀態顯示「已補資料」、覆蓋率要列出
import { describe, expect, it } from 'vitest';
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
