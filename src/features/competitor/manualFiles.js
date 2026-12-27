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
export const MAX_PRICES = 10;
export function validatePrices(rows = []) {
  const num = (v) => { const t = String(v ?? '').replace(/[,\s]/g, ''); return t === '' ? null : Number(t); };
  const filled = rows.filter((r) => [r.product, r.spec, r.price, r.originalPrice].some((v) => String(v ?? '').trim()));
  if (filled.length > MAX_PRICES) return { prices: [], error: `價格最多 ${MAX_PRICES} 筆` };
  const prices = [];
  for (const [i, r] of filled.entries()) {
    const product = String(r.product || '').trim(); const spec = String(r.spec || '').trim();
    if (!product) return { prices: [], error: `第 ${i + 1} 筆請填寫商品名稱` };
    if (product.length > 60) return { prices: [], error: '商品名稱最多 60 字' };
    if (spec.length > 30) return { prices: [], error: '規格最多 30 字' };
    const price = num(r.price); const orig = num(r.originalPrice);
    if (!Number.isFinite(price) || price < 1 || price > 10_000_000) return { prices: [], error: `「${product}」的價格需介於 1～10,000,000` };
    if (orig != null && (!Number.isFinite(orig) || orig < price || orig > 10_000_000)) return { prices: [], error: `「${product}」的原價需不低於價格` };
    prices.push({ product, ...(spec ? { spec } : {}), price, ...(orig != null ? { originalPrice: orig } : {}) });
  }
  return { prices, error: null };
}
