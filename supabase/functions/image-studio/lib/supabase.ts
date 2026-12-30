// Supabase 連線與權限：服務金鑰（Dashboard 測試）、具「使用 AI 圖像工作室」（ai.image_studio）或「權限管理」（system.permissions）的使用者
// deno-lint-ignore no-import-prefix -- Supabase Edge Functions 慣用寫法，不另設 deno.json
import { createClient } from 'npm:@supabase/supabase-js@2';
import { ApiError } from './http.ts';

const envKey = (json: string, legacy: string) => {
  try { const k = JSON.parse(Deno.env.get(json) ?? '{}').default; if (k) return k as string; } catch { /* 使用舊金鑰 */ }
  return Deno.env.get(legacy) || '';
};
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SECRET_KEY = envKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
const LEGACY_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const PUBLISHABLE_KEY = envKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
const clientOpts = { auth: { persistSession: false, autoRefreshToken: false } };
export const admin = createClient(SUPABASE_URL, SECRET_KEY, clientOpts);

// 服務金鑰：只接受與本專案伺服器端金鑰完全相同的值（Authorization: Bearer 或 apikey 標頭皆可）
// Dashboard 的 Test 使用新版 API 金鑰（sb_secret_…）時放在 apikey 標頭、且不是 JWT，因此不能只看 Authorization
const allSecretKeys = () => { try { return Object.values(JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')).map(String); } catch { return []; } };
const SERVICE_KEYS = [SECRET_KEY, LEGACY_SERVICE_KEY, ...allSecretKeys()].filter((k) => k && k.length >= 20);
const isServiceKey = (v: string) => !!v && SERVICE_KEYS.some((k) => k === v);

// canConfigure：是否為系統管理者（可調整資源設定）；只有用到時才查詢，一般請求維持 1 次權限查詢
export async function authorize(req: Request): Promise<{ by: 'service' | 'user'; userId: string | null; canConfigure: () => Promise<boolean> }> {
  const bearer = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim() || '';
  const apikey = req.headers.get('apikey')?.trim() || '';
  if (isServiceKey(bearer) || isServiceKey(apikey)) return { by: 'service', userId: null, canConfigure: () => Promise.resolve(true) };
  const token = bearer;
  if (!token) throw new ApiError(401, `請先登入（未收到 Authorization 標頭${apikey ? '；apikey 不是本專案的服務金鑰' : ''}）`, 'NOT_LOGGED_IN');
  const { data: auth, error } = await admin.auth.getUser(token);
  if (error || !auth.user) throw new ApiError(401, '登入已失效，請重新登入', 'SESSION_EXPIRED');
  const asUser = createClient(SUPABASE_URL, PUBLISHABLE_KEY, { ...clientOpts, global: { headers: { Authorization: `Bearer ${token}` } } });
  // 「使用 AI 圖像工作室」權限，或系統管理者（權限管理）
  const has = async (key: string) => { const { data, error } = await asUser.rpc('has_perm', { p_key: key }); return !error && data === true; };
  let sys: Promise<boolean> | null = null;
  const isSys = () => (sys ??= has('system.permissions'));
  if (!(await has('ai.image_studio')) && !(await isSys())) throw new ApiError(403, '沒有「使用 AI 圖像工作室」權限，請洽系統管理者', 'FORBIDDEN');
  return { by: 'user', userId: auth.user.id, canConfigure: isSys };
}
