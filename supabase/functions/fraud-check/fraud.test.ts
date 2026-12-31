// deno-lint-ignore-file no-explicit-any require-await
// 智慧防詐查詢：號碼格式、規則計分、搜尋與 AI 分類、完整流程（以假的 fetch 模擬 Supabase、Tavily、Gemini，不連線外部服務）
// 執行：deno test -A --node-modules-dir=none supabase/functions/fraud-check/fraud.test.ts
const show = (v: unknown) => JSON.stringify(v);
function assertEquals(a: unknown, b: unknown, msg = '') { if (show(a) !== show(b)) throw new Error(`${msg}\n  actual:   ${show(a)}\n  expected: ${show(b)}`); }
function assert(c: unknown, msg = 'assertion failed') { if (!c) throw new Error(msg); }

Deno.env.set('SUPABASE_URL', 'https://sb.test');
Deno.env.set('SUPABASE_SECRET_KEYS', JSON.stringify({ default: 'sb_secret_test_0123456789abcdefghijklmnop' }));
Deno.env.set('TAVILY_API_KEY', 'tvly-test');
Deno.env.set('GEMINI_API_KEY', 'gemini-test');

const { normalizePhone } = await import('./lib/phone.ts');
const { score, dedupe, keywordFraud } = await import('./lib/rules.ts');
const { toEvidence, maskPii, buildQuery } = await import('./lib/search.ts');

// ── 號碼格式與國碼轉換 ──
Deno.test('號碼：台灣手機各種寫法都統一成 E.164', () => {
  for (const s of ['0912345678', '0912-345-678', '0912 345 678', '+886912345678', '+886 912 345 678', '886912345678', '002886912345678', '(0912)345678']) {
    assertEquals(normalizePhone(s)?.e164, '+886912345678', s);
  }
  assertEquals(normalizePhone('0912345678')?.typeLabel, '手機');
});
Deno.test('號碼：市話、免付費、國際號碼', () => {
  assertEquals([normalizePhone('02-2345-6789')?.e164, normalizePhone('02-2345-6789')?.typeLabel], ['+886223456789', '市話']);
  assertEquals(normalizePhone('0800-000-123')?.typeLabel, '免付費電話');
  assertEquals([normalizePhone('+1 213 373 4253')?.e164, normalizePhone('+1 213 373 4253')?.country], ['+12133734253', 'US']);
  assertEquals(normalizePhone('+44 20 7946 0958')?.country, 'GB');
});
Deno.test('號碼：無效或含其他字元一律拒絕', () => {
  for (const s of ['', '123', '09123', 'abc0912345678', '0912345678; drop table', '<script>', '+886 0912 345 678 999 999 999 999 999 99']) assertEquals(normalizePhone(s), null, s);
});
Deno.test('號碼：搜尋寫法最多 4 種且都含完整號碼', () => {
  const p = normalizePhone('0912345678')!;
  assert(p.variants.includes('0912345678') && p.variants.includes('+886912345678'), show(p.variants));
  assert(buildQuery(p.variants).startsWith('"0912345678"'));
});

// ── 規則計分 ──
const ev = (domain: string, extra: Record<string, unknown> = {}) => ({ url: `https://${domain}/x`, domain, title: 't', date: '2026-12-01', category: domain.endsWith('gov.tw') ? 'official' : 'third_party', fraud: true, type: 'investment', reason: 'r', ...extra }) as any;
const R0 = { approved: 0, disputes: 0, pending: 0, categories: [] };
const NOW = Date.parse('2026-12-31T00:00:00Z');
Deno.test('計分：查無資料 → 資料不足、沒有分數（不顯示安全）', () => {
  const r = score([], R0, NOW);
  assertEquals([r.level, r.score], ['insufficient', null]);
  assertEquals(score([ev('a.com', { fraud: false })], R0, NOW).level, 'insufficient');
});
Deno.test('計分：官方紀錄 → 高風險；第三方 1 個網站 → 低風險訊號；3 個網站 → 中風險', () => {
  assertEquals(score([ev('165.npa.gov.tw'), ev('a.com')], R0, NOW).level, 'high');
  assertEquals(score([ev('a.com')], R0, NOW).level, 'low');
  assertEquals(score([ev('a.com'), ev('b.com'), ev('c.com')], R0, NOW).level, 'medium');
});
Deno.test('計分：同網域只算一次（重複來源不影響分數）', () => {
  assertEquals(score([ev('a.com'), ev('a.com'), ev('a.com')], R0, NOW).score, 20);
  assertEquals(dedupe([ev('a.com', { fraud: false }), ev('a.com')])[0].fraud, true);
});
Deno.test('計分：超過 1 年的資料權重減半並標示', () => {
  const r = score([ev('a.com', { date: '2024-01-01' })], R0, NOW);
  assertEquals([r.score, r.evidence[0].stale], [10, true]);
});
Deno.test('計分：通報只算審核通過；申訴通過扣分；上限保護', () => {
  assertEquals(score([], { ...R0, approved: 2 }, NOW).score, 20);
  assertEquals(score([], { ...R0, approved: 10 }, NOW).score, 40); // 大量通報最多 40 分（防止灌票）
  assertEquals(score([], { ...R0, pending: 50 }, NOW).level, 'insufficient'); // 審核中不計分
  assertEquals(score([ev('a.com'), ev('b.com')], { ...R0, disputes: 1 }, NOW).score, 25);
});

// ── 證據轉換與個資遮蔽 ──
const hits = [
  { id: 'R1', url: 'https://165.npa.gov.tw/a', domain: '165.npa.gov.tw', title: '詐騙電話 0912345678', content: '民眾通報 0912345678 假冒檢警', date: '2026-12-20' },
  { id: 'R2', url: 'https://list.example.com/b', domain: 'list.example.com', title: '號碼清單', content: '0912345679 0912345678 0912345677', date: null },
];
Deno.test('證據：AI 判斷不是在談這個號碼的結果不列入；原因遮蔽個資', () => {
  const out = toEvidence(hits, ['0912345678'], { items: [
    { id: 'R1', about_number: true, fraud: true, type: 'impersonation', reason: '假冒檢警，聯絡 王小明 0988123456' },
    { id: 'R2', about_number: false, fraud: false, type: 'other', reason: '清單' },
  ] });
  assertEquals(out.length, 1);
  assertEquals([out[0].category, out[0].type], ['official', 'impersonation']);
  assert(!out[0].reason!.includes('0988123456'), out[0].reason!);
});
Deno.test('證據：沒有 AI 時只採用同時含號碼與涉詐字詞的結果', () => {
  const out = toEvidence(hits, ['0912345678'], null);
  assertEquals(out.map((e) => e.domain), ['165.npa.gov.tw']);
  assertEquals(keywordFraud('0912-345-678 詐騙', ['0912345678']), true);
  assertEquals(maskPii('A123456789 a@b.com', 50), '＊＊＊ ＊＊＊');
});

// ── 完整流程（假的 Supabase、Tavily、Gemini）──
type Call = { url: string; method: string; body: any };
let calls: Call[] = []; let routes: [RegExp, (c: Call) => Response | Promise<Response>][] = [];
const j = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = (async (input: any, init: RequestInit = {}) => {
  const url = String(input instanceof Request ? input.url : input);
  const method = (init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  let body: any = init.body ?? null; if (typeof body === 'string') { try { body = JSON.parse(body); } catch { /* */ } }
  const c = { url, method, body }; calls.push(c);
  for (const [re, fn] of routes) if (re.test(`${method} ${url}`)) return fn(c);
  return j(500, { message: `unmocked ${method} ${url}` });
}) as typeof fetch;
const USER = '0000000a-0000-4000-8000-00000000000a';
let lookupRow: any = null; let reportRows: any[] = [];
const gemini = (items: any[]) => j(200, { steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ items, summary: '有 1 個官方來源提到此號碼涉及假冒檢警。', advice: '請勿回撥。' }) }] }], usage: { total_input_tokens: 1000, total_output_tokens: 200 } });
const base = (): typeof routes => [
  [/GET https:\/\/sb\.test\/auth\/v1\/user/, () => j(200, { id: USER, aud: 'authenticated' })],
  [/GET https:\/\/sb\.test\/rest\/v1\/profiles/, () => j(200, [{ role_id: 'admin', active: true, must_change_password: false }])],
  [/GET https:\/\/sb\.test\/rest\/v1\/role_permissions/, () => j(200, [{ permission_key: 'tools.fraud_check' }])],
  [/GET https:\/\/sb\.test\/rest\/v1\/fraud_lookups/, () => j(200, lookupRow ? [lookupRow] : [])],
  [/POST https:\/\/sb\.test\/rest\/v1\/fraud_lookups/, (c) => { lookupRow = Array.isArray(c.body) ? c.body[0] : c.body; return j(201, null); }],
  [/GET https:\/\/sb\.test\/rest\/v1\/fraud_reports/, () => j(200, reportRows)],
  [/PATCH https:\/\/sb\.test\/rest\/v1\/fraud_query_log/, () => j(204, null)],
  [/GET https:\/\/sb\.test\/rest\/v1\/cost_services/, () => j(200, [{ unit_price: 0.008 }])],
  [/GET https:\/\/sb\.test\/rest\/v1\/app_settings/, () => j(200, [])],
  [/\/rpc\/fraud_reserve/, () => j(200, { ok: true, id: 'log-1' })],
  [/\/rpc\/wallet_hold/, () => j(200, { ok: true, amount: 0.33, balance: 99 })],
  [/\/rpc\/wallet_settle/, () => j(200, { ok: true, charged: 0.3, balance: 99.7 })],
  [/\/rpc\/wallet_release/, () => j(200, { ok: true })],
  [/api\.tavily\.com\/search/, () => j(200, { results: hits.map((h) => ({ url: h.url, title: h.title, content: h.content, published_date: h.date })) })],
  [/generativelanguage\.googleapis\.com/, () => gemini([{ id: 'R1', about_number: true, fraud: true, type: 'impersonation', reason: '民眾通報假冒檢警' }, { id: 'R2', about_number: false, fraud: false, type: 'other', reason: '號碼清單' }])],
];
let handler: (req: Request) => Promise<Response>;
const realServe = Deno.serve; (Deno as any).serve = (h: any) => { handler = h; return { finished: Promise.resolve() }; };
await import('./index.ts'); (Deno as any).serve = realServe;
const send = (number: unknown) => handler(new Request('http://fn.test/functions/v1/fraud-check', { method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify({ number }) }));
const rpc = (n: string) => calls.filter((c) => c.url.includes(`/rpc/${n}`));
const count = (re: RegExp) => calls.filter((c) => re.test(c.url)).length;
const reset = () => { calls = []; routes = base(); lookupRow = null; reportRows = []; };

Deno.test('流程：第一次查詢 → Tavily＋AI → 官方證據高風險，扣點並寫入快取；第二次命中快取不再呼叫外部服務、不扣點', async () => {
  reset();
  const r1 = await send('0912-345-678'); const b1 = await r1.json();
  assertEquals(r1.status, 200, show(b1));
  assertEquals([b1.number.e164, b1.level, b1.cached, b1.evidence.length, b1.conclusion.ai], ['+886912345678', 'high', false, 1, true]);
  assertEquals(b1.wallet, { charged: 0.3, balance: 99.7 });
  assertEquals(rpc('wallet_hold')[0].body.p_tool, 'fraud');
  assert(lookupRow && lookupRow.evidence.length === 1 && !JSON.stringify(lookupRow).includes('假冒檢警 0912'), '快取只存必要欄位');
  lookupRow.expires_at = new Date(Date.now() + 864e5).toISOString();
  calls = [];
  const b2 = await (await send('+886912345678')).json();
  assertEquals([b2.cached, b2.level, b2.wallet], [true, 'high', null]);
  assertEquals([count(/api\.tavily\.com/), count(/generativelanguage/), rpc('wallet_hold').length], [0, 0, 0]);
});
Deno.test('流程：查無資料 → 資料不足、不呼叫 AI、只扣搜尋費用', async () => {
  reset(); routes = [[/api\.tavily\.com\/search/, () => j(200, { results: [] })], ...base()];
  const b = await (await send('0987654321')).json();
  assertEquals([b.level, b.score, count(/generativelanguage/)], ['insufficient', null, 0]);
  assert(b.conclusion.summary.includes('不代表號碼安全'), b.conclusion.summary);
});
Deno.test('流程：Tavily 逾時或異常 → 退回點數、不寫快取、只依通報回覆並說明', async () => {
  reset(); routes = [[/api\.tavily\.com\/search/, () => { throw new DOMException('timeout', 'TimeoutError'); }], ...base()];
  reportRows = [{ kind: 'report', category: 'loan', status: 'approved', reporter: 'u1' }, { kind: 'report', category: 'loan', status: 'approved', reporter: 'u1' }, { kind: 'report', category: null, status: 'pending', reporter: 'u2' }];
  const b = await (await send('0912345678')).json();
  assertEquals([b.level, b.score, b.reports.approved, b.reports.pending], ['low', 10, 1, 1]); // 同一人兩筆只算一次
  assert(b.searchError.includes('逾時') && b.searchError.includes('未扣點'), b.searchError);
  assertEquals([rpc('wallet_release').length, lookupRow], [1, null]);
});
Deno.test('流程：AI 失敗 → 改用保守關鍵字規則，仍有結果', async () => {
  reset(); routes = [[/generativelanguage/, () => j(500, {})], ...base()];
  const b = await (await send('0912345678')).json();
  assertEquals([b.level, b.conclusion.ai, b.evidence[0].type], ['high', false, null]);
});
Deno.test('流程：無效號碼不呼叫外部服務、不計次；點數不足回 402；限流回 429；沒有權限回 403', async () => {
  reset();
  const bad = await send('12345');
  assertEquals([bad.status, (await bad.json()).error.code, rpc('fraud_reserve').length, count(/api\.tavily\.com/)], [422, 'BAD_NUMBER', 0, 0]);
  reset(); routes = [[/\/rpc\/wallet_hold/, () => j(200, { ok: false, balance: 0.1, need: 0.33 })], ...base()];
  const poor = await send('0912345678'); const pb = await poor.json();
  assertEquals([poor.status, pb.error.code, count(/api\.tavily\.com/)], [402, 'INSUFFICIENT_BALANCE', 0]);
  reset(); routes = [[/\/rpc\/fraud_reserve/, () => j(200, { ok: false, code: 'RATE_MINUTE', message: '查詢太頻繁，請 1 分鐘後再試' })], ...base()];
  assertEquals((await send('0912345678')).status, 429);
  reset(); routes = [[/role_permissions/, () => j(200, [])], ...base()];
  assertEquals((await send('0912345678')).status, 403);
});
Deno.test('流程：資料庫尚未執行 SQL → 503 並提示檔名', async () => {
  reset(); routes = [[/\/rpc\/fraud_reserve/, () => j(404, { code: 'PGRST202', message: 'not found' })], ...base()];
  const r = await send('0912345678'); const b = await r.json();
  assertEquals([r.status, b.error.code], [503, 'DB_NOT_MIGRATED']);
  assert(b.error.message.includes('20270112090000_fraud_check.sql'));
});
