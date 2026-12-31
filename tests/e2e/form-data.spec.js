import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const MANAGER = { id: 'yijun', password: 'Demo1234' };
const VIEWER = { id: 'xiaohua', password: 'Demo1234' };
const rows = (page) => page.locator('tbody tr');
const field = (page, attrId) => page.locator(`[data-field="${attrId}"]`);
async function pickDate(page, attrId, day = '15') {
  await field(page, attrId).locator('input').first().click();
  await page.getByRole('gridcell', { name: day, exact: true }).first().click();
}

test('列表頁：搜尋、篩選、排序、自訂顯示欄位並儲存檢視', async ({ page }) => {
  const err = trackErrors(page);
  await login(page);
  await page.getByRole('button', { name: '表單資料' }).first().click();
  await page.getByRole('button', { name: /^旅客報名表，/ }).click();
  await expect(page).toHaveURL(/#data-f_signup$/);
  await expect(rows(page)).toHaveCount(8);
  // 欄位名稱使用表單內的顯示名稱
  await expect(page.getByRole('columnheader', { name: '聯絡人姓名' })).toBeVisible();

  // 關鍵字（含子表格內容）
  await page.getByLabel('搜尋資料').fill('劉同行1');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('劉佳穎');
  await page.getByLabel('搜尋資料').fill('');
  await expect(rows(page)).toHaveCount(8);

  // 篩選：房型是其中之一「雙人房」
  await page.getByRole('button', { name: '篩選' }).click();
  await page.getByRole('button', { name: '新增條件' }).click();
  await page.getByRole('combobox', { name: '條件 1 欄位' }).click();
  await page.getByRole('option', { name: '房型' }).click();
  await page.getByRole('combobox', { name: '篩選值' }).click();
  await page.getByRole('option', { name: '雙人房' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '完成' }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByText('房型 是其中之一 雙人房')).toBeVisible();

  // 排序：人數由小到大
  await page.getByRole('button', { name: '人數' }).click();
  await expect(rows(page).first()).toContainText('1');

  // 顯示欄位：隱藏聯絡電話、加入飲食需求
  await page.getByRole('button', { name: '顯示欄位' }).click();
  await page.getByRole('button', { name: '隱藏 聯絡電話' }).click();
  await page.getByRole('checkbox', { name: '飲食需求' }).click();
  await page.getByRole('button', { name: '套用' }).click();
  await expect(page.getByRole('columnheader', { name: '聯絡電話' })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: '飲食需求' })).toBeVisible();

  // 儲存為我的檢視 → 重新整理後保留
  await page.getByRole('button', { name: '儲存為我的檢視' }).click();
  await expect(page.getByText('已儲存為我的檢視')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('columnheader', { name: '飲食需求' })).toBeVisible();
  await expect(rows(page)).toHaveCount(3);
  err.assertNone();
});

test('表單頁：新增（必填、格式、顯示條件）、檢視、編輯、刪除', async ({ page }) => {
  const err = trackErrors(page);
  await login(page, 'data-f_leave');
  await expect(rows(page)).toHaveCount(6);
  await page.getByRole('button', { name: '新增資料' }).click();
  await expect(page.getByRole('heading', { name: '新增請假申請單' })).toBeVisible();

  // 必填驗證
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText(/個欄位需要修正/).first()).toBeVisible();
  await expect(field(page, 'a_applicant')).toContainText('此欄位為必填');
  // 格式驗證
  await page.getByLabel('申請人', { exact: true }).fill('測試員');
  await page.getByLabel('員工編號', { exact: true }).fill('123');
  await page.getByLabel('特休').check();
  await pickDate(page, 'a_start', '15');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(field(page, 'a_empno')).toContainText('格式為 1 個大寫英文字母加 4 位數字');
  await page.getByLabel('員工編號', { exact: true }).fill('B0001');
  await page.getByLabel('天數', { exact: true }).fill('2');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('已新增資料')).toBeVisible();
  await expect(page.getByRole('heading', { name: '請假申請單 #7' })).toBeVisible();
  await expect(field(page, 'a_empno')).toContainText('B0001');

  // 編輯
  await page.getByRole('button', { name: '編輯' }).click();
  await page.getByLabel('事由', { exact: true }).fill('家庭旅遊');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('已儲存修改')).toBeVisible();
  await expect(field(page, 'a_reason')).toContainText('家庭旅遊');

  // 取消編輯：有修改時確認捨棄
  await page.getByRole('button', { name: '編輯' }).click();
  await page.getByLabel('事由', { exact: true }).fill('改掉');
  await page.getByRole('button', { name: '取消' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '捨棄' }).click();
  await expect(field(page, 'a_reason')).toContainText('家庭旅遊');

  // 回列表可以看到，再刪除
  await page.getByRole('button', { name: '回列表' }).click();
  await expect(rows(page)).toHaveCount(7);
  await rows(page).filter({ hasText: '測試員' }).click();
  await page.getByRole('button', { name: '更多操作' }).click();
  await page.getByRole('menuitem', { name: '刪除這筆資料' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(page).toHaveURL(/#data-f_leave$/);
  await expect(rows(page)).toHaveCount(6);
  err.assertNone();
});

test('表單頁：子表格、多選、圖片上傳；離開前提醒未儲存', async ({ page }) => {
  const err = trackErrors(page);
  await login(page, 'data-f_signup-new');
  await expect(page.getByRole('heading', { name: '新增旅客報名表' })).toBeVisible();
  await field(page, 'a_tour').getByRole('combobox').click();
  await page.getByRole('option', { name: '冰島極光 8 日' }).click();
  await pickDate(page, 'a_depart', '20');
  await page.getByLabel('聯絡人姓名', { exact: true }).fill('陳旅客');
  await page.getByLabel('聯絡電話', { exact: true }).fill('0911-222-333');
  await page.getByLabel('Email', { exact: true }).fill('not-an-email');
  await page.getByLabel('素食').check();
  // 子表格：新增兩列，第二列缺少必填姓名
  await page.getByRole('button', { name: '新增一列' }).click();
  await page.getByRole('button', { name: '新增一列' }).click();
  await page.getByLabel('第 1 列 旅客姓名').fill('陳旅客');
  // 圖片
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await field(page, 'a_passport').locator('input[type=file]').setInputFiles({ name: 'passport.png', mimeType: 'image/png', buffer: png });
  await expect(field(page, 'a_passport').getByRole('img', { name: 'passport.png' })).toBeVisible();

  // 未儲存就點側邊選單 → 提醒
  await page.getByRole('button', { name: '會議紀錄' }).first().click();
  await expect(page.getByRole('dialog')).toContainText('表單內容尚未儲存');
  await page.getByRole('button', { name: '留在此頁' }).click();

  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(field(page, 'a_email')).toContainText('Email 格式不正確');
  await expect(field(page, 'a_travelers')).toContainText('此欄位為必填');
  await page.getByLabel('Email', { exact: true }).fill('chen@example.com');
  await page.getByRole('button', { name: '刪除第 2 列' }).click();
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('已新增資料')).toBeVisible();
  await expect(field(page, 'a_travelers')).toContainText('陳旅客');
  await expect(field(page, 'a_diet')).toContainText('素食');
  await expect(field(page, 'a_passport').getByRole('img', { name: 'passport.png' })).toBeVisible();
  // 重新整理後檔案仍在（預覽模式存在瀏覽器）
  await page.reload();
  await expect(field(page, 'a_passport').getByRole('img', { name: 'passport.png' })).toBeVisible();
  err.assertNone();
});

test('修改版面不破壞既有資料：移除欄位後舊資料保留，編輯時不被清掉', async ({ page }) => {
  const err = trackErrors(page);
  await login(page, 'form-design-f_leave');
  await page.getByRole('button', { name: /^員工編號（/ }).click();
  await page.keyboard.press('Delete');
  await expect(page.getByText(/既有資料保留/)).toBeVisible();
  await expect(page.getByText(/^已儲存/).first()).toBeVisible();
  await page.getByRole('button', { name: '發布' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '發布' }).click();
  await expect(page.getByText('已發布 v3', { exact: true })).toBeVisible();

  await page.goto('./#data-f_leave');
  await rows(page).filter({ hasText: '王小明' }).click();
  const removed = page.getByRole('region', { name: '已從表單移除的欄位' }).or(page.getByLabel('已從表單移除的欄位'));
  await expect(removed).toContainText('A0120');
  await expect(page.getByText('以下依目前的 v3 版面顯示')).toBeVisible();
  await page.getByRole('button', { name: '編輯' }).click();
  await page.getByLabel('事由', { exact: true }).fill('改了事由');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('已儲存修改')).toBeVisible();
  await expect(removed).toContainText('A0120');
  err.assertNone();
});

test('權限：檢視權限、停用表單不能新增、沒有權限看不到', async ({ page }) => {
  const err = trackErrors(page);
  // 會議管理者：可檢視與編輯資料，但沒有表單設計
  await login(page, 'data', MANAGER);
  await expect(page.getByRole('button', { name: '表單管理' })).toHaveCount(0);
  await page.getByRole('button', { name: /^客訴處理單，/ }).click();
  await expect(page.getByText('這張表單已停用')).toBeVisible();
  await expect(page.getByRole('button', { name: '新增資料' })).toBeDisabled();
  await expect(rows(page)).toHaveCount(2);
  await rows(page).first().click();
  await expect(page.getByRole('button', { name: '編輯' })).toBeVisible();
  await page.goto('./#data-f_complaint-new');
  await expect(page.getByText('這張表單已停用，不能新增資料')).toBeVisible();
  err.assertNone();
});

test('權限：唯讀成員沒有表單資料權限', async ({ page }) => {
  await login(page, 'data-f_leave', VIEWER);
  await expect(page.getByText('沒有存取權限')).toBeVisible();
  await expect(page.getByRole('button', { name: '表單資料' })).toHaveCount(0);
});

test('手機版：資料卡片與表單頁', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const err = trackErrors(page);
  await login(page, 'data-f_trip');
  await expect(page.getByText('東京')).toBeVisible();
  await page.getByRole('button', { name: /東京/ }).click();
  await expect(page.getByRole('heading', { name: /出差申請單 #/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
  err.assertNone();
});

test('子表格欄位多（超過 3 欄）改為收合列：檢視時展開看其他欄位；編輯時新增的列自動展開', async ({ page }) => {
  const err = trackErrors(page);
  await login(page, 'data-f_signup');
  await expect(rows(page)).toHaveCount(8);
  // 前置：同行旅客加到 5 欄
  await page.evaluate(() => {
    const k = 'meeting-notes-preview-db-v7'; const db = JSON.parse(localStorage.getItem(k));
    const a = db.forms.attributes.find((x) => x.id === 'a_travelers');
    a.config.columns = [...a.config.columns, { attributeId: 'a_phone' }, { attributeId: 'a_email' }];
    localStorage.setItem(k, JSON.stringify(db));
  });
  await page.reload();
  await expect(rows(page)).toHaveCount(8);
  await rows(page).first().click();
  await expect(page.getByRole('button', { name: '編輯' })).toBeVisible();
  const list = field(page, 'a_travelers').getByRole('list', { name: '同行旅客' });
  await expect(list.getByRole('listitem').first()).toBeVisible();
  await expect(list.getByText('聯絡電話')).toHaveCount(0); // 預設收合
  await list.getByRole('button', { name: '第 1 列，展開' }).click();
  await expect(list.getByText('Email')).toBeVisible();
  await expect(list.getByText('聯絡電話')).toBeVisible();
  await page.getByRole('button', { name: '編輯' }).click();
  const n = await field(page, 'a_travelers').getByRole('listitem').count();
  await page.getByRole('button', { name: '新增一列' }).click();
  await expect(page.getByLabel(`第 ${n + 1} 列 旅客姓名`)).toBeVisible();
  await page.getByLabel(`第 ${n + 1} 列 旅客姓名`).fill('新旅客');
  await page.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(page.getByText('已儲存')).toBeVisible();
  await expect(field(page, 'a_travelers').getByRole('listitem')).toHaveCount(n + 1);
  err.assertNone();
});

test('手機版：子表格改為收合列，新增的列自動展開可直接填寫', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const err = trackErrors(page);
  await login(page, 'data-f_signup-new');
  await page.getByRole('button', { name: '新增一列' }).click();
  await expect(page.getByLabel('第 1 列 旅客姓名')).toBeVisible();
  await page.getByLabel('第 1 列 旅客姓名').fill('手機旅客');
  await page.getByRole('button', { name: '第 1 列，收合' }).click();
  await expect(page.getByLabel('第 1 列 旅客姓名')).toHaveCount(0);
  await expect(field(page, 'a_travelers').getByRole('listitem').first()).toContainText('手機旅客');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  err.assertNone();
});
