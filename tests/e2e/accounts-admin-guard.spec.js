import { test, expect } from '@playwright/test';
import { login } from './helpers';

// 只有「帳號管理」權限（沒有「權限管理」）的人，不能重設系統管理員的密碼，以免取得管理員身分
test('帳號管理：沒有權限管理權限時不能重設系統管理員密碼，一般帳號可以', async ({ page }) => {
  await login(page, 'permissions');
  await page.getByRole('checkbox', { name: '會議管理者：帳號管理' }).check();
  await expect(page.getByRole('checkbox', { name: '會議管理者：權限管理' })).not.toBeChecked();
  await page.getByRole('button', { name: '儲存變更' }).click();
  await expect(page.getByText(/項權限變更尚未儲存/)).toHaveCount(0);
  await page.getByRole('banner').getByText('Gary Chen').click();
  await page.getByRole('menuitem', { name: '登出' }).click();

  await login(page, 'accounts', { id: 'yijun', password: 'Demo1234' });
  const reset = async (name) => {
    await page.getByRole('button', { name: `${name} 更多操作` }).first().click();
    await page.getByRole('menuitem', { name: '重設密碼' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '寄送重設信' }).click();
  };
  await reset('Gary Chen');
  await expect(page.getByText('操作系統管理員帳號需要「權限管理」權限')).toBeVisible();
  await reset('王大明');
  await expect(page.getByText(/已寄送重設密碼信給/)).toBeVisible();
});
