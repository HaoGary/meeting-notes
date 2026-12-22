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
