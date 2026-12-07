// AI工具 › 競品分析（預覽模式）：建立專案、驗證、模擬擷取、AI 尚未啟用、示範結果、權限
import { test, expect } from '@playwright/test';
import { ADMIN, login, trackErrors } from './helpers';

const SHOT = process.env.SHOT_DIR;
const shot = async (page, name) => { if (SHOT) await page.screenshot({ path: `${SHOT}/${name}.png` }); };

test('選單與示範專案：各分析頁籤都有內容與依據', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'competitor');
  const nav = page.getByRole('navigation');
  await expect(page.getByText('AI工具', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: '競品分析' })).toBeVisible();
  await expect(page.getByText('預覽模式').first()).toBeVisible();
  await shot(page, 'd-list');
  await page.getByRole('button', { name: '示範：旅遊網站比較', exact: true }).click();
  await expect(page.getByText('示範資料').first()).toBeVisible();
  await expect(page.getByText('Competitor Comparison Agent')).toBeVisible();
  await shot(page, 'd-overview');
  for (const [tab, text] of [['分析結果', '1. 整體分析摘要'], ['功能流程詳細', '操作流程'], ['網站與截圖', '模擬截圖（預覽模式）'], ['報告', '5. 優先改善建議']]) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await expect(page.getByText(text).first()).toBeVisible();
    await shot(page, `d-${tab.replace(/\W+/g, '') || tab}`);
  }
  await expect(page.getByRole('tab', { name: 'Design System' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: /UI\/UX/ })).toHaveCount(0);
  // 分析結果：五段依序呈現；建議預設收合，點開才顯示問題／方案
  await page.getByRole('tab', { name: '分析結果', exact: true }).click();
  for (const t of ['1. 整體分析摘要', '2. 競品關鍵差異比較', '3. 各競品主要優勢與待改善項目', '4. 響應式、功能及流程重點發現', '5. 優先改善建議']) await expect(page.getByText(t)).toBeVisible();
  await expect(page.getByText('輪播縮為 240px')).toHaveCount(0);
  await page.getByText('行動版首屏加入行程搜尋').click();
  await expect(page.getByText(/輪播縮為 240px/)).toBeVisible();
  await shot(page, 'd-results');
  // 重點發現：點項目看說明，再點依據開啟截圖
  await page.getByText('輪播在行動版佔滿首屏').click();
  await page.getByRole('button', { name: /^查看依據截圖：.* Mobile$/ }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await shot(page, 'd-evidence');
  await page.getByRole('dialog').getByRole('button', { name: '關閉' }).click();
  // 網址記住頁籤
  await expect(page).toHaveURL(/#competitor-cp_demo~results$/);
  expect(nav).toBeTruthy();
  errors.assertNone();
});

test('建立專案：驗證、模擬擷取、失敗網站、AI 尚未啟用', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = trackErrors(page);
  await login(page, 'competitor');
  await page.getByRole('button', { name: '新增專案' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('button', { name: '下一步' }).click();
  await expect(dlg.getByText('請輸入專案名稱')).toBeVisible();
  await dlg.getByLabel('專案名稱').fill('E2E 競品測試');
  await dlg.getByRole('button', { name: '下一步' }).click();
  // 網址驗證：格式錯誤、重複網站、數量不足
  await dlg.getByLabel('第 1 個網址', { exact: true }).fill('not a url');
  await dlg.getByLabel('第 2 個網址', { exact: true }).fill('https://www.alpha-travel.example/');
  await dlg.getByRole('button', { name: '下一步' }).click();
  await expect(dlg.getByText('網址格式不正確', { exact: false })).toBeVisible();
  await expect(dlg.getByText('請輸入至少 3 個網站')).toBeVisible();
  await dlg.getByLabel('第 1 個網址', { exact: true }).fill('alpha-travel.example/about?utm_source=x');
  await dlg.getByLabel('第 3 個網址', { exact: true }).fill('https://blocked-tour.example');
  await dlg.getByRole('button', { name: '下一步' }).click();
  await expect(dlg.getByText('與第 1 個網址是同一個網站')).toBeVisible();
  await dlg.getByLabel('第 2 個網址', { exact: true }).fill('https://beta-trip.example');
  await dlg.getByRole('checkbox', { name: '我方網站' }).first().check();
  await shot(page, 'd-wizard-urls');
  await dlg.getByRole('button', { name: '下一步' }).click();
  await expect(dlg.getByLabel('預算上限')).toBeVisible(); // 系統管理員有「設定 AI 分析預算」權限
  await dlg.getByRole('combobox', { name: '頁數上限' }).click();
  await page.getByRole('option', { name: '10 頁' }).click();
  await expect(dlg.getByText('預估')).toBeVisible();
  await shot(page, 'd-wizard-scope');
  await dlg.getByRole('button', { name: '建立專案' }).click();
  await expect(page.getByText('已建立「E2E 競品測試」並開始擷取')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'E2E 競品測試' })).toBeVisible();
  await expect(page.getByText('擷取中').first()).toBeVisible();
  await shot(page, 'd-crawling');
  // 被防爬擋下的網站：標記無法擷取；整體為部分擷取失敗
  await expect(page.getByText('部分失敗', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('網站啟用防機器人驗證', { exact: false })).toBeVisible();
  await shot(page, 'd-crawled');
  // AI 尚未啟用：按鈕停用、結果頁籤不顯示假資料
  await expect(page.getByRole('button', { name: '啟動 AI 分析' })).toBeDisabled();
  await page.getByRole('tab', { name: '功能流程詳細', exact: true }).click();
  await expect(page.getByText('AI 分析尚未啟用').first()).toBeVisible();
  await expect(page.getByText('系統不會用模擬資料代替分析結果', { exact: false })).toBeVisible();
  // 頁面清單：網址正規化（去掉追蹤參數）
  await page.getByRole('tab', { name: '網站與截圖' }).click();
  await expect(page.getByText('alpha-travel.example').first()).toBeVisible();
  await shot(page, 'd-sites');
  // 重新擷取失敗頁面 → 仍被擋（不嘗試繞過）
  await page.getByRole('button', { name: '更多操作' }).click();
  await page.getByRole('menuitem', { name: /重新擷取失敗頁面/ }).click();
  await expect(page.getByText('已開始重新擷取失敗的頁面')).toBeVisible();
  await expect(page.getByText('部分失敗', { exact: true })).toBeVisible({ timeout: 20_000 });
  // 刪除
  await page.getByRole('button', { name: '更多操作' }).click();
  await page.getByRole('menuitem', { name: '刪除專案' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(page.getByText('已刪除「E2E 競品測試」')).toBeVisible();
  await expect(page.getByRole('heading', { name: '競品分析' })).toBeVisible();
  errors.assertNone();
});

test('沒有權限的成員看不到 AI工具', async ({ page }) => {
  await login(page, '', { id: 'daming', password: ADMIN.password });
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(page.getByText('競品分析')).toHaveCount(0);
  await page.goto('./#competitor');
  await expect(page.getByText('沒有存取權限')).toBeVisible();
});

test('手機版：列表與專案頁', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'competitor');
  await expect(page.getByRole('heading', { name: '競品分析' })).toBeVisible();
  await shot(page, 'm-list');
  await page.getByRole('button', { name: '示範：旅遊網站比較', exact: true }).click();
  await expect(page.getByText('AI Agent 執行狀態')).toBeVisible();
  await shot(page, 'm-overview');
  await page.goto('./#competitor-cp_demo~compare'); // 舊網址導向「分析結果」
  await expect(page.getByText('2. 競品關鍵差異比較')).toBeVisible();
  await shot(page, 'm-compare');
});

test('依據標籤：長網址只顯示簡短路徑', async () => {
  const { shortPath } = await import('../../src/features/competitor/constants.js');
  expect(shortPath('/Island')).toBe('/Island');
  expect(shortPath('/search?kwd=&edate=2026%2F09%2F11&regm=1')).toBe('/search?…');
  expect(shortPath('/webDM/Portal/webnote/index/anti-fraud/165.html')).toBe('/webDM/Portal/webnote/i…');
  expect(shortPath('/%E6%97%85%E9%81%8A')).toBe('/旅遊');
});

test('預算權限：沒有「設定 AI 分析預算」的角色看不到預算欄位', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page, 'permissions');
  // 只開「檢視」「建立與執行」給會議管理者，不開「設定 AI 分析預算」
  await page.getByRole('checkbox', { name: '會議管理者：檢視競品分析' }).check();
  await page.getByRole('checkbox', { name: '會議管理者：建立與執行競品分析' }).check();
  await expect(page.getByRole('checkbox', { name: '會議管理者：設定 AI 分析預算' })).not.toBeChecked();
  await page.getByRole('button', { name: '儲存變更' }).click();
  await expect(page.getByText(/項權限變更尚未儲存/)).toHaveCount(0);
  await page.getByRole('banner').getByText('Gary Chen').click();
  await page.getByRole('menuitem', { name: '登出' }).click();
  await login(page, 'competitor', { id: 'yijun', password: ADMIN.password });
  await page.getByRole('button', { name: '新增專案' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('專案名稱').fill('預算權限測試');
  await dlg.getByRole('button', { name: '下一步' }).click();
  await dlg.getByLabel('第 1 個網址', { exact: true }).fill('https://alpha-travel.example');
  await dlg.getByLabel('第 2 個網址', { exact: true }).fill('https://beta-trip.example');
  await dlg.getByLabel('第 3 個網址', { exact: true }).fill('https://gamma-tour.example');
  await dlg.getByRole('button', { name: '下一步' }).click();
  await expect(dlg.getByText('分析重點')).toBeVisible();
  await expect(dlg.getByLabel('預算上限')).toHaveCount(0);
});

test('操作流程圖：節點與連線、條件分支、點節點看詳細、橫向／縱向切換', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'competitor-cp_demo~function');
  const fig = page.getByRole('figure', { name: /預約行程流程圖/ });
  await expect(fig).toBeVisible();
  await expect(fig.locator('.react-flow__node')).toHaveCount(7);
  await expect(fig.locator('.react-flow__edge')).toHaveCount(8);
  await expect(fig.getByText('未登入')).toBeVisible();
  await expect(fig.getByText('返回修改')).toBeVisible();
  await fig.getByText('是否已登入').click();
  await expect(page.getByText('預約前需登入會員')).toBeVisible();
  await expect(page.getByText('下一步：分支「已登入」 → 填寫預約表單')).toBeVisible();
  await page.getByRole('button', { name: '縱向' }).first().click();
  await expect(page.getByRole('button', { name: '縱向' }).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(fig.locator('.react-flow__node')).toHaveCount(7);
  // 舊格式（只有步驟清單）也能畫成流程圖
  await page.getByRole('tab', { name: '示範旅行社 B' }).click();
  await expect(page.getByRole('figure', { name: /預約行程流程圖/ }).locator('.react-flow__node')).toHaveCount(5);
  errors.assertNone();
});

test('報告列印：網站分組、表格不超出頁寬', async ({ page }) => {
  const { chunkSites } = await import('../../src/features/competitor/constants.js');
  const len = (n) => chunkSites(Array.from({ length: n }, (_, i) => i)).map((g) => g.length);
  expect(len(3)).toEqual([3]); expect(len(4)).toEqual([2, 2]); expect(len(5)).toEqual([3, 2]); expect(len(1)).toEqual([1]);

  await login(page, 'competitor-cp_demo~report');
  await expect(page.locator('#ca-report')).toContainText('5. 優先改善建議');
  await page.emulateMedia({ media: 'print' });
  // 列印時只印報告；寬表格填滿頁寬，不會被裁切
  await expect(page.getByRole('button', { name: '列印' })).toBeHidden();
  await expect(page.getByText('歷史紀錄')).toBeHidden();
  const overflow = await page.locator('#ca-report table').evaluateAll((ts) => ts.filter((t) => t.offsetParent && t.scrollWidth > t.parentElement.clientWidth + 1).length);
  expect(overflow).toBe(0);
  const reportWidth = await page.locator('#ca-report').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
  expect(reportWidth).toBe(true);
});
