// 自動辨識檔案格式：讀取檔頭的「魔術數字」判斷實際格式，不只看副檔名
// （副檔名被改過也辨識得出來；辨識不出來時才退回副檔名）
import { FORMATS } from './formats';

const EXT_ALIAS = { jpeg: 'jpg', jpe: 'jpg', qt: 'mov', oga: 'ogg', opus: 'ogg', m4v: 'mp4' };
export const extFormat = (name = '') => {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const f = EXT_ALIAS[ext] || ext;
  return FORMATS[f] ? f : null;
};

const ascii = (b, start, len) => String.fromCharCode(...b.subarray(start, start + len));
const has = (b, text) => {
  const t = new TextEncoder().encode(text);
  outer: for (let i = 0; i <= b.length - t.length; i += 1) {
    for (let j = 0; j < t.length; j += 1) if (b[i + j] !== t[j]) continue outer;
    return true;
  }
  return false;
};

async function readSlice(file, start, end) {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

// 回傳 { format, byExt, mismatch, unknown }
export async function detectFormat(file) {
  const byExt = extFormat(file.name);
  const head = await readSlice(file, 0, 4100);
  const b = head;
  let format = null;

  if (b.length >= 4 && ascii(b, 0, 1024).includes('%PDF')) format = 'pdf';
  else if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') format = 'png';
  else if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) format = 'jpg';
  else if (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a') format = 'gif';
  else if (ascii(b, 0, 4) === 'RIFF') {
    const kind = ascii(b, 8, 4);
    format = kind === 'WEBP' ? 'webp' : kind === 'WAVE' ? 'wav' : kind === 'AVI ' ? 'avi' : null;
  } else if (ascii(b, 4, 4) === 'ftyp') {
    const brand = ascii(b, 8, 4);
    const compat = ascii(b, 16, Math.min(32, b.length - 16));
    if (brand === 'qt  ') format = 'mov';
    else if (/^M4[AB] /.test(brand) || (byExt === 'm4a' && !/M4V/.test(brand))) format = 'm4a';
    else format = byExt === 'mov' && compat.includes('qt  ') ? 'mov' : 'mp4';
  } else if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    format = has(b.subarray(0, 64), 'webm') ? 'webm' : null; // MKV 不在支援清單
  } else if (ascii(b, 0, 4) === 'OggS') format = 'ogg';
  else if (ascii(b, 0, 3) === 'ID3') format = byExt === 'aac' ? 'aac' : 'mp3';
  else if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) format = 'aac'; // ADTS
  else if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) format = 'mp3'; // MPEG audio frame
  else if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) {
    // ZIP：Office 文件看裡面的檔案名稱（開頭與結尾的中央目錄都找）
    const tail = await readSlice(file, Math.max(0, file.size - 65536), file.size);
    const look = (t) => has(head, t) || has(tail, t);
    format = look('word/') ? 'docx' : look('xl/') ? 'xlsx' : null;
  } else if (isText(b) && (!byExt || byExt === 'csv' || byExt === 'txt')) {
    // 純文字：副檔名是圖片、影音等二進位格式時不當成文字（內容與副檔名不符，視為無法辨識）
    format = byExt === 'csv' ? 'csv' : byExt === 'txt' ? 'txt' : looksLikeCsv(b) ? 'csv' : 'txt';
  }

  return { format, byExt, mismatch: !!(format && byExt && format !== byExt && !(format === 'mp4' && byExt === 'm4a')), unknown: !format };
}

function isText(b) {
  if (!b.length) return true;
  let ctrl = 0;
  for (let i = 0; i < b.length; i += 1) {
    const c = b[i];
    if (c === 0) return false;
    if (c < 9 || (c > 13 && c < 32)) ctrl += 1;
  }
  return ctrl / b.length < 0.02;
}
function looksLikeCsv(b) {
  const lines = new TextDecoder('utf-8').decode(b).split(/\r?\n/).filter(Boolean).slice(0, 5);
  if (lines.length < 2) return false;
  const n = (l) => (l.match(/,/g) || []).length;
  return n(lines[0]) > 0 && lines.every((l) => n(l) === n(lines[0]));
}
