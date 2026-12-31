// AI 點數（預覽模式：mockWallet 規則同 migration 20270109090000_ai_wallet.sql；示範匯率 32.6、倍率 1.1、每人示範加值 NT$500）
import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const DB_KEY = 'meeting-notes-preview-db-v7';
const YIJUN = { id: 'yijun', password: 'Demo1234' };
const chip = (page) => page.getByRole('button', { name: /^AI 點數 / });
const textMode = async (page, prompt) => {
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('AI 模型').click(); await page.getByRole('option', { name: 'Nano Banana 3' }).click();
  await page.getByLabel('提示詞').fill(prompt);
};

test('頁首顯示餘額；生圖預估顯示台幣；完成後扣點並記入帳號設定的點數紀錄', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio', YIJUN);
  await expect(chip(page)).toHaveAccessibleName('AI 點數 NT$500.00');
  await textMode(page, '扣點測試');
  await expect(page.getByTestId('is-estimate')).toHaveText('1 張・草稿 1K・預估 NT$1.20'); // 0.0336 × 32.6 × 1.1 = 1.2049
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  await expect(chip(page)).toHaveAccessibleName('AI 點數 NT$498.80');
  await chip(page).click();
  await expect(page.getByRole('heading', { name: '帳號設定' })).toBeVisible();
  const ledger = page.getByRole('list', { name: '點數紀錄' });
  await expect(ledger.getByRole('listitem')).toHaveCount(3);
  await expect(ledger.getByRole('listitem').nth(0)).toContainText('結算・AI 圖像工作室');
  await expect(ledger.getByRole('listitem').nth(0)).toContainText('實扣 NT$1.2');
  await expect(ledger.getByRole('listitem').nth(1)).toContainText('預扣・AI 圖像工作室');
  await expect(ledger.getByRole('listitem').nth(1)).toContainText('-NT$1.20');
  await expect(ledger.getByRole('listitem').nth(2)).toContainText('加值');
  await expect(ledger.getByRole('listitem').nth(2)).toContainText('+NT$500.00');
  // 非管理員：帳號管理看不到
  await expect(page.locator('[aria-label="主選單"]').getByText('帳號管理')).toHaveCount(0);
  errors.assertNone();
});

test('點數不足：不送出生圖、顯示餘額與需要的金額；頁首顯示提醒色', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio', YIJUN);
  await expect(chip(page)).toBeVisible();
  await page.evaluate((k) => {
    const db = JSON.parse(localStorage.getItem(k));
    db.wallet.lots.filter((l) => l.userId === 'u2').forEach((l) => { l.remaining = 0.5; });
    localStorage.setItem(k, JSON.stringify(db));
  }, DB_KEY);
  await page.reload();
  await expect(chip(page)).toHaveAccessibleName('AI 點數 NT$0.50（需要注意）');
  await textMode(page, '點數不足');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByText('AI 點數不足（餘額 NT$0.50，這次需要 NT$1.20），請洽管理員加值').first()).toBeVisible();
  const usage = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).imageStudioUsage || [], DB_KEY);
  expect(usage.filter((u) => u.kind === 'generate' && !/layers|analyze/.test(u.model))).toHaveLength(0);
  errors.assertNone();
});

test('管理員：帳號管理加值與調整（調整需填原因）；平台費用 › 匯率設定可改加成倍率', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'accounts');
  const row = page.getByRole('row', { name: /林怡君/ });
  await row.getByRole('button', { name: /林怡君 的 AI 點數 NT\$500\.00/ }).click();
  const dlg = page.getByRole('dialog', { name: 'AI 點數：林怡君' });
  await dlg.getByLabel('金額').fill('100');
  await dlg.getByLabel('備註（選填）').fill('12 月加值');
  await dlg.getByRole('button', { name: '加值', exact: true }).last().click();
  await expect(page.getByText('已加值 +NT$100.00，目前餘額 NT$600.00')).toBeVisible();
  await expect(dlg.getByRole('list', { name: '點數紀錄' }).getByRole('listitem').first()).toContainText('12 月加值・由 Gary Chen');
  // 調整：扣回需填原因
  await dlg.getByRole('button', { name: '調整', exact: true }).first().click();
  await dlg.getByRole('button', { name: '扣回' }).click();
  await dlg.getByLabel('金額').fill('30');
  await expect(dlg.getByRole('button', { name: '調整', exact: true }).last()).toBeDisabled();
  await dlg.getByLabel('原因（必填）').fill('重複加值');
  await dlg.getByRole('button', { name: '調整', exact: true }).last().click();
  await expect(page.getByText('已調整 -NT$30.00，目前餘額 NT$570.00')).toBeVisible();
  await dlg.getByRole('button', { name: '關閉' }).last().click();
  await expect(row.getByRole('button', { name: /林怡君 的 AI 點數 NT\$570\.00/ })).toBeVisible();

  // 加成倍率 1.1 → 1.2：之後的預估改用新倍率（0.0336 × 32.6 × 1.2 = 1.31）
  await page.locator('[aria-label="主選單"]').getByText('平台費用管理').click();
  await page.getByRole('button', { name: '更多設定' }).click();
  await page.getByRole('menuitem', { name: '匯率設定' }).click();
  const rates = page.getByRole('dialog', { name: '匯率設定' });
  await expect(rates.getByLabel('加成倍率')).toHaveValue('1.1');
  await rates.getByLabel('加成倍率').fill('5');
  await expect(rates.getByRole('button', { name: '儲存' })).toBeDisabled();
  await rates.getByLabel('加成倍率').fill('1.2');
  await rates.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已儲存 AI 點數計價')).toBeVisible();
  await rates.getByRole('button', { name: '完成' }).click();
  await page.locator('[aria-label="主選單"]').getByText('AI 圖像工作室').click();
  await textMode(page, '倍率測試');
  await expect(page.getByTestId('is-estimate')).toHaveText('1 張・草稿 1K・預估 NT$1.31');
  errors.assertNone();
});

test('手機版：頁首餘額不爆版', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'image-studio', YIJUN);
  await expect(chip(page)).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const box = await chip(page).boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});
