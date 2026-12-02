import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const item = (page, label) => page.getByRole('button', { name: new RegExp(`^${label}（`) });
const openDesigner = async (page, name) => {
  await login(page, 'forms');
  await page.getByRole('button', { name, exact: true }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByText('已儲存').first()).toBeVisible();
};
const waitSaved = (page) => expect(page.getByText(/^已儲存/).first()).toBeVisible({ timeout: 5000 });
// 用滑鼠拖拉（dnd-kit 需要分段移動）
async function drag(page, from, to, { dx = 0, dy = 0 } = {}) {
  await from.scrollIntoViewIfNeeded();
  const a = await from.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2 + 8, { steps: 4 });
  const b = await to.boundingBox();
  await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 12 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(200);
}

test('設計器：新增欄位、設定、寬度、復原重做、自動儲存', async ({ page }) => {
  const err = trackErrors(page);
  await openDesigner(page, '請假申請單');
  await expect(item(page, '申請人')).toBeVisible();

  // 選取「申請人」所在區塊後點工具箱 → 新欄位加在選取欄位之後並自動選取
  await item(page, '員工編號').click();
  await page.getByRole('button', { name: '新增欄位：單行文字' }).click();
  await expect(item(page, '單行文字')).toBeVisible();
  await expect(page.getByLabel('設定面板').getByText('單行文字').first()).toBeVisible();

  // 此表單的顯示名稱、寬度、必填
  await page.getByLabel('欄位名稱').fill('職稱');
  await expect(item(page, '職稱')).toBeVisible();
  await page.getByRole('button', { name: '寬度 1/3', exact: true }).click();
  await expect(item(page, '職稱')).toHaveAttribute('aria-label', /寬度 1\/3/);
  await page.getByRole('combobox', { name: '是否必填' }).click();
  await page.getByRole('option', { name: '必填', exact: true }).click();
  await waitSaved(page);

  // 復原：必填 → 寬度 → 名稱；重做
  await page.getByRole('button', { name: '復原' }).click();
  await page.getByRole('button', { name: '復原' }).click();
  await expect(item(page, '職稱')).toHaveAttribute('aria-label', /寬度 1\/2/);
  await page.getByRole('button', { name: '重做' }).click();
  await expect(item(page, '職稱')).toHaveAttribute('aria-label', /寬度 1\/3/);

  // 拖拉右緣調整寬度
  const el = item(page, '職稱');
  const box = await el.boundingBox();
  await el.hover();
  await page.mouse.move(box.x + box.width + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 2 + 10, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(el).toHaveAttribute('aria-label', /寬度 (2\/3|3\/4|7\/12)/);

  // 自動儲存後重新整理仍保留
  await waitSaved(page);
  await page.reload();
  await expect(item(page, '職稱')).toBeVisible();
  err.assertNone();
});

test('設計器：拖拉新增、排序、跨區塊、區塊管理、複製與移除', async ({ page }) => {
  const err = trackErrors(page);
  await openDesigner(page, '請假申請單');

  // 從工具箱拖「下拉選單」到「天數」前面
  await drag(page, page.getByRole('button', { name: '新增欄位：下拉選單' }), item(page, '天數'), { dx: -20 });
  await expect(item(page, '下拉選單')).toBeVisible();
  const order = () => page.locator('[data-item]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label').replace(/（.*$/, '')));
  await expect.poll(async () => { const o = await order(); return o.indexOf('下拉選單') < o.indexOf('天數') && o.indexOf('下拉選單') > o.indexOf('假別'); }).toBe(true);

  // 拖拉排序：把「事由」移到「假別」位置
  await drag(page, item(page, '事由'), item(page, '假別'));
  await expect.poll(async () => { const o = await order(); return o.indexOf('事由') < o.indexOf('假別'); }).toBe(true);

  // 新增區塊並改名，再把「部門」拖進新區塊
  await page.getByRole('button', { name: '新增區塊' }).click();
  await page.getByLabel('區塊標題', { exact: true }).fill('審核資訊');
  await expect(page.getByRole('region', { name: '區塊：審核資訊' })).toBeVisible();
  await drag(page, item(page, '部門'), page.getByRole('region', { name: '區塊：審核資訊' }).getByText('從左側拖拉欄位到這裡'));
  await expect(page.getByRole('region', { name: '區塊：審核資訊' }).locator('[data-item]')).toHaveCount(1);

  // 從屬性庫加入既有屬性；已在表單中的屬性不能再加入
  await page.getByRole('tab', { name: /屬性庫/ }).click();
  await page.getByLabel('搜尋屬性庫').fill('fax');
  await page.getByRole('button', { name: '加入屬性：傳真號碼' }).click();
  await expect(item(page, '傳真號碼')).toBeVisible();
  await expect(page.getByRole('button', { name: '加入屬性：傳真號碼' })).toHaveAttribute('aria-disabled', 'true');

  // 複製欄位（同時複製屬性），Delete 鍵移除
  await item(page, '傳真號碼').click();
  await page.keyboard.press('Control+d');
  await expect(item(page, '傳真號碼（副本）')).toBeVisible();
  await item(page, '傳真號碼（副本）').click();
  await page.keyboard.press('Delete');
  await expect(item(page, '傳真號碼（副本）')).toHaveCount(0);
  await expect(page.getByText(/已從表單移除「傳真號碼（副本）」/)).toBeVisible();

  // 刪除含欄位的區塊需要確認
  await page.getByRole('button', { name: '刪除區塊：審核資訊' }).click();
  await expect(page.getByRole('dialog')).toContainText('2 個項目會一併從表單移除');
  await page.getByRole('button', { name: '刪除區塊' }).last().click();
  await expect(item(page, '部門')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(item(page, '部門')).toBeVisible();
  err.assertNone();
});

test('設計器：顯示條件、共用屬性、預覽驗證、發布與還原版本', async ({ page }) => {
  const err = trackErrors(page);
  await openDesigner(page, '請假申請單');

  // 「證明文件」只在假別 = 病假時顯示
  await item(page, '證明文件').click();
  await page.getByLabel('依條件顯示').check();
  await page.getByRole('combobox', { name: '條件 1 欄位' }).click();
  await page.getByRole('option', { name: '假別' }).click();
  await page.getByRole('combobox', { name: '條件值' }).click();
  await page.getByRole('option', { name: '病假' }).click();
  await waitSaved(page);

  // 共用屬性：改屬性名稱並儲存（套用到所有表單）
  await item(page, '天數').click();
  await page.getByRole('tab', { name: '共用屬性' }).click();
  await page.getByLabel('屬性名稱').fill('請假天數');
  await page.getByRole('button', { name: '儲存屬性' }).click();
  await expect(item(page, '請假天數')).toBeVisible();

  // 預覽：條件顯示、必填驗證
  await page.getByRole('button', { name: '預覽', exact: true }).click();
  const pv = page.getByRole('dialog');
  await expect(pv.getByText('證明文件')).toHaveCount(0);
  await pv.getByLabel('病假').check();
  await expect(pv.getByText('證明文件')).toBeVisible();
  await pv.getByRole('button', { name: '測試送出' }).click();
  await expect(pv.getByText(/個欄位需要修正/)).toBeVisible();
  await pv.getByLabel('申請人', { exact: true }).fill('王小明');
  await pv.getByLabel('員工編號', { exact: true }).fill('x1');
  await pv.getByRole('button', { name: '測試送出' }).click();
  await expect(pv.getByText('格式為 1 個大寫英文字母加 4 位數字')).toBeVisible();
  await pv.getByRole('button', { name: '手機' }).click();
  await pv.getByRole('button', { name: '關閉預覽' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 發布 v3
  await page.getByRole('button', { name: '發布' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText('發布 v3');
  await dlg.getByLabel('版本說明（選填）').fill('證明文件改為條件顯示');
  await dlg.getByRole('button', { name: '發布' }).click();
  await expect(page.getByText('已發布 v3', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '發布' })).toBeDisabled();

  // 回列表：版本 v3；還原 v1 成草稿 → 回到設計器
  await page.getByRole('button', { name: '回表單管理' }).click();
  await expect(page.locator('tbody tr', { hasText: '請假申請單' })).toContainText('v3');
  await page.getByRole('button', { name: '請假申請單 更多操作' }).click();
  await page.getByRole('menuitem', { name: '版本紀錄' }).click();
  await expect(page.getByRole('dialog').getByText('證明文件改為條件顯示')).toBeVisible();
  await page.getByRole('dialog').getByRole('row', { name: /v1/ }).getByRole('button', { name: '還原為草稿' }).click();
  await expect(page.getByRole('heading', { name: '請假申請單' })).toBeVisible();
  await expect(item(page, '證明文件')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '發布' })).toBeEnabled();
  err.assertNone();
});

test('新表單：建立後設計並發布第一個版本，表單自動啟用', async ({ page }) => {
  const err = trackErrors(page);
  await login(page, 'forms');
  await page.getByRole('button', { name: '新增表單' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('表單名稱').fill('團體報價單');
  await dlg.getByLabel('表單代碼').fill('group_quote');
  await dlg.getByRole('button', { name: '建立' }).click();
  await page.getByRole('button', { name: '團體報價單', exact: true }).click();
  await expect(page.getByText('從左側拖拉欄位到這裡')).toBeVisible();
  await page.getByRole('button', { name: '發布' }).click();
  await expect(page.getByRole('dialog')).toContainText('表單至少需要 1 個欄位才能發布');
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click();
  await page.getByRole('button', { name: '新增欄位：子表格' }).click();
  await page.getByRole('button', { name: '新增欄位：說明文字' }).click();
  await page.getByLabel('內容').fill('報價有效期限 7 天');
  await expect(page.getByText('報價有效期限 7 天').first()).toBeVisible();
  await page.getByRole('button', { name: '發布' }).click();
  await expect(page.getByRole('dialog')).toContainText('子表格「子表格」還沒有設定欄位');
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click();
  await item(page, '子表格').click();
  await page.getByRole('tab', { name: '共用屬性' }).click();
  await page.getByRole('combobox', { name: '加入子表格欄位' }).click();
  await page.getByRole('option', { name: /旅客姓名/ }).click();
  await page.getByRole('button', { name: '儲存屬性' }).click();
  await expect(page.getByText('已儲存屬性「子表格」')).toBeVisible();
  await page.getByRole('button', { name: '發布' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '發布' }).click();
  await expect(page.getByText('已發布 v1，表單已啟用')).toBeVisible();
  await expect(page.getByText('啟用', { exact: true })).toBeVisible();
  err.assertNone();
});

test('手機版：設計器提示改用電腦，仍可預覽', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const err = trackErrors(page);
  await login(page, 'form-design-f_signup');
  await expect(page.getByText('請在電腦上設計表單')).toBeVisible();
  await page.getByRole('button', { name: '預覽表單' }).click();
  await expect(page.getByRole('dialog').getByText('旅遊行程')).toBeVisible();
  err.assertNone();
});

test('設計器：共用屬性未儲存就離開會提醒；預覽開著時快速鍵不作用', async ({ page }) => {
  const err = trackErrors(page);
  await login(page, 'form-design-f_leave');
  await expect(item(page, '天數')).toBeVisible();
  // 預覽開著時按 Ctrl+Z 不會復原背後的設計器
  await item(page, '天數').click();
  await page.getByRole('button', { name: '寬度 1/2', exact: true }).click();
  await expect(item(page, '天數')).toHaveAttribute('aria-label', /寬度 1\/2/);
  await page.getByRole('button', { name: '預覽', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Control+z');
  await page.getByRole('button', { name: '關閉預覽' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(item(page, '天數')).toHaveAttribute('aria-label', /寬度 1\/2/);
  // 共用屬性有未儲存的修改 → 點側邊選單會先確認
  await page.getByRole('tab', { name: '共用屬性' }).click();
  await page.getByLabel('屬性名稱').fill('請假天數');
  await page.getByRole('button', { name: '表單資料' }).first().click();
  await expect(page.getByRole('dialog')).toContainText('「共用屬性」有尚未儲存的修改');
  await expect(page.getByRole('dialog').getByRole('button', { name: '重新儲存' })).toHaveCount(0);
  await page.getByRole('button', { name: '留在此頁' }).click();
  await expect(page).toHaveURL(/#form-design-f_leave$/);
  await page.getByRole('button', { name: '儲存屬性' }).click();
  await expect(item(page, '請假天數')).toBeVisible();
  // 儲存後（草稿也已自動儲存）可以直接離開
  await expect(page.getByText(/^已儲存/).first()).toBeVisible();
  await page.getByRole('button', { name: '表單資料' }).first().click();
  await expect(page).toHaveURL(/#data$/);
  err.assertNone();
});
