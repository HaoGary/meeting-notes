// 匯率資訊：CSV 解析、掛牌時間、比對、回補與同步流程（不連網，以假的 fetch 與資料庫測試）
import { assert, assertEquals, assertMatch, assertRejects, assertThrows } from './assert.ts';
import { backfillDates, parseBotCsv, quotedAtFrom, sameQuote, toRows } from './bot.ts';

import { CSV, HEAD_EN, HEAD_ZH, row } from './fixtures.ts';

Deno.test('解析：中文與英文表頭、BOM；無報價存 null 不填 0', () => {
  const q = parseBotCsv(CSV);
  assertEquals(q.map((x) => x.code), ['USD', 'JPY', 'KRW']);
  assertEquals(q[0], { code: 'USD', cb: 32.06, sb: 32.382, cs: 32.41, ss: 32.532 });
  assertEquals(q[2].sb, null); assertEquals(q[2].ss, null);
  const en = parseBotCsv([HEAD_EN, row('EUR', '36.1', '36.6', '37.4', '37.0', 'Buying', 'Selling')].join('\n'));
  assertEquals(en[0].code, 'EUR');
});

Deno.test('驗證：幣別代碼、買賣標記、欄數、買入高於賣出的列略過；全部不符或表頭不符丟錯', () => {
  const q = parseBotCsv([HEAD_ZH, row('usd', '1', '1', '2', '2'), row('USD', '33', '33', '32', '32'), 'JPY,本行買入,0.2', row('HKD', '4.0', '4.1', '4.2', '4.15')].join('\n'));
  assertEquals(q.map((x) => x.code), ['HKD']);
  assertThrows(() => parseBotCsv([HEAD_ZH, 'JPY,本行買入,0.2'].join('\n')), Error, '格式不符');
  assertThrows(() => parseBotCsv('<html>error</html>'), Error, '表頭');
  assertEquals(parseBotCsv(''), []);
});

Deno.test('掛牌時間：檔名 @YYYYMMDDHHmm 轉台北時間；沒有就回傳 null', () => {
  assertEquals(quotedAtFrom('attachment; filename=ExchangeRate@202701021030.csv'), { at: Date.parse('2027-01-02T10:30:00+08:00'), date: '2027-01-02' });
  assertEquals(quotedAtFrom('attachment; filename=rate.csv'), null);
  assertEquals(quotedAtFrom(null), null);
});

Deno.test('比對與列：四種報價都相同才視為相同；value 取即期賣出，沒有時用現金賣出', () => {
  const [usd, , krw] = parseBotCsv(CSV);
  assert(sameQuote({ cb: 32.06, cs: 32.41, sb: 32.382, ss: 32.532, at: 1 }, usd));
  assert(!sameQuote({ cb: 32.06, cs: 32.41, sb: 32.382, ss: 32.5 }, usd));
  assert(!sameQuote(null, usd));
  const rows = toRows([usd, krw], '2027-01-04', null);
  assertEquals(rows[0].value, 32.532); assertEquals(rows[1].value, 0.0247); assertEquals(rows[1].extra.ss, null);
});

Deno.test('回補：近一年缺少的平日、由近到遠、略過週末與已確認無資料的日子', () => {
  const d = backfillDates(new Set(['2027-01-01']), new Set(['2026-12-31']), '2027-01-04', 3);
  assertEquals(d, ['2026-12-30', '2026-12-29', '2026-12-28']); // 01-03、01-02 週末；01-01 已有；12-31 無資料
});
