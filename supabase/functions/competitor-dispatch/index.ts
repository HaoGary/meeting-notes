// 競品分析：喚醒 Worker（啟動一次 Google Cloud Run Job 執行）
// POST /functions/v1/competitor-dispatch   （前端在建立擷取／分析／PDF 任務後呼叫，或任務等待過久時重試）
// body { source: 'market' }：市場情報手動更新（檢查 mi_runs 佇列、需要「檢視市場情報」權限）；其他沿用競品分析
//
// - 需要登入且有「檢視競品分析」權限（以使用者身分呼叫 ca_config 檢查）
// - 佇列沒有任務、已有 Worker 正在執行、或 60 秒內已啟動過 → 不重複啟動
// - 兩種啟動方式（Supabase Secrets），擇一設定：
//   A. 喚醒服務（建議；組織禁止建立金鑰時使用）：CA_TRIGGER_URL、CA_TRIGGER_SECRET
//      → POST {CA_TRIGGER_URL}/run，由 Cloud Run 服務 ca-trigger 以自己的執行身分啟動 Job
//   B. 服務帳號金鑰：GCP_SA_KEY（JSON）、GCP_REGION、CA_JOB_NAME、GCP_PROJECT_ID（選填）
//   都未設定時回傳 { started: false, reason: 'not_configured' }，任務留在佇列，不影響資料
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const envKey = (jsonName: string, legacy: string) => {
  try { const k = JSON.parse(Deno.env.get(jsonName) ?? '{}').default; if (k) return k as string; } catch { /* 使用舊金鑰 */ }
  return Deno.env.get(legacy)!;
};
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SECRET_KEY = envKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
const PUBLISHABLE_KEY = envKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, SECRET_KEY, opts);

const THROTTLE_MS = 60_000;
const RUNNING_FRESH_MS = 3 * 60_000;

// ── Google OAuth：以服務帳號金鑰簽 JWT（RS256）換 access token ──
const b64url = (data: Uint8Array | string) => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
async function googleToken(sa: { client_email: string; private_key: string; token_uri?: string }) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: sa.token_uri || 'https://oauth2.googleapis.com/token', iat: now, exp: now + 600 }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`)));
  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${b64url(sig)}` }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error(`Google 授權失敗（${res.status}）：${body.error_description || body.error || ''}`);
  return body.access_token as string;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: { message: '只接受 POST' } });
  try {
    const auth = req.headers.get('Authorization') || '';
    if (!auth) return json(401, { error: { message: '請先登入', code: 'NOT_LOGGED_IN' } });
    // 以使用者身分檢查權限（ca_config 需要「檢視競品分析」）
    const body = await req.json().catch(() => ({}));
    const market = body?.source === 'market';
    const queue = market ? 'mi_runs' : 'ca_jobs';
    const user = createClient(SUPABASE_URL, PUBLISHABLE_KEY, { ...opts, global: { headers: { Authorization: auth } } });
    const { error: permErr } = await user.rpc(market ? 'mi_sync_status' : 'ca_config');
    if (permErr) return json(permErr.code === 'PT401' ? 401 : 403, { error: { message: permErr.message, code: permErr.hint || 'FORBIDDEN' } });

    // 市場情報：新聞收集（mi_runs）、指標同步（mk_sync_runs 的 fx_commodity、twse_revenue）與深度研究（mi_research）都算
    const count = async (table: string, status: string, fresh?: string) => {
      let q = admin.from(table).select('id', { count: 'exact', head: true }).eq('status', status);
      if (table === 'mk_sync_runs') q = q.in('dataset', ['fx_commodity', 'twse_revenue']);
      if (fresh) q = q.gte('heartbeat_at', fresh);
      return (await q).count || 0;
    };
    // mi_research（AI 深度研究）：資料表尚未建立（SQL 20270121090000 未執行）時 count 會回錯誤，視為 0
    const tables = market ? ['mi_runs', 'mk_sync_runs', 'mi_research'] : [queue];
    let queued = 0; for (const t of tables) queued += await count(t, 'queued');
    if (!queued) return json(200, { started: false, reason: 'no_jobs' });
    const fresh = new Date(Date.now() - RUNNING_FRESH_MS).toISOString();
    let running = 0; for (const t of tables) running += await count(t, 'running', fresh);
    if (running) return json(200, { started: false, reason: 'worker_running' });

    const { data: last } = await admin.from('app_settings').select('value').eq('key', 'ca_dispatch').maybeSingle();
    const lastAt = Number(last?.value?.at || 0);
    if (Date.now() - lastAt < THROTTLE_MS) return json(200, { started: false, reason: 'recently_started' });

    const triggerUrl = Deno.env.get('CA_TRIGGER_URL'); const triggerSecret = Deno.env.get('CA_TRIGGER_SECRET');
    if (triggerUrl && triggerSecret) {
      await admin.from('app_settings').upsert({ key: 'ca_dispatch', value: { at: Date.now(), via: 'trigger' }, updated_at: new Date().toISOString() });
      const r = await fetch(`${triggerUrl.replace(/\/$/, '')}/run`, { method: 'POST', headers: { 'X-Trigger-Secret': triggerSecret } });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) {
        await admin.from('app_settings').upsert({ key: 'ca_dispatch', value: { at: 0, error: `trigger HTTP ${r.status}: ${String(body.error || '').slice(0, 300)}` }, updated_at: new Date().toISOString() });
        console.error('喚醒服務失敗', r.status, body);
        return json(502, { error: { message: `無法啟動 Worker（喚醒服務 HTTP ${r.status}）`, code: 'DISPATCH_FAILED' } });
      }
      return json(200, body);
    }

    const raw = Deno.env.get('GCP_SA_KEY'); const region = Deno.env.get('GCP_REGION'); const job = Deno.env.get('CA_JOB_NAME');
    if (!raw || !region || !job) return json(200, { started: false, reason: 'not_configured' });
    const sa = JSON.parse(raw);
    const project = Deno.env.get('GCP_PROJECT_ID') || sa.project_id;

    // 先記錄時間再啟動，避免同時多個請求重複啟動
    await admin.from('app_settings').upsert({ key: 'ca_dispatch', value: { at: Date.now() }, updated_at: new Date().toISOString() });
    const token = await googleToken(sa);
    const res = await fetch(`https://run.googleapis.com/v2/projects/${project}/locations/${region}/jobs/${job}:run`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}',
    });
    if (!res.ok) {
      const text = await res.text();
      await admin.from('app_settings').upsert({ key: 'ca_dispatch', value: { at: 0, error: `HTTP ${res.status}: ${text.slice(0, 300)}` }, updated_at: new Date().toISOString() });
      console.error('Cloud Run 啟動失敗', res.status, text.slice(0, 500));
      return json(502, { error: { message: `無法啟動 Worker（Cloud Run HTTP ${res.status}）`, code: 'DISPATCH_FAILED' } });
    }
    const op = await res.json().catch(() => ({}));
    return json(200, { started: true, execution: op?.metadata?.name || op?.name || null });
  } catch (e) {
    console.error(e);
    return json(500, { error: { message: String((e as Error)?.message || e).slice(0, 300), code: 'DISPATCH_ERROR' } });
  }
});
