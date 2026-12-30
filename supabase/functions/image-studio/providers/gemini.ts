// Nano Banana 3：Google 官方 Gemini Interactions API（POST /v1beta/interactions，x-goog-api-key、Api-Revision 2026-05-20）
// - 金鑰：Supabase Secret GEMINI_API_KEY；同步回應 base64 圖片，以 data URL 回傳前端
// - 費用依官方每張圖片 token 換算（不含思考與輸入 token）
import { ApiError, withDetail } from '../lib/http.ts';
import { splitElements } from '../lib/specs.ts';

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const GEMINI_REVISION = '2026-05-20';
// 官方價目：每張輸出圖片（Standard）；前端 src/features/image-studio/models.js 的 GEMINI_PRICE 需同步（單元測試會比對）
export const GEMINI_PRICE: Record<string, number> = { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 };

export const estimate = (input: Record<string, unknown>) =>
  ({ usd: String(GEMINI_PRICE[String(input.image_size || '1K')] ?? GEMINI_PRICE['1K']), raw: { source: 'Google 官方價目（每張輸出圖片，不含思考與輸入 token）' } });

function geminiKey() {
  const key = (Deno.env.get('GEMINI_API_KEY') || '').trim();
  if (!key) throw new ApiError(503, '尚未設定 Gemini 金鑰（Supabase Secrets：GEMINI_API_KEY）', 'NOT_CONFIGURED');
  return key;
}

// 參考圖：Higgsfield 上傳後的 https 網址，由伺服器下載後以 base64 傳給 Gemini（合計 18 MB 以內）
// 防止被用來存取內部服務：只接受網域名稱（不接受 IP、localhost、內部網域），且不跟隨轉址
export const isPublicHost = (host: string) => !!host && !host.startsWith('[') && !/^\d+(\.\d+){3}$/.test(host) && host.includes('.')
  && !/(^|\.)(localhost|local|internal|localdomain)$/i.test(host);

async function fetchRefImages(urls: string[]) {
  const out: { type: string; mime_type: string; data: string }[] = [];
  let total = 0;
  for (const u of urls) {
    if (!isPublicHost(new URL(u).hostname)) throw new ApiError(422, '參考圖網址不正確', 'BAD_IMAGES');
    let res: Response;
    try { res = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(30_000) }); } catch { throw new ApiError(422, '無法下載參考圖（逾時或網址轉址）', 'REF_FETCH'); }
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!res.ok || !['image/png', 'image/jpeg', 'image/webp'].includes(type)) throw new ApiError(422, '參考圖無法讀取（需為 PNG、JPG、WEBP）', 'REF_FETCH');
    const buf = new Uint8Array(await res.arrayBuffer());
    total += buf.length;
    if (total > 18 * 1024 * 1024) throw new ApiError(422, '參考圖合計超過 18 MB，請減少張數', 'REF_TOO_LARGE');
    out.push({ type: 'image', mime_type: type, data: toB64(buf) });
  }
  return out;
}

const toB64 = (buf: Uint8Array) => { let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000)); return btoa(bin); };

function requestBody(content: unknown[], input: Record<string, unknown>, background = true) {
  const responseFormat: Record<string, unknown> = { type: 'image', mime_type: 'image/png' };
  if (input.aspect_ratio) responseFormat.aspect_ratio = input.aspect_ratio;
  if (input.image_size) responseFormat.image_size = input.image_size;
  if (background && input.background) responseFormat.background = input.background;
  const body: Record<string, unknown> = { model: 'gemini-nano-banana-3', input: content, response_format: responseFormat };
  if (input.thinking_level) body.generation_config = { thinking_level: input.thinking_level };
  return body;
}

export async function generate(input: Record<string, unknown>) {
  const refs = await fetchRefImages((input.image_urls as string[]) || []);
  return interact(requestBody([{ type: 'text', text: input.prompt }, ...refs], input));
}

// 圖層拆分（官方 Layer decomposition）：第 0 層為補畫後的背景，其後為各元素（透明背景、位置與原圖相同）
// 依官方建議：原圖放在前面、比例與原圖相同、明確列出要分離的元素、不設 background（否則背景層也會變透明）
// 另要求：每個元素都要出現在某一層（不可遺漏），被遮住的部分要補畫完整（不留空洞）
// - scene：背景＋各物件
// - character：背景＋角色本體（臉、頭髮、皮膚與簡單內層衣物，被配件遮住處補畫；不畫裸露）＋各配件
const RULE = 'keeping every element at its EXACT original pixel coordinates and scale (do not re-center, enlarge, or crop any layer)';
const ISO = 'isolated at its exact original position and size on a transparent background';
const COMPLETE = 'Every visible part of the original image must appear in exactly one layer; do not drop anything. In every layer, redraw any part that was hidden behind another element so each layer is complete with no holes or missing areas.';
const BG = '(1) the clean, fully inpainted background with all foreground subjects and text removed (if the original background is transparent or a plain color, keep this layer as that same plain or transparent background)';
const BASE = '(2) the main character\'s base body — face, hair, skin and a simple fitted inner outfit — with the separated items removed and every area they covered fully redrawn (use the simple inner outfit wherever clothing was removed; no nudity)';
const GARMENT = 'Draw each separated clothing item in ghost-mannequin style, as if worn by an invisible body: fill the inside of every sleeve opening, the back of the collar, hood and neckline behind the neck and head, and any lining seen through openings with the garment\'s own inner fabric, so the garment has no transparent gaps where the body, arms, hands or hair used to be.';
const item = (n: number, e: string) => `(${n}) the ${e}, complete (redraw parts hidden by other elements), ${ISO}`;

export function layerPrompt(count: number | null, elements: string[], split = 'scene') {
  const character = split === 'character';
  const head = character ? [BG, BASE] : [BG];
  const named = elements.map((e, i) => item(head.length + i + 1, e));
  const what = character ? 'clothing items, accessories or effects' : 'main foreground elements';
  if (count) {
    const rest = count - head.length - named.length;
    const tail = rest > 0 ? [`${named.length ? 'and ' : 'then '}the remaining ${what} in ${rest} more layer${rest > 1 ? 's' : ''}, one element or group per layer, each complete and ${ISO}`] : [];
    return `Decompose this image into ${count} separate full-canvas registered layers, ${RULE}: ${[...head, ...named, ...tail].join(', ')}. ${COMPLETE}${character ? ` ${GARMENT}` : ''}`;
  }
  const list = named.length ? ` Separate these into their own layers: ${named.join(', ')}.` : '';
  return `Decompose this image into 3 to 6 separate full-canvas registered layers, ${RULE}: ${head.join(', ')}, then one layer per ${character ? 'clothing item, accessory or effect' : 'main foreground element or group (characters, props, text)'}, each complete and ${ISO}.${list} ${COMPLETE}${character ? ` ${GARMENT}` : ''}`;
}

// 依拆分參數產生送出的指令（拆分與「不重複扣款」比對共用同一份，指令改版時舊結果自然不會被沿用）
export function layerPromptFor(input: Record<string, unknown>) {
  const count = input.layers && input.layers !== 'auto' ? Number(input.layers) : null;
  return layerPrompt(count, splitElements(input.elements), String(input.split || 'scene'));
}

export async function decompose(source: { bytes: Uint8Array; mime: string }, input: Record<string, unknown>) {
  const content = [{ type: 'image', mime_type: source.mime, data: toB64(source.bytes) }, { type: 'text', text: layerPromptFor(input) }];
  return await interact(requestBody(content, input, false));
}

async function post(body: Record<string, unknown>, timeoutMs = 140_000) {
  let res: Response;
  try {
    res = await fetch(GEMINI_URL, {
      method: 'POST', headers: { 'x-goog-api-key': geminiKey(), 'Content-Type': 'application/json', 'Api-Revision': GEMINI_REVISION },
      body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(504, 'Gemini 回應逾時（可改用較低解析度或「快速」思考程度）', 'GEMINI_TIMEOUT');
  }
  const text = await res.text();
  // deno-lint-ignore no-explicit-any
  let data: any = null; try { data = JSON.parse(text); } catch { data = null; }
  if (!res.ok) {
    const detail = String(data?.error?.message ?? '').slice(0, 200);
    if (res.status === 401 || res.status === 403) throw new ApiError(502, withDetail(`Gemini 金鑰無效或沒有權限（HTTP ${res.status}）`, detail), 'GEMINI_AUTH');
    if (res.status === 429) throw new ApiError(503, withDetail('Gemini 額度不足或請求過於頻繁', detail), 'GEMINI_RATE_LIMIT');
    if (res.status === 400) throw new ApiError(422, withDetail('參數不正確或內容不符規範', detail), 'GEMINI_INPUT');
    throw new ApiError(502, withDetail(`Gemini 錯誤（HTTP ${res.status}）`, detail), 'GEMINI_ERROR');
  }
  return data;
}

async function interact(body: Record<string, unknown>) {
  const data = await post(body);
  const images: string[] = [];
  for (const step of data?.steps ?? []) {
    if (step?.type !== 'model_output') continue;
    for (const c of step.content ?? []) if (c?.type === 'image' && typeof c.data === 'string') images.push(`data:${c.mime_type || 'image/png'};base64,${c.data}`);
  }
  return { images, interactionId: typeof data?.id === 'string' ? data.id : null };
}

// ── 智慧拆圖層：辨識元素（Gemini 3.5 Flash-Lite，結構化 JSON 輸出）──
// 官方價目（Paid Tier, Standard，每百萬 token）：輸入 US$0.30、輸出（含思考）US$2.50；費用依回應的實際 token 計算
export const FLASH_LITE = 'gemini-3.5-flash-lite';
export const FLASH_LITE_PRICE = { input: 0.30, output: 2.50 };
export const CATEGORIES = ['人物', '商品', '文字', '背景', '裝飾', '其他'];
const MAX_NAME = 12;
// deno-lint-ignore no-explicit-any
const usdOf = (u: any) => ((Number(u?.total_input_tokens) || 0) * FLASH_LITE_PRICE.input + ((Number(u?.total_output_tokens) || 0) + (Number(u?.total_thought_tokens) || 0)) * FLASH_LITE_PRICE.output) / 1e6;
const cleanName = (v: unknown) => { const n = Array.from(String(v ?? '').trim()).slice(0, MAX_NAME).join(''); return n || null; };
const cleanCategory = (v: unknown) => (CATEGORIES.includes(String(v)) ? String(v) : '其他');

async function jsonCall(parts: Record<string, unknown>[], schema: Record<string, unknown>) {
  const data = await post({ model: FLASH_LITE, input: parts, response_format: { type: 'text', mime_type: 'application/json', schema }, generation_config: { thinking_level: 'minimal' } }, 60_000);
  let text = '';
  for (const step of data?.steps ?? []) if (step?.type === 'model_output') for (const c of step.content ?? []) if (c?.type === 'text') text += c.text ?? '';
  // deno-lint-ignore no-explicit-any
  let out: any = null; try { out = JSON.parse(text); } catch { throw new ApiError(502, 'Gemini 回傳的辨識結果無法解析，請重試', 'GEMINI_BAD_JSON'); }
  return { out, usd: usdOf(data?.usage) };
}

const ANALYZE_PROMPT = 'List the distinct visual elements of this image so it can be split into layers: people or characters, products or objects, text blocks, decorations or effects, and the background. ' +
  'For each element give a short name in Traditional Chinese (at most 8 characters), a category from the given list, its 2D bounding box as [ymin, xmin, ymax, xmax] normalized to 0-1000, and its depth order (0 = farthest back, larger = closer to the viewer). ' +
  'Mark the single main person or character, if any, with main_character true. Group tiny repeated details into one element. Also say whether the background is transparent, a plain color, or a scene.';
const ANALYZE_SCHEMA = {
  type: 'object', required: ['elements'],
  properties: {
    background: { type: 'string', enum: ['transparent', 'plain', 'scene'] },
    elements: { type: 'array', items: { type: 'object', required: ['name', 'category', 'box_2d', 'depth'], properties: {
      name: { type: 'string' }, category: { type: 'string', enum: CATEGORIES }, box_2d: { type: 'array', items: { type: 'integer' } }, depth: { type: 'integer' }, main_character: { type: 'boolean' },
    } } },
  },
};

// 辨識元素：回傳整理後的結果（依深度由後到前），費用依 token
export async function analyzeElements(source: { bytes: Uint8Array; mime: string }) {
  const { out, usd } = await jsonCall([{ type: 'text', text: ANALYZE_PROMPT }, { type: 'image', mime_type: source.mime, data: toB64(source.bytes) }], ANALYZE_SCHEMA);
  // deno-lint-ignore no-explicit-any
  const elements = (Array.isArray(out?.elements) ? out.elements : []).map((e: any, i: number) => ({
    name: cleanName(e?.name) ?? `元素 ${i + 1}`, category: cleanCategory(e?.category),
    box_2d: Array.isArray(e?.box_2d) && e.box_2d.length === 4 ? e.box_2d.map((n: unknown) => Math.max(0, Math.min(1000, Math.round(Number(n) || 0)))) : null,
    depth: Number.isFinite(Number(e?.depth)) ? Number(e.depth) : i, main_character: e?.main_character === true,
  })).sort((a: { depth: number }, b: { depth: number }) => a.depth - b.depth);
  return { result: { background: ['transparent', 'plain', 'scene'].includes(out?.background) ? out.background : null, elements }, usd };
}

// 依辨識結果建議拆分設定：有主角 → 角色拆件（元素不含主角本身）；元素依由後到前、取自動拆分可分離的上限
// deno-lint-ignore no-explicit-any
export function suggestSplit(result: { elements: any[] }) {
  const main = result.elements.find((e) => e.main_character);
  const split = main ? 'character' : 'scene';
  const max = 6 - (main ? 2 : 1);
  const names = result.elements.filter((e) => e !== main && e.category !== '背景').slice(0, max).map((e) => e.name);
  return { split, layers: 'auto', elements: names.join('、') };
}

// ── 角色庫：角色特徵分析（Flash-Lite 結構化 JSON；色碼由前端從像素計算，這裡只描述）──
export const CHARACTER_FIELDS = ['summary', 'face', 'hair', 'proportions', 'silhouette', 'palette', 'outfit', 'accessories', 'materials', 'style'] as const;
const CHARACTER_PROMPT = 'You are building a character sheet so the same character can be redrawn consistently in new poses, outfits and scenes. ' +
  'Describe only what is visible in this image of ONE main character. Write every value in Traditional Chinese, concise and concrete (at most 60 characters each), ' +
  'naming shapes, sizes and colors precisely (for example 「圓臉、大眼、下垂眼角」 rather than 「可愛」). Fields: summary (one line who/what it is), face (face shape, eyes, nose, mouth, marks), ' +
  'hair (style, length, color), proportions (head-to-body ratio, build, height impression), silhouette (overall outline, distinctive shapes), palette (main colors by body part), ' +
  'outfit (clothing pieces), accessories (props, jewelry, weapons), materials (textures and surface finish), style (art style, line work, shading, rendering). ' +
  'Use an empty string for a field that does not apply. Also suggest a short name (at most 10 characters) and a category (at most 6 characters, e.g. 吉祥物、人物、動物、機器人).';
const CHARACTER_SCHEMA = {
  type: 'object', required: [...CHARACTER_FIELDS, 'suggested_name', 'category'],
  properties: Object.fromEntries([...CHARACTER_FIELDS, 'suggested_name', 'category'].map((k) => [k, { type: 'string' }])),
};
const clip = (v: unknown, n: number) => Array.from(String(v ?? '').trim()).slice(0, n).join('');

export async function analyzeCharacter(source: { bytes: Uint8Array; mime: string }) {
  const { out, usd } = await jsonCall([{ type: 'text', text: CHARACTER_PROMPT }, { type: 'image', mime_type: source.mime, data: toB64(source.bytes) }], CHARACTER_SCHEMA);
  const features = Object.fromEntries(CHARACTER_FIELDS.map((k) => [k, clip(out?.[k], 120)]));
  return { result: { features, name: clip(out?.suggested_name, 20) || null, category: clip(out?.category, 12) || null }, usd };
}
