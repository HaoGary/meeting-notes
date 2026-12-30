// 生成資源與成本控制：設定（app_settings.image_studio_limits）、送出前預留額度（RPC image_studio_reserve）、
// 完成後回寫實際用量、可安全重試的請求重試、解析度等級、參數指紋
// - 上限與預算一律在資料庫內加鎖檢查（並行請求依序檢查，不會一起超額）；前端只做提示
// - 價格全部來自設定（管理員可調整），程式不寫死價格；設定缺少價格時預估金額為 null
import { admin } from './supabase.ts';
import { ApiError } from './http.ts';

export type Limits = {
  defaults: { count: number; tier: string; refs: number };
  counts: number[];
  maxPerRequest: number | null;
  maxRefs: number;
  recommendRefs: number;
  tiers: string[];
  retry: number;
  warnRatio: number;
  user: Record<string, number | null>;
  org: Record<string, number | null>;
  prices: { google?: Record<string, number>; flashLite?: { input: number; output: number }; recraft?: Record<string, number> };
};

export const TIERS = ['draft', 'standard', 'high', 'ultra'] as const;
const PERIOD_KEYS = ['dailyImages', 'monthlyImages', 'dailyUsd', 'monthlyUsd'];
// 設定不存在時的行為：不限制張數與預算，但價格未知（預估金額為 null），預設 1 張、草稿、1 張參考圖
const FALLBACK: Limits = {
  defaults: { count: 1, tier: 'draft', refs: 1 }, counts: [1, 2, 4], maxPerRequest: 4, maxRefs: 5, recommendRefs: 3,
  tiers: [...TIERS], retry: 1, warnRatio: 0.8, user: {}, org: {}, prices: {},
};

export async function loadLimits(): Promise<Limits> {
  const { data, error } = await admin.from('app_settings').select('value').eq('key', 'image_studio_limits').limit(1);
  if (error) throw new ApiError(500, '讀取資源設定失敗', 'DB_ERROR');
  // deno-lint-ignore no-explicit-any
  const v = ((data as any[] | null)?.[0]?.value ?? {}) as Partial<Limits>;
  return { ...FALLBACK, ...v, defaults: { ...FALLBACK.defaults, ...(v.defaults ?? {}) }, prices: { ...(v.prices ?? {}) } };
}

// ── 解析度等級：依各模型實際支援的值對應（1K 草稿、2K 標準、4K 高畫質、8K 超高畫質；1.5K 歸在標準）──
export function tierOf(value: unknown): string | null {
  const v = String(value ?? '').toLowerCase();
  if (v === '1k') return 'draft';
  if (v === '1.5k' || v === '2k') return 'standard';
  if (v === '4k') return 'high';
  if (v === '8k') return 'ultra';
  return null;
}
export const resolutionOf = (input: Record<string, unknown>) => input.image_size ?? input.resolution ?? null;
export function checkTier(input: Record<string, unknown>, cfg: Limits) {
  const t = tierOf(resolutionOf(input));
  if (t && !cfg.tiers.includes(t)) throw new ApiError(422, '這個解析度目前未開放，請改用其他解析度或洽系統管理者', 'TIER_DISABLED');
}

// ── 價格（來自設定）──
export const googleImageUsd = (cfg: Limits, size: unknown) => {
  const p = cfg.prices.google?.[String(size || '1K')];
  return Number.isFinite(p) ? Number(p) : null;
};
export const recraftUsd = (cfg: Limits, kind: 'upscale' | 'remove_bg') => {
  const p = cfg.prices.recraft?.[kind];
  return Number.isFinite(p) ? Number(p) : null;
};
// Gemini Flash-Lite 依實際 token 計費（輸出含思考）
// deno-lint-ignore no-explicit-any
export function tokenUsage(u: any) {
  const input = Number(u?.total_input_tokens) || 0;
  const output = (Number(u?.total_output_tokens) || 0) + (Number(u?.total_thought_tokens) || 0);
  return input || output ? { input, output } : null;
}
export function flashLiteUsd(cfg: Limits, t: { input: number; output: number } | null) {
  const p = cfg.prices.flashLite;
  if (!t || !p || !Number.isFinite(p.input) || !Number.isFinite(p.output)) return null;
  return (t.input * p.input + t.output * p.output) / 1e6;
}

// ── 額度預留與回寫 ──
// 資料庫還沒執行這個功能的 SQL（找不到 RPC）：明確告知，而不是一般的伺服器錯誤
// deno-lint-ignore no-explicit-any
const dbError = (error: any, message: string) => (error?.code === 'PGRST202' || error?.code === '42883'
  ? new ApiError(503, '資料庫尚未更新：請系統管理者在 Supabase SQL Editor 執行 20270108090000_image_studio_limits.sql', 'DB_NOT_MIGRATED')
  : new ApiError(500, message, 'DB_ERROR'));
const PERIOD_LABEL: Record<string, string> = { daily: '今日', monthly: '本月' };
// deno-lint-ignore no-explicit-any
export function limitMessage(r: any) {
  if (r.code === 'OVER_REQUEST') return `單次最多生成 ${r.limit} 張`;
  const who = r.scope === 'org' ? '全公司' : '個人';
  const what = r.metric === 'images' ? `${r.limit} 張` : `US$${Number(r.limit).toFixed(2)}`;
  return `已達${who}${PERIOD_LABEL[r.period] ?? ''}${r.metric === 'images' ? '生成張數' : '預算'}上限（${what}），已停止新增付費工作；如需調整請洽系統管理者`;
}

export type Reserved = { id: string | null; warn: boolean; used: unknown };
// images：本次生成張數（圖層拆分、分析、去背、放大填 0）；usd：本次預估金額（未知時 null，以 0 佔用）
export async function reserve(userId: string | null, images: number, usd: number | null, row: Record<string, unknown>): Promise<Reserved> {
  const { data, error } = await admin.rpc('image_studio_reserve', { p_user: userId, p_images: images, p_usd: usd, p_row: row });
  if (error) throw dbError(error, '檢查用量失敗，請稍後再試');
  // deno-lint-ignore no-explicit-any
  const r = data as any;
  if (!r?.ok) throw new ApiError(429, limitMessage(r ?? {}), r?.code === 'OVER_REQUEST' ? 'OVER_REQUEST' : 'OVER_LIMIT');
  return { id: r.id ? String(r.id) : null, warn: r.warn === true, used: r.used ?? null };
}

// 已用完時提早擋下（例如在上傳角色圖之前）；真正的檢查仍在 reserve 內加鎖執行
export async function precheck(userId: string | null, cfg: Limits) {
  // deno-lint-ignore no-explicit-any
  const q = await quota(userId) as any;
  for (const scope of ['user', 'org'] as const) {
    for (const k of PERIOD_KEYS) {
      const lim = cfg[scope]?.[k];
      if (lim === null || lim === undefined) continue;
      const cur = Number(q?.used?.[scope]?.[k] ?? 0);
      if (cur >= Number(lim)) throw new ApiError(429, limitMessage({ code: 'OVER_LIMIT', scope, period: k.startsWith('daily') ? 'daily' : 'monthly', metric: k.endsWith('Images') ? 'images' : 'usd', limit: lim }), 'OVER_LIMIT');
    }
  }
}

export async function finish(id: string | null, patch: Record<string, unknown>) {
  if (!id) return;
  const { error } = await admin.from('image_studio_usage').update(patch).eq('id', id);
  if (error) console.error('image-studio usage finish failed', error.code);
}

export async function quota(userId: string | null) {
  const { data, error } = await admin.rpc('image_studio_quota', { p_user: userId });
  if (error) throw dbError(error, '讀取用量失敗');
  return data;
}

// ── 可安全重試：只重試「確定沒有被處理」或「帶冪等鍵、重送不會重複建立」的錯誤；最多 max 次 ──
export async function withRetry<T>(fn: () => Promise<T>, safe: (e: unknown) => boolean, max: number): Promise<{ value: T; retries: number }> {
  let retries = 0;
  for (;;) {
    try { return { value: await fn(), retries }; } catch (e) {
      if (retries >= Math.max(0, Math.min(max, 2)) || !safe(e)) throw e;
      retries++;
      await new Promise((r) => setTimeout(r, 400 * retries));
    }
  }
}

// ── 參數指紋：模型＋參數（不含每次都會變的參考圖網址）＋角色與張數＋參考圖內容雜湊 ──
export async function paramsHash(parts: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

// ── 設定儲存（系統管理者）：逐項驗證，未列出的欄位不接受 ──
const num = (v: unknown, min: number, max: number, label: string, allowNull = false) => {
  if ((v === null || v === '' || v === undefined) && allowNull) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new ApiError(422, `${label}需為 ${min}–${max}`, 'BAD_SETTING');
  return n;
};
const int = (v: unknown, min: number, max: number, label: string, allowNull = false) => {
  const n = num(v, min, max, label, allowNull);
  if (n !== null && !Number.isInteger(n)) throw new ApiError(422, `${label}需為整數`, 'BAD_SETTING');
  return n;
};
// deno-lint-ignore no-explicit-any
export function cleanLimits(v: any): Limits {
  if (!v || typeof v !== 'object') throw new ApiError(422, '設定格式不正確', 'BAD_SETTING');
  const counts = Array.isArray(v.counts) ? [...new Set(v.counts.map((x: unknown) => int(x, 1, 10, '可選張數')))].sort((a, b) => Number(a) - Number(b)) as number[] : [];
  if (!counts.length) throw new ApiError(422, '至少要有一個可選張數', 'BAD_SETTING');
  const tiers = Array.isArray(v.tiers) ? TIERS.filter((t) => v.tiers.includes(t)) : [];
  if (!tiers.length) throw new ApiError(422, '至少要開放一種解析度', 'BAD_SETTING');
  const maxPerRequest = int(v.maxPerRequest, 1, 10, '單次張數上限', true);
  const maxRefs = int(v.maxRefs, 1, 10, '參考圖上限')!;
  // deno-lint-ignore no-explicit-any
  const period = (o: any, label: string) => Object.fromEntries(PERIOD_KEYS.map((k) => [k, k.endsWith('Usd') ? num(o?.[k], 0, 100000, `${label}預算`, true) : int(o?.[k], 0, 1000000, `${label}張數`, true)]));
  // deno-lint-ignore no-explicit-any
  const price = (o: any, keys: string[], label: string) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined && o?.[k] !== null && o?.[k] !== '').map((k) => [k, num(o[k], 0, 100, `${label} ${k} 單價`)!]));
  const defaults = { count: int(v.defaults?.count, 1, 10, '預設張數')!, tier: TIERS.includes(v.defaults?.tier) ? v.defaults.tier : 'draft', refs: int(v.defaults?.refs, 1, 10, '預設參考圖數')! };
  if (!counts.includes(defaults.count)) throw new ApiError(422, '預設張數需在可選張數之中', 'BAD_SETTING');
  if (defaults.refs > maxRefs) throw new ApiError(422, '預設參考圖數不可超過上限', 'BAD_SETTING');
  if (maxPerRequest !== null && counts.some((c) => c > maxPerRequest)) throw new ApiError(422, '可選張數不可超過單次張數上限', 'BAD_SETTING');
  const fl = v.prices?.flashLite;
  return {
    defaults, counts, maxPerRequest, maxRefs, recommendRefs: int(v.recommendRefs, 1, maxRefs, '建議參考圖數')!, tiers: [...tiers],
    retry: int(v.retry, 0, 2, '重試次數')!, warnRatio: num(v.warnRatio, 0.5, 0.99, '提醒門檻')!,
    user: period(v.user, '個人'), org: period(v.org, '全公司'),
    prices: {
      google: price(v.prices?.google, ['1K', '2K', '4K'], 'Nano Banana 3'),
      recraft: price(v.prices?.recraft, ['upscale', 'remove_bg'], 'Recraft'),
      ...(fl ? { flashLite: { input: num(fl.input, 0, 100, 'Flash-Lite 輸入單價')!, output: num(fl.output, 0, 100, 'Flash-Lite 輸出單價')! } } : {}),
    },
  };
}

export async function saveLimits(userId: string | null, v: unknown) {
  const value = cleanLimits(v);
  const { error } = await admin.from('app_settings').upsert({ key: 'image_studio_limits', value, updated_at: new Date().toISOString(), updated_by: userId });
  if (error) throw new ApiError(500, '儲存資源設定失敗', 'DB_ERROR');
  return value;
}
