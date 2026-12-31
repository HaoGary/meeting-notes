// AI 圖像工作室：生成紀錄的狀態、金額顯示、圖片拆分與格式轉換（ImageStudioPage 使用）
import { cacheable, cachedUrl } from './imageCache';
import { MODELS } from './models';
import { fmtTwd, usdToTwd, walletData } from '../wallet/wallet';

export const TERMINAL = ['completed', 'failed', 'nsfw', 'canceled'];
export const STATUS_LABEL = { queued: '排隊中', in_progress: '生成中', completed: '完成', failed: '失敗', nsfw: '內容不符規範', canceled: '已取消', error: '錯誤' };
export const STATUS_COLOR = { completed: 'success', failed: 'error', nsfw: 'warning', canceled: 'default', error: 'error' };
export const POLL_MS = 3000; export const MAX_WAIT_MS = 5 * 60 * 1000;
// 金額：AI 點數已啟用時顯示台幣扣點（美金 × 匯率 × 加成倍率），否則顯示美金
export const usd = (n) => { const t = usdToTwd(n, walletData()); return t != null ? fmtTwd(t) : `US$${Number(n).toFixed(3)}`; };
// n 個請求各自扣點（每次四捨五入後再相加，與實際預扣相同）
export const usdTimes = (n, k) => { const t = usdToTwd(n, walletData()); return t != null ? fmtTwd(Math.round(t * k * 100) / 100) : `US$${(Number(n) * k).toFixed(3)}`; };
// 圖層網址換成本機快取（以圖層 ID）；疊合、像素保真、匯出都會用到，第二次開啟不必重下載
export const cacheLayers = (list) => Promise.all((list || []).map(async (l) => (l.id && cacheable(l.url) ? { ...l, url: await cachedUrl(l.id, l.url) } : l)));

// 一個請求回傳的圖片拆成多筆紀錄（系列模式、多張回傳）；費用平均分攤；沒有圖片時標示失敗
// saved：已存進生成紀錄的 [{ id, url }]（張數相同時改用保存後的網址，並記下紀錄 ID）
export function expandImages(job, urls, totalUsd, saved = []) {
  if (!urls.length) return [{ ...job, status: 'failed', imageUrl: null, error: job.error || '沒有回傳圖片' }];
  const useSaved = saved.length === urls.length;
  const at = (i) => (useSaved ? { imageUrl: saved[i].url, historyId: saved[i].id } : { imageUrl: urls[i] });
  const each = totalUsd != null ? totalUsd / urls.length : null;
  if (urls.length === 1) return [{ ...job, status: 'completed', ...at(0), estUsd: totalUsd ?? job.estUsd }];
  return urls.map((u, i) => ({ ...job, key: i ? `${job.key}-${i + 1}` : job.key, status: 'completed', ...at(i), estUsd: each, images: 1, seriesIndex: i + 1, seriesTotal: urls.length }));
}
export const modelLabel = (endpoint) => (endpoint === 'recraft/remove-background' ? 'Recraft 去背' : endpoint === 'recraft/crisp-upscale' ? 'Recraft 放大'
  : MODELS.find((m) => Object.values(m.endpoints).includes(endpoint) || Object.values(m.series || {}).includes(endpoint))?.label || endpoint);
export const priceTip = (p) => (Number.isFinite(p) ? `・預估 ${usd(p)}／次` : '');
// 內容雜湊（SHA-256，十六進位）：參考圖去重、比對相同參數
export const sha256Text = async (text) => {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
};
// 生成紀錄（伺服器）→ 畫面上的紀錄格式
export const fromHistory = (h) => ({
  key: `h:${h.id}`, historyId: h.id, kind: h.kind === 'remove_bg' ? 'cutout' : h.kind === 'upscale' ? 'upscaled' : 'gen', sourceKey: h.source_id ? `h:${h.source_id}` : null, requestId: null, status: 'completed',
  imageUrl: h.url, error: '', createdAt: Date.parse(h.created_at), estUsd: null, model: modelLabel(h.model), endpoint: h.model, input: { ...(h.params || {}), ...(h.prompt ? { prompt: h.prompt } : {}) },
  mode: h.mode, pinned: !!h.pinned, seriesIndex: h.series_index, seriesTotal: h.series_total,
});
export const isPending = (j) => j.requestId && !TERMINAL.includes(j.status) && j.status !== 'error';
