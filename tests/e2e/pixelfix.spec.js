// 文件工具 › 像素圖修復（True Pixel）：上傳、自動偵測、偵測失敗改手動、透明背景、取消、下載 PNG
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { login, trackErrors } from './helpers';

const require = createRequire(import.meta.url);
const UPNG = require('upng-js');
const fixture = (f) => new URL(`../fixtures/pixelfix/${f}`, import.meta.url).pathname;
const decode = (path) => { const p = UPNG.decode(readFileSync(path)); return { width: p.width, height: p.height, data: new Uint8Array(UPNG.toRGBA8(p)[0]) }; };

// 產生偽像素圖 PNG（區塊 s px、w×w），用於大圖情境
const pseudoPng = (w, s) => {
  const data = new Uint8Array(w * w * 4);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const c = ((Math.floor(x / s) * 7 + Math.floor(y / s) * 13) % 5) * 50; const i = (y * w + x) * 4;
    data[i] = c; data[i + 1] = 255 - c; data[i + 2] = (c * 3) % 256; data[i + 3] = 255;
  }
  return Buffer.from(UPNG.encode([data.buffer], w, w, 0));
};

async function openTool(page) {
  await login(page, 'pixel-fix');
  await expect(page.getByRole('heading', { name: '像素圖修復' })).toBeVisible();
}

test('左側選單「文件工具 › 像素圖修復」，不需要額外權限', async ({ page }) => {
  await login(page, '', { id: 'xiaohua', password: 'Demo1234' }); // 唯讀成員也能使用（圖片只在瀏覽器處理）
  await page.getByRole('button', { name: '像素圖修復' }).click();
  await expect(page).toHaveURL(/#pixel-fix$/);
  await expect(page.getByText('拖曳圖片到這裡，或點擊選擇檔案')).toBeVisible();
  await expect(page.getByText('圖片只在你的瀏覽器中處理')).toBeVisible();
});

test('自動偵測：區塊大小、偏移、可信度；顯示前後解析度、色彩數、檔案大小；下載 PNG', async ({ page }) => {
  const err = trackErrors(page);
  await openTool(page);
  await page.getByTestId('pixelfix-file').setInputFiles(fixture('synth_grid_s12.png'));
  const stats = page.getByTestId('pixelfix-stats');
  await expect(stats).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('pixelfix-detect')).toContainText('區塊 12 px');
  await expect(page.getByTestId('pixelfix-detect')).toContainText('偏移 (5, 3)');
  await expect(page.getByTestId('pixelfix-detect')).toContainText('可信度 5.44');
  await expect(stats).toContainText('489×370');
  await expect(stats).toContainText('41×31');
  await expect(stats).toContainText(/\d+ 色/);
  await expect(stats).toContainText(/KB/);
  // 網格預覽：疊在原圖上
  await page.getByRole('checkbox', { name: '顯示網格' }).check();
  await expect(page.getByTestId('pixelfix-grid')).toBeVisible();

  // 放大 4 倍後下載
  await page.getByRole('combobox', { name: '放大倍數' }).click();
  await page.getByRole('option', { name: '4×', exact: true }).click();
  await expect(stats).toContainText('164×124');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載 PNG' }).click()]);
  expect(dl.suggestedFilename()).toBe('synth_grid_s12-pixel.png');
  const png = decode(await dl.path());
  expect([png.width, png.height]).toEqual([164, 124]);
  // 最近鄰放大：每個 4×4 方塊同色
  const px = (x, y) => Array.from(png.data.slice((y * png.width + x) * 4, (y * png.width + x) * 4 + 4));
  expect(px(0, 0)).toEqual(px(3, 3));
  expect(px(4, 0)).toEqual(px(7, 3));
  err.assertNone();
});

test('四種取樣方式、色彩合併、色盤數量都會重新計算', async ({ page }) => {
  await openTool(page);
  await page.getByTestId('pixelfix-file').setInputFiles(fixture('synth_grid_s12.png'));
  const stats = page.getByTestId('pixelfix-stats');
  await expect(stats).toBeVisible({ timeout: 30_000 });
  for (const name of ['中位數', '平均', '中心', '眾數']) {
    await page.getByRole('radio', { name }).click();
    await expect(page.getByRole('radio', { name })).toBeChecked();
    await expect(stats).toBeVisible();
  }
  await page.getByRole('combobox', { name: '色盤數量' }).click();
  await page.getByRole('option', { name: '8 色', exact: true }).click();
  await expect(stats).toContainText(/→.*8 色/);
});

test('偵測失敗不產出結果，提示手動設定；套用建議大小後產出（透明背景不出現黑邊）', async ({ page }) => {
  const err = trackErrors(page);
  await openTool(page);
  await page.getByTestId('pixelfix-file').setInputFiles(fixture('synth_alpha_s8.png'));
  const warn = page.getByTestId('pixelfix-detect-failed');
  await expect(warn).toBeVisible({ timeout: 30_000 });
  await expect(warn).toContainText('可信度 1.29');
  await expect(page.getByRole('button', { name: '下載 PNG' })).toBeDisabled();
  // 改為手動 8 px
  await page.getByRole('radio', { name: '手動' }).click();
  const size = page.getByRole('spinbutton', { name: '區塊大小（px）' });
  await size.fill('8');
  await size.press('Enter');
  await expect(page.getByTestId('pixelfix-stats')).toContainText('24×20', { timeout: 30_000 });
  await expect(page.getByTestId('pixelfix-detect')).toContainText('手動');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載 PNG' }).click()]);
  const png = decode(await dl.path());
  expect([png.width, png.height]).toEqual([24, 20]);
  const at = (x, y) => Array.from(png.data.slice((y * 24 + x) * 4, (y * 24 + x) * 4 + 4));
  expect(at(0, 0)[3]).toBe(0); // 背景透明
  expect(at(5, 4)).toEqual([70, 160, 220, 255]); // 角色邊緣：原本的藍色，沒有混入半透明的暗色
  expect(at(18, 15)).toEqual([70, 160, 220, 255]);
  expect(at(8, 7)).toEqual([250, 240, 90, 255]);
  const alphas = new Set(); for (let i = 3; i < png.data.length; i += 4) alphas.add(png.data[i]);
  expect([...alphas].sort((a, b) => a - b)).toEqual([0, 255]); // 只有全透明或全不透明
  err.assertNone();
});

test('偵測失敗時可一鍵套用建議的區塊大小', async ({ page }) => {
  await openTool(page);
  await page.getByTestId('pixelfix-file').setInputFiles(fixture('synth_noise.png'));
  const warn = page.getByTestId('pixelfix-detect-failed');
  await expect(warn).toBeVisible({ timeout: 30_000 });
  await warn.getByRole('button', { name: /^改用 \d+ px$/ }).click();
  await expect(page.getByTestId('pixelfix-stats')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('pixelfix-detect')).toContainText('手動');
});

test('不支援的檔案格式顯示錯誤', async ({ page }) => {
  await openTool(page);
  await page.getByTestId('pixelfix-file').setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByText(/不支援的檔案格式/)).toBeVisible();
});

test('處理中可以取消，取消後可重新處理', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', '需要 CPU 降速');
  // 產生上限尺寸 4096×4096 的偽像素圖，並把主執行緒降速（Worker 不受影響），確保有時間按取消
  const cells = 256; const s = 16; const w = cells * s;
  const data = new Uint8Array(w * w * 4);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const c = ((Math.floor(x / s) * 7 + Math.floor(y / s) * 13) % 5) * 50; const i = (y * w + x) * 4;
    data[i] = c; data[i + 1] = 255 - c; data[i + 2] = (c * 3) % 256; data[i + 3] = 255;
  }
  const buffer = Buffer.from(UPNG.encode([data.buffer], w, w, 0));
  await openTool(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.getByTestId('pixelfix-file').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer });
  await page.getByRole('button', { name: '取消' }).click({ timeout: 20_000 });
  await expect(page.getByText('已取消處理')).toBeVisible();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await page.getByRole('button', { name: '重新處理' }).click();
  await expect(page.getByTestId('pixelfix-detect')).toContainText('區塊 16 px', { timeout: 60_000 });
  await expect(page.getByTestId('pixelfix-stats')).toContainText('256×256');
});

test.describe('手機版（390px）', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('上傳後不需要左右捲動，參數在預覽下方', async ({ page }) => {
    await openTool(page);
    await page.getByTestId('pixelfix-file').setInputFiles(fixture('synth_grid_s7.png'));
    await expect(page.getByTestId('pixelfix-stats')).toBeVisible({ timeout: 30_000 });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(wide).toBe(false);
    await expect(page.getByRole('radio', { name: '眾數' })).toBeVisible();
  });
});

test.describe('健檢修正', () => {
  test('連續選兩張圖：以最後選的圖為準（先選的大圖較晚解碼完成也不會蓋掉）', async ({ page }) => {
    await openTool(page);
    const input = page.getByTestId('pixelfix-file');
    await input.setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: pseudoPng(4096, 16) });
    await input.setInputFiles(fixture('synth_grid_s12.png'));
    await expect(page.getByTestId('pixelfix-stats')).toContainText('489×370', { timeout: 30_000 });
    await page.waitForTimeout(3000); // 大圖解碼完成後也不能取代
    await expect(page.getByTestId('pixelfix-stats')).toContainText('489×370');
    await expect(page.getByText('synth_grid_s12', { exact: true })).toBeVisible();
  });

  test('取消後若畫面仍是上一次的結果，要標示並可重新處理', async ({ page }) => {
    await openTool(page);
    await page.getByTestId('pixelfix-file').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: pseudoPng(4096, 16) });
    await expect(page.getByTestId('pixelfix-detect')).toContainText('區塊 16 px', { timeout: 60_000 });
    // 擴大偵測範圍會重新偵測（較久），趁處理中取消
    await page.getByRole('button', { name: '進階設定' }).click();
    const max = page.getByRole('spinbutton', { name: '最大（px）' });
    await max.fill('512'); await max.press('Enter');
    await page.getByRole('button', { name: '取消' }).click({ timeout: 20_000 });
    const notice = page.getByTestId('pixelfix-stale');
    await expect(notice).toContainText('已取消');
    await notice.getByRole('button', { name: '重新處理' }).click();
    await expect(notice).toHaveCount(0, { timeout: 60_000 });
    await expect(page.getByTestId('pixelfix-detect')).toContainText('區塊 16 px');
  });

  test('調整放大倍數不阻塞主執行緒（輸出圖在背景產生），下載使用同一份結果', async ({ page }) => {
    await page.addInitScript(() => { window.__long = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(e.duration))).observe({ type: 'longtask', buffered: true }); });
    await openTool(page);
    await page.getByTestId('pixelfix-file').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: pseudoPng(2048, 16) });
    const stats = page.getByTestId('pixelfix-stats');
    await expect(stats).toContainText('128×128', { timeout: 30_000 });
    await expect(stats).toContainText(/KB/);
    await page.evaluate(() => { window.__long.length = 0; });
    await page.getByRole('combobox', { name: '放大倍數' }).click();
    await page.getByRole('option', { name: '32×', exact: true }).click();
    await expect(stats).toContainText('4096×4096');
    await expect(stats).not.toContainText('計算中', { timeout: 20_000 });
    const long = await page.evaluate(() => Math.max(0, ...window.__long));
    expect(long).toBeLessThan(100);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載 PNG' }).click()]);
    const png = decode(await dl.path());
    expect([png.width, png.height]).toEqual([4096, 4096]);
  });

  test('純色圖：沒有網格證據時不建議區塊大小', async ({ page }) => {
    await openTool(page);
    await page.getByTestId('pixelfix-file').setInputFiles(fixture('solid.png'));
    const warn = page.getByTestId('pixelfix-detect-failed');
    await expect(warn).toBeVisible({ timeout: 30_000 });
    await expect(warn.getByRole('button', { name: /^改用/ })).toHaveCount(0);
    await expect(warn).toContainText('沒有可辨識的網格');
  });

  test('原生 1 px 像素圖：辨識為原生像素圖，不重新取樣，可直接放大下載', async ({ page }) => {
    await openTool(page);
    await page.getByTestId('pixelfix-file').setInputFiles(fixture('synth_native_1x.png'));
    await expect(page.getByTestId('pixelfix-detect')).toContainText('原生像素圖', { timeout: 30_000 });
    await expect(page.getByTestId('pixelfix-stats')).toContainText('64×64 · 16 色');
    await page.getByRole('combobox', { name: '放大倍數' }).click();
    await page.getByRole('option', { name: '4×', exact: true }).click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載 PNG' }).click()]);
    const out = decode(await dl.path()); const src = decode(fixture('synth_native_1x.png'));
    expect([out.width, out.height]).toEqual([256, 256]);
    for (const [x, y] of [[0, 0], [10, 20], [63, 63], [31, 7]]) {
      expect(Array.from(out.data.slice(((y * 4) * 256 + x * 4) * 4, ((y * 4) * 256 + x * 4) * 4 + 4))).toEqual(Array.from(src.data.slice((y * 64 + x) * 4, (y * 64 + x) * 4 + 4)));
    }
  });

  test('非整數倍縮放（7.5 倍）：自動偵測為非整數網格並還原成原始格數', async ({ page }) => {
    await openTool(page);
    await page.getByTestId('pixelfix-file').setInputFiles(fixture('synth_frac_7_5.png'));
    const det = page.getByTestId('pixelfix-detect');
    await expect(det).toContainText('區塊 7.5 px', { timeout: 30_000 });
    await expect(det).toContainText('非整數倍縮放');
    await expect(page.getByTestId('pixelfix-stats')).toContainText('40×30');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載 PNG' }).click()]);
    const out = decode(await dl.path()); const src = decode(fixture('synth_frac_7_5_src.png'));
    let diff = 0; for (let i = 0; i < src.data.length; i++) if (src.data[i] !== out.data[i]) diff++;
    expect(diff).toBe(0);
  });

  test('手動設定可以輸入小數的區塊大小', async ({ page }) => {
    await openTool(page);
    await page.getByTestId('pixelfix-file').setInputFiles(fixture('synth_frac_6_4_noisy.png'));
    await expect(page.getByTestId('pixelfix-stats')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('radio', { name: '手動' }).click();
    const size = page.getByRole('spinbutton', { name: '區塊大小（px）' });
    await size.fill('6.4'); await size.press('Enter');
    await expect(page.getByTestId('pixelfix-detect')).toContainText('手動：區塊 6.4 px');
    await expect(page.getByTestId('pixelfix-stats')).toContainText('48×36');
  });

  test('放大倍數改變時，進行中的舊輸出會被停止', async ({ page }) => {
    await page.addInitScript(() => {
      window.__exportStops = 0;
      const W = window.Worker;
      window.Worker = class extends W {
        terminate() { if (this.__export) window.__exportStops++; return super.terminate(); }
        // 輸出請求延後 1.5 秒才送進 Worker，模擬大圖輸出需要較久，確保切換倍數時舊輸出仍在進行
        postMessage(m, t) { if (m && typeof m.k === 'number') { this.__export = true; setTimeout(() => { try { super.postMessage(m, t); } catch { /* 已終止 */ } }, 1500); return undefined; } return super.postMessage(m, t); }
      };
    });
    await openTool(page);
    await page.getByTestId('pixelfix-file').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: pseudoPng(2048, 16) });
    const stats = page.getByTestId('pixelfix-stats');
    await expect(stats).toContainText('128×128', { timeout: 30_000 });
    const pick = async (n) => { await page.getByRole('combobox', { name: '放大倍數' }).click(); await page.getByRole('option', { name: n, exact: true }).click(); };
    await pick('32×'); await page.waitForTimeout(400); // 輸出已送出（約 150 ms 後）但尚未完成
    await pick('24×');
    await expect(stats).toContainText('3072×3072');
    await expect(stats).not.toContainText('計算中', { timeout: 20_000 });
    expect(await page.evaluate(() => window.__exportStops)).toBeGreaterThanOrEqual(1);
  });
});
