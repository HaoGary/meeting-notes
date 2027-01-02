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
  // AI 深度研究（第 4 階段）：沒有研究時顯示空狀態
  await page.getByRole('tab', { name: 'AI 深度研究' }).click();
  await expect(page.getByText('還沒有深度研究')).toBeVisible();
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

test('情報總覽與產業趨勢：立即更新、核心結論最多 3 則、事實與 AI 推論分開、未確認標示、篩選；同事只能檢視', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'market-intel');
  await page.getByRole('button', { name: '新增主題' }).click();
  const dlg = page.getByRole('dialog', { name: '新增主題' });
  await dlg.getByLabel('主題名稱').fill('旅遊');
  await dlg.getByLabel('品牌及企業').fill('雄獅'); await page.keyboard.press('Enter');
  await dlg.getByRole('checkbox', { name: /與其他有市場情報權限的同事共用/ }).check();
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('尚未更新')).toBeVisible();
  await expect(page.getByRole('region', { name: '市場快照' })).toHaveCount(0);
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
  // 市場快照：四個數字、本期重點最多 3 則、接下來關注
  const snap = page.getByRole('region', { name: '市場快照' });
  await expect(snap.getByText('本週新情報')).toBeVisible();
  await expect(snap.getByText('機會／風險')).toBeVisible();
  await expect(snap.getByText('多來源確認')).toBeVisible();
  await expect(snap.getByText('指標最大變動')).toBeVisible();
  const key = snap.locator('ol li');
  await expect(key.first()).toBeVisible();
  expect(await key.count()).toBeLessThanOrEqual(3);
  await expect(snap.getByText('接下來關注', { exact: true })).toBeVisible();
  await snap.screenshot({ path: '/mnt/user-data/outputs/shots/市場快照.png' });
  // 本週綜合分析：主題、四個清單、點引用展開下方情報；可收合並記住
  const dg = page.getByRole('region', { name: '本週綜合分析' });
  await expect(dg.getByText('跨情報主題')).toBeVisible();
  await expect(dg.getByText('建議下一步')).toBeVisible();
  await expect(dg.getByText('（待確認）').first()).toBeVisible();
  await dg.screenshot({ path: '/mnt/user-data/outputs/shots/本週綜合分析.png' });
  const refBtn = dg.locator('button', { hasText: '【示範】' }).nth(1);
  const refTitle = (await refBtn.innerText()).trim();
  await refBtn.click();
  await expect(page.getByRole('region', { name: '情報列表' }).getByRole('button', { name: refTitle }).first()).toHaveAttribute('aria-expanded', 'true');
  await dg.getByRole('button', { name: /本週綜合分析/ }).click();
  await expect(dg.getByText('跨情報主題')).toHaveCount(0);
  await dg.getByRole('button', { name: /本週綜合分析/ }).click();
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
  // 不提供「標為不相關」
  await list.getByRole('button', { name: /【示範】/ }).first().click();
  await expect(list.getByRole('button', { name: '標為不相關' })).toHaveCount(0);
  // 產業趨勢：類別熱度、方向、展開近 4 週情報
  await page.getByRole('tab', { name: '產業趨勢' }).click();
  const heat = page.getByRole('region', { name: '類別熱度' });
  await expect(heat).toBeVisible();
  await expect(heat.getByText(/升溫|持平|新出現|降溫/).first()).toBeVisible();
  await heat.getByRole('button', { name: /近 4 週/ }).first().click();
  await expect(heat.getByText(/【示範】/).first()).toBeVisible();
  await expect(heat.getByText('不代表市場需求', { exact: false })).toBeVisible();
  // 日期在標題前面；長條圖滑過顯示說明
  const firstItem = heat.locator('li').first();
  await expect(firstItem.locator('p').first()).toHaveText(/^\d{1,2}\/\d{1,2}$/);
  await heat.getByRole('img', { name: /每週情報數/ }).first().hover();
  await expect(page.getByRole('tooltip')).toContainText('每一根長條是一週整理出的情報則數');
  await heat.screenshot({ path: '/mnt/user-data/outputs/shots/產業趨勢-日期與說明.png' });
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
  errors.assertNone();
});

test('AI 深度研究：送出研究、進行中可取消、完成後閱讀報告與來源、列印、每月上限、刪除；同事只能閱讀', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'market-intel');
  await page.getByRole('button', { name: '新增主題' }).click();
  const dlg = page.getByRole('dialog', { name: '新增主題' });
  await dlg.getByLabel('主題名稱').fill('旅遊');
  await dlg.getByLabel('品牌及企業').fill('雄獅'); await page.keyboard.press('Enter');
  await dlg.getByRole('checkbox', { name: /與其他有市場情報權限的同事共用/ }).check();
  await dlg.getByRole('button', { name: '儲存' }).click();
  await page.getByRole('tab', { name: 'AI 深度研究' }).click();
  const q = page.getByLabel('研究問題');
  await q.fill('太短');
  await expect(page.getByText('至少 10 個字')).toBeVisible();
  await expect(page.getByRole('button', { name: '開始研究' })).toBeDisabled();
  await q.fill('台灣出境旅遊 2027 年的需求變化與主要旅行社的價格策略');
  await expect(page.getByRole('button', { name: /深度研究每月上限：本月 US\$0\.00／上限 US\$20\.00/ })).toBeVisible();
  await page.getByRole('region', { name: '送出研究' }).screenshot({ path: 'test-results/research-composer.png' });
  await page.getByRole('button', { name: '開始研究' }).click();
  const list = page.getByRole('region', { name: '研究列表' });
  await expect(list.getByText('排隊中')).toBeVisible();
  // 第二件：送出後取消
  await q.fill('日本自由行市場的消費者偏好與訂房通路變化研究');
  await page.getByRole('button', { name: '開始研究' }).click();
  const jp = list.locator('div').filter({ has: page.getByRole('button', { name: /開啟研究：日本自由行/ }) }).last();
  await jp.getByRole('button', { name: '取消' }).click();
  await expect(jp.getByText('已取消')).toBeVisible();
  // 預覽模式約 3 秒後完成（每 10 秒查詢一次）
  await expect(list.getByText('完成')).toBeVisible({ timeout: 20_000 });
  await list.getByRole('button', { name: /開啟研究：台灣出境旅遊/ }).click();
  const report = page.locator('#mi-research-report');
  await expect(report.getByRole('heading', { name: '摘要' })).toBeVisible();
  await expect(report.getByRole('table')).toBeVisible();
  await expect(report.getByText('來源（2）')).toBeVisible();
  await expect(report.getByRole('link', { name: '示範來源' }).first()).toHaveAttribute('target', '_blank');
  await expect(report.getByRole('button', { name: '列印' })).toBeVisible();
  // 刪除
  await report.getByRole('button', { name: '刪除研究' }).click();
  await page.getByRole('dialog', { name: '刪除研究' }).getByRole('button', { name: '刪除' }).click();
  await expect(list.getByText(/台灣出境旅遊/)).toHaveCount(0);
  // 每月上限：設為 2 → 預留 US$3 超過上限，送出時提示
  await page.getByRole('button', { name: /深度研究每月上限/ }).click();
  const cap = page.getByRole('dialog', { name: '深度研究每月上限' });
  await cap.getByLabel('每月上限（US$）').fill('2');
  await cap.getByRole('button', { name: '儲存' }).click();
  await q.fill('這是一個超過每月上限時應該被擋下的研究問題');
  await page.getByRole('button', { name: '開始研究' }).click();
  await expect(page.getByText(/本月研究費用已接近上限/)).toBeVisible();
  errors.assertNone();
  // 同事（沒有管理權限）：看不到送出區塊
  await page.getByRole('banner').getByText('Gary Chen').click(); await page.getByRole('menuitem', { name: '登出' }).click();
  await login(page, 'market-intel', YIJUN);
  await page.getByRole('tab', { name: 'AI 深度研究' }).click();
  await expect(page.getByRole('region', { name: '研究列表' })).toBeVisible();
  await expect(page.getByLabel('研究問題')).toHaveCount(0);
});

test('AI 深度研究：顯示用量統計；送出相似問題時先提示既有研究，可直接開啟或仍要重新研究', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'market-intel');
  await page.getByRole('button', { name: '新增主題' }).click();
  const dlg = page.getByRole('dialog', { name: '新增主題' });
  await dlg.getByLabel('主題名稱').fill('旅遊');
  await dlg.getByRole('button', { name: '儲存' }).click();
  await page.getByRole('tab', { name: 'AI 深度研究' }).click();
  const q = page.getByLabel('研究問題');
  await q.fill('台灣出境旅遊 2027 年的需求預估，哪些目的地成長最快、原因是什麼');
  await page.getByRole('button', { name: '開始研究' }).click();
  const list = page.getByRole('region', { name: '研究列表' });
  await expect(list.getByText('完成')).toBeVisible({ timeout: 20_000 });
  // 相似問題 → 提示
  await q.fill('2027 年台灣出境旅遊需求預估，成長最快的目的地與原因');
  await page.getByRole('button', { name: '開始研究' }).click();
  const dup = page.getByRole('dialog', { name: '已有相似的研究' });
  await expect(dup).toContainText('台灣出境旅遊 2027 年的需求預估');
  await dup.getByRole('button', { name: '開啟既有研究' }).click();
  await expect(page.getByTestId('mi-research-stats')).toHaveText(/執行 7 分鐘・輸入 16\.0 萬 tokens・輸出 2\.0 萬 tokens（含推理）・搜尋 12 次・快取 10%/);
  // 回列表，仍要重新研究 → 送出
  await page.getByRole('button', { name: '研究列表' }).click();
  await page.getByRole('button', { name: '開始研究' }).click();
  await page.getByRole('dialog', { name: '已有相似的研究' }).getByRole('button', { name: '仍要重新研究' }).click();
  await expect(list.getByText('排隊中')).toBeVisible();
  // 不相似的問題直接送出
  await q.fill('韓國自由行的消費者偏好與訂房通路變化');
  await page.getByRole('button', { name: '開始研究' }).click();
  await expect(page.getByRole('dialog', { name: '已有相似的研究' })).toHaveCount(0);
  errors.assertNone();
});

test('AI 點數：深度研究與手動更新扣送出者點數；點數不足時擋下並說明', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'market-intel');
  await page.getByRole('button', { name: '新增主題' }).click();
  const dlg = page.getByRole('dialog', { name: '新增主題' });
  await dlg.getByLabel('主題名稱').fill('旅遊');
  await dlg.getByLabel('品牌及企業').fill('雄獅'); await page.keyboard.press('Enter');
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByRole('button', { name: /^AI 點數 / })).toContainText('500.00');
  // 點數只剩 NT$1 → 研究預扣 US$3 不足
  await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('meeting-notes-preview-db')); const db = JSON.parse(localStorage.getItem(k));
    db.wallet.lots.filter((l) => l.userId === 'u1').forEach((l) => { l.remaining = 1; }); localStorage.setItem(k, JSON.stringify(db)); });
  await page.reload();
  await page.getByRole('tab', { name: 'AI 深度研究' }).click();
  await page.getByLabel('研究問題').fill('台灣出境旅遊 2027 年的需求預估與熱門目的地');
  await page.getByRole('button', { name: '開始研究' }).click();
  await expect(page.getByText(/AI 點數不足/)).toBeVisible();
  await expect(page.getByRole('region', { name: '研究列表' }).getByText('排隊中')).toHaveCount(0);
  // 恢復 NT$500 → 送出、完成後依費用結算（示範費用 US$1.2）
  await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('meeting-notes-preview-db')); const db = JSON.parse(localStorage.getItem(k));
    db.wallet.lots.filter((l) => l.userId === 'u1').forEach((l) => { l.remaining = 500; }); localStorage.setItem(k, JSON.stringify(db)); });
  await page.reload();
  await page.getByRole('tab', { name: 'AI 深度研究' }).click();
  await page.getByLabel('研究問題').fill('台灣出境旅遊 2027 年的需求預估與熱門目的地');
  await page.getByRole('button', { name: '開始研究' }).click();
  await expect(page.getByRole('region', { name: '研究列表' }).getByText('完成')).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(page.getByRole('button', { name: /^AI 點數 / })).not.toContainText('500.00');
  // AI 使用歷程：市場情報有扣點
  await page.locator('[aria-label="主選單"]').getByText('AI 使用歷程').click();
  await page.getByRole('combobox', { name: '工具篩選' }).click(); await page.getByRole('option', { name: 'AI 市場情報' }).click();
  const row = page.getByRole('table', { name: '使用紀錄' }).locator('tbody tr:has(button[aria-expanded])').filter({ hasText: '深度研究' });
  await expect(row).toContainText(/4[0-9]\.\d\d/); // 1.2 × 匯率 × 1.1
  errors.assertNone();
});

test('市場數據：同步一直停在排隊中時每 30 秒再喚醒 Worker（最多 8 次）', async ({ page }) => {
  await login(page);
  await expect(page.getByRole('heading', { name: '會議紀錄' })).toBeVisible();
  await page.evaluate(() => { location.hash = 'market-intel'; });
  await page.getByRole('button', { name: '新增主題' }).click();
  const dlg = page.getByRole('dialog', { name: '新增主題' });
  await dlg.getByLabel('主題名稱').fill('旅遊');
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(dlg).toBeHidden();
  // 模擬佇列停在排隊中（預覽資料庫）
  await page.evaluate(() => { const k = 'meeting-notes-preview-db-v7'; const db = JSON.parse(localStorage.getItem(k)); db.intel.runs.push({ dataset: 'fx_commodity', status: 'queued', createdAt: Date.now() }); db.intel.wakes = 0; localStorage.setItem(k, JSON.stringify(db)); });
  await page.clock.install();
  await page.reload();
  await page.getByRole('tab', { name: '市場數據' }).click();
  await expect(page.getByText('更新中…')).toBeVisible();
  const wakes = () => page.evaluate(() => JSON.parse(localStorage.getItem('meeting-notes-preview-db-v7')).intel.wakes || 0);
  await page.clock.runFor(29_000); expect(await wakes()).toBe(0);
  await page.clock.runFor(2_000); await expect.poll(wakes).toBe(1);
  await page.clock.runFor(30_000 * 10); await expect.poll(wakes).toBe(8); // 最多 8 次
});

test('市場數據：低頻資料（黃金每月、報關匯率每旬）顯示「X 年 X 月平均／旬別」「較上月／較上旬」，圖表固定近 3 年', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('mock.intel.lowfreq', '1'));
  await login(page);
  await expect(page.getByRole('heading', { name: '會議紀錄' })).toBeVisible();
  await page.evaluate(() => { location.hash = 'market-intel'; });
  await page.getByRole('button', { name: '新增主題' }).click();
  const dlg = page.getByRole('dialog', { name: '新增主題' });
  await dlg.getByLabel('主題名稱').fill('金飾');
  await dlg.getByLabel('黃金').check(); await dlg.getByLabel('日圓／新台幣').check(); await dlg.getByLabel('美元／新台幣').check();
  await dlg.getByLabel('公司').fill('雄'); await page.getByRole('option', { name: '2731 雄獅' }).click();
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(dlg).toBeHidden();
  await page.getByRole('tab', { name: '市場數據' }).click();
  const fx = page.getByRole('region', { name: '匯率與原物料' });
  const gold = fx.getByRole('button', { name: /黃金/ });
  await expect(gold).toContainText(/\d{4} 年 \d{1,2} 月平均・USD\/盎司・每月更新/);
  await expect(gold).toContainText(/較上月 [+-]\d/);
  await expect(gold).not.toContainText('資料不足');
  await expect(fx.getByRole('button', { name: /日圓／新台幣/ })).toContainText(/\d{4}-\d{2} [上中下]旬・TWD・每旬更新/);
  await expect(fx.getByRole('button', { name: /日圓／新台幣/ })).toContainText(/較上旬/);
  await expect(fx.getByRole('button', { name: /美元／新台幣/ })).toContainText(/期間 /); // 每日資料維持期間變化
  await gold.click();
  await expect(fx.getByRole('img', { name: /黃金/ })).toBeVisible();
  await expect(fx.getByText(/每月一筆，圖表固定顯示近 3 年/)).toBeVisible();
  await fx.screenshot({ path: 'test-results/lowfreq.png' });
  // 月營收只有一期：改以長條比較去年同月、上月、本月
  const rev = page.getByRole('region', { name: '上市公司月營收' });
  await rev.getByRole('button', { name: /雄獅/ }).click();
  await expect(rev.getByRole('img', { name: /雄獅 月營收比較：.*去年同月.*上月.*本月/ })).toBeVisible();
  await expect(rev.getByText(/累積 5 個月後改為折線圖/)).toBeVisible();
  await rev.screenshot({ path: 'test-results/revbars.png' });
});

test('效能：市場數據只補抓低頻指標的近 3 年；情報總覽預設條件不重複查詢', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('mock.intel.lowfreq', '1'); localStorage.setItem('mock.intel.track', '1'); });
  await login(page);
  await expect(page.getByRole('heading', { name: '會議紀錄' })).toBeVisible();
  await page.evaluate(() => { location.hash = 'market-intel'; });
  await page.getByRole('button', { name: '新增主題' }).click();
  const dlg = page.getByRole('dialog', { name: '新增主題' });
  await dlg.getByLabel('主題名稱').fill('效能');
  await dlg.getByLabel('美元／新台幣').check(); await dlg.getByLabel('日圓／新台幣').check(); await dlg.getByLabel('布蘭特原油').check();
  await dlg.getByRole('button', { name: '儲存' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole('region', { name: '情報列表' })).toBeVisible();
  await page.waitForTimeout(800);
  const items = await page.evaluate(() => (window.__miCalls || []).filter((c) => c[0] === 'items').length);
  expect(items).toBe(1); // 原本 2 次（列表＋市場快照）
  await page.evaluate(() => { window.__miCalls = []; });
  await page.getByRole('tab', { name: '市場數據' }).click();
  await expect(page.getByRole('region', { name: '匯率與原物料' }).getByRole('button', { name: /日圓／新台幣/ })).toContainText('較上旬');
  const series = await page.evaluate(() => (window.__miCalls || []).filter((c) => c[0] === 'series').map((c) => c[1]));
  expect(series).toEqual([['fx:USD', 'fx:JPY', 'oil:Brent'], ['fx:JPY']]); // 近 3 年只補抓日圓（每旬），每日指標不重抓
});
