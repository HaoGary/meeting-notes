import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

// AI 圖像工作室（預覽模式：不連線 Higgsfield，回傳示範圖）
const png1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('AI 圖像工作室：選單進入；文字生圖顯示預估費用、生成 2 張並顯示於畫布與紀錄；角色延伸需先上傳參考圖', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'meetings');
  await page.locator('[aria-label="主選單"]').getByText('AI 圖像工作室').click();
  await expect(page).toHaveURL(/#image-studio$/);
  await expect(page.getByRole('heading', { name: 'AI 圖像工作室' })).toBeVisible();
  // 角色延伸：沒有參考圖不能生成
  await expect(page.getByTestId('is-estimate')).toHaveText('請先上傳角色參考圖');
  await expect(page.getByRole('button', { name: /^生成/ })).toBeDisabled();
  // 上傳參考圖後可預估
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'fox.png', mimeType: 'image/png', buffer: png1 });
  await expect(page.getByRole('img', { name: '角色參考圖' })).toHaveCount(1);
  await expect(page.getByTestId('is-estimate')).toContainText('預估 US$0.010');
  // 文字生圖
  await page.getByRole('button', { name: '文字生圖' }).click();
  await expect(page.getByTestId('is-estimate')).toHaveText('請輸入提示詞');
  await page.getByLabel('提示詞').fill('一隻戴綠色圍巾的橘色狐狸');
  await page.getByLabel('生成數量').click(); await page.getByRole('option', { name: '2 張' }).click();
  await expect(page.getByTestId('is-estimate')).toContainText('× 2 = US$0.020');
  await page.getByRole('button', { name: '生成 2 張' }).click();
  await expect(page.getByTestId('is-canvas-image')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(2);
  await expect(page.getByTestId('is-props')).toContainText('文字生圖');
  await expect(page.getByRole('button', { name: '去背' })).toBeDisabled();
  // 用此圖延伸：加入角色參考圖並切到角色延伸
  await page.getByRole('button', { name: '用此圖延伸' }).click();
  await expect(page.getByRole('img', { name: '角色參考圖' })).toHaveCount(2);
  errors.assertNone();
});

test('AI 圖像工作室：沒有權限管理權限的帳號看不到選單、直接開網址顯示無權限', async ({ page }) => {
  await login(page, 'image-studio', { id: 'yijun', password: 'Demo1234' });
  await expect(page.locator('[aria-label="主選單"]').getByText('AI 圖像工作室')).toHaveCount(0);
  await expect(page.getByText('AI 圖像工作室目前僅開放系統管理者測試。')).toBeVisible();
});
