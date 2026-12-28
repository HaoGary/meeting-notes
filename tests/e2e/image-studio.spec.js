import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

// AI 圖像工作室（預覽模式：不連線 Higgsfield，回傳示範圖）
const png1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('AI 圖像工作室：選單進入；文字生圖顯示預估費用、生成 2 張並顯示於畫布與紀錄；延伸設計需先上傳參考圖', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'meetings');
  await page.locator('[aria-label="主選單"]').getByText('AI 圖像工作室').click();
  await expect(page).toHaveURL(/#image-studio$/);
  await expect(page.getByRole('heading', { name: 'AI 圖像工作室' })).toBeVisible();
  // 角色延伸：沒有參考圖不能生成
  await expect(page.getByTestId('is-estimate')).toHaveText('請先上傳角色參考圖');
  await expect(page.getByRole('button', { name: /^生成/ })).toBeDisabled();
  // 上傳參考圖後可預估
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'fox.png', mimeType: 'image/png', buffer: png1 });
  await expect(page.getByRole('img', { name: '角色參考圖' })).toHaveCount(1);
  await expect(page.getByTestId('is-estimate')).toContainText('預估 US$0.010');
  // 文字生圖
  await page.getByRole('button', { name: '文字生圖' }).click();
  await expect(page.getByTestId('is-estimate')).toHaveText('請輸入提示詞');
  await page.getByLabel('提示詞').fill('一隻戴綠色圍巾的橘色狐狸');
  await page.getByLabel('生成數量').click(); await page.getByRole('option', { name: '2 張' }).click();
  await expect(page.getByTestId('is-estimate')).toContainText('× 2 = US$0.020');
  await page.getByRole('button', { name: '生成 2 張' }).click();
  await expect(page.getByTestId('is-canvas-image')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(2);
  await expect(page.getByTestId('is-props')).toContainText('文字生圖');
  await expect(page.getByRole('button', { name: '延伸設計' })).toBeVisible(); // 模式名稱
  await expect(page.getByRole('button', { name: '圖層', exact: true })).toBeDisabled();
  // 用此圖延伸：加入角色參考圖並切到角色延伸
  await page.getByRole('button', { name: '延伸', exact: true }).click();
  await expect(page.getByRole('img', { name: '角色參考圖' })).toHaveCount(2);
  errors.assertNone();
});

test('AI 圖像工作室：沒有權限管理權限的帳號看不到選單、直接開網址顯示無權限', async ({ page }) => {
  await login(page, 'image-studio', { id: 'yijun', password: 'Demo1234' });
  await expect(page.locator('[aria-label="主選單"]').getByText('AI 圖像工作室')).toHaveCount(0);
  await expect(page.getByText('AI 圖像工作室目前僅開放系統管理者測試。')).toBeVisible();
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
  await expect(page.getByRole('option')).toHaveText(['1K', '1.5K', '2K']);
  await page.getByRole('option', { name: '2K' }).click();
  await expect(page.getByTestId('is-estimate')).toContainText('US$0.108');
  // 切到 Muse：不支援 1.5K／2K 以外的值時改用預設；Muse 支援 2K，保留
  await page.getByLabel('AI 模型').click(); await page.getByRole('option', { name: 'Muse Image 2.0' }).click();
  await expect(page.getByLabel('解析度')).toHaveText('2K');
  await expect(page.getByTestId('is-estimate')).toContainText('US$0.010');
  // Grok：多一個「品質」
  await page.getByLabel('AI 模型').click(); await page.getByRole('option', { name: 'Grok Imagine 2.0' }).click();
  await expect(page.getByLabel('品質')).toHaveText('標準');
  await page.getByLabel('圖片比例').click();
  await expect(page.getByRole('option', { name: '2:1' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('is-estimate')).toContainText('US$0.040');
  errors.assertNone();
});

test('AI 圖像工作室：去背（生成結果與上傳的圖片皆可）、與原圖對照、下載透明 PNG', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await expect(page.getByRole('button', { name: '去背', exact: true })).toBeDisabled(); // 還沒有圖片
  // 上傳外部圖片到畫布 → 去背
  await page.locator('input[type=file]:not([multiple])').last().setInputFiles('tests/fixtures/logo.png');
  await expect(page.getByTestId('is-canvas-image')).toBeVisible();
  await expect(page.getByTestId('is-props')).toContainText('使用者上傳');
  await page.getByRole('button', { name: '去背', exact: true }).click();
  await expect(page.getByTestId('is-compare')).toBeVisible();
  await expect(page.getByTestId('is-compare').getByRole('img', { name: '原圖' })).toBeVisible();
  await expect(page.getByTestId('is-compare').getByRole('img', { name: '去背' })).toBeVisible();
  await expect(page.getByTestId('is-props')).toContainText('去背結果（透明 PNG）');
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(2);
  await expect(page.getByRole('button', { name: '去背', exact: true })).toBeDisabled(); // 去背結果不能再去背
  await page.getByRole('button', { name: '去背結果', exact: true }).click();
  await expect(page.getByRole('img', { name: '去背結果' })).toBeVisible();
  await expect(page.getByRole('link', { name: '下載' })).toHaveAttribute('download', /^cutout-\d{14}\.png$/);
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
  // 文字生圖：Kling 解析度 2K／4K／8K、數量最多 10 張
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('海邊咖啡店的四格分鏡');
  await page.getByLabel('解析度').click();
  await expect(page.getByRole('option')).toHaveText(['2K', '4K', '8K']);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('is-estimate')).toContainText('預估 US$0.063');
  await page.getByLabel('生成數量').click();
  await expect(page.getByRole('option')).toHaveCount(10);
  await page.getByRole('option', { name: '4 張' }).click();
  await expect(page.getByTestId('is-estimate')).toContainText('預估 US$0.252（系列 4 張，一次生成）');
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
  await page.getByLabel('生成數量').click(); await page.getByRole('option', { name: '3 張' }).click();
  await expect(page.getByTestId('is-estimate')).toContainText('US$0.189');
  await page.getByRole('button', { name: '生成 3 張' }).click();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(3, { timeout: 15_000 });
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
  await expect(hf).toContainText('0.189');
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
  await expect(page.getByRole('option')).toHaveText(['1K', '2K', '4K']);
  await page.getByRole('option', { name: '2K' }).click();
  await page.getByLabel('背景').click(); await page.getByRole('option', { name: '透明', exact: true }).click();
  await expect(page.getByLabel('思考程度')).toHaveText('標準');
  await expect(page.getByTestId('is-estimate')).toContainText('預估 US$0.050');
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
  await expect(row).toContainText('0.10');
  errors.assertNone();
});

test('AI 圖像工作室：查詢進度很慢時不重複查詢，系列圖不會重複出現', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.evaluate(() => localStorage.setItem('mock.imageStudio.delays', JSON.stringify({ status: 4000 })));
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('AI 模型').click(); await page.getByRole('option', { name: 'Kling Image 4.0' }).click();
  await page.getByLabel('提示詞').fill('四格分鏡');
  await page.getByLabel('生成數量').click(); await page.getByRole('option', { name: '3 張' }).click();
  await page.getByRole('button', { name: '生成 3 張' }).click();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(3, { timeout: 20_000 });
  await page.waitForTimeout(9000); // 讓重疊的查詢都回來
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(3);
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
  await expect(page.getByTestId('is-estimate')).toContainText('US$0.063');
  await page.waitForTimeout(3000); // 4K 的舊回應回來
  await expect(page.getByTestId('is-estimate')).toContainText('US$0.063');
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
