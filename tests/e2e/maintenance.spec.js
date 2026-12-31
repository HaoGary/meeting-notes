// 維修公告（預覽模式：規則同 migration 20270111090000_maintenance_notice.sql）
import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const YIJUN = { id: 'yijun', password: 'Demo1234' };
const logout = async (page) => {
  await page.getByRole('banner').getByText('Gary Chen').click();
  await page.getByRole('menuitem', { name: '登出' }).click();
  await expect(page.locator('#login-identifier')).toBeVisible();
};

test('系統管理員設定維修公告（指定頁面）；一般使用者在受影響頁面被擋住，可回會議紀錄；關閉後恢復', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'permissions');
  await page.getByRole('tab', { name: '維修公告' }).click();
  await expect(page.getByText('維修公告未啟動')).toBeVisible();
  await page.getByLabel('公告標題').fill('今晚系統維修');
  await page.getByLabel('公告內容').fill('12/31 22:00–23:00 進行 AI 圖像工作室維修，期間暫停使用。');
  await page.getByLabel('指定頁面').check();
  await expect(page.getByRole('button', { name: '儲存' })).toBeDisabled(); // 尚未勾選頁面
  await page.getByRole('group', { name: '影響頁面' }).getByLabel('AI 圖像工作室').check();
  await page.getByLabel('啟動維修公告').check();
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('維修公告已啟動')).toBeVisible();
  // 管理員不被擋：受影響頁面只顯示提醒條；不受影響的頁面沒有提醒條
  await page.locator('[aria-label="主選單"]').getByText('AI 圖像工作室').click();
  await expect(page.getByTestId('maintenance-banner')).toContainText('影響：AI 圖像工作室');
  await expect(page.getByRole('dialog', { name: '今晚系統維修' })).toHaveCount(0);
  await page.locator('[aria-label="主選單"]').getByText('會議紀錄').click();
  await expect(page.getByTestId('maintenance-banner')).toHaveCount(0);
  await logout(page);

  // 一般使用者：受影響頁面跳出公告、擋住操作
  await login(page, 'image-studio', YIJUN);
  const dlg = page.getByRole('dialog', { name: '今晚系統維修' });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText('12/31 22:00–23:00');
  await page.keyboard.press('Escape');
  await expect(dlg).toBeVisible(); // 無法關閉
  await expect(page.locator('#root')).toHaveAttribute('aria-hidden', 'true'); // 底下頁面（含選單）被公告蓋住、無法操作
  await page.mouse.click(100, 300); // 點選單位置沒有反應
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole('button')).toHaveText(['回會議紀錄', '重新檢查']); // 只有兩個按鈕
  await dlg.getByRole('button', { name: '回會議紀錄' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '會議紀錄' })).toBeVisible();
  errors.assertNone();
});

test('全部頁面：一般使用者任何頁面都被擋住，只能重新檢查或登出；權限管理沒有維修公告分頁給非系統管理員', async ({ page }) => {
  await login(page, 'permissions');
  await page.getByRole('tab', { name: '維修公告' }).click();
  await page.getByLabel('啟動維修公告').check();
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('維修公告已啟動')).toBeVisible();
  await expect(page.getByTestId('maintenance-banner')).toContainText('影響：全部頁面');
  await logout(page);
  await login(page, '', YIJUN);
  const dlg = page.getByRole('dialog', { name: '系統維修中' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole('button')).toHaveText(['登出', '重新檢查']); // 全部頁面：沒有回會議紀錄，改為登出
  // 關閉公告（模擬管理員在其他裝置關閉）→ 重新檢查後恢復
  await page.evaluate(() => { const k = 'meeting-notes-preview-db-v6'; const db = JSON.parse(localStorage.getItem(k)); db.settings.maintenance.enabled = false; localStorage.setItem(k, JSON.stringify(db)); });
  await page.reload();
  await expect(dlg).toHaveCount(0);
});
