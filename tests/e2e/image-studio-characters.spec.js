import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

// AI 圖像工作室 第 1 階段：角色庫、特徵鎖定、專案分享（預覽模式，不連線 AI）
const db = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('meeting-notes-preview-db-v6')));
const logout = async (page) => { await page.getByRole('banner').getByText(/Gary Chen|林怡君|王大明/).click(); await page.getByRole('menuitem', { name: '登出' }).click(); };

async function makeCharacter(page) {
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('藍色小熊');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('region', { name: '成果預覽' }).getByRole('button', { name: '角色', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: '新增角色' });
  await expect(dlg.getByTestId('is-char-analysis')).toHaveText(/已帶入 AI 分析/, { timeout: 10_000 }); // 從圖片建立：自動分析特徵
  return dlg;
}

test('角色庫：用生成的圖建立角色（AI 自動分析、色碼、預設鎖定）→ 選用後帶入角色圖生成；修改要求碰到鎖定特徵時可選「這次解除」；角色使用中的圖不能刪除', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  const dlg = await makeCharacter(page);
  await expect(dlg.getByLabel('名稱')).toHaveValue('小藍熊');
  await expect(dlg.getByLabel('五官', { exact: true })).toHaveValue('圓臉、大眼、紅臉頰');
  await expect(dlg.getByTestId('is-char-colors').getByRole('button', { name: /^色碼 #/ }).first()).toBeVisible(); // 色碼從圖片計算
  // 預設鎖定：五官、比例、輪廓、配色、畫風；服裝、配件可變
  const locks = dlg.getByTestId('is-char-locks');
  for (const l of ['五官造型', '身體比例', '角色輪廓', '主體配色', '材質與畫風']) await expect(locks.getByRole('button', { name: `解除鎖定${l}` })).toHaveAttribute('aria-pressed', 'true');
  for (const l of ['服裝', '配件']) await expect(locks.getByRole('button', { name: `鎖定${l}` })).toHaveAttribute('aria-pressed', 'false');
  await expect(dlg).toContainText('已鎖定 5 項');
  // 基準圖可放大預覽（預覽疊在對話框上，Esc 只關閉預覽）
  await dlg.getByRole('img', { name: '角色基準圖' }).click();
  await expect(page.locator('.PhotoView-Portal').getByTestId('is-preview-caption')).toContainText('小藍熊・基準圖');
  await page.keyboard.press('Escape');
  await expect(page.locator('.PhotoView-Portal')).toHaveCount(0);
  await expect(dlg).toBeVisible();
  await locks.getByRole('button', { name: '鎖定服裝' }).click();
  await expect(dlg).toContainText('已鎖定 6 項');
  await dlg.getByRole('button', { name: '建立角色' }).click();
  await expect(page.getByText('已建立角色「小藍熊」')).toBeVisible();
  // 建立後直接選用：延伸設計＋角色卡
  const sel = page.getByTestId('is-char-selected');
  await expect(sel).toContainText('小藍熊');
  await expect(sel).toContainText('帶入 1 張角色圖');
  await expect(page.getByRole('button', { name: '特徵鎖定（6 項）' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^生成/ })).toBeEnabled(); // 不必再上傳參考圖
  // 修改要求碰到鎖定（髮色 → 五官、配色）→ 這次解除
  await page.getByLabel('角色特徵（選填）').fill('把髮色改成金色');
  await page.getByRole('button', { name: /^生成/ }).click();
  const conflict = page.getByRole('dialog', { name: '修改內容碰到鎖定的特徵' });
  await expect(conflict).toContainText('五官造型、主體配色');
  await conflict.getByRole('button', { name: '這次解除' }).click();
  await expect.poll(async () => (await db(page)).imageStudioImages.filter((r) => r.character_id).length, { timeout: 15_000 }).toBe(1);
  let row = (await db(page)).imageStudioImages.find((r) => r.character_id);
  expect(row.params.character_refs).toBe(1); // 伺服器帶入 1 張角色圖
  expect(row.prompt).toContain('Image 1 shows the character "小藍熊"');
  expect(row.prompt).toMatch(/May change when requested: face and facial features, hairstyle[^\n]*main color palette/); // 這次解除
  expect(row.prompt).toMatch(/Keep exactly the same \(locked\): body and head proportions/);
  // 下一次（沒有衝突）恢復鎖定
  await page.getByLabel('角色特徵（選填）').fill('坐在沙灘');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect.poll(async () => (await db(page)).imageStudioImages.filter((r) => r.character_id).length, { timeout: 15_000 }).toBe(2);
  row = (await db(page)).imageStudioImages.filter((r) => r.character_id).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  expect(row.prompt).toMatch(/Keep exactly the same \(locked\): face and facial features, hairstyle: 圓臉、大眼、紅臉頰/);
  expect(row.prompt).toMatch(/outfit: 紅色圍巾/); // 服裝已鎖定
  // 這次生成的鎖定：在鎖頭調整
  await page.getByRole('button', { name: '特徵鎖定（6 項）' }).click();
  await page.getByRole('dialog', { name: '特徵鎖定' }).getByLabel('鎖定服裝').uncheck();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '特徵鎖定（5 項）' })).toBeVisible();
  // 角色基準圖不能直接刪除
  await page.getByTestId('is-history').getByRole('button').last().click();
  await page.getByRole('button', { name: '刪除這張圖' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(page.getByText(/是角色「小藍熊」的基準圖/)).toBeVisible();
  // 角色庫：搜尋、收藏
  await page.getByTestId('is-char-selected').getByRole('button', { name: /更換角色/ }).click();
  const lib = page.getByRole('dialog', { name: '角色庫' });
  await expect(lib.getByTestId('is-char-card')).toHaveCount(1);
  await lib.getByRole('button', { name: '收藏小藍熊' }).click();
  await lib.getByRole('button', { name: '收藏', exact: true }).click();
  await expect(lib.getByTestId('is-char-card')).toHaveCount(1);
  await lib.getByLabel('搜尋角色').fill('不存在');
  await expect(lib.getByText('沒有符合的角色')).toBeVisible();
  errors.assertNone();
});

test('專案分享：建立專案並加入同事（檢視者），角色移進專案；同事看得到並能用角色生成，但不能修改；沒有權限的同事打不開工作室', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  const dlg = await makeCharacter(page);
  await dlg.getByRole('button', { name: '建立角色' }).click();
  await expect(page.getByTestId('is-char-selected')).toContainText('小藍熊');
  // 專案與分享
  await page.getByTestId('is-char-selected').getByRole('button', { name: /更換角色/ }).click();
  await page.getByRole('dialog', { name: '角色庫' }).getByRole('button', { name: '專案與分享' }).click();
  const proj = page.getByRole('dialog', { name: '專案與分享' });
  await proj.getByLabel('新專案名稱').fill('品牌吉祥物');
  await proj.getByRole('button', { name: '建立專案' }).click();
  await expect(page.getByText('已建立專案「品牌吉祥物」')).toBeVisible();
  await proj.getByLabel('加入同事').click();
  await expect(page.getByRole('option')).toHaveText([/林怡君/]); // 只有有權限的同事（Gary 是擁有者不列出）
  await page.getByRole('option', { name: /林怡君/ }).click();
  await proj.getByRole('button', { name: '加入', exact: true }).click();
  await expect(proj.getByTestId('is-proj-member')).toHaveCount(2);
  await expect(proj.getByTestId('is-proj-members')).toContainText('檢視者');
  await proj.getByRole('button', { name: '關閉專案與分享' }).click();
  // 角色移進專案
  const lib = page.getByRole('dialog', { name: '角色庫' });
  await lib.getByRole('button', { name: '編輯小藍熊' }).click();
  const ed = page.getByRole('dialog', { name: '編輯「小藍熊」' });
  await ed.getByLabel('專案').click(); await page.getByRole('option', { name: '品牌吉祥物' }).click();
  await ed.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已儲存角色')).toBeVisible();
  await expect(lib.getByTestId('is-char-card')).toContainText('品牌吉祥物');
  await lib.getByRole('button', { name: '關閉角色庫' }).click();
  await logout(page);

  // 同事（檢視者）：看得到、只能使用
  await login(page, 'image-studio', { id: 'yijun', password: 'Demo1234' });
  await page.getByRole('button', { name: '選擇角色' }).click();
  const lib2 = page.getByRole('dialog', { name: '角色庫' });
  await expect(lib2.getByTestId('is-char-card')).toHaveCount(1);
  await expect(lib2.getByTestId('is-char-card')).toContainText('品牌吉祥物・檢視');
  await lib2.getByRole('button', { name: '檢視小藍熊' }).click();
  const view = page.getByRole('dialog', { name: '小藍熊' });
  await expect(view.getByText('檢視者：只能使用')).toBeVisible();
  await expect(view.getByLabel('五官', { exact: true })).toBeDisabled();
  await view.getByRole('button', { name: '用這個角色生成' }).click();
  await expect(page.getByTestId('is-char-selected')).toContainText('小藍熊');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect.poll(async () => (await db(page)).imageStudioImages.filter((r) => r.character_id && r.userId === 'u2').length, { timeout: 15_000 }).toBe(1); // 存在同事自己的紀錄
  await logout(page);

  // 沒有「使用 AI 圖像工作室」權限
  await login(page, 'image-studio', { id: 'daming', password: 'Demo1234' });
  await expect(page.getByText('需要「使用 AI 圖像工作室」權限')).toBeVisible();
  errors.assertNone();
});
