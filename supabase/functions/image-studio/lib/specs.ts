// 允許的模型與參數（依各家官方 API reference；只送出文件列出的參數，避免不相容的設定）
// 新增模型時：這裡加 endpoint 規格，前端 src/features/image-studio/models.js 加一筆
import { ApiError } from './http.ts';

type Spec = { label: string; params: Record<string, string[]>; ints?: Record<string, [number, number, boolean]>; images: 'none' | 'optional' | 'required'; maxImages?: number };

const MUSE_AR = ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '4:5', '5:4', '21:9'];
const SEEDREAM_AR = ['auto', '1:1', '4:3', '16:9', '3:2', '21:9', '3:4', '9:16', '2:3'];
const GROK_AR = ['auto', '1:1', '1:2', '2:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16'];
const KLING_AR = ['auto', '16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9'];
const KLING_RES = ['2k', '4k', '8k'];
const RECRAFT_AR = ['1:1', '2:1', '1:2', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '6:10', '14:10', '10:14', '16:9', '9:16'];
const RECRAFT_FMT = ['jpg', 'png', 'webp'];
const NB_AR = ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '4:5', '5:4', '21:9'];
const SERIES: Record<string, [number, number, boolean]> = { series_amount: [2, 10, true] }; // [最小, 最大, 必填]

export const SPECS: Record<string, Spec> = {
  // Muse Image 2.0：US$0.01／張（1k、2k 同價）
  'meta/muse-image-2.0/text-to-image': { label: 'Muse Image 2.0 文字生圖', params: { resolution: ['1k', '2k'], aspect_ratio: MUSE_AR }, images: 'none' },
  'meta/muse-image-2.0/edit': { label: 'Muse Image 2.0 編輯', params: { resolution: ['1k', '2k'], aspect_ratio: MUSE_AR }, images: 'required', maxImages: 10 },
  // Grok Imagine 2.0：同一個 endpoint 生成與編輯（image_urls 選填，最多 10 張）
  'xai/grok-imagine-image-2.0': { label: 'Grok Imagine 2.0', params: { quality: ['low', 'medium'], resolution: ['1k', '2k'], aspect_ratio: GROK_AR }, images: 'optional', maxImages: 10 },
  // Seedream 5.0 Pro：1k／1.5k US$0.054、2k US$0.108（官方價目）
  'bytedance/seedream/v5.0/pro/text-to-image': { label: 'Seedream 5.0 Pro 文字生圖', params: { resolution: ['1k', '1.5k', '2k'], aspect_ratio: SEEDREAM_AR }, images: 'none' },
  'bytedance/seedream/v5.0/pro/edit': { label: 'Seedream 5.0 Pro 編輯', params: { resolution: ['1k', '1.5k', '2k'], aspect_ratio: SEEDREAM_AR }, images: 'required', maxImages: 10 },
  // Kling Image 4.0：每張 2k US$0.063、4k US$0.094、8k US$0.157；系列模式一次 2–10 張（series_amount × 單價）
  'kling-image/v4.0/text-to-image': { label: 'Kling Image 4.0 文字生圖', params: { resolution: KLING_RES, aspect_ratio: KLING_AR }, images: 'none' },
  'kling-image/v4.0/text-to-image/series': { label: 'Kling Image 4.0 系列生圖', params: { resolution: KLING_RES, aspect_ratio: KLING_AR }, ints: SERIES, images: 'none' },
  'kling-image/v4.0/edit': { label: 'Kling Image 4.0 編輯', params: { resolution: KLING_RES, aspect_ratio: KLING_AR }, images: 'required', maxImages: 10 },
  'kling-image/v4.0/edit/series': { label: 'Kling Image 4.0 系列編輯', params: { resolution: KLING_RES, aspect_ratio: KLING_AR }, ints: SERIES, images: 'required', maxImages: 10 },
  // Recraft V4.1：只有文字生圖（不接受參考圖）；標準 1k、Pro 2k；官方未公布固定價，以 Estimate 為準
  'recraft/v4.1/text-to-image': { label: 'Recraft V4.1', params: { resolution: ['1k'], aspect_ratio: RECRAFT_AR, output_format: RECRAFT_FMT }, images: 'none' },
  'recraft/v4.1/pro/text-to-image': { label: 'Recraft V4.1 Pro', params: { resolution: ['2k'], aspect_ratio: RECRAFT_AR, output_format: RECRAFT_FMT }, images: 'none' },
  // Nano Banana 3（Google Gemini API）：參考圖選填；8K 與 high 思考可能超過 Edge Function 時限，暫不開放
  'google/gemini-nano-banana-3': { label: 'Nano Banana 3', params: { image_size: ['1K', '2K', '4K'], aspect_ratio: NB_AR, background: ['auto', 'transparent', 'opaque'], thinking_level: ['minimal', 'medium'] }, images: 'optional', maxImages: 10 },
};

export const isGoogle = (model: string) => model.startsWith('google/');

export function validateInput(model: string, i: Record<string, unknown>) {
  const spec = SPECS[model];
  if (!spec) throw new ApiError(422, '不支援的模型', 'BAD_MODEL');
  const prompt = String(i.prompt ?? '').trim();
  if (!prompt || prompt.length > 4000) throw new ApiError(422, '提示詞需為 1–4000 字', 'BAD_PROMPT');
  const out: Record<string, unknown> = { prompt };
  for (const [k, allowed] of Object.entries(spec.params)) {
    if (i[k] === undefined || i[k] === null || i[k] === '') continue; // 未指定時使用模型預設值
    if (!allowed.includes(String(i[k]))) throw new ApiError(422, `${spec.label} 不支援 ${k}=${String(i[k])}`, 'BAD_PARAM');
    out[k] = String(i[k]);
  }
  for (const [k, [min, max, required]] of Object.entries(spec.ints ?? {})) {
    if (i[k] === undefined || i[k] === null || i[k] === '') { if (required) throw new ApiError(422, `${spec.label} 需要 ${k}`, 'BAD_PARAM'); continue; }
    const v = Number(i[k]);
    if (!Number.isInteger(v) || v < min || v > max) throw new ApiError(422, `${spec.label} 的 ${k} 需為 ${min}–${max} 的整數`, 'BAD_PARAM');
    out[k] = v;
  }
  const urls = Array.isArray(i.image_urls) ? i.image_urls.map(String) : [];
  if (spec.images === 'none' && urls.length) throw new ApiError(422, `${spec.label} 不接受參考圖`, 'BAD_IMAGES');
  if (spec.images === 'required' && urls.length < 1) throw new ApiError(422, '請至少提供 1 張參考圖', 'BAD_IMAGES');
  if (urls.length > (spec.maxImages ?? 0)) throw new ApiError(422, `參考圖最多 ${spec.maxImages} 張`, 'BAD_IMAGES');
  if (!urls.every((u) => /^https:\/\/[^\s]+$/.test(u) && u.length < 2000)) throw new ApiError(422, '參考圖網址不正確', 'BAD_IMAGES');
  if (urls.length) out.image_urls = urls;
  return out;
}

// 圖層拆分參數：層數 3–6 或自動；解析度 1K／2K（4K 以上與「高」思考可能超過 Edge Function 時限）
// split：scene（背景＋各物件）／character（背景＋角色本體＋各配件）
const LAYER_OPTS: Record<string, string[]> = { split: ['scene', 'character'], layers: ['auto', '3', '4', '5', '6'], image_size: ['1K', '2K'], aspect_ratio: NB_AR, thinking_level: ['minimal', 'medium'] };
export const splitElements = (v: unknown) => String(v ?? '').split(/[、,，;；\n]+/).map((x) => x.trim()).filter(Boolean);
// 可分離的元素數：層數扣掉背景（角色拆件再扣角色本體）；自動以 6 層計
export const maxLayerElements = (split: string, layers: string) => (layers === 'auto' ? 6 : Number(layers)) - (split === 'character' ? 2 : 1);
export function validateLayerInput(i: Record<string, unknown>) {
  const out: Record<string, unknown> = { split: 'scene', layers: 'auto', thinking_level: 'medium' };
  for (const [k, allowed] of Object.entries(LAYER_OPTS)) {
    if (i[k] === undefined || i[k] === null || i[k] === '') continue;
    if (!allowed.includes(String(i[k]))) throw new ApiError(422, `圖層拆分不支援 ${k}=${String(i[k])}`, 'BAD_PARAM');
    out[k] = String(i[k]);
  }
  const elements = String(i.elements ?? '').trim();
  if (elements.length > 300) throw new ApiError(422, '要分離的元素最多 300 字', 'BAD_PARAM');
  const max = maxLayerElements(String(out.split), String(out.layers));
  if (splitElements(elements).length > max) throw new ApiError(422, `${out.layers === 'auto' ? '最多' : `${out.layers} 層最多`}可分離 ${max} 個元素，請增加層數或減少元素`, 'TOO_MANY_ELEMENTS');
  if (elements) out.elements = elements;
  return out;
}
