// AI 圖像工作室：模型設定與提示詞組合
// 每個模型只列出官方文件確認過的參數；表單依 params 動態產生，切換模型時不會出現不相容的設定。
// 新增模型時：在 Edge Function image-studio 的 MODELS 加上同一個 endpoint 的驗證，再在這裡加一筆。

const opts = (list) => list.map((a) => [a, a]);
// 延伸設計預設「自動」：輸出跟參考圖同比例，避免直式角色被塞進正方形而裁切、變形
const AUTO_AR = ['auto', '自動（同參考圖）'];
const arParam = (list) => ({ label: '圖片比例', options: [AUTO_AR, ...opts(list)], default: '1:1', defaults: { character: 'auto', text: '1:1' } });
const MUSE_AR = ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '4:5', '5:4', '21:9'];
const GROK_AR = ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '1:2', '2:1'];
const SEEDREAM_AR = ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '21:9'];
const KLING_AR = ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '21:9'];
const RECRAFT_AR = ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '5:4', '4:5', '2:1', '1:2', '14:10', '10:14', '6:10'];
const RECRAFT_FMT = [['png', 'PNG'], ['jpg', 'JPG'], ['webp', 'WEBP']];
// Nano Banana 3 可用解析度（官方 image_size）；價格不寫在程式裡，由資源設定（limits.prices.google）提供
export const GEMINI_SIZES = ['1K', '2K', '4K'];
const NB_AR = ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '4:5', '5:4', '21:9'];

// 圖層拆分（Nano Banana 3）：層數、解析度；比例取最接近原圖的（官方建議與原圖相同，避免圖層錯位）
export const LAYER_COUNTS = [['auto', '自動（3–6 層）'], ['3', '3 層'], ['4', '4 層'], ['5', '5 層'], ['6', '6 層']];
export const LAYER_SIZES = [['1K', '1K'], ['2K', '2K']];
// 拆分方式：場景（背景＋各物件）／角色拆件（背景＋角色本體＋各配件；被遮住處補畫）
export const LAYER_SPLITS = [['scene', '場景（背景＋各物件）'], ['character', '角色拆件（背景＋本體＋配件）']];
export const splitElements = (v) => String(v ?? '').split(/[、,，;；\n]+/).map((x) => x.trim()).filter(Boolean);
// 可分離的元素數：層數扣掉背景（角色拆件再扣角色本體）；自動以 6 層計（與 Edge Function 相同規則）
export const maxLayerElements = (split, layers) => (layers === 'auto' ? 6 : Number(layers)) - (split === 'character' ? 2 : 1);
export function nearestRatio(width, height, list = NB_AR) {
  if (!width || !height) return '1:1';
  const r = width / height;
  return list.reduce((best, x) => { const [a, b] = x.split(':').map(Number); return Math.abs(Math.log(a / b / r)) < Math.abs(Math.log(best.split(':').map(Number).reduce((p, q) => p / q) / r)) ? x : best; }, list[0]);
}
// 預估費用：每層算一張輸出圖；自動時以 3–6 層顯示區間；prices＝資源設定的 Nano Banana 3 單價（沒有時回傳 null）
export function layerCost(layers, size, prices) {
  const unit = prices?.[size];
  if (!Number.isFinite(unit)) return null;
  return layers === 'auto' ? [unit * 3, unit * 6] : [unit * Number(layers), unit * Number(layers)];
}

// 參數與允許值依 Higgsfield 官方 API reference（2026/12/28 查詢）；價格以送出前的 Estimate API 為準
// endpoints.character 為 null：該模型沒有參考圖編輯，只能用在「文字生圖」
// series：一次請求產生 2–10 張相關圖片（series_amount）；maxCount：「生成數量」上限
// refRule：參考圖限制（Kling 編輯：JPG／PNG、邊長至少 300 px、長寬比 2:5–5:2）
export const MODELS = [
  {
    id: 'muse-image-2.0',
    label: 'Muse Image 2.0',
    note: 'Meta・文字生圖與多參考圖編輯',
    endpoints: { text: 'meta/muse-image-2.0/text-to-image', character: 'meta/muse-image-2.0/edit' },
    maxRefs: 10, // 編輯模式 image_urls 1–10 張（角色參考圖＋姿勢參考圖合計）
    params: {
      resolution: { label: '解析度', options: [['1k', '1K'], ['2k', '2K']], default: '1k' },
      aspect_ratio: arParam(MUSE_AR),
    },
  },
  {
    id: 'grok-imagine-2.0',
    label: 'Grok Imagine 2.0',
    note: 'xAI・生成與編輯，強調保留細節與一致性',
    endpoints: { text: 'xai/grok-imagine-image-2.0', character: 'xai/grok-imagine-image-2.0' }, // 同一個 endpoint，帶 image_urls 即為編輯
    maxRefs: 10,
    params: {
      quality: { label: '品質', options: [['medium', '標準'], ['low', '快速']], default: 'medium' },
      resolution: { label: '解析度', options: [['1k', '1K'], ['2k', '2K']], default: '1k' },
      aspect_ratio: arParam(GROK_AR),
    },
  },
  {
    id: 'seedream-5.0-pro',
    label: 'Seedream 5.0 Pro',
    note: 'ByteDance・插畫、海報、產品圖',
    endpoints: { text: 'bytedance/seedream/v5.0/pro/text-to-image', character: 'bytedance/seedream/v5.0/pro/edit' },
    maxRefs: 10,
    params: {
      resolution: { label: '解析度', options: [['1k', '1K'], ['1.5k', '1.5K'], ['2k', '2K']], default: '1k' },
      aspect_ratio: arParam(SEEDREAM_AR),
    },
  },
  {
    id: 'kling-image-4.0',
    label: 'Kling Image 4.0',
    note: 'Kling・高解析度（最高 8K）、細節與文字；2 張以上一次生成系列圖',
    endpoints: { text: 'kling-image/v4.0/text-to-image', character: 'kling-image/v4.0/edit' },
    refSyntax: 'at', // 官方：提示詞以 @image_1、@image_2… 指定參考圖
    series: { text: 'kling-image/v4.0/text-to-image/series', character: 'kling-image/v4.0/edit/series', min: 2, max: 10 },
    maxRefs: 10,
    maxCount: 10,
    refRule: { minSide: 300, minRatio: 0.4, maxRatio: 2.5 },
    params: {
      resolution: { label: '解析度', options: [['2k', '2K'], ['4k', '4K'], ['8k', '8K']], default: '2k' },
      aspect_ratio: arParam(KLING_AR),
    },
  },
  {
    id: 'recraft-4.1',
    label: 'Recraft V4.1',
    note: 'Recraft・插畫、品牌視覺；1K；僅文字生圖（不接受參考圖）',
    endpoints: { text: 'recraft/v4.1/text-to-image', character: null },
    maxRefs: 0,
    params: {
      aspect_ratio: { label: '圖片比例', options: opts(RECRAFT_AR), default: '1:1' },
      output_format: { label: '檔案格式', options: RECRAFT_FMT, default: 'png' },
    },
  },
  {
    id: 'recraft-4.1-pro',
    label: 'Recraft V4.1 Pro',
    note: 'Recraft・2K 高解析度版；僅文字生圖（不接受參考圖）',
    endpoints: { text: 'recraft/v4.1/pro/text-to-image', character: null },
    maxRefs: 0,
    params: {
      aspect_ratio: { label: '圖片比例', options: opts(RECRAFT_AR), default: '1:1' },
      output_format: { label: '檔案格式', options: RECRAFT_FMT, default: 'png' },
    },
  },
  {
    // Google 官方 Gemini API（Interactions API），金鑰為 Supabase Secret GEMINI_API_KEY；費用由 Google 帳單收取
    // 同步回應（一次請求約數十秒），不需輪詢；4K 以上與「高」思考程度可能超過 Edge Function 時限，先不開放 8K、high
    id: 'nano-banana-3',
    label: 'Nano Banana 3',
    provider: 'google',
    sync: true,
    note: 'Google Gemini・可直接生成透明背景（另有少量思考與輸入費用，Google 帳單）',
    endpoints: { text: 'google/gemini-nano-banana-3', character: 'google/gemini-nano-banana-3' },
    omitAuto: ['aspect_ratio'], // 官方：不指定比例時跟參考圖同比例（文字生圖為 1:1）
    maxRefs: 10,
    params: {
      image_size: { label: '解析度', options: GEMINI_SIZES.map((k) => [k, k]), default: '1K' },
      aspect_ratio: arParam(NB_AR),
      background: { label: '背景', options: [['auto', '自動'], ['transparent', '透明'], ['opaque', '不透明']], default: 'auto' },
      thinking_level: { label: '思考程度', options: [['medium', '標準'], ['minimal', '快速']], default: 'medium' },
    },
  },
];
export const defaultOf = (p, mode) => p.defaults?.[mode] ?? p.default;
// 送出的參數：omitAuto 的參數選「自動」時不送（交給模型預設）
export function buildParams(m, values) {
  return Object.fromEntries(Object.entries(values).filter(([k, v]) => !(v === 'auto' && m.omitAuto?.includes(k))));
}
export const modelsFor = (mode) => MODELS.filter((m) => m.endpoints[mode]);
export const maxCountOf = (m) => m.maxCount || 4;

// ── 生成資源與成本控制（設定來自 Edge Function limits，與 lib/limits.ts 相同規則）──
// 解析度等級：1K 草稿、2K 標準（1.5K 歸在標準）、4K 高畫質、8K 超高畫質；選單只列模型實際支援且管理員開放的
export const TIERS = ['draft', 'standard', 'high', 'ultra'];
export const TIER_LABEL = { draft: '草稿', standard: '標準', high: '高畫質', ultra: '超高畫質' };
export const TIER_HINT = { draft: '快速預覽、測試', standard: '一般圖片', high: '正式成品', ultra: '特殊用途' };
export function tierOf(v) {
  const x = String(v ?? '').toLowerCase();
  return x === '1k' ? 'draft' : x === '1.5k' || x === '2k' ? 'standard' : x === '4k' ? 'high' : x === '8k' ? 'ultra' : null;
}
export const resolutionKey = (m) => ['image_size', 'resolution'].find((k) => m.params[k]) || null;
// [[值, 顯示文字]]；未開放的等級不列出
export function tierOptions(m, enabled = TIERS) {
  const k = resolutionKey(m); if (!k) return [];
  return m.params[k].options.filter(([v]) => { const t = tierOf(v); return !t || enabled.includes(t); }).map(([v, l]) => { const t = tierOf(v); return [v, t ? `${TIER_LABEL[t]} ${l}` : l]; });
}
// 預設解析度：設定的預設等級（草稿）；模型沒有該等級時用最低的開放等級（例如 Kling 沒有 1K → 2K）。不會自動提高到使用者沒選的等級以上
export function defaultResolution(m, cfg) {
  const opts2 = tierOptions(m, cfg?.tiers || TIERS);
  if (!opts2.length) return null;
  const want = cfg?.defaults?.tier || 'draft';
  return (opts2.find(([v]) => tierOf(v) === want) || opts2[0])[0];
}
// 可選張數：設定的選項（預設 1、2、4）中不超過模型與單次上限的
export function countOptions(m, cfg) {
  const max = Math.min(maxCountOf(m), cfg?.maxPerRequest ?? Infinity);
  const list = (cfg?.counts || [1, 2, 4]).filter((c) => c <= max);
  return list.length ? list : [1];
}
// 預算用量：回傳各項比例與是否達 80%（warn）／100%（blocked）；只看有設定上限的項目
const PERIODS = [['user', 'dailyUsd', '個人今日預算'], ['user', 'monthlyUsd', '個人本月預算'], ['user', 'dailyImages', '個人今日張數'], ['user', 'monthlyImages', '個人本月張數'],
  ['org', 'dailyUsd', '全公司今日預算'], ['org', 'monthlyUsd', '全公司本月預算'], ['org', 'dailyImages', '全公司今日張數'], ['org', 'monthlyImages', '全公司本月張數']];
export function budgetStatus(q) {
  const lim = q?.limits || {}; const used = q?.used || {}; const ratio = lim.warnRatio ?? 0.8;
  const items = PERIODS.map(([scope, key, label]) => {
    const limit = lim[scope]?.[key]; const u = Number(used[scope]?.[key] ?? 0);
    return limit == null ? null : { scope, key, label, used: u, limit: Number(limit), ratio: Number(limit) > 0 ? u / Number(limit) : 1, usd: key.endsWith('Usd') };
  }).filter(Boolean);
  const top = items.reduce((a, b) => (!a || b.ratio > a.ratio ? b : a), null);
  return { items, top, warn: !!top && top.ratio >= ratio, blocked: items.some((x) => x.ratio >= 1) };
}
// 送出計畫：系列模式一次請求 n 張；其他模型每張一個請求
export function planRequests(m, mode, n) {
  if (m.series && n >= m.series.min) return { endpoint: m.series[mode], requests: 1, perRequest: Math.min(n, m.series.max), series: true };
  return { endpoint: m.endpoints[mode], requests: n, perRequest: 1, series: false };
}
// 參考圖是否符合模型限制；回傳錯誤訊息或空字串
export function refProblem(m, { width, height } = {}) {
  const r = m.refRule; if (!r || !width || !height) return '';
  if (Math.min(width, height) < r.minSide) return `${m.label} 的參考圖邊長需至少 ${r.minSide} px`;
  const ratio = width / height;
  if (ratio < r.minRatio || ratio > r.maxRatio) return `${m.label} 的參考圖長寬比需在 2:5 到 5:2 之間`;
  return '';
}
export const modelById = (id) => MODELS.find((m) => m.id === id) || MODELS[0];

// 角色延伸：選項以中文顯示、以英文送出（模型對英文指令較穩定）
export const ACTIONS = [['', '不指定'], ['standing', '站立'], ['sitting', '坐下'], ['running', '奔跑'], ['jumping', '跳躍'], ['waving hand', '揮手'], ['walking', '走路'], ['pointing forward', '指向前方']];
export const EXPRESSIONS = [['', '不指定'], ['happy smiling', '開心'], ['angry', '生氣'], ['surprised', '驚訝'], ['sad', '悲傷'], ['calm', '平靜'], ['laughing', '大笑']];
export const VIEWS = [['', '不指定'], ['front view', '正面'], ['back view', '背面'], ['side view', '側面'], ['three-quarter view (45 degrees)', '45 度']];
export const SCENES = [['', '不指定'], ['indoor room', '室內'], ['outdoor park', '戶外'], ['festive celebration with decorations', '節慶'], ['forest', '森林'], ['plain white background', '白色背景']];
export const FRAMINGS = [['', '不指定'], ['full body shot', '全身'], ['half body shot', '半身'], ['close-up portrait', '特寫']];
export const STYLES = [['', '不指定'], ['flat vector illustration', '扁平插畫'], ['cute cartoon', '卡通'], ['watercolor painting', '水彩'], ['3D render', '3D 渲染'], ['pixel art', '像素風'], ['photorealistic', '寫實攝影'], ['anime style', '動漫']];

const pick = (list, v) => list.find(([k]) => k === v)?.[0] || '';

// 角色延伸提示詞：固定「保持同一角色」的指令＋使用者選的變化；角色特徵由使用者填寫（之後可改為 AI 分析）
// 逐張說明參考圖：前 refCount 張是角色、最後一張（hasPose）只參考姿勢；Kling 用官方 @image_n 寫法
function refLegend(refCount, hasPose, refSyntax) {
  if (!refCount) return '';
  const at = refSyntax === 'at';
  const names = Array.from({ length: refCount }, (_, i) => `@image_${i + 1}`);
  const chars = at
    ? `${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)} show` : `${names[0]} shows`} the character`
    : `${refCount > 1 ? `Images 1-${refCount} show` : 'Image 1 shows'} the character`;
  const pose = hasPose ? ` ${at ? `@image_${refCount + 1}` : `Image ${refCount + 1}`} is only a pose reference; do not copy its character design.` : '';
  return `${chars}.${pose}`;
}

// ── 角色庫：特徵鎖定（第 1 階段）──
// [鍵, 中文名稱, 對應的特徵欄位, 英文提示詞]；預設鎖定五官、比例、輪廓、配色、畫風，服裝與配件可變；姿勢、表情、視角、背景、場景永遠可變
export const LOCK_ITEMS = [
  ['face', '五官造型', ['face', 'hair'], 'face and facial features, hairstyle'],
  ['proportions', '身體比例', ['proportions'], 'body and head proportions'],
  ['silhouette', '角色輪廓', ['silhouette'], 'overall silhouette and outline'],
  ['palette', '主體配色', ['palette'], 'main color palette'],
  ['style', '材質與畫風', ['materials', 'style'], 'materials, rendering and art style'],
  ['outfit', '服裝', ['outfit'], 'outfit'],
  ['accessories', '配件', ['accessories'], 'accessories'],
];
export const DEFAULT_LOCKS = { face: true, proportions: true, silhouette: true, palette: true, style: true, outfit: false, accessories: false };
export const FREE_CHANGES = ['姿勢', '表情', '視角', '背景', '場景'];
export const lockedCount = (locks = {}) => LOCK_ITEMS.filter(([k]) => ({ ...DEFAULT_LOCKS, ...locks })[k]).length;
// 修改要求碰到鎖定項目：以關鍵字判斷（不花 AI 費用）；回傳衝突的鎖定鍵（依 LOCK_ITEMS 順序）
const LOCK_WORDS = {
  face: ['臉', '五官', '眼睛', '眼型', '鼻', '嘴', '髮', 'face', 'eyes', 'hair'],
  proportions: ['比例', '身高', '體型', '頭身', '胖', '瘦', 'Q版', 'Q 版', 'chibi', 'proportion'],
  silhouette: ['輪廓', '外型', '外形', '剪影', 'silhouette'],
  palette: ['顏色', '配色', '色', 'color', 'colour'],
  style: ['畫風', '風格', '材質', '質感', '寫實', '水彩', '3D', '像素', '動漫', '卡通', 'style', 'realistic'],
  outfit: ['服裝', '衣', '西裝', '裙', '褲', '外套', 'outfit', 'clothes'],
  accessories: ['配件', '帽', '眼鏡', '飾品', '項鍊', '武器', 'accessor'],
};
export function lockConflicts(text = '', locks = DEFAULT_LOCKS) {
  const t = String(text).toLowerCase();
  if (!t.trim()) return [];
  const eff = { ...DEFAULT_LOCKS, ...locks };
  return LOCK_ITEMS.map(([k]) => k).filter((k) => eff[k] && LOCK_WORDS[k].some((w) => t.includes(w.toLowerCase())));
}

// 角色延伸提示詞：固定「保持同一角色」的指令＋使用者選的變化
// 有角色時：鎖定特徵寫成「必須保持」（含色碼）、未鎖定列為「允許變更」；前 charRefs 張參考圖是角色（第 1 張為基準圖）
function legend({ charRefs, refCount, hasPose, refSyntax, name }) {
  const at = refSyntax === 'at';
  const ref = (i) => (at ? `@image_${i}` : `Image ${i}`);
  const span = (a, b) => (at ? Array.from({ length: b - a + 1 }, (_, i) => `@image_${a + i}`).join(', ') : `Images ${a}-${b}`);
  const out = [];
  if (charRefs) out.push(charRefs > 1 ? `${span(1, charRefs)} show the character "${name}"; ${at ? '@image_1' : 'image 1'} is the master reference — match it most closely.` : `${ref(1)} shows the character "${name}".`);
  if (refCount) out.push(refCount > 1 ? `${span(charRefs + 1, charRefs + refCount)} are additional references of the same character.` : `${ref(charRefs + 1)} is an additional reference of the same character.`);
  if (hasPose) out.push(`${ref(charRefs + refCount + 1)} is only a pose reference; do not copy its character design.`);
  return out.join(' ');
}

export function characterPrompt({ features = '', action = '', expression = '', view = '', scene = '', framing = '', custom = '', hasPose = false, refCount = 0, refSyntax = '', character = null, locks = null, charRefs = 0 }) {
  const changes = [
    pick(ACTIONS, action) && `pose: ${pick(ACTIONS, action)}`,
    pick(EXPRESSIONS, expression) && `expression: ${pick(EXPRESSIONS, expression)}`,
    pick(VIEWS, view) && `camera angle: ${pick(VIEWS, view)}`,
    pick(FRAMINGS, framing) && `framing: ${pick(FRAMINGS, framing)}`,
    pick(SCENES, scene) && `scene: ${pick(SCENES, scene)}`,
  ].filter(Boolean);
  if (!character) {
    return [
      'Create a new image of the exact same character shown in the reference images.',
      'Keep the character identical: same face, facial features, body and head proportions, colors, outfit, accessories, markings, line style and art style.',
      'Do not redesign the character and do not change its colors, proportions or clothing unless explicitly requested.',
      features.trim() && `Character details to preserve: ${features.trim()}`,
      refCount ? refLegend(refCount, hasPose, refSyntax) : hasPose && 'Use the last reference image only as a pose reference; do not copy its character design.',
      changes.length && `Change only the following: ${changes.join('; ')}.`,
      custom.trim() && `Additional instructions: ${custom.trim()}`,
    ].filter(Boolean).join('\n');
  }
  const f = character.features || {};
  const eff = { ...DEFAULT_LOCKS, ...(locks || character.locks || {}) };
  const valueOf = ([k, , fields]) => {
    const v = fields.map((x) => String(f[x] || '').trim()).filter(Boolean).join('；');
    return k === 'palette' && f.colors?.length ? `${v}${v ? ' ' : ''}(colors ${f.colors.join(', ')})` : v;
  };
  const locked = LOCK_ITEMS.filter(([k]) => eff[k]).map((it) => { const v = valueOf(it); return v ? `${it[3]}: ${v}` : it[3]; });
  const free = [...LOCK_ITEMS.filter(([k]) => !eff[k]).map((it) => { const v = valueOf(it); return v ? `${it[3]} (currently ${v})` : it[3]; }), 'pose', 'expression', 'camera angle', 'background', 'scene'];
  return [
    'Create a new image of the exact same character shown in the reference images.',
    legend({ charRefs, refCount, hasPose, refSyntax, name: character.name }),
    locked.length && `Keep exactly the same (locked): ${locked.join('; ')} — as in the reference images.`,
    `May change when requested: ${free.join(', ')}.`,
    'If an instruction conflicts with a locked item, keep the locked item.',
    String(character.prompt || '').trim() && `Character notes: ${String(character.prompt).trim()}`,
    features.trim() && `Character details to preserve: ${features.trim()}`,
    changes.length && `Change only the following: ${changes.join('; ')}.`,
    custom.trim() && `Additional instructions: ${custom.trim()}`,
  ].filter(Boolean).join('\n');
}

export function textPrompt({ prompt = '', style = '', framing = '' }) {
  return [prompt.trim(), pick(STYLES, style) && `Style: ${pick(STYLES, style)}.`, pick(FRAMINGS, framing) && `Framing: ${pick(FRAMINGS, framing)}.`].filter(Boolean).join('\n');
}

// 參考圖：縮到長邊 2048 以內、轉成 PNG（有透明）或 JPEG，控制上傳大小
export async function prepareImage(file, max = 2048) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('只支援 PNG、JPG、WEBP');
  if (file.size > 20 * 1024 * 1024) throw new Error('圖片超過 20 MB');
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale); const h = Math.round(bmp.height * scale);
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  canvas.getContext('2d').drawImage(bmp, 0, 0, w, h); bmp.close?.();
  const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const dataUrl = canvas.toDataURL(type, 0.92);
  if (dataUrl.length > 10.5 * 1024 * 1024) throw new Error('圖片過大，請換一張較小的圖片');
  return { dataUrl, type, width: w, height: h };
}

// data URL（生成結果、去背結果、上傳的圖）：PNG／JPG／WEBP 縮到長邊 max；其他格式（預覽模式的示範 SVG）原樣使用
export async function shrinkDataUrl(dataUrl, max = 2048) {
  const type = /^data:([\w/+.-]+)[;,]/.exec(dataUrl)?.[1] || '';
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) return { dataUrl, type: type || 'image/png' };
  const blob = await (await fetch(dataUrl)).blob();
  return prepareImage(blob, max);
}

export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `k${Date.now()}${Math.random().toString(36).slice(2)}`);

// 圖層拆分紀錄：同一張原圖可能拆過多次，依 run（該次的 usage id）分組，最新的在前；每組依層序（由下到上）
export function groupLayerRuns(list) {
  const map = new Map();
  for (const l of list || []) {
    const key = l.run ?? 'legacy';
    if (!map.has(key)) map.set(key, { run: key, createdAt: l.createdAt ?? null, items: [] });
    map.get(key).items.push({ ...l, visible: l.visible ?? true });
  }
  return [...map.values()]
    .map((r) => ({ ...r, items: r.items.sort((a, b) => a.index - b.index) }))
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
}


// 智慧拆圖層・依辨識結果建議拆分設定（與 Edge Function providers/gemini.ts 的 suggestSplit 相同規則；預覽模式使用）
// 有主角 → 角色拆件（元素不含主角本身）；元素依由後到前、取自動拆分可分離的上限；背景不列入
export function suggestSplit({ elements = [] } = {}) {
  const main = elements.find((e) => e.main_character);
  const max = 6 - (main ? 2 : 1);
  return { split: main ? 'character' : 'scene', layers: 'auto', elements: elements.filter((e) => e !== main && e.category !== '背景').slice(0, max).map((e) => e.name).join('、') };
}
