// 臺灣銀行牌告匯率：CSV 解析、驗證、比對與回補規劃（純函式，無網路與資料庫，方便測試）
// 官方 CSV（https://rate.bot.com.tw/xrt/flcsv/0/day、/xrt/flcsv/0/YYYY-MM-DD）每列 21 欄：
//   [0]幣別 [1]匯率（本行買入／Buying） [2]現金 [3]即期 [4–10]遠期 10～180 天
//   [11]匯率（本行賣出／Selling） [12]現金 [13]即期 [14–20]遠期 10～180 天
//   表頭依語系為中文（幣別,匯率,現金,即期,…）或英文（Currency,Rate,Cash,Spot,…），檔案開頭可能有 BOM
//   沒有報價的欄位為 0（例如部分幣別沒有現金或即期）→ 存成 null，不可當成 0
export const BOT_HOST = 'rate.bot.com.tw';
export const BOT_DAY_URL = `https://${BOT_HOST}/xrt/flcsv/0/day`;
export const botDateUrl = (date: string) => `https://${BOT_HOST}/xrt/flcsv/0/${date}`;
export const SOURCE = '臺灣銀行牌告匯率';

export type Quote = { code: string; cb: number | null; cs: number | null; sb: number | null; ss: number | null };

const BUY = new Set(['本行買入', 'Buying']);
const SELL = new Set(['本行賣出', 'Selling']);
const num = (v: string | undefined): number | null => {
  const s = String(v ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
};

// 解析 CSV；格式不符（欄數、買賣標記、幣別代碼）的列略過；全部不符時丟錯（可能官方改版）
export function parseBotCsv(text: string): Quote[] {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const head = lines[0].split(',').map((x) => x.trim());
  if (!/^(幣別|Currency)$/.test(head[0] || '')) throw new Error('臺灣銀行 CSV 表頭格式不符（可能已改版）');
  const out: Quote[] = []; const seen = new Set<string>(); let bad = 0;
  for (const line of lines.slice(1)) {
    const c = line.split(',').map((x) => x.trim());
    if (c.length < 14 || !/^[A-Z]{3}$/.test(c[0]) || !BUY.has(c[1]) || !SELL.has(c[11])) { bad++; continue; }
    if (seen.has(c[0])) continue;
    const q = { code: c[0], cb: num(c[2]), sb: num(c[3]), cs: num(c[12]), ss: num(c[13]) };
    // 合理性：同一種匯率，銀行買入不應高於賣出
    if ((q.cb != null && q.cs != null && q.cb > q.cs) || (q.sb != null && q.ss != null && q.sb > q.ss)) { bad++; continue; }
    if (q.cb == null && q.cs == null && q.sb == null && q.ss == null) continue;
    seen.add(c[0]); out.push(q);
  }
  if (!out.length && bad) throw new Error('臺灣銀行 CSV 資料格式不符（可能已改版）');
  return out;
}

// 掛牌時間：下載檔名（Content-Disposition）若帶有 @YYYYMMDDHHmm 就取用；沒有時回傳 null（不自行推測）
export function quotedAtFrom(disposition: string | null): { at: number; date: string } | null {
  const m = /@(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(String(disposition || ''));
  if (!m) return null;
  const at = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+08:00`);
  return Number.isFinite(at) ? { at, date: `${m[1]}-${m[2]}-${m[3]}` } : null;
}

export const tpeDate = (t = Date.now()) => new Date(t + 8 * 3600e3).toISOString().slice(0, 10);

export type Row = { key: string; date: string; value: number; extra: Record<string, unknown>; source: string };
export function toRows(quotes: Quote[], date: string, at: number | null): Row[] {
  return quotes.map((q) => ({ key: `bot:${q.code}`, date, value: (q.ss ?? q.cs ?? q.sb ?? q.cb) as number,
    extra: { cb: q.cb, cs: q.cs, sb: q.sb, ss: q.ss, at }, source: SOURCE }));
}

// 與資料庫最新一筆比較：四種報價都相同就不寫入（假日官方沿用前一營業日報價，也不會被當成新的一天）
export const sameQuote = (a: Record<string, unknown> | null | undefined, q: Quote) =>
  !!a && ['cb', 'cs', 'sb', 'ss'].every((k) => (a[k] ?? null) === (q[k as keyof Quote] ?? null));

// 回補：近 365 天的平日中，資料庫沒有、也還沒確認無資料的日子，由近到遠最多 limit 天
export function backfillDates(have: Set<string>, noData: Set<string>, today: string, limit = 6, days = 365): string[] {
  const out: string[] = [];
  const base = Date.parse(`${today}T00:00:00Z`);
  for (let i = 1; i <= days && out.length < limit; i++) {
    const d = new Date(base - i * 864e5); const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const s = d.toISOString().slice(0, 10);
    if (!have.has(s) && !noData.has(s)) out.push(s);
  }
  return out;
}
