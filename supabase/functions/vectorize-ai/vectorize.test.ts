// deno-lint-ignore-file no-explicit-any
// vectorize-ai：AI 點數預扣、結算、退回（不連線外部服務：以假的 fetch 模擬 Supabase、Recraft）
// 執行：deno test -A supabase/functions/vectorize-ai/vectorize.test.ts
const show = (v: unknown) => JSON.stringify(v);
function assertEquals(a: unknown, b: unknown, msg = '') { if (show(a) !== show(b)) throw new Error(`${msg}\n  actual:   ${show(a)}\n  expected: ${show(b)}`); }
function assertMatch(s: string, re: RegExp) { if (!re.test(s)) throw new Error(`${show(s)} does not match ${re}`); }

const SB = 'https://sb.test';
Deno.env.set('SUPABASE_URL', SB);
Deno.env.set('SUPABASE_SECRET_KEYS', JSON.stringify({ default: 'sb_secret_test_0123456789abcdef' }));
Deno.env.set('SUPABASE_PUBLISHABLE_KEYS', JSON.stringify({ default: 'sb_publishable_test' }));
Deno.env.set('RECRAFT_API_TOKEN', 'recraft-test');
const USER = '0000000a-0000-4000-8000-00000000000a';

type Call = { url: string; method: string; body: any };
let calls: Call[] = [];
let routes: [RegExp, (c: Call) => Response][] = [];
const j = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = (async (input: Request | URL | string, init: RequestInit = {}) => {
  const url = String(input instanceof Request ? input.url : input);
  const method = (init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  let body: any = init.body ?? null;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { /* 非 JSON */ } }
  const c = { url, method, body }; calls.push(c);
  for (const [re, fn] of routes) if (re.test(`${method} ${url}`)) return fn(c);
  return j(500, { error: `unmocked ${method} ${url}` });
}) as typeof fetch;

const SVG = btoa('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
const base = (): typeof routes => [
  [/^GET https:\/\/sb\.test\/auth\/v1\/user/, () => j(200, { id: USER, aud: 'authenticated', role: 'authenticated' })],
  [/\/rpc\/ai_vectorize_reserve/, () => j(200, { id: 'vec-1', limit: 10, used: 1, remaining: 9 })],
  [/\/rpc\/ai_vectorize_finish/, () => j(200, null)],
  [/^GET https:\/\/sb\.test\/rest\/v1\/cost_services/, () => j(200, [{ unit_price: 0.01 }])],
  [/\/rpc\/wallet_hold/, () => j(200, { ok: true, id: 'h', amount: 0.36, balance: 99.64 })],
  [/\/rpc\/wallet_settle/, () => j(200, { ok: true, charged: 0.36, balance: 99.64 })],
  [/\/rpc\/wallet_release/, () => j(200, { ok: true, balance: 100 })],
  [/recraft\.ai\/v1\/images\/vectorize/, () => j(200, { image: { b64_json: SVG }, credits: 10 })],
];
let handler: (req: Request) => Promise<Response>;
const realServe = Deno.serve;
(Deno as any).serve = (h: any) => { handler = h; return { finished: Promise.resolve() }; };
await import('./index.ts');
(Deno as any).serve = realServe;
const send = () => {
  const fd = new FormData();
  fd.append('file', new File([new Uint8Array([137, 80, 78, 71])], 'a.png', { type: 'image/png' }));
  fd.append('width', '512'); fd.append('height', '512');
  return handler(new Request('http://fn.test/functions/v1/vectorize-ai', { method: 'POST', headers: { Authorization: 'Bearer user-token' }, body: fd }));
};
const rpc = (name: string) => calls.filter((c) => c.url.includes(`/rpc/${name}`)).map((c) => c.body);
const recraftCalls = () => calls.filter((c) => c.url.includes('recraft.ai')).length;

Deno.test('成功：依 Recraft 單價預扣，依回傳扣點（10 units = US$0.01）結算，回傳扣款與餘額', async () => {
  calls = []; routes = base();
  const r = await send(); const b = await r.json();
  assertEquals(r.status, 200);
  assertEquals(rpc('wallet_hold').map((x) => [x.p_user, x.p_tool, x.p_ref, x.p_usd]), [[USER, 'vectorize', 'vec-1', 0.01]]);
  assertEquals(rpc('wallet_settle').map((x) => [x.p_tool, x.p_ref, x.p_usd]), [['vectorize', 'vec-1', 0.01]]);
  assertEquals(b.wallet, { charged: 0.36, balance: 99.64 });
});

Deno.test('點數不足：402，不呼叫 Recraft，使用紀錄記為失敗', async () => {
  calls = []; routes = [[/\/rpc\/wallet_hold/, () => j(200, { ok: false, code: 'INSUFFICIENT', balance: 0.1, need: 0.36 })], ...base()];
  const r = await send(); const b = await r.json();
  assertEquals([r.status, b.error.code], [402, 'INSUFFICIENT_BALANCE']);
  assertMatch(b.error.message, /AI 點數不足（餘額 NT\$0\.10，這次需要 NT\$0\.36）/);
  assertEquals(recraftCalls(), 0);
  assertEquals(rpc('ai_vectorize_finish').map((x) => x.p_status), ['failed']);
});

Deno.test('Recraft 失敗：全額退回，不結算', async () => {
  calls = []; routes = [[/recraft\.ai\/v1\/images\/vectorize/, () => j(500, { error: 'x' })], ...base()];
  const r = await send();
  assertEquals(r.status, 502);
  assertEquals(rpc('wallet_release').map((x) => [x.p_tool, x.p_ref]), [['vectorize', 'vec-1']]);
  assertEquals(rpc('wallet_settle').length, 0);
});
