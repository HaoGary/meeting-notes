// 手動上傳截圖的格式、張數、大小檢查（API 層與上傳對話框共用；constants.js 會一併匯出）
export const MAX_MANUAL_SHOTS = 10;
export const MAX_MANUAL_MB = 10;
export const MANUAL_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
export function validateManualFiles(files, existing = 0, max = MAX_MANUAL_SHOTS) {
  if (!files.length) return '請選擇要上傳的截圖';
  if (existing + files.length > max) return max === MAX_MANUAL_SHOTS ? `每個網站最多 ${max} 張手動截圖（已有 ${existing} 張）` : `每個比較對象最多 ${max} 張截圖（已有 ${existing} 張）`;
  const bad = files.find((f) => !MANUAL_TYPES[f.type]);
  if (bad) return `「${bad.name}」格式不支援，只能上傳 PNG、JPG、WebP`;
  const big = files.find((f) => f.size > MAX_MANUAL_MB * 1024 * 1024);
  if (big) return `「${big.name}」超過 ${MAX_MANUAL_MB}MB`;
  return null;
}

// 手動輸入價格（與資料庫 ca_manual_prices 相同的檢查）：空白列略過；回傳 { prices, error }
export const MAX_PRICES = 50;
export function validatePrices(rows = []) {
  const num = (v) => { const t = String(v ?? '').replace(/[,\s]/g, ''); return t === '' ? null : Number(t); };
  const filled = rows.filter((r) => [r.product, r.spec, r.price, r.maxPrice, r.originalPrice].some((v) => String(v ?? '').trim()));
  if (filled.length > MAX_PRICES) return { prices: [], error: `價格最多 ${MAX_PRICES} 筆` };
  const prices = [];
  for (const [i, r] of filled.entries()) {
    const product = String(r.product || '').trim(); const spec = String(r.spec || '').trim();
    if (!product) return { prices: [], error: `第 ${i + 1} 筆請填寫商品名稱` };
    if (product.length > 60) return { prices: [], error: '商品名稱最多 60 字' };
    if (spec.length > 30) return { prices: [], error: '規格最多 30 字' };
    const price = num(r.price); const max = num(r.maxPrice); const orig = num(r.originalPrice);
    if (!Number.isFinite(price) || price < 1 || price > 10_000_000) return { prices: [], error: `「${product}」的價格需介於 1～10,000,000` };
    if (max != null && (!Number.isFinite(max) || max < price || max > 10_000_000)) return { prices: [], error: `「${product}」的最高價需不低於價格` };
    if (orig != null && (!Number.isFinite(orig) || orig < price || orig > 10_000_000)) return { prices: [], error: `「${product}」的原價需不低於價格` };
    prices.push({ product, ...(spec ? { spec } : {}), price, ...(max != null && max > price ? { maxPrice: max } : {}), ...(orig != null ? { originalPrice: orig } : {}) });
  }
  return { prices, error: null };
}

// 貼上價格表：從網頁表格或試算表複製（Tab 分隔），也支援 Markdown 表格、兩個以上空白分隔、「品名 價格」一行
// - 價格欄：第一個有金額的欄位；「約 $525 – $1,679」存最低價與最高價
// - 品項：價格欄前一欄；類別（第一欄）空白時沿用上一列；規格從品項或類別取出（容量、重量、色數、入數、天數）
const AMOUNT_CELL = /(?:NT\$|NTD|TWD|＄|\$|約)\s*[\d,]+|[\d,]+\s*元|^\s*[\d,]+(?:\.\d+)?\s*(?:[-–—~～]\s*[\d,]+)?\s*(?:起)?\s*$/;
const SPEC_RULES = [/\d+(?:\.\d+)?\s*(?:ml|mL|ML|cc|公升|kg|公斤|g|公克)(?![a-z])/i, /\d+\s*(?:色|入|片|顆|包|盒|罐)/, /\d+\s*(?:日|天)/, /(?:^|[\s｜|（(])(XL|L|M|S|大杯|中杯|小杯)(?=$|[\s）)])/];
const specFrom = (t) => {
  if (/\d+\s*\/\s*\d+/.test(t)) return ''; // 「12 / 18 / 24 色」這類多種規格：不取
  for (const re of SPEC_RULES) { const m = String(t || '').match(re); if (m) return (m[1] || m[0]).replace(/\s+/g, ''); }
  return '';
};
export function parsePriceTable(text) {
  const out = []; let category = '';
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\u00a0/g, ' ');
    if (!line.trim() || /^\s*\|?\s*:?-{2,}/.test(line)) continue;
    let cells;
    if (line.includes('\t')) cells = line.split('\t');
    else if (line.includes('|')) cells = line.replace(/^\s*\||\|\s*$/g, '').split('|');
    else if (/\S\s{2,}\S/.test(line)) cells = line.trim().split(/\s{2,}/);
    else { const m = line.trim().match(/^(.*?)\s+((?:NT\$|NTD|TWD|＄|\$|約)?\s*[\d,]+(?:\s*[-–—~～]\s*(?:\$)?[\d,]+)?\s*(?:元)?\s*(?:起)?)$/); cells = m ? [m[1], m[2]] : [line.trim()]; }
    cells = cells.map((c) => c.trim());
    const pi = cells.findIndex((c, i) => i > 0 && AMOUNT_CELL.test(c));
    if (pi < 1) continue;
    const nums = (cells[pi].match(/\d[\d,]*(?:\.\d+)?/g) || []).map((x) => Number(x.replace(/,/g, ''))).filter((n) => n >= 1);
    if (!nums.length) continue;
    const before = cells.slice(0, pi);
    if (before.length >= 2 && before[0]) category = before[0];
    const item = (before.length >= 2 ? before[before.length - 1] : before[0]) || (before.length >= 2 ? before[0] : '');
    if (!item) continue;
    const spec = specFrom(item) || (before.length >= 2 ? specFrom(category) : '');
    const [low, high] = nums;
    out.push({ product: item.slice(0, 60), spec: spec.slice(0, 30), price: String(low), maxPrice: high && high > low ? String(high) : '', originalPrice: '' });
  }
  return out;
}
