// deno-lint-ignore-file no-explicit-any require-await
// image-studio Edge Function 行為測試（不連線外部服務：以假的 fetch 模擬 Supabase、Higgsfield、Gemini、Recraft）
// 執行：deno test -A supabase/functions/image-studio/image-studio.test.ts
// 不依賴外部套件的簡單斷言
const show = (v: unknown) => JSON.stringify(v);
function assert(v: unknown, msg = '') { if (!v) throw new Error(`assert failed ${msg}`); }
function assertEquals(a: unknown, b: unknown, msg = '') { if (show(a) !== show(b)) throw new Error(`${msg}\n  actual:   ${show(a)}\n  expected: ${show(b)}`); }
function assertMatch(s: string, re: RegExp) { if (!re.test(s)) throw new Error(`${show(s)} does not match ${re}`); }

const SB = 'https://sb.test';
const SERVICE = 'sb_secret_test_service_key_0123456789';
Deno.env.set('SUPABASE_URL', SB);
Deno.env.set('SUPABASE_SECRET_KEYS', JSON.stringify({ default: SERVICE }));
Deno.env.set('SUPABASE_PUBLISHABLE_KEYS', JSON.stringify({ default: 'sb_publishable_test' }));
Deno.env.set('HF_API_KEY_SECRET', 'kid:ksecret');
Deno.env.set('GEMINI_API_KEY', 'gemini-test');
Deno.env.set('RECRAFT_API_TOKEN', 'recraft-test');

type Call = { url: string; method: string; headers: Headers; body: any };
let calls: Call[] = [];
let routes: [RegExp, (c: Call) => Response | Promise<Response>][] = [];
const j = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

globalThis.fetch = (async (input: Request | URL | string, init: RequestInit = {}) => {
  const url = String(input instanceof Request ? input.url : input);
  const method = (init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
  let body: any = init.body ?? null;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { /* 非 JSON */ } }
  const call = { url, method, headers, body };
  calls.push(call);
  for (const [re, fn] of routes) if (re.test(`${method} ${url}`)) return fn(call);
  return j(500, { error: `unmocked ${method} ${url}` });
}) as typeof fetch;

// 預設路由：Supabase 使用紀錄寫入／更新／查詢
// 資源設定（與 migration 20270108090000_image_studio_limits.sql 的預設值相同）；測試可改 limitsCfg 或 reserveResult
const DEFAULT_LIMITS = {
  defaults: { count: 1, tier: 'draft', refs: 1 }, counts: [1, 2, 4], maxPerRequest: 4, maxRefs: 5, recommendRefs: 3,
  tiers: ['draft', 'standard', 'high', 'ultra'], retry: 1, warnRatio: 0.8,
  user: { dailyImages: 30, monthlyImages: 300, dailyUsd: 2, monthlyUsd: 20 }, org: { dailyImages: 300, monthlyImages: 3000, dailyUsd: 20, monthlyUsd: 200 },
  prices: { google: { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 }, flashLite: { input: 0.30, output: 2.50 }, recraft: { upscale: 0.004, remove_bg: 0.01 } },
};
let limitsCfg: any = structuredClone(DEFAULT_LIMITS);
let reserveResult: ((c: Call) => any) | null = null;
let quotaUsed: any = { user: {}, org: {} };
let usageSeq = 0;
let walletHold: ((c: Call) => any) | null = null;
const baseRoutes = (): typeof routes => [
  [/^POST https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => new Response(null, { status: 201 })],
  [/^PATCH https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => new Response(null, { status: 204 })],
  [/^GET https:\/\/sb\.test\/rest\/v1\/app_settings/, () => j(200, limitsCfg ? [{ value: limitsCfg }] : [])],
  [/^POST https:\/\/sb\.test\/rest\/v1\/rpc\/image_studio_quota/, () => j(200, { used: quotaUsed, limits: limitsCfg })],
  [/^POST https:\/\/sb\.test\/rest\/v1\/rpc\/image_studio_reserve/, (c) => j(200, reserveResult ? reserveResult(c) : { ok: true, id: `usage-${++usageSeq}`, warn: false, used: {} })],
  // AI 點數：預設餘額足夠；測試可改 walletHold
  [/^POST https:\/\/sb\.test\/rest\/v1\/rpc\/wallet_hold/, (c) => j(200, walletHold ? walletHold(c) : { ok: true, id: 'hold-1', amount: 1.23, balance: 98.77 })],
  [/^POST https:\/\/sb\.test\/rest\/v1\/rpc\/wallet_settle/, () => j(200, { ok: true, charged: 1.23, balance: 98.77 })],
  [/^POST https:\/\/sb\.test\/rest\/v1\/rpc\/wallet_release/, () => j(200, { ok: true, balance: 100 })],
];

let handler: (req: Request) => Promise<Response>;
const realServe = Deno.serve;
(Deno as any).serve = (h: any) => { handler = h; return { finished: Promise.resolve() }; };
await import('./index.ts');
(Deno as any).serve = realServe;

const call = (body: unknown, headers: Record<string, string> = { apikey: SERVICE }) =>
  handler(new Request('http://fn.test/functions/v1/image-studio', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }));
const reset = (extra: typeof routes = []) => { calls = []; routes = [...extra, ...baseRoutes()]; limitsCfg = structuredClone(DEFAULT_LIMITS); reserveResult = null; walletHold = null; quotaUsed = { user: {}, org: {} }; };
// 使用紀錄：送出前預留（RPC 的 p_row＋預估金額）合併之後的回寫（PATCH）
const usageRows = () => {
  const rows: any[] = [];
  for (const c of calls) {
    if (c.url.includes('/rpc/image_studio_reserve')) rows.push({ ...c.body.p_row, user_id: c.body.p_user, est_usd: c.body.p_usd, reserveImages: c.body.p_images });
    else if (c.url.startsWith(`${SB}/rest/v1/image_studio_usage`) && c.method === 'POST') rows.push({ ...c.body });
    else if (c.url.startsWith(`${SB}/rest/v1/image_studio_usage`) && c.method === 'PATCH' && /[?&]id=eq\./.test(c.url) && rows.length) Object.assign(rows[rows.length - 1], c.body);
  }
  return rows;
};

Deno.test('未登入：401 NOT_LOGGED_IN；apikey 不是服務金鑰時說明', async () => {
  reset();
  let r = await call({ action: 'verify' }, {});
  assertEquals(r.status, 401);
  assertEquals((await r.json()).error.code, 'NOT_LOGGED_IN');
  r = await call({ action: 'verify' }, { apikey: 'sb_publishable_xxxxxxxxxxxxxxxxxxxx' });
  assertMatch((await r.json()).error.message, /apikey 不是本專案的服務金鑰/);
});

Deno.test('estimate：Higgsfield 估價、帶 Key 標頭；不支援的參數 422', async () => {
  reset([[/^POST https:\/\/api\.higgsfield\.ai\/estimate\//, () => j(200, { usd: 0.045 })]]);
  let r = await call({ action: 'estimate', model: 'kling-image/v4.0/text-to-image', input: { prompt: 'fox', resolution: '2k', aspect_ratio: 'auto' } });
  assertEquals(r.status, 200);
  const b = await r.json();
  assertEquals(b.estimate.usd, '0.045');
  const hf = calls.find((c) => c.url.includes('/estimate/'))!;
  assertEquals(hf.headers.get('Authorization'), 'Key kid:ksecret');
  assertEquals(hf.body, { prompt: 'fox', resolution: '2k', aspect_ratio: 'auto' });
  r = await call({ action: 'estimate', model: 'kling-image/v4.0/text-to-image', input: { prompt: 'fox', resolution: '1k' } });
  assertEquals(r.status, 422);
  assertEquals((await r.json()).error.code, 'BAD_PARAM');
  r = await call({ action: 'estimate', model: 'unknown/model', input: { prompt: 'x' } });
  assertEquals((await r.json()).error.code, 'BAD_MODEL');
});

Deno.test('Nano Banana 3 估價依資源設定的單價、不呼叫外部服務；設定沒有價格時回傳 null（不寫死價格）', async () => {
  reset();
  let r = await call({ action: 'estimate', model: 'google/gemini-nano-banana-3', input: { prompt: 'x', image_size: '2K' } });
  assertEquals((await r.json()).estimate.usd, '0.0504');
  assertEquals(calls.map((c) => c.url.split('?')[0]), [`${SB}/rest/v1/app_settings`]); // 只讀設定
  limitsCfg.prices.google['2K'] = 0.06;
  r = await call({ action: 'estimate', model: 'google/gemini-nano-banana-3', input: { prompt: 'x', image_size: '2K' } });
  assertEquals((await r.json()).estimate.usd, '0.06');
  limitsCfg = null;
  r = await call({ action: 'estimate', model: 'google/gemini-nano-banana-3', input: { prompt: 'x', image_size: '2K' } });
  assertEquals((await r.json()).estimate.usd, null);
});

Deno.test('submit Kling 系列：帶 series_amount 與 Idempotency-Key，寫入使用紀錄（張數、預估金額）', async () => {
  reset([
    [/^POST https:\/\/api\.higgsfield\.ai\/estimate\//, () => j(200, { usd: 0.189 })],
    [/^POST https:\/\/api\.higgsfield\.ai\/kling-image\/v4\.0\/text-to-image\/series$/, () => j(200, { request_id: '11111111-1111-1111-1111-111111111111', status: 'queued' })],
  ]);
  const r = await call({ action: 'submit', model: 'kling-image/v4.0/text-to-image/series', input: { prompt: 'story', series_amount: 3 }, idempotencyKey: 'key-12345678' });
  assertEquals(r.status, 200);
  assertEquals((await r.json()).requestId, '11111111-1111-1111-1111-111111111111');
  const sub = calls.find((c) => c.url.endsWith('/series') && !c.url.includes('/estimate/'))!;
  assertEquals(sub.headers.get('Idempotency-Key'), 'key-12345678');
  assertEquals(sub.body.series_amount, 3);
  const [row] = usageRows();
  assertEquals([row.kind, row.provider, row.images, row.est_usd, row.status], ['generate', 'higgsfield', 3, 0.189, 'queued']);
});

Deno.test('submit：缺少 idempotencyKey 422、series_amount 超出範圍 422', async () => {
  reset();
  let r = await call({ action: 'submit', model: 'meta/muse-image-2.0/text-to-image', input: { prompt: 'x' } });
  assertEquals((await r.json()).error.code, 'BAD_IDEMPOTENCY');
  r = await call({ action: 'submit', model: 'kling-image/v4.0/text-to-image/series', input: { prompt: 'x', series_amount: 11 }, idempotencyKey: 'key-12345678' });
  assertEquals((await r.json()).error.code, 'BAD_PARAM');
});

Deno.test('status：回傳所有圖片網址並更新使用紀錄狀態', async () => {
  reset([[/^GET https:\/\/api\.higgsfield\.ai\/requests\/.+\/status$/, () => j(200, { status: 'completed', images: [{ url: 'https://cdn.example.com/a.png' }, { url: 'https://cdn.example.com/b.png' }] })]]);
  const r = await call({ action: 'status', requestId: '11111111-1111-1111-1111-111111111111' });
  const b = await r.json();
  assertEquals(b.imageUrls, ['https://cdn.example.com/a.png', 'https://cdn.example.com/b.png']);
  const patch = calls.find((c) => c.method === 'PATCH')!;
  assertEquals(patch.body.status, 'completed');
  assert(patch.body.finished_at);
});

Deno.test('Higgsfield 403：轉成 HF_FORBIDDEN 訊息', async () => {
  reset([[/^POST https:\/\/api\.higgsfield\.ai\/estimate\//, () => j(403, { detail: 'Not enough credits' })]]);
  const r = await call({ action: 'estimate', model: 'meta/muse-image-2.0/text-to-image', input: { prompt: 'x' } });
  const b = await r.json();
  assertEquals(b.error.code, 'HF_FORBIDDEN');
  assertMatch(b.error.message, /Not enough credits/);
});

Deno.test('Nano Banana 3：下載參考圖轉 base64、送 Interactions API；比例未指定就不送；回傳 data URL 並記錄 google', async () => {
  reset([
    [/^GET https:\/\/cdn\.higgsfield\.ai\/ref\.png$/, () => new Response(PNG, { headers: { 'Content-Type': 'image/png' } })],
    [/^POST https:\/\/generativelanguage\.googleapis\.com\/v1beta\/interactions$/, () => j(200, { id: 'int-1', steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: 'QUJD' }] }] })],
  ]);
  const r = await call({ action: 'submit', model: 'google/gemini-nano-banana-3', input: { prompt: 'same fox', image_size: '1K', background: 'transparent', thinking_level: 'medium', image_urls: ['https://cdn.higgsfield.ai/ref.png'] }, idempotencyKey: 'key-12345678' });
  assertEquals(r.status, 200);
  const b = await r.json();
  assertEquals(b.imageUrls, ['data:image/png;base64,QUJD']);
  const g = calls.find((c) => c.url.includes('interactions'))!;
  assertEquals(g.headers.get('x-goog-api-key'), 'gemini-test');
  assertEquals(g.headers.get('Api-Revision'), '2026-05-20');
  assertEquals(g.body.model, 'gemini-nano-banana-3');
  assertEquals(g.body.response_format, { type: 'image', mime_type: 'image/png', image_size: '1K', background: 'transparent' });
  assertEquals(g.body.generation_config, { thinking_level: 'medium' });
  assertEquals(g.body.input[1], { type: 'image', mime_type: 'image/png', data: btoa(String.fromCharCode(...PNG)) });
  const ref = calls.find((c) => c.url.endsWith('ref.png'))!;
  assertEquals(ref.method, 'GET');
  const [row] = usageRows();
  assertEquals([row.provider, row.status, row.images, row.est_usd], ['google', 'completed', 1, 0.0336]);
});

Deno.test('Nano Banana 3：參考圖網址是 IP 或內部網域時拒絕，且不發出請求', async () => {
  for (const u of ['https://127.0.0.1/a.png', 'https://[::1]/a.png', 'https://metadata.google.internal/a.png', 'https://172.16.0.5/a.png']) {
    reset();
    const r = await call({ action: 'submit', model: 'google/gemini-nano-banana-3', input: { prompt: 'x', image_urls: [u] }, idempotencyKey: 'key-12345678' });
    assertEquals(r.status, 422, u);
    assertEquals(calls.filter((c) => !c.url.startsWith(SB)).length, 0, u);
    assertEquals(usageRows()[0].status, 'failed');
  }
});

Deno.test('Nano Banana 3：沒有回傳圖片時 502 並記錄失敗（不計費）', async () => {
  reset([[/interactions$/, () => j(200, { steps: [{ type: 'model_output', content: [{ type: 'text', text: 'blocked' }] }] })]]);
  const r = await call({ action: 'submit', model: 'google/gemini-nano-banana-3', input: { prompt: 'x' }, idempotencyKey: 'key-12345678' });
  assertEquals((await r.json()).error.code, 'GEMINI_NO_IMAGE');
  const [row] = usageRows();
  assertEquals([row.status, row.est_usd], ['failed', 0]);
});

Deno.test('remove_bg：呼叫 Recraft（零資料保留）並記錄去背', async () => {
  reset([[/^POST https:\/\/external\.api\.recraft\.ai\/v1\/images\/removeBackground$/, () => j(200, { image: { b64_json: 'UE5H' }, credits: 1 })]]);
  const r = await call({ action: 'remove_bg', imageUrl: 'https://cdn.example.com/a.png' });
  const b = await r.json();
  assertEquals(b.dataUrl, 'data:image/png;base64,UE5H');
  const rc = calls.find((c) => c.url.includes('recraft'))!;
  assertEquals(rc.headers.get('Authorization'), 'Bearer recraft-test');
  assertEquals(rc.body, { image_url: 'https://cdn.example.com/a.png', image_format: 'png', response_format: 'b64_json', zdr: true });
  const [row] = usageRows();
  assertEquals([row.kind, row.provider, row.est_usd], ['remove_bg', 'recraft', 0.01]);
});

Deno.test('reconcile：查詢未完成的請求並更新狀態', async () => {
  reset([
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [{ request_id: '22222222-2222-2222-2222-222222222222' }])],
    [/^GET https:\/\/api\.higgsfield\.ai\/requests\/22222222-2222-2222-2222-222222222222\/status$/, () => j(200, { status: 'failed', error: 'x' })],
  ]);
  const r = await call({ action: 'reconcile' });
  assertEquals(await r.json(), { ok: true, checked: 1, updated: 1 });
  assertEquals(calls.find((c) => c.method === 'PATCH')!.body.status, 'failed');
});

Deno.test('不支援的 action：400', async () => {
  reset();
  const r = await call({ action: 'nope' });
  assertEquals(r.status, 400);
  assertEquals((await r.json()).error.code, 'BAD_ACTION');
});

// ── 生成紀錄（Storage＋image_studio_images） ──
const USER = '0000000a-0000-4000-8000-00000000000a';
const USER_TOKEN = 'user-jwt-token';
const asUser = { Authorization: `Bearer ${USER_TOKEN}` };
const authRoutes = (): typeof routes => [
  [/^GET https:\/\/sb\.test\/auth\/v1\/user/, () => j(200, { id: USER, aud: 'authenticated', role: 'authenticated', email: 'u@test' })],
  [/^POST https:\/\/sb\.test\/rest\/v1\/rpc\/has_perm/, () => j(200, true)],
  [/^POST https:\/\/sb\.test\/storage\/v1\/object\/image-studio\//, () => j(200, { Key: 'ok' })],
  [/^POST https:\/\/sb\.test\/storage\/v1\/object\/sign\/image-studio/, (c) => j(200, (c.body.paths as string[]).map((p) => ({ path: p, signedURL: `/object/sign/image-studio/${p}?token=t`, error: null })))],
];
const uploads = () => calls.filter((c) => /\/storage\/v1\/object\/image-studio\//.test(c.url) && c.method === 'POST').map((c) => decodeURIComponent(c.url.split('/object/image-studio/')[1]));

Deno.test('Nano Banana 3（登入者）：成果存進 Storage（路徑由內容 SHA-256 決定）與生成紀錄，回傳簽名網址與紀錄 ID', async () => {
  const fake = fakeSupabase(); reset(geminiSaveRoutes(fake, () => new TextEncoder().encode('PNGDATA')));
  const r = await call({ action: 'submit', model: 'google/gemini-nano-banana-3', mode: 'text', input: { prompt: 'fox sticker', image_size: '1K' }, idempotencyKey: 'key-12345678' }, asUser);
  assertEquals(r.status, 200);
  const b = await r.json();
  const sha = await shaHex(new TextEncoder().encode('PNGDATA'));
  const [path] = uploads();
  assertEquals(path, `${USER}/h/${sha}.png`);
  const [row] = fake.rows;
  assertEquals(b.images, [{ id: row.id, url: `${SB}/storage/v1/object/sign/image-studio/${path}?token=t` }]);
  assertEquals(b.imageUrls, [b.images[0].url]); // 存檔成功時不再回傳 base64
  assertEquals([row.user_id, row.kind, row.provider, row.mode, row.prompt, row.mime, row.storage_path, row.sha256, row.bytes], [USER, 'generate', 'google', 'text', 'fox sticker', 'image/png', path, sha, 7]);
  assertMatch(row.usage_id, /^usage-\d+$/);
  assertEquals(row.params, { image_size: '1K' });
  assertEquals(usageRows()[0].input, { prompt: 'fox sticker', image_size: '1K' });
});

Deno.test('Higgsfield 完成時：伺服器下載成果存檔（系列每張一個版本），重複查詢不重複下載、不重複存', async () => {
  const RID = '33333333-3333-3333-3333-333333333333';
  const fake = fakeSupabase();
  const imgs: Record<string, Uint8Array> = { a: IMG_A, b: IMG_B };
  reset([
    ...authRoutes().slice(0, 2),
    [/^GET https:\/\/api\.higgsfield\.ai\/requests\/.+\/status$/, () => j(200, { status: 'completed', images: [{ url: 'https://cdn.higgsfield.ai/r/a.png' }, { url: 'https://cdn.higgsfield.ai/r/b.png' }] })],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [{ id: 'usage-9', user_id: USER, model: 'kling-image/v4.0/text-to-image/series', input: { prompt: 'story', series_amount: 2, image_count: 0 }, mode: 'text' }])],
    [/^GET https:\/\/cdn\.higgsfield\.ai\/r\/.\.png$/, (c) => new Response(imgs[c.url.slice(-5, -4)] as BodyInit, { headers: { 'Content-Type': 'image/png' } })],
    ...fake.route,
  ]);
  let b = await (await call({ action: 'status', requestId: RID }, asUser)).json();
  assertEquals(uploads(), [`${USER}/h/${await shaHex(IMG_A)}.png`, `${USER}/h/${await shaHex(IMG_B)}.png`]);
  assertEquals(fake.rows.map((x: any) => [x.series_index, x.series_total, x.usage_id, x.prompt, x.provider]), [[1, 2, 'usage-9', 'story', 'higgsfield'], [2, 2, 'usage-9', 'story', 'higgsfield']]);
  assertEquals(fake.rows[0].params, { series_amount: 2, image_count: 0 });
  const ids = fake.rows.map((x) => x.id);
  assertEquals(b.saved.map((x: any) => x.id), ids);
  // 第二次查詢：已存過，不再下載與上傳
  calls = [];
  b = await (await call({ action: 'status', requestId: RID }, asUser)).json();
  assertEquals(uploads().length, 0);
  assertEquals(calls.filter((c) => c.url.includes('cdn.higgsfield.ai')).length, 0);
  assertEquals(b.saved.map((x: any) => x.id), ids);
  assertEquals(fake.rows.length, 2);
});

Deno.test('history：只列出自己的紀錄並附簽名網址；同時清除 30 天前未加星號的圖（先刪紀錄、沒有引用才刪檔）', async () => {
  const fake = fakeSupabase(); reset([...authRoutes().slice(0, 2), [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [])], ...fake.route]);
  const base = { user_id: USER, kind: 'generate', provider: 'google', model: 'm', mime: 'image/png', sha256: null, source_id: null };
  fake.rows.push({ ...base, id: 'a', storage_path: `${USER}/202612/a.png`, pinned: false, created_at: new Date().toISOString() },
    { ...base, id: 'old', storage_path: 'old/1.png', pinned: false, created_at: '2020-01-01T00:00:00Z' },
    { ...base, id: 'other', user_id: 'someone-else', storage_path: 'x/2.png', pinned: false, created_at: new Date().toISOString() });
  fake.objects.set('old/1.png', { bytes: IMG_A, created: 0 });
  const b = await (await call({ action: 'history', limit: 30 }, asUser)).json();
  assertEquals(b.items.map((x: any) => x.id), ['a']);
  assertEquals(b.items[0].url, `${SB}/storage/v1/object/sign/image-studio/${USER}/202612/a.png?token=t`);
  assertEquals(b.keepDays, 30);
  const list = calls.find((c) => c.method === 'GET' && c.url.includes('image_studio_images?select=') && c.url.includes('user_id'))!;
  assertMatch(decodeURIComponent(list.url), /or=\(pinned\.eq\.true,created_at\.gte\.\d{4}-/); // 與清除同時進行：不列出已過期的圖
  assertEquals(fake.rows.map((x) => x.id), ['a', 'other']);
  assertEquals(fake.ops.removes, ['old/1.png']);
  assertMatch(decodeURIComponent(calls.find((c) => c.method === 'DELETE' && c.url.includes('/rest/'))!.url), /pinned=eq\.false/); // 刪除時再確認未加星號
});

Deno.test('pin／delete：只能改自己的紀錄；刪除時沒有其他版本引用才刪 Storage 檔案', async () => {
  const fake = fakeSupabase(); reset([...authRoutes().slice(0, 2), ...fake.route]);
  const base = { kind: 'generate', provider: 'google', model: 'm', mime: 'image/png', sha256: null, source_id: null, pinned: false, created_at: new Date().toISOString() };
  fake.rows.push({ ...base, id: 'a', user_id: USER, storage_path: `${USER}/202612/a.png` }, { ...base, id: 'b', user_id: 'someone-else', storage_path: 'x/b.png' });
  fake.objects.set(`${USER}/202612/a.png`, { bytes: IMG_A, created: 0 });
  let r = await call({ action: 'pin', id: 'a', pinned: true }, asUser);
  assertEquals((await r.json()).pinned, true);
  assertEquals(fake.rows[0].pinned, true);
  const patch = calls.find((c) => c.method === 'PATCH')!;
  assertMatch(decodeURIComponent(patch.url), new RegExp(`user_id=eq\\.${USER}`));
  r = await call({ action: 'pin', id: 'b', pinned: true }, asUser);
  assertEquals(r.status, 404); // 別人的紀錄
  r = await call({ action: 'delete', id: 'a' }, asUser);
  assertEquals(r.status, 200);
  assertEquals(fake.ops.removes, [`${USER}/202612/a.png`]);
  r = await call({ action: 'delete', id: 'b' }, asUser);
  assertEquals(r.status, 404);
  assertEquals(fake.rows.map((x) => x.id), ['b']);
  r = await call({ action: 'history' });
  assertEquals((await r.json()).error.code, 'NEED_USER'); // 服務金鑰沒有使用者，不提供紀錄
});

Deno.test('history：補回自己未完成的 Higgsfield 請求（重新整理頁面時）', async () => {
  reset([
    ...authRoutes(),
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&pinned=eq\.false/, () => j(200, [])],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage\?select=request_id/, () => j(200, [{ request_id: '44444444-4444-4444-4444-444444444444' }])],
    [/^GET https:\/\/api\.higgsfield\.ai\/requests\/44444444-4444-4444-4444-444444444444\/status$/, () => j(200, { status: 'in_progress' })],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=/, () => j(200, [])],
  ]);
  const r = await call({ action: 'history' }, asUser);
  const b = await r.json();
  assertEquals(b.recovered, 1);
  const q = calls.find((c) => c.url.includes('image_studio_usage?select=request_id'))!;
  assertMatch(decodeURIComponent(q.url), new RegExp(`user_id=eq\\.${USER}`));
  assert(!decodeURIComponent(q.url).includes('created_at=lt.'), '自己的請求不限 30 秒');
});

// ── 圖層拆分 ──
const SRC = '5555aaaa-5555-4555-8555-555555555555';
Deno.test('layers_create：下載原圖送 Nano Banana 3 拆分；逐層存檔（layer_index、source_id、內容雜湊）並記錄費用（層數 × 單價）', async () => {
  const fake = fakeSupabase();
  fake.rows.push({ id: SRC, user_id: USER, kind: 'generate', provider: 'google', model: 'm', mime: 'image/png', storage_path: `${USER}/202612/src.png`, pinned: false, created_at: new Date().toISOString(), sha256: null });
  reset([
    ...authRoutes().slice(0, 2),
    [/^GET https:\/\/sb\.test-signed\.supabase\.co\/src\.png$/, () => new Response(PNG, { headers: { 'Content-Type': 'image/png' } })],
    [/interactions$/, () => j(200, { steps: [{ type: 'model_output', content: [0, 1, 2].map((i) => ({ type: 'image', mime_type: 'image/png', data: btoa(`L${i}`) })) }] })],
    [/^POST https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: 'usage-L' }])],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [])],
    ...fake.route,
  ]);
  const r = await call({ action: 'layers_create', sourceId: SRC, imageUrl: 'https://sb.test-signed.supabase.co/src.png', layers: '3', elements: '角色、帽子', image_size: '2K', aspect_ratio: '3:4', thinking_level: 'medium' }, asUser);
  assertEquals(r.status, 200);
  const b = await r.json();
  const layerRows = fake.rows.filter((x) => x.kind === 'layer');
  assertEquals(b.layers.map((l: any) => [l.index, l.id]), layerRows.map((x) => [x.layer_index, x.id]));
  assertEquals(b.layers.map((l: any) => l.index), [0, 1, 2]);
  assertEquals(b.usd, String(0.0504 * 3));
  const g = calls.find((c) => c.url.includes('interactions'))!;
  assertEquals(g.body.response_format, { type: 'image', mime_type: 'image/png', aspect_ratio: '3:4', image_size: '2K' }); // 官方：圖層拆分不設 background
  assertEquals(g.body.generation_config, { thinking_level: 'medium' });
  assertEquals(g.body.input[0].type, 'image');
  assertMatch(g.body.input[1].text, /into 3 separate full-canvas registered layers/);
  assertMatch(g.body.input[1].text, /EXACT original pixel coordinates/);
  assertMatch(g.body.input[1].text, /角色/);
  assertEquals(layerRows.map((x: any) => [x.kind, x.layer_index, x.source_id, x.provider, x.model]), [0, 1, 2].map((i) => ['layer', i, SRC, 'google', 'google/gemini-nano-banana-3/layers']));
  assertEquals(layerRows.map((x) => x.sha256), await Promise.all([0, 1, 2].map((i) => shaHex(new TextEncoder().encode(`L${i}`)))));
  const [u] = usageRows();
  assertEquals([u.provider, u.model, u.images, u.est_usd, u.status], ['google', 'google/gemini-nano-banana-3/layers', 3, 0.0504 * 3, 'completed']);
});

Deno.test('layers_create：參數驗證（層數 3–6 或自動、解析度 1K／2K、比例）', async () => {
  reset([...authRoutes()]);
  for (const bad of [{ layers: '7' }, { image_size: '4K' }, { aspect_ratio: '7:3' }, { thinking_level: 'high' }]) {
    const r = await call({ action: 'layers_create', dataUrl: `data:image/png;base64,${btoa('x')}`, layers: 'auto', image_size: '1K', aspect_ratio: '1:1', ...bad }, asUser);
    assertEquals((await r.json()).error.code, 'BAD_PARAM', JSON.stringify(bad));
  }
  const r = await call({ action: 'layers_create', imageUrl: 'https://10.0.0.1/a.png', layers: 'auto', image_size: '1K', aspect_ratio: '1:1' }, asUser);
  assertEquals(r.status, 422);
});

Deno.test('layers：列出某張原圖的圖層（依層序、是否已再次拆解）；history 不列出圖層；加星號／刪除時連同所有子孫圖層一併處理', async () => {
  reset([
    ...authRoutes(),
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path%2Clayer_index%2Cusage_id%2Ccreated_at%2Cparams&source_id=eq\./, () => j(200, [{ id: 'L0', storage_path: 'p/0.png', layer_index: 0, usage_id: 'U1', created_at: 'T1', params: { name: '海邊背景', category: '背景' } }, { id: 'L1', storage_path: 'p/1.png', layer_index: 1, usage_id: 'U1', created_at: 'T1', params: {} }])],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&pinned=eq\.false/, () => j(200, [])],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&id=eq\./, () => j(200, [{ id: SRC, storage_path: 'p/src.png' }])],
    // 子孫圖層：原圖 → L0、L1；L1 再拆 → S0、S1（第二層）
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path%2Csource_id&source_id=in\./, (c) => {
      const ids = decodeURIComponent(c.url).match(/source_id=in\.\(([^)]*)\)/)![1].split(',').map((x) => x.replace(/"/g, ''));
      const tree: Record<string, any[]> = { [SRC]: [{ id: 'L0', storage_path: 'p/0.png', source_id: SRC }, { id: 'L1', storage_path: 'p/1.png', source_id: SRC }], L1: [{ id: 'S0', storage_path: 'p/s0.png', source_id: 'L1' }, { id: 'S1', storage_path: 'p/s1.png', source_id: 'L1' }] };
      return j(200, ids.flatMap((id) => tree[id] ?? []));
    }],
    // 哪些圖層已再次拆解（有子圖層）
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=source_id&source_id=in\./, () => j(200, [{ source_id: 'L1' }, { source_id: 'L1' }])],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_characters/, () => j(200, [])], // 沒有角色使用這些圖
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=/, () => j(200, [])],
    [/^PATCH https:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => j(200, [{ id: SRC }])],
    [/^DELETE https:\/\/sb\.test\/storage\/v1\/object\/image-studio/, () => j(200, [])],
    [/^DELETE https:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => new Response(null, { status: 204 })],
  ]);
  let r = await call({ action: 'layers', sourceId: SRC }, asUser);
  let b = await r.json();
  assertEquals(b.layers.map((l: any) => [l.index, l.id, l.run, l.createdAt, l.name, l.category, l.hasChildren]), [[0, 'L0', 'U1', 'T1', '海邊背景', '背景', false], [1, 'L1', 'U1', 'T1', null, null, true]]);
  assertMatch(decodeURIComponent(calls.find((c) => c.url.includes('source_id=eq.'))!.url), new RegExp(`user_id=eq\\.${USER}`));
  calls = [];
  r = await call({ action: 'history' }, asUser);
  const list = calls.find((c) => c.method === 'GET' && c.url.includes('image_studio_images?select=') && c.url.includes('order=created_at'))!;
  assertMatch(decodeURIComponent(list.url), /kind=not\.in\.\(layer,reference\)/); // 圖層、角色上傳圖不列在生成紀錄格子
  calls = [];
  // 加星號：原圖、圖層與再次拆解的子圖層（所有子孫）一起保留
  r = await call({ action: 'pin', id: SRC, pinned: true }, asUser);
  const patches = calls.filter((c) => c.method === 'PATCH');
  assertEquals(patches.length, 2);
  const pinUrl = decodeURIComponent(patches[1].url);
  assertMatch(pinUrl, /id=in\.\(L0,L1,S0,S1\)/);
  assertMatch(pinUrl, new RegExp(`user_id=eq\\.${USER}`));
  assertMatch(pinUrl, /kind=eq\.layer/);
  // 刪除：圖檔與紀錄連同所有子孫圖層一起刪除（外鍵為 SET NULL，不會自動刪）
  calls = [];
  r = await call({ action: 'delete', id: SRC }, asUser);
  b = await r.json();
  assertEquals(b.ok, true);
  assertEquals(calls.find((c) => c.method === 'DELETE' && c.url.includes('/storage/'))!.body, { prefixes: ['p/src.png', 'p/0.png', 'p/1.png', 'p/s0.png', 'p/s1.png'] });
  const dels = calls.filter((c) => c.method === 'DELETE' && c.url.includes('/rest/v1/image_studio_images')).map((c) => decodeURIComponent(c.url));
  assert(dels.some((u) => /id=in\.\(L0,L1,S0,S1\)/.test(u) && /kind=eq\.layer/.test(u)), 'descendants deleted');
  assert(dels.some((u) => new RegExp(`id=eq\\.${SRC}`).test(u)), 'source deleted');
});

Deno.test('圖層拆分：角色拆件指令含角色本體並要求補畫被遮住的部分；元素超過可用層數時擋下（不呼叫 Gemini）', async () => {
  reset([
    ...authRoutes(),
    [/interactions$/, () => j(200, { steps: [{ type: 'model_output', content: [0, 1, 2, 3].map((i) => ({ type: 'image', mime_type: 'image/png', data: btoa(`L${i}`) })) }] })],
    [/^POST https:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => j(201, [])],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&storage_path/, () => j(200, [])],
  ]);
  const dataUrl = `data:image/png;base64,${btoa('PNG')}`;
  let r = await call({ action: 'layers_create', dataUrl, split: 'character', layers: '3', elements: '衣服、裝備', image_size: '1K', aspect_ratio: '1:1' }, asUser);
  let b = await r.json();
  assertEquals([r.status, b.error.code], [422, 'TOO_MANY_ELEMENTS']);
  assertMatch(b.error.message, /3 層最多可分離 1 個元素/);
  assertEquals(calls.filter((c) => c.url.includes('interactions')).length, 0);
  r = await call({ action: 'layers_create', dataUrl, split: 'character', layers: '4', elements: '衣服、裝備', image_size: '1K', aspect_ratio: '1:1' }, asUser);
  b = await r.json();
  assertEquals(b.layers.length, 4);
  assertEquals(typeof b.layers[0].run, 'string');
  assertEquals(b.layers.every((l: any) => l.run === b.layers[0].run), true);
  const text = calls.find((c) => c.url.includes('interactions'))!.body.input[1].text as string;
  assertMatch(text, /\(2\) the main character's base body/);
  assertMatch(text, /no nudity/);
  assertMatch(text, /\(3\) the 衣服, complete/);
  assertMatch(text, /\(4\) the 裝備, complete/);
  assertMatch(text, /do not drop anything/);
  assertMatch(text, /no holes or missing areas/);
  assertMatch(text, /ghost-mannequin/);
  assertMatch(text, /inside of every sleeve/);
  assertMatch(text, /back of the collar/);
  r = await call({ action: 'layers_create', dataUrl, split: 'scene', layers: 'auto', elements: 'a、b、c、d、e、f', image_size: '1K', aspect_ratio: '1:1' }, asUser);
  assertEquals((await r.json()).error.code, 'TOO_MANY_ELEMENTS');
});

Deno.test('layers_create 不重複扣款：同一張圖＋相同參數（含拆分指令）30 天內已拆過 → 直接回傳既有圖層，不呼叫 Gemini、不記費用；參數不同才重新拆', async () => {
  let cached: any[] = [];
  reset([
    ...authRoutes(),
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage\?select=id%2Ccreated_at/, () => j(200, cached)],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path%2Clayer_index%2Cparams&usage_id=eq\.usage-old/, () => j(200, [{ id: 'C0', storage_path: 'p/c0.png', layer_index: 0, params: { name: '背景', category: '背景' } }, { id: 'C1', storage_path: 'p/c1.png', layer_index: 1, params: {} }])],
    [/interactions$/, () => j(200, { steps: [{ type: 'model_output', content: [0, 1, 2].map((i) => ({ type: 'image', mime_type: 'image/png', data: btoa(`L${i}`) })) }] })],
    [/^POST https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: 'usage-new' }])],
    [/^POST https:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => j(201, [])],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&storage_path/, () => j(200, [])],
  ]);
  const dataUrl = `data:image/png;base64,${btoa('SAME-PNG')}`;
  const params = { action: 'layers_create', dataUrl, split: 'scene', layers: '3', elements: '', image_size: '1K', aspect_ratio: '1:1' };
  // 第一次：沒有既有結果 → 呼叫 Gemini，使用紀錄存下比對鍵（原圖雜湊＋參數與指令雜湊）
  let r = await call(params, asUser);
  let b = await r.json();
  assertEquals([r.status, b.cached ?? false], [200, false]);
  const q1 = decodeURIComponent(calls.find((c) => c.method === 'GET' && c.url.includes('image_studio_usage?select=id%2Ccreated_at'))!.url);
  assertMatch(q1, new RegExp(`user_id=eq\\.${USER}`));
  assertMatch(q1, /model=eq\.google\/gemini-nano-banana-3\/layers/);
  assertMatch(q1, /status=eq\.completed/);
  assertMatch(q1, /created_at=gte\./);
  const key1 = q1.match(/input->>dedupe_key=eq\.([0-9a-f]+)/)![1];
  assertEquals(key1.length, 64);
  const [u] = usageRows();
  assertEquals([u.input.dedupe_key, u.input.source_sha256.length], [key1, 64]);
  assertEquals(calls.filter((c) => c.url.includes('interactions')).length, 1);
  // 第二次：同一張圖、同參數 → 讀回既有圖層（簽名網址），不呼叫 Gemini、不新增使用紀錄
  cached = [{ id: 'usage-old', created_at: '2026-12-29T00:00:00Z' }];
  calls = [];
  r = await call(params, asUser);
  b = await r.json();
  assertEquals([r.status, b.cached, b.usd], [200, true, '0']);
  assertEquals(b.layers.map((l: any) => [l.index, l.id, l.run, l.createdAt]), [[0, 'C0', 'usage-old', '2026-12-29T00:00:00Z'], [1, 'C1', 'usage-old', '2026-12-29T00:00:00Z']]);
  assert(b.layers.every((l: any) => /token=t/.test(l.url)));
  assertEquals(calls.filter((c) => c.url.includes('interactions')).length, 0);
  assertEquals(usageRows().length, 0);
  const key2 = decodeURIComponent(calls.find((c) => c.url.includes('image_studio_usage?select=id%2Ccreated_at'))!.url).match(/dedupe_key=eq\.([0-9a-f]+)/)![1];
  assertEquals(key2, key1);
  // 參數不同（層數）→ 比對鍵不同
  cached = []; calls = [];
  await call({ ...params, layers: '4' }, asUser);
  const key3 = decodeURIComponent(calls.find((c) => c.url.includes('image_studio_usage?select=id%2Ccreated_at'))!.url).match(/dedupe_key=eq\.([0-9a-f]+)/)![1];
  assert(key3 !== key1, 'different params → different key');
  // 既有紀錄的圖層已被清除（30 天到期）→ 視為沒有，重新拆
  cached = [{ id: 'usage-gone', created_at: '2026-11-01T00:00:00Z' }];
  routes.unshift([/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path%2Clayer_index%2Cparams&usage_id=eq\.usage-gone/, () => j(200, [])]);
  calls = [];
  r = await call(params, asUser);
  b = await r.json();
  assertEquals([r.status, b.cached ?? false, calls.filter((c) => c.url.includes('interactions')).length], [200, false, 1]);
  // 不同原圖 → 比對鍵不同
  calls = []; cached = [];
  await call({ ...params, dataUrl: `data:image/png;base64,${btoa('OTHER-PNG')}` }, asUser);
  const key4 = decodeURIComponent(calls.find((c) => c.url.includes('image_studio_usage?select=id%2Ccreated_at'))!.url).match(/dedupe_key=eq\.([0-9a-f]+)/)![1];
  assert(key4 !== key1, 'different image → different key');
});

// ── 智慧拆圖層第二階段：辨識與命名（gemini-3.5-flash-lite，結構化 JSON） ──
const textReply = (obj: unknown, usage = { total_input_tokens: 2000, total_output_tokens: 300, total_thought_tokens: 100 }) =>
  j(200, { steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(obj) }] }], usage });
const FLASH_USD = (2000 * 0.30 + 400 * 2.50) / 1e6;
const LAYER = '6666aaaa-0000-4000-8000-000000000001';

Deno.test('layers_analyze：Flash-Lite 辨識元素（名稱、分類、外框、前後順序）並建議拆分方式與元素清單；依實際 token 記費用；同一張圖 30 天內不重複分析', async () => {
  let cached: any[] = [];
  const result = { background: 'scene', elements: [
    { name: '長袍', category: '裝飾', box_2d: [100, 200, 900, 800], depth: 2 },
    { name: '魔導師', category: '人物', box_2d: [50, 250, 950, 750], depth: 1, main_character: true },
    { name: '法杖', category: '商品', box_2d: [80, 100, 950, 300], depth: 3 },
    { name: '海浪', category: '背景', box_2d: [0, 0, 1000, 1000], depth: 0 },
  ] };
  reset([
    ...authRoutes(),
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage\?select=id%2Ccreated_at%2Cinput/, () => j(200, cached)],
    [/interactions$/, () => textReply(result)],
    [/^POST https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: 'usage-A' }])],
  ]);
  const body = { action: 'layers_analyze', dataUrl: `data:image/png;base64,${btoa('PNG-A')}` };
  let r = await call(body, asUser);
  let b = await r.json();
  assertEquals(r.status, 200);
  const g = calls.find((c) => c.url.includes('interactions'))!;
  assertEquals(g.body.model, 'gemini-3.5-flash-lite');
  assertEquals([g.body.response_format.type, g.body.response_format.mime_type], ['text', 'application/json']);
  assert(g.body.response_format.schema?.properties?.elements, 'json schema');
  assertEquals(g.body.generation_config, { thinking_level: 'minimal' });
  assertEquals(g.body.input.map((x: any) => x.type), ['text', 'image']); // 官方建議：文字在圖片前
  // 依深度由後到前排列；有主角 → 建議「角色拆件」，元素清單不含背景與主角本身
  assertEquals(b.elements.map((e: any) => [e.name, e.category]), [['海浪', '背景'], ['魔導師', '人物'], ['長袍', '裝飾'], ['法杖', '商品']]);
  assertEquals(b.suggestion, { split: 'character', layers: 'auto', elements: '長袍、法杖' });
  assertEquals([b.cached, b.usd], [false, String(FLASH_USD)]);
  const [u] = usageRows();
  assertEquals([u.provider, u.model, u.kind, u.status, u.images, u.est_usd], ['google', 'google/gemini-3.5-flash-lite/layer-analyze', 'generate', 'completed', 1, FLASH_USD]);
  assertEquals([u.input.source_sha256.length, u.input.result.elements.length], [64, 4]);
  // 第二次：讀回既有結果，不呼叫 Gemini、不記費用
  cached = [{ id: 'usage-A', created_at: '2026-12-29T00:00:00Z', input: u.input }];
  calls = [];
  r = await call(body, asUser);
  b = await r.json();
  assertEquals([b.cached, b.usd, b.suggestion.elements], [true, '0', '長袍、法杖']);
  assertEquals([calls.filter((c) => c.url.includes('interactions')).length, usageRows().length], [0, 0]);
  const q = decodeURIComponent(calls.find((c) => c.url.includes('image_studio_usage?select=id%2Ccreated_at%2Cinput'))!.url);
  assertMatch(q, /model=eq\.google\/gemini-3\.5-flash-lite\/layer-analyze/);
  assertMatch(q, new RegExp(`input->>source_sha256=eq\\.${u.input.source_sha256}`));
});

Deno.test('layers_analyze：沒有主角時建議「場景」；元素超過可分離上限時只取前面（由後到前）', async () => {
  const els = ['桌子', '杯子', '盤子', '叉子', '刀子', '餐巾', '花瓶', '蠟燭'].map((n, i) => ({ name: n, category: '商品', box_2d: [0, 0, 100, 100], depth: i + 1 }));
  reset([...authRoutes(), [/image_studio_usage\?select=id%2Ccreated_at%2Cinput/, () => j(200, [])], [/interactions$/, () => textReply({ background: 'plain', elements: els })], [/^POST https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: 'u' }])]]);
  const b = await (await call({ action: 'layers_analyze', dataUrl: `data:image/png;base64,${btoa('PNG-B')}` }, asUser)).json();
  assertEquals(b.suggestion, { split: 'scene', layers: 'auto', elements: '桌子、杯子、盤子、叉子、刀子' }); // 自動最多 6 層 = 背景＋5
});


Deno.test('layer_rename：手動重新命名自己的圖層（保留其他 params）；空白恢復預設；只能改自己的；名稱最多 30 字', async () => {
  let rows: any[] = [{ id: LAYER, params: { split: 'scene', layers: 'auto' } }];
  const patches: any[] = [];
  reset([
    ...authRoutes(),
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cparams&id=eq\./, () => j(200, rows)],
    [/^PATCH https:\/\/sb\.test\/rest\/v1\/image_studio_images/, (c) => { patches.push([decodeURIComponent(c.url), c.body]); return j(200, [{}]); }],
  ]);
  const r = await call({ action: 'layer_rename', id: LAYER, name: '  藍髮魔導師  ' }, asUser);
  let b = await r.json();
  assertEquals([r.status, b.name], [200, '藍髮魔導師']);
  assertMatch(patches[0][0], new RegExp(`id=eq\\.${LAYER}`));
  assertMatch(patches[0][0], new RegExp(`user_id=eq\\.${USER}`));
  assertMatch(patches[0][0], /kind=eq\.layer/);
  assertEquals(patches[0][1], { params: { split: 'scene', layers: 'auto', name: '藍髮魔導師' } });
  const q = decodeURIComponent(calls.find((c) => c.method === 'GET' && c.url.includes('select=id%2Cparams'))!.url);
  assertMatch(q, new RegExp(`user_id=eq\\.${USER}`));
  // 空白：恢復預設（名稱設為 null）
  b = await (await call({ action: 'layer_rename', id: LAYER, name: '   ' }, asUser)).json();
  assertEquals([b.name, patches[1][1].params.name], [null, null]);
  // 太長：截斷為 30 字
  b = await (await call({ action: 'layer_rename', id: LAYER, name: '名'.repeat(40) }, asUser)).json();
  assertEquals(Array.from(b.name).length, 30);
  // 不是自己的 → 404；id 格式錯 → 422；服務金鑰 → 403
  rows = [];
  assertEquals((await call({ action: 'layer_rename', id: LAYER, name: 'x' }, asUser)).status, 404);
  assertEquals((await call({ action: 'layer_rename', id: 'bad', name: 'x' }, asUser)).status, 422);
  assertEquals((await (await call({ action: 'layer_rename', id: LAYER, name: 'x' })).json()).error.code, 'NEED_USER');
});

// ── 圖片去重：以記憶體模擬 Supabase（image_studio_images 資料表＋Storage＋孤立檔案 RPC）──
// 支援 Edge Function 用到的 PostgREST 篩選（eq、neq、in、is、not.is、lt、gte、order、limit）與 Storage 上傳／列出／下載／刪除
function fakeSupabase() {
  const rows: any[] = [];
  const tables: Record<string, any[]> = { image_studio_images: rows, image_studio_characters: [], image_studio_projects: [], image_studio_project_members: [], profiles: [], role_permissions: [] };
  const objects = new Map<string, { bytes: Uint8Array; created: number }>();
  const ops = { uploads: [] as string[], removes: [] as string[], conflicts: 0, slowLookup: false };
  let seq = 0;
  const splitIn = (v: string) => (v.slice(1, -1).match(/"[^"]*"|[^,]+/g) || []).map((x) => x.replace(/^"|"$/g, ''));
  const filterOf = (u: URL) => {
    const tests: ((r: any) => boolean)[] = [];
    for (const [k, v] of u.searchParams) {
      if (['select', 'limit', 'order', 'columns', 'offset', 'on_conflict'].includes(k)) continue;
      const val = (r: any) => (r[k] === undefined ? null : r[k]);
      if (v.startsWith('eq.')) tests.push((r) => String(val(r)) === v.slice(3));
      else if (v.startsWith('neq.')) tests.push((r) => String(val(r)) !== v.slice(4));
      else if (v.startsWith('in.')) { const set = new Set(splitIn(v.slice(3))); tests.push((r) => set.has(String(val(r)))); }
      else if (v.startsWith('not.in.')) { const set = new Set(splitIn(v.slice(7))); tests.push((r) => !set.has(String(val(r)))); }
      else if (v === 'is.null') tests.push((r) => val(r) === null);
      else if (v === 'not.is.null') tests.push((r) => val(r) !== null);
      else if (v.startsWith('lt.')) tests.push((r) => String(val(r)) < v.slice(3));
      else if (v.startsWith('gte.')) tests.push((r) => String(val(r)) >= v.slice(4));
      else if (k === 'or') { // or=(pinned.eq.true,created_at.gte.2026-…) ／ or=(base_image_id.in.(a,b),ref_ids.ov.{a,b})
        const parts = (v.slice(1, -1).match(/[a-z_]+\.(?:in\.\([^)]*\)|ov\.\{[^}]*\}|[a-z]+\.[^,]*)/g) || []).map((x) => { const m = /^([a-z_]+)\.([a-z]+)\.(.*)$/.exec(x)!; return [m[1], m[2], m[3]]; });
        tests.push((r) => parts.some(([col, op, x]) => {
          if (op === 'eq') return String(r[col]) === x;
          if (op === 'gte') return String(r[col]) >= x;
          if (op === 'in') return x.slice(1, -1).split(',').includes(String(r[col]));
          if (op === 'ov') { const want = x.slice(1, -1).split(','); return (r[col] ?? []).some((id: string) => want.includes(String(id))); }
          return false;
        }));
      } else throw new Error(`fake: unsupported filter ${k}=${v}`);
    }
    return (r: any) => tests.every((t) => t(r));
  };
  const pick = (u: URL, list: any[]) => {
    const sel = (u.searchParams.get('select') || '*').split(',');
    let out = list;
    const order = u.searchParams.get('order');
    if (order) { const [col, dir] = order.split('.'); out = [...out].sort((a, b) => ((a[col] ?? 1e9) > (b[col] ?? 1e9) ? 1 : -1) * (dir === 'desc' ? -1 : 1)); }
    const lim = u.searchParams.get('limit'); if (lim) out = out.slice(0, Number(lim));
    return out.map((r) => (sel[0] === '*' ? { ...r } : Object.fromEntries(sel.map((c) => [c, r[c] ?? null]))));
  };
  const keyOf = (r: any) => (r.usage_id ? `${r.usage_id}|${r.kind}|${r.series_index ?? 0}|${r.layer_index ?? 0}` : null);
  const sizeOf = (b: any) => (b instanceof Uint8Array ? b.length : b?.size ?? b?.byteLength ?? 0);
  const bytesOf = async (b: any) => (b instanceof Uint8Array ? b : new Uint8Array(b instanceof Blob ? await b.arrayBuffer() : b));
  const route: typeof routes = [
    [/^(GET|HEAD) https:\/\/sb\.test\/rest\/v1\/image_studio_images/, async (c) => {
      const u = new URL(c.url);
      const list = rows.filter(filterOf(u)); // 查詢當下的資料
      if (ops.slowLookup && u.searchParams.has('sha256')) await new Promise((r) => setTimeout(r, 30)); // 模擬同時：所有請求都在任何一個存好之前查詢
      if (c.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': `*/${list.length}` } });
      return j(200, pick(u, list));
    }],
    [/^POST https:\/\/sb\.test\/rest\/v1\/image_studio_images/, (c) => {
      const items = (Array.isArray(c.body) ? c.body : [c.body]).map((r: any) => ({ id: `img-${++seq}`, pinned: false, created_at: new Date(Date.now() + seq).toISOString(), series_index: null, layer_index: null, sha256: null, ...r }));
      const keys = new Set(rows.map(keyOf).filter(Boolean));
      for (const r of items) { const k = keyOf(r); if (k && keys.has(k)) return j(409, { code: '23505', message: 'duplicate key value violates unique constraint "image_studio_images_usage_item_key"' }); if (k) keys.add(k); }
      rows.push(...items);
      return j(201, pick(new URL(c.url), items));
    }],
    [/^PATCH https:\/\/sb\.test\/rest\/v1\/image_studio_images/, (c) => { const u = new URL(c.url); const list = rows.filter(filterOf(u)); list.forEach((r) => Object.assign(r, c.body)); return j(200, pick(u, list)); }],
    [/^DELETE https:\/\/sb\.test\/rest\/v1\/image_studio_images/, (c) => {
      const u = new URL(c.url); const f = filterOf(u); const gone = rows.filter(f);
      for (const g of gone) rows.splice(rows.indexOf(g), 1);
      return u.searchParams.get('select') ? j(200, pick(u, gone)) : new Response(null, { status: 204 });
    }],
    [/^(GET|POST|PATCH|DELETE) https:\/\/sb\.test\/rest\/v1\/(image_studio_characters|image_studio_projects|image_studio_project_members|profiles|role_permissions)\b/, (c) => {
      const u = new URL(c.url); const t = tables[u.pathname.split('/').pop()!]; const f = filterOf(u);
      if (c.method === 'GET') return j(200, pick(u, t.filter(f)));
      if (c.method === 'POST') {
        const onConflict = u.searchParams.get('on_conflict')?.split(',');
        const items = (Array.isArray(c.body) ? c.body : [c.body]).map((r: any) => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...r }));
        for (const r of items) {
          const at = onConflict ? t.findIndex((x) => onConflict.every((k) => String(x[k]) === String(r[k]))) : -1;
          if (at >= 0) Object.assign(t[at], r); else t.push(r);
        }
        const out = u.searchParams.get('select') ? pick(u, items) : [];
        return j(201, /vnd\.pgrst\.object/.test(c.headers.get('Accept') || '') ? out[0] : out);
      }
      const hit = t.filter(f);
      if (c.method === 'PATCH') { hit.forEach((r) => Object.assign(r, c.body)); return j(200, pick(u, hit)); }
      for (const g of hit) t.splice(t.indexOf(g), 1);
      return u.searchParams.get('select') ? j(200, pick(u, hit)) : new Response(null, { status: 204 });
    }],
    [/^POST https:\/\/sb\.test\/rest\/v1\/rpc\/image_studio_orphans/, (c) => {
      const minAge = (c.body?.p_min_age_hours ?? 24) * 3600e3;
      const used = new Set(rows.map((r) => r.storage_path));
      return j(200, [...objects].filter(([p, o]) => !used.has(p) && Date.now() - o.created >= minAge).map(([name, o]) => ({ name, bytes: o.bytes.length, created_at: new Date(o.created).toISOString() })));
    }],
    [/^POST https:\/\/sb\.test\/storage\/v1\/object\/list\/image-studio/, (c) => {
      const pre = `${c.body.prefix}/`;
      return j(200, [...objects].filter(([p]) => p.startsWith(pre) && p.slice(pre.length).includes(c.body.search || '') && !p.slice(pre.length).includes('/')).map(([p, o]) => ({ name: p.slice(pre.length), metadata: { size: o.bytes.length } })));
    }],
    [/^POST https:\/\/sb\.test\/storage\/v1\/object\/sign\/image-studio/, (c) => j(200, (c.body.paths as string[]).map((p) => ({ path: p, signedURL: `/object/sign/image-studio/${p}?token=t`, error: null })))],
    [/^POST https:\/\/sb\.test\/storage\/v1\/object\/image-studio\//, async (c) => {
      const path = decodeURIComponent(c.url.split('/object/image-studio/')[1]);
      if (objects.has(path)) { ops.conflicts++; return j(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }); }
      const slot = { bytes: new Uint8Array(), created: Date.now() }; objects.set(path, slot); ops.uploads.push(path); // 先佔位（與真正的 Storage 一樣不可同時寫入同一路徑）
      slot.bytes = await bytesOf(c.body);
      return j(200, { Key: `image-studio/${path}`, size: sizeOf(c.body) });
    }],
    [/^GET https:\/\/sb\.test\/storage\/v1\/object\/sign\/image-studio\//, (c) => { // 簽名網址下載（Nano Banana 3 讀取參考圖）
      const o = objects.get(decodeURIComponent(c.url.split('/sign/image-studio/')[1].split('?')[0]));
      return o ? new Response(o.bytes as BodyInit, { headers: { 'Content-Type': 'image/png' } }) : j(404, { message: 'Object not found' });
    }],
    [/^GET https:\/\/sb\.test\/storage\/v1\/object\/(authenticated\/)?image-studio\//, (c) => {
      const o = objects.get(decodeURIComponent(c.url.split('image-studio/')[1].split('?')[0]));
      return o ? new Response(o.bytes as BodyInit, { headers: { 'Content-Type': 'image/png' } }) : j(404, { message: 'Object not found' });
    }],
    [/^DELETE https:\/\/sb\.test\/storage\/v1\/object\/image-studio/, (c) => { for (const p of c.body.prefixes) { if (objects.delete(p)) ops.removes.push(p); } return j(200, c.body.prefixes.map((name: string) => ({ name }))); }],
  ];
  return { rows, tables, objects, ops, route };
}
const shaHex = async (b: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource)), (x) => x.toString(16).padStart(2, '0')).join('');
const IMG_A = new TextEncoder().encode('PNG-CONTENT-AAAA');
const IMG_B = new TextEncoder().encode('PNG-CONTENT-BBBB');
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
// Nano Banana 3（同步）生成：每次一筆新的使用紀錄，回傳指定內容的圖
const geminiSaveRoutes = (fake: ReturnType<typeof fakeSupabase>, img: () => Uint8Array): typeof routes => [
  [/^GET https:\/\/sb\.test\/auth\/v1\/user/, () => j(200, { id: USER, aud: 'authenticated', role: 'authenticated', email: 'u@test' })],
  [/^POST https:\/\/sb\.test\/rest\/v1\/rpc\/has_perm/, () => j(200, true)],
  [/^POST https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: `usage-${++usageSeq}` }])],
  [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [])],
  [/interactions$/, () => j(200, { steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: b64(img()) }] }] })],
  ...fake.route,
];
const generate = (prompt: string) => call({ action: 'submit', model: 'google/gemini-nano-banana-3', mode: 'text', input: { prompt, image_size: '1K' }, idempotencyKey: `key-${crypto.randomUUID()}` }, asUser).then((r) => r.json());

Deno.test('去重：同一張圖片存 10 次（10 個版本、提示詞各自保存）只儲存 1 份實體檔案；路徑由 SHA-256 決定', async () => {
  const fake = fakeSupabase(); reset(geminiSaveRoutes(fake, () => IMG_A));
  for (let i = 0; i < 10; i++) { const b = await generate(`版本 ${i}`); assertEquals(b.images.length, 1); }
  const sha = await shaHex(IMG_A);
  assertEquals([...fake.objects.keys()], [`${USER}/h/${sha}.png`]);
  assertEquals(fake.ops.uploads.length, 1); // 第 2 次起查到相同雜湊直接引用，不再上傳
  assertEquals(fake.rows.length, 10);
  assert(fake.rows.every((r) => r.storage_path === `${USER}/h/${sha}.png` && r.sha256 === sha));
  assertEquals(fake.rows.map((r) => r.prompt), Array.from({ length: 10 }, (_, i) => `版本 ${i}`)); // 每個版本獨立保存提示詞
});

Deno.test('去重：多個請求同時存相同圖片 → 只有一份檔案（Storage 路徑唯一約束），每個請求都引用它', async () => {
  const fake = fakeSupabase(); reset(geminiSaveRoutes(fake, () => IMG_A)); fake.ops.slowLookup = true;
  const out = await Promise.all(Array.from({ length: 6 }, (_, i) => generate(`同時 ${i}`)));
  assert(out.every((b) => b.images.length === 1));
  assertEquals(fake.objects.size, 1);
  assertEquals(fake.ops.uploads.length, 1);
  assertEquals(fake.ops.conflicts, 5); // 其他 5 個請求上傳時遇到「已存在」，確認大小一致後引用
  assertEquals(new Set(fake.rows.map((r) => r.storage_path)).size, 1);
  assertEquals(fake.rows.length, 6);
});

Deno.test('去重：相同內容不同檔名只存一份；不同內容即使檔名相同仍各自儲存', async () => {
  const RID = '44444444-4444-4444-8444-444444444444';
  const fake = fakeSupabase();
  const files: Record<string, Uint8Array> = { 'r1/out.png': IMG_A, 'r2/copy-of-out.png': IMG_A, 'r3/out.png': IMG_B };
  reset([
    ...authRoutes().slice(0, 2),
    [/^GET https:\/\/api\.higgsfield\.ai\/requests\/.+\/status$/, () => j(200, { status: 'completed', images: Object.keys(files).map((k) => ({ url: `https://cdn.higgsfield.ai/${k}` })) })],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [{ id: 'usage-hf', user_id: USER, model: 'kling-image/v4.0/text-to-image/series', input: { prompt: 'p', series_amount: 3 }, mode: 'text' }])],
    [/^GET https:\/\/cdn\.higgsfield\.ai\//, (c) => new Response(files[c.url.split("cdn.higgsfield.ai/")[1]] as BodyInit, { headers: { 'Content-Type': 'image/png' } })],
    ...fake.route,
  ]);
  const b = await (await call({ action: 'status', requestId: RID }, asUser)).json();
  assertEquals(b.saved.length, 3); // 3 個版本
  assertEquals(fake.objects.size, 2); // 「out.png」與「copy-of-out.png」內容相同 → 1 份；另一個「out.png」內容不同 → 另存
  assertEquals(new Set(fake.rows.map((r) => r.storage_path)).size, 2);
  assertEquals(fake.rows[0].storage_path, fake.rows[1].storage_path);
  assert(fake.rows[2].storage_path !== fake.rows[0].storage_path);
});

Deno.test('去重：同一次請求重複存檔（兩次狀態查詢同時完成）不會多出紀錄，回傳已存的版本', async () => {
  const RID = '55555555-5555-4555-8555-555555555555';
  const fake = fakeSupabase();
  reset([
    ...authRoutes().slice(0, 2),
    [/^GET https:\/\/api\.higgsfield\.ai\/requests\/.+\/status$/, () => j(200, { status: 'completed', images: [{ url: 'https://cdn.higgsfield.ai/a.png' }] })],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [{ id: 'usage-dup', user_id: USER, model: 'm', input: { prompt: 'p' }, mode: 'text' }])],
    [/^GET https:\/\/cdn\.higgsfield\.ai\//, () => new Response(IMG_A as BodyInit, { headers: { 'Content-Type': 'image/png' } })],
    ...fake.route,
  ]);
  const [a, b] = await Promise.all([call({ action: 'status', requestId: RID }, asUser).then((r) => r.json()), call({ action: 'status', requestId: RID }, asUser).then((r) => r.json())]);
  assertEquals(fake.rows.length, 1);
  assertEquals(fake.objects.size, 1);
  assertEquals(a.saved.map((x: any) => x.id), b.saved.map((x: any) => x.id));
});

Deno.test('去重：刪除其中一個版本不影響其他版本與檔案；刪除最後一個版本才刪實體檔案', async () => {
  const fake = fakeSupabase(); reset([...geminiSaveRoutes(fake, () => IMG_A)]);
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push((await generate(`v${i}`)).images[0].id);
  const path = fake.rows[0].storage_path;
  let r = await call({ action: 'delete', id: ids[0] }, asUser);
  assertEquals(r.status, 200);
  assertEquals(fake.rows.length, 2);
  assert(fake.objects.has(path)); // 還有其他版本引用
  assertEquals(fake.ops.removes.length, 0);
  await call({ action: 'delete', id: ids[1] }, asUser);
  assert(fake.objects.has(path));
  r = await call({ action: 'delete', id: ids[2] }, asUser);
  assertEquals(r.status, 200);
  assertEquals(fake.rows.length, 0);
  assertEquals(fake.ops.removes, [path]); // 沒有任何引用 → 才刪檔
});

Deno.test('去重：過期清除只刪未加星號的版本，檔案仍被加星號的版本引用時保留；孤立檔案只自動清除新機制建立的', async () => {
  const fake = fakeSupabase(); reset([...geminiSaveRoutes(fake, () => IMG_A)]);
  await generate('舊的'); await generate('加星號');
  const path = fake.rows[0].storage_path;
  fake.rows[0].created_at = '2020-01-01T00:00:00Z'; // 過期、未加星號
  fake.rows[1].created_at = '2020-01-01T00:00:00Z'; fake.rows[1].pinned = true;
  const sha = await shaHex(IMG_B);
  fake.objects.set(`${USER}/h/${sha}.png`, { bytes: IMG_B, created: Date.now() - 3 * 864e5 }); // 新機制孤立檔（3 天前）
  fake.objects.set(`${USER}/202612/legacy-orphan.png`, { bytes: IMG_B, created: Date.now() - 3 * 864e5 }); // 舊檔孤立：只列報告
  fake.objects.set(`${USER}/h/${'c'.repeat(64)}.png`, { bytes: IMG_B, created: Date.now() }); // 剛上傳（可能正在存檔）：不清
  await call({ action: 'history', limit: 30 }, asUser);
  assertEquals(fake.rows.map((r) => r.prompt), ['加星號']);
  assert(fake.objects.has(path)); // 加星號的版本仍引用
  assertEquals(fake.ops.removes, [`${USER}/h/${sha}.png`]);
  assert(fake.objects.has(`${USER}/202612/legacy-orphan.png`));
  assert(fake.objects.has(`${USER}/h/${'c'.repeat(64)}.png`));
});

Deno.test('去重：雜湊路徑已有檔案但大小不符時不引用（後端驗證，避免錯誤引用），改回傳原圖', async () => {
  const fake = fakeSupabase(); reset(geminiSaveRoutes(fake, () => IMG_A));
  const sha = await shaHex(IMG_A);
  fake.objects.set(`${USER}/h/${sha}.png`, { bytes: new Uint8Array([1, 2, 3]), created: Date.now() });
  const b = await generate('x');
  assertEquals(b.images, []);
  assertMatch(b.imageUrls[0], /^data:image\/png;base64,/);
  assertEquals(fake.rows.length, 0);
});

Deno.test('去重報告：補算舊紀錄的 SHA-256（只寫雜湊欄位），列出重複與共用；不刪除、不上傳任何檔案', async () => {
  const fake = fakeSupabase(); reset([...authRoutes().slice(0, 2), ...fake.route]);
  const base = { user_id: USER, kind: 'generate', provider: 'google', model: 'm', mime: 'image/png', pinned: false, sha256: null };
  fake.objects.set(`${USER}/202612/old-1.png`, { bytes: IMG_A, created: Date.now() });
  fake.objects.set(`${USER}/202612/old-2.png`, { bytes: IMG_A, created: Date.now() }); // 與 old-1 內容相同（舊機制重複）
  fake.objects.set(`${USER}/202612/old-3.png`, { bytes: IMG_B, created: Date.now() });
  fake.objects.set(`${USER}/202612/lost.png`, { bytes: IMG_B, created: Date.now() - 864e5 * 9 }); // 孤立舊檔
  fake.rows.push({ ...base, id: 'o1', storage_path: `${USER}/202612/old-1.png`, bytes: IMG_A.length, created_at: '2026-12-01' },
    { ...base, id: 'o2', storage_path: `${USER}/202612/old-2.png`, bytes: IMG_A.length, created_at: '2026-12-02' },
    { ...base, id: 'o3', storage_path: `${USER}/202612/old-3.png`, bytes: IMG_B.length, created_at: '2026-12-03' },
    { ...base, id: 'o4', storage_path: `${USER}/202612/old-3.png`, bytes: IMG_B.length, created_at: '2026-12-04' });
  const r = await (await call({ action: 'storage_report' }, asUser)).json();
  assertEquals([r.hashed, r.remaining, r.files, r.versions], [4, 0, 3, 4]);
  assertEquals(fake.rows.map((x) => x.sha256), [await shaHex(IMG_A), await shaHex(IMG_A), await shaHex(IMG_B), await shaHex(IMG_B)]);
  assertEquals(r.duplicates.length, 1);
  assertEquals(r.duplicates[0].files, [`${USER}/202612/old-1.png`, `${USER}/202612/old-2.png`]);
  assertEquals(r.duplicate_wasted_bytes, IMG_A.length);
  assertEquals(r.shared[0].versions, 2);
  assertEquals(r.orphans.map((o: any) => [o.name, o.auto_clean]), [[`${USER}/202612/lost.png`, false]]);
  assertEquals(fake.ops.removes, []); assertEquals(fake.ops.uploads, []);
  assertEquals(fake.objects.size, 4);
});


// ── 第 1 階段：專案（分享）、角色庫、特徵鎖定、生成時帶入角色 ──
const B = '0000000b-0000-4000-8000-00000000000b'; // 同事（指派「使用 AI 圖像工作室」）
const C = '0000000c-0000-4000-8000-00000000000c'; // 同事（也有權限，但不在專案裡）
const D = '0000000d-0000-4000-8000-00000000000d'; // 沒有權限的同事
const asB = { Authorization: 'Bearer tok-b' }, asC = { Authorization: 'Bearer tok-c' }, asD = { Authorization: 'Bearer tok-d' };
// 多位登入者：token → 使用者；has_perm 依 token 與權限鍵回答
function people(fake: ReturnType<typeof fakeSupabase>): typeof routes {
  const who: Record<string, string> = { [USER_TOKEN]: USER, 'tok-b': B, 'tok-c': C, 'tok-d': D };
  const perms: Record<string, string[]> = { [USER]: ['system.permissions'], [B]: ['ai.image_studio'], [C]: ['ai.image_studio'], [D]: [] };
  fake.tables.profiles.push({ id: USER, name: 'Gary', email: 'g@x.test', role_id: 'admin', active: true }, { id: B, name: 'Amy', email: 'a@x.test', role_id: 'designer', active: true },
    { id: C, name: 'Cathy', email: 'c@x.test', role_id: 'designer', active: true }, { id: D, name: 'Dan', email: 'd@x.test', role_id: 'member', active: true });
  fake.tables.role_permissions.push({ role_id: 'admin', permission_key: 'system.permissions' }, { role_id: 'designer', permission_key: 'ai.image_studio' });
  const tok = (c: Call) => (c.headers.get('Authorization') || '').replace(/^Bearer\s+/, '');
  return [
    [/^GET https:\/\/sb\.test\/auth\/v1\/user/, (c) => j(200, { id: who[tok(c)], aud: 'authenticated', role: 'authenticated' })],
    [/^POST https:\/\/sb\.test\/rest\/v1\/rpc\/has_perm/, (c) => j(200, (perms[who[tok(c)]] ?? []).includes(c.body.p_key))],
    [/^POST https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: `usage-${++usageSeq}` }])],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [])],
  ];
}
const img = (fake: ReturnType<typeof fakeSupabase>, owner: string, id: string, bytes = IMG_A) => {
  const path = `${owner}/h/${id}.png`;
  fake.rows.push({ id, user_id: owner, kind: 'generate', provider: 'google', model: 'm', mime: 'image/png', storage_path: path, sha256: null, pinned: false, created_at: new Date().toISOString(), bytes: bytes.length });
  fake.objects.set(path, { bytes, created: Date.now() });
  return id;
};
const as = (h: Record<string, string>) => (body: Record<string, unknown>) => call(body, h).then(async (r) => ({ status: r.status, body: await r.json() }));
const IMG1 = '11111111-aaaa-4aaa-8aaa-000000000001', IMG2 = '11111111-aaaa-4aaa-8aaa-000000000002', IMGB = '11111111-aaaa-4aaa-8aaa-00000000000b';

Deno.test('權限：有「使用 AI 圖像工作室」的同事可以使用；沒有權限 403', async () => {
  const fake = fakeSupabase(); reset([...people(fake), ...fake.route]);
  assertEquals((await as(asB)({ action: 'projects' })).status, 200);
  const r = await as(asD)({ action: 'projects' });
  assertEquals([r.status, r.body.error.code], [403, 'FORBIDDEN']);
});

Deno.test('專案分享：擁有者建立專案、加入同事（編輯者／檢視者）；沒有權限的同事不能加入；成員看得到、非成員看不到；成員可自行退出', async () => {
  const fake = fakeSupabase(); reset([...people(fake), ...fake.route]);
  const g = as(asUser), b = as(asB), c = as(asC);
  const dir = await g({ action: 'directory' });
  assertEquals(dir.body.people.map((p: any) => p.name).sort(), ['Amy', 'Cathy', 'Gary']); // Dan 沒有權限
  const p = (await g({ action: 'project_save', name: '  夏季活動  ', description: '吉祥物' })).body.project;
  assertEquals(p.name, '夏季活動');
  let r = await g({ action: 'member_set', projectId: p.id, userId: D, role: 'viewer' });
  assertEquals([r.status, r.body.error.code], [422, 'NO_PERMISSION']);
  r = await g({ action: 'member_set', projectId: p.id, userId: B, role: 'viewer' });
  assertEquals(r.body.members.map((m: any) => [m.name, m.role]), [['Gary', 'owner'], ['Amy', 'viewer']]);
  assertEquals((await b({ action: 'projects' })).body.projects.map((x: any) => [x.name, x.role, x.members]), [['夏季活動', 'viewer', 2]]);
  assertEquals((await c({ action: 'project_members', projectId: p.id })).status, 404); // 非成員
  assertEquals((await b({ action: 'member_set', projectId: p.id, userId: C, role: 'viewer' })).status, 403); // 只有擁有者能管理成員
  assertEquals((await b({ action: 'project_save', id: p.id, name: '改名' })).status, 403);
  assertEquals((await b({ action: 'member_remove', projectId: p.id, userId: B })).status, 200); // 自行退出
  assertEquals((await b({ action: 'projects' })).body.projects, []);
});

Deno.test('角色庫：需要基準圖、只能用自己的圖；特徵鎖定預設（五官、比例、輪廓、配色、畫風鎖定；服裝、配件可變）；色碼格式檢查；檢視者不能修改、編輯者可以；更換基準圖需確認', async () => {
  const fake = fakeSupabase(); reset([...people(fake), ...fake.route]);
  img(fake, USER, IMG1); img(fake, USER, IMG2); img(fake, B, IMGB);
  const g = as(asUser), b = as(asB), c = as(asC);
  assertEquals((await g({ action: 'character_save', name: '小藍' })).body.error.code, 'NEED_BASE');
  assertEquals((await g({ action: 'character_save', name: '小藍', baseImageId: IMGB })).body.error.code, 'BAD_IMAGE'); // 別人的圖
  const p = (await g({ action: 'project_save', name: '品牌' })).body.project;
  let r = await g({ action: 'character_save', name: '小藍', category: '吉祥物', projectId: p.id, baseImageId: IMG1, refs: [{ id: IMG2, view: 'back' }],
    features: { face: '圓臉、大眼', palette: '藍色身體', colors: ['#1E88E5', 'blue', '#ffffff'], hacked: 'x' }, locks: { outfit: true } });
  const ch = r.body.character;
  assertEquals(ch.locks, { face: true, proportions: true, silhouette: true, palette: true, style: true, outfit: true, accessories: false });
  assertEquals(ch.features.colors, ['#1e88e5', '#ffffff']);
  assertEquals(ch.features.hacked, undefined);
  assertEquals(ch.refs.map((x: any) => [x.id, x.view]), [[IMG2, 'back']]);
  assertMatch(ch.baseUrl, /\/object\/sign\/image-studio\//);
  // 檢視者：看得到、能用，不能改
  await g({ action: 'member_set', projectId: p.id, userId: B, role: 'viewer' });
  const list = (await b({ action: 'characters' })).body.characters;
  assertEquals(list.map((x: any) => [x.name, x.canEdit, x.role]), [['小藍', false, 'viewer']]);
  assertEquals((await b({ action: 'character_save', id: ch.id, name: '改名', projectId: p.id, baseImageId: IMG1 })).status, 403);
  assertEquals((await c({ action: 'character_get', id: ch.id })).status, 404); // 非成員
  // 編輯者：可修改、可加入自己的圖；更換基準圖需確認
  await g({ action: 'member_set', projectId: p.id, userId: B, role: 'editor' });
  r = await b({ action: 'character_save', id: ch.id, name: '小藍', projectId: p.id, baseImageId: IMG1, refs: [{ id: IMG2, view: 'back' }, { id: IMGB, view: 'side' }] });
  assertEquals(r.body.character.refs.map((x: any) => x.view), ['back', 'side']);
  r = await b({ action: 'character_save', id: ch.id, name: '小藍', projectId: p.id, baseImageId: IMGB });
  assertEquals([r.status, r.body.error.code], [409, 'CONFIRM_BASE']);
  r = await b({ action: 'character_save', id: ch.id, name: '小藍', projectId: p.id, baseImageId: IMGB, confirmBase: true });
  assertEquals(r.body.character.baseImageId, IMGB);
  // 收藏各自獨立
  await b({ action: 'character_favorite', id: ch.id, favorite: true });
  assertEquals((await b({ action: 'characters' })).body.characters[0].favorite, true);
  assertEquals((await g({ action: 'characters' })).body.characters[0].favorite, false);
  // 刪除：編輯者不行，建立者可以
  assertEquals((await b({ action: 'character_delete', id: ch.id })).status, 403);
  assertEquals((await g({ action: 'character_delete', id: ch.id })).status, 200);
  assertEquals(fake.tables.image_studio_characters.length, 0);
});

Deno.test('生成帶入角色（Nano Banana 3）：伺服器把基準圖與設定圖放在參考圖最前面、記下 character_id；檢視者可用；非成員 404；不接受參考圖的模型 422', async () => {
  const fake = fakeSupabase();
  reset([...people(fake), [/interactions$/, () => j(200, { steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: b64(IMG_B) }] }] })], ...fake.route]);
  img(fake, USER, IMG1, new TextEncoder().encode('BASE-IMAGE')); img(fake, USER, IMG2, new TextEncoder().encode('BACK-VIEW'));
  const g = as(asUser), b = as(asB), c = as(asC);
  const p = (await g({ action: 'project_save', name: '品牌' })).body.project;
  await g({ action: 'member_set', projectId: p.id, userId: B, role: 'viewer' });
  const ch = (await g({ action: 'character_save', name: '小藍', projectId: p.id, baseImageId: IMG1, refs: [{ id: IMG2, view: 'back' }] })).body.character;
  fake.objects.set('ext/pose.png', { bytes: new TextEncoder().encode('POSE'), created: 0 });
  const poseUrl = `${SB}/storage/v1/object/sign/image-studio/ext/pose.png?token=t`;
  // 預設只帶基準圖（1 張）
  let r = await b({ action: 'submit', model: 'google/gemini-nano-banana-3', mode: 'character', characterId: ch.id, input: { prompt: '揮手', image_urls: [poseUrl] }, idempotencyKey: 'key-character-0' });
  assertEquals(r.status, 200);
  assertEquals(calls.filter((x) => x.url.endsWith('interactions')).at(-1)!.body.input.slice(1).map((x: any) => atob(x.data)), ['BASE-IMAGE', 'POSE']);
  // 指定 2 張：基準圖＋設定圖；相同的使用者參考圖網址只送一次
  r = await b({ action: 'submit', model: 'google/gemini-nano-banana-3', mode: 'character', characterId: ch.id, characterRefs: 2, input: { prompt: '揮手', image_urls: [poseUrl, poseUrl] }, idempotencyKey: 'key-character-1' });
  assertEquals(r.status, 200);
  const g1 = calls.filter((x) => x.url.endsWith('interactions')).at(-1)!;
  assertEquals(g1.body.input.slice(1).map((x: any) => atob(x.data)), ['BASE-IMAGE', 'BACK-VIEW', 'POSE']); // 角色圖在前，使用者的姿勢圖在後
  // 超過參考圖上限（含角色圖）：422，不呼叫生圖
  limitsCfg.maxRefs = 2;
  const before = calls.filter((x) => x.url.endsWith('interactions')).length;
  const over = await b({ action: 'submit', model: 'google/gemini-nano-banana-3', mode: 'character', characterId: ch.id, characterRefs: 2, input: { prompt: '揮手', image_urls: [poseUrl] }, idempotencyKey: 'key-character-9' });
  assertEquals([over.status, over.body.error.code], [422, 'TOO_MANY_REFS']);
  assertEquals(calls.filter((x) => x.url.endsWith('interactions')).length, before);
  limitsCfg.maxRefs = 3;
  const saved = fake.rows.find((x) => x.id === r.body.images[0].id)!;
  assertEquals([saved.user_id, saved.character_id], [B, ch.id]); // 存在生成者自己的紀錄
  assertEquals(usageRows().at(-1).input.character_id, ch.id);
  assertEquals((await c({ action: 'submit', model: 'google/gemini-nano-banana-3', characterId: ch.id, input: { prompt: 'x' }, idempotencyKey: 'key-character-2' })).status, 404);
  const t = await g({ action: 'submit', model: 'meta/muse-image-2.0/text-to-image', characterId: ch.id, input: { prompt: 'x' }, idempotencyKey: 'key-character-3' });
  assertEquals([t.status, t.body.error.code], [422, 'BAD_IMAGES']);
});

Deno.test('生成帶入角色（Higgsfield）：角色圖先上傳到 Higgsfield，網址放在參考圖最前面，使用紀錄記下 character_id', async () => {
  const fake = fakeSupabase(); let n = 0;
  reset([...people(fake),
    [/^POST https:\/\/api\.higgsfield\.ai\/estimate\//, () => j(200, { usd: 0.01 })],
    [/^POST https:\/\/api\.higgsfield\.ai\/files\/generate-upload-url/, () => { n++; return j(200, { upload_url: `https://up.test/${n}`, public_url: `https://cdn.higgsfield.ai/u/${n}.png` }); }],
    [/^PUT https:\/\/up\.test\//, () => new Response(null, { status: 200 })],
    [/^POST https:\/\/api\.higgsfield\.ai\/meta\/muse-image-2\.0\/edit$/, () => j(200, { request_id: '66666666-6666-4666-8666-666666666666', status: 'queued' })],
    ...fake.route]);
  img(fake, USER, IMG1);
  const ch = (await as(asUser)({ action: 'character_save', name: '小藍', baseImageId: IMG1 })).body.character;
  const r = await as(asUser)({ action: 'submit', model: 'meta/muse-image-2.0/edit', characterId: ch.id, input: { prompt: '跳舞', image_urls: ['https://cdn.higgsfield.ai/mine.png'] }, idempotencyKey: 'key-character-hf' });
  assertEquals(r.status, 200);
  const sub = calls.find((x) => x.url.endsWith('/meta/muse-image-2.0/edit') && !x.url.includes('/estimate/'))!;
  assertEquals(sub.body.image_urls, ['https://cdn.higgsfield.ai/u/1.png', 'https://cdn.higgsfield.ai/mine.png']);
  assertEquals(usageRows().at(-1).input.character_id, ch.id);
});

Deno.test('角色使用中的圖：不會被 30 天自動清除、不能直接刪除；上傳的角色圖存成 reference 且不列在生成紀錄', async () => {
  const fake = fakeSupabase(); reset([...people(fake), ...fake.route]);
  img(fake, USER, IMG1); img(fake, USER, IMG2);
  fake.rows.forEach((x) => { x.created_at = '2020-01-01T00:00:00Z'; }); // 兩張都過期
  await as(asUser)({ action: 'character_save', name: '小藍', baseImageId: IMG1 });
  await as(asUser)({ action: 'history' });
  assertEquals(fake.rows.map((x) => x.id), [IMG1]); // IMG2 過期清除，IMG1 是角色基準圖
  const r = await as(asUser)({ action: 'delete', id: IMG1 });
  assertEquals([r.status, r.body.error.code], [409, 'IN_USE']);
  assertMatch(r.body.error.message, /小藍/);
  const up = await as(asUser)({ action: 'reference_upload', dataUrl: `data:image/png;base64,${b64(IMG_B)}` });
  const ref = fake.rows.find((x) => x.id === up.body.image.id)!;
  assertEquals([ref.kind, ref.provider, ref.model], ['reference', 'user', 'user/upload']);
  const h = await as(asUser)({ action: 'history' });
  assertEquals(h.body.items.map((x: any) => x.id), []); // 角色上傳圖、角色基準圖（過期但保留，列表排除過期）都不在格子
});

Deno.test('角色特徵分析：Flash-Lite 回傳結構化特徵與建議名稱；同一張圖不重複分析（不重複扣款）', async () => {
  const fake = fakeSupabase(); let cached: any = null;
  reset([
    ...people(fake).filter(([re]) => !String(re).includes('image_studio_usage')),
    [/^PATCH https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, (c) => { if (c.body.status === 'completed') cached = c.body; return new Response(null, { status: 204 }); }],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, cached ? [{ id: 'u-an', created_at: 'T', input: cached.input }] : [])],
    [/interactions$/, () => j(200, { steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ summary: '藍色小熊吉祥物', face: '圓臉、大眼', hair: '', proportions: '二頭身', silhouette: '圓潤', palette: '藍色身體、白色肚子', outfit: '紅色圍巾', accessories: '', materials: '絨毛', style: '扁平插畫、粗黑邊線', suggested_name: '小藍熊', category: '吉祥物' }) }] }], usage: { total_input_tokens: 1500, total_output_tokens: 300, total_thought_tokens: 0 } })],
    ...fake.route,
  ]);
  const dataUrl = `data:image/png;base64,${b64(IMG_A)}`;
  let r = await as(asUser)({ action: 'character_analyze', dataUrl });
  assertEquals([r.body.name, r.body.category, r.body.features.face, r.body.cached], ['小藍熊', '吉祥物', '圓臉、大眼', false]);
  assertEquals(r.body.sha256, await shaHex(IMG_A));
  assertEquals(Number(r.body.usd), (1500 * 0.30 + 300 * 2.50) / 1e6);
  r = await as(asUser)({ action: 'character_analyze', dataUrl });
  assertEquals([r.body.cached, r.body.usd, r.body.features.style], [true, '0', '扁平插畫、粗黑邊線']);
  assertEquals(calls.filter((x) => x.url.endsWith('interactions')).length, 1);
});

// ── 生成資源與成本控制 ──
const nbSubmit = (extra: Record<string, unknown> = {}, input: Record<string, unknown> = {}) =>
  call({ action: 'submit', model: 'google/gemini-nano-banana-3', mode: 'text', input: { prompt: 'fox', image_size: '1K', ...input }, idempotencyKey: `key-${crypto.randomUUID()}`, ...extra }, asUser);
const geminiOk = (usage = { total_input_tokens: 40, total_output_tokens: 1120, total_thought_tokens: 10 }) =>
  j(200, { steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: b64(IMG_A) }] }], usage });
const interactions = () => calls.filter((c) => c.url.endsWith('interactions')).length;

Deno.test('預算：資料庫回報超過上限時 429 OVER_LIMIT、不呼叫生圖 API；已用完時在讀取角色圖前就擋下', async () => {
  const fake = fakeSupabase(); reset([...authRoutes().slice(0, 2), [/interactions$/, () => geminiOk()], ...fake.route]);
  reserveResult = () => ({ ok: false, code: 'OVER_LIMIT', scope: 'user', period: 'daily', metric: 'usd', used: 1.99, limit: 2, adding: 0.0336 });
  let r = await nbSubmit();
  let b = await r.json();
  assertEquals([r.status, b.error.code], [429, 'OVER_LIMIT']);
  assertMatch(b.error.message, /個人今日預算上限（US\$2\.00）/);
  assertEquals(interactions(), 0);
  // 全公司本月張數
  reserveResult = () => ({ ok: false, code: 'OVER_LIMIT', scope: 'org', period: 'monthly', metric: 'images', used: 3000, limit: 3000, adding: 1 });
  b = await (await nbSubmit()).json();
  assertMatch(b.error.message, /全公司本月生成張數上限（3000 張）/);
  // 已用完（precheck，只在要上傳角色圖到 Higgsfield 時）：連讀取角色、預留都不呼叫
  reserveResult = null; quotaUsed = { user: { dailyUsd: 2 }, org: {} }; calls = [];
  r = await call({ action: 'submit', model: 'meta/muse-image-2.0/edit', characterId: '0000000c-0000-4000-8000-00000000000c', input: { prompt: 'x' }, idempotencyKey: 'key-precheck-1' }, asUser);
  assertEquals([r.status, (await r.json()).error.code], [429, 'OVER_LIMIT']);
  assertEquals(calls.some((c) => c.url.includes('image_studio_reserve') || c.url.includes('image_studio_characters') || c.url.includes('higgsfield')), false);
  // 一般生成（沒有角色上傳）：不多查一次用量，由 reserve 檢查
  calls = []; await nbSubmit();
  assertEquals(calls.filter((c) => c.url.includes('image_studio_quota')).length, 0);
});

Deno.test('預留與回寫：成功記錄實際 token、耗時、圖片數、預估金額與參數指紋；送出的預估以設定單價計算', async () => {
  const fake = fakeSupabase(); reset([...authRoutes().slice(0, 2), [/interactions$/, () => geminiOk()], ...fake.route]);
  const b = await (await nbSubmit({}, { image_size: '2K' })).json();
  assertEquals(b.usd, '0.0504');
  const row = usageRows().at(-1);
  assertEquals([row.reserveImages, row.est_usd, row.status, row.images, row.input_tokens, row.output_tokens, row.cost_source], [1, 0.0504, 'completed', 1, 40, 1130, 'estimate']);
  assert(Number.isInteger(row.duration_ms) && row.duration_ms >= 0, 'duration_ms');
  assertMatch(row.params_hash, /^[0-9a-f]{64}$/);
});

Deno.test('重試：Gemini 429 重試一次後成功（retries 1）；Gemini 500 不重試（可能已計費）並記為失敗、金額 0', async () => {
  const fake = fakeSupabase(); let n = 0;
  reset([...authRoutes().slice(0, 2), [/interactions$/, () => (++n === 1 ? j(429, { error: { message: 'rate' } }) : geminiOk())], ...fake.route]);
  let r = await nbSubmit();
  assertEquals(r.status, 200);
  assertEquals([n, usageRows().at(-1).retries], [2, 1]);
  n = 0;
  reset([...authRoutes().slice(0, 2), [/interactions$/, () => { n++; return j(500, { error: { message: 'boom' } }); }], ...fake.route]);
  r = await nbSubmit();
  assertEquals([r.status, n], [502, 1]);
  const row = usageRows().at(-1);
  assertEquals([row.status, row.est_usd], ['failed', 0]);
  // 設定 retry 0：429 也不重試
  n = 0;
  reset([...authRoutes().slice(0, 2), [/interactions$/, () => { n++; return j(429, { error: { message: 'rate' } }); }], ...fake.route]);
  limitsCfg.retry = 0;
  r = await nbSubmit();
  assertEquals([r.status, n], [503, 1]);
});

Deno.test('重試：Higgsfield 送出網路錯誤時以同一個 Idempotency-Key 重送（不會重複建立）；參數錯誤不重試', async () => {
  let n = 0; const keys: string[] = [];
  reset([
    [/^POST https:\/\/api\.higgsfield\.ai\/estimate\//, () => j(200, { usd: 0.01 })],
    [/^POST https:\/\/api\.higgsfield\.ai\/meta\/muse-image-2\.0\/text-to-image$/, (c) => { keys.push(c.headers.get('Idempotency-Key') || ''); if (++n === 1) throw new TypeError('network'); return j(200, { request_id: '44444444-4444-4444-4444-444444444444', status: 'queued' }); }],
  ]);
  const r = await call({ action: 'submit', model: 'meta/muse-image-2.0/text-to-image', input: { prompt: 'x', resolution: '1k' }, idempotencyKey: 'idem-12345678' });
  assertEquals(r.status, 200);
  assertEquals(keys, ['idem-12345678', 'idem-12345678']);
  const row = usageRows().at(-1);
  assertEquals([row.request_id, row.retries, row.est_usd, row.reserveImages], ['44444444-4444-4444-4444-444444444444', 1, 0.01, 1]);
  n = 0;
  reset([
    [/^POST https:\/\/api\.higgsfield\.ai\/estimate\//, () => j(200, { usd: 0.01 })],
    [/^POST https:\/\/api\.higgsfield\.ai\/meta\//, () => { n++; return j(422, { detail: 'bad' }); }],
  ]);
  const bad = await call({ action: 'submit', model: 'meta/muse-image-2.0/text-to-image', input: { prompt: 'x' }, idempotencyKey: 'idem-87654321' });
  assertEquals([bad.status, n, usageRows().at(-1).status], [422, 1, 'failed']);
});

Deno.test('解析度：未開放的等級 422 TIER_DISABLED（不會自動改用其他解析度、不呼叫生圖）', async () => {
  const fake = fakeSupabase(); reset([...authRoutes().slice(0, 2), [/interactions$/, () => geminiOk()], ...fake.route]);
  limitsCfg.tiers = ['draft', 'standard'];
  const r = await nbSubmit({}, { image_size: '4K' });
  assertEquals([r.status, (await r.json()).error.code], [422, 'TIER_DISABLED']);
  assertEquals(interactions(), 0);
  assertEquals((await nbSubmit({}, { image_size: '2K' })).status, 200);
});

Deno.test('相同參數：find_similar 只查資料庫並回傳既有圖片；指紋與送出時相同；參數不同或參考圖內容不同就不相符', async () => {
  const fake = fakeSupabase(); let usage: any[] = [];
  reset([...authRoutes().slice(0, 2), [/interactions$/, () => geminiOk()],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, (c) => { const h = new URL(c.url).searchParams.get('params_hash')?.slice(3); return j(200, usage.filter((u) => u.params_hash === h).map((u) => ({ id: u.id }))); }],
    ...fake.route]);
  const refHashes = ['a'.repeat(64)];
  const s = await (await nbSubmit({ refHashes }, { aspect_ratio: '1:1' })).json();
  const row = usageRows().at(-1);
  usage = [{ id: fake.rows[0].usage_id, params_hash: row.params_hash }];
  calls = [];
  const f = await (await call({ action: 'find_similar', model: 'google/gemini-nano-banana-3', input: { prompt: 'fox', image_size: '1K', aspect_ratio: '1:1' }, refHashes }, asUser)).json();
  assertEquals(f.items.map((x: any) => x.id), [s.images[0].id]);
  assert(f.items[0].url.includes('/object/sign/'), 'signed url');
  assertEquals(interactions(), 0);
  const other = await (await call({ action: 'find_similar', model: 'google/gemini-nano-banana-3', input: { prompt: 'fox', image_size: '2K', aspect_ratio: '1:1' }, refHashes }, asUser)).json();
  assertEquals(other.items, []);
  const otherRef = await (await call({ action: 'find_similar', model: 'google/gemini-nano-banana-3', input: { prompt: 'fox', image_size: '1K', aspect_ratio: '1:1' }, refHashes: ['b'.repeat(64)] }, asUser)).json();
  assertEquals(otherRef.items, []);
});

Deno.test('放大（Recraft Crisp Upscale）：只接受自己的圖片；實際費用依回傳扣點；結果另存並標示來源；不重新生成', async () => {
  const fake = fakeSupabase(); let body: any = null;
  reset([...people(fake), [/crispUpscale$/, (c) => { body = c.body; return j(200, { image: { b64_json: b64(IMG_B) }, credits: 4 }); }], ...fake.route]);
  img(fake, USER, '0000000f-0000-4000-8000-00000000000f');
  img(fake, B, '0000000e-0000-4000-8000-00000000000e');
  const r = await as(asUser)({ action: 'upscale', imageId: '0000000f-0000-4000-8000-00000000000f' });
  assertEquals(r.status, 200);
  assertMatch(body.image_url, /^data:image\/png;base64,/);
  assertEquals([body.zdr, body.response_format], [true, 'b64_json']);
  assertEquals([r.body.usd, r.body.costSource], [0.004, 'actual']);
  const saved = fake.rows.find((x) => x.id === r.body.id)!;
  assertEquals([saved.kind, saved.provider, saved.source_id], ['upscale', 'recraft', '0000000f-0000-4000-8000-00000000000f']);
  const row = usageRows().at(-1);
  assertEquals([row.kind, row.reserveImages, row.est_usd, row.actual_usd, row.cost_source], ['upscale', 0, 0.004, 0.004, 'actual']);
  assertEquals(calls.filter((c) => c.url.endsWith('interactions')).length, 0);
  const other = await as(asUser)({ action: 'upscale', imageId: '0000000e-0000-4000-8000-00000000000e' });
  assertEquals([other.status, other.body.error.code], [404, 'NOT_FOUND']);
});

Deno.test('去背：實際費用依 Recraft 回傳扣點（credits 10 → US$0.01）', async () => {
  reset([[/removeBackground$/, () => j(200, { image: { b64_json: b64(IMG_A) }, credits: 10 })]]);
  const r = await call({ action: 'remove_bg', imageUrl: 'https://cdn.example.com/a.png' });
  assertEquals(r.status, 200);
  const row = usageRows().at(-1);
  assertEquals([row.kind, row.est_usd, row.actual_usd, row.cost_source, row.status], ['remove_bg', 0.01, 0.01, 'actual', 'completed']);
});

Deno.test('資源設定：limits 回傳用量與上限（含 canConfigure）；非系統管理者不可儲存；儲存時逐項驗證', async () => {
  const fake = fakeSupabase(); let saved: any = null;
  reset([...people(fake), [/^POST https:\/\/sb\.test\/rest\/v1\/app_settings/, (c) => { saved = c.body; return new Response(null, { status: 201 }); }], ...fake.route]);
  quotaUsed = { user: { dailyUsd: 1.6 }, org: {} };
  let r = await as(asB)({ action: 'limits' });
  assertEquals([r.body.canConfigure, r.body.used.user.dailyUsd, r.body.limits.user.dailyUsd], [false, 1.6, 2]);
  r = await as(asB)({ action: 'limits_save', limits: DEFAULT_LIMITS });
  assertEquals([r.status, r.body.error.code], [403, 'FORBIDDEN']);
  assertEquals((await as(asUser)({ action: 'limits' })).body.canConfigure, true);
  r = await as(asUser)({ action: 'limits_save', limits: { ...DEFAULT_LIMITS, warnRatio: 2 } });
  assertEquals([r.status, r.body.error.code], [422, 'BAD_SETTING']);
  r = await as(asUser)({ action: 'limits_save', limits: { ...DEFAULT_LIMITS, counts: [1, 2, 8] } });
  assertEquals(r.status, 422); // 可選張數超過單次上限
  r = await as(asUser)({ action: 'limits_save', limits: { ...DEFAULT_LIMITS, user: { ...DEFAULT_LIMITS.user, dailyUsd: '' }, evil: 1 } });
  assertEquals(r.status, 200);
  assertEquals([saved.key, saved.value.user.dailyUsd, saved.value.evil, saved.updated_by], ['image_studio_limits', null, undefined, USER]);
});

Deno.test('請求數：一般請求只查 1 次權限（系統管理者判斷只在 limits 時查）；「載入更多」不重複清除過期與補查', async () => {
  const fake = fakeSupabase(); reset([...authRoutes().slice(0, 2), [/interactions$/, () => geminiOk()], [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [])], ...fake.route]);
  await nbSubmit();
  assertEquals(calls.filter((c) => c.url.includes('/rpc/has_perm')).length, 1);
  calls = []; await call({ action: 'limits' }, asUser);
  assertEquals(calls.filter((c) => c.url.includes('/rpc/has_perm')).map((c) => c.body.p_key), ['ai.image_studio', 'system.permissions']);
  calls = []; await call({ action: 'history', limit: 30, before: new Date().toISOString() }, asUser);
  assertEquals(calls.some((c) => c.url.includes('image_studio_orphans') || c.url.includes('/image_studio_usage')), false);
  calls = []; await call({ action: 'history', limit: 30 }, asUser);
  assert(calls.some((c) => c.url.includes('/image_studio_usage')), '第一頁補查未完成請求');
});

Deno.test('資料庫尚未執行資源控制 SQL（找不到 RPC）：503 DB_NOT_MIGRATED 並說明要執行哪個 SQL，不呼叫生圖', async () => {
  const fake = fakeSupabase();
  reset([...authRoutes().slice(0, 2), [/\/rpc\/image_studio_reserve/, () => j(404, { code: 'PGRST202', message: 'Could not find the function' })], [/interactions$/, () => geminiOk()], ...fake.route]);
  const r = await nbSubmit();
  const b = await r.json();
  assertEquals([r.status, b.error.code], [503, 'DB_NOT_MIGRATED']);
  assertMatch(b.error.message, /20270108090000_image_studio_limits\.sql/);
  assertEquals(interactions(), 0);
});

// ── AI 點數 ──
const walletCalls = (name: string) => calls.filter((c) => c.url.includes(`/rpc/${name}`)).map((c) => c.body);
Deno.test('AI 點數：送出前預扣（美金預估）、完成後依實際結算；點數不足 402 且不呼叫 AI、使用紀錄記為失敗', async () => {
  const fake = fakeSupabase(); reset([...authRoutes().slice(0, 2), [/interactions$/, () => geminiOk()], ...fake.route]);
  const b = await (await nbSubmit({}, { image_size: '2K' })).json();
  assertEquals(walletCalls('wallet_hold').map((x) => [x.p_user, x.p_tool, x.p_usd]), [[USER, 'image_studio', 0.0504]]);
  const ref = walletCalls('wallet_hold')[0].p_ref;
  assertEquals(walletCalls('wallet_settle').map((x) => [x.p_tool, x.p_ref, x.p_usd]), [['image_studio', ref, 0.0504]]);
  assertEquals(b.wallet, { charged: 1.23, balance: 98.77 });
  // 點數不足
  walletHold = () => ({ ok: false, code: 'INSUFFICIENT', balance: 0.5, need: 1.84 }); calls = [];
  const r = await nbSubmit({}, { image_size: '2K' });
  const e = await r.json();
  assertEquals([r.status, e.error.code], [402, 'INSUFFICIENT_BALANCE']);
  assertMatch(e.error.message, /AI 點數不足（餘額 NT\$0\.50，這次需要 NT\$1\.84）/);
  assertEquals(interactions(), 0);
  assertEquals(usageRows().at(-1).status, 'failed');
  assertEquals(walletCalls('wallet_settle').length, 0);
});

Deno.test('AI 點數：AI 失敗時全額退回（release），不結算', async () => {
  const fake = fakeSupabase(); reset([...authRoutes().slice(0, 2), [/interactions$/, () => j(500, { error: { message: 'boom' } })], ...fake.route]);
  const r = await nbSubmit();
  assertEquals(r.status, 502);
  const ref = walletCalls('wallet_hold')[0].p_ref;
  assertEquals(walletCalls('wallet_release').map((x) => [x.p_tool, x.p_ref]), [['image_studio', ref]]);
  assertEquals(walletCalls('wallet_settle').length, 0);
});

Deno.test('AI 點數：Higgsfield 完成時結算（照預扣）、失敗或取消時退回；以服務金鑰測試不扣點數', async () => {
  const RID = '55555555-5555-5555-5555-555555555555';
  reset([
    ...authRoutes().slice(0, 2),
    [/^GET https:\/\/api\.higgsfield\.ai\/requests\/.+\/status$/, () => j(200, { status: 'failed', error: 'x' })],
    [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [{ id: 'usage-hf-1' }])],
  ]);
  await call({ action: 'status', requestId: RID }, asUser);
  assertEquals(walletCalls('wallet_release').map((x) => x.p_ref), ['usage-hf-1']);
  calls = [];
  routes.unshift([/^GET https:\/\/api\.higgsfield\.ai\/requests\/.+\/status$/, () => j(200, { status: 'completed', images: [] })]);
  await call({ action: 'status', requestId: RID }, asUser);
  assertEquals(walletCalls('wallet_settle').map((x) => [x.p_ref, x.p_usd]), [['usage-hf-1', null]]);
  // 服務金鑰（沒有使用者）：不預扣
  const fake = fakeSupabase(); reset([[/interactions$/, () => geminiOk()], ...fake.route]);
  await call({ action: 'submit', model: 'google/gemini-nano-banana-3', input: { prompt: 'x' }, idempotencyKey: 'svc-key-123' });
  assertEquals(walletCalls('wallet_hold').length, 0);
});

Deno.test('AI 點數：資料庫尚未執行點數 SQL 時 503 DB_NOT_MIGRATED 並說明要執行的 SQL；美金匯率未設定時 503', async () => {
  const fake = fakeSupabase();
  reset([...authRoutes().slice(0, 2), [/\/rpc\/wallet_hold/, () => j(404, { code: 'PGRST202', message: 'not found' })], [/interactions$/, () => geminiOk()], ...fake.route]);
  let b = await (await nbSubmit()).json();
  assertEquals(b.error.code, 'DB_NOT_MIGRATED');
  assertMatch(b.error.message, /20270109090000_ai_wallet\.sql/);
  reset([...authRoutes().slice(0, 2), [/\/rpc\/wallet_hold/, () => j(400, { code: 'PT503', message: '尚未設定美金匯率，請管理員在「平台費用 › 匯率設定」新增', hint: 'NO_RATE' })], [/interactions$/, () => geminiOk()], ...fake.route]);
  const r = await nbSubmit(); b = await r.json();
  assertEquals([r.status, b.error.code], [503, 'NO_RATE']);
  assertEquals(interactions(), 0);
});

Deno.test('readLimited：Content-Length 超過上限不下載；沒有長度時邊讀邊算，超過就停止；正常大小完整回傳', async () => {
  const { readLimited } = await import('./lib/http.ts');
  assertEquals(await readLimited(new Response(new Uint8Array(10), { headers: { 'content-length': '999' } }), 100), null);
  const stream = () => new ReadableStream({ start(c) { for (let i = 0; i < 5; i++) c.enqueue(new Uint8Array(40)); c.close(); } });
  assertEquals(await readLimited(new Response(stream()), 100), null);
  assertEquals((await readLimited(new Response(stream()), 500))?.length, 200);
  assertEquals((await readLimited(new Response(new Uint8Array([1, 2, 3])), 10))?.length, 3);
});

Deno.test('排程補查：X-Cron-Secret 正確才執行，且只能補查（body 指定其他 action 也一樣）；密鑰錯誤 401', async () => {
  const pending = [/^GET https:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [{ request_id: '33333333-3333-3333-3333-333333333333' }])] as const;
  const hf = [/^GET https:\/\/api\.higgsfield\.ai\/requests\/33333333-3333-3333-3333-333333333333\/status$/, () => j(200, { status: 'canceled' })] as const;
  reset([[/\/rpc\/is_cron_ok/, (c: any) => j(200, c.body?.p_secret === 'good-secret')], pending as any, hf as any]);
  const bad = await call({ action: 'reconcile' }, { 'X-Cron-Secret': 'wrong' });
  assertEquals([bad.status, (await bad.json()).error.code], [401, 'BAD_CRON_SECRET']);
  const ok = await call({ action: 'delete', id: 'x' }, { 'X-Cron-Secret': 'good-secret' });
  assertEquals(await ok.json(), { ok: true, checked: 1, updated: 1 });
  assert(!calls.some((c) => c.method === 'DELETE'), '不可執行其他動作');
});
