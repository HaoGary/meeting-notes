import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

// 側邊選單類別收合：點類別名稱收合／展開；記住收合狀態；前往該類別的頁面時自動展開；收合成圖示列時顯示全部圖示
test('側邊選單：類別可收合展開、重新整理後保留、前往該類別頁面時自動展開', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'meetings');
  const nav = page.locator('[aria-label="主選單"]');
  const tools = nav.getByRole('button', { name: '文件工具' });
  await expect(tools).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByText('像素圖修復')).toBeVisible();
  await tools.click();
  await expect(tools).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.getByText('像素圖修復')).toBeHidden();
  await expect(nav.getByText('會議紀錄')).toBeVisible(); // 其他類別不受影響
  await page.reload();
  await expect(nav.getByRole('button', { name: '文件工具' })).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.getByText('像素圖修復')).toBeHidden();
  // 收合成圖示列：顯示全部圖示
  await page.getByRole('button', { name: '收合選單' }).click();
  await expect(nav.getByRole('button', { name: '文件工具' })).toHaveCount(0);
  await expect(nav.locator('a, [role="button"]').filter({ has: page.locator('svg') })).not.toHaveCount(0);
  await page.getByRole('button', { name: '展開選單' }).click();
  // 前往收合類別中的頁面：自動展開
  await page.goto('./#pixel-fix');
  await expect(nav.getByRole('button', { name: '文件工具' })).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByText('像素圖修復')).toBeVisible();
  errors.assertNone();
});

test('側邊選單：可捲動但不顯示捲軸、沒有水平捲動（桌機矮螢幕與手機）', async ({ page }) => {
  for (const vp of [{ width: 1280, height: 520 }, { width: 390, height: 600 }]) {
    await page.setViewportSize(vp);
    await login(page);
    await expect(page.getByRole('heading', { name: '會議紀錄' })).toBeVisible();
    if (vp.width < 600) await page.getByRole('button', { name: '開啟選單' }).click();
    const nav = page.getByRole('navigation', { name: '主選單' }).last();
    await expect(nav).toBeVisible();
    const m = await nav.evaluate((el) => {
      const sc = [...el.querySelectorAll('*')].find((x) => getComputedStyle(x).overflowY === 'auto');
      const paper = el.closest('.MuiDrawer-paper');
      return { bar: sc.offsetWidth - sc.clientWidth, scrollable: sc.scrollHeight > sc.clientHeight, hx: sc.scrollWidth - sc.clientWidth, paperOverflow: getComputedStyle(paper).overflow };
    });
    expect(m.scrollable).toBe(true);
    expect(m.bar).toBe(0);
    expect(m.hx).toBeLessThanOrEqual(0);
    expect(m.paperOverflow).toBe('hidden');
    await page.context().clearCookies(); await page.evaluate(() => localStorage.clear());
  }
});
