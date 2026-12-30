import { test, expect, devices } from '@playwright/test';
import { login, trackErrors } from './helpers';

const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
test.use(iphone);

test('AI 圖像工作室（手機）：成果預覽滑出面板可用手指上下捲動，捲到底看得到圖層與操作', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海報');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(1, { timeout: 15_000 });
  await expect(page.getByTestId('is-history').getByText(/排隊中|生成中/)).toHaveCount(0, { timeout: 15_000 });
  await page.getByTestId('is-history').getByRole('button').first().click();
  const panel = page.getByRole('region', { name: '成果預覽' });
  await expect(panel).toBeVisible();
  const drawer = page.locator('.MuiDrawer-paper').filter({ has: panel });
  await page.getByRole('group', { name: '面板內容' }).getByRole('button', { name: '資訊' }).click(); // 資訊分頁內容較長
  expect(await drawer.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true); // 內容比畫面高，可捲動
  // 等滑出動畫結束（動畫中觸控位置會跟著移動）
  await expect.poll(() => drawer.evaluate((e) => getComputedStyle(e).transform)).toBe('none');
  await page.waitForTimeout(300);
  // 手指往上滑
  const box = await panel.boundingBox(); const x = Math.round(box.x + box.width / 2);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: 520 }] });
  for (let i = 1; i <= 12; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: 520 - i * 30 }] }); await page.waitForTimeout(16); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => drawer.evaluate((e) => e.scrollTop)).toBeGreaterThan(100);
  // 捲到底：詳細資訊完整出現，標題與分頁仍固定在上方
  await drawer.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await expect(page.getByTestId('is-props')).toBeInViewport();
  await expect(page.getByRole('group', { name: '面板內容' })).toBeInViewport();
  // 切到「編輯」：捲到底看得到圖層區
  await page.getByRole('group', { name: '面板內容' }).getByRole('button', { name: '編輯' }).click();
  await drawer.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await expect(page.getByText('按「圖層」把這張圖拆成背景與各元素（3–6 層）')).toBeInViewport();
  errors.assertNone();
});
