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
  const table = page.locator('table').last(); // 費用明細（上方另有「使用中的 API」表格）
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

test('使用中的 API：本月用量、費用、額度與加值提示，連到官方帳單頁；登錄餘額後自動扣算', async ({ page }) => {
  const err = trackErrors(page);
  await login(page, 'costs');
  const panel = page.getByRole('region', { name: '使用中的 API' });
  await expect(panel.getByRole('columnheader', { name: '餘額／額度' })).toBeVisible();
  // Tavily：官方額度 860 / 1,000（86%）→ 建議加值，上方提示
  const tavily = panel.getByRole('row', { name: /Tavily/ });
  await expect(tavily.getByText('860 / 1,000（86%）')).toBeVisible();
  await expect(tavily.getByText('建議加值')).toBeVisible();
  await expect(panel.getByRole('alert')).toContainText('Tavily');
  const link = tavily.getByRole('link', { name: 'Tavily 帳單與加值頁（另開視窗）' });
  await expect(link).toHaveAttribute('href', 'https://app.tavily.com/billing');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
  // Recraft：未登錄 → 登錄餘額 US$1（門檻 0.5）→ 顯示約剩
  const recraft = panel.getByRole('row', { name: /Recraft/ });
  await expect(recraft.getByText('未登錄餘額')).toBeVisible();
  await recraft.getByRole('button', { name: 'Recraft 餘額設定' }).click();
  const dlg = page.getByRole('dialog', { name: 'Recraft 餘額設定' });
  await dlg.getByLabel('帳單／加值頁網址').fill('http://x');
  await expect(dlg.getByText('需以 https:// 開頭')).toBeVisible();
  await expect(dlg.getByRole('button', { name: '儲存' })).toBeDisabled();
  await dlg.getByLabel('帳單／加值頁網址').fill('https://www.recraft.ai/app/api');
  await dlg.getByLabel('目前餘額（USD）').fill('1');
  await dlg.getByLabel('低於多少時提示加值（USD）').fill('0.5');
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(dlg).toBeHidden();
  await expect(recraft.getByText('約剩 USD 1.00')).toBeVisible();
  await expect(recraft.getByText('正常')).toBeVisible();
  err.assertNone();
});

test('使用中的 API：手機版卡片', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'costs');
  const panel = page.getByRole('region', { name: '使用中的 API' });
  await expect(panel.getByText('860 / 1,000（86%）')).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Tavily 帳單與加值頁（另開視窗）' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await panel.screenshot({ path: 'test-results/costs-api-mobile.png' });
});
