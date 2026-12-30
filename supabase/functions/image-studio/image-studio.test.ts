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
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [{ id: 'usage-9', user_id: USER, model: 'kling-image/v4.0/text-to-image/series', input: { prompt: 'story', series_amount: 2, image_count: 0 }, mode: 'text' }])],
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
  const fake = fakeSupabase(); reset([...authRoutes().slice(0, 2), [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [])], ...fake.route]);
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
Deno.test('layers_create：下載原圖送 Nano Banana 3 拆分；逐層存檔（layer_index、source_id、內容雜湊）並記錄費用（層數 × 單價）', async () => {
  const fake = fakeSupabase();
  fake.rows.push({ id: SRC, user_id: USER, kind: 'generate', provider: 'google', model: 'm', mime: 'image/png', storage_path: `${USER}/202612/src.png`, pinned: false, created_at: new Date().toISOString(), sha256: null });
  reset([
    ...authRoutes().slice(0, 2),
    [/^GET https:\/\/sb\.test-signed\.supabase\.co\/src\.png$/, () => new Response(PNG, { headers: { 'Content-Type': 'image/png' } })],
    [/interactions$/, () => j(200, { steps: [{ type: 'model_output', content: [0, 1, 2].map((i) => ({ type: 'image', mime_type: 'image/png', data: btoa(`L${i}`) })) }] })],
    [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: 'usage-L' }])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [])],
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
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path%2Clayer_index%2Cusage_id%2Ccreated_at%2Cparams&source_id=eq\./, () => j(200, [{ id: 'L0', storage_path: 'p/0.png', layer_index: 0, usage_id: 'U1', created_at: 'T1', params: { name: '海邊背景', category: '背景' } }, { id: 'L1', storage_path: 'p/1.png', layer_index: 1, usage_id: 'U1', created_at: 'T1', params: {} }])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&pinned=eq\.false/, () => j(200, [])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path&id=eq\./, () => j(200, [{ id: SRC, storage_path: 'p/src.png' }])],
    // 子孫圖層：原圖 → L0、L1；L1 再拆 → S0、S1（第二層）
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cstorage_path%2Csource_id&source_id=in\./, (c) => {
      const ids = decodeURIComponent(c.url).match(/source_id=in\.\(([^)]*)\)/)![1].split(',').map((x) => x.replace(/"/g, ''));
      const tree: Record<string, any[]> = { [SRC]: [{ id: 'L0', storage_path: 'p/0.png', source_id: SRC }, { id: 'L1', storage_path: 'p/1.png', source_id: SRC }], L1: [{ id: 'S0', storage_path: 'p/s0.png', source_id: 'L1' }, { id: 'S1', storage_path: 'p/s1.png', source_id: 'L1' }] };
      return j(200, ids.flatMap((id) => tree[id] ?? []));
    }],
    // 哪些圖層已再次拆解（有子圖層）
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=source_id&source_id=in\./, () => j(200, [{ source_id: 'L1' }, { source_id: 'L1' }])],
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=/, () => j(200, [])],
    [/^PATCH http:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => j(200, [{ id: SRC }])],
    [/^DELETE http:\/\/sb\.test\/storage\/v1\/object\/image-studio/, () => j(200, [])],
    [/^DELETE http:\/\/sb\.test\/rest\/v1\/image_studio_images/, () => new Response(null, { status: 204 })],
  ]);
  let r = await call({ action: 'layers', sourceId: SRC }, asUser);
  let b = await r.json();
  assertEquals(b.layers.map((l: any) => [l.index, l.id, l.run, l.createdAt, l.name, l.category, l.hasChildren]), [[0, 'L0', 'U1', 'T1', '海邊背景', '背景', false], [1, 'L1', 'U1', 'T1', null, null, true]]);
  assertMatch(decodeURIComponent(calls.find((c) => c.url.includes('source_id=eq.'))!.url), new RegExp(`user_id=eq\\.${USER}`));
  calls = [];
  r = await call({ action: 'history' }, asUser);
  const list = calls.find((c) => c.method === 'GET' && c.url.includes('image_studio_images?select=') && c.url.includes('order=created_at'))!;
  assertMatch(decodeURIComponent(list.url), /kind=neq\.layer/);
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


Deno.test('layer_rename：手動重新命名自己的圖層（保留其他 params）；空白恢復預設；只能改自己的；名稱最多 30 字', async () => {
  let rows: any[] = [{ id: LAYER, params: { split: 'scene', layers: 'auto' } }];
  const patches: any[] = [];
  reset([
    ...authRoutes(),
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_images\?select=id%2Cparams&id=eq\./, () => j(200, rows)],
    [/^PATCH http:\/\/sb\.test\/rest\/v1\/image_studio_images/, (c) => { patches.push([decodeURIComponent(c.url), c.body]); return j(200, [{}]); }],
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
      else if (v === 'is.null') tests.push((r) => val(r) === null);
      else if (v === 'not.is.null') tests.push((r) => val(r) !== null);
      else if (v.startsWith('lt.')) tests.push((r) => String(val(r)) < v.slice(3));
      else if (v.startsWith('gte.')) tests.push((r) => String(val(r)) >= v.slice(4));
      else if (k === 'or') { // or=(pinned.eq.true,created_at.gte.2026-…)
        const parts = v.slice(1, -1).split(',').map((x) => { const [col, op, ...rest] = x.split('.'); return [col, op, rest.join('.')]; });
        tests.push((r) => parts.some(([col, op, x]) => (op === 'eq' ? String(r[col]) === x : op === 'gte' ? String(r[col]) >= x : false)));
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
    [/^(GET|HEAD) http:\/\/sb\.test\/rest\/v1\/image_studio_images/, async (c) => {
      const u = new URL(c.url);
      const list = rows.filter(filterOf(u)); // 查詢當下的資料
      if (ops.slowLookup && u.searchParams.has('sha256')) await new Promise((r) => setTimeout(r, 30)); // 模擬同時：所有請求都在任何一個存好之前查詢
      if (c.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': `*/${list.length}` } });
      return j(200, pick(u, list));
    }],
    [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_images/, (c) => {
      const items = (Array.isArray(c.body) ? c.body : [c.body]).map((r: any) => ({ id: `img-${++seq}`, pinned: false, created_at: new Date(Date.now() + seq).toISOString(), series_index: null, layer_index: null, sha256: null, ...r }));
      const keys = new Set(rows.map(keyOf).filter(Boolean));
      for (const r of items) { const k = keyOf(r); if (k && keys.has(k)) return j(409, { code: '23505', message: 'duplicate key value violates unique constraint "image_studio_images_usage_item_key"' }); if (k) keys.add(k); }
      rows.push(...items);
      return j(201, pick(new URL(c.url), items));
    }],
    [/^PATCH http:\/\/sb\.test\/rest\/v1\/image_studio_images/, (c) => { const u = new URL(c.url); const list = rows.filter(filterOf(u)); list.forEach((r) => Object.assign(r, c.body)); return j(200, pick(u, list)); }],
    [/^DELETE http:\/\/sb\.test\/rest\/v1\/image_studio_images/, (c) => {
      const u = new URL(c.url); const f = filterOf(u); const gone = rows.filter(f);
      for (const g of gone) rows.splice(rows.indexOf(g), 1);
      return u.searchParams.get('select') ? j(200, pick(u, gone)) : new Response(null, { status: 204 });
    }],
    [/^POST http:\/\/sb\.test\/rest\/v1\/rpc\/image_studio_orphans/, (c) => {
      const minAge = (c.body?.p_min_age_hours ?? 24) * 3600e3;
      const used = new Set(rows.map((r) => r.storage_path));
      return j(200, [...objects].filter(([p, o]) => !used.has(p) && Date.now() - o.created >= minAge).map(([name, o]) => ({ name, bytes: o.bytes.length, created_at: new Date(o.created).toISOString() })));
    }],
    [/^POST http:\/\/sb\.test\/storage\/v1\/object\/list\/image-studio/, (c) => {
      const pre = `${c.body.prefix}/`;
      return j(200, [...objects].filter(([p]) => p.startsWith(pre) && p.slice(pre.length).includes(c.body.search || '') && !p.slice(pre.length).includes('/')).map(([p, o]) => ({ name: p.slice(pre.length), metadata: { size: o.bytes.length } })));
    }],
    [/^POST http:\/\/sb\.test\/storage\/v1\/object\/sign\/image-studio/, (c) => j(200, (c.body.paths as string[]).map((p) => ({ path: p, signedURL: `/object/sign/image-studio/${p}?token=t`, error: null })))],
    [/^POST http:\/\/sb\.test\/storage\/v1\/object\/image-studio\//, async (c) => {
      const path = decodeURIComponent(c.url.split('/object/image-studio/')[1]);
      if (objects.has(path)) { ops.conflicts++; return j(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }); }
      const slot = { bytes: new Uint8Array(), created: Date.now() }; objects.set(path, slot); ops.uploads.push(path); // 先佔位（與真正的 Storage 一樣不可同時寫入同一路徑）
      slot.bytes = await bytesOf(c.body);
      return j(200, { Key: `image-studio/${path}`, size: sizeOf(c.body) });
    }],
    [/^GET http:\/\/sb\.test\/storage\/v1\/object\/(authenticated\/)?image-studio\//, (c) => {
      const o = objects.get(decodeURIComponent(c.url.split('image-studio/')[1].split('?')[0]));
      return o ? new Response(o.bytes as BodyInit, { headers: { 'Content-Type': 'image/png' } }) : j(404, { message: 'Object not found' });
    }],
    [/^DELETE http:\/\/sb\.test\/storage\/v1\/object\/image-studio/, (c) => { for (const p of c.body.prefixes) { if (objects.delete(p)) ops.removes.push(p); } return j(200, c.body.prefixes.map((name: string) => ({ name }))); }],
  ];
  return { rows, objects, ops, route };
}
const shaHex = async (b: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource)), (x) => x.toString(16).padStart(2, '0')).join('');
const IMG_A = new TextEncoder().encode('PNG-CONTENT-AAAA');
const IMG_B = new TextEncoder().encode('PNG-CONTENT-BBBB');
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
let usageSeq = 0;
// Nano Banana 3（同步）生成：每次一筆新的使用紀錄，回傳指定內容的圖
const geminiSaveRoutes = (fake: ReturnType<typeof fakeSupabase>, img: () => Uint8Array): typeof routes => [
  [/^GET http:\/\/sb\.test\/auth\/v1\/user/, () => j(200, { id: USER, aud: 'authenticated', role: 'authenticated', email: 'u@test' })],
  [/^POST http:\/\/sb\.test\/rest\/v1\/rpc\/has_perm/, () => j(200, true)],
  [/^POST http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(201, [{ id: `usage-${++usageSeq}` }])],
  [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [])],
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
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [{ id: 'usage-hf', user_id: USER, model: 'kling-image/v4.0/text-to-image/series', input: { prompt: 'p', series_amount: 3 }, mode: 'text' }])],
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
    [/^GET http:\/\/sb\.test\/rest\/v1\/image_studio_usage/, () => j(200, [{ id: 'usage-dup', user_id: USER, model: 'm', input: { prompt: 'p' }, mode: 'text' }])],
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
