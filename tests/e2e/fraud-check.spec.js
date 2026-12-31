// 智慧防詐查詢（預覽模式：mockFraud；正式版規則見 Edge Function fraud-check 與 20270112090000_fraud_check.sql）
import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const YIJUN = { id: 'yijun', password: 'Demo1234' };   // 會議管理者：有查詢權限、沒有審核權限
const DAMING = { id: 'daming', password: 'Demo1234' }; // 一般成員：沒有查詢權限
const chip = (page) => page.getByRole('button', { name: /^AI 點數 / });
const search = async (page, n) => { await page.getByLabel('電話號碼').fill(n); await page.getByRole('button', { name: '查詢', exact: true }).click(); };

test('查詢：各種寫法統一格式；官方紀錄高風險；首次扣點、7 天內再查不扣點', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'fraud-check', YIJUN);
  await expect(page.getByRole('heading', { name: '智慧防詐查詢' })).toBeVisible();
  await expect(chip(page)).toHaveAccessibleName('AI 點數 NT$500.00');
  await search(page, '0912-345-678');
  const r = page.getByTestId('fraud-result');
  await expect(r).toContainText('0912 345 678');
  await expect(r).toContainText('+886 912 345 678');
  await expect(page.getByTestId('fraud-level')).toHaveText('高風險');
  await expect(page.getByTestId('fraud-score')).toHaveText('70');
  await expect(r.getByText('官方紀錄', { exact: true })).toBeVisible();
  await expect(r).toContainText('165.npa.gov.tw');
  await expect(r).toContainText('本次查詢扣');
  await expect(chip(page)).toHaveAccessibleName('AI 點數 NT$499.66'); // 0.0095 × 32.6 × 1.1 = 0.34
  // 不同寫法（+886）視為同一號碼，命中快取、不扣點
  await search(page, '+886 912 345 678');
  await expect(r.getByText('快取', { exact: true })).toBeVisible();
  await expect(r).not.toContainText('本次查詢扣');
  await expect(chip(page)).toHaveAccessibleName('AI 點數 NT$499.66');
  // 官方查證入口
  await expect(page.getByRole('link', { name: '165 全民防騙網' })).toHaveAttribute('href', 'https://165.npa.gov.tw/');
  errors.assertNone();
});

test('查無資料：顯示「資料不足」與無分數，不顯示安全；無效號碼不查詢', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'fraud-check', YIJUN);
  await search(page, '0987654321');
  await expect(page.getByTestId('fraud-level')).toHaveText('資料不足');
  await expect(page.getByTestId('fraud-score')).toHaveText('—');
  await expect(page.getByTestId('fraud-summary')).toContainText('不代表號碼安全');
  await expect(page.getByText('安全號碼')).toHaveCount(0);
  await search(page, '12345');
  await expect(page.getByText(/號碼格式不正確/)).toBeVisible();
  await expect(page.getByTestId('fraud-result')).toHaveCount(0);
  errors.assertNone();
});

test('通報與審核：重複通報被擋；審核通過才計分；不能審核自己的通報；沒有權限看不到選單', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'fraud-check', YIJUN);
  await search(page, '0987654321');
  await page.getByRole('button', { name: '通報此號碼' }).click();
  let dlg = page.getByRole('dialog', { name: '通報可疑號碼' });
  await expect(dlg.getByRole('button', { name: '送出' })).toBeDisabled();
  await dlg.getByLabel('詐騙類型').click(); await page.getByRole('option', { name: '假貸款' }).click();
  await dlg.getByLabel('說明（選填）').fill('自稱貸款專員要求先付手續費');
  await dlg.getByRole('button', { name: '送出' }).click();
  await expect(page.getByText('已送出通報，審核通過後才會計入')).toBeVisible();
  await expect(page.getByTestId('fraud-result')).toContainText('0 筆（審核中 1）');
  await expect(page.getByTestId('fraud-level')).toHaveText('資料不足'); // 審核中不計分
  await page.getByRole('button', { name: '通報此號碼' }).click();
  dlg = page.getByRole('dialog', { name: '通報可疑號碼' });
  await dlg.getByLabel('詐騙類型').click(); await page.getByRole('option', { name: '假貸款' }).click();
  await dlg.getByRole('button', { name: '送出' }).click();
  await expect(dlg.getByText('你已通報過這個號碼（30 天內只能通報 1 次）')).toBeVisible();
  await dlg.getByRole('button', { name: '取消' }).click();
  await expect(page.getByRole('tab', { name: '審核通報' })).toHaveCount(0); // 沒有審核權限
  // 系統管理員審核
  await page.getByRole('banner').getByText('林怡君').click(); await page.getByRole('menuitem', { name: '登出' }).click();
  await login(page, 'fraud-check');
  await page.getByRole('tab', { name: '審核通報' }).click();
  await expect(page.getByText('自稱貸款專員要求先付手續費')).toBeVisible();
  await page.getByRole('button', { name: '通過' }).click();
  await expect(page.getByRole('alert').filter({ hasText: '已通過' })).toBeVisible();
  await page.getByRole('tab', { name: '查詢' }).click();
  await search(page, '0987654321');
  await expect(page.getByTestId('fraud-level')).toHaveText('低風險訊號');
  await expect(page.getByTestId('fraud-score')).toHaveText('10');
  await expect(page.getByTestId('fraud-result')).toContainText('假貸款');
  errors.assertNone();
});

test('權限：沒有「智慧防詐查詢」看不到選單，直接開網址顯示無權限', async ({ page }) => {
  await login(page, '', DAMING);
  await expect(page.getByRole('heading', { name: '會議紀錄' })).toBeVisible();
  await expect(page.locator('[aria-label="主選單"]').getByText('智慧防詐查詢')).toHaveCount(0);
  await page.goto('./#fraud-check');
  await expect(page.getByText(/沒有.*權限|無權限|智慧防詐查詢/).first()).toBeVisible();
  await expect(page.getByLabel('電話號碼')).toHaveCount(0);
});

test('手機版：結果卡片不爆版', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'fraud-check', YIJUN);
  await search(page, '02-2345-6789');
  await expect(page.getByTestId('fraud-level')).toHaveText('中風險');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
