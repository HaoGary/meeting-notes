// Notion 文件同步：帳號授權（Notion OAuth、Google OAuth 2.0）與 Google 選擇器的短期存取權杖
//
// POST { action: 'start', provider: 'notion'|'google', returnUrl }  → { url }（前端導向授權頁）
// GET  ?code=…&state=…（Notion／Google 授權完成後導回這裡）     → 交換權杖、加密存入 Vault、導回系統
// POST { action: 'picker' }                                       → { accessToken, expiresAt, apiKey, appId }
//
// - 部署時 verify_jwt = false（授權導回時沒有登入權杖；POST 一律自行驗證登入）
// - 長期憑證（refresh token、Notion access token）只存在 Vault，不回傳給前端；
//   選擇器需要的 Google 存取權杖約 1 小時失效、範圍只有 drive.file
// - Secrets：NOTION_CLIENT_ID、NOTION_CLIENT_SECRET、GOOGLE_CLIENT_ID、GOOGLE_CLIENT_SECRET、GOOGLE_PICKER_API_KEY、GOOGLE_PROJECT_NUMBER
import { ApiError, CORS, ENV, GOOGLE_SCOPE, Google, REDIRECT_URI, errorResponse, json, svcRpc, userClient, userRpc, isAllowedReturnUrl } from '../_shared/notionSync.ts';

const page = (title: string, msg: string) => new Response(
  `<!DOCTYPE html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>`
  + `<body style="font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 16px;line-height:1.7"><h2>${title}</h2><p>${msg}</p></body></html>`,
  { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const back = (returnUrl: string, result: string) => {
  const u = new URL(returnUrl);
  u.searchParams.set('ns_auth', result);
  u.hash = 'notion-sync';
  return Response.redirect(u.toString(), 302);
};
const b64urlJson = (s: string) => JSON.parse(atob(s.replace(/-/g, '+').replace(/_/g, '/')));

async function callback(url: URL) {
  const state = url.searchParams.get('state') || '';
  const s = state ? await svcRpc('ns_auth_consume', { p_state: state }) : null;
  if (!s) return page('連結已逾時', '這個授權連結已失效（超過 10 分鐘或已使用過）。請回到系統的「Notion 文件同步」重新連結。');
  const code = url.searchParams.get('code');
  if (!code) return back(s.returnUrl, `${s.provider}_denied`);
  try {
    if (s.provider === 'notion') {
      const res = await fetch('https://api.notion.com/v1/oauth/token', {
        method: 'POST', headers: { Authorization: `Basic ${btoa(`${ENV.notionId}:${ENV.notionSecret}`)}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI }),
      });
      const t = await res.json().catch(() => ({}));
      if (!res.ok || !t.access_token) throw new Error(`Notion token ${res.status} ${t.error || ''}`);
      await svcRpc('ns_save_credentials', {
        p_user: s.userId, p_provider: 'notion', p_scopes: '',
        p_token: { access_token: t.access_token, refresh_token: t.refresh_token || null, bot_id: t.bot_id, workspace_id: t.workspace_id },
        p_label: t.workspace_name || 'Notion 工作區', p_account: t.bot_id || null,
      });
    } else {
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: ENV.googleId, client_secret: ENV.googleSecret, redirect_uri: REDIRECT_URI, grant_type: 'authorization_code' }),
      });
      const t = await res.json().catch(() => ({}));
      if (!res.ok || !t.refresh_token) throw new Error(`Google token ${res.status} ${t.error || 'no refresh_token'}`);
      if (!String(t.scope || '').includes('drive.file')) return back(s.returnUrl, 'google_scope');
      const claims = t.id_token ? b64urlJson(t.id_token.split('.')[1]) : {};
      await svcRpc('ns_save_credentials', {
        p_user: s.userId, p_provider: 'google', p_token: { refresh_token: t.refresh_token },
        p_label: claims.email || 'Google 帳號', p_account: claims.sub || null, p_scopes: t.scope || '',
      });
    }
    return back(s.returnUrl, `${s.provider}_ok`);
  } catch (e) {
    console.error(e);
    return back(s.returnUrl, `${s.provider}_failed`);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = new URL(req.url);
  if (req.method === 'GET') return callback(url);
  if (req.method !== 'POST') return json(405, { error: { message: '不支援的方法' } });
  try {
    const auth = req.headers.get('Authorization') || '';
    if (!auth) throw new ApiError(401, '請先登入', 'NOT_LOGGED_IN');
    const body = await req.json().catch(() => ({}));
    if (body.action === 'start') {
      const provider = body.provider;
      if (provider === 'notion' && !(ENV.notionId && ENV.notionSecret)) throw new ApiError(503, 'Notion 整合尚未設定，請聯絡系統管理員', 'NOT_CONFIGURED');
      if (provider === 'google' && !(ENV.googleId && ENV.googleSecret)) throw new ApiError(503, 'Google 授權尚未設定，請聯絡系統管理員', 'NOT_CONFIGURED');
      const returnUrl = String(body.returnUrl || '');
      if (!isAllowedReturnUrl(returnUrl)) throw new ApiError(422, '返回網址不是本系統的網址', 'BAD_RETURN_URL');
      const state = await userRpc(auth, 'ns_auth_start', { p_provider: provider, p_return_url: returnUrl });
      const target = provider === 'notion'
        ? `https://api.notion.com/v1/oauth/authorize?${new URLSearchParams({ client_id: ENV.notionId, response_type: 'code', owner: 'user', redirect_uri: REDIRECT_URI, state })}`
        : `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: ENV.googleId, redirect_uri: REDIRECT_URI, response_type: 'code', scope: GOOGLE_SCOPE, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state })}`;
      return json(200, { url: target });
    }
    if (body.action === 'picker') {
      const status = await userRpc(auth, 'ns_status');
      if (!status?.allowed) throw new ApiError(403, '沒有「Notion 文件同步」權限', 'FORBIDDEN');
      if (!ENV.pickerKey || !ENV.projectNumber) throw new ApiError(503, 'Google 資料夾選擇器尚未設定，請聯絡系統管理員', 'NOT_CONFIGURED');
      const { data } = await userClient(auth).auth.getUser(auth.replace(/^Bearer\s+/i, ''));
      if (!data?.user) throw new ApiError(401, '請先登入', 'NOT_LOGGED_IN');
      const g = await Google.forUser(data.user.id);
      const { token, expiresAt } = await g.accessToken();
      return json(200, { accessToken: token, expiresAt, apiKey: ENV.pickerKey, appId: ENV.projectNumber });
    }
    throw new ApiError(400, '不支援的操作', 'BAD_REQUEST');
  } catch (e) { return errorResponse(e); }
});
