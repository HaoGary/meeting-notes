// Agent 輸入資料包：挑選關鍵頁、整理頁面文字摘要、裁切截圖
// Agent 只會拿到這裡整理的已擷取資料，不會自行連網
import sharp from 'sharp';

const PRIORITY = ['home', 'listing', 'detail', 'form', 'contact', 'article', 'search', 'about', 'auth', 'other'];

// 依分類輪流挑選，涵蓋不同類型頁面；只挑成功且有截圖的頁面（needShots）
// 起始網址（深度 0）一律視為首頁，不論頁面分類
export const isHome = (p) => (p.depth === 0 && !['key', 'manual'].includes(p.source)) || p.category === 'home'; // 關鍵頁面、手動截圖不是首頁
// 空頁面（查無資料、找不到、404）不適合當分析樣本
export const isEmptyPage = (p) => /無.{0,4}資料|查無|找不到|不存在|已下架|not\s*found|\b404\b/i.test(p.title || '');
export function pickKeyPages(pages, { max = 5, needShots = true } = {}) {
  const ok = pages.filter((p) => p.status === 'done' && (!needShots || Object.keys(p.shots || {}).length))
    .sort((a, b) => a.depth - b.depth || a.path.length - b.path.length);
  const good = ok.filter((p) => !isEmptyPage(p));
  const pool = good.length ? good : ok;
  const picked = []; const used = new Set();
  const home = pool.find(isHome);
  if (home) { picked.push(home); used.add(home.id); }
  for (const cat of PRIORITY) {
    if (picked.length >= max) return picked;
    const p = pool.find((x) => x.category === cat && !used.has(x.id));
    if (p) { picked.push(p); used.add(p.id); }
    if (picked.length >= max) return picked;
  }
  for (const p of pool) { if (picked.length >= max) break; if (!used.has(p.id)) { picked.push(p); used.add(p.id); } }
  return picked;
}

const cut = (s, n) => { const t = String(s || ''); return t.length > n ? `${t.slice(0, n)}…` : t; };

// 單頁文字摘要（給模型讀；pageId 讓模型引用）
export function pageBrief(p, { textChars = 1200, headings = 15 } = {}) {
  const m = p.meta || {};
  const lines = [
    `pageId: ${p.id}`,
    p.source === 'manual' && m.capture === 'browser' ? `來源: 使用者在自己的瀏覽器擷取的頁面（有頁面文字與結構，沒有原始碼${m.forUrl ? `；原始網址 ${m.forUrl}` : ''}${m.note ? `；說明：${cut(m.note, 120)}` : ''}）`
      : p.source === 'manual' ? `來源: 使用者手動上傳的截圖（沒有原始碼與文字，只能依截圖判斷${m.forUrl ? `；原始網址 ${m.forUrl}` : ''}${m.note ? `；說明：${cut(m.note, 120)}` : ''}）` : `網址: ${p.url}`,
    `分類: ${isHome(p) ? 'home（首頁）' : p.category}｜深度: ${p.depth}｜截圖: ${Object.keys(p.shots || {}).join('、') || '無'}`,
    p.title ? `標題: ${cut(p.title, 120)}` : null,
    m.description ? `描述: ${cut(m.description, 200)}` : null,
    m.nav?.length ? `導覽: ${m.nav.slice(0, 15).join('｜')}` : null,
    m.headings?.length ? `標題結構: ${m.headings.slice(0, headings).map((h) => `H${h.level} ${cut(h.text, 60)}`).join('｜')}` : null,
    m.ctas?.length ? `按鈕／CTA: ${m.ctas.slice(0, 12).join('｜')}` : null,
    m.formsDetail?.some((f) => f.fields > 0) ? `表單: ${m.formsDetail.filter((f) => f.fields > 0).slice(0, 3).map((f) => `${f.fields} 欄（必填 ${f.required}）${f.labels?.slice(0, 8).join('、') || ''}${f.submit ? `，送出「${f.submit}」` : ''}`).join('；')}` : null,
    `圖片: ${m.images ?? 0}（缺 alt ${m.imagesNoAlt ?? 0}）｜內部連結: ${m.internalLinks ?? 0}｜viewport: ${m.viewportMeta || '未設定'}`,
    p.text_excerpt ? `內文摘錄: ${cut(p.text_excerpt.replace(/\s+/g, ' '), textChars)}` : null,
  ];
  return lines.filter(Boolean).join('\n');
}

// 截圖裁切：Desktop 縮為寬 1024，取前 maxTiles 段（每段高 1280）；Mobile 保持 390 寬，每段高 1600
// tileWidth：Desktop 改用較小的寬度（每段高度等比例縮小，涵蓋相同畫面範圍，只降低解析度、減少圖片 tokens）
const TILE = { desktop: { width: 1024, height: 1280 }, mobile: { width: 390, height: 1600 } };
export async function screenshotTiles(buffer, device, { maxTiles = 2, quality = 70, tileWidth = null } = {}) {
  const base = TILE[device] || TILE.desktop;
  const t = tileWidth && device !== 'mobile' && tileWidth < base.width ? { width: tileWidth, height: Math.round(base.height * tileWidth / base.width) } : base;
  const resized = await sharp(buffer).resize({ width: t.width, withoutEnlargement: true }).toBuffer({ resolveWithObject: true });
  const { width, height } = resized.info;
  const tiles = [];
  for (let top = 0, i = 0; top < height && i < maxTiles; top += t.height, i++) {
    const h = Math.min(t.height, height - top);
    if (h < 200 && i > 0) break; // 太短的尾段不送
    const img = await sharp(resized.data).extract({ left: 0, top, width, height: h }).jpeg({ quality }).toBuffer();
    tiles.push({ dataUrl: `data:image/jpeg;base64,${img.toString('base64')}`, width, height: h, offsetY: top });
  }
  return tiles;
}

// Vision token 粗估（保守值，供預算檢查；實際以 API 回傳的 usage 計費）
export const estimateImageTokens = (tile) => Math.ceil((tile.width / 32) * (tile.height / 32) * 1.7) + 100;
// 文字 token 粗估：中日韓字元約 1 token、其他約 0.3 token（保守）
export function estimateTextTokens(text) {
  const s = String(text || '');
  const cjk = (s.match(/[　-鿿＀-￯]/g) || []).length;
  return Math.ceil(cjk * 1.1 + (s.length - cjk) * 0.35);
}
