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
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (h: any) => { handler = h; return { finished: Promise.resolve() }; };
await import('./index.ts');
// deno-lint-ignore no-explicit-any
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
