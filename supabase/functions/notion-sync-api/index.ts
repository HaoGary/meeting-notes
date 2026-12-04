// Notion 文件同步：網址驗證與刪除任務（需要登入且有「Notion 文件同步」權限）
//
// POST { action: 'notion', url }                → { pageId, title, url }      驗證頁面存在且整合可讀取
// POST { action: 'folder', folderId }           → { folderId, name }          驗證是資料夾、可新增檔案（需先在選擇器點選過）
// POST { action: 'delete', taskId, trashDoc }   → { deleted, trashed }        trashDoc=true 時先把 Google 文件移到垃圾桶（可從垃圾桶還原）
//
// 部署時 verify_jwt = false（自行驗證登入）
import { ApiError, CORS, Google, Notion, errorResponse, json, userClient, userRpc } from '../_shared/notionSync.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: { message: '只接受 POST' } });
  try {
    const auth = req.headers.get('Authorization') || '';
    if (!auth) throw new ApiError(401, '請先登入', 'NOT_LOGGED_IN');
    const status = await userRpc(auth, 'ns_status');
    if (!status?.allowed) throw new ApiError(403, '沒有「Notion 文件同步」權限', 'FORBIDDEN');
    const { data } = await userClient(auth).auth.getUser(auth.replace(/^Bearer\s+/i, ''));
    const uid = data?.user?.id;
    if (!uid) throw new ApiError(401, '請先登入', 'NOT_LOGGED_IN');
    const body = await req.json().catch(() => ({}));

    if (body.action === 'notion') {
      const hex = String(body.url || '').replace(/-/g, '').match(/[0-9a-f]{32}/gi);
      if (!hex) throw new ApiError(422, '網址中找不到頁面 ID', 'VALIDATION');
      const id = hex[hex.length - 1].toLowerCase();
      const pageId = `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
      const p = await (await Notion.forUser(uid)).page(pageId);
      if (p.archived) throw new ApiError(410, '這個 Notion 頁面已被刪除或封存', 'NOTION_ARCHIVED');
      return json(200, { pageId: p.id, title: p.title, url: p.url });
    }
    if (body.action === 'folder') {
      if (!/^[A-Za-z0-9_-]{10,200}$/.test(String(body.folderId || ''))) throw new ApiError(422, '資料夾 ID 不正確', 'VALIDATION');
      try {
        return json(200, await (await Google.forUser(uid)).folder(body.folderId));
      } catch (e) {
        if (e instanceof ApiError && e.code === 'GOOGLE_NOT_FOUND') throw new ApiError(404, '無法存取這個資料夾：請按「選擇資料夾」，在 Google 選擇器中點選它（系統只能存取你選過的資料夾）', 'FOLDER_NOT_PICKED');
        throw e;
      }
    }
    if (body.action === 'delete') {
      const task = await userRpc(auth, 'ns_get', { p_id: body.taskId });
      let trashed = false;
      if (body.trashDoc && task.docId) {
        try { await (await Google.forUser(uid)).trash(task.docId); trashed = true; } catch (e) {
          if (!(e instanceof ApiError && e.code === 'GOOGLE_NOT_FOUND')) throw e; // 文件已不存在：直接刪除任務
        }
      }
      await userRpc(auth, 'ns_delete', { p_id: body.taskId });
      return json(200, { deleted: true, trashed });
    }
    throw new ApiError(400, '不支援的操作', 'BAD_REQUEST');
  } catch (e) { return errorResponse(e); }
});
