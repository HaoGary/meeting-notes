import { describe, it, expect } from 'vitest';
import { BOT_NAMES, changeOf, convert, fmtRate, quoteOf, seriesOf } from '../../src/features/fx/fx';

const usd = { cb: 32.1, cs: 32.7, sb: 32.45, ss: 32.6 };
describe('匯率資訊：方向、換算與漲跌（程式計算）', () => {
  it('現金／即期：銀行買入、銀行賣出；無報價為 null', () => {
    expect(quoteOf(usd, 'spot')).toEqual({ buy: 32.45, sell: 32.6 });
    expect(quoteOf(usd, 'cash')).toEqual({ buy: 32.1, sell: 32.7 });
    expect(quoteOf({ cb: 0.0208, cs: 0.0247, sb: null, ss: null }, 'spot')).toEqual({ buy: null, sell: null });
    expect(quoteOf(null, 'spot')).toEqual({ buy: null, sell: null });
  });
  it('換算：台幣換外幣用銀行賣出（除）、外幣換台幣用銀行買入（乘）；沒有報價回傳 null', () => {
    expect(convert(10000, 'twd2fx', usd, 'spot')).toEqual({ value: 306.75, rate: 32.6, side: 'sell' });
    expect(convert(100, 'fx2twd', usd, 'cash')).toEqual({ value: 3210, rate: 32.1, side: 'buy' });
    expect(convert(100, 'fx2twd', { cb: null, cs: 1, sb: null, ss: null }, 'cash').value).toBeNull();
    expect(convert(-5, 'fx2twd', usd, 'cash').value).toBeNull();
    expect(convert(1000, 'twd2fx', { ss: 0.2138 }, 'spot').value).toBe(4677.27);
  });
  it('漲跌：以銀行賣出價和前一營業日比較；前一日缺值回傳 null', () => {
    expect(changeOf(usd, { cb: 32.0, cs: 32.6, sb: 32.35, ss: 32.5 }, 'spot')).toEqual({ diff: 0.1, pct: 0.31 });
    expect(changeOf(usd, null, 'spot')).toBeNull();
    expect(changeOf({ ss: null }, { ss: 1 }, 'spot')).toBeNull();
  });
  it('走勢：依現金／即期取銀行賣出，沒有報價的日子略過（不補值）', () => {
    const pts = seriesOf([['2027-01-01', usd], ['2027-01-02', { ss: null, cs: 32.8 }]], 'spot');
    expect(pts).toEqual([['2027-01-01', 32.6]]);
  });
  it('幣別中文名稱；匯率照公布位數顯示', () => { expect(BOT_NAMES.JPY).toBe('日圓'); expect(fmtRate(31.565)).toBe('31.565'); expect(fmtRate(31.24)).toBe('31.24'); expect(fmtRate(0.00205)).toBe('0.00205'); expect(fmtRate(null)).toBe('—'); });
});
