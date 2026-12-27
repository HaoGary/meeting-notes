// AI工具 › 競品分析（預覽模式）：建立專案、驗證、模擬擷取、AI 尚未啟用、示範結果、權限
import { test, expect } from '@playwright/test';
import { ADMIN, login, trackErrors } from './helpers';

const SHOT = process.env.SHOT_DIR;
const shot = async (page, name) => { if (SHOT) await page.screenshot({ path: `${SHOT}/${name}.png` }); };

test('選單與示範專案：各分析頁籤都有內容與依據', async ({ page }) => {
  await page.addInitScript(() => { window.__noDigest = true; }); // 舊版報告版面（沒有綜合報告）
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
  await expect(page.getByRole('tablist').first().getByRole('tab')).toHaveText(['總覽', '網站截圖', '分析結果', '市場數據', '威脅預警', '功能流程', '報告']);
  for (const [tab, text] of [['網站截圖', '模擬截圖（預覽模式）'], ['分析結果', '整體分析摘要'], ['功能流程', '建議流程'], ['報告', '2. 競品差異與改善機會']]) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await expect(page.getByText(text).first()).toBeVisible();
    await shot(page, `d-${tab.replace(/\W+/g, '') || tab}`);
  }
  // 方案 2：由安全互動取得的頁面標示來源
  await page.getByRole('tab', { name: '網站截圖', exact: true }).click();
  await expect(page.getByText('互動取得・更多').first()).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Design System' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: /UI\/UX/ })).toHaveCount(0);
  // 分析結果：摘要 → 競品差異與改善機會（競品比較、功能差異、改善建議整合為一章）
  await page.getByRole('tab', { name: '分析結果', exact: true }).click();
  // 畫面不編號：整體分析摘要 → 改善建議 → 功能差異｜SWOT，各自一張卡片；不再有「競品差異與改善機會」外框
  for (const t of ['整體分析摘要', '改善建議', '功能差異', 'SWOT']) await expect(page.locator('.ca-section-head').getByText(t, { exact: true })).toBeVisible();
  await expect(page.getByText('競品差異與改善機會')).toHaveCount(0);
  for (const t of ['競品比較', '3. 功能差異', '4. 優先改善建議']) await expect(page.getByText(t, { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('ca-key-numbers')).toHaveCount(0);
  await expect(page.getByTestId('ca-verdict-matrix')).toHaveCount(0);
  await expect(page.getByTestId('ca-priority-matrix')).toHaveCount(0);
  await expect(page.getByTestId('ca-tech')).toHaveCount(0); // 技術檢測區塊已移除
  // 決策優先：結論＋數量標籤＋優先行動前 3 項；畫面不再顯示大字指標（報告保留）
  await expect(page.getByTestId('ca-diff-kpis')).toHaveCount(0);
  await expect(page.getByTestId('ca-conclusion-counts')).toContainText('功能差異 3 項');
  const top = page.getByTestId('ca-top-actions').getByRole('listitem');
  await expect(top).toHaveCount(3);
  await expect(top.first()).toContainText('P0行動版首屏加入行程搜尋');
  await top.first().getByRole('button', { name: '看依據' }).click(); // 展開所屬主題與詳細依據
  await expect(page.locator('#ca-rec-o1')).toContainText('影響高・可信度高・成本低');
  await page.reload();
  await page.getByRole('tab', { name: '分析結果', exact: true }).click();
  await expect(page.getByTestId('ca-diff-insight')).toHaveCount(0);
  // 功能差異矩陣：預設只看差異；未觀察到不等於沒有；點列看各品牌狀態與依據
  const fg = page.getByTestId('ca-feature-gap');
  await expect(page.getByRole('tab', { name: /^僅看差異/ })).toHaveAttribute('aria-selected', 'true'); // 篩選在卡片標題列
  await expect(fg).not.toContainText('不代表網站沒有'); // 圖例與說明已移除
  const fr = fg.getByTestId('ca-diff-row').filter({ hasText: '即時客服／聊天' });
  await fr.click();
  const fd = fg.getByTestId('ca-diff-detail').first();
  await expect(fd).toBeVisible();
  await expect(fd).not.toContainText('示範旅行社 A'); // 未觀察到不顯示內容
  await expect(fd).not.toContainText(/未觀察到|部分/); // 不顯示狀態文字
  await expect(fg.getByLabel(/^示範旅行社 A.*：無$/).first()).toBeVisible(); // 功能只分有／無
  await expect(fg.getByRole('tab', { name: /^共同狀態/ })).toHaveCount(0);
  await expect(fg.getByText(/相關改善/)).toHaveCount(0); // 展開內容不附截圖與連結
  await expect(fg.getByRole('button', { name: /^查看依據截圖：/ })).toHaveCount(0);
  await expect(fg.getByLabel('示範旅行社 B：有').first()).toBeVisible(); // 圖示的狀態給螢幕閱讀器
  // 體驗面向：網站分析不再產生與顯示（Worker 0.43.2；示範資料有舊資料也不顯示）
  await expect(page.getByTestId('ca-diff-topics')).toHaveCount(0);
  await expect(page.getByText('體驗面向', { exact: true })).toHaveCount(0);
  // 整合改善建議：依主題分組，預設只顯示主題、說明、優先級；展開看每一項（保留原優先級、成本、來源）
  const themes = page.getByTestId('ca-theme');
  await expect(themes.first()).toContainText('P0強化搜尋與篩選');
  await expect(page.getByText('輪播縮小，搜尋框置於首屏')).toHaveCount(0);
  await themes.first().getByRole('button').first().click();
  await expect(page.locator('#ca-rec-o1')).toContainText('做法：輪播縮小，搜尋框置於首屏'); // 卡片先顯示現況／做法／成效指標
  await page.locator('#ca-rec-o1').getByRole('button', { name: '詳細依據' }).click();
  await expect(page.getByText('輪播縮小，搜尋框置於首屏')).toBeVisible();
  await expect(page.getByText('影響高・可信度高・成本低')).toBeVisible();
  await expect(page.getByText('搜尋使用率、進入行程頁比例')).toBeVisible();
  // 畫面版只留重點：類型・嚴重程度・判斷依據併一行；不顯示判斷方法、發生位置、差距、商業影響、影響任務（報告仍完整）
  for (const t of ['已確認缺點・嚴重程度高', '影響手機使用者要先滑過輪播才找得到搜尋']) await expect(page.locator('#ca-rec-o1')).toContainText(t);
  await expect(page.locator('#ca-rec-o1')).not.toContainText(/判斷方法|發生位置|商業影響|影響任務/);
  const order = themes.filter({ hasText: '改善訂購與表單體驗' });
  await order.getByRole('button').first().click();
  await page.locator('#ca-rec-o3').getByRole('button', { name: '詳細依據' }).click();
  await expect(page.locator('#ca-rec-o3')).toContainText('潛在缺點');
  await expect(page.locator('#ca-rec-o3')).toContainText('先確認我方是否已有「線上付款」（擷取頁面中未見）');
  await expect(page.getByText(/優先順序由系統依影響程度/)).toHaveCount(0);
  await page.getByRole('button', { name: /^放大截圖：競品做法/ }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '關閉' }).click();
  await expect(page.getByTestId('ca-unverified-row')).toHaveCount(0);
  await expect(page.getByText('送出後是否寄確認信無法確認')).toHaveCount(0);
  await expect(page.getByText(/未驗證|未擷取/)).toHaveCount(0);
  await expect(page.getByText(/本次未驗證/)).toHaveCount(0);
  await shot(page, 'd-results');
  await expect(page.getByText('各網站詳細分析')).toHaveCount(0); // 依需求移除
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
  await dlg.getByLabel('產品定位').fill('中高價位團體旅遊');
  await dlg.getByLabel('目標客群').fill('45 歲以上家庭客');
  await dlg.getByLabel('測試關鍵字').fill('日本');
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
  await page.getByRole('tab', { name: '功能流程', exact: true }).click();
  await expect(page.getByText('AI 分析尚未啟用').first()).toBeVisible();
  await expect(page.getByText('系統不會用模擬資料代替分析結果', { exact: false })).toBeVisible();
  // 頁面清單：網址正規化（去掉追蹤參數）
  await page.getByRole('tab', { name: '網站截圖' }).click();
  await expect(page.getByText('alpha-travel.example').first()).toBeVisible();
  await shot(page, 'd-sites');
  // 被擋的網站改用手動上傳補上頁面 → 總覽顯示「已補資料」（不用紅色）、手動頁數，覆蓋率也會列出這個網站
  await page.getByRole('tab', { name: 'blocked-tour.example' }).click();
  await page.getByRole('button', { name: '手動上傳', exact: true }).first().click();
  const bm = page.getByRole('dialog');
  await bm.getByLabel('頁面類型').click();
  await page.getByRole('option', { name: '搜尋' }).click();
  const png1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await bm.getByTestId('manual-file').setInputFiles({ name: 'search.png', mimeType: 'image/png', buffer: png1 });
  await bm.getByRole('checkbox', { name: /截圖不含個人資料/ }).check();
  await bm.getByRole('button', { name: '上傳' }).click();
  await expect(page.getByText('已上傳 1 張截圖到「blocked-tour.example」')).toBeVisible();
  await page.getByRole('tab', { name: '總覽' }).click();
  const card = page.getByTestId(/^site-card-/).filter({ hasText: 'blocked-tour.example' });
  await expect(card).toContainText('已補資料');
  await expect(card).not.toContainText('無法擷取');
  await expect(card).toContainText('手動');
  await expect(page.getByTestId(/^coverage-/).filter({ hasText: 'blocked-tour.example' })).toContainText('找到商品或內容（手動 1 張）');
  await shot(page, 'd-supplemented');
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
  await expect(page.getByText('整體分析摘要', { exact: true })).toBeVisible();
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
  await dlg.getByRole('checkbox', { name: '我方網站' }).first().check();
  await dlg.getByRole('button', { name: '下一步' }).click();
  await expect(dlg.getByText('分析重點')).toBeVisible();
  await expect(dlg.getByLabel('預算上限')).toHaveCount(0);
});

test('功能流程：跨競品整合的建議功能（依使用情境分組）與建議流程；標示競品觀察／AI 規劃建議；節點可看參考截圖', async ({ page }) => {
  await page.addInitScript(() => { window.__noDigest = true; }); // 舊版報告版面（沒有綜合報告）
  const errors = trackErrors(page);
  await login(page, 'competitor-cp_demo~function');
  // 不再依網站切換
  await expect(page.getByRole('tab', { name: '示範旅行社 B' })).toHaveCount(0);
  await expect(page.getByText('規劃摘要')).toBeVisible();
  await expect(page.getByText(/整合 \d+ 個網站的做法/)).toHaveCount(0);
  // 整合原則標題結尾不顯示句號（避免「。：」）
  await expect(page.locator('li b', { hasText: '搜尋入口固定在首屏' })).toHaveText('搜尋入口固定在首屏');
  // 功能依使用情境分組，標示等級與來源
  for (const g of ['找到行程', '了解行程', '預訂與付款', '售後與客服']) await expect(page.getByText(g, { exact: true })).toBeVisible();
  const f1 = page.getByTestId('ca-flowplan-feature').filter({ hasText: '首屏目的地搜尋' });
  await expect(f1).toContainText('必要'); await expect(f1).toContainText('競品觀察');
  await expect(page.getByTestId('ca-flowplan-feature').filter({ hasText: '訪客結帳' })).toContainText('AI 規劃建議');
  // 建議功能以表格呈現，不列參考、整合、依據
  await expect(page.getByTestId('ca-flowplan-table').locator('thead th')).toHaveText(['功能', '說明', '等級', '來源']);
  await expect(page.getByTestId('ca-flowplan-table')).not.toContainText('參考：');
  await expect(page.getByTestId('ca-flowplan-table')).not.toContainText('整合：');
  await expect(f1.getByRole('button', { name: /查看依據/ })).toHaveCount(0);
  // 建議流程：起點、使用者操作、系統處理、條件判斷、分支、返回、替代、異常
  const fig = page.getByRole('figure', { name: /搜尋到完成預訂流程圖/ });
  await expect(fig).toBeVisible();
  await expect(fig.locator('.react-flow__node')).toHaveCount(11);
  await expect(fig.locator('.react-flow__edge')).toHaveCount(13);
  for (const t of ['想先詢問', '失敗重試', '返回修改', '沒有']) await expect(fig.getByText(t, { exact: true })).toBeVisible();
  await expect(fig.getByText('AI 規劃建議').first()).toBeVisible();
  await expect(page.getByTestId('ca-flowplan-legend')).toContainText('異常處理');
  // 尚未選取節點時不顯示空白的詳細區塊
  await expect(page.getByTestId('ca-flow-detail')).toHaveCount(0);
  // 點競品觀察節點：看參考畫面；點 AI 規劃節點：標示 AI 規劃建議
  await fig.getByText('線上付款', { exact: true }).click();
  await expect(page.getByText('參考畫面（示範旅行社 B）')).toBeVisible();
  await expect(page.getByText('下一步：付款成功？')).toBeVisible();
  await fig.getByText('推薦相近日期').click();
  await expect(page.getByText('沒有結果時推薦前後一週或相近目的地')).toBeVisible();
  await page.getByRole('button', { name: '縱向' }).first().click();
  await expect(page.getByRole('button', { name: '縱向' }).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/未擷取|未驗證/)).toHaveCount(0);
  await shot(page, 'd-flowplan');
  // 報告也有「建議功能與流程」章節
  await page.getByRole('tab', { name: '報告', exact: true }).click();
  await expect(page.getByTestId('ca-report-flowplan')).toContainText('3. 建議功能與流程');
  await expect(page.getByTestId('ca-report-flowplan')).toContainText('首屏目的地搜尋');
  errors.assertNone();
});

test('報告列印：網站分組、表格不超出頁寬', async ({ page }) => {
  await page.addInitScript(() => { window.__noDigest = true; }); // 舊版報告版面（沒有綜合報告）
  const { chunkSites } = await import('../../src/features/competitor/constants.js');
  const len = (n) => chunkSites(Array.from({ length: n }, (_, i) => i)).map((g) => g.length);
  expect(len(3)).toEqual([3]); expect(len(4)).toEqual([2, 2]); expect(len(5)).toEqual([3, 2]); expect(len(1)).toEqual([1]);

  await login(page, 'competitor-cp_demo~report');
  await expect(page.locator('#ca-report')).toContainText('2. 競品差異與改善機會');
  // 文件式排版：H1／H2／H3 標題層級；報告內不使用卡片外框（沒有巢狀卡片）
  const rep = page.locator('#ca-report');
  await expect(rep.locator('h1')).toHaveText('示範：旅遊網站比較');
  await expect(rep.locator('h2')).toHaveText(['1. 整體分析摘要', '2. 競品差異與改善機會', '3. 建議功能與流程', '4. 品牌與產品定位', '5. 市場數據與產品機會']);
  await expect(rep.locator('h3')).toHaveText(['規劃摘要', '建議功能', '建議流程']);
  await expect(rep.locator('.MuiPaper-outlined')).toHaveCount(0);
  // 體驗面向不再顯示（Worker 0.43.2）
  await expect(rep.getByText('首屏搜尋入口', { exact: true })).toHaveCount(0);
  await expect(page.getByText('B 首屏即可搜尋；我方行動版搜尋落在第二屏。')).toHaveCount(0);
  await expect(page.getByText('各站最具代表性的項目')).toHaveCount(0);
  // 表格（參考 Claude）：桌機完整顯示；較窄時只有表格區左右滑動，頁面不被撐寬
  for (const w of [1440, 900, 390]) {
    await page.setViewportSize({ width: w, height: 900 });
    const r = await page.evaluate(() => { const a = document.querySelector('#ca-report'); const right = a.getBoundingClientRect().right - parseFloat(getComputedStyle(a).paddingRight) + 1;
      const boxes = [...a.querySelectorAll('.MuiTableContainer-root')].filter((t) => t.offsetParent);
      return { page: document.documentElement.scrollWidth - window.innerWidth, outside: boxes.filter((t) => t.getBoundingClientRect().right > right).length,
        tables: [...a.querySelectorAll('table')].filter((t) => t.offsetParent).length, scrolls: boxes.filter((t) => t.scrollWidth > t.clientWidth + 1).length };
    });
    expect(r.page, `寬度 ${w} 頁面被撐寬`).toBeLessThanOrEqual(0);
    expect(r.outside, `寬度 ${w} 表格區超出內容寬度`).toBe(0);
    if (w === 390) {
      // 手機：與分析結果相同的窄表格（灰表頭、格線），不需要左右滑動
      await expect(rep.getByTestId('ca-feature-gap')).toBeVisible();
      await expect(rep.getByTestId('ca-diff-kpis')).toHaveCount(0); // 報告也不顯示數量指標
      await expect(rep.getByTestId('ca-themes')).toBeVisible();
      expect(r.scrolls, '手機不需要左右滑動').toBe(0);
    } else expect(r.tables, `寬度 ${w} 也用表格呈現`).toBeGreaterThanOrEqual(2);
    if (w === 1440) expect(r.scrolls, '桌機不需要左右滑動').toBe(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole('button', { name: /PDF/ })).toHaveCount(0); // 已移除匯出／下載 PDF
  // 歷史紀錄：列印旁的按鈕開啟彈窗，頁面下方不再顯示；點選後關閉彈窗
  await expect(page.getByTestId('ca-history')).toHaveCount(0);
  await page.getByRole('button', { name: '歷史紀錄' }).click();
  const hd = page.getByRole('dialog', { name: '歷史紀錄' });
  await expect(hd.getByRole('row', { name: /第 1 次/ })).toBeVisible();
  await hd.getByRole('row', { name: /第 1 次/ }).click();
  await expect(hd).toBeHidden();
  await page.emulateMedia({ media: 'print' });
  // 列印時只印報告；寬表格填滿頁寬，不會被裁切
  await expect(page.getByRole('button', { name: '列印' })).toBeHidden();
  await expect(page.getByText('歷史紀錄')).toBeHidden();
  const overflow = await page.locator('#ca-report table').evaluateAll((ts) => ts.filter((t) => t.offsetParent && t.scrollWidth > t.parentElement.clientWidth + 1).length);
  expect(overflow).toBe(0);
  const reportWidth = await page.locator('#ca-report').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
  expect(reportWidth).toBe(true);
});

test('P0：我方網站必填、市場研究模式、關鍵頁面與覆蓋率檢查', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = trackErrors(page);
  await login(page, 'competitor');
  await page.getByRole('button', { name: '新增專案' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('專案名稱').fill('P0 覆蓋率測試');
  await dlg.getByRole('button', { name: '下一步' }).click();
  // 比較我方模式（預設）：沒選我方不能下一步
  await expect(dlg.getByRole('radio', { name: /比較我方與競品/ })).toHaveAttribute('aria-checked', 'true');
  await dlg.getByLabel('第 1 個網址', { exact: true }).fill('https://alpha-travel.example');
  await dlg.getByLabel('第 2 個網址', { exact: true }).fill('https://beta-trip.example');
  await dlg.getByLabel('第 3 個網址', { exact: true }).fill('https://gamma-tour.example');
  await dlg.getByRole('button', { name: '下一步' }).click();
  await expect(dlg.getByText('請選擇一個我方網站，或改用市場研究模式')).toBeVisible();
  // 關鍵頁面：不同網域會提示錯誤
  await dlg.getByRole('button', { name: '第 2 個網站的關鍵頁面' }).click();
  await dlg.getByLabel('第 2 個網站的關鍵頁面網址').fill('https://other.example/tour/1');
  await dlg.getByRole('checkbox', { name: '我方網站' }).first().check();
  await dlg.getByRole('button', { name: '下一步' }).click();
  await expect(dlg.getByText(/必須是同一個網站/)).toBeVisible();
  await dlg.getByLabel('第 2 個網站的關鍵頁面網址').fill('beta-trip.example/tours/kyoto-5d');
  await dlg.getByRole('button', { name: '下一步' }).click();
  // 分析範圍：任務預設三項；深度 1 層 → 擷取不到詳情頁
  await expect(dlg.getByRole('checkbox', { name: '分析任務：查看詳情' })).toBeChecked();
  await expect(dlg.getByRole('checkbox', { name: '分析任務：會員' })).not.toBeChecked();
  await dlg.getByRole('combobox', { name: '探索深度' }).click();
  await page.getByRole('option', { name: '1 層' }).click();
  await dlg.getByRole('combobox', { name: '頁數上限' }).click();
  await page.getByRole('option', { name: '10 頁' }).click();
  await dlg.getByRole('button', { name: '建立專案' }).click();
  await expect(page.getByRole('heading', { name: 'P0 覆蓋率測試' })).toBeVisible();
  await expect(page.getByText('擷取完成').or(page.getByText('部分失敗', { exact: true })).first()).toBeVisible({ timeout: 40_000 });
  // 覆蓋率：beta 有關鍵頁面（詳情 ✓），alpha 沒有詳情頁
  const cov = page.getByText('頁面覆蓋率');
  await expect(cov).toBeVisible();
  await expect(page.getByText('查看詳情：缺少詳情頁').first()).toBeVisible();
  await expect(page.getByText(/查看詳情（1 頁）/)).toBeVisible();
  await expect(page.getByText(/關鍵頁面：\/tours\/kyoto-5d/)).toBeVisible();
  // 補上關鍵頁面：只擷取這幾頁
  await page.getByRole('button', { name: '關鍵頁面', exact: true }).first().click();
  const kd = page.getByRole('dialog');
  await kd.getByLabel('關鍵頁面網址').fill('https://alpha-travel.example/tours/osaka');
  await kd.getByRole('button', { name: '開始擷取' }).click();
  await expect(page.getByText(/已開始擷取「alpha-travel.example」的關鍵頁面/)).toBeVisible();
  await expect(page.getByTestId(/coverage-/).first()).toContainText('查看詳情（1 頁）', { timeout: 20_000 });
  // 頁面清單標示「關鍵頁面」
  await page.getByRole('tab', { name: '網站截圖' }).click();
  await expect(page.getByText('關鍵頁面', { exact: true }).first()).toBeVisible();
  // P1-M 手動上傳截圖：從覆蓋率進入，格式、個資確認檢查；上傳後覆蓋率顯示「手動 n 張」
  await page.getByRole('tab', { name: '總覽' }).click();
  const gamma = page.getByTestId(/coverage-/).filter({ hasText: 'gamma-tour.example' });
  await gamma.getByRole('button', { name: '手動上傳', exact: true }).click();
  const md = page.getByRole('dialog');
  await expect(md.getByText('手動上傳截圖：gamma-tour.example')).toBeVisible();
  await md.getByLabel('頁面類型').click();
  await page.getByRole('option', { name: '內容／商品頁' }).click();
  await md.getByTestId('manual-file').setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
  await expect(md.getByText('「note.txt」格式不支援，只能上傳 PNG、JPG、WebP')).toBeVisible();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await md.getByTestId('manual-file').setInputFiles({ name: 'detail.png', mimeType: 'image/png', buffer: png });
  await md.getByLabel('說明（選填）').fill('行程詳情（需登入）');
  await md.getByRole('button', { name: '上傳' }).click();
  await expect(md.getByText('請確認截圖不含個人資料')).toBeVisible();
  await md.getByRole('checkbox', { name: /截圖不含個人資料/ }).check();
  await md.getByRole('button', { name: '上傳' }).click();
  await expect(page.getByText('已上傳 1 張截圖到「gamma-tour.example」')).toBeVisible();
  // 分析範圍可補上或修改專案說明（AI 分析時作為重點）
  await page.getByRole('button', { name: '更多操作' }).click();
  await page.getByRole('menuitem', { name: '分析範圍' }).click();
  const sd = page.getByRole('dialog');
  await sd.getByLabel('說明（選填）').fill('重點看預訂流程與付款');
  await sd.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已更新分析範圍')).toBeVisible();
  await expect(page.getByText('重點看預訂流程與付款').first()).toBeVisible();
  await expect(gamma).toContainText('查看詳情（手動 1 張）');
  // 頁面清單：標示「手動上傳」，可刪除
  await page.getByRole('tab', { name: '網站截圖' }).click();
  await page.getByRole('tab', { name: 'gamma-tour.example' }).click();
  await page.getByRole('button', { name: /行程詳情（需登入）/ }).click();
  await expect(page.getByText('沒有原始網址')).toBeVisible();
  await page.getByRole('button', { name: '刪除', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(page.getByText('已刪除手動截圖')).toBeVisible();
  await expect(page.getByRole('button', { name: /行程詳情（需登入）/ })).toHaveCount(0);
  errors.assertNone();
});

test('P0：市場研究模式不需要我方網站，示範專案總覽顯示分析模式與任務', async ({ page }) => {
  await login(page, 'competitor');
  await page.getByRole('button', { name: '新增專案' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('專案名稱').fill('P0 市場研究');
  await dlg.getByRole('button', { name: '下一步' }).click();
  await dlg.getByRole('radio', { name: /市場研究/ }).click();
  await expect(dlg.getByRole('checkbox', { name: '我方網站' })).toHaveCount(0);
  for (const [i, u] of ['https://a-tour.example', 'https://b-tour.example', 'https://c-tour.example'].entries()) await dlg.getByLabel(`第 ${i + 1} 個網址`, { exact: true }).fill(u);
  await dlg.getByRole('button', { name: '下一步' }).click();
  await expect(dlg.getByRole('checkbox', { name: '分析任務：找到商品或內容' })).toBeVisible();
  await dlg.getByRole('checkbox', { name: '建立後立即開始擷取' }).uncheck();
  await dlg.getByRole('button', { name: '建立專案' }).click();
  await expect(page.getByRole('heading', { name: 'P0 市場研究' })).toBeVisible();
  await expect(page.getByText('市場研究（不比較我方）')).toBeVisible();
  // 示範專案（有我方）：總覽的分析範圍顯示模式與任務
  await page.goto('./#competitor-cp_demo~overview');
  await expect(page.getByText('比較我方與競品')).toBeVisible();
  await expect(page.getByText('找到商品或內容、查看詳情、轉換')).toBeVisible();
});

test('截圖分析：建立（需求＋比較對象）、上傳截圖、每個對象都有截圖才可分析', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  await login(page, 'competitor');
  await page.getByRole('button', { name: '新增專案' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('專案名稱').fill('報名流程比較');
  await dlg.getByRole('button', { name: '下一步' }).click();
  await dlg.getByRole('radio', { name: /截圖分析/ }).click();
  await expect(dlg.getByText('比較對象與需求')).toBeVisible();
  await dlg.getByRole('button', { name: '下一步' }).click();
  await expect(dlg.getByText('請描述分析需求')).toBeVisible();
  await dlg.getByLabel('分析需求').fill('這兩張是同一個報名功能的兩種流程圖，比較哪一種步驟比較少。');
  await dlg.getByLabel('第 1 個比較對象名稱').fill('方案 A');
  await dlg.getByLabel('第 2 個比較對象名稱').fill('方案 a');
  await dlg.getByRole('button', { name: '下一步' }).click();
  await expect(dlg.getByText('名稱重複')).toBeVisible();
  await dlg.getByLabel('第 2 個比較對象名稱').fill('方案 B');
  await dlg.getByRole('checkbox', { name: '我方' }).first().check();
  await dlg.getByRole('button', { name: '下一步' }).click();
  await expect(dlg.getByText(/上傳截圖：建立後在「截圖」分頁上傳/)).toBeVisible();
  await dlg.getByRole('button', { name: '建立專案' }).click();
  await expect(page.getByRole('heading', { name: '報名流程比較' })).toBeVisible();
  // 總覽：需求、比較對象；沒有擷取相關分頁與按鈕
  await expect(page.getByText('這兩張是同一個報名功能的兩種流程圖')).toBeVisible();
  await expect(page.getByRole('tab', { name: '截圖' })).toBeVisible();
  await expect(page.getByRole('tab', { name: '功能流程' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: '威脅預警' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '分析', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '更多操作' }).click();
  await expect(page.getByRole('menuitem', { name: '全部重新擷取' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // 上傳：方案 A 兩張（步驟）、方案 B 一張
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const upload = async (target, files) => {
    await page.getByTestId(/^shots-/).filter({ hasText: target }).getByRole('button', { name: '上傳截圖' }).click();
    const md = page.getByRole('dialog');
    await expect(md.getByText(`上傳截圖：${target}`)).toBeVisible();
    await expect(md.getByText(/最多 6 張（已有/)).toBeVisible();
    await md.getByTestId('manual-file').setInputFiles(files.map((name) => ({ name, mimeType: 'image/png', buffer: png })));
    await md.getByRole('checkbox', { name: /截圖不含個人資料/ }).check();
    await md.getByRole('button', { name: '上傳' }).click();
    await expect(page.getByText(new RegExp(`已上傳 ${files.length} 張截圖到「${target}」`))).toBeVisible();
  };
  await upload('方案 A', ['a1.png', 'a2.png']);
  await expect(page.getByText('請先為「方案 B」上傳截圖')).toBeVisible();
  await upload('方案 B', ['b1.png']);
  await expect(page.getByTestId(/^shots-/).filter({ hasText: '方案 A' })).toContainText('2 張');
  await expect(page.getByText('截圖分析・2 個比較對象・3 張截圖')).toBeVisible();
  // 預覽模式：AI 未啟用，按鈕停用（有說明）
  await expect(page.getByRole('button', { name: '分析', exact: true })).toBeDisabled();
  // 截圖分頁：依對象列出，標示步驟
  await page.getByRole('tab', { name: '截圖' }).click();
  await expect(page.getByText('手動上傳截圖（步驟 2）')).toBeVisible();
  errors.assertNone();
});

test.describe('手機版（390px）', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test('分析結果、總覽不需要左右滑動（卡片呈現）；報告頁面不被撐寬', async ({ page }) => {
    const errors = trackErrors(page);
    await login(page, 'competitor-cp_demo~results');
    await expect(page.getByTestId('ca-verdict-matrix')).toHaveCount(0);
    await expect(page.getByTestId('ca-feature-gap')).toBeVisible();
    await expect(page.getByTestId('ca-themes')).toBeVisible();
    await expect(page.getByTestId('ca-feature-gap').getByTestId('ca-diff-row').filter({ hasText: '線上付款' })).toBeVisible();
    // 建議：點主題、再點「詳細依據」展開
    await page.getByTestId('ca-theme').first().getByRole('button').first().click();
    await page.locator('#ca-rec-o1').getByRole('button', { name: '詳細依據' }).click();
    await expect(page.getByText('搜尋使用率、進入行程頁比例')).toBeVisible();
    const overflow = () => page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const wide = [...document.querySelectorAll('main *')].filter((e) => e.scrollWidth > e.clientWidth + 4 && ['auto', 'scroll'].includes(getComputedStyle(e).overflowX));
      return { page: document.documentElement.scrollWidth > vw, scrollers: wide.length };
    });
    expect(await overflow()).toEqual({ page: false, scrollers: 0 });
    for (const tab of ['報告', '總覽', '截圖', '流程', '市場', '威脅']) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      await page.waitForTimeout(500);
      // 報告：表格參考 Claude 的呈現，只有表格區可左右滑動，頁面本身不被撐寬
      if (tab === '報告') expect((await overflow()).page, tab).toBe(false);
      else expect(await overflow(), tab).toEqual({ page: false, scrollers: 0 });
    }
    await expect(page.getByTestId('ca-mobile-flow')).toHaveCount(0); // 功能流程分頁沒有總覽進度
    await page.getByRole('tab', { name: '總覽', exact: true }).click();
    await expect(page.getByTestId('ca-mobile-flow')).toContainText('已完成 5 個步驟');
    // 分析範圍：手機預設收合
    await expect(page.getByText('頁數上限')).toHaveCount(0);
    const scope = page.getByRole('button', { name: '分析範圍' });
    await expect(scope).toHaveAttribute('aria-expanded', 'false');
    await scope.click();
    await expect(scope).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText('頁數上限')).toBeVisible();
    // 其他區塊預設展開，點標題列可收合
    const agents = page.getByRole('button', { name: 'AI Agent 執行狀態' });
    await expect(page.getByText('Master Agent')).toBeVisible();
    await agents.click();
    await expect(page.getByText('Master Agent')).toHaveCount(0);
    await shot(page, 'm-overview-fold');
    errors.assertNone();
  });
});

test('依據已更新：分析後重新擷取使依據頁面不存在時，提示重新分析並標示依據', async ({ page }) => {
  await login(page, 'competitor');
  await page.getByRole('button', { name: '示範：旅遊網站比較', exact: true }).click();
  await page.getByRole('tab', { name: '分析結果', exact: true }).click();
  await expect(page.getByText('整體分析摘要', { exact: true })).toBeVisible();
  await expect(page.getByTestId('ca-stale-notice')).toHaveCount(0);
  // 模擬重新擷取：移除一個被依據引用的頁面
  const removed = await page.evaluate((key) => {
    const db = JSON.parse(localStorage.getItem(key));
    const json = JSON.stringify(db.competitor.results || []);
    const ids = [...json.matchAll(/"pageId":"([^"]+)"/g)].map((m) => m[1]).filter((id) => db.competitor.pages.some((p) => p.id === id));
    const id = ids[0];
    db.competitor.pages = db.competitor.pages.filter((p) => p.id !== id);
    localStorage.setItem(key, JSON.stringify(db));
    return id;
  }, 'meeting-notes-preview-db-v6');
  expect(removed).toBeTruthy();
  await page.reload();
  await page.getByRole('tab', { name: '分析結果', exact: true }).click();
  await expect(page.getByTestId('ca-stale-notice')).toContainText('請按「重新分析」');
  await expect(page.getByTestId('ca-stale-notice')).toContainText(/\d+ 個依據頁面中有 1 個已更新/);
  await shot(page, 'd-stale');
  // 全部依據頁面都被取代：提示改為「都已更新」，建議的依據縮圖標示「依據已更新」
  await page.evaluate((key) => {
    const db = JSON.parse(localStorage.getItem(key));
    const used = new Set([...JSON.stringify(db.competitor.results || []).matchAll(/"pageId":"([^"]+)"/g)].map((m) => m[1]));
    db.competitor.pages = db.competitor.pages.filter((p) => !used.has(p.id));
    localStorage.setItem(key, JSON.stringify(db));
  }, 'meeting-notes-preview-db-v6');
  await page.reload();
  await page.getByRole('tab', { name: '分析結果', exact: true }).click();
  await expect(page.getByTestId('ca-stale-notice')).toContainText('依據頁面都已更新');
  await page.getByTestId('ca-theme').first().getByRole('button').first().click();
  await page.locator('#ca-rec-o1').getByRole('button', { name: '詳細依據' }).click();
  await expect(page.getByText('依據已更新，請重新分析').first()).toBeVisible();
  await shot(page, 'd-stale-all');
});

test('報告列印 A4：列印時版面不重新排列（避免最後幾頁被截掉）、流程圖整張在畫布內不裁切', async ({ page }) => {
  await page.addInitScript(() => { window.__noDigest = true; }); // 舊版報告版面（沒有綜合報告）
  await page.setViewportSize({ width: 1000, height: 900 });
  await login(page, 'competitor-cp_demo~report');
  await expect(page.getByText('1. 整體分析摘要')).toBeVisible();
  await page.waitForTimeout(500);
  const tables = () => page.locator('#ca-report table').count();
  const before = await tables();
  await page.emulateMedia({ media: 'print' });
  await page.waitForTimeout(500);
  expect(await tables(), '列印時表格分組不變').toBe(before);
  // 流程圖：所有節點都在畫布範圍內
  const inside = await page.evaluate(() => [...document.querySelectorAll('#ca-report .ca-flow-canvas')].every((c) => {
    const b = c.getBoundingClientRect();
    return [...c.querySelectorAll('.react-flow__node')].every((n) => { const r = n.getBoundingClientRect(); return r.left >= b.left - 1 && r.right <= b.right + 1 && r.top >= b.top - 1 && r.bottom <= b.bottom + 1; });
  }));
  expect(inside, '流程圖節點超出畫布').toBe(true);
  await page.emulateMedia({ media: 'screen' });
  const pdf = await page.pdf({ preferCSSPageSize: true });
  expect(pdf.length).toBeGreaterThan(10000);
});

test('單站分析快取：AI Agent 執行狀態標示沿用（示範資料）', async ({ page }) => {
  await login(page, 'competitor-cp_demo~overview');
  const chip = page.getByTestId('ca-agent-cached');
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveText('沿用');
  await chip.hover();
  await expect(page.getByRole('tooltip')).toContainText('沿用快取（來源：示範專案第 1 次分析）');
});

test('產業（市場數據）：顯示稅籍登記辨識結果、確認產業後保存', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'competitor-cp_demo');
  const field = page.getByTestId('ca-industry');
  await expect(field).toContainText('旅行及相關服務業');
  await expect(field).toContainText('稅籍登記');
  await expect(field).toContainText('尚未確認');
  await field.getByRole('button', { name: '確認產業' }).click();
  const dlg = page.getByRole('dialog', { name: '確認產業' });
  await expect(dlg.getByRole('checkbox', { name: /旅行及相關服務業/ })).toBeChecked();
  await expect(dlg.getByText('已選 1／5')).toBeVisible();
  await shot(page, 'd-industry-dialog');
  // 搜尋並加選住宿業
  await dlg.getByLabel('搜尋產業').fill('住宿');
  await dlg.getByRole('checkbox', { name: /住宿業/ }).check();
  await dlg.getByRole('button', { name: '確認', exact: true }).click();
  await expect(dlg).toBeHidden();
  await expect(field).toContainText('旅行及相關服務業、住宿業');
  await expect(field).not.toContainText('尚未確認');
  await expect(field.getByRole('button', { name: '修改' })).toBeVisible();
  // 重新整理後仍保留
  await page.reload();
  await expect(page.getByTestId('ca-industry')).toContainText('旅行及相關服務業、住宿業');
  errors.assertNone();
});

test('市場數據：未確認產業時引導確認；確認後顯示概況、趨勢、淡旺季、縣市與來源（示範資料）', async ({ page }) => {
  await page.addInitScript(() => { window.__noDigest = true; }); // 舊版報告版面（沒有綜合報告）
  const errors = trackErrors(page);
  await login(page, 'competitor-cp_demo~market');
  await expect(page.getByText('尚未確認產業')).toBeVisible();
  await expect(page.getByText(/系統建議：旅行及相關服務業（稅籍登記）/)).toBeVisible();
  await page.getByRole('button', { name: '前往確認產業' }).click();
  await page.getByTestId('ca-industry').getByRole('button', { name: '確認產業' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '確認', exact: true }).click();
  await page.getByRole('tab', { name: '市場數據', exact: true }).click();
  const m = page.getByTestId('ca-market');
  // 總覽：AI 市場洞察卡（程式產生的一句結論＋市場機會＋競爭壓力）、指標、圖表卡片
  await expect(m.getByText('市場分析', { exact: true })).toBeVisible();
  for (const t of ['市場總覽', '消費需求', '客群分布', '競爭態勢']) await expect(m.getByRole('tab', { name: t })).toBeVisible();
  await expect(m.getByTestId('ca-market-lead')).toHaveText('產業發票金額比去年同期成長，新設業者也比前期增加。客服與售後是目前公開評論中較值得關注的問題。');
  await expect(m.getByTestId('ca-market-opportunity').first()).toContainText('旺季前導購');
  await expect(m.getByTestId('ca-market-brief').getByText('市場機會', { exact: true })).toHaveCount(1); // 多筆機會共用一個標題
  await expect(m.getByTestId('ca-market-pressure')).toContainText('新設業者數量較前期增加 23.3%');
  await expect(page.getByTestId('ca-insight-run')).toHaveCount(0); // 示範專案不能重新產生
  const kpi = m.getByTestId('ca-market-kpis');
  for (const t of ['發票金額年成長', '最新月份年成長', '營業中家數', '新設業者']) await expect(kpi.getByText(t, { exact: true })).toBeVisible();
  await expect(kpi).toContainText('296 家');
  await expect(kpi).toContainText('2025/12–2026/11・較前期 +23.3%'); // 新設業者的期間與發票不同，標出月份
  await expect(m.getByText('發票金額（元）')).toHaveCount(0); // 低估產業不顯示金額類指標
  await expect(m.getByText('2025/11–2026/10・電子發票口徑・示範資料')).toBeVisible();
  await expect(m.getByRole('img', { name: '每月電子發票金額與去年同月比較' })).toBeVisible();
  await expect(m.getByTestId('ca-market-trend')).toContainText('3 月、12 月為相對旺季');
  await expect(m.getByTestId('ca-market-pains')).toContainText('客服與售後');
  await expect(m.getByTestId('ca-market-pop')).toContainText('前 5 名・共 22 個縣市');
  // 總覽卡片與分頁同名，右上角可前往分頁；指標統一叫營業中家數
  for (const t of ['消費需求', '潛在客群分布', '新進業者與競爭趨勢']) await expect(m.getByText(t, { exact: true }).first()).toBeVisible();
  await expect(kpi.getByText('營業中家數', { exact: true })).toBeVisible();
  for (const t of ['看消費需求 →', '看客群分布 →', '看競爭態勢 →']) await expect(m.getByRole('button', { name: t })).toBeVisible();
  // 品牌口碑在總覽只留一行摘要，完整比較在競爭態勢
  await expect(m.getByTestId('ca-market-entrant-bars')).toContainText('品牌口碑：示範旅行社 A（我方） 消費者來源 11（負面 6）、示範旅行社 B 消費者來源 3・樣本不足');
  await expect(m.getByRole('img', { name: '新設業者：前 12 個月 240 家、近 12 個月 296 家' })).toBeVisible();
  await expect(page.getByTestId('ca-voc-sentiment')).toHaveCount(0);
  await expect(m.getByTestId('ca-market-entrant-bars')).toContainText('全部行業同期 +2.5%'); // 不重複競爭壓力那句；不把比值的比值寫成增幅倍數
  // 依據直接展開在市場機會下方（市場指標、剔除說明），不再重複一個 AI 市場洞察區塊
  await expect(page.getByTestId('ca-insight')).toHaveCount(0);
  await m.getByRole('button', { name: '查看依據' }).click();
  await expect(m.getByTestId('ca-market-opportunity').first()).toContainText('旺季月份（季節指數最高）');
  await expect(m.getByTestId('ca-market-opportunity').first()).toContainText('（競品：示範旅行社 B）');
  await expect(m.getByTestId('ca-market-brief-notes')).toContainText('已剔除 1 條含未經資料庫驗證數字的內容');
  await page.setViewportSize({ width: 390, height: 844 }); // 手機：市場指標標籤自動換行，不撐寬頁面
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByTestId('ca-insight')).toHaveCount(0);
  await expect(page.getByText('AI 市場洞察', { exact: true })).toHaveCount(1);
  // 淡旺季與縣市：由趨勢卡片的「詳細數據」展開
  await expect(m.getByRole('table', { name: '各月份電子發票金額' })).toHaveCount(0);
  await m.getByTestId('ca-market-trend').getByRole('button', { name: '詳細數據' }).click();
  await expect(m.getByRole('table', { name: '各月份電子發票金額' }).getByRole('row')).toHaveCount(1 + 4 + 1);
  await expect(m.getByText(/旺季：3 月、12 月/)).toBeVisible();
  await expect(m.getByRole('table', { name: '各縣市電子發票金額' }).getByRole('row')).toHaveCount(7);
  await expect(m.getByTestId('ca-market-detail')).toContainText('多為總公司登記地，不代表客群所在地');
  // 資料來源與限制：低估警示、來源
  await m.getByRole('button', { name: '資料來源與限制' }).click();
  await expect(m.getByText(/旅行業多用代收轉付收據/)).toBeVisible();
  await expect(m.getByText('示範資料，非真實統計。')).toBeVisible();
  // 消費需求：市場口碑完整內容
  await m.getByRole('tab', { name: '消費需求' }).click();
  const voc = page.getByTestId('ca-voc');
  const sum = voc.getByTestId('ca-voc-summary');
  await expect(sum).toContainText('最受關注・負面最多客服與售後7 個消費者來源・5 個負面'); // 同一主題合併
  await expect(sum).not.toContainText('最多負面提及');
  await expect(sum).toContainText('建議改善方向資訊透明旅客希望團費包含項目能清楚比較');
  const rows = voc.getByTestId('ca-voc-theme');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toHaveText(/^客服與售後7$/);
  await voc.getByRole('tab', { name: '業界觀點' }).click();
  await expect(rows.nth(0)).toHaveText(/^資訊透明2$/);
  await voc.getByRole('tab', { name: '消費者關注' }).click();
  await rows.nth(0).click();
  const det = voc.getByTestId('ca-voc-detail');
  await expect(det.getByTestId('ca-voc-detail-stats')).toHaveText('消費者心得2其中負面 1業界觀點0其中負面 0'); // 由來源計算，與來源清單一致
  await expect(det).toContainText('消費者心得：示範旅行社 A（我方） 2');
  await expect(det).not.toContainText('報名後的客服回覆速度是最常被提到的不滿'); // 主題細節不重複 AI 文字
  await expect(voc).not.toContainText('點選主題查看細節');
  await expect(voc).not.toContainText('來源數是搜尋到的公開文章數');
  await det.getByRole('button', { name: '消費者心得（2）' }).click(); // 與消費者來源數一致；品牌宣傳、廣告不列
  const src = voc.getByTestId('ca-voc-sources');
  await expect(src.locator('> div').first()).toContainText('報名後客服回覆慢：「等了三天才有人回電」'); // 負面在前
  await expect(src).toContainText('消費者・2026/09/15'); // RFC 日期格式
  await expect(src).not.toContainText('官方客服 24 小時服務');
  await rows.nth(1).click(); // 資訊透明：只有業界觀點的負面
  await expect(voc.getByTestId('ca-voc-detail-stats')).toHaveText('消費者心得0其中負面 0業界觀點1其中負面 1');
  await expect(voc.getByTestId('ca-voc-detail')).toContainText('業界觀點：產業整體 1');
  const ai = voc.getByTestId('ca-voc-insights');
  await expect(ai).toContainText('AI 口碑洞察');
  await expect(m.getByRole('combobox', { name: '發票期間' })).toHaveCount(0); // 期間只在市場總覽
  await expect(ai).toContainText('報名後的客服回覆速度是最常被提到的不滿產業共通痛點・客服與售後');
  await expect(ai).toContainText('競品旺季價格被認為偏高競品服務差異・價格・單一來源');
  await expect(ai).not.toContainText('旅客希望團費包含項目能清楚比較'); // 已在建議改善方向
  // 客群分布：篩選、指標、排名（可切換排序）、規模 × 成長、年齡結構、重點；完整數據預設收合
  await m.getByRole('tab', { name: '客群分布' }).click();
  const pop = m.getByTestId('ca-market-population');
  await expect(pop.getByText('潛在客群分布', { exact: true })).toBeVisible();
  await expect(pop).toContainText('全部年齡・全國・戶籍人口 2026/11');
  await expect(pop.getByTestId('ca-pop-rank-row')).toHaveCount(10);
  await expect(pop.getByTestId('ca-pop-rank-row').first()).toContainText('新北市');
  await expect(pop.getByRole('tab', { name: '占縣市人口' })).toHaveCount(0); // 全部年齡占比都是 100%
  await expect(pop.getByRole('table', { name: '各縣市目標年齡層人口' })).toHaveCount(0);
  await pop.getByRole('combobox', { name: '目標年齡層' }).click(); await page.getByRole('option', { name: '60 歲以上' }).click();
  await expect(pop).toContainText('60 歲以上・全國');
  await expect(pop.getByTestId('ca-pop-kpis')).toContainText('占全國總人口');
  await pop.getByRole('tab', { name: '年增率' }).click();
  await expect(pop.getByTestId('ca-pop-rank-row').first()).toContainText('+');
  await pop.getByRole('button', { name: '展開全部 22 個縣市' }).click();
  await expect(pop.getByTestId('ca-pop-rank-row')).toHaveCount(22);
  // 點縣市：指標與年齡結構同步更新
  await pop.getByTestId('ca-pop-rank-row').filter({ hasText: '臺北市' }).click();
  await expect(pop).toContainText('年齡結構・臺北市');
  await expect(pop.getByTestId('ca-pop-kpis')).toContainText('占全國目標人口');
  await expect(pop.getByTestId('ca-pop-kpis')).toContainText('臺北市目標人口');
  await expect(pop.getByRole('img', { name: '年齡結構（男女人口）' })).toBeVisible();
  // 規模 × 成長：全國基準線；點擊縣市
  await pop.getByRole('button', { name: '規模 × 成長' }).click();
  await expect(pop.getByRole('img', { name: '各縣市目標人口與年增率' })).toBeVisible();
  await expect(pop.getByTestId('ca-pop-scatter')).toContainText('全國');
  await pop.getByRole('button', { name: /^新北市：目標人口/ }).dispatchEvent('click'); // SVG 點位
  await expect(pop).toContainText('年齡結構・新北市');
  await expect(pop.getByTestId('ca-pop-highlights')).toContainText('人口最多新北市');
  await expect(pop.getByTestId('ca-pop-highlights')).not.toContainText('連江縣'); // 未滿 10 萬不列
  // 自訂年齡
  await pop.getByRole('combobox', { name: '目標年齡層' }).click(); await page.getByRole('option', { name: '自訂年齡' }).click();
  await expect(pop).toContainText('40 歲以上・新北市');
  // 完整數據
  await pop.getByRole('button', { name: '完整數據（22 個縣市）' }).click();
  await expect(pop.getByRole('table', { name: '各縣市目標年齡層人口' }).getByRole('row')).toHaveCount(23);
  await expect(pop).toContainText('戶籍地人口，不一定是實際居住地，也不等於消費客群、購買意願或市場需求');
  // 競爭態勢：新進入者＋品牌口碑
  await m.getByRole('tab', { name: '競爭態勢' }).click();
  const ent = m.getByTestId('ca-market-entrants');
  await expect(ent.getByText('新進業者與競爭趨勢', { exact: true })).toBeVisible();
  await expect(ent).toContainText('2025/12–2026/11・近 12 個月');
  await expect(ent).toContainText('新設家數增加');
  const ek = ent.getByTestId('ca-entrant-kpis');
  await expect(ek).toContainText('新設業者296 家前期 240 家');
  await expect(ek).toContainText('新設家數年增率+23.3%較前期增加 56 家');
  await expect(ek).toContainText('相對全部行業1.20 倍明顯高於整體');
  await expect(ek).toContainText('新設占營業中家數6.8%營業中 4,338 家'); // 交叉：新設 ÷ 營業中家數
  await expect(ent.getByRole('img', { name: '每月新設家數：近 12 個月與前 12 個月同月比較' })).toBeVisible();
  await ent.getByRole('button', { name: '累計' }).click();
  await expect(ent.getByRole('img', { name: '累計新設家數：近 12 個月與前 12 個月' })).toBeVisible();
  await expect(ent.getByTestId('ca-entrant-cities')).toContainText('臺北市96 家32.4%');
  await expect(ent.getByTestId('ca-entrant-cities')).toContainText('其他縣市101 家34.1%'); // 296 − 前 3 名
  await expect(ent.getByTestId('ca-entrant-benchmark')).toContainText('（296 ÷ 240）÷（41,000 ÷ 40,000）');
  await expect(ent.getByTestId('ca-entrant-insight')).toHaveText('重點　新設家數較前期增加 23.3%（全部行業 +2.5%）；臺北市占 32.4%；新設約占營業中家數 6.8%；同期發票金額 +4.8%。');
  await expect(ent).toContainText('新設家數不等於實際競爭強度');
  await expect(page.getByTestId('ca-market-brands')).toContainText('品牌口碑比較');
  await expect(page.getByTestId('ca-voc-sentiment')).toContainText('消費者來源 11：負面 6・中立 2・正面 3');
  await expect(page.getByTestId('ca-voc-sentiment')).toContainText('消費者來源 3：負面 1・中立 0・正面 2・樣本不足');
  await expect(ent.getByTestId('ca-entrant-insight')).toContainText('重點');
  // 期間：全部（從資料最早月份開始）
  await m.getByRole('tab', { name: '市場總覽' }).click();
  await m.getByRole('combobox', { name: '發票期間' }).click(); await page.getByRole('option', { name: '全部' }).click();
  await expect(m.getByText(/^2023\/01–2026\/10・電子發票口徑/)).toBeVisible();
  await m.getByRole('combobox', { name: '發票期間' }).click(); await page.getByRole('option', { name: '近 36 個月' }).click();
  await expect(m.getByText(/^2023\/11–2026\/10・電子發票口徑/)).toBeVisible();
  // 報告：市場數據與產品機會章節
  await page.getByRole('tab', { name: '報告', exact: true }).click();
  await expect(page.getByTestId('ca-report-market')).toContainText('5. 市場數據與產品機會');
  await expect(page.getByTestId('ca-report-market')).not.toContainText('補上線上付款'); // 功能建議已整合到行動清單，市場章節不再列出
  errors.assertNone();
});

test('報告匯出到 Notion：複製（HTML＋Markdown）與下載 .md，章節與畫面一致', async ({ page, context }) => {
  await page.addInitScript(() => { window.__noDigest = true; }); // 舊版報告版面（沒有綜合報告）
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await login(page, 'competitor-cp_demo~report');
  await page.getByTestId('ca-export-notion').click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('ca-export-md').click();
  const file = await dl;
  // 檔名為「專案名稱-第 N 次分析.md」；測試環境的 headless Chromium 不保留中文檔名，只檢查內容
  const md = await (await import('node:fs/promises')).readFile(await file.path(), 'utf8');
  expect(md).not.toContain('體驗面向'); for (const t of ['# ', '## 1. 整體分析摘要', '## 2. 競品差異與改善機會', '### 功能差異', '### 整合改善建議', '## 3. 建議功能與流程']) expect(md).toContain(t);
  expect(md).not.toMatch(/\| 比較面向 \|/);
  // 複製：剪貼簿同時有 HTML（表格）與 Markdown
  await page.getByTestId('ca-export-notion').click();
  await page.getByTestId('ca-export-copy').click();
  await expect(page.getByText('已複製報告，可直接貼到 Notion 頁面')).toBeVisible();
  const clip = await page.evaluate(async () => { const [it] = await navigator.clipboard.read(); const html = await (await it.getType('text/html')).text(); const text = await (await it.getType('text/plain')).text(); return { html, text }; });
  expect(clip.html).toContain('<table>'); expect(clip.html).toContain('<h2>2. 競品差異與改善機會</h2>');
  expect(clip.text).toContain('## 1. 整體分析摘要');
});

test('報告頁：核心結論（跨分頁 3–5 項）＋各分頁重點（1–3 項），每項「粗體結論標題：簡短說明」；不加標籤線框；依據可追溯；匯出一致', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'competitor-cp_demo~report');
  const d = page.getByTestId('ca-digest');
  await expect(d.getByRole('heading', { level: 2 })).toHaveText(['核心結論', '各分頁重點']);
  await expect(page.getByTestId('ca-digest-props')).toContainText('示範旅行社 A（我方）、示範旅行社 B、示範旅行社 C');
  const items = page.getByTestId('ca-digest-findings').getByRole('listitem');
  await expect(items).toHaveCount(3);
  await expect(items.locator('b')).toHaveText(['競品陸續補上線上付款', '轉換卡在首屏搜尋與 14 欄表單', '旺季前是補齊轉換的時機']); // 結論標題粗體
  await expect(items.first()).toContainText('競品陸續補上線上付款：B 預約後可直接付款');
  await expect(items.first()).toContainText('（推論）');
  for (const t of ['風險', '差異', '機會']) await expect(d.getByText(t, { exact: true })).toHaveCount(0); // 不再顯示分類標籤
  // 各分頁重點：依分頁分組（小標題可前往），只列有內容的分頁
  const tabs = page.getByTestId('ca-digest-tabs');
  await expect(tabs.getByRole('heading', { level: 3 })).toHaveText(['分析結果', '市場數據', '品牌定位', '威脅預警', '功能流程']);
  const market = tabs.getByTestId('ca-digest-tab').nth(1);
  await expect(market.getByRole('listitem')).toHaveCount(3); // 口碑（V）屬於市場數據分頁
  await expect(market.getByRole('listitem').first()).toContainText('消費集中在 3 月與 12 月：季節指數最高的兩個月份分別為 1.68、1.63');
  await expect(page.getByText(/附錄/)).toHaveCount(0);
  // 依據：點截圖開啟放大檢視
  await expect(items.nth(1).getByTestId('ca-digest-sources')).toHaveText('示範旅行社 A（我方）截圖・截圖 2'); // 同站第 2 張只顯示編號
  await items.nth(1).getByRole('button', { name: '示範旅行社 A（我方）截圖 1' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  // 匯出：與畫面相同
  await page.getByTestId('ca-export-notion').click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('ca-export-md').click();
  const md = await (await import('node:fs/promises')).readFile(await (await dl).path(), 'utf8');
  for (const t of ['## 核心結論', '1. **競品陸續補上線上付款**：B 預約後可直接付款', '## 各分頁重點', '### 市場數據', '- **新設業者較前期增加 23.3%**：', '資料限制：C 的無障礙項目資料不足，未評分']) expect(md).toContain(t);
  await items.first().getByRole('button', { name: '威脅預警' }).click();
  await expect(page.getByRole('tab', { name: '威脅預警', selected: true })).toBeVisible();
  // 從各分頁重點前往品牌定位：開啟市場數據的品牌定位分頁
  await page.getByRole('tab', { name: '報告', exact: true }).click();
  await tabs.getByRole('button', { name: '品牌定位' }).click();
  await expect(page.getByTestId('ca-positioning')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  errors.assertNone();
});

test('載入失敗：分析結果與擷取頁面讀取失敗時顯示錯誤與「重新載入」，重試成功後顯示內容', async ({ page }) => {
  // 預覽模式的測試開關：接下來各 1 次讀取失敗
  await page.addInitScript(() => { window.__caFail = { results: 1, pages: 1 }; });
  await login(page, 'competitor-cp_demo~results');
  const err = page.getByTestId('ca-load-error-results');
  await expect(err).toContainText('無法載入分析結果');
  await expect(err).toContainText('模擬：伺服器暫時無法回應');
  await err.getByRole('button', { name: '重新載入' }).click();
  await expect(err).toHaveCount(0);
  await expect(page.getByText('整體分析摘要', { exact: true })).toBeVisible();
  // 網站截圖頁籤：頁面清單第一次讀取也失敗過，重試後顯示
  await page.getByRole('tab', { name: '網站截圖' }).click();
  const perr = page.getByTestId('ca-load-error-pages');
  await expect(perr).toContainText('無法載入擷取的頁面');
  await perr.getByRole('button', { name: '重新載入' }).click();
  await expect(perr).toHaveCount(0);
});

test('威脅預警：白話摘要＋等級數量、依分數排序的可展開事件卡片（競品動態／我方影響／建議行動／查證狀態、證據收合）；進階分析收合（矩陣、評分明細、五力、趨勢、評分方式）；示範專案不能重新分析', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'competitor-cp_demo~threats');
  await expect(page.getByTestId('ca-threat-headline')).toHaveText('最需要處理的是「競品陸續推出線上付款」（高風險・已確認），已對應行動 P1 加入線上付款。本期新增 2 項、升級 1 項。');
  await expect(page.getByTestId('ca-threat-stats')).toHaveText('高風險 1中風險 1觀察 1');
  await expect(page.getByTestId('ca-threat-run')).toHaveCount(0); // 示範專案
  // 風險排行：依分數排序，第一名預設展開，其餘收合
  const items = page.getByTestId('ca-threat-item');
  const rows = page.getByTestId('ca-threat-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('競品陸續推出線上付款新功能・↑ 本期升級（上期 12）高風險 25/25'); // 標題已有競品名稱，副標不重複
  await expect(rows.nth(2)).toContainText('示範旅行社 B 推機票買一送一價格策略・本期新增觀察 3/25'); // 低風險稱「觀察」
  await expect(rows.nth(0)).toHaveAttribute('aria-expanded', 'true');
  await expect(rows.nth(1)).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('ca-threat-body')).toHaveCount(1);
  const first = items.nth(0);
  await expect(first.getByTestId('ca-threat-what')).toContainText('競品動態事實示範旅行社 B、C 在預約流程加入線上付款');
  await expect(first.getByTestId('ca-threat-impact')).toContainText('我方影響推論想立即成交的顧客會選擇可直接付款的網站');
  await expect(first.getByTestId('ca-threat-own')).toHaveText('我方：未完整提供'); // 評分時比對功能檢核
  await expect(first.getByTestId('ca-threat-action')).toContainText('建議行動P1 加入線上付款前往行動清單 →已列入行動清單，不另外建議');
  await expect(first.getByTestId('ca-threat-verify')).toContainText('查證狀態已確認連續兩次以上分析都觀察到');
  // 主畫面不放評分細節與「目的」
  await expect(first.getByTestId('ca-threat-detail')).toHaveCount(0);
  await expect(page.getByTestId('ca-threat-matrix')).toHaveCount(0);
  // 證據收合
  await expect(first.getByTestId('ca-threat-timeline')).toHaveCount(0);
  await first.getByRole('button', { name: '看證據（2）' }).click();
  await expect(first.getByTestId('ca-threat-timeline')).toContainText('示範旅行社 B：未發現 → 有');
  await expect(first.locator('a[href*="tour-b.example"]')).toHaveCount(1);
  // 展開第三個：新聞事件、待確認、成效指標；開頭的「若確認」不顯示
  await rows.nth(2).click();
  const third = items.nth(2);
  await expect(third.getByTestId('ca-threat-what')).toContainText('2 則報導（2 家媒體）');
  await expect(third.getByTestId('ca-threat-action')).toContainText('搜尋結果加入「優惠中」標籤與篩選（行銷）成效指標：追蹤優惠標籤點擊與詢問數');
  await expect(third.getByTestId('ca-threat-verify')).toContainText('待確認示範旅行社 B 官網活動頁是否上線'); // 標籤已寫待確認，內容不重複「需確認」
  await expect(third).not.toContainText('目的');
  await expect(third.getByTestId('ca-threat-own')).toHaveCount(0); // 新聞事件沒有對應功能
  await third.getByRole('button', { name: '看證據（1）' }).click();
  await expect(third.getByRole('link', { name: '聯合新聞網' })).toHaveAttribute('href', 'https://udn.com/news/demo');
  await expect(third.getByRole('link', { name: '工商時報' })).toBeVisible();
  await rows.nth(1).click();
  await expect(items.nth(1).getByTestId('ca-threat-action')).toContainText('評估行程頁加入即時客服');
  await expect(items.nth(1)).not.toContainText('若確認');
  await rows.nth(0).click(); // 收合
  await expect(rows.nth(0)).toHaveAttribute('aria-expanded', 'false');
  // 進階分析：風險矩陣、評分明細（舊版規則字串改寫成說明）、五力、各期威脅數、評分方式
  await page.getByRole('button', { name: '進階分析' }).click();
  const matrix = page.getByTestId('ca-threat-matrix');
  await expect(matrix.getByTitle(/事件確定度 5 × 影響 5 = 25（高）/)).toContainText('1');
  await expect(matrix.getByTitle(/事件確定度 3 × 影響 3 = 9（中）/)).toContainText('2');
  const detail = page.getByTestId('ca-threat-detail');
  await expect(detail.nth(0)).toContainText('事件確定度5/5連續兩次分析都看到這項變化');
  await expect(detail.nth(0)).toContainText('影響程度5/5屬於產業重要功能；我方未完整提供；2 個競品都有；變化幅度大');
  await expect(detail.nth(0)).toContainText('五力：現有競爭者');
  await expect(detail.nth(1)).toContainText('事件確定度3/5只在最新一次分析觀察到，尚未確認');
  // 點矩陣圓點：展開該事件卡片（不重新呼叫 API）
  await matrix.getByRole('button', { name: /^1\. 競品陸續推出線上付款/ }).click();
  await expect(rows.nth(0)).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('ca-threat-history-bar')).toHaveCount(2);
  await expect(page.getByTestId('ca-threat-history-bar').last()).toHaveAttribute('title', /^第 2 次・.*：高 1、中 1、低 0$/);
  await expect(page.getByRole('link', { name: '消費通路發票統計' })).toHaveAttribute('href', /einvoice/);
  await expect(page.getByTestId('ca-threat-method')).toContainText('15 分以上是高風險，8–14 分是中風險（關注），7 分以下是低風險（觀察）');
  await expect(page.getByTestId('ca-threat-method')).not.toContainText('Worker');
  // 已檢查項目：各事件來源的實際數字與門檻（表格）
  const checks = page.getByTestId('ca-threat-checks');
  await expect(checks.getByRole('columnheader')).toHaveText(['狀態', '項目', '實際數字', '門檻']);
  await expect(checks.getByRole('row').nth(1).getByRole('cell')).toHaveText(['已觸發', '競品功能變化', '可比對的分析 3 次，穩定升級 3 個', '至少 2 次 Worker 0.25.1 以後的分析']);
  await expect(checks).toContainText('近 12 個月 +4.8%、最新月 +2.1%');
  await expect(checks).toContainText('近 12 個月 412 家／前 12 個月 398 家，相對整體 1.04 倍');
  await expect(checks.getByRole('row').last().getByRole('cell')).toHaveText(['未達門檻', '新聞（Tavily）', '搜尋 3 次，找到 14 則，採用 0 則', '確實報導競品或產業具體事件的新聞；單一媒體列為待確認']);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  errors.assertNone();
});

test('跨頁連結：分析結果摘要下方顯示市場與威脅各一行，點擊前往該頁；報告不顯示；威脅「可做的功能」', async ({ page }) => {
  await page.addInitScript(() => { window.__noDigest = true; }); // 舊版報告版面（沒有綜合報告）
  const errors = trackErrors(page);
  await login(page, 'competitor-cp_demo~results');
  await expect(page.getByTestId('ca-cross-links')).toHaveCount(0); // 摘要下方的跨頁一行結論已移除，改由 SWOT 前往
  // SWOT：彙整比較、市場、威脅（不另外產生）；O／T 可前往原頁
  await expect(page.getByTestId('ca-swot-W')).toContainText('行動版首屏缺搜尋');
  await expect(page.getByTestId('ca-swot-O')).toContainText('旺季前導購');
  await expect(page.getByTestId('ca-swot-T')).toContainText('競品陸續推出線上付款');
  await page.getByTestId('ca-swot-T').getByRole('button', { name: '前往威脅預警 →' }).click();
  await expect(page.getByRole('tab', { name: '威脅預警', selected: true })).toBeVisible();
  await expect(page.getByTestId('ca-threat-action')).toContainText('可做的功能：預約後線上付款、付款狀態查詢');
  await page.getByRole('tab', { name: '分析結果' }).click();
  await page.getByTestId('ca-swot-O').getByRole('button', { name: '前往市場數據 →' }).click();
  await expect(page.getByRole('tab', { name: '市場數據', selected: true })).toBeVisible();
  await page.getByRole('tab', { name: '報告' }).click();
  await expect(page.getByText('2. 競品差異與改善機會').first()).toBeVisible();
  await expect(page.getByTestId('ca-cross-links')).toHaveCount(0);
  await expect(page.getByTestId('ca-swot-S')).toContainText('品牌識別一致');
  await expect(page.getByTestId('ca-swot')).not.toContainText('前往'); // 報告不顯示前往按鈕
  errors.assertNone();
});

test('整合行動清單：改善建議標示市場與威脅來源、展開看依據；沒有對應的列在其他來源；報告與 Notion 匯出一致；威脅可前往行動清單', async ({ page, context }) => {
  await page.addInitScript(() => { window.__noDigest = true; }); // 舊版報告版面（沒有綜合報告）
  const errors = trackErrors(page);
  await login(page, 'competitor-cp_demo~results');
  // 主題只標示市場、威脅來源（改善建議是預設來源，不另外標示）；展開看每一項的依據
  const order = page.getByTestId('ca-theme').filter({ hasText: '改善訂購與表單體驗' });
  await expect(order.getByRole('button').first()).toContainText('市場威脅');
  await expect(order.getByRole('button').first()).not.toContainText('改善建議');
  await order.getByRole('button').first().click();
  const row = page.locator('#ca-rec-o3');
  await row.getByRole('button', { name: '詳細依據' }).click();
  await expect(row.getByTestId('ca-action-tags')).toHaveText('市場威脅');
  await expect(page.getByText(/^市場依據$/).first()).toBeVisible();
  await expect(page.getByText('競品陸續推出線上付款（高 25・已確認）')).toBeVisible();
  // 沒有對應到改善建議的市場／威脅建議，依主題併入（不再另列「其他來源建議」）
  await expect(page.getByTestId('ca-other-sources')).toHaveCount(0);
  const service = page.getByTestId('ca-theme').filter({ hasText: '強化客服與聯繫' });
  await service.getByRole('button').first().click(); // 畫面版主題不顯示說明，展開後看項目
  await expect(service).toContainText('競品加入線上客服入口');
  // 威脅預警 → 行動清單
  await page.getByRole('tab', { name: '威脅預警' }).click();
  await page.getByTestId('ca-threat-item').first().getByRole('button', { name: '前往行動清單 →' }).click();
  await expect(page.getByRole('tab', { name: '分析結果', selected: true })).toBeVisible();
  // 報告：同樣的整合清單（全部展開）
  await page.getByRole('tab', { name: '報告' }).click();
  await expect(page.locator('#ca-report').getByTestId('ca-themes')).toContainText('競品加入線上客服入口');
  await expect(page.getByTestId('ca-report-market').getByTestId('ca-insight-destinations')).toHaveCount(0);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByTestId('ca-export-notion').click();
  await page.getByTestId('ca-export-copy').click();
  const md = await page.evaluate(() => navigator.clipboard.readText());
  expect(md).toContain('**威脅｜競品加入線上客服入口**');
  expect(md).toContain('威脅：競品陸續推出線上付款（高 25）');
  expect(md).not.toContain('功能建議的去向');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('tab', { name: '結果' }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  errors.assertNone();
});

test('市場數據 › 品牌定位：定位矩陣、差異化機會、比較卡片標示推論與資料不足、展開依據；未確認產業時仍顯示；手機不撐寬（示範資料）', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'competitor-cp_demo~market');
  // 未確認產業：市場數據引導確認，定位分析不需要市場數據仍然顯示
  await expect(page.getByText('尚未確認產業')).toBeVisible();
  await expect(page.getByTestId('ca-positioning')).toBeVisible();
  await page.getByRole('button', { name: '前往確認產業' }).click();
  await page.getByTestId('ca-industry').getByRole('button', { name: '確認產業' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '確認', exact: true }).click();
  await page.getByRole('tab', { name: '市場數據', exact: true }).click();
  const m = page.getByTestId('ca-market');
  await expect(m.getByRole('tab')).toHaveText(['市場總覽', '品牌定位', '消費需求', '客群分布', '競爭態勢']);
  await m.getByRole('tab', { name: '品牌定位' }).click();
  const pos = m.getByTestId('ca-positioning');
  await expect(pos.getByTestId('ca-pos-summary')).toContainText('示範旅行社 A 以團體行程與專人服務為主');
  await expect(pos.getByRole('img', { name: '定位矩陣：橫軸旅遊型態（團體旅遊到自由行），縱軸服務方式（專人服務到數位自助）' })).toBeVisible();
  await expect(pos.getByTestId('ca-pos-point')).toHaveCount(2); // 沒有依據的網站不放入矩陣
  await expect(pos.getByTestId('ca-pos-unplaced')).toHaveText('未放入矩陣：示範旅行社 C（定位依據不足）');
  await expect(pos.getByTestId('ca-pos-weak')).toHaveCount(1); // 依據較少：空心點＋說明
  await expect(pos.getByTestId('ca-pos-weak-note')).toHaveText('空心點：依據較少（示範旅行社 B），位置僅供參考');
  await expect(pos.getByTestId('ca-pos-opps')).toContainText('競品主打示範旅行社 B 主打線上自助預訂');
  await expect(pos.getByTestId('ca-pos-guide')).toContainText('不符定位避免票券與單品販售、純自由行商品');
  await expect(pos.getByTestId('ca-pos-guide')).not.toContainText('改善建議依此排除');
  await expect(pos.getByText('資料來源：網站頁面、網路評論（2026/12/18）、專案設定。「推論」為 AI 依資料歸納。', { exact: true })).toBeVisible();
  // 比較卡片：我方排第一、推論標示、資料不足不硬填；市場數據的期間選單與資料來源不出現在定位分頁
  const cards = pos.getByTestId('ca-pos-card');
  await expect(cards).toHaveCount(3);
  await expect(cards.first()).toContainText('我方');
  await expect(cards.first()).toContainText('核心價值行程安排周到、專人協助推論');
  await expect(cards.first()).toContainText('價格定位中高價位團體行程我方設定');
  await expect(cards.nth(2)).toContainText('主力產品資料不足');
  await expect(m.getByLabel('發票期間')).toHaveCount(0);
  await expect(m.getByRole('button', { name: '資料來源與限制' })).toHaveCount(0);
  // 依據與來源：起價統計（程式）、頁面依據、口碑來源類型、專案設定
  await cards.first().getByRole('button', { name: '依據與來源' }).click();
  const src = cards.first().getByTestId('ca-pos-sources');
  await expect(src.getByTestId('ca-pos-price')).toContainText('中位數 NT$39,900・中間一半 NT$28,900～NT$59,900');
  await expect(src.getByTestId('ca-pos-promo')).toContainText('早鳥 4 頁・第二件優惠 2 頁');
  await expect(src.getByTestId('ca-pos-promo')).toContainText('「賞櫻早鳥折3千」');
  if (SHOT) await src.screenshot({ path: `${SHOT}/pos-promo.png` });
  await expect(src).toContainText('blog.example（消費者）領隊服務細心');
  await expect(src).toContainText('價格定位的依據專案設定');
  await src.getByRole('button', { name: /查看依據截圖/ }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  // 其他分頁照常
  await m.getByRole('tab', { name: '市場總覽' }).click();
  await expect(m.getByTestId('ca-market-kpis')).toBeVisible();
  await m.getByRole('tab', { name: '品牌定位' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(pos.getByTestId('ca-pos-card').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(cards.first()).not.toContainText('價格定位'); // 手機只顯示前 3 列
  await cards.first().getByRole('button', { name: '依據與來源' }).click();
  await expect(cards.first()).toContainText('價格定位中高價位團體行程');
  errors.assertNone();
});

test('價格來源：品牌定位顯示價格區間圖與來源說明；分析結果顯示同規格比價；威脅預警顯示價格異動；手機不撐寬（示範資料）', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'competitor-cp_demo~market');
  // 未確認產業時市場數據只顯示品牌定位，價格區間一併顯示
  const range = page.getByTestId('ca-price-range');
  await expect(range).toContainText('各品牌價格區間');
  await expect(range.getByTestId('ca-price-row')).toHaveCount(3);
  await expect(range).toContainText('採對數刻度');
  await expect(range.getByTestId('ca-price-sources')).toContainText('已驗證來源 5 筆；1 個來源待確認（無法讀取，未採用）');
  await expect(range.locator('title').first()).toContainText('中位數 NT$39,900');
  if (SHOT) await range.screenshot({ path: `${SHOT}/price-range.png` });
  await page.getByRole('tab', { name: '分析結果', exact: true }).click();
  const cmp = page.getByTestId('ca-price-compare');
  await expect(cmp.getByTestId('ca-price-group')).toHaveCount(1);
  await expect(cmp).toContainText('北海道破冰船');
  await expect(cmp).toContainText('5日');
  await expect(cmp.getByRole('img')).toHaveAttribute('aria-label', /示範旅行社 B NT\$39,900、示範旅行社 A（我方） NT\$42,900、示範旅行社 C NT\$45,900/);
  if (SHOT) await cmp.screenshot({ path: `${SHOT}/price-compare.png` });
  await page.getByRole('tab', { name: '威脅預警', exact: true }).click();
  const ch = page.getByTestId('ca-price-changes');
  await expect(ch).toContainText('降價');
  await expect(ch).toContainText('示範旅行社 B 北海道破冰船（5日）：NT$45,900 → NT$39,900（-13.1%）');
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('./#competitor-cp_demo~market');
  await expect(page.getByTestId('ca-price-range')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(376);
  if (SHOT) await page.getByTestId('ca-price-range').screenshot({ path: `${SHOT}/price-range-m.png` });
  errors.assertNone();
});

test('截圖管理：手動上傳可填價格、編輯（改價格、更換截圖）、刪除；系統擷取的截圖可更換、頁面可刪除', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  await login(page, 'competitor');
  await page.getByRole('button', { name: '新增專案' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('專案名稱').fill('截圖管理測試');
  await dlg.getByRole('button', { name: '下一步' }).click();
  await dlg.getByLabel('第 1 個網址', { exact: true }).fill('https://alpha-travel.example');
  await dlg.getByLabel('第 2 個網址', { exact: true }).fill('https://beta-trip.example');
  await dlg.getByLabel('第 3 個網址', { exact: true }).fill('https://gamma-tour.example');
  await dlg.getByRole('checkbox', { name: '我方網站' }).first().check();
  await dlg.getByRole('button', { name: '下一步' }).click();
  await dlg.getByRole('combobox', { name: '頁數上限' }).click();
  await page.getByRole('option', { name: '10 頁' }).click();
  await dlg.getByRole('button', { name: '建立專案' }).click();
  await expect(page.getByText('擷取完成').or(page.getByText('部分失敗', { exact: true })).first()).toBeVisible({ timeout: 40_000 });
  await page.getByRole('tab', { name: '網站截圖' }).click();
  await page.getByRole('tab', { name: 'gamma-tour.example' }).click();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  // 手動上傳 + 價格：多張時不可填價格；價格錯誤就地提示
  await page.getByRole('button', { name: '手動上傳', exact: true }).first().click();
  const md = page.getByRole('dialog');
  await md.getByTestId('manual-file').setInputFiles([{ name: 'a.png', mimeType: 'image/png', buffer: png }, { name: 'b.png', mimeType: 'image/png', buffer: png }]);
  await md.getByRole('button', { name: '新增一筆' }).click();
  const prices = md.getByTestId('manual-prices');
  await prices.getByLabel('商品', { exact: true }).fill('北海道五日遊');
  await prices.getByLabel('價格', { exact: true }).fill('abc');
  await md.getByRole('checkbox', { name: /截圖不含個人資料/ }).check();
  await md.getByRole('button', { name: '上傳' }).click();
  await expect(prices).toContainText('「北海道五日遊」的價格需介於 1～10,000,000');
  await prices.getByLabel('價格', { exact: true }).fill('45,900');
  await prices.getByLabel('規格', { exact: true }).fill('5日');
  await md.getByRole('button', { name: '上傳' }).click();
  await expect(prices).toContainText('填價格時請一次上傳 1 張');
  await md.getByRole('button', { name: '移除 b.png' }).click();
  await md.getByRole('button', { name: '上傳' }).click();
  await expect(page.getByText('已上傳 1 張截圖到「gamma-tour.example」')).toBeVisible();
  await page.getByRole('button', { name: /手動上傳截圖/ }).first().click();
  await expect(page.getByTestId('manual-price-list')).toContainText('北海道五日遊（5日）：NT$45,900');
  // 編輯：改價格、加原價、更換截圖（選新檔才需確認個人資料）
  await page.getByRole('button', { name: '編輯', exact: true }).click();
  const ed = page.getByRole('dialog');
  await expect(ed.getByRole('heading', { name: /編輯截圖/ })).toBeVisible();
  await expect(ed.getByRole('checkbox', { name: /截圖不含個人資料/ })).toHaveCount(0);
  await ed.getByTestId('manual-prices').getByLabel('價格', { exact: true }).fill('42900');
  await ed.getByTestId('manual-prices').getByLabel('原價', { exact: true }).fill('45900');
  await ed.getByTestId('manual-file').setInputFiles({ name: 'c.png', mimeType: 'image/png', buffer: png });
  await ed.getByRole('button', { name: '儲存' }).click();
  await expect(ed.getByText('請確認截圖不含個人資料')).toBeVisible();
  await ed.getByRole('checkbox', { name: /截圖不含個人資料/ }).check();
  await ed.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已更新截圖')).toBeVisible();
  await expect(page.getByTestId('manual-price-list')).toContainText('北海道五日遊（5日）：NT$42,900（原價 NT$45,900）');
  if (SHOT) await page.screenshot({ path: `${SHOT}/manual-edit.png` });
  // 貼上價格表（從網頁表格複製，Tab 分隔）：辨識筆數、價格區間存最高價
  await page.getByRole('button', { name: '編輯', exact: true }).click();
  const ed2 = page.getByRole('dialog');
  await ed2.getByRole('button', { name: '貼上價格表' }).click();
  await ed2.getByLabel('貼上價格表').fill(['類別\t具體品項 / 規格\t參考價格 (NTD)\t備註', '顏彩套組\t6 色系列（蒼、翠、茜）\t約 $270\t網購', '\t12 / 18 / 24 / 36 色套組\t約 $525 – $1,679\t依色數不同', '水干繪具\t12 色套組（20g）\t約 $1,337\t蝦皮'].join('\n'));
  await expect(ed2.getByTestId('manual-prices')).toContainText('辨識到 3 筆');
  if (SHOT) await ed2.screenshot({ path: `${SHOT}/paste-prices.png` });
  await ed2.getByRole('button', { name: '加入 3 筆' }).click();
  await expect(ed2.getByTestId('manual-prices')).toContainText('4 筆');
  await ed2.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('已更新截圖').first()).toBeVisible();
  const plist = page.getByTestId('manual-price-list');
  await expect(plist).toContainText('12 / 18 / 24 / 36 色套組：NT$525～1,679');
  await expect(plist).toContainText('12 色套組（20g）：NT$1,337');
  if (SHOT) { await page.getByText('已更新截圖').first().waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {}); await page.locator('main').screenshot({ path: `${SHOT}/price-list.png` }); }
  // 刪除手動截圖
  await page.getByRole('button', { name: '刪除', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(page.getByText('已刪除手動截圖')).toBeVisible();
  // 系統擷取的頁面：更換截圖 → 標示「已更換截圖」；刪除頁面
  await page.getByRole('button', { name: /^首頁/ }).first().click();
  const actions = page.getByTestId('page-actions');
  await actions.getByRole('button', { name: '更換截圖' }).click();
  const rp = page.getByRole('dialog');
  await rp.getByTestId('replace-file').setInputFiles({ name: 'home.png', mimeType: 'image/png', buffer: png });
  await rp.getByRole('checkbox', { name: /截圖不含個人資料/ }).check();
  await rp.getByRole('button', { name: '更換' }).click();
  await expect(page.getByText('已更換截圖').first()).toBeVisible();
  await expect(actions).toContainText('已更換截圖');
  if (SHOT) await page.screenshot({ path: `${SHOT}/replace-shot.png` });
  const before = await page.locator('li button').count();
  await actions.getByRole('button', { name: '刪除' }).click();
  await expect(page.getByRole('dialog')).toContainText('重新擷取時可能再次擷取到');
  await page.getByRole('dialog').getByRole('button', { name: '刪除' }).click();
  await expect(page.getByText('已刪除頁面')).toBeVisible();
  await expect(page.locator('li button')).toHaveCount(before - 1);
  errors.assertNone();
});
