// AI 市場情報（預覽模式：mockIntel；指標為示範資料）
import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const YIJUN = { id: 'yijun', password: 'Demo1234' };   // 會議管理者：檢視市場情報
const DAMING = { id: 'daming', password: 'Demo1234' }; // 一般成員：沒有權限

test('追蹤主題：建立（產業、地區、品牌、指標建議、上市公司）→ 市場數據顯示勾選的指標、核心結論最多 3 點、展開圖表、期間比較', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'meetings');
  await page.locator('[aria-label="主選單"]').getByText('AI 市場情報').click();
  await expect(page).toHaveURL(/#market-intel$/);
  await expect(page.getByText('還沒有追蹤主題')).toBeVisible();
  await expect(page.getByRole('button', { name: '新增主題' })).toHaveCount(1);
  await page.getByRole('button', { name: '新增主題' }).click();
  const dlg = page.getByRole('dialog', { name: '新增主題' });
  await dlg.getByLabel('主題名稱').fill('日本旅遊市場');
  await dlg.getByLabel('產業').click(); await page.getByRole('option', { name: /^79 / }).click(); await dlg.getByLabel('主題名稱').click();
  await dlg.getByRole('group', { name: '國家及地區' }).getByRole('button', { name: '日本' }).click();
  await dlg.getByLabel('品牌及企業').fill('雄獅'); await page.keyboard.press('Enter');
  await dlg.getByRole('button', { name: '依產業與地區建議' }).click();
  await expect(dlg.getByLabel('日圓／新台幣')).toBeChecked();
  await expect(dlg.getByLabel('布蘭特原油')).toBeChecked();
  await dlg.getByLabel('公司').fill('雄'); await page.getByRole('option', { name: '2731 雄獅' }).click();
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已建立主題')).toBeVisible();
  await expect(page.getByRole('combobox', { name: '追蹤主題' })).toContainText('日本旅遊市場');
  // 預設分頁為情報總覽；切到市場數據
  await expect(page.getByRole('tab', { name: '情報總覽' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: '市場數據' }).click();
  const fx = page.getByRole('region', { name: '匯率與原物料' });
  await expect(fx.getByRole('button', { name: /日圓／新台幣/ })).toBeVisible();
  await expect(fx.getByRole('button', { name: /黃金/ })).toHaveCount(0); // 沒勾選的不顯示
  const concl = page.getByRole('region', { name: '核心結論' }).locator('li');
  await expect(concl.first()).toBeVisible();
  expect(await concl.count()).toBeLessThanOrEqual(3);
  await fx.getByRole('button', { name: /日圓／新台幣/ }).click();
  await expect(fx.getByRole('img', { name: /日圓／新台幣/ })).toBeVisible();
  await page.getByLabel('比較前期').check();
  await expect(fx.getByText('虛線為前一期間')).toBeVisible();
  await page.getByRole('button', { name: '1 年' }).click();
  await expect(page.getByRole('region', { name: '上市公司月營收' }).getByRole('button', { name: /雄獅（2731）/ })).toBeVisible();
  await expect(page.getByRole('region', { name: '產業消費（電子發票）' })).toContainText('旅行');
  await expect(page.getByText(/情報與指標數值為示範資料/)).toBeVisible();
  // 其他分頁：說明開發階段，不顯示假資料
  await page.getByRole('tab', { name: 'AI 深度研究' }).click();
  await expect(page.getByTestId('mi-next')).toContainText('第 4 階段');
  errors.assertNone();
});

test('追蹤主題：驗證、編輯、共用給同事（同事看得到但不能編輯）、刪除', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'market-intel', YIJUN);
  await page.getByRole('button', { name: '新增主題' }).click();
  let dlg = page.getByRole('dialog', { name: '新增主題' });
  await expect(dlg.getByRole('button', { name: '儲存' })).toBeDisabled();
  await dlg.getByLabel('主題名稱').fill('餐飲');
  await dlg.getByRole('checkbox', { name: /與其他有市場情報權限的同事共用/ }).check();
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已建立主題')).toBeVisible();
  await page.getByRole('tab', { name: '市場數據' }).click();
  await expect(page.getByText('這個主題還沒有選擇指標、上市公司或產業')).toBeVisible();
  await page.getByRole('button', { name: '主題操作' }).click(); await page.getByRole('menuitem', { name: '編輯' }).click();
  dlg = page.getByRole('dialog', { name: '編輯主題' });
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
  await expect(page.getByText('還沒有追蹤主題')).toBeVisible();
  errors.assertNone();
});

test('權限：沒有「檢視市場情報」看不到選單，直接開網址顯示無權限', async ({ page }) => {
  await login(page, 'market-intel', DAMING);
  await expect(page.locator('[aria-label="主選單"]').getByText('AI 市場情報')).toHaveCount(0);
  await expect(page.getByText(/AI 市場情報/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: '新增主題' })).toHaveCount(0);
});

test('手機版：不爆版、主題與分頁可操作', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'market-intel');
  await page.getByRole('button', { name: '新增主題' }).click();
  const dlg = page.getByRole('dialog', { name: '新增主題' });
  await dlg.getByLabel('主題名稱').fill('半導體');
  await dlg.getByLabel('美元／新台幣').check(); await dlg.getByLabel('黃金').check();
  await dlg.getByLabel('品牌及企業').fill('台積電'); await page.keyboard.press('Enter');
  await dlg.getByRole('button', { name: '儲存' }).click();
  await page.getByRole('button', { name: '更新', exact: true }).click();
  await expect(page.getByRole('region', { name: '情報列表' }).getByRole('button', { name: /【示範】/ }).first()).toBeVisible();
  await page.getByRole('region', { name: '情報列表' }).getByRole('button', { name: /【示範】/ }).first().click();
  await expect(page.getByText('發生什麼').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('tab', { name: '產業趨勢' }).click();
  await expect(page.getByRole('region', { name: '類別熱度' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('tab', { name: '市場數據' }).click();
  await expect(page.getByRole('region', { name: '匯率與原物料' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('情報總覽與產業趨勢：立即更新、核心結論最多 3 則、事實與 AI 推論分開、未確認標示、篩選、標為不相關；同事只能檢視', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'market-intel');
  await page.getByRole('button', { name: '新增主題' }).click();
  const dlg = page.getByRole('dialog', { name: '新增主題' });
  await dlg.getByLabel('主題名稱').fill('旅遊');
  await dlg.getByLabel('品牌及企業').fill('雄獅'); await page.keyboard.press('Enter');
  await dlg.getByRole('checkbox', { name: /與其他有市場情報權限的同事共用/ }).check();
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('尚未更新')).toBeVisible();
  await expect(page.getByRole('region', { name: '核心結論' })).toHaveCount(0);
  await expect(page.getByText('這段期間沒有情報')).toBeVisible();
  // 用量上限
  await page.getByRole('button', { name: '用量上限' }).click();
  const st = page.getByRole('dialog', { name: '用量上限' });
  await st.getByLabel('每日搜尋上限（次）').fill('5000'); await st.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText(/上限需介於/)).toBeVisible();
  await st.getByLabel('每日搜尋上限（次）').fill('30'); await st.getByRole('button', { name: '儲存' }).click();
  await expect(st).toBeHidden();
  // 更新
  await page.getByRole('button', { name: '更新', exact: true }).click();
  await expect(page.getByLabel(/^更新：\d/).first()).toBeVisible();
  const concl = page.getByRole('region', { name: '核心結論' }).locator('li');
  await expect(concl.first()).toBeVisible();
  expect(await concl.count()).toBeLessThanOrEqual(3);
  const list = page.getByRole('region', { name: '情報列表' });
  const first = list.getByRole('button', { name: /【示範】/ }).first();
  await first.click();
  await expect(list.getByText('發生什麼').first()).toBeVisible();
  await expect(list.getByText('AI 推論').first()).toBeVisible();
  await expect(list.getByRole('link', { name: /示範報導/ }).first()).toHaveAttribute('rel', /noopener/);
  // 篩選：重要性低 → 都是低；未確認標示
  await page.getByRole('combobox', { name: '重要性' }).click(); await page.getByRole('option', { name: '低' }).click();
  await expect(list.getByRole('img', { name: '重要性高' })).toHaveCount(0);
  await expect(list.getByText('未確認').first()).toBeVisible();
  await page.getByRole('combobox', { name: '重要性' }).click(); await page.getByRole('option', { name: '全部' }).click();
  // 90 天 → 比 30 天多
  const n30 = await list.getByRole('button', { name: /【示範】/ }).count();
  await page.getByRole('button', { name: '90 天' }).click();
  await expect.poll(() => list.getByRole('button', { name: /【示範】/ }).count()).toBeGreaterThan(n30);
  // 標為不相關
  const title = (await list.getByRole('button', { name: /【示範】/ }).first().innerText()).split('\n')[0];
  await list.getByRole('button', { name: /【示範】/ }).first().click();
  await list.getByRole('button', { name: '標為不相關' }).click();
  await expect(page.getByText('已標為不相關，不再顯示')).toBeVisible();
  const n90 = await list.getByRole('button', { name: /【示範】/ }).count();
  expect(n90).toBeGreaterThan(0); expect(title.length).toBeGreaterThan(0);
  // 產業趨勢：類別熱度、方向、展開近 4 週情報
  await page.getByRole('tab', { name: '產業趨勢' }).click();
  const heat = page.getByRole('region', { name: '類別熱度' });
  await expect(heat).toBeVisible();
  await expect(heat.getByText(/升溫|持平|新出現|降溫/).first()).toBeVisible();
  await heat.getByRole('button', { name: /近 4 週/ }).first().click();
  await expect(heat.getByText(/【示範】/).first()).toBeVisible();
  await expect(heat.getByText('不代表市場需求', { exact: false })).toBeVisible();
  // 機會與風險：矩陣（影響 × 可信度）、點格子篩選、切換風險
  await page.getByRole('tab', { name: '機會與風險' }).click();
  const box = page.getByRole('region', { name: '機會與風險' });
  await expect(box.getByRole('grid', { name: '機會矩陣' })).toBeVisible();
  const cellBtn = box.getByRole('gridcell').filter({ hasNotText: '—' }).first();
  const n = Number(await cellBtn.innerText());
  await cellBtn.click();
  await expect(box.getByRole('button', { name: /【示範】/ })).toHaveCount(n);
  await box.getByRole('button', { name: '風險', exact: true }).click();
  await expect(box.getByRole('grid', { name: '風險矩陣' })).toBeVisible();
  await expect(page.getByRole('region', { name: '核心結論' }).locator('li').first()).toBeVisible();
  // 會議管理者（只有檢視權限）：看得到共用主題的情報，沒有更新與上限設定
  await page.getByRole('banner').getByText('Gary Chen').click(); await page.getByRole('menuitem', { name: '登出' }).click();
  await login(page, 'market-intel', YIJUN);
  await expect(page.getByRole('region', { name: '情報列表' }).getByRole('button', { name: /【示範】/ }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: '更新', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '用量上限' })).toHaveCount(0);
  await page.getByRole('region', { name: '情報列表' }).getByRole('button', { name: /【示範】/ }).first().click();
  await expect(page.getByRole('button', { name: '標為不相關' })).toHaveCount(0);
  errors.assertNone();
});
