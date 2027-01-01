// 測試用臺灣銀行 CSV（欄位格式同官方 https://rate.bot.com.tw/xrt/flcsv/0/day）
export const HEAD_ZH = '幣別,匯率,現金,即期,遠期10天,遠期30天,遠期60天,遠期90天,遠期120天,遠期150天,遠期180天,匯率,現金,即期,遠期10天,遠期30天,遠期60天,遠期90天,遠期120天,遠期150天,遠期180天';
export const HEAD_EN = '\uFEFFCurrency,Rate,Cash,Spot,Forward-10Days,Forward-30Days,Forward-60Days,Forward-90Days,Forward-120Days,Forward-150Days,Forward-180Days,Rate,Cash,Spot,Forward-10Days,Forward-30Days,Forward-60Days,Forward-90Days,Forward-120Days,Forward-150Days,Forward-180Days';
export const row = (c: string, cb: string, sb: string, cs: string, ss: string, buy = '本行買入', sell = '本行賣出') =>
  [c, buy, cb, sb, '0', '0', '0', '0', '0', '0', '0', sell, cs, ss, '0', '0', '0', '0', '0', '0', '0'].join(',');
export const CSV = [HEAD_ZH, row('USD', '32.06000', '32.38200', '32.41000', '32.53200'), row('JPY', '0.20180', '0.20880', '0.21480', '0.21380'),
  row('KRW', '0.02080', '0.00000', '0.02470', '0.00000'), ''].join('\r\n');

