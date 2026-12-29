// deno-lint-ignore-file no-explicit-any require-await
// image-studio Edge Function 行為測試（不連線外部服務：以假的 fetch 模擬 Supabase、Higgsfield、Gemini、Recraft）
// 執行：deno test -A supabase/functions/image-studio/image-studio.test.ts
// 不依賴外部套件的簡單斷言
const show = (v: unknown) => JSON.stringify(v);
function assert(v: unknown, msg = '') { if (!v) throw new Error(`assert failed ${msg}`); }
function assertEquals(a: unknown, b: unknown, msg = '') { if (show(a) !== show(b)) throw new Error(`${msg}\n  actual:   ${show(a)}\n  expected: ${show(b)}`); }
function assertMatch(s: string, re: RegExp) { if (!re.test(s)) throw new Error(`${show(s)} does not match ${re}`); }

const SB = 'http://sb.test';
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
const baseRoutes = (): typeof routes => [
  [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => new Response(null, { status: 201 })],
  [/^PATCH http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => new Response(null, { status: 204 })],
];

let handler: (req: Request) => Promise<Response>;
const realServe = Deno.serve;
(Deno as any).serve = (h: any) => { handler = h; return { finished: Promise.resolve() }; };
await import('./index.ts');
(Deno as any).serve = realServe;

const call = (body: unknown, headers: Record<string, string> = { apikey: SERVICE }) =>
  handler(new Request('http://fn.test/functions/v1/image-studio', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }));
const reset = (extra: typeof routes = []) => { calls = []; routes = [...extra, ...baseRoutes()]; };
const usageRows = () => calls.filter((c) => c.url.startsWith(`${SB}/rest/v1/image_studio_usage`) && c.method === 'POST').map((c) => c.body);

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

Deno.test('Nano Banana 3 估價依官方價目、不呼叫外部服務', async () => {
  reset();
  const r = await call({ action: 'estimate', model: 'google/gemini-nano-banana-3', input: { prompt: 'x', image_size: '2K' } });
  assertEquals((await r.json()).estimate.usd, '0.0504');
  assertEquals(calls.length, 0);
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
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [{ request_id: '22222222-2222-2222-2222-222222222222' }])],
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
  [/^GET http:\/\/sb\.test\/auth\/v1\/user/, () => j(200, { id: USER, aud: 'authenticated', role: 'authenticated', email: 'u@test' })],
  [/^POST http:\/\/sb\.test\/rest\/v1\/rpc\/has_perm/, () => j(200, true)],
  [/^POST http:\/\/sb\.test\/storage\/v1\/object\/image-studio\//, () => j(200, { Key: 'ok' })],
  [/^POST http:\/\/sb\.test\/storage\/v1\/object\/sign\/image-studio/, (c) => j(200, (c.body.paths as string[]).map((p) => ({ path: p, signedURL: `/object/sign/image-studio/${p}?token=t`, error: null })))],
];
const uploads = () => calls.filter((c) => /\/storage\/v1\/object\/image-studio\//.test(c.url) && c.method === 'POST').map((c) => decodeURIComponent(c.url.split('/object/image-studio/')[1]));
const historyRows = () => calls.filter((c) => c.url.startsWith(`${SB}/rest/v1/image_studio_images`) && c.method === 'POST').flatMap((c) => c.body);

Deno.test('Nano Banana 3（登入者）：成果存進 Storage 與生成紀錄，回傳簽名網址與紀錄 ID', async () => {
  reset([
    ...authRoutes(),
    [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: 'usage-1' }])],
    [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => j(201, [])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images/, (c) => j(200, [{ id: 'img-1', storage_path: decodeURIComponent(c.url).match(/storage_path=in\.\("?([^")]+)/)![1] }])],
    [/interactions$/, () => j(200, { steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: btoa('PNGDATA') }] }] })],
  ]);
  const r = await call({ action: 'submit', model: 'google/gemini-nano-banana-3', mode: 'text', input: { prompt: 'fox sticker', image_size: '1K' }, idempotencyKey: 'key-12345678' }, asUser);
  assertEquals(r.status, 200);
  const b = await r.json();
  const [path] = uploads();
  assertMatch(path, new RegExp(`^${USER}/\\d{6}/[0-9a-f-]{36}\\.png$`));
  assertEquals(b.images, [{ id: 'img-1', url: `${SB}/storage/v1/object/sign/image-studio/${path}?token=t` }]);
  assertEquals(b.imageUrls, [b.images[0].url]); // 存檔成功時不再回傳 base64
  const [row] = historyRows();
  assertEquals([row.user_id, row.kind, row.provider, row.mode, row.prompt, row.usage_id, row.mime, row.storage_path], [USER, 'generate', 'google', 'text', 'fox sticker', 'usage-1', 'image/png', path]);
  assertEquals(row.params, { image_size: '1K' });
  assertEquals(usageRows()[0].input, { prompt: 'fox sticker', image_size: '1K' });
});

Deno.test('Higgsfield 完成時：伺服器下載成果存檔（路徑以 request_id 命名，重複查詢不重複存）', async () => {
  const RID = '33333333-3333-3333-3333-333333333333';
  let saved = false;
  reset([
    ...authRoutes(),
    [/^GET https:\/\/api\.higgsfield\.ai\/requests\/.+\/status$/, () => j(200, { status: 'completed', images: [{ url: 'https://cdn.higgsfield.ai/r/a.png' }, { url: 'https://cdn.higgsfield.ai/r/b.png' }] })],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [{ id: 'usage-9', user_id: USER, model: 'kling-image/v4.0/text-to-image/series', input: { prompt: 'story', series_amount: 2, image_count: 0 }, mode: 'text' }])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path%2Cseries_index&usage_id/, () => j(200, saved ? [{ id: 'h1', storage_path: `${USER}/x/${RID}-1.png`, series_index: 1 }, { id: 'h2', storage_path: `${USER}/x/${RID}-2.png`, series_index: 2 }] : [])],
    [/^GET https:\/\/cdn\.higgsfield\.ai\/r\/.\.png$/, () => new Response(PNG, { headers: { 'Content-Type': 'image/png' } })],
    [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => { saved = true; return j(201, []); }],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&storage_path/, (c) => j(200, decodeURIComponent(c.url).match(/storage_path=in\.\(([^)]+)\)/)![1].split(',').map((p, i) => ({ id: `h${i + 1}`, storage_path: p.replace(/"/g, '') })))],
  ]);
  let r = await call({ action: 'status', requestId: RID }, asUser);
  let b = await r.json();
  assertEquals(uploads().map((p) => p.replace(/^.+\//, '')), [`${RID}-1.png`, `${RID}-2.png`]);
  const rows = historyRows();
  assertEquals(rows.map((x: any) => [x.series_index, x.series_total, x.usage_id, x.prompt, x.provider]), [[1, 2, 'usage-9', 'story', 'higgsfield'], [2, 2, 'usage-9', 'story', 'higgsfield']]);
  assertEquals(rows[0].params, { series_amount: 2, image_count: 0 });
  assertEquals(b.saved.map((x: any) => x.id), ['h1', 'h2']);
  // 第二次查詢：已存過，不再下載與上傳
  calls = [];
  r = await call({ action: 'status', requestId: RID }, asUser);
  b = await r.json();
  assertEquals(uploads().length, 0);
  assertEquals(calls.filter((c) => c.url.includes('cdn.higgsfield.ai')).length, 0);
  assertEquals(b.saved.map((x: any) => x.id), ['h1', 'h2']);
});

Deno.test('history：只列出自己的紀錄並附簽名網址；同時清除 30 天前未加星號的圖', async () => {
  reset([
    ...authRoutes(),
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&pinned=eq\.false/, () => j(200, [{ id: 'old', storage_path: 'old/1.png' }])],
    [/^DELETE http:\/\/sb\.test\/storage\/v1\/object\/image-studio/, () => j(200, [])],
    [/^DELETE http:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => new Response(null, { status: 204 })],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=/, () => j(200, [{ id: 'a', storage_path: `${USER}/202612/a.png`, kind: 'generate', model: 'm', created_at: '2026-12-28T00:00:00Z', pinned: false }])],
  ]);
  const r = await call({ action: 'history', limit: 30 }, asUser);
  const b = await r.json();
  assertEquals(b.items.length, 1);
  assertEquals(b.items[0].url, `${SB}/storage/v1/object/sign/image-studio/${USER}/202612/a.png?token=t`);
  assertEquals(b.keepDays, 30);
  const list = calls.find((c) => c.method === 'GET' && c.url.includes('image_studio_images?select=') && c.url.includes('user_id'))!;
  assertMatch(decodeURIComponent(list.url), new RegExp(`user_id=eq\\.${USER}`));
  const rm = calls.find((c) => c.method === 'DELETE' && c.url.includes('/storage/'))!;
  assertEquals(rm.body, { prefixes: ['old/1.png'] });
  assertMatch(decodeURIComponent(calls.find((c) => c.method === 'GET' && c.url.includes('pinned=eq.false'))!.url), /created_at=lt\./);
});

Deno.test('pin／delete：只能改自己的紀錄；刪除時一併刪除 Storage 檔案', async () => {
  reset([
    ...authRoutes(),
    [/^PATCH http:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => j(200, [{ id: 'a' }])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&id=eq\.a/, () => j(200, [{ id: 'a', storage_path: `${USER}/202612/a.png` }])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&id=eq\.zzz/, () => j(200, [])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path%2Clayer_index/, () => j(200, [])],
    [/^DELETE http:\/\/sb\.test\/storage\/v1\/object\/image-studio/, () => j(200, [])],
    [/^DELETE http:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => new Response(null, { status: 204 })],
  ]);
  let r = await call({ action: 'pin', id: 'a', pinned: true }, asUser);
  assertEquals((await r.json()).pinned, true);
  const patch = calls.find((c) => c.method === 'PATCH')!;
  assertEquals(patch.body, { pinned: true });
  assertMatch(decodeURIComponent(patch.url), new RegExp(`user_id=eq\\.${USER}`));
  r = await call({ action: 'delete', id: 'a' }, asUser);
  assertEquals(r.status, 200);
  assertEquals(calls.find((c) => c.method === 'DELETE' && c.url.includes('/storage/'))!.body, { prefixes: [`${USER}/202612/a.png`] });
  r = await call({ action: 'delete', id: 'zzz' }, asUser);
  assertEquals(r.status, 404);
  r = await call({ action: 'history' });
  assertEquals((await r.json()).error.code, 'NEED_USER'); // 服務金鑰沒有使用者，不提供紀錄
});

Deno.test('history：補回自己未完成的 Higgsfield 請求（重新整理頁面時）', async () => {
  reset([
    ...authRoutes(),
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&pinned=eq\.false/, () => j(200, [])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_usage\?select=request_id/, () => j(200, [{ request_id: '44444444-4444-4444-4444-444444444444' }])],
    [/^GET https:\/\/api\.higgsfield\.ai\/requests\/44444444-4444-4444-4444-444444444444\/status$/, () => j(200, { status: 'in_progress' })],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=/, () => j(200, [])],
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
Deno.test('layers_create：下載原圖送 Nano Banana 3 拆分；逐層存檔（layer_index、source_id）並記錄費用（層數 × 單價）', async () => {
  reset([
    ...authRoutes(),
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&id=eq\.5555/, () => j(200, [{ id: SRC, storage_path: `${USER}/202612/src.png` }])],
    [/^GET https:\/\/sb\.test-signed\.supabase\.co\/src\.png$/, () => new Response(PNG, { headers: { 'Content-Type': 'image/png' } })],
    [/interactions$/, () => j(200, { steps: [{ type: 'model_output', content: [0, 1, 2].map((i) => ({ type: 'image', mime_type: 'image/png', data: btoa(`L${i}`) })) }] })],
    [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: 'usage-L' }])],
    [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => j(201, [])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&storage_path/, (c) => j(200, decodeURIComponent(c.url).match(/storage_path=in\.\(([^)]+)\)/)![1].split(',').map((p, i) => ({ id: `L${i}`, storage_path: p.replace(/"/g, '') })))],
  ]);
  const r = await call({ action: 'layers_create', sourceId: SRC, imageUrl: 'https://sb.test-signed.supabase.co/src.png', layers: '3', elements: '角色、帽子', image_size: '2K', aspect_ratio: '3:4', thinking_level: 'medium' }, asUser);
  assertEquals(r.status, 200);
  const b = await r.json();
  assertEquals(b.layers.map((l: any) => [l.index, l.id]), [[0, 'L0'], [1, 'L1'], [2, 'L2']]);
  assertEquals(b.usd, String(0.0504 * 3));
  const g = calls.find((c) => c.url.includes('interactions'))!;
  assertEquals(g.body.response_format, { type: 'image', mime_type: 'image/png', aspect_ratio: '3:4', image_size: '2K' }); // 官方：圖層拆分不設 background
  assertEquals(g.body.generation_config, { thinking_level: 'medium' });
  assertEquals(g.body.input[0].type, 'image');
  assertMatch(g.body.input[1].text, /into 3 separate full-canvas registered layers/);
  assertMatch(g.body.input[1].text, /EXACT original pixel coordinates/);
  assertMatch(g.body.input[1].text, /角色/);
  const rows = historyRows();
  assertEquals(rows.map((x: any) => [x.kind, x.layer_index, x.source_id, x.provider, x.model]), [0, 1, 2].map((i) => ['layer', i, SRC, 'google', 'google/gemini-nano-banana-3/layers']));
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

Deno.test('layers：列出某張原圖的圖層（依層序）；history 不列出圖層；加星號／刪除原圖時一併處理圖層', async () => {
  reset([
    ...authRoutes(),
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path%2Clayer_index%2Cusage_id%2Ccreated_at%2Cparams&source_id=eq\./, () => j(200, [{ id: 'L0', storage_path: 'p/0.png', layer_index: 0, usage_id: 'U1', created_at: 'T1', params: { name: '海邊背景', category: '背景' } }, { id: 'L1', storage_path: 'p/1.png', layer_index: 1, usage_id: 'U1', created_at: 'T1', params: {} }])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&pinned=eq\.false/, () => j(200, [])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&id=eq\./, () => j(200, [{ id: SRC, storage_path: 'p/src.png' }])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=/, () => j(200, [])],
    [/^PATCH http:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => j(200, [{ id: SRC }])],
    [/^DELETE http:\/\/sb\.test\/storage\/v1\/object\/image-studio/, () => j(200, [])],
    [/^DELETE http:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => new Response(null, { status: 204 })],
  ]);
  let r = await call({ action: 'layers', sourceId: SRC }, asUser);
  let b = await r.json();
  assertEquals(b.layers.map((l: any) => [l.index, l.id, l.run, l.createdAt, l.name, l.category]), [[0, 'L0', 'U1', 'T1', '海邊背景', '背景'], [1, 'L1', 'U1', 'T1', null, null]]);
  assertMatch(decodeURIComponent(calls.find((c) => c.url.includes('source_id=eq.'))!.url), new RegExp(`user_id=eq\\.${USER}`));
  calls = [];
  r = await call({ action: 'history' }, asUser);
  const list = calls.find((c) => c.method === 'GET' && c.url.includes('image_studio_images?select=') && c.url.includes('order=created_at'))!;
  assertMatch(decodeURIComponent(list.url), /kind=neq\.layer/);
  calls = [];
  r = await call({ action: 'pin', id: SRC, pinned: true }, asUser);
  const patches = calls.filter((c) => c.method === 'PATCH');
  assertEquals(patches.length, 2);
  assertMatch(decodeURIComponent(patches[1].url), new RegExp(`source_id=eq\\.${SRC}`));
  assertMatch(decodeURIComponent(patches[1].url), /kind=eq\.layer/);
  calls = [];
  r = await call({ action: 'delete', id: SRC }, asUser);
  b = await r.json();
  assertEquals(b.ok, true);
  assertEquals(calls.find((c) => c.method === 'DELETE' && c.url.includes('/storage/'))!.body, { prefixes: ['p/src.png', 'p/0.png', 'p/1.png'] });
});

Deno.test('圖層拆分：角色拆件指令含角色本體並要求補畫被遮住的部分；元素超過可用層數時擋下（不呼叫 Gemini）', async () => {
  reset([
    ...authRoutes(),
    [/interactions$/, () => j(200, { steps: [{ type: 'model_output', content: [0, 1, 2, 3].map((i) => ({ type: 'image', mime_type: 'image/png', data: btoa(`L${i}`) })) }] })],
    [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => j(201, [])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&storage_path/, () => j(200, [])],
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
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_usage\?select=id%2Ccreated_at/, () => j(200, cached)],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path%2Clayer_index%2Cparams&usage_id=eq\.usage-old/, () => j(200, [{ id: 'C0', storage_path: 'p/c0.png', layer_index: 0, params: { name: '背景', category: '背景' } }, { id: 'C1', storage_path: 'p/c1.png', layer_index: 1, params: {} }])],
    [/interactions$/, () => j(200, { steps: [{ type: 'model_output', content: [0, 1, 2].map((i) => ({ type: 'image', mime_type: 'image/png', data: btoa(`L${i}`) })) }] })],
    [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: 'usage-new' }])],
    [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => j(201, [])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&storage_path/, () => j(200, [])],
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
  routes.unshift([/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path%2Clayer_index%2Cparams&usage_id=eq\.usage-gone/, () => j(200, [])]);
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
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_usage\?select=id%2Ccreated_at%2Cinput/, () => j(200, cached)],
    [/interactions$/, () => textReply(result)],
    [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: 'usage-A' }])],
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
  reset([...authRoutes(), [/image_studio_usage\?select=id%2Ccreated_at%2Cinput/, () => j(200, [])], [/interactions$/, () => textReply({ background: 'plain', elements: els })], [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: 'u' }])]]);
  const b = await (await call({ action: 'layers_analyze', dataUrl: `data:image/png;base64,${btoa('PNG-B')}` }, asUser)).json();
  assertEquals(b.suggestion, { split: 'scene', layers: 'auto', elements: '桌子、杯子、盤子、叉子、刀子' }); // 自動最多 6 層 = 背景＋5
});

Deno.test('layers_name：依每層實際內容命名（由下到上送出）並寫入既有 params；已命名的不再呼叫 AI；只能命名自己的圖層', async () => {
  let rows: any[] = [
    { id: 'N0', storage_path: `${USER}/202612/a-0.png`, layer_index: 0, params: { split: 'scene' } },
    { id: 'N1', storage_path: `${USER}/202612/a-1.png`, layer_index: 1, params: { split: 'scene' } },
    { id: 'N2', storage_path: `${USER}/202612/a-2.png`, layer_index: 2, params: { split: 'scene' } },
  ];
  const patches: any[] = [];
  reset([
    ...authRoutes(),
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path%2Clayer_index%2Cparams&usage_id=eq\.run-1/, () => j(200, rows)],
    [/^GET http:\/\/sb\.test\/storage\/v1\/object\/image-studio\//, () => new Response(PNG, { headers: { 'Content-Type': 'image/png' } })],
    [/interactions$/, () => textReply({ layers: [{ index: 0, name: '藍天背景', category: '背景' }, { index: 1, name: '女孩', category: '人物' }, { index: 2, name: '標題文字', category: '文字' }] })],
    [/^PATCH http:\/\/sb\.test\/rest\/v1\/image_studio_images/, (c) => { patches.push([decodeURIComponent(c.url), c.body]); return j(200, [{}]); }],
    [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: 'usage-N' }])],
  ]);
  let r = await call({ action: 'layers_name', run: 'run-1' }, asUser);
  let b = await r.json();
  assertEquals(r.status, 200);
  assertEquals(b.layers, [{ id: 'N0', index: 0, name: '藍天背景', category: '背景' }, { id: 'N1', index: 1, name: '女孩', category: '人物' }, { id: 'N2', index: 2, name: '標題文字', category: '文字' }]);
  assertEquals(b.usd, String(FLASH_USD));
  const g = calls.find((c) => c.url.includes('interactions'))!;
  assertEquals(g.body.model, 'gemini-3.5-flash-lite');
  assertEquals(g.body.input.filter((x: any) => x.type === 'image').length, 3);
  const q = decodeURIComponent(calls.find((c) => c.url.includes('usage_id=eq.run-1'))!.url);
  assertMatch(q, new RegExp(`user_id=eq\\.${USER}`));
  assertEquals(patches.length, 3);
  assertMatch(patches[1][0], /id=eq\.N1/);
  assertEquals(patches[1][1], { params: { split: 'scene', name: '女孩', category: '人物' } }); // 保留原有 params
  const [u] = usageRows();
  assertEquals([u.model, u.images, u.est_usd], ['google/gemini-3.5-flash-lite/layer-names', 3, FLASH_USD]);
  // 已命名：直接回傳，不呼叫 AI
  rows = rows.map((x, i) => ({ ...x, params: { ...x.params, name: ['藍天背景', '女孩', '標題文字'][i], category: ['背景', '人物', '文字'][i] } }));
  calls = [];
  b = await (await call({ action: 'layers_name', run: 'run-1' }, asUser)).json();
  assertEquals([b.usd, b.layers[1].name, calls.filter((c) => c.url.includes('interactions')).length, usageRows().length], ['0', '女孩', 0, 0]);
  // 找不到（不是自己的）→ 404；未登入（服務金鑰）→ 403
  rows = [];
  r = await call({ action: 'layers_name', run: 'run-1' }, asUser);
  assertEquals(r.status, 404);
  r = await call({ action: 'layers_name', run: 'run-1' });
  assertEquals((await r.json()).error.code, 'NEED_USER');
});

Deno.test('layers_name：AI 回傳的名稱過長或分類不在清單時修正；缺少某層時保留未命名', async () => {
  const rows = [0, 1].map((i) => ({ id: `M${i}`, storage_path: `${USER}/x-${i}.png`, layer_index: i, params: {} }));
  reset([
    ...authRoutes(),
    [/image_studio_images\?select=id%2Cstorage_path%2Clayer_index%2Cparams&usage_id=eq\.run-2/, () => j(200, rows)],
    [/^GET http:\/\/sb\.test\/storage\/v1\/object\/image-studio\//, () => new Response(PNG, { headers: { 'Content-Type': 'image/png' } })],
    [/interactions$/, () => textReply({ layers: [{ index: 0, name: '一個非常非常非常非常長的背景名稱超過限制', category: '風景' }] })],
    [/^PATCH http:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => j(200, [{}])],
    [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: 'u' }])],
  ]);
  const b = await (await call({ action: 'layers_name', run: 'run-2' }, asUser)).json();
  assertEquals(b.layers.map((l: any) => [l.name, l.category]), [['一個非常非常非常非常長的', '其他'], [null, null]]); // 名稱最多 12 字
});
