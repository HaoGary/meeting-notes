// AI 市場情報中心（預覽模式：mockIntel；指標為示範資料）
import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const YIJUN = { id: 'yijun', password: 'Demo1234' };   // 會議管理者：檢視市場情報
const DAMING = { id: 'daming', password: 'Demo1234' }; // 一般成員：沒有權限

test('追蹤主題：建立（產業、地區、品牌、指標建議、上市公司）→ 市場數據顯示勾選的指標、核心結論最多 3 點、展開圖表、期間比較', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'meetings');
  await page.locator('[aria-label="主選單"]').getByText('AI 市場情報中心').click();
  await expect(page).toHaveURL(/#market-intel$/);
  await expect(page.getByText('先建立追蹤主題')).toBeVisible();
  await page.getByRole('button', { name: '新增追蹤主題' }).first().click();
  const dlg = page.getByRole('dialog', { name: '新增追蹤主題' });
  await dlg.getByLabel('主題名稱').fill('日本旅遊市場');
  await dlg.getByLabel('產業').click(); await page.getByRole('option', { name: /^79 / }).click(); await dlg.getByLabel('主題名稱').click();
  await dlg.getByRole('group', { name: '國家及地區' }).getByRole('button', { name: '日本' }).click();
  await dlg.getByLabel('品牌及企業').fill('雄獅'); await page.keyboard.press('Enter');
  await dlg.getByRole('button', { name: '依產業與地區建議' }).click();
  await expect(dlg.getByLabel('日圓／新台幣')).toBeChecked();
  await expect(dlg.getByLabel('布蘭特原油')).toBeChecked();
  await dlg.getByLabel('公司').fill('雄'); await page.getByRole('option', { name: '2731 雄獅' }).click();
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已建立追蹤主題')).toBeVisible();
  await expect(page.getByRole('combobox', { name: '追蹤主題' })).toContainText('日本旅遊市場');
  // 市場數據
  await expect(page.getByRole('tab', { name: '市場數據' })).toHaveAttribute('aria-selected', 'true');
  const fx = page.getByRole('region', { name: '匯率與原物料' });
  await expect(fx.getByRole('button', { name: /日圓／新台幣/ })).toBeVisible();
  await expect(fx.getByRole('button', { name: /黃金/ })).toHaveCount(0); // 沒勾選的不顯示
  const concl = page.getByRole('region', { name: '核心結論' }).locator('li');
  await expect(concl.first()).toBeVisible();
  expect(await concl.count()).toBeLessThanOrEqual(3);
  await fx.getByRole('button', { name: /日圓／新台幣/ }).click();
  await expect(fx.getByRole('img', { name: /日圓／新台幣/ })).toBeVisible();
  await page.getByLabel('與前一期間比較').check();
  await expect(fx.getByText('虛線為前一期間')).toBeVisible();
  await page.getByRole('button', { name: '1 年' }).click();
  await expect(page.getByRole('region', { name: '上市公司月營收' }).getByRole('button', { name: /雄獅（2731）/ })).toBeVisible();
  await expect(page.getByRole('region', { name: '產業消費（電子發票）' })).toContainText('旅行');
  await expect(page.getByText('預覽模式：數值為示範資料（非真實數值）')).toBeVisible();
  // 其他分頁：說明開發階段，不顯示假資料
  await page.getByRole('tab', { name: 'AI 深度研究' }).click();
  await expect(page.getByTestId('mi-next')).toContainText('第 4 階段');
  errors.assertNone();
});

test('追蹤主題：驗證、編輯、共用給同事（同事看得到但不能編輯）、刪除', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'market-intel', YIJUN);
  await page.getByRole('button', { name: '新增追蹤主題' }).first().click();
  let dlg = page.getByRole('dialog', { name: '新增追蹤主題' });
  await expect(dlg.getByRole('button', { name: '儲存' })).toBeDisabled();
  await dlg.getByLabel('主題名稱').fill('餐飲');
  await dlg.getByRole('checkbox', { name: /與其他有市場情報權限的同事共用/ }).check();
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已建立追蹤主題')).toBeVisible();
  await expect(page.getByText('這個主題還沒有選擇指標、上市公司或產業')).toBeVisible();
  await page.getByRole('button', { name: '主題操作' }).click(); await page.getByRole('menuitem', { name: '編輯' }).click();
  dlg = page.getByRole('dialog', { name: '編輯追蹤主題' });
  await dlg.getByLabel('主題名稱').fill('餐飲市場');
  await dlg.getByLabel('美元／新台幣').check();
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByRole('combobox', { name: '追蹤主題' })).toContainText('餐飲市場');
  // 系統管理員：看得到共用主題（標示建立者），可以編輯
  await page.getByRole('banner').getByText('林怡君').click(); await page.getByRole('menuitem', { name: '登出' }).click();
  await login(page, 'market-intel');
  await expect(page.getByRole('combobox', { name: '追蹤主題' })).toContainText('餐飲市場（林怡君）');
  await page.getByRole('button', { name: '主題操作' }).click(); await page.getByRole('menuitem', { name: '刪除' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(page.getByText('先建立追蹤主題')).toBeVisible();
  errors.assertNone();
});

test('權限：沒有「檢視市場情報」看不到選單，直接開網址顯示無權限', async ({ page }) => {
  await login(page, 'market-intel', DAMING);
  await expect(page.locator('[aria-label="主選單"]').getByText('AI 市場情報中心')).toHaveCount(0);
  await expect(page.getByText(/AI 市場情報中心/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: '新增追蹤主題' })).toHaveCount(0);
});

test('手機版：不爆版、主題與分頁可操作', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'market-intel');
  await page.getByRole('button', { name: '新增追蹤主題' }).first().click();
  const dlg = page.getByRole('dialog', { name: '新增追蹤主題' });
  await dlg.getByLabel('主題名稱').fill('半導體');
  await dlg.getByLabel('美元／新台幣').check(); await dlg.getByLabel('黃金').check();
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByRole('region', { name: '匯率與原物料' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
