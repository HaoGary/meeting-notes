// deno test --allow-env --allow-net=none supabase/functions/_shared/notionSync.test.ts
// 以假的 fetch 模擬 Supabase RPC、Notion API、Google API，驗證同步流程（不會連到外部服務）
import { ok as assert, strictEqual as assertEquals } from 'node:assert';

Deno.env.set('SUPABASE_URL', 'https://test.supabase.co');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'svc'); Deno.env.set('SUPABASE_ANON_KEY', 'anon');
Deno.env.set('GOOGLE_CLIENT_ID', 'gid'); Deno.env.set('GOOGLE_CLIENT_SECRET', 'gsecret');

type Call = { method: string; url: string; body: any };
let calls: Call[] = [];
let state: any;
const PAGE = '1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f';
const reset = (over: any = {}) => {
  calls = [];
  state = { edited: '2026-12-04T01:00:00.000Z', text: '第一版', notionStatus: 200, googleStatus: 200, docExists: true, ...over };
};
const res = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

globalThis.fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = init.method || 'GET';
  let body: any = init.body;
  try { body = typeof body === 'string' ? JSON.parse(body) : body; } catch { /* multipart */ }
  calls.push({ method, url, body });
  if (url.includes('/rest/v1/rpc/ns_credentials')) {
    return res(200, body.p_provider === 'notion' ? { token: { access_token: 'n' }, status: 'ok' } : { token: { refresh_token: 'r' }, status: 'ok' });
  }
  if (url.includes('/rest/v1/rpc/')) return res(200, true);
  if (url.startsWith('https://api.notion.com/v1/pages/')) {
    if (state.notionStatus !== 200) return res(state.notionStatus, { code: 'object_not_found' });
    return res(200, { id: PAGE, url: 'https://notion.so/x', last_edited_time: state.edited, properties: { title: { type: 'title', title: [{ plain_text: '週報' }] } } });
  }
  if (url.startsWith('https://api.notion.com/v1/blocks/')) {
    return res(200, { results: [
      { id: 'b1', type: 'heading_1', has_children: false, heading_1: { rich_text: [{ plain_text: '標題' }] } },
      { id: 'b2', type: 'paragraph', has_children: false, paragraph: { rich_text: [{ plain_text: state.text }] } },
      { id: 'b3', type: 'image', has_children: false, image: { type: 'file', file: { url: 'https://s3.example/img.png?sig=' + Math.random() } } },
    ], has_more: false });
  }
  if (url.startsWith('https://s3.example/redirect')) return new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/latest/meta-data' } });
  if (url.startsWith('https://s3.example/')) return new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { 'content-type': 'image/png' } });
  if (url === 'https://oauth2.googleapis.com/token') return res(200, { access_token: 'ga', expires_in: 3600 });
  if (url.startsWith('https://www.googleapis.com/drive/v3/files?')) return res(200, { files: state.taskDoc ? [{ id: state.taskDoc }] : [] });
  if (url.startsWith('https://www.googleapis.com/drive/v3/files/')) return state.docExists ? res(200, { id: 'x', trashed: false }) : res(404, { error: { message: 'nf' } });
  if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files')) {
    if (state.googleStatus !== 200) return res(state.googleStatus, { error: { message: 'busy', errors: [{ reason: 'backendError' }] } });
    return res(200, { id: method === 'POST' ? 'NewDocId1234567890' : url.split('/files/')[1].split('?')[0] });
  }
  if (url.startsWith('https://docs.googleapis.com/')) return res(200, { documentId: 'x' });
  return res(500, { error: 'unexpected ' + url });
};

const { runClaimed, isAllowedReturnUrl, isPublicImageUrl } = await import('./notionSync.ts');
const job = (over: any = {}) => ({ runId: 1, lockToken: 'L', taskId: 'T', ownerId: 'U', name: '週報', notionPageId: PAGE, folderId: 'FolderId12345', docId: null, syncedName: null, contentHash: null, notionEditedAt: null, ...over });
const finished = () => calls.filter((c) => c.url.includes('/rpc/ns_finish')).map((c) => c.body.p).at(-1);
const has = (part: string, method?: string) => calls.some((c) => c.url.includes(part) && (!method || c.method === method));

Deno.test('首次同步：在資料夾建立 Google 文件，圖片內嵌', async () => {
  reset();
  const r = await runClaimed(job());
  assertEquals(r.result, 'created');
  const up = calls.find((c) => c.url.includes('/upload/drive/v3/files') && c.method === 'POST')!;
  assert(String(up.body).includes('"parents":["FolderId12345"]'));
  assert(String(up.body).includes('application/vnd.google-apps.document'));
  assert(String(up.body).includes('data:image/png;base64,'));
  const f = finished();
  assertEquals(f.docId, 'NewDocId1234567890'); assertEquals(f.blocks, 3); assertEquals(f.images, 1); assert(f.contentHash);
});

Deno.test('Notion 沒有編輯：不讀內容、不更新文件', async () => {
  reset();
  const r = await runClaimed(job({ docId: 'ExistingDoc1234', syncedName: '週報', notionEditedAt: '2026-12-04T01:00:00.000Z', contentHash: 'h' }));
  assertEquals(r.result, 'skipped');
  assert(!has('/blocks/')); assert(!has('/upload/'));
});

Deno.test('編輯時間變了但內容相同（只有圖片簽章網址不同）：略過', async () => {
  reset();
  await runClaimed(job());
  const hash = finished().contentHash;
  reset({ edited: '2026-12-04T02:00:00.000Z' });
  const r = await runClaimed(job({ docId: 'ExistingDoc1234', syncedName: '週報', notionEditedAt: '2026-12-04T01:00:00.000Z', contentHash: hash }));
  assertEquals(r.result, 'skipped'); assert(!has('/upload/'));
});

Deno.test('內容變更：覆寫同一份文件（PATCH，文件 ID 不變）', async () => {
  reset();
  await runClaimed(job());
  const hash = finished().contentHash;
  reset({ edited: '2026-12-04T03:00:00.000Z', text: '第二版' });
  const r = await runClaimed(job({ docId: 'ExistingDoc1234', syncedName: '週報', notionEditedAt: '2026-12-04T01:00:00.000Z', contentHash: hash }));
  assertEquals(r.result, 'updated');
  assert(has('/upload/drive/v3/files/ExistingDoc1234', 'PATCH')); assert(!has('/upload/drive/v3/files?', 'POST'));
  assertEquals(finished().docId, 'ExistingDoc1234');
});

Deno.test('改了任務名稱：內容沒變也更新文件名稱', async () => {
  reset();
  const r = await runClaimed(job({ docId: 'ExistingDoc1234', syncedName: '舊名稱', notionEditedAt: '2026-12-04T01:00:00.000Z', contentHash: 'h' }));
  assertEquals(r.result, 'updated');
  assert(String(calls.find((c) => c.method === 'PATCH')!.body).includes('"name":"週報"'));
});

Deno.test('文件被刪除：重新建立並註明網址變更', async () => {
  reset({ docExists: false });
  const r = await runClaimed(job({ docId: 'DeletedDoc12345', syncedName: '週報', notionEditedAt: '2026-12-04T01:00:00.000Z', contentHash: 'h' }));
  assertEquals(r.result, 'created'); assert(String(finished().message).includes('重新建立'));
});

Deno.test('Notion 找不到頁面：失敗且不自動重試', async () => {
  reset({ notionStatus: 404 });
  const r = await runClaimed(job());
  assertEquals(r.result, 'failed');
  const f = finished(); assertEquals(f.errorCode, 'NOTION_NOT_FOUND'); assertEquals(f.retryable, false);
});

Deno.test('Google 暫時錯誤：失敗並標記可重試', async () => {
  reset({ googleStatus: 503 });
  const r = await runClaimed(job());
  assertEquals(r.result, 'failed');
  const f = finished(); assertEquals(f.errorCode, 'GOOGLE_BUSY'); assertEquals(f.retryable, true);
});

Deno.test('上次寫入後被中斷（文件已建立但沒記錄）：找回同一份文件更新，不重複建立', async () => {
  reset({ taskDoc: 'OrphanDoc123456' });
  const r = await runClaimed(job());
  assertEquals(r.result, 'created');
  const list = calls.find((c) => c.url.startsWith('https://www.googleapis.com/drive/v3/files?'))!;
  assert(decodeURIComponent(list.url).includes("value='T'"));
  assert(!has('/upload/drive/v3/files?', 'POST'));
  assert(has('/upload/drive/v3/files/OrphanDoc123456', 'PATCH'));
  const f = finished();
  assertEquals(f.docId, 'OrphanDoc123456'); assert(String(f.message).includes('沿用'));
});

Deno.test('新建文件帶 nsTaskId，之後可以找回', async () => {
  reset();
  await runClaimed(job());
  const up = calls.find((c) => c.url.includes('/upload/drive/v3/files') && c.method === 'POST')!;
  assert(String(up.body).includes('"appProperties":{"nsTaskId":"T"}'));
});

Deno.test('授權返回網址只允許系統網址', () => {
  assert(isAllowedReturnUrl('https://haogary.github.io/meeting-notes/', ''));
  assert(isAllowedReturnUrl('http://localhost:5173/', ''));
  assert(!isAllowedReturnUrl('https://evil.example/', ''));
  assert(!isAllowedReturnUrl('https://haogary.github.io.evil.example/', ''));
  assert(!isAllowedReturnUrl('http://haogary.github.io/', ''));
  assert(!isAllowedReturnUrl('javascript:alert(1)', ''));
  assert(isAllowedReturnUrl('https://notes.example.com/app/', 'https://notes.example.com/, https://x.example'));
});

Deno.test('圖片下載只允許公開 https 網址', () => {
  assert(isPublicImageUrl('https://prod-files-secure.s3.us-west-2.amazonaws.com/a.png?x=1'));
  for (const u of ['http://example.com/a.png', 'https://localhost/a.png', 'https://10.0.0.5/a.png', 'https://169.254.169.254/latest',
    'https://192.168.1.1/a.png', 'https://[::1]/a.png', 'https://metadata.google.internal/x', 'https://db.local/a.png']) assert(!isPublicImageUrl(u), u);
});

Deno.test('圖片轉址到內部位址：不下載，改放連結', async () => {
  reset();
  const orig = globalThis.fetch;
  globalThis.fetch = async (input: any, init: any = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://api.notion.com/v1/blocks/')) {
      calls.push({ method: 'GET', url, body: null });
      return res(200, { results: [{ id: 'b9', type: 'image', has_children: false, image: { type: 'external', external: { url: 'https://s3.example/redirect.png' } } }], has_more: false });
    }
    return orig(input, init);
  };
  try {
    await runClaimed(job());
    assert(!calls.some((c) => c.url.startsWith('https://169.254.169.254')));
    const up = calls.find((c) => c.url.includes('/upload/drive/v3/files') && c.method === 'POST')!;
    assert(!String(up.body).includes('data:image')); assert(String(up.body).includes('https://s3.example/redirect.png'));
  } finally { globalThis.fetch = orig; }
});
