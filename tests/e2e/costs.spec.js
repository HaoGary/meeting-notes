import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const MANAGER = { id: 'yijun', password: 'Demo1234' };

test('系統管理員可以看到平台費用總覽、圖表與明細', async ({ page }) => {
  const err = trackErrors(page);
  await login(page);
  await page.getByRole('button', { name: '平台費用管理' }).first().click();
  await expect(page).toHaveURL(/#costs$/);
  await expect(page.getByRole('heading', { name: '平台費用管理' })).toBeVisible();
  for (const k of ['本月累計花費', '今日花費', '上月花費', '累計總花費', '平台獲取點數', '手動加值總額']) await expect(page.getByText(k, { exact: true })).toBeVisible();
  for (const k of ['每日費用趨勢', '每月費用趨勢', '各服務費用占比', '各 AI 模型費用比較']) await expect(page.getByText(k, { exact: true })).toBeVisible();
  await expect(page.getByText(/Recraft：自動估算・更新於/)).toHaveCount(0); // 資料來源列已移除
  // 不顯示估算：明細沒有狀態欄、沒有「使用狀態」篩選、趨勢圖沒有估算圖例
  const table = page.locator('table');
  await expect(table.locator('tbody tr').first()).toBeVisible();
  await expect(table.getByRole('columnheader', { name: '狀態' })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: '使用狀態' })).toHaveCount(0);
  await expect(page.getByText('估算', { exact: true })).toHaveCount(0);
  // 明細收合：次數、Token、原幣金額等收在展開列
  await expect(table.getByText('原幣金額')).toHaveCount(0);
  await table.getByRole('button', { name: /^展開明細：/ }).first().click();
  await expect(table.getByText('原幣金額')).toBeVisible();
  await expect(table.getByText('更新時間')).toBeVisible();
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
  await expect(page.getByText('本月累計花費')).toBeVisible();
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

test('移除預估本月總花費；手動加值總額只算加值（不含調整）', async ({ page }) => {
  const err = trackErrors(page);
  await login(page, 'accounts');
  await expect(page.getByText('預估本月總花費')).toHaveCount(0);
  const row = page.getByRole('row', { name: /林怡君/ });
  await row.getByRole('button', { name: /林怡君 的 AI 點數/ }).click();
  const dlg = page.getByRole('dialog', { name: 'AI 點數：林怡君' });
  await dlg.getByLabel('金額').fill('100');
  await dlg.getByRole('button', { name: '加值', exact: true }).last().click();
  await expect(page.getByText(/已加值 \+NT\$100\.00/)).toBeVisible();
  await dlg.getByRole('button', { name: '調整', exact: true }).first().click();
  await dlg.getByLabel('金額').fill('5');
  await dlg.getByLabel('原因（必填）').fill('補償');
  await dlg.getByRole('button', { name: '調整', exact: true }).last().click();
  await expect(page.getByText(/已調整 \+NT\$5\.00/)).toBeVisible();
  await dlg.getByRole('button', { name: '關閉' }).last().click();
  await page.locator('[aria-label="主選單"]').getByText('平台費用管理').click();
  await expect(page.getByText('預估本月總花費')).toHaveCount(0);
  const card = page.getByLabel('費用總覽').getByText('手動加值總額').locator('xpath=ancestor::div[contains(@class,"MuiPaper-root")][1]');
  // 示範加值每人 NT$500（啟用中與停用帳號共 6 人）＋這次 NT$100；調整 NT$5 不計入
  await expect(card).toContainText('NT$3,100');
  await expect(card).toContainText('本月・累計 NT$3,100（7 筆）');
  err.assertNone();
});

test('平台獲取點數：顯示本月與累計向使用者扣的點數', async ({ page }) => {
  await login(page);
  await expect(page.getByRole('button', { name: /^AI 點數 / })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => {
    const k = 'meeting-notes-preview-db-v7'; const db = JSON.parse(localStorage.getItem(k)); const now = Date.now();
    db.aiUsage = [{ userId: 'u2', at: now - 60e3 }, { userId: 'u2', at: now - 400 * 864e5 }]; // 本月 1 次、一年多前 1 次
    db.imageStudioUsage = [];
    localStorage.setItem(k, JSON.stringify(db));
  });
  await page.goto('./#costs');
  await page.reload();
  const card = page.getByLabel('費用總覽').getByText('平台獲取點數').locator('xpath=ancestor::div[contains(@class,"MuiPaper-root")][1]');
  await expect(card).toContainText('NT$0.36'); // 0.01 × 32.6 × 1.1
  await expect(card).toContainText('本月・累計 NT$0.72');
});

test('費用期間：單一欄位選擇區間（先點開始日、再點結束日），頁面不出現第二條捲軸', async ({ page }) => {
  const err = trackErrors(page);
  await login(page, 'costs');
  const field = page.getByLabel('費用期間');
  await expect(field).toHaveValue(/^\d{4}\/\d{2}\/01 – \d{4}\/\d{2}\/\d{2}$/); // 預設本月
  await field.click();
  const dlg = page.getByRole('dialog', { name: '選擇日期區間' });
  await expect(dlg).not.toContainText('點選開始日與結束日');
  await dlg.getByRole('gridcell', { name: '10', exact: true }).first().click();
  await expect(dlg).toContainText('請點選結束日');
  await dlg.getByRole('gridcell', { name: '5', exact: true }).first().click(); // 早於開始日 → 自動對調
  await expect(dlg).toHaveCount(0);
  await expect(field).toHaveValue(/\/05 – \d{4}\/\d{2}\/10$/);
  await expect(page.getByRole('button', { name: '本月', exact: true })).toHaveAttribute('aria-pressed', 'false');
  // 開啟月曆時整頁不捲動（只有內容區捲動）
  await field.click();
  const bodyScroll = await page.evaluate(() => [getComputedStyle(document.body).overflow, document.documentElement.scrollHeight - window.innerHeight]);
  expect(bodyScroll[0]).toBe('hidden');
  await page.keyboard.press('Escape');
  err.assertNone();
});
