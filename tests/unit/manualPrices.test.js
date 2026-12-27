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
