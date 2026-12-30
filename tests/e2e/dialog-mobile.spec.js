// 全站彈窗（手機版）：底部按鈕滿寬、均分；勾選項目獨佔一列；桌機版維持靠右
import { test, expect } from '@playwright/test';
import { login } from './helpers';

const sameRow = async (dlg, names) => {
  const boxes = await Promise.all(names.map((n) => dlg.getByRole('button', { name: n, exact: true }).boundingBox()));
  const widths = boxes.map((b) => b.width); const ys = boxes.map((b) => b.y);
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
  expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(1);
  return boxes;
};

test('手機版：Notion 新增同步彈窗按鈕均分滿寬，「建立後立即同步」獨佔一列', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'notion-sync');
  await page.getByRole('button', { name: '新增同步' }).click();
  const dlg = page.getByRole('dialog');
  const [cancel, create] = await sameRow(dlg, ['取消', '建立任務']);
  const actions = await dlg.locator('.MuiDialogActions-root').boundingBox();
  expect(cancel.width + create.width + 8).toBeGreaterThan(actions.width - 41); // 扣掉左右內距 20px
  const check = await dlg.getByText('建立後立即同步').boundingBox();
  expect(check.y + check.height).toBeLessThanOrEqual(cancel.y);
});

test('手機版：共用彈窗（新增角色）按鈕均分滿寬', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'permissions');
  await page.getByRole('button', { name: /新增角色/ }).first().click();
  const dlg = page.getByRole('dialog', { name: '新增角色' });
  await sameRow(dlg, ['取消', '建立']);
});

test('桌機版：按鈕維持靠右、依內容寬度', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, 'notion-sync');
  await page.getByRole('button', { name: '新增同步' }).click();
  const dlg = page.getByRole('dialog');
  const cancel = await dlg.getByRole('button', { name: '取消', exact: true }).boundingBox();
  const create = await dlg.getByRole('button', { name: '建立任務', exact: true }).boundingBox();
  expect(Math.abs(cancel.width - create.width)).toBeGreaterThan(5);
});

test('彈窗規範：AI 圖像工作室的彈窗與共用彈窗相同（標題 17px、右上角關閉鈕、圓角 12px）', async ({ page }) => {
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('規範');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '刪除這張圖' }).click();
  const dlg = page.getByRole('dialog', { name: '刪除這張圖？' });
  await expect(dlg.getByRole('button', { name: '關閉' })).toBeVisible();
  const title = await dlg.locator('.MuiDialogTitle-root').evaluate((e) => [getComputedStyle(e).fontSize, getComputedStyle(e).fontWeight]);
  expect(title).toEqual(['17px', '650']);
  expect(await dlg.evaluate((e) => getComputedStyle(e).borderRadius)).toBe('12px');
  await dlg.getByRole('button', { name: '關閉' }).click();
  await expect(dlg).toHaveCount(0);
  // 角色庫：圓角與其他彈窗相同
  await page.getByRole('button', { name: '延伸設計' }).click();
  await page.getByRole('button', { name: '選擇角色' }).click();
  const lib = page.getByRole('dialog', { name: '角色庫' });
  expect(await lib.evaluate((e) => getComputedStyle(e).borderRadius)).toBe('12px');
});

test('膠囊選單狀態：展開時淡主色底；滑鼠選完不留外框（無雙層框）；鍵盤聚焦一圈外框', async ({ page }) => {
  await login(page, 'image-studio');
  const pill = page.locator('.MuiInputBase-root', { has: page.getByLabel('圖片比例') });
  await page.getByLabel('圖片比例').click();
  await expect(page.getByRole('listbox')).toBeVisible();
  const open = await pill.evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).color]);
  expect(open).toEqual(['rgba(79, 70, 229, 0.1)', 'rgb(79, 70, 229)']);
  await page.getByRole('option').nth(1).click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await page.waitForTimeout(400); // 等選單關閉、焦點回到膠囊
  const after = await pill.evaluate((e) => [getComputedStyle(e).outlineStyle, getComputedStyle(e.querySelector('.MuiSelect-select')).outlineStyle, getComputedStyle(e.querySelector('.MuiOutlinedInput-notchedOutline')).borderTopWidth]);
  expect(after).toEqual(['none', 'none', '0px']);
  await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
  expect(await pill.evaluate((e) => getComputedStyle(e).outlineStyle)).toBe('solid');
});

test('登入裝置清單（手機）：長文字換行，不壓到登出按鈕', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, 'account');
  const item = page.locator('li', { has: page.getByRole('button', { name: /^登出 / }) }).first();
  const text = await item.locator('.MuiListItemText-root').boundingBox();
  const btn = await item.getByRole('button', { name: /^登出 / }).boundingBox();
  expect(text.x + text.width).toBeLessThanOrEqual(btn.x);
});

// 設定類彈窗（手機）：與「資源設定」相同，四周留 12px，不再全螢幕
const hasMargins = async (page, dlg) => {
  const b = await dlg.boundingBox(); const vp = page.viewportSize();
  expect(b.x).toBeGreaterThanOrEqual(12); expect(b.y).toBeGreaterThanOrEqual(12);
  expect(vp.width - (b.x + b.width)).toBeGreaterThanOrEqual(12); expect(vp.height - (b.y + b.height)).toBeGreaterThanOrEqual(11);
};
test('手機版設定彈窗四周留間距：Notion 新增同步、競品新增分析專案、角色庫、專案與分享', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'notion-sync');
  await page.getByRole('button', { name: '新增同步' }).click();
  await hasMargins(page, page.getByRole('dialog'));
  await page.getByRole('dialog').getByRole('button', { name: '關閉' }).click();
  await page.evaluate(() => { location.hash = '#competitor'; });
  await page.getByRole('button', { name: '新增專案' }).first().click();
  await hasMargins(page, page.getByRole('dialog'));
  await page.getByRole('dialog').getByRole('button', { name: '關閉' }).click();
  await page.evaluate(() => { location.hash = '#image-studio'; });
  await page.getByRole('button', { name: '選擇角色' }).click();
  const lib = page.getByRole('dialog', { name: '角色庫' });
  await hasMargins(page, lib);
  await lib.getByRole('button', { name: '專案與分享' }).click();
  await hasMargins(page, page.getByRole('dialog', { name: '專案與分享' }));
});
