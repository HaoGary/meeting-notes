// 匯率資訊（預覽模式：mockFx 規則同 migration 20270126090000 與 Edge Function fx-rates）
import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const VIEWER = { id: 'xiaohua', password: 'Demo1234' };

test('匯率資訊：預設 5 個幣別、現金／即期切換、走勢期間、雙向換算、新增與移除幣別、手動更新限頻', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page);
  await page.locator('[aria-label="主選單"]').getByText('匯率資訊').click();
  await expect(page).toHaveURL(/#fx-rates$/);
  await expect(page.getByRole('heading', { name: '匯率資訊' })).toBeVisible();
  await expect(page.getByText(/預覽模式/)).toBeVisible();
  const cards = page.getByRole('button', { name: /走勢$/ });
  await expect(cards).toHaveCount(5);
  for (const n of ['美金（USD）', '日圓（JPY）', '歐元（EUR）', '人民幣（CNY）', '港幣（HKD）']) await expect(page.getByRole('button', { name: `${n} 走勢` })).toBeVisible();
  // 換算：台幣 10,000 → 美金（即期銀行賣出）；對調 → 外幣換台幣用銀行買入
  const result = page.getByTestId('fx-result');
  await expect(page.getByText(/以即期銀行賣出 .* 計算/)).toBeVisible();
  const usdCard = page.getByRole('button', { name: '美金（USD） 走勢' });
  const sell = Number((await usdCard.locator('p').filter({ hasText: /^\d/ }).nth(1).innerText()).replace(/,/g, ''));
  await expect(result).toHaveText((Math.round((10000 / sell) * 100) / 100).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  await page.getByRole('button', { name: '對調換算方向' }).click();
  await expect(page.getByText(/以即期銀行買入 .* 計算/)).toBeVisible();
  // 現金：韓元沒有即期報價 → 切回即期時換算顯示沒有報價
  await page.getByRole('combobox', { name: '外幣' }).click(); await page.getByRole('option', { name: '韓元（KRW）' }).click();
  await expect(page.getByText('臺灣銀行沒有即期報價').first()).toBeVisible();
  await page.getByRole('button', { name: '現金' }).click();
  await expect(page.getByText(/以現金銀行買入 .* 計算/)).toBeVisible();
  // 走勢期間
  const chart = page.getByRole('region', { name: '匯率走勢' });
  await expect(chart.getByRole('img')).toBeVisible();
  await chart.getByRole('button', { name: '1 年' }).click();
  await expect(chart.getByText(/2\d\d 個營業日/)).toBeVisible();
  // 新增／移除幣別（記住選擇）
  await page.getByRole('combobox', { name: '新增幣別' }).click(); await page.getByRole('option', { name: '英鎊（GBP）' }).click();
  await expect(cards).toHaveCount(6);
  await page.getByRole('button', { name: '移除 港幣（HKD）' }).click();
  await expect(cards).toHaveCount(5);
  await page.reload();
  await expect(page.getByRole('button', { name: '英鎊（GBP） 走勢' })).toBeVisible();
  // 手動更新：剛同步過 → 不重複請求
  await page.getByRole('button', { name: '更新', exact: true }).click();
  await expect(page.getByText('剛更新過，顯示目前資料')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  errors.assertNone();
});

test('匯率資訊：沒有管理市場情報權限也能看，但沒有更新按鈕；手機版不爆版', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'fx-rates', VIEWER);
  await expect(page.getByRole('heading', { name: '匯率資訊' })).toBeVisible();
  await expect(page.getByRole('button', { name: /走勢$/ })).toHaveCount(5);
  await expect(page.getByRole('button', { name: '更新', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/fx-mobile.png', fullPage: true });
});
