// AI 使用歷程（預覽模式：mockAiUsage 規則同 migration 20270110090000_ai_usage_history.sql）
import { test, expect } from '@playwright/test';
import { login, trackErrors } from './helpers';

const DB_KEY = 'meeting-notes-preview-db-v7';
const YIJUN = { id: 'yijun', password: 'Demo1234' };
const VIEWER = { id: 'xiaohua', password: 'Demo1234' };
// 前置：林怡君 2 次圖轉向量、Gary 1 次生圖（今天）
const seed = async (page) => {
  await expect(page.getByRole('heading', { name: '會議紀錄' }).or(page.getByRole('heading', { name: 'AI 使用歷程' })).first()).toBeVisible();
  // 等頁首點數載入（預覽資料第一次寫入完成），避免覆蓋下面寫入的前置資料
  await expect(page.getByRole('button', { name: /^AI 點數 / })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.evaluate((k) => {
    const db = JSON.parse(localStorage.getItem(k)); const now = Date.now();
    db.aiUsage = [{ userId: 'u2', at: now - 60e3 }, { userId: 'u2', at: now - 120e3 }];
    db.imageStudioUsage = [{ kind: 'generate', provider: 'google', model: 'google/gemini-nano-banana-3', images: 1, usd: 0.0336, status: 'completed', at: now - 30e3, userId: 'u1' }];
    localStorage.setItem(k, JSON.stringify(db));
  }, DB_KEY);
  await page.reload();
};
// 主列（不含展開的明細列）
const rows = (page) => page.getByRole('table', { name: '使用紀錄' }).locator('tbody tr:has(button[aria-expanded])');

test('管理員：每人用量彙總、依使用者查詢、顯示美金成本', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page);
  await seed(page);
  await page.locator('[aria-label="主選單"]').getByText('AI 使用歷程').click();
  await expect(page.getByRole('heading', { name: 'AI 使用歷程' })).toBeVisible();
  await page.getByRole('combobox', { name: '工具篩選' }).click(); await page.getByRole('option', { name: '圖轉向量' }).click();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toContainText('林怡君');
  await expect(rows(page).first()).toContainText('0.36'); // 0.01 × 32.6 × 1.1；單位在欄位名稱
  await expect(rows(page).first()).not.toContainText('NT$');
  await expect(page.getByRole('table', { name: '使用紀錄' }).getByRole('columnheader', { name: '扣點（NT$）' })).toBeVisible();
  await expect(page.getByRole('table', { name: '使用紀錄' }).getByRole('columnheader', { name: '美金成本（US$）' })).toBeVisible();
  // 模型等細節收在展開列
  const table = page.getByRole('table', { name: '使用紀錄' });
  await expect(table.getByText('recraft/vectorize')).toHaveCount(0);
  await rows(page).first().getByRole('button', { name: /展開明細/ }).click();
  await expect(table.getByText('recraft/vectorize')).toBeVisible();
  await page.getByRole('button', { name: '清除條件' }).click();
  const sum = page.getByRole('table', { name: '每人用量' });
  await expect(sum.getByRole('row', { name: /林怡君/ })).toContainText('0.72');
  await expect(sum.getByRole('row', { name: /Gary Chen/ })).toContainText('1.20');
  // 點彙總列 → 只看那位使用者
  await sum.getByRole('row', { name: /林怡君/ }).click();
  await expect(page.getByRole('combobox', { name: '使用者篩選' })).toHaveText('林怡君');
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByTestId('usage-stats')).toContainText('0.72');
  errors.assertNone();
});

test('一般使用者：只看得到自己的紀錄，沒有使用者篩選與美金成本；沒有 AI 權限看不到選單', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, '', YIJUN);
  await seed(page);
  await page.locator('[aria-label="主選單"]').getByText('AI 使用歷程').click();
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByRole('combobox', { name: '使用者篩選' })).toHaveCount(0);
  await expect(page.getByRole('table', { name: '每人用量' })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: '美金成本' })).toHaveCount(0);
  await expect(page.getByTestId('usage-stats')).toContainText('0.72');
  errors.assertNone();
});

test('沒有 AI 工具權限：選單沒有入口，直接開網址顯示無權限', async ({ page }) => {
  await login(page, '', VIEWER);
  await expect(page.getByRole('heading', { name: '會議紀錄' })).toBeVisible();
  await expect(page.locator('[aria-label="主選單"]').getByText('AI 使用歷程')).toHaveCount(0);
  await page.goto('./#ai-usage');
  await expect(page.getByText(/沒有.*權限|無權限/).first()).toBeVisible();
});

test('AI 市場情報：新聞收集（手動／排程）與深度研究記錄在使用歷程，不扣點', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page);
  await seed(page);
  await page.evaluate((k) => {
    const db = JSON.parse(localStorage.getItem(k)); const now = Date.now();
    db.intel = db.intel || { topics: [], runs: [] };
    db.intel.topics = [...(db.intel.topics || []), { id: 'tp1', name: '旅遊業', owner: 'u1', shared: false, sources: ['news'], regions: ['TW'], industries: [], brands: [], products: [], keywords: [], excludes: [], indicators: [], companies: [], active: true }];
    db.intel.items = db.intel.items || []; db.intel.settings = db.intel.settings || { dailySearchCap: 40, monthlyCostCap: 15, retentionDays: 180 };
    db.intel.collect = [{ id: 'mr1', topicId: 'tp1', status: 'done', trigger: 'manual', requestedBy: 'u2', model: 'gpt-6.1-terra', costUsd: 0.08, createdAt: now - 50e3 },
      { id: 'mr2', topicId: 'tp1', status: 'done', trigger: 'schedule', model: 'gpt-6.1-terra', costUsd: 0.03, createdAt: now - 40e3 },
      { id: 'mr3', topicId: 'tp1', status: 'skipped', trigger: 'schedule', costUsd: 0, createdAt: now - 30e3 }];
    db.intel.research = { cap: 20, items: [{ id: 'rs1', topicId: 'tp1', question: '台灣出境旅遊 2027 年的需求變化與主要旅行社的價格策略', status: 'done', agent: 'deep-research-preview-04-2026', requestedById: 'u1', costUsd: 1.2, createdAt: now - 20e3, startedAt: now - 20e3, sources: [] }] };
    localStorage.setItem(k, JSON.stringify(db));
  }, DB_KEY);
  await page.reload();
  await page.locator('[aria-label="主選單"]').getByText('AI 使用歷程').click();
  await page.getByRole('combobox', { name: '工具篩選' }).click(); await page.getByRole('option', { name: 'AI 市場情報' }).click();
  await expect(rows(page)).toHaveCount(3); // 「未執行」的排程不列入
  await expect(rows(page).filter({ hasText: '深度研究' })).toContainText('Gary Chen');
  await expect(rows(page).filter({ hasText: '旅遊業・新聞收集（排程）' })).toContainText('Gary Chen'); // 排程歸主題建立者
  await expect(rows(page).filter({ hasText: /旅遊業・新聞收集$|旅遊業・新聞收集[^（]/ })).toContainText('林怡君');
  await expect(page.getByTestId('usage-stats')).toContainText('1.31'); // 0.08 + 0.03 + 1.2
  await page.getByRole('button', { name: '清除條件' }).click();
  const sum = page.getByRole('table', { name: '每人用量' });
  await expect(sum.getByRole('columnheader', { name: '市場情報' })).toBeVisible();
  await expect(sum.getByRole('row', { name: /林怡君/ })).toContainText('1');
  errors.assertNone();
});
