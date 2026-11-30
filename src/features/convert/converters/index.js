// 依類別載入對應的轉檔模組（各模組與其套件都是用到時才下載）
const loaders = {
  document: () => import('./document'),
  image: () => import('./image'),
  video: () => import('./media'),
  audio: () => import('./media'),
};

export async function analyzeFile(category, file, format) {
  const m = await loaders[category]();
  if (category === 'document') return m.analyzeDocument(file, format);
  if (category === 'image') return m.analyzeImage(file);
  return m.analyzeMedia(file);
}

export async function convertFile(category, args) {
  const m = await loaders[category]();
  if (category === 'document') return m.convertDocument(args);
  if (category === 'image') return m.convertImage(args);
  if (category === 'video') return m.convertVideo(args);
  return m.convertAudio(args);
}
