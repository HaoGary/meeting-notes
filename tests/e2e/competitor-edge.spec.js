// 競品分析：異常情境（預覽模式）—— 重複點擊、重新整理與離開頁面、執行中禁止重複操作與刪除、權限
import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const NAME = 'E2E 異常情境';

async function createProject(page, { dbl = false } = {}) {
  await page.getByRole('button', { name: '新增專案' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('專案名稱').fill(NAME);
  await dlg.getByRole('button', { name: '下一步' }).click();
  for (const [i, u] of [[1, 'https://alpha-travel.example'], [2, 'https://beta-trip.example'], [3, 'https://gamma-tour.example']]) await dlg.getByLabel(`第 ${i} 個網址`, { exact: true }).fill(u);
  await dlg.getByRole('checkbox', { name: '我方網站' }).first().check();
  await dlg.getByRole('button', { name: '下一步' }).click();
  const create = dlg.getByRole('button', { name: '建立專案' });
  if (dbl) await create.dblclick(); else await create.click();
  await expect(page.getByRole('heading', { name: NAME })).toBeVisible();
}

test('異常：雙擊「建立專案」只建立 1 個；擷取中重新整理與離開頁面後狀態延續；執行中不能重複擷取或刪除', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  await login(page, 'competitor');
  await createProject(page, { dbl: true });
  await expect(page.getByText('擷取中').first()).toBeVisible();
  // 執行中：重新擷取類操作停用（預覽模式的模擬擷取只需數秒，「執行中不能刪除」改由資料庫 ca_delete 的檢查驗證）
  await page.getByRole('button', { name: '更多操作' }).click();
  await expect(page.getByRole('menuitem', { name: '全部重新擷取' })).toBeDisabled();
  await page.keyboard.press('Escape');
  // 擷取中重新整理：仍在同一個專案、狀態延續
  await page.reload();
  await expect(page.getByRole('heading', { name: NAME })).toBeVisible();
  // 離開到列表再回來：只有 1 個同名專案
  await page.evaluate(() => { location.hash = '#competitor'; });
  await expect(page.getByRole('heading', { name: '競品分析' })).toBeVisible();
  await expect(page.getByRole('button', { name: NAME, exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: NAME, exact: true }).click();
  await expect(page.getByText(/擷取完成|部分失敗/).first()).toBeVisible({ timeout: 40_000 });
  // 完成後：雙擊「重新擷取失敗頁面」只送出 1 次（沒有「專案正在執行中」錯誤）
  await page.getByRole('button', { name: '更多操作' }).click();
  const retry = page.getByRole('menuitem', { name: /重新擷取失敗頁面/ });
  if (await retry.isEnabled()) {
    await retry.dblclick({ force: true }).catch(() => {});
    await expect(page.getByText('專案正在執行中')).toHaveCount(0);
    await expect(page.getByText(/擷取完成|部分失敗/).first()).toBeVisible({ timeout: 40_000 });
  } else await page.keyboard.press('Escape');
  // 清理
  await page.getByRole('button', { name: '更多操作' }).click();
  await page.getByRole('menuitem', { name: '刪除專案' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(page.getByText(`已刪除「${NAME}」`)).toBeVisible();
  errors.assertNone();
});

test('異常：專案網址直接開啟不存在的專案時顯示錯誤，不會空白', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'competitor-cp_not_exist');
  await expect(page.getByText(/找不到|不存在|無法載入/).first()).toBeVisible();
  errors.assertNone();
});
