// 去背：Recraft Remove Background（沿用「AI 圖片向量化」已設定的 Supabase Secret RECRAFT_API_TOKEN）
// US$0.01／次；開啟零資料保留（zdr）；回傳透明 PNG（data URL，不經第三方暫存網址）
import { ApiError } from '../lib/http.ts';

const RECRAFT_BG_URL = 'https://external.api.recraft.ai/v1/images/removeBackground';
export const REMOVE_BG_USD = 0.01;

// 輸入：生成結果的 https 網址，或使用者上傳圖片的 data URL
export function bgSource(imageUrl: string, dataUrl: string) {
  if (imageUrl) {
    if (!/^https:\/\/[^\s]+$/.test(imageUrl) || imageUrl.length > 2000) throw new ApiError(422, '圖片網址不正確', 'BAD_IMAGE');
    return imageUrl;
  }
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
    if (dataUrl.length > 20 * 1024 * 1024 * 1.37) throw new ApiError(422, '圖片超過 20 MB', 'TOO_LARGE');
    return dataUrl;
  }
  throw new ApiError(422, '沒有收到圖片', 'NO_IMAGE');
}

export async function removeBackground(source: string) {
  const token = Deno.env.get('RECRAFT_API_TOKEN') || '';
  if (!token) throw new ApiError(503, '去背尚未設定（缺少 Recraft API 金鑰），請聯絡系統管理員', 'NOT_CONFIGURED');
  let res: Response;
  try {
    res = await fetch(RECRAFT_BG_URL, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_url: source, image_format: 'png', response_format: 'b64_json', zdr: true }), signal: AbortSignal.timeout(90_000),
    });
  } catch { throw new ApiError(504, 'Recraft 回應逾時，請稍後再試', 'RECRAFT_NETWORK'); }
  const text = await res.text();
  if (!res.ok) {
    const t = text.slice(0, 200);
    if (res.status === 401 || res.status === 403) throw new ApiError(502, 'Recraft API 金鑰無效，請聯絡系統管理員', 'RECRAFT_AUTH');
    if (res.status === 402 || /balance|credit|insufficient/i.test(t)) throw new ApiError(502, 'Recraft 帳戶餘額不足，請聯絡系統管理員', 'RECRAFT_BALANCE');
    if (res.status === 429) throw new ApiError(503, 'Recraft 服務忙碌中，請稍後再試', 'RECRAFT_BUSY');
    if (res.status === 400 || res.status === 422) throw new ApiError(422, `無法處理這張圖片（邊長需 256–4096 px、1,600 萬像素以內）${t ? `：${t}` : ''}`, 'RECRAFT_INPUT');
    throw new ApiError(502, `Recraft 服務暫時無法使用（HTTP ${res.status}）`, 'RECRAFT_ERROR');
  }
  // deno-lint-ignore no-explicit-any
  let out: any = null; try { out = JSON.parse(text); } catch { out = null; }
  const b64 = out?.image?.b64_json;
  if (typeof b64 !== 'string' || !b64) throw new ApiError(502, 'Recraft 回傳格式不正確', 'RECRAFT_FORMAT');
  return { dataUrl: `data:image/png;base64,${b64}`, credits: out.credits ?? null };
}
