// 瀏覽器擷取（書籤小工具）：在真的瀏覽器裡讀取頁面文字（innerText 需要版面，jsdom 無法驗證）
import { test, expect } from '@playwright/test';
import { extractPage } from '../../src/features/competitor/browserCapture.js';

const run = (page) => page.evaluate(`(${extractPage.toString()})(document, window)`);

test('擷取文字：主要內容排在前面，頁首選單與頁尾放到最後', async ({ page }) => {
  const menu = Array.from({ length: 200 }, (_, i) => `選單項目${i}`).join(' ');
  await page.setContent(`<html><head><title>T</title></head><body>
    <header><a href="/a">下載 App 享優惠</a><nav>${menu}</nav></header>
    <div class="content"><h1>北海道五日遊</h1><p>每人 TWD 43,900 起，含來回機票</p><button>立即訂購</button></div>
    <footer>客服電話 版權所有</footer></body></html>`);
  const d = await run(page);
  expect(d.text.startsWith('北海道五日遊')).toBe(true);
  expect(d.text.indexOf('TWD 43,900')).toBeLessThan(d.text.indexOf('下載 App 享優惠'));
  expect(d.text).toContain('客服電話'); // 選單與頁尾仍保留，只是排在後面
  expect(d.meta.priceLike).toBe(true);
});

test('擷取文字：有 main 時只讀 main；內容太少時改讀整頁', async ({ page }) => {
  await page.setContent(`<body><nav>導覽</nav><main><nav>麵包屑</nav><p>${'內容'.repeat(150)}</p></main><footer>頁尾</footer></body>`);
  let d = await run(page);
  expect(d.text.startsWith('內容')).toBe(true);
  expect(d.text).toContain('麵包屑');
  expect(d.text).not.toContain('頁尾');
  await page.setContent(`<body><header>頁首選單</header><main><p>短</p></main><section><p>${'商品'.repeat(150)}</p></section></body>`);
  d = await run(page);
  expect(d.text.startsWith('短')).toBe(true);
  expect(d.text).toContain('商品');
  expect(d.text.indexOf('商品')).toBeLessThan(d.text.indexOf('頁首選單'));
});

test('擷取文字：超過 8000 字時保留主要內容', async ({ page }) => {
  await page.setContent(`<body><header><nav>${'選單 '.repeat(3000)}</nav></header><div><p>${'行程'.repeat(4500)}</p></div></body>`);
  const d = await run(page);
  expect(d.text).toHaveLength(8000);
  expect(d.text).not.toContain('選單');
});
