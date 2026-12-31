import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

// 成果預覽的「資訊／編輯」分頁（預設編輯）
const tab = (page, name) => page.getByRole('group', { name: '面板內容' }).getByRole('button', { name, exact: true }).click();

// AI 圖像工作室（預覽模式：不連線 Higgsfield，回傳示範圖）
const png1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('AI 圖像工作室：選單進入；文字生圖顯示預估費用、生成 2 張並顯示於畫布與紀錄；延伸設計需先上傳參考圖', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'meetings');
  await page.locator('[aria-label="主選單"]').getByText('AI 圖像工作室').click();
  await expect(page).toHaveURL(/#image-studio$/);
  await expect(page.getByRole('heading', { name: 'AI 圖像工作室' })).toBeVisible();
  // 角色延伸：沒有參考圖不能生成
  await expect(page.getByTestId('is-estimate')).toHaveText(''); // 尚未上傳參考圖：不顯示提示文字（生成鈕停用）
  await expect(page.getByRole('button', { name: /^生成/ })).toBeDisabled();
  // 上傳參考圖後可預估
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'fox.png', mimeType: 'image/png', buffer: png1 });
  await expect(page.getByRole('img', { name: '角色參考圖' })).toHaveCount(1);
  await expect(page.getByTestId('is-estimate')).toContainText('預估 NT$0.36');
  // 文字生圖
  await page.getByRole('button', { name: '文字生圖' }).click();
  await expect(page.getByTestId('is-estimate')).toHaveText(''); // 尚未輸入提示詞：不顯示提示文字
  await page.getByLabel('提示詞').fill('一隻戴綠色圍巾的橘色狐狸');
  await page.getByLabel('生成數量').click(); await page.getByRole('option', { name: '2 張' }).click();
  await expect(page.getByTestId('is-estimate')).toContainText('× 2 = NT$0.72');
  await page.getByRole('button', { name: '生成 2 張' }).click();
  await expect(page.getByTestId('is-canvas-image')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(2);
  await tab(page, '資訊');
  await expect(page.getByTestId('is-props')).toContainText('文字生圖');
  await tab(page, '編輯');
  await expect(page.getByRole('button', { name: '延伸設計' })).toBeVisible(); // 模式名稱
  await expect(page.getByRole('button', { name: '圖層', exact: true })).toBeEnabled();
  // 用此圖延伸：加入角色參考圖並切到角色延伸
  await page.getByRole('button', { name: '延伸', exact: true }).click();
  await expect(page.getByRole('img', { name: '角色參考圖' })).toHaveCount(2);
  errors.assertNone();
});

test('AI 圖像工作室：沒有「使用 AI 圖像工作室」權限的帳號看不到選單、直接開網址顯示無權限；有權限的非管理者可以使用', async ({ page }) => {
  await login(page, 'image-studio', { id: 'daming', password: 'Demo1234' });
  await expect(page.locator('[aria-label="主選單"]').getByText('AI 圖像工作室')).toHaveCount(0);
  await expect(page.getByText('需要「使用 AI 圖像工作室」權限，請洽系統管理者在權限管理指派。')).toBeVisible();
  await page.getByRole('banner').getByText('王大明').click(); await page.getByRole('menuitem', { name: '登出' }).click();
  await login(page, 'image-studio', { id: 'yijun', password: 'Demo1234' }); // 會議管理者：預覽資料已指派「使用 AI 圖像工作室」
  await expect(page.locator('[aria-label="主選單"]').getByText('AI 圖像工作室')).toBeVisible();
  await expect(page.getByRole('region', { name: '生成設定' })).toBeVisible();
});

test('AI 圖像工作室：模型選單有 Muse、Grok、Seedream、Kling、Recraft；參數依模型動態顯示，切換時只保留支援的值', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('森林裡的小木屋');
  await page.getByLabel('AI 模型').click();
  await expect(page.getByRole('option')).toHaveText(['Muse Image 2.0', 'Grok Imagine 2.0', 'Seedream 5.0 Pro', 'Kling Image 4.0', 'Recraft V4.1', 'Recraft V4.1 Pro', 'Nano Banana 3']);
  await page.getByRole('option', { name: 'Seedream 5.0 Pro' }).click();
  await expect(page.getByLabel('品質')).toHaveCount(0);
  await page.getByLabel('解析度').click();
  await expect(page.getByRole('option')).toHaveText(['草稿 1K', '標準 1.5K', '標準 2K']);
  await page.getByRole('option', { name: '2K' }).click();
  await expect(page.getByTestId('is-estimate')).toContainText('NT$3.87');
  // 切到 Muse：不支援 1.5K／2K 以外的值時改用預設；Muse 支援 2K，保留
  await page.getByLabel('AI 模型').click(); await page.getByRole('option', { name: 'Muse Image 2.0' }).click();
  await expect(page.getByLabel('解析度')).toHaveText('標準 2K');
  await expect(page.getByTestId('is-estimate')).toContainText('NT$0.36');
  // Grok：多一個「品質」
  await page.getByLabel('AI 模型').click(); await page.getByRole('option', { name: 'Grok Imagine 2.0' }).click();
  await expect(page.getByLabel('品質')).toHaveText('標準');
  await page.getByLabel('圖片比例').click();
  await expect(page.getByRole('option', { name: '2:1' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('is-estimate')).toContainText('NT$1.43');
  errors.assertNone();
});

test('AI 圖像工作室：去背（生成結果與上傳的圖片皆可）、與原圖對照、下載透明 PNG', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await expect(page.getByRole('button', { name: '去背', exact: true })).toHaveCount(0); // 還沒有圖片：檢視面板（含工具列）不出現
  // 上傳外部圖片到畫布 → 去背
  await page.locator('input[type=file]:not([multiple])').last().setInputFiles('tests/fixtures/logo.png');
  await expect(page.getByTestId('is-canvas-image')).toBeVisible();
  await tab(page, '資訊');
  await expect(page.getByTestId('is-props')).toContainText('使用者上傳');
  await tab(page, '編輯');
  await page.getByRole('button', { name: '去背', exact: true }).click();
  await expect(page.getByTestId('is-compare')).toBeVisible();
  await expect(page.getByTestId('is-compare').getByRole('img', { name: '原圖' })).toBeVisible();
  await expect(page.getByTestId('is-compare').getByRole('img', { name: '去背' })).toBeVisible();
  await tab(page, '資訊');
  await expect(page.getByTestId('is-props')).toContainText('去背結果（透明 PNG）');
  await tab(page, '編輯');
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(2);
  await expect(page.getByRole('button', { name: '去背', exact: true })).toBeDisabled(); // 去背結果不能再去背
  await page.getByRole('button', { name: '去背結果', exact: true }).click();
  await expect(page.getByRole('img', { name: '去背結果' })).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載' }).click()]);
  expect(dl.suggestedFilename()).toMatch(/^cutout-\d{14}\.png$/);
  // 去背結果也能當角色參考圖
  await page.getByRole('button', { name: '延伸', exact: true }).click();
  await expect(page.getByRole('img', { name: '角色參考圖' })).toHaveCount(1);
  errors.assertNone();
});

test('AI 圖像工作室：Kling 2 張以上改為系列一次生成（預估為張數 × 單價）、結果拆成多筆；Recraft 只在文字生圖；Kling 參考圖需至少 300 px', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  // 延伸設計：模型選單沒有 Recraft
  await page.getByLabel('AI 模型').click();
  await expect(page.getByRole('option')).toHaveText(['Muse Image 2.0', 'Grok Imagine 2.0', 'Seedream 5.0 Pro', 'Kling Image 4.0', 'Nano Banana 3']);
  await page.getByRole('option', { name: 'Kling Image 4.0' }).click();
  // 1×1 的參考圖不符合 Kling 限制
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'tiny.png', mimeType: 'image/png', buffer: png1 });
  await expect(page.getByTestId('is-estimate')).toHaveText('Kling Image 4.0 的參考圖邊長需至少 300 px');
  await expect(page.getByRole('button', { name: /^生成/ })).toBeDisabled();
  // 文字生圖：Kling 解析度 2K／4K／8K（沒有 1K 草稿，預設最低的 2K）；數量依資源設定 1、2、4 張
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海邊咖啡店的四格分鏡');
  await page.getByLabel('解析度').click();
  await expect(page.getByRole('option')).toHaveText(['標準 2K', '高畫質 4K', '超高畫質 8K']);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('is-estimate')).toContainText('預估 NT$2.26');
  await page.getByLabel('生成數量').click();
  await expect(page.getByRole('option')).toHaveText(['1 張', '2 張', '4 張']);
  await page.getByRole('option', { name: '4 張' }).click();
  await expect(page.getByTestId('is-estimate')).toContainText('4 張・標準 2K・預估 NT$9.04（系列一次生成）');
  await page.getByRole('button', { name: '生成 4 張' }).click();
  await expect(page.getByTestId('is-canvas-image')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(4);
  // Recraft：文字生圖可選，有「檔案格式」、沒有解析度；切到 Recraft 後數量上限回到 4 張
  await page.getByLabel('AI 模型').click(); await page.getByRole('option', { name: 'Recraft V4.1 Pro' }).click();
  await expect(page.getByLabel('解析度')).toHaveCount(0);
  await expect(page.getByLabel('檔案格式')).toHaveText('PNG');
  await expect(page.getByLabel('生成數量')).toHaveText('4 張');
  await expect(page.getByTestId('is-estimate')).toContainText('× 4');
  // 切回延伸設計：Recraft 不支援，自動改用第一個可用的模型
  await page.getByRole('button', { name: '延伸設計' }).click();
  await expect(page.getByLabel('AI 模型')).toHaveText('Muse Image 2.0');
  errors.assertNone();
});

test('AI 圖像工作室：生圖與去背會記入平台費用（Higgsfield 依預估金額、去背併入 Recraft）', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('AI 模型').click(); await page.getByRole('option', { name: 'Kling Image 4.0' }).click();
  await page.getByLabel('提示詞').fill('海邊咖啡店');
  await page.getByLabel('生成數量').click(); await page.getByRole('option', { name: '4 張' }).click();
  await expect(page.getByTestId('is-estimate')).toContainText('NT$9.04');
  await page.getByRole('button', { name: '生成 4 張' }).click();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(4, { timeout: 15_000 });
  await page.getByRole('button', { name: '去背', exact: true }).click();
  await expect(page.getByTestId('is-compare')).toBeVisible();
  // 平台費用：進入頁面時自動同步
  await page.locator('[aria-label="主選單"]').getByText('平台費用管理').click();
  const table = page.locator('table');
  // 依模型篩選（當天示範資料多，避免分頁）
  await expect(async () => {
    await page.getByRole('combobox', { name: 'AI 模型' }).click();
    await page.getByRole('option', { name: 'kling-image/v4.0/text-to-image/series' }).click({ timeout: 1000 });
  }).toPass();
  const hf = table.locator('tr', { hasText: 'AI 圖像工作室生圖' });
  await expect(hf).toHaveCount(1);
  await expect(hf).toContainText('Higgsfield');
  await expect(hf).toContainText('kling-image/v4.0/text-to-image/series');
  await hf.getByRole('button', { name: /^展開明細/ }).click(); // 原幣金額在展開明細
  await expect(table.getByText('USD 0.252')).toBeVisible();
  await expect(async () => {
    await page.getByRole('combobox', { name: 'AI 模型' }).click();
    await page.getByRole('option', { name: 'Recraft Remove Background' }).click({ timeout: 1000 });
  }).toPass();
  await expect(table.locator('tr', { hasText: 'AI 圖像工作室去背' })).toContainText('Recraft');
  errors.assertNone();
});

test('AI 圖像工作室：Nano Banana 3（Gemini）同步生成，可選背景與思考程度，費用記入 Google Gemini API', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('AI 模型').click(); await page.getByRole('option', { name: 'Nano Banana 3' }).click();
  await page.getByLabel('提示詞').fill('透明背景的橘色狐狸貼紙');
  await page.getByLabel('解析度').click();
  await expect(page.getByRole('option')).toHaveText(['草稿 1K', '標準 2K', '高畫質 4K']);
  await page.getByRole('option', { name: '2K' }).click();
  await page.getByLabel('背景').click(); await page.getByRole('option', { name: '透明', exact: true }).click();
  await expect(page.getByLabel('思考程度')).toHaveText('標準');
  await expect(page.getByTestId('is-estimate')).toContainText('預估 NT$1.81');
  await page.getByLabel('生成數量').click(); await page.getByRole('option', { name: '2 張' }).click();
  await page.getByRole('button', { name: '生成 2 張' }).click();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(2, { timeout: 15_000 });
  await expect(page.getByTestId('is-canvas-image')).toBeVisible();
  await page.locator('[aria-label="主選單"]').getByText('平台費用管理').click();
  await expect(async () => {
    await page.getByRole('combobox', { name: 'AI 模型' }).click();
    await page.getByRole('option', { name: 'gemini-nano-banana-3' }).click({ timeout: 1000 });
  }).toPass();
  const row = page.locator('table tr', { hasText: 'AI 圖像工作室生圖' });
  await expect(row).toContainText('Google Gemini API');
  await row.getByRole('button', { name: /^展開明細/ }).click(); // 原幣金額在展開明細
  await expect(page.locator('table').getByText(/USD 0\.10/)).toBeVisible();
  errors.assertNone();
});

test('AI 圖像工作室：查詢進度很慢時不重複查詢，系列圖不會重複出現', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.evaluate(() => localStorage.setItem('mock.imageStudio.delays', JSON.stringify({ status: 4000 })));
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('AI 模型').click(); await page.getByRole('option', { name: 'Kling Image 4.0' }).click();
  await page.getByLabel('提示詞').fill('四格分鏡');
  await page.getByLabel('生成數量').click(); await page.getByRole('option', { name: '4 張' }).click();
  await page.getByRole('button', { name: '生成 4 張' }).click();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(4, { timeout: 20_000 });
  await page.waitForTimeout(9000); // 讓重疊的查詢都回來
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(4);
  errors.assertNone();
});

test('AI 圖像工作室：預估回應順序顛倒時，顯示最後一次參數的金額', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.evaluate(() => localStorage.setItem('mock.imageStudio.delays', JSON.stringify({ 'estimate:4k': 2500 })));
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('AI 模型').click(); await page.getByRole('option', { name: 'Kling Image 4.0' }).click();
  await page.getByLabel('提示詞').fill('海邊咖啡店');
  await page.getByLabel('解析度').click(); await page.getByRole('option', { name: '4K' }).click();
  await page.waitForTimeout(900); // 4K 的查詢已送出（很慢）
  await page.getByLabel('解析度').click(); await page.getByRole('option', { name: '2K' }).click();
  await expect(page.getByTestId('is-estimate')).toContainText('NT$2.26');
  await page.waitForTimeout(3000); // 4K 的舊回應回來
  await expect(page.getByTestId('is-estimate')).toContainText('NT$2.26');
  errors.assertNone();
});

test('AI 圖像工作室：大圖加為參考圖前先縮小（長邊 2048）', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  // 上傳 3000×2000 的圖到畫布，再按「延伸」
  const big = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 3000; c.height = 2000; const g = c.getContext('2d'); g.fillStyle = '#f80'; g.fillRect(0, 0, 3000, 2000); return c.toDataURL('image/png'); });
  await page.locator('input[type=file]:not([multiple])').last().setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.from(big.split(',')[1], 'base64') });
  await expect(page.getByTestId('is-canvas-image')).toBeVisible();
  await page.getByRole('button', { name: '延伸', exact: true }).click();
  const ref = page.getByRole('img', { name: '角色參考圖' });
  await expect(ref).toHaveCount(1);
  await expect.poll(() => ref.evaluate(async (img) => { await img.decode(); return [img.naturalWidth, img.naturalHeight]; })).toEqual([2048, 1365]);
  errors.assertNone();
});

test('AI 圖像工作室：延伸設計比例預設「自動（同參考圖）」、文字生圖預設 1:1；參考圖上傳失敗會提醒不會送出', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await expect(page.getByLabel('圖片比例')).toHaveText('自動（同參考圖）');
  await page.getByLabel('AI 模型').click(); await page.getByRole('option', { name: 'Nano Banana 3' }).click();
  await expect(page.getByLabel('圖片比例')).toHaveText('自動（同參考圖）');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await expect(page.getByLabel('圖片比例')).toHaveText('1:1');
  await page.getByRole('button', { name: '延伸設計' }).click();
  await page.evaluate(() => localStorage.setItem('mock.imageStudio.delays', JSON.stringify({ uploadFail: 1 })));
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'fox.png', mimeType: 'image/png', buffer: png1 });
  await expect(page.getByTestId('is-ref-warning')).toHaveText('1 張參考圖上傳失敗，不會送出；請移除後重新上傳');
  await expect(page.getByRole('button', { name: /^生成/ })).toBeDisabled();
  errors.assertNone();
});

test('AI 圖像工作室：生成紀錄重新整理後仍在；可加星號保留、刪除（需確認）；去背記下原圖', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('保存測試');
  await page.getByLabel('生成數量').click(); await page.getByRole('option', { name: '2 張' }).click();
  await page.getByRole('button', { name: '生成 2 張' }).click();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(2, { timeout: 15_000 });
  await expect(page.getByTestId('is-history').getByText(/排隊中|生成中/)).toHaveCount(0, { timeout: 15_000 }); // 完成後才會存進紀錄
  await expect(page.getByRole('button', { name: '加入最愛' })).toBeVisible(); // 已保存：圖片右上角有最愛、刪除
  await page.getByRole('button', { name: '去背', exact: true }).click();
  await expect(page.getByTestId('is-compare')).toBeVisible();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(3);
  // 重新整理：紀錄仍在（含去背），去背結果仍可與原圖對照
  await page.reload();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(3);
  await page.getByTestId('is-history').getByRole('button').first().click();
  await tab(page, '資訊');
  await expect(page.getByTestId('is-props')).toContainText('去背結果');
  await tab(page, '編輯');
  await page.getByRole('button', { name: '與原圖對照' }).click();
  await expect(page.getByTestId('is-compare')).toBeVisible();
  // 加入最愛 → 重新整理後仍是最愛
  await page.getByTestId('is-history').getByRole('button').nth(1).click();
  await tab(page, '資訊');
  await expect(page.getByTestId('is-props')).toContainText('Muse Image 2.0');
  await tab(page, '編輯');
  await page.getByRole('button', { name: '加入最愛' }).click();
  await expect(page.getByRole('button', { name: '移除最愛' })).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.getByTestId('is-history').getByLabel('最愛')).toHaveCount(1);
  // 刪除：先確認，取消不刪
  await page.getByTestId('is-history').getByRole('button').last().click();
  await page.getByRole('button', { name: '刪除這張圖' }).click();
  await page.getByRole('button', { name: '取消' }).click();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(3);
  await page.getByRole('button', { name: '刪除這張圖' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(2);
  await page.reload();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(2);
  errors.assertNone();
});

test('AI 圖像工作室：只看得到自己的生成紀錄；超過 30 天未加星號的會被清除', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('別人看不到');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  // 模擬：一筆 40 天前的別人的紀錄、一筆 40 天前自己的未加星號紀錄、一筆 40 天前自己加星號的紀錄
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => { try { return Array.isArray(JSON.parse(localStorage.getItem(k)).imageStudioImages); } catch { return false; } });
    const db = JSON.parse(localStorage.getItem(key));
    const me = db.imageStudioImages[0].userId;
    const old = new Date(Date.now() - 40 * 864e5).toISOString();
    const base = { kind: 'generate', provider: 'higgsfield', model: 'meta/muse-image-2.0/text-to-image', mode: 'text', params: {}, url: db.imageStudioImages[0].url, mime: 'image/png', source_id: null, series_index: null, series_total: null };
    db.imageStudioImages.push({ ...base, id: 'other', userId: 'someone-else', prompt: '別人的', pinned: false, created_at: new Date().toISOString() });
    db.imageStudioImages.push({ ...base, id: 'old', userId: me, prompt: '過期', pinned: false, created_at: old });
    db.imageStudioImages.push({ ...base, id: 'kept', userId: me, prompt: '保留', pinned: true, created_at: old });
    localStorage.setItem(key, JSON.stringify(db));
  });
  await page.reload();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(2); // 自己剛生成的＋加星號的舊圖
  await expect(page.getByTestId('is-history').getByLabel('最愛')).toHaveCount(1);
  errors.assertNone();
});

test('AI 圖像工作室：圖層拆分（預估費用、疊合預覽、個別隱藏與下載）；重新整理後圖層仍在；刪除原圖時圖層一併刪除', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海報');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('is-layers')).toHaveCount(0);
  // 設定視窗：預估費用隨層數、解析度變動
  await page.getByRole('button', { name: '圖層', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: '拆分圖層' });
  await expect(dlg.getByTestId('is-layer-estimate')).toHaveText('預估 NT$3.61–NT$7.23（依實際層數，每層算一張圖）');
  await dlg.getByLabel('拆成幾層').click(); await page.getByRole('option', { name: '4 層' }).click();
  await dlg.getByLabel('解析度').click(); await page.getByRole('option', { name: '2K' }).click();
  await expect(dlg.getByTestId('is-layer-estimate')).toHaveText('預估 NT$7.23（每層算一張圖）');
  // 角色拆件：4 層最多分離 2 個元素，超過時提示並不能送出
  await dlg.getByLabel('拆分方式').click(); await page.getByRole('option', { name: '角色拆件（背景＋本體＋配件）' }).click();
  await dlg.getByLabel('要分離的元素（選填）').fill('外套、法杖、特效');
  await expect(dlg).toContainText('4 層最多可分離 2 個元素');
  await expect(dlg.getByRole('button', { name: '開始拆分' })).toBeDisabled();
  await dlg.getByLabel('要分離的元素（選填）').fill('外套、法杖');
  await expect(dlg).toContainText('第 1 層是角色本體');
  await dlg.getByRole('button', { name: '開始拆分' }).click();
  // 結果：右側 4 層（背景＋3），畫布切到圖層疊合
  await expect(page.getByTestId('is-layers').locator('img')).toHaveCount(4, { timeout: 10_000 });
  await expect(page.getByTestId('is-layer-stack')).toBeVisible();
  await expect(page.getByRole('group', { name: '畫布顯示' })).toHaveCount(0); // 不需要原圖／圖層切換：有圖層就顯示疊合
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(1); // 圖層不列在生成紀錄格子
  // 隱藏圖層 2
  await page.getByRole('button', { name: '隱藏圖層 2' }).click();
  await expect(page.getByRole('img', { name: '圖層 2' })).toBeHidden();
  await expect(page.getByRole('button', { name: '顯示圖層 2' })).toBeVisible();
  // 下載單層
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '更多操作：背景', exact: true }).click().then(() => page.getByRole('menuitem', { name: '下載' }).click())]);
  expect(dl.suggestedFilename()).toMatch(/^layer0-\d{14}\.png$/);
  // 重新整理：選回原圖時載入已拆好的圖層
  await page.reload();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(1);
  await page.getByTestId('is-history').getByRole('button').first().click();
  await expect(page.getByTestId('is-layers').locator('img')).toHaveCount(4);
  // 刪除原圖：圖層一併刪除
  await page.getByRole('button', { name: '刪除這張圖' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meeting-notes-preview-db-v6')).imageStudioImages.map((x) => `${x.kind}:${x.source_id}:${x.id}`))).toEqual([]);
  errors.assertNone();
});

test('AI 圖像工作室：同一張圖拆多次時只顯示一次的圖層（可切換拆分紀錄）；隱藏只影響該層；可拖拉或用鍵盤調整圖層順序', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海報');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  const split = async (n) => {
    await page.getByRole('button', { name: '圖層', exact: true }).click();
    const dlg = page.getByRole('dialog', { name: '拆分圖層' });
    await dlg.getByLabel('拆成幾層').click(); await page.getByRole('option', { name: `${n} 層` }).click();
    await dlg.getByRole('button', { name: '開始拆分' }).click();
    await expect(dlg).toBeHidden();
  };
  await split(3);
  await expect(page.getByTestId('is-layers').locator('img')).toHaveCount(3, { timeout: 10_000 });
  await split(4);
  // 只顯示最新一次的 4 層，不會累積成 7 層
  const panel = page.getByTestId('is-layers');
  await expect(panel.locator('img')).toHaveCount(4, { timeout: 10_000 });
  // 切換到上一次拆分
  const runSel = page.getByRole('combobox', { name: /^拆分紀錄/ });
  await runSel.click();
  await expect(page.getByRole('option')).toHaveCount(2);
  await page.getByRole('option').nth(1).click();
  await expect(panel.locator('img')).toHaveCount(3);
  await runSel.click(); await page.getByRole('option').first().click();
  await expect(panel.locator('img')).toHaveCount(4);
  // 隱藏圖層 1 只影響這一層
  await page.getByRole('button', { name: '隱藏圖層 1' }).click();
  await expect(page.getByRole('button', { name: '顯示圖層 1' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: '隱藏圖層 2' })).toHaveCount(1);
  await runSel.click(); await page.getByRole('option').nth(1).click();
  await expect(page.getByRole('button', { name: '隱藏圖層 1' })).toHaveCount(1); // 上一次的圖層 1 不受影響
  await runSel.click(); await page.getByRole('option').first().click();
  // 面板由上到下：圖層 3、2、1、背景
  const names = () => panel.getByTestId('is-layer-name').allTextContents();
  await expect.poll(names).toEqual(['圖層 3', '圖層 2', '圖層 1', '背景']);
  // 鍵盤（共用排序元件）：把手按空白鍵拿起、↑ 移動、空白鍵放下 → 圖層 1 往上一層
  await page.getByRole('button', { name: '拖拉排序：圖層 1' }).focus();
  for (const k of ['Space', 'ArrowUp', 'Space']) { await page.keyboard.press(k); await page.waitForTimeout(250); }
  await expect.poll(names).toEqual(['圖層 3', '圖層 1', '圖層 2', '背景']);
  // 滑鼠拖拉：背景拖到最上面（面板較長，先把圖層清單捲到畫面中）
  await page.getByRole('button', { name: '拖拉排序：背景' }).scrollIntoViewIfNeeded();
  const a = await page.getByRole('button', { name: '拖拉排序：背景' }).boundingBox();
  const b = await page.getByRole('button', { name: '拖拉排序：圖層 3' }).boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2 - 8, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 - 10, { steps: 12 });
  await page.waitForTimeout(150); await page.mouse.up();
  await expect.poll(names).toEqual(['背景', '圖層 3', '圖層 1', '圖層 2']);
  // 疊合畫布同步：由下到上繪製，最上層畫在最後
  await expect.poll(() => page.getByTestId('is-layer-stack').locator('img').evaluateAll((els) => els.map((e) => e.alt))).toEqual(['圖層 2', '圖層 1', '圖層 3', '背景圖層']);
  // 背景移到最上層時仍完整顯示（不因第一張改變而跑版）
  await expect(page.getByRole('img', { name: '背景圖層' })).toBeVisible();
  errors.assertNone();
});

test('AI 圖像工作室（新版面）：底部輸入列可 Ctrl+Enter 生成；作品牆可篩選星號、切換大小圖；檢視面板可關閉、點作品再開啟；手機改為滑出面板', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await expect(page.getByRole('region', { name: '成果預覽' })).toHaveCount(0); // 沒有圖片時不顯示檢視面板
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海報');
  await expect(page.getByLabel('AI 模型')).toHaveText('Muse Image 2.0'); // 參數小按鈕顯示目前的值
  await expect(page.getByLabel('藝術風格')).toHaveText('藝術風格'); // 未選時顯示名稱
  await page.getByLabel('提示詞').press('Control+Enter');
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('提示詞').fill('吉祥物');
  await page.getByRole('button', { name: /^生成/ }).click();
  const tiles = page.getByTestId('is-history').getByRole('button');
  await expect(tiles).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meeting-notes-preview-db-v6')).imageStudioImages.length), { timeout: 15_000 }).toBe(2);
  // 加入最愛後篩選
  await page.getByRole('button', { name: '加入最愛' }).click();
  await expect(page.getByRole('button', { name: '移除最愛' })).toBeVisible();
  await page.getByRole('button', { name: '最愛', exact: true }).click();
  await expect(tiles).toHaveCount(1);
  await page.getByRole('button', { name: '移除最愛' }).click();
  await expect(tiles).toHaveCount(0);
  await expect(page.getByText('無圖片資料')).toBeVisible(); // 最愛沒有圖時的文案
  await page.getByRole('button', { name: '全部', exact: true }).click();
  await expect(tiles).toHaveCount(2);
  // 大小圖
  const w = () => tiles.first().evaluate((e) => e.getBoundingClientRect().width);
  const big = await w();
  await page.getByRole('button', { name: '小圖' }).click();
  await expect.poll(w).toBeLessThan(big);
  // 關閉檢視面板 → 點作品再開啟
  await page.getByRole('button', { name: '關閉檢視' }).click();
  await expect(page.getByRole('region', { name: '成果預覽' })).toHaveCount(0);
  await tiles.last().click();
  await expect(page.getByRole('region', { name: '成果預覽' })).toBeVisible();
  await expect(tiles.last()).toHaveAttribute('aria-pressed', 'true');
  // 手機：一開始不自動開面板；點作品從右側滑出，可關閉
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(tiles).toHaveCount(2);
  await expect(page.getByRole('region', { name: '成果預覽' })).toHaveCount(0);
  await tiles.first().click();
  await expect(page.getByRole('region', { name: '成果預覽' })).toBeVisible();
  await expect(page.getByRole('button', { name: '關閉檢視' })).toBeInViewport();
  await page.getByRole('button', { name: '關閉檢視' }).click();
  await expect(page.getByRole('region', { name: '成果預覽' })).toHaveCount(0);
  errors.assertNone();
});

test('AI 圖像工作室：輸入列可收合成一行（記住設定、收合時仍可生成）；直式大圖完整顯示在檢視框內', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1440, height: 760 });
  await login(page, 'image-studio');
  // 直式大圖：圖片不可超出檢視框
  const tall = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 800; c.height = 1400; const g = c.getContext('2d'); g.fillStyle = '#39f'; g.fillRect(0, 0, 800, 1400); return c.toDataURL('image/png'); });
  await page.locator('input[type=file]:not([multiple])').last().setInputFiles({ name: 'tall.png', mimeType: 'image/png', buffer: Buffer.from(tall.split(',')[1], 'base64') });
  const img = page.getByTestId('is-canvas-image');
  await expect(img).toBeVisible();
  await expect.poll(async () => {
    const [i, f] = await Promise.all([img.boundingBox(), page.getByTestId('is-canvas-frame').boundingBox()]);
    return i.y >= f.y - 1 && i.y + i.height <= f.y + f.height + 1 && i.x >= f.x - 1 && i.x + i.width <= f.x + f.width + 1;
  }).toBe(true);
  // 收合輸入列
  const bar = page.getByRole('region', { name: '生成設定' });
  const h = async () => (await bar.boundingBox()).height;
  const full = await h();
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('一隻可愛的白色鳥類吉祥物');
  await page.getByRole('button', { name: '收合輸入列' }).click();
  await expect(page.getByLabel('AI 模型')).toHaveCount(0);
  await expect.poll(h).toBeLessThan(full / 2);
  await expect(bar).toContainText('一隻可愛的白色鳥類吉祥物');
  // 收合時直接生成
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(2);
  // 重新整理後仍是收合；點摘要展開並把游標放進提示詞
  await page.reload();
  await expect(page.getByRole('button', { name: '展開輸入列' })).toBeVisible();
  await page.getByRole('button', { name: '展開輸入列' }).click();
  await expect(page.getByLabel('AI 模型')).toBeVisible();
  await expect(page.getByRole('button', { name: '收合輸入列' })).toBeVisible();
  errors.assertNone();
});

test('AI 圖像工作室：角色設定收在一個按鈕（動作、表情、視角、構圖、場景、自訂提示詞）；參數列不換成多行；不顯示保存天數說明；直式圖拆圖層後原圖／圖層切換按得到', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1440, height: 760 });
  await login(page, 'image-studio');
  await expect(page.getByText(/生成與去背結果保存/)).toHaveCount(0);
  await expect(page.getByLabel('動作')).toHaveCount(0);
  const chip = page.getByRole('button', { name: /^角色設定/ });
  await chip.click();
  const pop = page.getByRole('dialog', { name: '角色設定' });
  await pop.getByLabel('動作').click(); await page.getByRole('option', { name: '揮手' }).click();
  await pop.getByLabel('場景').click(); await page.getByRole('option').nth(1).click();
  await pop.getByLabel('自訂提示詞（選填）').fill('holding a balloon');
  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();
  await expect(chip).toHaveText('角色設定（3）');
  // 參數列：參數小按鈕與角色設定在同一列（桌機有檢視面板時亦然）
  const tops = await page.getByRole('region', { name: '生成設定' }).locator('[aria-label="AI 模型"], [aria-label="生成數量"]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  const chipTop = Math.round((await chip.boundingBox()).y);
  expect(Math.max(...tops, chipTop) - Math.min(...tops, chipTop)).toBeLessThan(12);
  // 直式圖拆圖層後：圖層疊合不會蓋住右上角按鈕與下方操作
  const tall = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 800; c.height = 1400; const g = c.getContext('2d'); g.fillStyle = '#39f'; g.fillRect(0, 0, 800, 1400); return c.toDataURL('image/png'); });
  await page.locator('input[type=file]:not([multiple])').last().setInputFiles({ name: 't.png', mimeType: 'image/png', buffer: Buffer.from(tall.split(',')[1], 'base64') });
  await page.getByRole('button', { name: '圖層', exact: true }).click();
  await page.getByRole('dialog', { name: '拆分圖層' }).getByRole('button', { name: '開始拆分' }).click();
  await expect(page.getByTestId('is-layer-stack')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: '下載', exact: true }).click({ trial: true, timeout: 3000 }); // trial：確認按得到（沒有被圖片蓋住）
  const frame = await page.getByTestId('is-canvas-frame').boundingBox(); const stack = await page.getByTestId('is-layer-stack').boundingBox();
  expect(stack.y + stack.height).toBeLessThanOrEqual(frame.y + frame.height + 1);
  errors.assertNone();
});

test('AI 圖像工作室：參數放不下時排成一列、可左右捲動（不顯示捲動條），兩側出現箭頭按鈕', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 760 });
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海報'); await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 }); // 右側檢視面板開著，輸入列較窄
  // 右側檢視面板內容過長時可捲動，但不顯示捲動條
  expect(await page.getByRole('region', { name: '成果預覽' }).evaluate((e) => [getComputedStyle(e).overflowY, getComputedStyle(e).scrollbarWidth])).toEqual(['auto', 'none']);
  await page.getByRole('button', { name: '延伸設計' }).click();
  const row = page.getByTestId('is-param-row');
  // 一列：所有參數小按鈕頂端對齊
  const tops = await row.locator('[role=combobox], button').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; }));
  expect(new Set(tops.map((x) => x.join())).size).toBe(1); // 同高同列
  // 不顯示捲動條、內容比可見寬度寬
  expect(await row.evaluate((e) => [getComputedStyle(e).scrollbarWidth, e.scrollWidth > e.clientWidth, e.offsetHeight - e.clientHeight])).toEqual(['none', true, 0]);
  await expect(page.getByRole('button', { name: '向左捲動參數' })).toHaveCount(0);
  await page.getByRole('button', { name: '向右捲動參數' }).click();
  await expect.poll(() => row.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: '向左捲動參數' })).toBeVisible();
  // 捲到最右：右箭頭消失
  await row.evaluate((e) => { e.scrollLeft = e.scrollWidth; });
  await expect(page.getByRole('button', { name: '向右捲動參數' })).toHaveCount(0);
  // 寬度足夠時（關閉檢視面板）不顯示箭頭
  await page.getByRole('button', { name: '關閉檢視' }).click();
  await expect(page.getByRole('button', { name: /捲動參數/ })).toHaveCount(0);
  errors.assertNone();
});

test('AI 圖像工作室：圖層匯出 ZIP／PSD（名稱、由下到上順序、顯示狀態、座標）；同一張圖相同設定再拆不重複扣款', async ({ page }) => {
  const errors = trackErrors(page);
  const { unzipSync, strFromU8 } = await import('fflate');
  const { readPsd, initializeCanvas } = await import('ag-psd');
  initializeCanvas(() => { throw new Error('no canvas'); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }));
  const readDownload = async (d) => { const chunks = []; for await (const c of await d.createReadStream()) chunks.push(c); return new Uint8Array(Buffer.concat(chunks)); };
  const usageCount = () => page.evaluate(() => (JSON.parse(localStorage.getItem('meeting-notes-preview-db-v6')).imageStudioUsage || []).filter((u) => u.model.endsWith('/layers')).length);
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海報');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  const split = async (n) => {
    await page.getByRole('button', { name: '圖層', exact: true }).click();
    const dlg = page.getByRole('dialog', { name: '拆分圖層' });
    await dlg.getByLabel('拆成幾層').click(); await page.getByRole('option', { name: `${n} 層` }).click();
    await dlg.getByRole('button', { name: '開始拆分' }).click();
    await expect(dlg).toBeHidden();
  };
  await split(3);
  await expect(page.getByTestId('is-layers').locator('img')).toHaveCount(3, { timeout: 10_000 });
  await expect.poll(usageCount).toBe(1);
  await page.getByRole('button', { name: '隱藏圖層 2' }).click();
  // ZIP：每層 PNG＋ layers.json
  const [dz] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載 ZIP' }).click()]);
  expect(dz.suggestedFilename()).toMatch(/^layers-\d{14}\.zip$/);
  const files = unzipSync(await readDownload(dz));
  expect(Object.keys(files).sort()).toEqual(['01_背景.png', '02_圖層 1.png', '03_圖層 2.png', 'layers.json']);
  expect(Array.from(files['02_圖層 1.png'].slice(0, 4))).toEqual([137, 80, 78, 71]);
  const meta = JSON.parse(strFromU8(files['layers.json']));
  expect(meta.layers.map((l) => [l.order, l.name, l.visible])).toEqual([[1, '背景', true], [2, '圖層 1', true], [3, '圖層 2', false]]);
  expect([meta.width, meta.height]).toEqual([512, 512]);
  expect(meta.layers[1].width).toBeLessThan(512); // 示範圓形只佔一部分：記下內容範圍
  // PSD：圖層名稱、順序、隱藏狀態、裁切座標
  const [dp] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載 PSD' }).click()]);
  expect(dp.suggestedFilename()).toMatch(/^layers-\d{14}\.psd$/);
  const psd = readPsd(await readDownload(dp), { useImageData: true, skipThumbnail: true });
  expect([psd.width, psd.height]).toEqual([512, 512]);
  expect(psd.children.map((l) => [l.name, !!l.hidden])).toEqual([['背景', false], ['圖層 1', false], ['圖層 2', true]]);
  const dot = psd.children[1];
  expect([dot.left > 0, dot.right - dot.left, dot.bottom - dot.top]).toEqual([true, meta.layers[1].width, meta.layers[1].height]);
  expect([dot.left, dot.top]).toEqual([meta.layers[1].left, meta.layers[1].top]);
  // 同一張圖、相同設定再拆：直接載入，不重複扣款、不新增拆分紀錄
  await split(3);
  await expect(page.getByText(/已拆過.*未重新扣款/)).toBeVisible();
  expect(await usageCount()).toBe(1);
  await expect(page.getByRole('combobox', { name: /^拆分紀錄/ })).toHaveCount(0);
  // 設定不同（4 層）才重新拆
  await split(4);
  await expect(page.getByTestId('is-layers').locator('img')).toHaveCount(4, { timeout: 10_000 });
  expect(await usageCount()).toBe(2);
  // 切回 3 層的設定再拆一次：切到既有的那次紀錄
  await split(3);
  await expect(page.getByText(/已拆過.*未重新扣款/).last()).toBeVisible();
  await expect(page.getByTestId('is-layers').locator('img')).toHaveCount(3);
  expect(await usageCount()).toBe(2);
  await expect(page.getByRole('combobox', { name: /^拆分紀錄/ })).toContainText('前 1 次');
  errors.assertNone();
});

test('AI 圖像工作室：智慧拆圖層 — AI 辨識元素並帶入設定（同一張圖不重複分析）；圖層可手動重新命名（Enter 儲存、Esc 取消、清空恢復預設），名稱用於列表、匯出並保存', async ({ page }) => {
  const errors = trackErrors(page);
  const { unzipSync } = await import('fflate');
  const readDownload = async (d) => { const chunks = []; for await (const c of await d.createReadStream()) chunks.push(c); return new Uint8Array(Buffer.concat(chunks)); };
  const usage = (suffix) => page.evaluate((s) => (JSON.parse(localStorage.getItem('meeting-notes-preview-db-v6')).imageStudioUsage || []).filter((u) => u.model.endsWith(s)).length, suffix);
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海報');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '圖層', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: '拆分圖層' });
  // 辨識：帶入拆分方式與元素（由後到前，不含背景與主角）
  await dlg.getByRole('button', { name: /AI 辨識元素/ }).click();
  await expect(dlg.getByTestId('is-layer-detected')).toContainText('主角');
  await expect(dlg.getByTestId('is-layer-detected')).toContainText('標題文字');
  await expect(dlg.getByLabel('要分離的元素（選填）')).toHaveValue('帽子、標題文字');
  await expect(dlg.getByLabel('拆分方式')).toHaveText('角色拆件（背景＋本體＋配件）');
  expect(await usage('/layer-analyze')).toBe(1);
  await dlg.getByRole('button', { name: /AI 辨識元素/ }).click();
  await expect(dlg).toContainText('已辨識過，未重新扣款');
  expect(await usage('/layer-analyze')).toBe(1);
  // 拆分：不自動命名（預設名稱），不呼叫命名
  await dlg.getByRole('button', { name: '開始拆分' }).click();
  const names = () => page.getByTestId('is-layers').getByTestId('is-layer-name').allTextContents();
  await expect.poll(names, { timeout: 10_000 }).toEqual(['圖層 3', '圖層 2', '圖層 1', '背景']);
  await expect(page.getByRole('button', { name: 'AI 命名圖層' })).toHaveCount(0);
  // 手動重新命名：按鉛筆 → 輸入 → Enter
  await page.getByRole('button', { name: '更多操作：圖層 2', exact: true }).click(); await page.getByRole('menuitem', { name: '重新命名' }).click();
  const box = page.getByRole('textbox', { name: '圖層名稱' });
  await expect(box).toHaveValue('圖層 2');
  await box.fill('帽子');
  await box.press('Enter');
  await expect.poll(names).toEqual(['圖層 3', '帽子', '圖層 1', '背景']);
  await expect(page.getByRole('button', { name: '隱藏帽子' })).toBeVisible();
  // 雙擊名稱也可編輯；Esc 取消
  await page.getByTestId('is-layers').getByTestId('is-layer-name').first().dblclick();
  await page.getByRole('textbox', { name: '圖層名稱' }).fill('不要存');
  await page.getByRole('textbox', { name: '圖層名稱' }).press('Escape');
  await expect.poll(names).toEqual(['圖層 3', '帽子', '圖層 1', '背景']);
  // 清空 → 恢復預設名稱
  await page.getByRole('button', { name: '更多操作：圖層 1', exact: true }).click(); await page.getByRole('menuitem', { name: '重新命名' }).click();
  await page.getByRole('textbox', { name: '圖層名稱' }).fill('主角');
  await page.getByRole('textbox', { name: '圖層名稱' }).press('Enter');
  await page.getByRole('button', { name: '更多操作：主角', exact: true }).click(); await page.getByRole('menuitem', { name: '重新命名' }).click();
  await page.getByRole('textbox', { name: '圖層名稱' }).fill('');
  await page.getByRole('textbox', { name: '圖層名稱' }).press('Enter');
  await expect.poll(names).toEqual(['圖層 3', '帽子', '圖層 1', '背景']);
  // 匯出用手動名稱
  const [dz] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載 ZIP' }).click()]);
  expect(Object.keys(unzipSync(await readDownload(dz))).sort()).toEqual(['01_背景.png', '02_圖層 1.png', '03_帽子.png', '04_圖層 3.png', 'layers.json']);
  // 重新整理：名稱從伺服器讀回（先等最後一次改名存進伺服器：改名依序送出，每次約 0.1 秒）
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meeting-notes-preview-db-v6')).imageStudioImages.filter((x) => x.kind === 'layer').map((x) => x.params?.name ?? null).filter(Boolean))).toEqual(['帽子']);
  await page.reload();
  await page.getByTestId('is-history').getByRole('button').first().click();
  await expect.poll(names).toEqual(['圖層 3', '帽子', '圖層 1', '背景']);
  errors.assertNone();
});

test('AI 圖像工作室：生成過程中不能再按「生成」、參數選項不能點；完成後恢復（非同步與 Nano Banana 3 皆同）', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.evaluate(() => localStorage.setItem('mock.imageStudio.delays', JSON.stringify({ status: 2500 })));
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海報');
  const gen = page.getByRole('button', { name: /^生成/ });
  await expect(gen).toBeEnabled({ timeout: 5000 });
  await gen.click();
  // 生成中：生成鈕停用並顯示「生成中」；模式、模型、參數、張數、風格都不能改
  await expect(gen).toBeDisabled();
  await expect(gen).toHaveText(/生成中/);
  for (const label of ['AI 模型', '解析度', '圖片比例', '生成數量', '藝術風格', '構圖']) await expect(page.getByRole('combobox', { name: label })).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByRole('button', { name: '延伸設計' })).toBeDisabled();
  // Ctrl+Enter 也不會再送出
  const subs = () => page.evaluate(() => (JSON.parse(localStorage.getItem('meeting-notes-preview-db-v6')).imageStudioUsage || []).length);
  await page.getByLabel('提示詞').press('Control+Enter');
  // 完成後恢復
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 20_000 });
  await expect(gen).toBeEnabled();
  await expect(gen).toHaveText(/^生成/);
  await expect(page.getByRole('combobox', { name: 'AI 模型' })).not.toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(1); // Ctrl+Enter 沒有多生成一張
  expect(await subs()).toBe(1);
  // Nano Banana 3（同步）：等待回應期間同樣鎖住
  await page.evaluate(() => localStorage.removeItem('mock.imageStudio.delays'));
  await page.getByRole('combobox', { name: 'AI 模型' }).click(); await page.getByRole('option', { name: 'Nano Banana 3' }).click();
  await expect(gen).toBeEnabled({ timeout: 5000 });
  await gen.click();
  await expect(gen).toBeDisabled();
  await expect(page.getByRole('combobox', { name: 'AI 模型' })).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(2, { timeout: 15_000 });
  await expect(gen).toBeEnabled();
  errors.assertNone();
});

test('AI 圖像工作室：生成控制面板固定在畫面底部（圖片少時也不浮在中間）；收合／展開有高度過渡；原圖／圖層切換為滿版均分的分段樣式並有滑動指示', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'image-studio');
  const bar = page.getByRole('region', { name: '生成設定' });
  const vh = 1000;
  const bottomGap = async () => vh - (await bar.boundingBox()).y - (await bar.boundingBox()).height;
  // 沒有圖片：面板仍貼在畫面底部（距底 ≤ 40px）；寬螢幕與 1100px 寬（未達桌機斷點）皆同
  await expect.poll(bottomGap).toBeLessThanOrEqual(40);
  await expect.poll(bottomGap).toBeGreaterThanOrEqual(0);
  await page.setViewportSize({ width: 1100, height: 1000 });
  await expect.poll(bottomGap).toBeLessThanOrEqual(40);
  await page.setViewportSize({ width: 1440, height: 1000 });
  // 收合／展開：高度有過渡動畫
  await page.getByRole('button', { name: '收合輸入列' }).click();
  expect(await page.getByTestId('is-composer-collapsed').evaluate((e) => parseFloat(getComputedStyle(e).transitionDuration) > 0 && /height/.test(getComputedStyle(e).transitionProperty))).toBe(true);
  await expect(page.getByLabel('AI 模型')).toHaveCount(0);
  await expect.poll(bottomGap).toBeLessThanOrEqual(40); // 收合後仍貼底
  await page.getByRole('button', { name: '展開輸入列' }).click();
  await expect(page.getByLabel('AI 模型')).toBeVisible();
  // 模式切換：分段樣式＋滑動指示
  const modeThumb = page.getByRole('group', { name: '生成模式' }).getByTestId('seg-thumb');
  const x0 = await modeThumb.evaluate((e) => e.getBoundingClientRect().x);
  await page.getByRole('button', { name: '文字生圖' }).click();
  await expect.poll(() => modeThumb.evaluate((e) => e.getBoundingClientRect().x)).toBeGreaterThan(x0 + 20);
  expect(await modeThumb.evaluate((e) => parseFloat(getComputedStyle(e).transitionDuration) > 0)).toBe(true);
  // 拆圖層後：不需要原圖／圖層切換，畫布直接顯示圖層疊合
  await page.getByLabel('提示詞').fill('海報');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '圖層', exact: true }).click();
  await page.getByRole('dialog', { name: '拆分圖層' }).getByRole('button', { name: '開始拆分' }).click();
  await expect(page.getByTestId('is-layer-stack')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('group', { name: '畫布顯示' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '原圖', exact: true })).toHaveCount(0);
  errors.assertNone();
});

test('AI 圖像工作室：智慧拆圖層 — 像素保真合成（看得到的部分換回原圖、AI 補全可標示、可切回 AI 原始圖層、匯出記錄 AI 補全比例）', async ({ page }) => {
  const errors = trackErrors(page);
  const { unzipSync, strFromU8 } = await import('fflate');
  const readDownload = async (d) => { const chunks = []; for await (const c of await d.createReadStream()) chunks.push(c); return new Uint8Array(Buffer.concat(chunks)); };
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海報');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '圖層', exact: true }).click();
  await page.getByRole('dialog', { name: '拆分圖層' }).getByRole('button', { name: '開始拆分' }).click();
  const info = page.getByTestId('is-faithful');
  await expect(info).toHaveAttribute('data-status', 'done', { timeout: 20_000 });
  expect(Number(await info.getAttribute('data-restore'))).toBeGreaterThanOrEqual(99);
  expect(Number(await info.getAttribute('data-ai-ratio'))).toBeGreaterThan(0);
  await expect(info).not.toContainText('疊回還原度'); // 不顯示統計文字（數值只作檢查用）
  await expect(info).not.toContainText('可能錯位');
  // 疊合畫布顯示保真後的圖層
  const stackSrcs = () => page.getByTestId('is-layer-stack').locator('img').evaluateAll((els) => els.map((e) => e.getAttribute('src').slice(0, 5)));
  await expect.poll(stackSrcs).toEqual(['blob:', 'blob:', 'blob:', 'blob:']);
  // 標示 AI 補全：疊合畫布多出斜線標示圖
  await page.getByLabel('標示 AI 補全').check();
  await expect(page.getByTestId('is-layer-stack').getByRole('img', { name: /AI 補全標示/ }).first()).toBeVisible();
  // 匯出：layers.json 記錄每層 AI 補全比例
  const [dz] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載 ZIP' }).click()]);
  const meta = JSON.parse(strFromU8(unzipSync(await readDownload(dz))['layers.json']));
  expect(meta.layers[0].ai_filled_ratio).toBeGreaterThan(0); // 背景被遮住處是 AI 補畫
  expect(meta.pixel_faithful).toBe(true);
  // 關閉「原圖像素」：改顯示 AI 原始圖層
  await page.getByLabel('標示 AI 補全').uncheck();
  await page.getByLabel('原圖像素').uncheck();
  await expect.poll(stackSrcs).toEqual(['data:', 'data:', 'data:', 'data:']);
  const [dz2] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載 ZIP' }).click()]);
  expect(JSON.parse(strFromU8(unzipSync(await readDownload(dz2))['layers.json'])).pixel_faithful).toBe(false);
  errors.assertNone();
});

test('AI 圖像工作室：智慧拆圖層 — 某層內容與原圖對不上時提示可能錯位', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.evaluate(() => localStorage.setItem('mock.imageStudio.delays', JSON.stringify({ layersWrong: 1 })));
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海報');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '圖層', exact: true }).click();
  await page.getByRole('dialog', { name: '拆分圖層' }).getByRole('button', { name: '開始拆分' }).click();
  await expect(page.getByTestId('is-faithful')).toContainText('可能錯位', { timeout: 20_000 });
  await expect(page.getByTestId('is-layers').getByLabel(/可能錯位/).first()).toBeVisible();
  errors.assertNone();
});

test('AI 圖像工作室：智慧拆圖層 — 單一圖層再次拆解：子圖層巢狀顯示、預設顯示父圖層、可「以子圖層取代」、匯出巢狀、重新整理後仍在、刪除原圖連同子圖層', async ({ page }) => {
  const errors = trackErrors(page);
  const { unzipSync } = await import('fflate');
  const readDownload = async (d) => { const chunks = []; for await (const c of await d.createReadStream()) chunks.push(c); return new Uint8Array(Buffer.concat(chunks)); };
  const db = () => page.evaluate(() => JSON.parse(localStorage.getItem('meeting-notes-preview-db-v6')));
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海報');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '圖層', exact: true }).click();
  await page.getByRole('dialog', { name: '拆分圖層' }).getByRole('button', { name: '開始拆分' }).click();
  await expect(page.getByTestId('is-faithful')).toHaveAttribute('data-status', 'done', { timeout: 20_000 });
  // 再次拆解「圖層 2」
  await page.getByRole('button', { name: '更多操作：圖層 2', exact: true }).click(); await page.getByRole('menuitem', { name: '再次拆解' }).click();
  const dlg = page.getByRole('dialog', { name: '再次拆解「圖層 2」' });
  await dlg.getByLabel('拆成幾層').click(); await page.getByRole('option', { name: '3 層' }).click();
  await dlg.getByRole('button', { name: '開始拆分' }).click();
  const group = page.getByTestId('is-sublayers').first();
  await expect(group.getByTestId('is-layer-name')).toHaveText(['圖層 2', '圖層 1', '背景'], { timeout: 15_000 }); // 子圖層（由上到下）
  // 預設顯示父圖層：疊合畫布仍是 4 層
  const stackImgs = () => page.getByTestId('is-layer-stack').locator('img:not([alt^="AI 補全標示"])').count();
  await expect.poll(stackImgs).toBe(4);
  // 以子圖層取代：父圖層換成 3 個子圖層
  await group.getByLabel('以子圖層取代').check();
  await expect.poll(stackImgs).toBe(6);
  await page.getByRole('button', { name: '隱藏圖層 2／圖層 1' }).click();
  await expect(page.getByRole('button', { name: '顯示圖層 2／圖層 1' })).toBeVisible();
  // 收合／展開
  await page.getByRole('button', { name: '收合圖層 2 的子圖層' }).click();
  await expect(page.getByTestId('is-sublayers')).toHaveCount(0);
  await page.getByRole('button', { name: '展開圖層 2 的子圖層' }).click();
  await expect(page.getByTestId('is-sublayers')).toHaveCount(1);
  // 匯出：子圖層在資料夾內
  const [dz] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載 ZIP' }).click()]);
  const files = Object.keys(unzipSync(await readDownload(dz))).sort();
  expect(files).toEqual(['01_背景.png', '02_圖層 1.png', '03_圖層 2/00_圖層 2（未拆）.png', '03_圖層 2/01_背景.png', '03_圖層 2/02_圖層 1.png', '03_圖層 2/03_圖層 2.png', '04_圖層 3.png', 'layers.json']);
  // 同一層相同設定再拆：不重複扣款
  const layerRuns = async () => (await db()).imageStudioUsage.filter((u) => u.model.endsWith('/layers')).length;
  expect(await layerRuns()).toBe(2);
  await page.getByRole('button', { name: '更多操作：圖層 2', exact: true }).click(); await page.getByRole('menuitem', { name: '再次拆解' }).click();
  await page.getByRole('dialog', { name: '再次拆解「圖層 2」' }).getByLabel('拆成幾層').click(); await page.getByRole('option', { name: '3 層' }).click();
  await page.getByRole('dialog', { name: '再次拆解「圖層 2」' }).getByRole('button', { name: '開始拆分' }).click();
  await expect(page.getByText(/已拆過.*未重新扣款/)).toBeVisible();
  expect(await layerRuns()).toBe(2);
  // 重新整理：父圖層標示有子圖層，展開後讀回
  await page.reload();
  await page.getByTestId('is-history').getByRole('button').first().click();
  await page.getByRole('button', { name: '展開圖層 2 的子圖層' }).click();
  await expect(page.getByTestId('is-sublayers').first().getByTestId('is-layer-name')).toHaveText(['圖層 2', '圖層 1', '背景']);
  // 刪除原圖：連同圖層與子圖層
  await page.getByRole('button', { name: '刪除這張圖' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect.poll(async () => (await db()).imageStudioImages.length).toBe(0);
  errors.assertNone();
});

test('AI 圖像工作室：智慧拆圖層 — 處理進度分階段顯示（拆層、合成）；失敗時顯示原因並可重試（沿用設定）', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海報');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => localStorage.setItem('mock.imageStudio.delays', JSON.stringify({ layersFail: 1, layers: 1500 })));
  await page.getByRole('button', { name: '圖層', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: '拆分圖層' });
  await dlg.getByLabel('拆成幾層').click(); await page.getByRole('option', { name: '5 層' }).click();
  await dlg.getByRole('button', { name: '開始拆分' }).click();
  const job = page.getByTestId('is-layer-job');
  await expect(job).toContainText('拆層'); // 進行中
  await expect(job.getByTestId('job-stage-decompose')).toHaveAttribute('data-status', 'running');
  await expect(job).toContainText('模擬拆分失敗', { timeout: 10_000 });
  await expect(job.getByTestId('job-stage-decompose')).toHaveAttribute('data-status', 'error');
  await page.evaluate(() => localStorage.setItem('mock.imageStudio.delays', JSON.stringify({ layers: 800 })));
  await job.getByRole('button', { name: '重試' }).click();
  await expect(job.getByTestId('job-stage-decompose')).toHaveAttribute('data-status', 'running');
  await expect(page.getByTestId('is-layers').locator('img')).toHaveCount(5, { timeout: 15_000 }); // 沿用 5 層的設定
  await expect(page.getByTestId('is-faithful')).toHaveAttribute('data-status', 'done', { timeout: 20_000 });
  await expect(page.getByTestId('is-layer-job')).toHaveCount(0); // 全部完成後收起
  errors.assertNone();
});

test('AI 圖像工作室：成果預覽版面 — 圖片右上角最愛／刪除、提示詞可複製與展開、詳細資訊可收合；移除說明文字與保存天數；收合輸入列不顯示模式與模型', async ({ page, context }) => {
  const errors = trackErrors(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await login(page, 'image-studio');
  await expect(page.getByText('圖片會傳送到 Higgsfield 處理')).toHaveCount(0); // 頁首說明已移除
  await page.getByRole('button', { name: '文字生圖' }).click();
  const longPrompt = '超廣角電影感鏡頭，極低角度仰拍。黃昏的沙漠中，一顆巨大的裂開月亮懸在低空，金色鷹架包覆著裂縫，數千名工人在繩索平台上縫補，前景是提燈的旅人與長長的隊伍，電影感超廣角鏡頭，霧氣與塵土，暖金與青綠對比，細緻材質、體積光、薄霧層次、地平線微微彎曲、旅人披風隨風飄動、沙丘上留下長長的腳印與燈光反射';
  await page.getByLabel('提示詞').fill(longPrompt);
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  const panel = page.getByRole('region', { name: '成果預覽' });
  await expect(panel).not.toContainText('保存中');
  // 最愛、刪除在圖片框右上角
  const frame = await page.getByTestId('is-canvas-frame').boundingBox();
  const fav = await page.getByRole('button', { name: '加入最愛' }).boundingBox();
  const del = await page.getByRole('button', { name: '刪除這張圖' }).boundingBox();
  expect(fav.x + fav.width).toBeGreaterThan(frame.x + frame.width - 24);
  expect(fav.y).toBeLessThan(frame.y + 24);
  expect(del.y).toBeGreaterThan(fav.y + fav.height - 1); // 垂直排列
  expect(fav.width).toBeGreaterThanOrEqual(40);
  // 提示詞：預設收成 4 行，可展開、複製
  await tab(page, '資訊');
  const prompt = page.getByTestId('is-prompt');
  await expect(prompt).toContainText('裂開月亮');
  await prompt.getByRole('button', { name: '展開全部' }).click();
  await expect(prompt.getByRole('button', { name: '收合' })).toBeVisible();
  await prompt.getByRole('button', { name: '複製' }).click();
  await expect(page.getByText('已複製提示詞')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('裂開月亮');
  // 詳細資訊：可收合
  await expect(page.getByTestId('is-props')).toContainText('建立時間');
  await page.getByRole('button', { name: '詳細資訊' }).click();
  await expect(page.getByTestId('is-props')).toBeHidden();
  await page.getByRole('button', { name: '詳細資訊' }).click();
  await expect(page.getByTestId('is-props')).toBeVisible();
  // 底部預留間距：面板底部在視窗內（留 16px），捲到底時最後的內容不貼邊；在面板上捲動不會帶動整頁
  const fit = await panel.evaluate((e) => { e.scrollTop = e.scrollHeight; const r = e.getBoundingClientRect(); const kids = [...e.children]; const last = kids[kids.length - 1].getBoundingClientRect(); return { bottom: r.bottom, vh: innerHeight, gap: r.bottom - last.bottom, overscroll: getComputedStyle(e).overscrollBehaviorY }; });
  expect(fit.bottom).toBeLessThanOrEqual(fit.vh - 12);
  expect(fit.gap).toBeGreaterThanOrEqual(16);
  expect(fit.overscroll).toBe('contain');
  // 收合輸入列：只顯示提示詞摘要，不顯示「文字生圖・模型」
  await page.getByRole('button', { name: '收合輸入列' }).click();
  const collapsed = page.getByRole('button', { name: '展開輸入列' });
  await expect(collapsed).toBeVisible();
  await expect(collapsed).not.toContainText('文字生圖');
  await expect(collapsed).not.toContainText('Muse Image');
  errors.assertNone();
});

test('AI 圖像工作室：開啟有圖層的圖不閃爍 — 先顯示原圖，全部圖層與像素保真結果解碼好才一次換成疊合（不會先出現 AI 原始圖層或空白）', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海報');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '圖層', exact: true }).click();
  await page.getByRole('dialog', { name: '拆分圖層' }).getByRole('button', { name: '開始拆分' }).click();
  await expect(page.getByTestId('is-faithful')).toHaveAttribute('data-status', 'done', { timeout: 20_000 });
  // 重新整理後從作品牆開啟：每個畫面記錄畫布顯示什麼
  await page.reload();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(1);
  await page.evaluate(() => {
    window.__states = [];
    const sig = () => {
      const f = document.querySelector('[data-testid=is-canvas-frame]');
      if (!f) return 'none';
      const stack = f.querySelector('[data-testid=is-layer-stack]');
      if (stack) return `stack:${[...stack.querySelectorAll('img')].map((i) => i.getAttribute('src').slice(0, 5)).join(',')}`;
      if (f.querySelector('[data-testid=is-canvas-image]')) return 'image';
      if (f.querySelector('.MuiSkeleton-root')) return 'skeleton';
      return 'empty';
    };
    const tick = () => { const s = sig(); if (window.__states[window.__states.length - 1] !== s) window.__states.push(s); if (window.__states.length < 50) requestAnimationFrame(tick); };
    tick();
  });
  await page.getByTestId('is-history').getByRole('button').first().click();
  await expect(page.getByTestId('is-layer-stack')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(300);
  const states = (await page.evaluate(() => window.__states)).filter((s) => s !== 'none');
  expect(states).toEqual(['image', 'stack:blob:,blob:,blob:,blob:']);
  // 隱藏圖層：立即反映（不必重新等待）
  await page.getByRole('button', { name: '隱藏圖層 2' }).click();
  await expect(page.getByRole('img', { name: '圖層 2' })).toBeHidden();
  errors.assertNone();
});

test('AI 圖像工作室：點成果預覽的圖放大預覽（react-photo-view）— 放大縮小、左右切換作品牆的圖並同步成果預覽、Esc 關閉；鍵盤可用「放大檢視」按鈕開啟', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  for (const p of ['第一張', '第二張']) {
    await page.getByLabel('提示詞').fill(p);
    await page.getByRole('button', { name: /^生成/ }).click();
    await expect(page.getByTestId('is-history').getByText(/排隊中|生成中/)).toHaveCount(0, { timeout: 15_000 });
  }
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(2);
  await page.getByTestId('is-history').getByRole('button').first().click(); // 最新一張
  await page.getByTestId('is-canvas-image').click();
  const viewer = page.locator('.PhotoView-Portal');
  await expect(viewer).toBeVisible();
  await expect(viewer.locator('.PhotoView-Slider__Counter')).toHaveText('1 / 2');
  await expect(viewer.getByTestId('is-preview-caption').first()).toContainText('Muse Image 2.0');
  const tools = viewer.getByRole('toolbar', { name: '圖片預覽工具' });
  await expect(tools.getByRole('button', { name: '縮小' })).toBeDisabled();
  await tools.getByRole('button', { name: '放大' }).click();
  await expect(tools.getByTestId('is-preview-scale')).toHaveText('150%');
  await tools.getByRole('button', { name: '符合畫面' }).click();
  await expect(tools.getByTestId('is-preview-scale')).toHaveText('100%');
  // 左右切換：同步成果預覽選取的圖
  await page.keyboard.press('ArrowRight');
  await expect(viewer.locator('.PhotoView-Slider__Counter')).toHaveText('2 / 2');
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await tab(page, '資訊');
  await expect(page.getByTestId('is-prompt')).toContainText('第一張');
  await tab(page, '編輯');
  // 鍵盤：「放大檢視」按鈕
  await page.getByRole('button', { name: '放大檢視這張圖' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.PhotoView-Portal .PhotoView-Slider__Counter')).toHaveText('2 / 2');
  await page.keyboard.press('Escape');
  await expect(page.locator('.PhotoView-Portal')).toHaveCount(0);
  errors.assertNone();
});

test('AI 圖像工作室：成果預覽「資訊／編輯」分頁 — 預設編輯（操作按鈕與圖層）、資訊（提示詞與詳細資訊）；標題與分頁固定在上方；圖層列只留眼睛與更多', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('分頁測試');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  const tabs = page.getByRole('group', { name: '面板內容' });
  // 分頁在圖片上方
  const tb = await tabs.boundingBox(); const fb = await page.getByTestId('is-canvas-frame').boundingBox();
  expect(tb.y + tb.height).toBeLessThanOrEqual(fb.y);
  // 預設「編輯」：延伸、去背、圖層、下載在這裡
  await expect(tabs.getByRole('button', { name: '編輯' })).toHaveAttribute('aria-pressed', 'true');
  for (const n of ['延伸', '去背', '圖層', '下載']) await expect(page.getByRole('button', { name: n, exact: true })).toBeVisible();
  await expect(page.getByText('按「圖層」把這張圖拆成背景與各元素')).toBeVisible();
  await expect(page.getByTestId('is-prompt')).toHaveCount(0);
  // 「資訊」：提示詞與詳細資訊，沒有操作按鈕
  await tabs.getByRole('button', { name: '資訊' }).click();
  await expect(page.getByTestId('is-prompt')).toContainText('分頁測試');
  await expect(page.getByTestId('is-props')).toBeVisible();
  await expect(page.getByRole('button', { name: '延伸', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '去背', exact: true })).toHaveCount(0);
  // 回到編輯 → 拆圖層
  await tabs.getByRole('button', { name: '編輯' }).click();
  await page.getByRole('button', { name: '圖層', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: '拆分圖層' });
  await dlg.getByLabel('拆成幾層').click(); await page.getByRole('option', { name: '3 層' }).click();
  await dlg.getByRole('button', { name: '開始拆分' }).click();
  await expect(page.getByTestId('is-layers').locator('img')).toHaveCount(3, { timeout: 10_000 });
  await expect(page.getByLabel('原圖像素')).toBeChecked();
  // 標題與分頁固定：面板捲到底後位置不變
  const panel = page.getByRole('region', { name: '成果預覽' });
  const head = page.getByTestId('is-detail-head');
  const before = await head.boundingBox();
  const scrolled = await panel.evaluate((e) => { e.scrollTop = e.scrollHeight; return e.scrollTop; });
  expect(scrolled).toBeGreaterThan(50);
  await expect.poll(async () => Math.round((await head.boundingBox()).y)).toBe(Math.round(before.y));
  await expect(tabs).toBeInViewport();
  // 每一列：拖拉把手＋眼睛＋更多，沒有其他圖示按鈕
  const row = page.getByTestId('is-layer-row').filter({ hasText: '圖層 2' });
  await expect(row.getByRole('button')).toHaveCount(3);
  await expect(page.getByRole('button', { name: '重新命名圖層 2' })).toHaveCount(0);
  await row.getByRole('button', { name: '更多操作：圖層 2', exact: true }).click();
  const menu = page.getByRole('menu', { name: '圖層 2 的更多操作' });
  await expect(menu.getByRole('menuitem')).toHaveText(['重新命名', '再次拆解', '下載']);
  const [dl] = await Promise.all([page.waitForEvent('download'), menu.getByRole('menuitem', { name: '下載' }).click()]);
  expect(dl.suggestedFilename()).toMatch(/\.png$/);
  await expect(menu).toBeHidden();
  await row.getByRole('button', { name: '隱藏圖層 2' }).click();
  await expect(row.getByRole('button', { name: '顯示圖層 2' })).toBeVisible();
  // 編輯顯示圖層疊合；資訊顯示原圖；切回編輯恢復疊合
  await expect(page.getByTestId('is-layer-stack')).toBeVisible();
  await tabs.getByRole('button', { name: '資訊' }).click();
  await expect(page.getByTestId('is-layer-stack')).toHaveCount(0);
  await expect(page.getByTestId('is-canvas-image')).toBeVisible();
  await tabs.getByRole('button', { name: '編輯' }).click();
  await expect(page.getByTestId('is-layer-stack')).toBeVisible();
  await expect(page.getByTestId('is-canvas-image')).toHaveCount(0);
  // 像素保真區塊：開關與外框左右內距一致
  const fx = await page.getByTestId('is-faithful').evaluate((e) => { const r = e.getBoundingClientRect(); const sw = e.querySelector('.MuiSwitch-root').getBoundingClientRect(); return sw.left - r.left; });
  expect(fx).toBeGreaterThanOrEqual(6);
});

test('AI 圖像工作室：記憶體控制 — 看過超過 6 張後，較早的圖釋放圖層與合成結果；再選回時自動重新載入圖層', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1366, height: 860 });
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  for (const p of ['狐狸', '小屋']) {
    await page.getByLabel('提示詞').fill(p);
    await page.getByLabel('生成數量').click(); await page.getByRole('option', { name: '4 張' }).click();
    await page.getByRole('button', { name: '生成 4 張' }).click();
    await expect(page.getByTestId('is-history').getByRole('button', { name: /完成/ })).toHaveCount(p === '狐狸' ? 4 : 8, { timeout: 20_000 });
  }
  const cards = page.getByTestId('is-history').getByRole('button', { name: /完成/ });
  await cards.last().click();
  await page.getByRole('button', { name: '圖層', exact: true }).click();
  await page.getByRole('dialog', { name: '拆分圖層' }).getByRole('button', { name: '開始拆分' }).click();
  await expect(page.getByTestId('is-layers').locator('img')).toHaveCount(4, { timeout: 10_000 });
  for (let i = 0; i < 7; i++) { await cards.nth(i).click(); await expect(page.getByTestId('is-canvas-frame')).toBeVisible(); }
  await cards.last().click(); // 已被釋放：重新載入圖層
  await expect(page.getByTestId('is-layers').locator('img')).toHaveCount(4, { timeout: 10_000 });
  await expect(page.getByTestId('is-layer-stack')).toBeVisible();
  errors.assertNone();
});
