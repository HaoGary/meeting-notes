import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const MANAGER = { id: 'yijun', password: 'Demo1234' };
const row = (page, text) => page.locator('tbody tr', { hasText: text });
const openMenu = async (page, name) => page.getByRole('button', { name: `${name} 更多操作` }).click();

test('表單管理：頁籤、新增、編輯、複製、版本紀錄、啟用停用', async ({ page }) => {
  const err = trackErrors(page);
  await login(page);
  await page.getByRole('button', { name: '表單管理' }).first().click();
  await expect(page).toHaveURL(/#forms$/);
  await expect(row(page, '請假申請單')).toBeVisible();

  // 新增頁籤 → 篩選
  await page.getByRole('button', { name: '新增頁籤' }).click();
  await page.getByLabel('頁籤名稱').fill('財務');
  await page.getByRole('dialog').getByRole('button', { name: '新增' }).click();
  await expect(page.getByRole('button', { name: /^財務（/ })).toBeVisible();
  await page.getByRole('button', { name: /^財務（/ }).click();
  await expect(page.getByText('還沒有表單', { exact: false }).or(page.getByText('沒有符合條件的表單'))).toBeVisible();

  // 新增表單（預設放在目前頁籤）
  await page.getByRole('button', { name: '新增表單' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('表單名稱').fill('報帳單');
  await dlg.getByLabel('表單代碼').fill('Expense-Claim');
  await expect(dlg.getByLabel('表單代碼')).toHaveValue('expenseclaim');
  await dlg.getByLabel('表單代碼').fill('leave_request');
  await dlg.getByRole('button', { name: '建立' }).click();
  await expect(dlg.getByText('已被使用')).toBeVisible();
  await dlg.getByLabel('表單代碼').fill('expense_claim');
  await dlg.getByRole('button', { name: '建立' }).click();
  await expect(dlg).toBeHidden();
  await expect(row(page, '報帳單')).toContainText('草稿');

  // 草稿表單不能刪除以外的頁籤：刪除頁籤會被阻止
  await page.getByRole('button', { name: '頁籤「財務」更多操作' }).click();
  await page.getByRole('menuitem', { name: '刪除' }).click();
  await expect(page.getByRole('dialog')).toContainText('還有 1 張表單');
  await page.getByRole('button', { name: '知道了' }).click();

  // 全部表單 → 複製旅客報名表
  await page.getByRole('button', { name: /^全部表單（/ }).click();
  await openMenu(page, '旅客報名表');
  await page.getByRole('menuitem', { name: '複製表單' }).click();
  await expect(page.getByRole('dialog').getByLabel('表單名稱')).toHaveValue('旅客報名表（副本）');
  await page.getByRole('dialog').getByRole('button', { name: '複製' }).click();
  await expect(row(page, '旅客報名表（副本）')).toContainText('10');
  await expect(row(page, '旅客報名表（副本）')).toContainText('草稿');

  // 版本紀錄
  await openMenu(page, '旅客報名表');
  await page.getByRole('menuitem', { name: '版本紀錄' }).click();
  const vd = page.getByRole('dialog');
  await expect(vd.getByText('v3')).toBeVisible();
  await expect(vd.getByText('目前版本')).toBeVisible();
  await expect(vd.getByText('新增護照影本')).toBeVisible();
  await vd.getByRole('button', { name: '關閉' }).last().click();

  // 停用 → 啟用
  await page.getByLabel('請假申請單 啟用狀態').click();
  await expect(row(page, '請假申請單')).toContainText('已停用');
  await page.getByLabel('請假申請單 啟用狀態').click();
  await expect(row(page, '請假申請單')).toContainText('啟用中');

  // 有資料的表單不能刪除；沒有資料的可以
  await openMenu(page, '請假申請單');
  await page.getByRole('menuitem', { name: '刪除' }).click();
  await expect(page.getByRole('dialog')).toContainText('已有 6 筆資料');
  await page.getByRole('dialog').getByRole('button', { name: '關閉' }).last().click();
  await openMenu(page, '報帳單');
  await page.getByRole('menuitem', { name: '刪除' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(row(page, '報帳單')).toHaveCount(0);

  // 重新整理後資料仍在
  await page.reload();
  await expect(row(page, '旅客報名表（副本）')).toBeVisible();
  err.assertNone();
});

test('屬性管理：新增、選項、驗證、類型鎖定與安全刪除', async ({ page }) => {
  const err = trackErrors(page);
  await login(page, 'attributes');
  await expect(page.getByRole('heading', { name: '屬性管理' })).toBeVisible();

  // 新增下拉選單屬性（批次新增選項）
  await page.getByRole('button', { name: '新增屬性' }).click();
  const panel = page.getByRole('dialog', { name: '屬性設定' });
  await panel.getByRole('combobox', { name: '欄位類型' }).click();
  await page.getByRole('option', { name: '下拉選單' }).click();
  await panel.getByLabel('屬性名稱').fill('付款方式');
  await panel.getByLabel('屬性代碼').fill('payment_method');
  await panel.getByRole('button', { name: '批次新增' }).click();
  await page.getByLabel('批次選項').fill('信用卡\n轉帳\n現金');
  await page.getByRole('button', { name: '加入' }).click();
  await expect(panel.getByLabel('選項名稱 opt5')).toHaveValue('現金');
  await panel.getByRole('button', { name: '刪除選項 選項 1' }).click();
  await panel.getByRole('button', { name: '刪除選項 選項 2' }).click();
  await panel.getByRole('button', { name: '儲存' }).click();
  await expect(panel).toBeHidden();
  await expect(row(page, '付款方式')).toContainText('3 個選項');
  await expect(row(page, '付款方式')).toContainText('未使用');

  // 代碼重複
  await page.getByRole('button', { name: '新增屬性' }).click();
  await panel.getByLabel('屬性名稱').fill('重複');
  await panel.getByLabel('屬性代碼').fill('payment_method');
  await panel.getByRole('button', { name: '儲存' }).click();
  await expect(panel.getByText('已被使用')).toBeVisible();
  await panel.getByRole('button', { name: '取消' }).click();

  // 已有資料的屬性：類型鎖定；移除使用中的選項會被阻止
  await page.getByLabel('搜尋屬性').fill('leave_type');
  await page.getByRole('button', { name: '假別', exact: true }).click();
  await expect(panel.getByText(/已有 \d+ 筆資料使用，類型已鎖定/)).toBeVisible();
  await expect(panel.getByText('被 1 張表單使用')).toBeVisible();
  await panel.getByRole('button', { name: '刪除選項 特休' }).click();
  await panel.getByRole('button', { name: '儲存' }).click();
  await expect(panel.getByText('已有資料使用，不能刪除')).toBeVisible();
  await panel.getByRole('button', { name: '取消' }).click();

  // 被引用的屬性不能刪除 → 改為停用
  await page.getByLabel('搜尋屬性').fill('applicant_name');
  await openMenu(page, '申請人');
  await page.getByRole('menuitem', { name: '刪除' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText('無法刪除屬性');
  await expect(dlg).toContainText('請假申請單');
  await dlg.getByRole('button', { name: '改為停用' }).click();
  await expect(row(page, '申請人')).toContainText('停用');

  // 子表格：加入欄位
  await page.getByLabel('搜尋屬性').fill('travelers');
  await page.getByRole('button', { name: '同行旅客', exact: true }).click();
  await panel.getByRole('combobox', { name: '加入子表格欄位' }).click();
  await page.getByRole('option', { name: /飲食需求/ }).click();
  await expect(panel.getByText('diet・多選')).toBeVisible();
  await panel.getByRole('button', { name: '儲存' }).click();
  await expect(row(page, '同行旅客')).toContainText('4 個欄位');

  // 未使用的屬性可以刪除
  await page.getByLabel('搜尋屬性').fill('fax');
  await openMenu(page, '傳真號碼');
  await page.getByRole('menuitem', { name: '刪除' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(page.getByText('沒有符合條件的屬性')).toBeVisible();
  err.assertNone();
});

test('沒有表單設計權限：看不到表單中心，直接輸入網址也會被擋下', async ({ page }) => {
  const err = trackErrors(page);
  await login(page, 'attributes', MANAGER);
  await expect(page.getByText('沒有存取權限')).toBeVisible();
  await expect(page.getByRole('button', { name: '表單管理' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '屬性管理' })).toHaveCount(0);
  err.assertNone();
});

test('手機版：表單卡片、頁籤切換與管理', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const err = trackErrors(page);
  await login(page, 'forms');
  await expect(page.getByText('請假申請單')).toBeVisible();
  await page.getByRole('tab', { name: /客戶服務/ }).click();
  await expect(page.getByText('客訴處理單')).toBeVisible();
  await expect(page.getByText('請假申請單')).toHaveCount(0);
  await page.getByRole('button', { name: '管理頁籤' }).click();
  await expect(page.getByRole('dialog').getByText('行政管理')).toBeVisible();
  await page.getByRole('button', { name: '完成' }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
  err.assertNone();
});

test('頁籤可拖拉排序（鍵盤操作），重新整理後保留順序', async ({ page }) => {
  const err = trackErrors(page);
  await login(page, 'forms');
  const names = () => page.locator('[aria-label="頁籤"] [role=button][aria-label$="）"]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label').replace(/（.*$/, '')));
  await expect.poll(names).toEqual(['全部表單', '行政管理', '業務／訂單', '客戶服務']);
  const handle = page.getByRole('button', { name: '拖拉排序：客戶服務' });
  await handle.focus();
  for (const k of ['Space', 'ArrowUp', 'ArrowUp', 'Space']) { await page.keyboard.press(k); await page.waitForTimeout(250); }
  await expect.poll(names).toEqual(['全部表單', '客戶服務', '行政管理', '業務／訂單']);
  await page.waitForTimeout(400);
  await page.reload();
  await expect.poll(names).toEqual(['全部表單', '客戶服務', '行政管理', '業務／訂單']);
  err.assertNone();
});
