// 市場數據「匯率與原物料」：黃金（世界銀行商品價格 Pink Sheet，CC BY 4.0，可商用、需註明出處，不需金鑰）
// FinMind 暫停期間取代 FinMind GoldPrice；每月一筆（月平均價，美元／金衡盎司），點的日期為該月 1 日
// 來源檔：Commodity Markets 頁面上的「CMO-Historical-Data-Monthly.xlsx」（工作表 Monthly Prices，A 欄為 1960M01 格式）
//   下載網址每年會換路徑 → 先從 Commodity Markets 頁面找連結，找不到才用已知網址
// 只在資料庫缺少上個月時才下載（每月初公布上月，公布前每天最多試一次）；不推估、不補值
// xlsx 為 zip 格式：以 Node 內建 zlib 解壓縮需要的 3 個檔案，不另外安裝套件
import { inflateRawSync } from 'node:zlib';

export const WB_PAGE = 'https://www.worldbank.org/en/research/commodity-markets';
export const WB_FALLBACK = 'https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Historical-Data-Monthly.xlsx';
export const WB_HOSTS = ['www.worldbank.org', 'thedocs.worldbank.org'];
export const GOLD_SOURCE = '世界銀行 商品價格（Pink Sheet）';
const MAX_BYTES = 40 * 1024 * 1024;

// ── 最小 xlsx 讀取：zip 中央目錄 → 指定檔案內容 ──
export function unzipFiles(buf, names) {
  const b = Buffer.from(buf); const out = {};
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('不是有效的 xlsx（zip）檔');
  let p = b.readUInt32LE(eocd + 16); const n = b.readUInt16LE(eocd + 10);
  for (let k = 0; k < n; k++) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw new Error('xlsx 目錄格式不符');
    const method = b.readUInt16LE(p + 10); const size = b.readUInt32LE(p + 20);
    const nameLen = b.readUInt16LE(p + 28); const extraLen = b.readUInt16LE(p + 30); const commentLen = b.readUInt16LE(p + 32);
    const local = b.readUInt32LE(p + 42); const name = b.toString('utf8', p + 46, p + 46 + nameLen);
    if (names.includes(name)) {
      const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
      const data = b.subarray(start, start + size);
      out[name] = (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
const unxml = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const texts = (xml) => [...String(xml).matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unxml(m[1])).join('');

// 工作表 → { 列號: { 欄字母: 文字 } }
export function readSheet(buf, sheetName) {
  const base = unzipFiles(buf, ['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml']);
  const sheet = [...String(base['xl/workbook.xml'] || '').matchAll(/<sheet\b[^>]*>/g)].map((m) => m[0])
    .find((t) => unxml(/name="([^"]*)"/.exec(t)?.[1] || '') === sheetName);
  if (!sheet) throw new Error(`xlsx 找不到工作表「${sheetName}」`);
  const rid = /r:id="([^"]+)"/.exec(sheet)?.[1];
  const rel = [...String(base['xl/_rels/workbook.xml.rels'] || '').matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`Id="${rid}"`));
  const target = /Target="([^"]+)"/.exec(rel || '')?.[1];
  if (!target) throw new Error('xlsx 工作表對應不符');
  const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  const xml = unzipFiles(buf, [path])[path];
  if (!xml) throw new Error('xlsx 讀不到工作表內容');
  const shared = [...String(base['xl/sharedStrings.xml'] || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  const rows = {};
  for (const m of xml.matchAll(/<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const [, col, row, attrs, body = ''] = m;
    const t = /t="([^"]+)"/.exec(attrs)?.[1];
    const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
    const val = t === 's' ? shared[Number(v)] : t === 'inlineStr' ? texts(body) : v != null ? unxml(v) : '';
    (rows[row] ||= {})[col] = String(val ?? '').trim();
  }
  return rows;
}

// Monthly Prices：找「Gold」欄，A 欄為 YYYYMmm；非數值（…、空白）略過
export function goldMonthly(buf, from) {
  const rows = readSheet(buf, 'Monthly Prices');
  let col = null;
  for (const r of Object.values(rows)) { const hit = Object.entries(r).find(([, v]) => /^gold$/i.test(v)); if (hit) { col = hit[0]; break; } }
  if (!col) throw new Error('世界銀行資料找不到「Gold」欄（可能已改版）');
  const out = [];
  for (const r of Object.values(rows)) {
    const m = /^(\d{4})M(\d{2})$/.exec(r.A || ''); const v = r[col];
    if (!m || !/^\d+(\.\d+)?$/.test(v || '')) continue;
    const date = `${m[1]}-${m[2]}-01`;
    if (from && date < from) continue;
    out.push({ key: 'gold', date, value: Math.round(Number(v) * 100) / 100, source: GOLD_SOURCE, extra: { src: 'wb', period: `${m[1]}-${m[2]}` } });
  }
  if (!out.length && !from) throw new Error('世界銀行資料沒有黃金月價格（可能已改版）');
  return out;
}

const allowed = (url) => { const u = new URL(url); return u.protocol === 'https:' && WB_HOSTS.includes(u.hostname); };
async function get(url, deps, asBuffer) {
  if (!allowed(url)) throw new Error('只允許連線世界銀行官方網站');
  for (let i = 0; ; i++) {
    let res = null;
    try { res = await deps.fetchImpl(url, { signal: AbortSignal.timeout(60_000), redirect: 'follow' }); } catch { res = null; }
    if (res?.ok) {
      if (res.url && !allowed(res.url)) throw new Error('世界銀行網址轉到其他網站，已停止');
      if (!asBuffer) return await res.text();
      const ab = await res.arrayBuffer();
      if (ab.byteLength > MAX_BYTES) throw new Error('世界銀行檔案過大');
      return ab;
    }
    if (i === 0 && (!res || res.status >= 500)) { await deps.sleep?.(2000); continue; }
    throw new Error(res ? `世界銀行回應 HTTP ${res.status}` : '無法連線世界銀行');
  }
}

export const firstOfPrevMonth = (today) => { const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 10); };

export async function syncGold({ db, deps, today }) {
  const last = await db.seriesLatest('gold', GOLD_SOURCE);
  if (last && last >= firstOfPrevMonth(today)) return { rows: 0, skipped: true };
  let url = WB_FALLBACK;
  try { url = /https:\/\/thedocs\.worldbank\.org\/[^"'\s<>]+CMO-Historical-Data-Monthly\.xlsx/.exec(await get(WB_PAGE, deps, false))?.[0] || WB_FALLBACK; } catch { url = WB_FALLBACK; }
  const from = last ? null : new Date(Date.parse(`${today}T00:00:00Z`) - 1095 * 864e5).toISOString().slice(0, 7) + '-01';
  const out = goldMonthly(await get(url, deps, true), from || new Date(Date.parse(`${last}T00:00:00Z`) - 93 * 864e5).toISOString().slice(0, 10));
  if (out.length) await db.upsert('mi_series', out, 'key,date');
  return { rows: out.length, latest: out[out.length - 1]?.date || last, url };
}
