// 文字檔編碼：自動判斷 UTF-8（含 BOM）、UTF-16、Big5（台灣常見的 Excel 匯出 CSV）
export function decodeText(buffer, encoding = 'auto') {
  const b = new Uint8Array(buffer);
  if (encoding !== 'auto') return { text: new TextDecoder(encoding).decode(b).replace(/^﻿/, ''), encoding };
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { text: new TextDecoder('utf-8').decode(b.subarray(3)), encoding: 'utf-8' };
  if (b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(b.subarray(2)), encoding: 'utf-16le' };
  if (b[0] === 0xfe && b[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(b.subarray(2)), encoding: 'utf-16be' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(b), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('big5').decode(b), encoding: 'big5' };
  }
}
export const ENCODING_LABEL = { 'utf-8': 'UTF-8', 'utf-16le': 'UTF-16', 'utf-16be': 'UTF-16', big5: 'Big5（繁體中文）' };

// 取消：轉檔流程在各步驟之間檢查，被取消時丟出 AbortError
export function throwIfAborted(signal) {
  if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
}
export const isAbort = (e) => e?.name === 'AbortError';
// 讓出主執行緒，讓畫面有機會更新進度、處理取消
export const tick = () => new Promise((r) => setTimeout(r, 0));
