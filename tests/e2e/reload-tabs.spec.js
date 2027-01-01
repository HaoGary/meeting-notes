// 重新整理停在目前頁面與分頁（hash 路由 #page~<tab>）
import { test, expect } from '@playwright/test';
import { login } from './helpers';

test('重新整理：各頁面停在原頁；AI 市場情報與權限管理停在原分頁與原主題', async ({ page }) => {
  await login(page);
  await expect(page.getByRole('heading', { name: '會議紀錄' })).toBeVisible();
  for (const p of ['vectorize', 'pixel-fix', 'convert', 'forms', 'attributes', 'competitor', 'image-studio', 'ai-usage', 'accounts', 'costs', 'account']) {
    await page.evaluate((h) => { location.hash = h; }, p);
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`#${p}$`));
  }
  // AI 市場情報：兩個主題，選第二個、切到 AI 深度研究 → 重新整理
  await page.evaluate(() => { location.hash = 'market-intel'; });
  for (const n of ['旅遊', '半導體']) {
    await page.getByRole('button', { name: '新增主題' }).click();
    const dlg = page.getByRole('dialog', { name: '新增主題' });
    await dlg.getByLabel('主題名稱').fill(n);
    await dlg.getByRole('button', { name: '儲存' }).click();
    await expect(dlg).toBeHidden();
  }
  await page.getByRole('combobox', { name: '追蹤主題' }).click(); await page.getByRole('option', { name: '旅遊' }).click();
  await page.getByRole('tab', { name: 'AI 深度研究' }).click();
  await expect(page).toHaveURL(/#market-intel~research$/);
  await page.reload();
  await expect(page.getByRole('tab', { name: 'AI 深度研究' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('combobox', { name: '追蹤主題' })).toHaveText('旅遊');
  // 上一頁回到前一個分頁
  await page.getByRole('tab', { name: '市場數據' }).click();
  await expect(page).toHaveURL(/#market-intel~data$/);
  await page.goBack();
  await expect(page.getByRole('tab', { name: 'AI 深度研究' })).toHaveAttribute('aria-selected', 'true');
  // 選單進入 → 預設第一個分頁
  await page.locator('[aria-label="主選單"]').getByText('AI 市場情報').click();
  await expect(page).toHaveURL(/#market-intel$/);
  await expect(page.getByRole('tab', { name: '情報總覽' })).toHaveAttribute('aria-selected', 'true');
  // 權限管理：異動紀錄、維修公告
  await page.evaluate(() => { location.hash = 'permissions'; });
  await page.getByRole('tab', { name: '維修公告' }).click();
  await expect(page).toHaveURL(/#permissions~maintenance$/);
  await page.reload();
  await expect(page.getByRole('tab', { name: '維修公告' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: '異動紀錄' }).click();
  await page.reload();
  await expect(page.getByRole('tab', { name: '異動紀錄' })).toHaveAttribute('aria-selected', 'true');
});
