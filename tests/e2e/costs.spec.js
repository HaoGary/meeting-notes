import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const MANAGER = { id: 'yijun', password: 'Demo1234' };

test('系統管理員可以看到平台費用總覽、圖表與明細', async ({ page }) => {
  const err = trackErrors(page);
  await login(page);
  await page.getByRole('button', { name: '平台費用管理' }).first().click();
  await expect(page).toHaveURL(/#costs$/);
  await expect(page.getByRole('heading', { name: '平台費用管理' })).toBeVisible();
  for (const k of ['本月累計花費', '今日花費', '上月花費', '預估本月總花費', '累計總花費']) await expect(page.getByText(k, { exact: true })).toBeVisible();
  for (const k of ['每日費用趨勢', '每月費用趨勢', '各服務費用占比', '各 AI 模型費用比較']) await expect(page.getByText(k, { exact: true })).toBeVisible();
  await expect(page.getByText(/Recraft：自動估算・更新於/)).toHaveCount(0); // 資料來源列已移除
  // 明細：實際與估算分開標示；自動計算的紀錄不可修改
  const table = page.locator('table');
  await expect(table.getByText('估算').first()).toBeVisible();
  await expect(table.getByText('實際').first()).toBeVisible();
  // 篩選只看估算（等模型清單載入完再操作，避免選單重新渲染）
  await expect(page.getByRole('combobox', { name: '使用狀態' })).toHaveText('實際＋估算');
  await expect(async () => {
    await page.getByRole('combobox', { name: '使用狀態' }).click();
    await page.getByRole('option', { name: '只看估算' }).click();
    await expect(page.getByRole('combobox', { name: '使用狀態' })).toHaveText('只看估算', { timeout: 1000 });
  }).toPass();
  await expect(table.locator('tbody tr').first()).toBeVisible();
  await expect(table.locator('tbody').getByText('實際', { exact: true })).toHaveCount(0);
  err.assertNone();
});

test('新增手動費用與匯率設定', async ({ page }) => {
  const err = trackErrors(page);
  await login(page, 'costs');
  await expect(page.getByText('本月累計花費')).toBeVisible();
  await page.getByRole('button', { name: '新增費用' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('combobox', { name: '服務' }).click();
  await page.getByRole('option', { name: 'Supabase' }).first().click();
  await dlg.getByLabel('使用項目').fill('E2E 測試帳單');
  await dlg.getByLabel('金額', { exact: true }).fill('12.5');
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.locator('table').getByText('E2E 測試帳單')).toBeVisible();
  // 匯率設定
  await page.getByRole('button', { name: '更多設定' }).click();
  await page.getByRole('menuitem', { name: '匯率設定' }).click();
  await expect(page.getByRole('dialog').getByText('USD').first()).toBeVisible();
  err.assertNone();
});

test('非系統管理員看不到入口，直接輸入網址也會被擋下', async ({ page }) => {
  const err = trackErrors(page);
  await login(page, 'costs', MANAGER);
  await expect(page.getByText('沒有存取權限')).toBeVisible();
  await expect(page.getByText('僅開放系統管理員使用')).toBeVisible();
  await expect(page.getByRole('button', { name: '平台費用管理' })).toHaveCount(0);
  await expect(page.getByText('本月累計花費')).toHaveCount(0);
  err.assertNone();
});

test('手機版：費用總覽與明細卡片', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const err = trackErrors(page);
  await login(page, 'costs');
  await expect(page.getByText('預估本月總花費')).toBeVisible();
  await expect(page.getByText('費用明細')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);
  err.assertNone();
});

// Higgsfield 連線測試：已登入的系統管理員從平台費用管理執行（只驗證憑證與費用預估，不生成圖片）
test('平台費用管理：Higgsfield 連線測試顯示憑證狀態與費用預估，不生成圖片', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'costs');
  await page.getByRole('button', { name: '更多設定' }).click();
  await page.getByRole('menuitem', { name: 'Higgsfield 連線測試' }).click();
  const dlg = page.getByRole('dialog', { name: 'Higgsfield 連線測試' });
  await expect(dlg).toContainText('不會生成圖片');
  await dlg.getByRole('button', { name: '開始驗證' }).click();
  await expect(dlg.getByTestId('hf-verify-result')).toContainText('憑證有效');
  await expect(dlg.getByTestId('hf-verify-result')).toContainText('US$0.01');
  await expect(dlg.getByTestId('hf-verify-result')).toContainText('meta/muse-image-2.0/text-to-image');
  errors.assertNone();
});
