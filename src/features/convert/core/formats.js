// 多媒體轉檔中心：格式、類別與可轉換的組合（UI 與轉檔模組共用的單一資料來源）

export const FORMATS = {
  // 文件
  pdf: { label: 'PDF', ext: 'pdf', mime: 'application/pdf', category: 'document' },
  docx: { label: 'DOCX', ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', category: 'document' },
  xlsx: { label: 'XLSX', ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', category: 'document' },
  csv: { label: 'CSV', ext: 'csv', mime: 'text/csv', category: 'document' },
  txt: { label: 'TXT', ext: 'txt', mime: 'text/plain', category: 'document' },
  // 圖片
  jpg: { label: 'JPG', ext: 'jpg', mime: 'image/jpeg', category: 'image' },
  png: { label: 'PNG', ext: 'png', mime: 'image/png', category: 'image' },
  webp: { label: 'WEBP', ext: 'webp', mime: 'image/webp', category: 'image' },
  gif: { label: 'GIF', ext: 'gif', mime: 'image/gif', category: 'image' },
  // 影片
  mp4: { label: 'MP4', ext: 'mp4', mime: 'video/mp4', category: 'video' },
  mov: { label: 'MOV', ext: 'mov', mime: 'video/quicktime', category: 'video' },
  avi: { label: 'AVI', ext: 'avi', mime: 'video/x-msvideo', category: 'video' },
  webm: { label: 'WEBM', ext: 'webm', mime: 'video/webm', category: 'video' },
  // 音訊
  mp3: { label: 'MP3', ext: 'mp3', mime: 'audio/mpeg', category: 'audio' },
  wav: { label: 'WAV', ext: 'wav', mime: 'audio/wav', category: 'audio' },
  aac: { label: 'AAC', ext: 'aac', mime: 'audio/aac', category: 'audio' },
  m4a: { label: 'M4A', ext: 'm4a', mime: 'audio/mp4', category: 'audio' },
  ogg: { label: 'OGG', ext: 'ogg', mime: 'audio/ogg', category: 'audio' },
};

const MB = 1024 * 1024;

export const CATEGORIES = [
  {
    key: 'document', label: '文件', inputs: ['pdf', 'docx', 'xlsx', 'csv', 'txt'], maxSize: 50 * MB,
    // 只列出真的做得到的轉換（DOCX → PDF 為簡易排版，見 TARGET_NOTES）
    targets: { pdf: ['txt'], docx: ['pdf', 'txt'], xlsx: ['csv', 'pdf', 'txt'], csv: ['xlsx', 'pdf'], txt: ['pdf', 'docx'] },
  },
  {
    key: 'image', label: '圖片', inputs: ['jpg', 'png', 'webp', 'gif'], maxSize: 50 * MB,
    targets: Object.fromEntries(['jpg', 'png', 'webp', 'gif'].map((f) => [f, ['jpg', 'png', 'webp', 'gif']])),
  },
  {
    key: 'video', label: '影片', inputs: ['mp4', 'mov', 'avi', 'webm'], maxSize: 500 * MB,
    targets: Object.fromEntries(['mp4', 'mov', 'avi', 'webm'].map((f) => [f, ['mp4', 'mov', 'avi', 'webm']])),
  },
  {
    key: 'audio', label: '音訊', inputs: ['mp3', 'wav', 'aac', 'm4a', 'ogg'], maxSize: 200 * MB,
    targets: Object.fromEntries(['mp3', 'wav', 'aac', 'm4a', 'ogg'].map((f) => [f, ['mp3', 'wav', 'aac', 'm4a', 'ogg']])),
  },
];
export const categoryOf = (key) => CATEGORIES.find((c) => c.key === key);

// 特定轉換的提醒（顯示在目標格式下方）
export const TARGET_NOTES = {
  'docx>pdf': '簡易排版：保留標題、段落、清單、表格與圖片，頁首頁尾與複雜版面可能不同。',
  'xlsx>pdf': '以表格輸出儲存格內容，不保留 Excel 的框線、底色與合併儲存格。',
  'csv>pdf': '以表格輸出，欄位很多時會自動縮小字級。',
  'pdf>txt': '擷取 PDF 的文字層；掃描檔（圖片）沒有文字可擷取。',
  'xlsx>txt': '以 Tab 分隔欄位，可直接貼到其他試算表。',
};

// 影片 AVI 需要 FFmpeg（約 31 MB，首次使用時下載），音訊除了轉 WAV 以外也使用 FFmpeg
export const usesFfmpeg = (category, src, target) =>
  (category === 'video' && (src === 'avi' || target === 'avi')) || (category === 'audio' && target !== 'wav');

export const fmtBytes = (n) => {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < MB) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  if (n < 1024 * MB) return `${(n / MB).toFixed(n < 10 * MB ? 2 : 1).replace(/\.0+$/, '')} MB`;
  return `${(n / 1024 / MB).toFixed(2)} GB`;
};
export const fmtDuration = (sec) => {
  if (!Number.isFinite(sec)) return '—';
  const s = Math.round(sec); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
};
export const baseName = (name) => name.replace(/\.[^.]+$/, '') || 'file';
export const outputName = (name, ext) => `${baseName(name)}.${ext}`;
