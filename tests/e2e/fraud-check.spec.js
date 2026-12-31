// 智慧防詐查詢（預覽模式：mockFraud；正式版規則見 Edge Function fraud-check 與 20270112090000_fraud_check.sql）
import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const YIJUN = { id: 'yijun', password: 'Demo1234' };   // 會議管理者：有查詢權限
const DAMING = { id: 'daming', password: 'Demo1234' }; // 一般成員：沒有查詢權限
const chip = (page) => page.getByRole('button', { name: /^AI 點數 / });
const search = async (page, n) => { await page.getByLabel('電話號碼').fill(n); await page.getByRole('button', { name: '查詢', exact: true }).click(); };

test('查詢：各種寫法統一格式；官方紀錄高風險；首次扣點、7 天內再查不扣點', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'fraud-check', YIJUN);
  await expect(page.getByRole('heading', { name: '智慧防詐查詢' })).toBeVisible();
  await expect(chip(page)).toHaveAccessibleName('AI 點數 NT$500.00');
  await search(page, '0912-345-678');
  const r = page.getByTestId('fraud-result');
  await expect(r).toContainText('0912 345 678');
  await expect(r).toContainText('+886 912 345 678');
  await expect(page.getByTestId('fraud-level')).toHaveText('高風險');
  await expect(page.getByTestId('fraud-score')).toHaveText('70');
  await expect(r.getByText('官方紀錄', { exact: true })).toBeVisible();
  await expect(r).toContainText('165.npa.gov.tw');
  await expect(r).toContainText('本次查詢扣');
  await expect(chip(page)).toHaveAccessibleName('AI 點數 NT$499.66'); // 0.0095 × 32.6 × 1.1 = 0.34
  // 不同寫法（+886）視為同一號碼，命中快取、不扣點
  await search(page, '+886 912 345 678');
  await expect(r.getByText('快取', { exact: true })).toBeVisible();
  await expect(r).not.toContainText('本次查詢扣');
  await expect(chip(page)).toHaveAccessibleName('AI 點數 NT$499.66');
  // 官方查證入口
  await expect(page.getByRole('link', { name: '165 全民防騙網' })).toHaveAttribute('href', 'https://165.npa.gov.tw/');
  errors.assertNone();
});

test('查無資料：顯示「資料不足」與無分數，不顯示安全；無效號碼不查詢', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'fraud-check', YIJUN);
  await search(page, '0987654321');
  await expect(page.getByTestId('fraud-level')).toHaveText('資料不足');
  await expect(page.getByTestId('fraud-score')).toHaveText('—');
  await expect(page.getByTestId('fraud-summary')).toContainText('不代表號碼安全');
  await expect(page.getByText('安全號碼')).toHaveCount(0);
  await search(page, '12345');
  await expect(page.getByText(/號碼格式不正確/)).toBeVisible();
  await expect(page.getByTestId('fraud-result')).toHaveCount(0);
  errors.assertNone();
});

test('通報：送出即計分並留存紀錄（一般人看不到通報人）；重複通報被擋；通報紀錄分頁（系統管理員看全部與通報人）', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'fraud-check', YIJUN);
  await search(page, '0987654321');
  await expect(page.getByTestId('fraud-level')).toHaveText('資料不足');
  await page.getByRole('button', { name: '通報此號碼' }).click();
  let dlg = page.getByRole('dialog', { name: '通報可疑號碼' });
  await expect(dlg.getByRole('button', { name: '送出' })).toBeDisabled();
  await dlg.getByLabel('詐騙類型').click(); await page.getByRole('option', { name: '假貸款' }).click();
  await dlg.getByLabel('說明（選填）').fill('自稱貸款專員要求先付手續費');
  await dlg.getByRole('button', { name: '送出' }).click();
  await expect(page.getByText('已送出通報，已計入風險評分')).toBeVisible();
  await expect(page.getByTestId('fraud-level')).toHaveText('低風險訊號'); // 送出即計分
  await expect(page.getByTestId('fraud-score')).toHaveText('10');
  const rec = page.getByTestId('fraud-result').getByRole('list', { name: '通報紀錄' });
  await expect(rec.getByRole('listitem')).toHaveCount(1);
  await expect(rec).toContainText('自稱貸款專員要求先付手續費');
  await expect(rec).toContainText('我');
  await expect(rec).not.toContainText('林怡君'); // 一般使用者看不到通報人姓名
  await page.getByRole('button', { name: '通報此號碼' }).click();
  dlg = page.getByRole('dialog', { name: '通報可疑號碼' });
  await dlg.getByLabel('詐騙類型').click(); await page.getByRole('option', { name: '假貸款' }).click();
  await dlg.getByRole('button', { name: '送出' }).click();
  await expect(dlg.getByText('你已通報過這個號碼（30 天內只能通報 1 次）')).toBeVisible();
  await dlg.getByRole('button', { name: '取消' }).click();
  // 通報紀錄分頁：一般人只看自己的
  await page.getByRole('tab', { name: '通報紀錄' }).click();
  await expect(page.getByRole('tab', { name: '全部通報' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: '通報紀錄' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByText('審核')).toHaveCount(0);
  // 系統管理員：看全部、顯示通報人；同號碼再通報 → 分數累加（不同人）
  await page.getByRole('banner').getByText('林怡君').click(); await page.getByRole('menuitem', { name: '登出' }).click();
  await login(page, 'fraud-check');
  await page.getByRole('tab', { name: '通報紀錄' }).click();
  await expect(page.getByRole('tab', { name: '全部通報' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('list', { name: '通報紀錄' })).toContainText('林怡君');
  await page.getByRole('tab', { name: '我的通報' }).click();
  await expect(page.getByText('你還沒有送出通報或申訴')).toBeVisible();
  await page.getByRole('tab', { name: '電話查詢' }).click();
  await search(page, '0987654321');
  await expect(page.getByTestId('fraud-score')).toHaveText('10');
  await expect(page.getByTestId('fraud-result')).toContainText('假貸款');
  errors.assertNone();
});

test('權限：沒有「智慧防詐查詢」看不到選單，直接開網址顯示無權限', async ({ page }) => {
  await login(page, '', DAMING);
  await expect(page.getByRole('heading', { name: '會議紀錄' })).toBeVisible();
  await expect(page.locator('[aria-label="主選單"]').getByText('智慧防詐查詢')).toHaveCount(0);
  await page.goto('./#fraud-check');
  await expect(page.getByText(/沒有.*權限|無權限|智慧防詐查詢/).first()).toBeVisible();
  await expect(page.getByLabel('電話號碼')).toHaveCount(0);
});

test('手機版：結果卡片不爆版', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'fraud-check', YIJUN);
  await search(page, '02-2345-6789');
  await expect(page.getByTestId('fraud-level')).toHaveText('中風險');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('簡訊對話分析：規則找出特徵、訊息內網址比對政府清單 → 高風險；一鍵帶入網址查詢；一般訊息 → 資料不足；預覽不扣點', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'fraud-check', YIJUN);
  await page.getByRole('tab', { name: '簡訊對話分析' }).click();
  const panel = page.getByRole('tabpanel', { name: '簡訊對話分析' });
  await expect(page.getByText('近 30 天常見手法')).toHaveCount(0); // 一般使用者看不到手法統計
  await panel.getByLabel('簡訊或對話內容').fill('【PChome】您的帳戶異常即將停用，請於24小時內點擊連結重新驗證 https://tobuyersepc24.com/57vgaqk 客服 0912-345-678');
  await panel.getByRole('button', { name: '分析' }).click();
  await expect(panel.getByTestId('fraud-level')).toHaveText('高風險');
  const flags = panel.getByRole('list', { name: '可疑特徵' });
  await expect(flags).toContainText('帳戶異常、即將停用');
  await expect(flags).toContainText('製造急迫感或要求保密');
  await expect(flags).toContainText('「'); // 附上原文片段
  await expect(panel).toContainText('列於「數位產業署停止解析網址清單」');
  await expect(panel).toContainText('0912 345 678');
  await expect(panel).toContainText('預覽模式不呼叫 AI');
  await expect(chip(page)).toHaveAccessibleName('AI 點數 NT$500.00');
  // 一鍵帶入網址查詢
  await panel.getByRole('button', { name: '查詢' }).nth(1).click();
  const urlPanel = page.getByRole('tabpanel', { name: '網址查詢' });
  await expect(page.getByRole('tab', { name: '網址查詢' })).toHaveAttribute('aria-selected', 'true');
  await expect(urlPanel.getByTestId('fraud-level')).toHaveText('高風險');
  await expect(urlPanel).toContainText('連至PChome 24H購物網站首頁');
  await expect(urlPanel.getByRole('link', { name: '數位產業署停止解析網址清單' })).toHaveAttribute('href', 'https://data.gov.tw/dataset/165027');
  // 切回簡訊分頁，結果仍在；一般訊息 → 資料不足
  await page.getByRole('tab', { name: '簡訊對話分析' }).click();
  await expect(panel.getByTestId('fraud-level')).toHaveText('高風險');
  await panel.getByLabel('簡訊或對話內容').fill('明天下午三點開會，記得帶筆電');
  await panel.getByRole('button', { name: '分析' }).click();
  await expect(panel.getByTestId('fraud-level')).toHaveText('資料不足');
  await expect(panel.getByTestId('fraud-summary')).toContainText('不代表訊息安全');
  errors.assertNone();
});

test('網址查詢：仿冒品牌＋濫用尾碼 → 中風險；查無訊號 → 資料不足；格式錯誤提示；系統管理員看得到手法統計', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'fraud-check', YIJUN);
  await page.getByRole('tab', { name: '網址查詢' }).click();
  const panel = page.getByRole('tabpanel', { name: '網址查詢' });
  const go = async (u) => { await panel.getByLabel('網址', { exact: true }).fill(u); await panel.getByRole('button', { name: '查詢', exact: true }).click(); };
  await go('https://shopee-tw-pay.top/login?id=1');
  await expect(panel.getByTestId('fraud-level')).toHaveText('中風險');
  await expect(panel.getByTestId('fraud-score')).toHaveText('40');
  await expect(panel.getByRole('list', { name: '網址特徵' })).toContainText('疑似仿冒「蝦皮」');
  await expect(panel).toContainText('沒有列在政府清單中');
  await go('example.com');
  await expect(panel.getByTestId('fraud-level')).toHaveText('資料不足');
  await expect(panel.getByTestId('fraud-summary')).toContainText('不代表網站安全');
  await go('javascript:alert(1)');
  await expect(panel.getByText('網址格式不正確')).toBeVisible();
  // 系統管理員：分析後手法統計更新
  await page.getByRole('banner').getByText('林怡君').click(); await page.getByRole('menuitem', { name: '登出' }).click();
  await login(page, 'fraud-check');
  await page.getByRole('tab', { name: '簡訊對話分析' }).click();
  const tp = page.getByRole('tabpanel', { name: '簡訊對話分析' });
  await expect(tp.getByText('最近 30 天還沒有簡訊分析紀錄。')).toBeVisible();
  await tp.getByLabel('簡訊或對話內容').fill('您的包裹地址不完整無法配送，請點擊連結補繳運費');
  await tp.getByRole('button', { name: '分析' }).click();
  await expect(tp.getByRole('list', { name: '手法統計' })).toContainText('釣魚簡訊／連結');
  errors.assertNone();
});
