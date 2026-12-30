// AI 圖像工作室・生成資源與成本控制（預覽模式：mockServer 依與 Edge Function 相同的規則檢查）
import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const DB_KEY = 'meeting-notes-preview-db-v6';
const usage = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).imageStudioUsage || [], DB_KEY);
const genUsage = async (page) => (await usage(page)).filter((u) => u.kind === 'generate' && !/layers|analyze/.test(u.model));
const YIJUN = { id: 'yijun', password: 'Demo1234' };
// 直接改預覽資料的資源設定（測試前置）；之後重新整理頁面
const setLimits = async (page, patch) => {
  await expect(page.getByRole('heading', { name: 'AI 圖像工作室' })).toBeVisible(); // 等登入完成（工作階段已寫入預覽資料）
  await page.evaluate(([k, p]) => {
  const db = JSON.parse(localStorage.getItem(k));
  const base = db.imageStudioLimits || {
    defaults: { count: 1, tier: 'draft', refs: 1 }, counts: [1, 2, 4], maxPerRequest: 4, maxRefs: 5, recommendRefs: 3, tiers: ['draft', 'standard', 'high', 'ultra'], retry: 1, warnRatio: 0.8,
    user: { dailyImages: 30, monthlyImages: 300, dailyUsd: 2, monthlyUsd: 20 }, org: { dailyImages: 300, monthlyImages: 3000, dailyUsd: 20, monthlyUsd: 200 },
    prices: { google: { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 }, flashLite: { input: 0.3, output: 2.5 }, recraft: { upscale: 0.004, remove_bg: 0.01 } },
  };
  db.imageStudioLimits = { ...base, ...p, user: { ...base.user, ...(p.user || {}) }, org: { ...base.org, ...(p.org || {}) } };
  localStorage.setItem(k, JSON.stringify(db));
  }, [DB_KEY, patch]);
};
const textMode = async (page, prompt, model = 'Nano Banana 3') => {
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('AI 模型').click(); await page.getByRole('option', { name: model }).click();
  await page.getByLabel('提示詞').fill(prompt);
};

test('預設 1 張、草稿 1K；生成前顯示張數、解析度與預估；「資源」收合面板顯示用量；連點只送出一次', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await textMode(page, '預設值測試');
  await expect(page.getByLabel('生成數量')).toHaveText('1 張');
  await expect(page.getByLabel('解析度')).toHaveText('草稿 1K');
  await page.getByLabel('生成數量').click();
  await expect(page.getByRole('option')).toHaveText(['1 張', '2 張', '4 張']);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('is-estimate')).toHaveText('1 張・草稿 1K・預估 US$0.034');
  // 進階資源設定預設收合
  await expect(page.getByRole('dialog', { name: '進階資源設定' })).toHaveCount(0);
  await page.getByRole('button', { name: '資源', exact: true }).click();
  const res = page.getByRole('dialog', { name: '進階資源設定' });
  await expect(res.getByTestId('is-quota')).toContainText('個人今日張數');
  await expect(res.getByTestId('is-quota')).not.toContainText('預算'); // 金額上限預設不設定
  await page.keyboard.press('Escape');
  // 連點三下：只建立一筆
  const btn = page.getByRole('button', { name: /^生成/ });
  await btn.click({ clickCount: 3, delay: 5 });
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(1, { timeout: 15_000 });
  await page.waitForTimeout(1500);
  expect((await genUsage(page)).length).toBe(1);
  errors.assertNone();
});

test('相同參數已有成果：提示直接使用（不呼叫生圖、不扣費）或重新生成；改參數就不提示', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await textMode(page, '同一組參數');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-history').getByRole('button')).toHaveCount(1, { timeout: 15_000 });
  await expect.poll(async () => (await genUsage(page)).length).toBe(1);
  // 再按一次：出現「已有相同設定的成果」
  await page.getByRole('button', { name: /^生成/ }).click();
  const dlg = page.getByRole('dialog', { name: '已有相同設定的成果' });
  await expect(dlg.getByTestId('is-similar').getByRole('img')).toHaveCount(1);
  await dlg.getByRole('button', { name: '使用既有圖片' }).click();
  await expect(page.getByText('已使用既有圖片（未重新生成、未扣費）')).toBeVisible();
  await expect(page.getByRole('region', { name: '成果預覽' })).toBeVisible();
  expect((await genUsage(page)).length).toBe(1);
  // 重新生成：照常送出
  await page.getByRole('button', { name: /^生成/ }).click();
  await dlg.getByRole('button', { name: '重新生成' }).click();
  await expect.poll(async () => (await genUsage(page)).length).toBe(2);
  // 改解析度：參數不同，不提示
  await page.getByLabel('解析度').click(); await page.getByRole('option', { name: '標準 2K' }).click();
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect.poll(async () => (await genUsage(page)).length).toBe(3);
  await expect(dlg).toHaveCount(0);
  errors.assertNone();
});

test('預算：達 80% 提醒、達 100% 停止生成並提示；伺服器同樣擋下（並行送出不超額）', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await setLimits(page, { user: { dailyUsd: 0.12 } }); // 每張 0.0336：第 3 張達 84%、第 4 張會超過
  await page.reload();
  await textMode(page, '預算一');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect.poll(async () => (await genUsage(page)).length).toBe(1);
  await page.getByLabel('提示詞').fill('預算二');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect.poll(async () => (await genUsage(page)).length).toBe(2);
  await expect(page.getByTestId('is-budget')).toHaveCount(0); // 56%：未達提醒
  await page.getByLabel('提示詞').fill('預算三');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-budget')).toHaveText('個人今日預算已使用 84%', { timeout: 10_000 });
  await expect(page.getByText('已使用預算或張數上限的 80% 以上')).toBeVisible();
  // 第 4 張超過上限：伺服器擋下（429），不建立紀錄
  await page.getByLabel('提示詞').fill('預算四');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByText(/已達個人今日預算上限（US\$0\.12）/).first()).toBeVisible({ timeout: 10_000 });
  expect((await genUsage(page)).length).toBe(3);
  // 用完：按鈕停用並提示
  await setLimits(page, { user: { dailyUsd: 0.1008 } });
  await page.reload();
  await textMode(page, '預算五');
  await expect(page.getByTestId('is-budget')).toHaveText('已達個人今日預算上限，已停止新增付費工作');
  await expect(page.getByRole('button', { name: /^生成/ })).toBeDisabled();
  errors.assertNone();
});

test('並行：一次送出 4 張（4 個請求同時送出）只會用到剩下的額度', async ({ page }) => {
  await login(page, 'image-studio');
  await setLimits(page, { user: { dailyImages: 2 } });
  await page.reload();
  await textMode(page, '並行測試');
  await page.getByLabel('生成數量').click(); await page.getByRole('option', { name: '4 張' }).click();
  await page.getByRole('button', { name: '生成 4 張' }).click();
  await expect(page.getByText(/已達個人今日生成張數上限（2 張）/).first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(2000);
  expect((await genUsage(page)).length).toBe(2);
});

test('解析度：管理員關閉的等級不顯示；不會自動提高解析度', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await setLimits(page, { tiers: ['draft', 'standard'] });
  await page.reload();
  await textMode(page, '解析度');
  await page.getByLabel('解析度').click();
  await expect(page.getByRole('option')).toHaveText(['草稿 1K', '標準 2K']);
  await page.keyboard.press('Escape');
  await page.getByLabel('AI 模型').click(); await page.getByRole('option', { name: 'Kling Image 4.0' }).click();
  await expect(page.getByLabel('解析度')).toHaveText('標準 2K'); // Kling 沒有草稿：用最低開放等級
  await page.getByLabel('解析度').click();
  await expect(page.getByRole('option')).toHaveText(['標準 2K']);
  await page.keyboard.press('Escape');
  errors.assertNone();
});

test('放大（Recraft）：編輯分頁按「放大」另存一張放大結果（不重新生成），記入使用紀錄；API 異常時提示且不扣費', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await textMode(page, '放大測試');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByTestId('is-saved-actions')).toBeVisible({ timeout: 15_000 });
  const gen = (await genUsage(page)).length;
  await page.getByRole('button', { name: '放大', exact: true }).click();
  await expect(page.getByText('已完成放大（保留原圖內容，未重新生成）')).toBeVisible();
  await expect(page.getByRole('region', { name: '成果預覽' })).toContainText('放大結果');
  const ups = (await usage(page)).filter((u) => u.kind === 'upscale');
  expect(ups.map((u) => [u.usd, u.costSource])).toEqual([[0.004, 'actual']]);
  expect((await genUsage(page)).length).toBe(gen); // 沒有重新生成
  // API 異常
  await page.evaluate(() => localStorage.setItem('mock.imageStudio.delays', JSON.stringify({ upscaleFail: 1 })));
  await page.getByRole('button', { name: '放大', exact: true }).click();
  await expect(page.getByText('Recraft 服務忙碌中，請稍後再試')).toBeVisible();
  expect((await usage(page)).filter((u) => u.kind === 'upscale').length).toBe(1);
  errors.assertNone();
});

test('API 異常：生圖失敗時顯示原因、紀錄為失敗且金額 0、不占預算', async ({ page }) => {
  await login(page, 'image-studio');
  await page.evaluate(() => localStorage.setItem('mock.imageStudio.delays', JSON.stringify({ googleFail: 1 })));
  await textMode(page, '失敗測試');
  await page.getByRole('button', { name: /^生成/ }).click();
  await expect(page.getByText('Gemini 錯誤（測試）').first()).toBeVisible({ timeout: 10_000 });
  const rows = await genUsage(page);
  expect(rows.map((u) => [u.status, u.usd])).toEqual([['failed', 0]]);
  await page.getByRole('button', { name: '資源', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '進階資源設定' }).getByTestId('is-quota')).toContainText('0／30 張');
});

test('參考圖：完全相同的圖不重複加入；超過建議張數提示可能增加費用；角色預設只帶 1 張', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  // 用畫布產生不同顏色的 PNG（400×400）
  const file = async (name, hue) => ({ name, mimeType: 'image/png', buffer: Buffer.from(await page.evaluate((h) => { const c = document.createElement('canvas'); c.width = 400; c.height = 400; const g = c.getContext('2d'); g.fillStyle = `hsl(${h},60%,60%)`; g.fillRect(0, 0, 400, 400); return c.toDataURL('image/png').split(',')[1]; }, hue), 'base64') });
  await expect(page.getByRole('heading', { name: 'AI 圖像工作室' })).toBeVisible();
  const input = page.locator('input[type=file][multiple]');
  await input.setInputFiles([await file('a.png', 10)]);
  await expect(page.getByRole('group', { name: /角色參考圖/ }).getByRole('img', { name: '角色參考圖' })).toHaveCount(1);
  await input.setInputFiles([await file('a-copy.png', 10)]);
  await expect(page.getByText('這張圖已經加入，不重複傳送')).toBeVisible();
  await expect(page.getByRole('group', { name: /角色參考圖/ }).getByRole('img', { name: '角色參考圖' })).toHaveCount(1);
  await input.setInputFiles([await file('b.png', 120), await file('c.png', 240), await file('d.png', 300)]);
  await expect(page.getByTestId('is-ref-advice')).toHaveText('參考圖 4 張，超過建議的 3 張，可能增加費用', { timeout: 10_000 });
  errors.assertNone();
});

test('資源設定：非系統管理者看不到「資源設定」', async ({ page }) => {
  await login(page, 'image-studio', YIJUN);
  await expect(page.getByRole('heading', { name: 'AI 圖像工作室' })).toBeVisible();
  await expect(page.getByRole('button', { name: '資源', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '資源設定' })).toHaveCount(0);
  await page.getByRole('button', { name: '資源', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '進階資源設定' }).getByRole('button', { name: '管理設定' })).toHaveCount(0);
});

test('資源設定：系統管理者修改後立即套用（可選張數、預設解析度）；不合法的值伺服器拒絕', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '資源設定' }).click();
  const dlg = page.getByRole('dialog', { name: '資源設定' });
  await dlg.getByLabel('可選張數（逗號分隔）').fill('1, 2');
  await dlg.getByLabel('單次張數上限').fill('2');
  await dlg.getByLabel('預設解析度').click(); await page.getByRole('option', { name: '標準' }).click();
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已儲存資源設定')).toBeVisible();
  await textMode(page, '設定套用');
  await expect(page.getByLabel('解析度')).toHaveText('標準 2K');
  await page.getByLabel('生成數量').click();
  await expect(page.getByRole('option')).toHaveText(['1 張', '2 張']);
  await page.keyboard.press('Escape');
  // 驗證失敗：提醒門檻超出範圍
  await page.getByRole('button', { name: '資源設定' }).click();
  await dlg.getByLabel('提醒門檻（%）').fill('120');
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(dlg.getByRole('alert')).toContainText('提醒門檻需為 0.5–0.99');
  errors.assertNone();
});

test('資源設定彈窗：不設定單價與預算金額；手機版四周留間距（與其他彈窗相同）、底部按鈕滿寬均分', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '資源設定' }).click();
  const dlg = page.getByRole('dialog', { name: '資源設定' });
  await expect(dlg).toBeVisible();
  await expect(dlg).not.toContainText('單價');
  await expect(dlg).not.toContainText('預算');
  await expect(dlg.getByLabel('每日張數').first()).toBeVisible();
  const box = await dlg.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(12);
  expect(box.y).toBeGreaterThanOrEqual(12);
  expect(390 - (box.x + box.width)).toBeGreaterThanOrEqual(12);
  const [cancel, save] = [await dlg.getByRole('button', { name: '取消' }).boundingBox(), await dlg.getByRole('button', { name: '儲存' }).boundingBox()];
  expect(Math.abs(cancel.width - save.width)).toBeLessThanOrEqual(1);
  expect(cancel.width + save.width).toBeGreaterThan(box.width - 60); // 兩顆按鈕合計接近滿寬（扣掉左右內距與間隔）
  // 儲存後金額上限為不限制、單價保留原值
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已儲存資源設定')).toBeVisible();
  const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).imageStudioLimits, DB_KEY);
  expect([saved.user.dailyUsd, saved.org.monthlyUsd, saved.prices.google['1K']]).toEqual([null, null, 0.0336]);
});

test('其他彈窗（刪除確認）：手機版按鈕滿寬均分', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'image-studio');
  await page.getByRole('button', { name: '文字生圖' }).click();
  await page.getByLabel('提示詞').fill('刪除確認');
  await page.getByRole('button', { name: /^生成/ }).click();
  await page.getByTestId('is-history').getByRole('button').first().click({ timeout: 15_000 });
  await page.getByRole('button', { name: '刪除這張圖' }).click();
  const dlg = page.getByRole('dialog', { name: '刪除這張圖？' });
  const [a, b] = [await dlg.getByRole('button', { name: '取消' }).boundingBox(), await dlg.getByRole('button', { name: '刪除' }).boundingBox()];
  expect(Math.abs(a.width - b.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(1); // 同一列
});
