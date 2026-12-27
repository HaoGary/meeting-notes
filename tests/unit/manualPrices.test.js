// 手動輸入價格：與資料庫 ca_manual_prices 相同的檢查（商品必填、價格 1～10,000,000、原價不低於價格、最多 10 筆；空白列略過）
import { describe, expect, it } from 'vitest';
import { validatePrices, MAX_PRICES } from '../../src/features/competitor/manualFiles.js';

describe('手動輸入價格', () => {
  it('整理成送出的格式；空白列略過；金額去掉逗號', () => {
    expect(validatePrices([{ product: ' 北海道一日遊 ', spec: '1日', price: '1,560', originalPrice: '1800' }, { product: '', spec: '', price: '', originalPrice: '' }]))
      .toEqual({ prices: [{ product: '北海道一日遊', spec: '1日', price: 1560, originalPrice: 1800 }], error: null });
    expect(validatePrices([])).toEqual({ prices: [], error: null });
  });
  it('錯誤：缺商品名稱、價格不正確、原價低於價格、超過筆數', () => {
    expect(validatePrices([{ product: '', price: '100' }]).error).toBe('第 1 筆請填寫商品名稱');
    expect(validatePrices([{ product: 'A', price: 'abc' }]).error).toBe('「A」的價格需介於 1～10,000,000');
    expect(validatePrices([{ product: 'A', price: '0' }]).error).toBe('「A」的價格需介於 1～10,000,000');
    expect(validatePrices([{ product: 'A', price: '100', originalPrice: '80' }]).error).toBe('「A」的原價需不低於價格');
    expect(validatePrices([{ product: 'A'.repeat(61), price: '1' }]).error).toBe('商品名稱最多 60 字');
    expect(validatePrices(Array.from({ length: MAX_PRICES + 1 }, (_, i) => ({ product: `P${i}`, price: '10' }))).error).toBe(`價格最多 ${MAX_PRICES} 筆`);
  });
});

// 貼上價格表（從網頁表格或試算表複製，欄位以 Tab 分隔；也支援 Markdown 表格與多個空白分隔）
import { parsePriceTable } from '../../src/features/competitor/manualFiles.js';
describe('貼上價格表', () => {
  const T = [
    '類別\t具體品項 / 規格\t參考價格 (NTD)\t備註 / 參考通路',
    '顏彩套組\t6 色系列（蒼、翠、茜）\t約 $270\t部分網購通路售價',
    '\t12 / 18 / 24 / 36 色套組\t約 $525 – $1,679\t依色數不同',
    '水干繪具\t單色（962–997 系列，如 985 朱土、978 鶯）\t約 $225 – $390\t依色號定價不同',
    '\t12 色套組（20g）\t約 $1,337\t禾洛書屋蝦皮賣場特價參考',
    '天然岩繪具 (以 15g 13號為例)\t一般礦物 / 土色系（黑曜石末、紫雲末）\t約 $151\tTopline88 鳳凰品項參考價',
  ].join('\n');
  it('Tab 分隔：略過標題列；價格區間存最低與最高價；規格從品項或類別取出', () => {
    const rows = parsePriceTable(T);
    expect(rows.map((r) => [r.product, r.spec, r.price, r.maxPrice])).toEqual([
      ['6 色系列（蒼、翠、茜）', '6色', '270', ''],
      ['12 / 18 / 24 / 36 色套組', '', '525', '1679'],
      ['單色（962–997 系列，如 985 朱土、978 鶯）', '', '225', '390'],
      ['12 色套組（20g）', '20g', '1337', ''],
      ['一般礦物 / 土色系（黑曜石末、紫雲末）', '15g', '151', ''],
    ]);
  });
  it('Markdown 表格、空白分隔、「品名 價格」一行；沒有價格的列略過', () => {
    expect(parsePriceTable('| 品項 | 價格 |\n|---|---|\n| 珍珠奶茶 L | NT$60 |\n| 紅茶 | 35 元 |').map((r) => [r.product, r.price])).toEqual([['珍珠奶茶 L', '60'], ['紅茶', '35']]);
    expect(parsePriceTable('北海道五日遊  TWD 45,900 起\n說明文字沒有價格').map((r) => [r.product, r.price])).toEqual([['北海道五日遊', '45900']]);
    expect(parsePriceTable('')).toEqual([]);
  });
  it('最高價：需不低於價格', () => {
    expect(validatePrices([{ product: 'A', price: '525', maxPrice: '1,679' }]).prices).toEqual([{ product: 'A', price: 525, maxPrice: 1679 }]);
    expect(validatePrices([{ product: 'A', price: '525', maxPrice: '100' }]).error).toBe('「A」的最高價需不低於價格');
  });
});
