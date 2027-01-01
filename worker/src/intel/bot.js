// 市場數據「匯率與原物料」：臺灣銀行牌告匯率（rate.bot.com.tw 官方 CSV，不需金鑰、不使用 AI 或第三方服務）
// 取代暫停的 FinMind 匯率（FinMind 免費方案不含商用授權）；指標說明本來就是「臺灣銀行即期賣出匯率」
// 官方 CSV（/xrt/flcsv/0/day 當日、/xrt/flcsv/0/YYYY-MM-DD 指定日期）每列 21 欄：
//   [0]幣別 [1]本行買入 [2]現金 [3]即期 [4–10]遠期 [11]本行賣出 [12]現金 [13]即期 [14–20]遠期
//   表頭為中文（幣別,…）或英文（Currency,…），可能有 BOM；沒有報價的欄位為 0 → 存 null，不可當成 0
// 寫入 mi_series：key fx:<幣別>、每日一列；value 即期賣出，沒有即期的幣別（韓元）用現金賣出並標示 basis: cash
// extra 保留四種報價 { cb, cs, sb, ss }（畫面以此辨識臺灣銀行資料，同一指標的 FinMind／中央銀行舊資料不混入折線）
export const BOT_HOST = 'rate.bot.com.tw';
export const BOT_DAY_URL = `https://${BOT_HOST}/xrt/flcsv/0/day`;
export const botDateUrl = (date) => `https://${BOT_HOST}/xrt/flcsv/0/${date}`;
export const BOT_SOURCE = '臺灣銀行牌告匯率';
export const BACKFILL_DAYS = 1095; // 市場數據最長顯示 3 年
export const BACKFILL_PER_RUN = 40; // 每次同步最多回補 40 個平日（每筆間隔 0.5 秒，避免對官方網站造成負擔）

const BUY = new Set(['本行買入', 'Buying', '買入']);
const SELL = new Set(['本行賣出', 'Selling', '賣出']);
const num = (v) => { const s = String(v ?? '').trim(); if (!/^\d+(\.\d+)?$/.test(s)) return null; const n = Number(s); return Number.isFinite(n) && n > 0 ? n : null; };

// 解析 CSV；容許欄位加引號、幣別欄寫成「美金 (USD)」、買賣標記為中文或英文；格式不符的列略過
// 全部不符時丟錯，錯誤訊息附上實際的開頭內容（方便判斷官方是否改版或回傳網頁）
const cells = (line) => line.split(',').map((x) => x.trim().replace(/^"(.*)"$/, '$1').trim());
const snippet = (t) => String(t || '').replace(/\s+/g, ' ').slice(0, 80);
export function parseBotCsv(text) {
  const raw = String(text || '').replace(/^\uFEFF/, '');
  if (/^\s*</.test(raw)) throw new Error(`臺灣銀行回傳網頁而非 CSV（可能擋下連線）：${snippet(raw.replace(/<[^>]+>/g, ' '))}`);
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const head = cells(lines[0]);
  if (!/幣別|Currency/i.test(head[0] || '')) throw new Error(`臺灣銀行 CSV 表頭格式不符（可能已改版）：${snippet(lines[0])}`);
  const out = []; const seen = new Set(); let bad = 0;
  for (const line of lines.slice(1)) {
    const c = cells(line);
    const code = /(?:^|[^A-Z])([A-Z]{3})(?:[^A-Z]|$)/.exec(c[0] || '')?.[1];
    if (c.length < 14 || !code || (c[1] && !BUY.has(c[1])) || (c[11] && !SELL.has(c[11]))) { bad++; continue; }
    if (seen.has(code)) continue;
    const q = { code, cb: num(c[2]), sb: num(c[3]), cs: num(c[12]), ss: num(c[13]) };
    if ((q.cb != null && q.cs != null && q.cb > q.cs) || (q.sb != null && q.ss != null && q.sb > q.ss)) { bad++; continue; } // 買入不應高於賣出
    if (q.cb == null && q.cs == null && q.sb == null && q.ss == null) continue;
    seen.add(code); out.push(q);
  }
  if (!out.length && bad) throw new Error(`臺灣銀行 CSV 資料格式不符（可能已改版）：${snippet(lines[1])}`);
  return out;
}

// 文字編碼：先以 UTF-8 解碼；出現無法解碼的字元時改用 Big5（部分政府、銀行 CSV 為 Big5）
export function decodeCsv(buf) {
  const utf8 = new TextDecoder('utf-8').decode(buf);
  if (!utf8.includes('\uFFFD')) return utf8;
  try { return new TextDecoder('big5').decode(buf); } catch { return utf8; }
}

// 當日檔的掛牌時間：下載檔名（Content-Disposition）的 @YYYYMMDDHHmm；沒有時回傳 null（不自行推測日期）
export function quotedAtFrom(disposition) {
  const m = /@(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(String(disposition || ''));
  if (!m) return null;
  const at = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+08:00`);
  return Number.isFinite(at) ? { at, date: `${m[1]}-${m[2]}-${m[3]}` } : null;
}

export const tpeDate = (t = Date.now()) => new Date(t + 8 * 3600e3).toISOString().slice(0, 10);

export function toRows(quotes, date, codes) {
  return quotes.filter((q) => (!codes || codes.includes(q.code)) && (q.ss != null || q.cs != null)).map((q) => ({
    key: `fx:${q.code}`, date, value: q.ss ?? q.cs, source: BOT_SOURCE,
    extra: { cb: q.cb, cs: q.cs, sb: q.sb, ss: q.ss, ...(q.ss == null ? { basis: 'cash' } : {}) } }));
}

// 回補：近 3 年的平日中，資料庫沒有、也還沒確認無資料（國定假日）的日子，由近到遠最多 limit 天
export function backfillDates(have, noData, today, limit = BACKFILL_PER_RUN, days = BACKFILL_DAYS) {
  const out = []; const base = Date.parse(`${today}T00:00:00Z`);
  for (let i = 1; i <= days && out.length < limit; i++) {
    const d = new Date(base - i * 864e5); const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const s = d.toISOString().slice(0, 10);
    if (!have.has(s) && !noData.has(s)) out.push(s);
  }
  return out;
}

// 只連線臺灣銀行官方 HTTPS 網域；逾時 15 秒；連線中斷或 5xx 重試 1 次；不跟隨轉址
export async function fetchBot(url, { fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.hostname !== BOT_HOST) throw new Error('只允許連線臺灣銀行官方網站');
  for (let i = 0; ; i++) {
    let res = null;
    try { res = await fetchImpl(url, { headers: { Accept: 'text/csv', 'Accept-Language': 'zh-TW' }, signal: AbortSignal.timeout(15_000), redirect: 'error' }); } catch { res = null; }
    if (res?.ok) return { text: decodeCsv(new Uint8Array(await res.arrayBuffer())), disposition: res.headers?.get?.('content-disposition') ?? null };
    if (i === 0 && (!res || res.status >= 500)) { await sleep(2000); continue; }
    throw new Error(res ? `臺灣銀行回應 HTTP ${res.status}` : '無法連線臺灣銀行');
  }
}

// 同步：當日報價（有掛牌日期才寫入）→ 回補缺少的平日。無資料的日子記在本次同步紀錄 detail.noData，下次不再重抓
// db：upsert(table, rows, conflict)、seriesDates(key, source, from)、lastDetail(dataset)
export async function syncBot({ db, deps, codes, now = Date.now() }) {
  const fetchOpts = { fetchImpl: deps.fetchImpl, sleep: deps.sleep };
  const prev = (await db.lastDetail?.('fx_commodity').catch(() => null)) || {};
  const noData = new Set(Array.isArray(prev.noData) ? prev.noData : []);
  const today = tpeDate(now);
  let rows = 0; let date = null; let quotedAt = null;
  const { text, disposition } = await fetchBot(BOT_DAY_URL, fetchOpts);
  const quotes = parseBotCsv(text);
  if (!quotes.length) throw new Error('臺灣銀行 CSV 沒有資料');
  const q = quotedAtFrom(disposition);
  if (q) { date = q.date; quotedAt = q.at; const out = toRows(quotes, date, codes); await db.upsert('mi_series', out, 'key,date'); rows += out.length; }
  await deps.touch?.();
  const have = await db.seriesDates('fx:USD', BOT_SOURCE, tpeDate(now - (BACKFILL_DAYS + 5) * 864e5));
  if (date) have.add(date);
  let backfilled = 0; let backfillError = null;
  for (const d of backfillDates(have, noData, today)) {
    await deps.sleep?.(500);
    try {
      const out = toRows(parseBotCsv((await fetchBot(botDateUrl(d), fetchOpts)).text), d, codes);
      if (out.length) { await db.upsert('mi_series', out, 'key,date'); rows += out.length; backfilled++; } else noData.add(d);
    } catch (e) { backfillError = `${d}：${e.message}`; break; } // 回補失敗不影響當日資料，下次再試
    await deps.touch?.();
  }
  return { rows, date, quotedAt, currencies: quotes.length, backfilled, backfillError, oldest: [...have].sort()[0] || date,
    noData: [...noData].sort().slice(-400) };
}
