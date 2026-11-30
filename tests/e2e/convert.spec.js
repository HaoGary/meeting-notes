import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { login, trackErrors } from './helpers';

const FX = 'tests/fixtures/convert/';
const IMG = 'tests/fixtures/';

async function open(page) {
  await login(page);
  await page.getByRole('navigation', { name: '主選單' }).getByText('多媒體轉檔').click();
  await expect(page.getByRole('heading', { name: '多媒體轉檔' })).toBeVisible();
}
async function convert(page, category, file, target) {
  await page.getByRole('tab', { name: `${category}轉檔` }).click();
  await page.locator('input[type=file]').first().setInputFiles(file);
  await page.getByRole('group', { name: '輸出格式' }).getByRole('button', { name: target, exact: true }).click();
  await expect(page.getByTestId('convert-status')).toHaveText('準備轉檔');
  await page.getByRole('button', { name: /開始轉檔|重新轉檔/ }).first().click();
  await expect(page.getByTestId('convert-status')).toHaveText('轉檔成功', { timeout: 90_000 });
}
async function download(page) {
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: /^下載 / }).click()]);
  return { name: d.suggestedFilename(), bytes: readFileSync(await d.path()) };
}
const ascii = (b, s, n) => b.subarray(s, s + n).toString('latin1');

test('文件：DOCX → PDF、XLSX → CSV、Big5 CSV → XLSX、TXT → PDF、PDF → TXT', async ({ page }) => {
  const err = trackErrors(page);
  await open(page);
  await convert(page, '文件', `${FX}sample.docx`, 'PDF');
  await expect(page.getByText('簡易排版')).toBeVisible();
  await expect(page.getByLabel('第 1 頁預覽')).toBeVisible();
  let f = await download(page);
  expect(f.name).toBe('sample.pdf'); expect(ascii(f.bytes, 0, 5)).toBe('%PDF-');

  await page.getByRole('button', { name: '移除檔案' }).click();
  await convert(page, '文件', `${FX}sample.xlsx`, 'CSV');
  await expect(page.getByText('只轉換工作表「產品」')).toBeVisible();
  f = await download(page);
  const csv = f.bytes.toString('utf8');
  expect(csv.charCodeAt(0)).toBe(0xfeff); // BOM：Excel 開啟中文不亂碼
  expect(csv).toContain('001,北海道雪祭團,35900,2026-12-10');

  await page.getByRole('button', { name: '移除檔案' }).click();
  await page.locator('input[type=file]').first().setInputFiles(`${FX}sample-big5.csv`);
  await expect(page.getByText(/Big5/).first()).toBeVisible(); // 自動辨識 Big5 編碼
  await page.getByRole('group', { name: '輸出格式' }).getByRole('button', { name: 'XLSX', exact: true }).click();
  await page.getByRole('button', { name: '開始轉檔' }).click();
  await expect(page.getByTestId('convert-status')).toHaveText('轉檔成功');
  await expect(page.getByRole('cell', { name: '東京自由行, 含機票' })).toBeVisible();
  f = await download(page);
  expect(ascii(f.bytes, 0, 2)).toBe('PK');

  await page.getByRole('button', { name: '移除檔案' }).click();
  await convert(page, '文件', `${FX}sample.txt`, 'PDF');
  f = await download(page);
  expect(ascii(f.bytes, 0, 5)).toBe('%PDF-');

  await page.getByRole('button', { name: '移除檔案' }).click();
  await convert(page, '文件', `${FX}sample.pdf`, 'TXT');
  await expect(page.getByText('第二頁內容：北海道雪祭團')).toBeVisible();
  err.assertNone();
});

test('圖片：調整尺寸、輸出 WEBP / GIF，動畫 GIF 保留動畫', async ({ page }) => {
  const err = trackErrors(page);
  await open(page);
  await page.getByRole('tab', { name: '圖片轉檔' }).click();
  await page.locator('input[type=file]').first().setInputFiles(`${IMG}photo.jpg`);
  await expect(page.getByText('640 × 420 px')).toBeVisible();
  await page.getByRole('group', { name: '輸出格式' }).getByRole('button', { name: 'WEBP', exact: true }).click();
  await page.getByRole('button', { name: '比例縮放' }).click();
  await expect(page.getByText('輸出約 320 × 210 px')).toBeVisible();
  await page.getByRole('button', { name: '開始轉檔' }).click();
  await expect(page.getByTestId('convert-status')).toHaveText('轉檔成功');
  await expect(page.getByText('WEBP・320×210')).toBeVisible();
  let f = await download(page);
  expect(f.name).toBe('photo.webp'); expect(ascii(f.bytes, 8, 4)).toBe('WEBP');

  await page.getByRole('button', { name: '移除檔案' }).click();
  await convert(page, '圖片', `${FX}anim.gif`, 'GIF');
  f = await download(page);
  expect(ascii(f.bytes, 0, 6)).toBe('GIF89a');
  // 動畫：檔案中有多個影格（Graphic Control Extension 0x21 0xF9）
  let frames = 0; for (let i = 0; i < f.bytes.length - 1; i += 1) if (f.bytes[i] === 0x21 && f.bytes[i + 1] === 0xf9) frames += 1;
  expect(frames).toBeGreaterThan(1);

  await page.getByRole('button', { name: '移除檔案' }).click();
  await convert(page, '圖片', `${IMG}logo.png`, 'JPG');
  f = await download(page);
  expect(f.bytes[0]).toBe(0xff); expect(f.bytes[1]).toBe(0xd8);
  err.assertNone();
});

test('影片與音訊：MP4 → WEBM、AVI → MP4、WAV → MP3、MP3 → WAV', async ({ page }) => {
  test.setTimeout(180_000);
  const err = trackErrors(page);
  await open(page);
  await convert(page, '影片', `${FX}sample.mp4`, 'WEBM');
  let f = await download(page);
  expect(f.bytes.subarray(0, 4)).toEqual(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));

  await page.getByRole('button', { name: '移除檔案' }).click();
  await convert(page, '影片', `${FX}sample.avi`, 'MP4');
  f = await download(page);
  expect(ascii(f.bytes, 4, 4)).toBe('ftyp');

  await convert(page, '音訊', `${FX}tone.wav`, 'MP3');
  f = await download(page);
  expect(ascii(f.bytes, 0, 3) === 'ID3' || f.bytes[0] === 0xff).toBeTruthy();

  await page.getByRole('button', { name: '移除檔案' }).click();
  await page.getByRole('tab', { name: '音訊轉檔' }).click();
  await page.locator('input[type=file]').first().setInputFiles(`${FX}tone.mp3`);
  await page.getByRole('group', { name: '輸出格式' }).getByRole('button', { name: 'WAV', exact: true }).click();
  await page.getByRole('button', { name: '單聲道' }).click();
  await page.getByRole('button', { name: '開始轉檔' }).click();
  await expect(page.getByTestId('convert-status')).toHaveText('轉檔成功');
  f = await download(page);
  expect(ascii(f.bytes, 8, 4)).toBe('WAVE');
  expect(f.bytes.readUInt16LE(22)).toBe(1); // 單聲道
  err.assertNone();
});

test('錯誤處理：不支援的檔案、放錯類別可切換、取消後可重新轉檔', async ({ page }) => {
  test.setTimeout(120_000);
  const err = trackErrors(page);
  await open(page);
  // 副檔名是 .png 但內容不是圖片
  await page.getByRole('tab', { name: '圖片轉檔' }).click();
  await page.locator('input[type=file]').first().setInputFiles(`${FX}fake.png`);
  await expect(page.getByText(/不支援這個檔案格式/)).toBeVisible();
  await expect(page.getByTestId('convert-status')).toHaveText('無法轉換');
  await page.getByRole('button', { name: '移除檔案' }).click();
  await expect(page.getByTestId('convert-status')).toHaveText('尚未上傳');

  // 在圖片轉檔上傳影片：提示並可直接切換
  await page.locator('input[type=file]').first().setInputFiles(`${FX}sample.mp4`);
  await expect(page.getByText('這是MP4檔，屬於「影片」轉檔。')).toBeVisible();
  await page.getByRole('button', { name: '改用影片轉檔' }).click();
  await expect(page.getByRole('tab', { name: '影片轉檔' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('sample.mp4')).toBeVisible();

  // 取消：用 FFmpeg 轉 AVI，開始後立即取消
  await page.locator('input[type=file]').first().setInputFiles(`${FX}medium.mp4`);
  await page.getByRole('group', { name: '輸出格式' }).getByRole('button', { name: 'AVI', exact: true }).click();
  await page.getByRole('button', { name: '開始轉檔' }).click();
  await expect(page.getByTestId('convert-status')).toHaveText('轉檔中');
  await page.getByRole('button', { name: '取消轉檔' }).first().click();
  await expect(page.getByTestId('convert-status')).toHaveText('已取消');
  await page.getByRole('button', { name: '重新轉檔' }).first().click();
  await expect(page.getByTestId('convert-status')).toHaveText('轉檔成功', { timeout: 90_000 });
  await expect(page.getByText('瀏覽器無法預覽 AVI')).toBeVisible();
  err.assertNone();
});

test('GIF 拆影格：解析影格資訊、拆解預覽、放大、單張／勾選／全部 ZIP 下載', async ({ page }) => {
  const err = trackErrors(page);
  await open(page);
  await page.getByRole('tab', { name: 'GIF 拆影格' }).click();
  await expect(page.getByText('請先選擇 GIF 檔案')).toBeVisible();
  await expect(page.getByRole('button', { name: '開始拆解' })).toBeDisabled();

  // 格式錯誤
  await page.locator('input[type=file]').first().setInputFiles(`${IMG}logo.png`);
  await expect(page.getByText('僅支援 GIF 格式（這個檔案是 PNG）')).toBeVisible();
  await expect(page.getByTestId('frames-status')).toHaveText('無法拆解');
  await page.getByRole('button', { name: '移除檔案' }).click();

  await page.locator('input[type=file]').first().setInputFiles(`${FX}bounce.gif`);
  await expect(page.getByText(/80 × 60 px・12 格・1\.38 秒/)).toBeVisible();
  await expect(page.getByText('檔案命名：frame_001.png、frame_002.png … frame_012.png')).toBeVisible();
  await page.getByRole('button', { name: '開始拆解' }).click();
  await expect(page.getByTestId('frames-status')).toHaveText('拆解完成');
  await expect(page.getByRole('list', { name: '影格縮圖' }).getByRole('listitem')).toHaveCount(12);
  await expect(page.getByText('共 12 張・PNG')).toBeVisible();
  await expect(page.getByRole('listitem').last()).toContainText('500 ms');

  // 放大預覽與鍵盤切換
  await page.getByRole('button', { name: '放大預覽第 1 格' }).click();
  await expect(page.getByText('第 1 / 12 格・80 ms')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('第 2 / 12 格・80 ms')).toBeVisible();
  let [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載這張' }).click()]);
  expect(d.suggestedFilename()).toBe('frame_002.png');
  await page.getByRole('button', { name: '關閉' }).click();

  // 合成正確：每一格都包含固定的底座（只存差異的影格也要疊合成完整畫面）
  const ok = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll('[aria-label="影格縮圖"] img')];
    const res = [];
    for (const img of imgs) {
      const bmp = await createImageBitmap(await (await fetch(img.src)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height); const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
      const base = x.getImageData(40, 48, 1, 1).data; const corner = x.getImageData(78, 2, 1, 1).data;
      res.push(base[3] === 255 && base[2] > 200 && corner[3] === 0); // 底座是藍紫色、角落保持透明
    }
    return res;
  });
  expect(ok.every(Boolean)).toBe(true);

  // 勾選兩張 → ZIP
  await page.getByRole('checkbox', { name: '選取第 1 格' }).check();
  await page.getByRole('checkbox', { name: '選取第 3 格' }).check();
  [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載所選（2）' }).click()]);
  expect(d.suggestedFilename()).toBe('bounce_frames_selected.zip');
  let zip = readFileSync(await d.path()).toString('latin1');
  expect(zip).toContain('frame_001.png'); expect(zip).toContain('frame_003.png'); expect(zip).not.toContain('frame_002.png');

  // 全部 ZIP（含影格時間資訊）
  [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '全部下載 ZIP' }).click()]);
  expect(d.suggestedFilename()).toBe('bounce_frames.zip');
  zip = readFileSync(await d.path()).toString('latin1');
  expect(zip).toContain('frame_012.png'); expect(zip).toContain('frames.json'); expect(zip).toContain('frames.csv');

  // 改成 JPG 重新拆解
  await page.getByRole('group', { name: '輸出格式' }).getByRole('button', { name: 'JPG' }).click();
  await expect(page.getByText('設定已變更，按「重新拆解」套用')).toBeVisible();
  await page.getByRole('button', { name: '重新拆解' }).click();
  await expect(page.getByText('共 12 張・JPG')).toBeVisible();
  err.assertNone();
});

test('GIF 拆影格：從圖片轉檔直接切換', async ({ page }) => {
  await open(page);
  await page.getByRole('tab', { name: '圖片轉檔' }).click();
  await page.locator('input[type=file]').first().setInputFiles(`${FX}anim.gif`);
  await page.getByRole('button', { name: '改用「GIF 拆影格」' }).click();
  await expect(page.getByRole('tab', { name: 'GIF 拆影格' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText(/120 × 90 px・10 格/)).toBeVisible();
});

test('回歸：PNG 減色壓縮、超長儲存格跨頁、設定變更提醒', async ({ page }) => {
  const err = trackErrors(page);
  await open(page);
  // PNG 減色（UPNG 需要 pako，曾在 Worker 中失敗）
  await page.getByRole('tab', { name: '圖片轉檔' }).click();
  await page.locator('input[type=file]').first().setInputFiles(`${IMG}photo.jpg`);
  await page.getByRole('group', { name: '輸出格式' }).getByRole('button', { name: 'PNG', exact: true }).click();
  await page.getByRole('button', { name: '64 色' }).click();
  await page.getByRole('button', { name: '開始轉檔' }).click();
  await expect(page.getByTestId('convert-status')).toHaveText('轉檔成功');
  const f = await download(page);
  expect(ascii(f.bytes, 1, 3)).toBe('PNG');
  expect(f.bytes[25]).toBe(3); // color type 3 = 調色盤（已減色）
  // 改設定後提醒重新轉檔
  await page.getByRole('button', { name: '無損' }).click();
  await expect(page.getByText('設定已變更，按「重新轉檔」套用')).toBeVisible();

  // 儲存格文字超過一頁：跨頁分段，不會留下只有表頭的空白頁
  await page.getByRole('tab', { name: '文件轉檔' }).click();
  await page.locator('input[type=file]').first().setInputFiles(`${FX}hugecell.csv`);
  await page.getByRole('group', { name: '輸出格式' }).getByRole('button', { name: 'PDF', exact: true }).click();
  await page.getByRole('button', { name: '開始轉檔' }).click();
  await expect(page.getByTestId('convert-status')).toHaveText('轉檔成功');
  await expect(page.getByText(/共 [2-9] 頁/)).toBeVisible();
  err.assertNone();
});
