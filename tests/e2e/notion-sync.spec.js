// 文件工具 › Notion 文件同步（預覽模式：授權、資料夾選擇、同步都是模擬流程）
import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const NOTION = 'https://www.notion.so/besttour/2027-Q1-1f2e3d4c5b6a79881726354a5b6c7d8e';

test('新增任務：網址驗證、選擇資料夾、建立後立即同步、執行紀錄', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'notion-sync');
  await expect(page.getByRole('heading', { name: 'Notion 文件同步' })).toBeVisible();
  await expect(page.getByText('已連結')).toHaveCount(2);
  await expect(page.getByRole('button', { name: '產品週會紀錄', exact: true })).toBeVisible();

  await page.getByRole('button', { name: '新增同步任務' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('button', { name: '建立任務' }).click();
  await expect(dlg.getByText('請先驗證 Notion 頁面')).toBeVisible();
  await dlg.getByLabel('1. Notion 頁面網址').fill('https://example.com/abc');
  await dlg.getByRole('button', { name: '驗證' }).click();
  await expect(dlg.getByText('請貼上 Notion 頁面網址')).toBeVisible();
  await dlg.getByLabel('1. Notion 頁面網址').fill(`${NOTION.replace('2027-Q1', 'private')}`);
  await dlg.getByRole('button', { name: '驗證' }).click();
  await expect(dlg.getByText(/頁面沒有分享給整合/)).toBeVisible();
  await dlg.getByLabel('1. Notion 頁面網址').fill(NOTION);
  await dlg.getByRole('button', { name: '驗證' }).click();
  await expect(dlg.getByLabel('3. Google 文件名稱')).not.toHaveValue(''); // 驗證後帶入 Notion 頁面標題
  await dlg.getByLabel('2. Google Drive 資料夾').fill('https://example.com/folder');
  await dlg.getByRole('button', { name: '選擇資料夾' }).click();
  await expect(dlg.getByText('請貼上 Google Drive 資料夾網址')).toBeVisible();
  await dlg.getByLabel('2. Google Drive 資料夾').fill('https://drive.google.com/drive/u/0/folders/1AbCdEfGhIjKlMnOpQr');
  await dlg.getByRole('button', { name: '選擇資料夾' }).click();
  await expect(dlg.getByText('會議紀錄同步（模擬）')).toBeVisible();
  await dlg.getByLabel('3. Google 文件名稱').fill('E2E 同步文件');
  await dlg.getByRole('combobox', { name: '同步頻率' }).click();
  await page.getByRole('option', { name: '每週' }).click();
  await dlg.getByRole('combobox', { name: '星期' }).click();
  await page.getByRole('option', { name: '星期三' }).click();
  await dlg.getByRole('button', { name: '建立任務' }).click();
  await expect(page.getByText('已建立「E2E 同步文件」')).toBeVisible();

  const row = page.getByRole('row', { name: /E2E 同步文件/ });
  await expect(row.getByText('每週三 09:00')).toBeVisible();
  await expect(row.getByRole('link', { name: '開啟文件' })).toBeVisible({ timeout: 10_000 });
  await expect(row.getByText('正常')).toBeVisible();

  // 同一頁面、同一資料夾不能重複建立
  await page.getByRole('button', { name: '新增同步任務' }).click();
  await dlg.getByLabel('1. Notion 頁面網址').fill(NOTION);
  await dlg.getByRole('button', { name: '驗證' }).click();
  await dlg.getByLabel('2. Google Drive 資料夾').fill('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr');
  await dlg.getByRole('button', { name: '選擇資料夾' }).click();
  await expect(dlg.getByText('會議紀錄同步（模擬）')).toBeVisible();
  await dlg.getByRole('button', { name: '建立任務' }).click();
  await expect(dlg.getByText('這個 Notion 頁面已經同步到同一個資料夾')).toBeVisible();
  await dlg.getByRole('button', { name: '取消' }).click();

  // 執行紀錄：已建立文件；已建立文件的任務不能更換頁面
  await row.getByRole('button', { name: 'E2E 同步文件', exact: true }).click();
  const detail = page.getByRole('dialog');
  await expect(detail.getByText('已建立文件')).toBeVisible();
  await detail.getByRole('button', { name: '關閉' }).click();
  await row.getByRole('button', { name: 'E2E 同步文件 更多操作' }).click();
  await page.getByRole('menuitem', { name: '編輯' }).click();
  await expect(dlg.getByLabel('1. Notion 頁面網址')).toBeDisabled();
  await expect(dlg.getByText('已建立 Google 文件，不能更換頁面')).toBeVisible();
  await dlg.getByRole('button', { name: '取消' }).click();
  errors.assertNone();
});

test('同步：內容沒變不更新、Notion 異動後更新同一份文件、暫停與刪除', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'notion-sync');
  const row = page.getByRole('row', { name: /產品週會紀錄/ });
  const docHref = await row.getByRole('link', { name: '開啟文件' }).getAttribute('href');

  await row.getByRole('button', { name: '立即同步：產品週會紀錄' }).click();
  await expect(row.getByText('同步中')).toBeVisible();
  await expect(row.getByText('正常')).toBeVisible({ timeout: 10_000 });
  await row.getByRole('button', { name: '產品週會紀錄', exact: true }).click();
  const detail = page.getByRole('dialog');
  await expect(detail.getByRole('row').nth(1)).toContainText('內容沒變，略過');
  await expect(detail.getByRole('row').nth(1)).toContainText('手動');
  await detail.getByRole('button', { name: '關閉' }).click();

  await row.getByRole('button', { name: '產品週會紀錄 更多操作' }).click();
  await page.getByRole('menuitem', { name: '模擬 Notion 內容異動（預覽）' }).click();
  await row.getByRole('button', { name: '立即同步：產品週會紀錄' }).click();
  await expect(row.getByText('正常')).toBeVisible({ timeout: 10_000 });
  await row.getByRole('button', { name: '產品週會紀錄', exact: true }).click();
  await expect(detail.getByRole('row').nth(1)).toContainText('已更新文件');
  await detail.getByRole('button', { name: '關閉' }).click();
  expect(await row.getByRole('link', { name: '開啟文件' }).getAttribute('href')).toBe(docHref); // 文件網址不變

  await row.getByRole('button', { name: '產品週會紀錄 更多操作' }).click();
  await page.getByRole('menuitem', { name: '暫停同步' }).click();
  await expect(row.getByText('已暫停')).toBeVisible();
  await row.getByRole('button', { name: '產品週會紀錄 更多操作' }).click();
  await page.getByRole('menuitem', { name: '繼續同步' }).click();
  await expect(row.getByText('正常')).toBeVisible();

  await row.getByRole('button', { name: '產品週會紀錄 更多操作' }).click();
  await page.getByRole('menuitem', { name: '刪除' }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm.getByText('Google 文件預設保留在原資料夾。')).toBeVisible();
  await expect(confirm.getByRole('checkbox')).not.toBeChecked();
  await confirm.getByRole('button', { name: '刪除' }).click();
  await expect(page.getByText('已刪除任務「產品週會紀錄」，Google 文件已保留')).toBeVisible();
  await expect(page.getByRole('row', { name: /產品週會紀錄/ })).toHaveCount(0);
  errors.assertNone();
});

test('帳號連結：中斷後不能新增任務，重新連結後恢復；沒有權限看不到選單', async ({ page }) => {
  await login(page, 'notion-sync');
  await page.getByRole('button', { name: '中斷連結' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: '中斷連結' }).click();
  await expect(page.getByText('未連結')).toBeVisible();
  await expect(page.getByRole('button', { name: '新增同步任務' })).toBeDisabled();
  await page.getByRole('button', { name: '連結', exact: true }).click();
  await expect(page.getByText('已連結')).toHaveCount(2);
  await expect(page.getByRole('button', { name: '新增同步任務' })).toBeEnabled();

  await page.getByRole('banner').getByText('Gary Chen').click();
  await page.getByRole('menuitem', { name: '登出' }).click();
  await login(page, 'notion-sync', { id: 'xiaohua', password: 'Demo1234' });
  await expect(page.getByRole('navigation').getByText('Notion 文件同步')).toHaveCount(0);
  await expect(page.getByText(/沒有.*Notion 文件同步/).first()).toBeVisible();
});

test('手機版：任務以卡片顯示，可開啟執行紀錄', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await login(page, 'notion-sync');
  await expect(page.getByRole('button', { name: '客服常見問題整理', exact: true })).toBeVisible();
  await expect(page.getByText('每天 09:00')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.getByRole('button', { name: '客服常見問題整理', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('執行紀錄')).toBeVisible();
});
