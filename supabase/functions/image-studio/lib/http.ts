// 共用：CORS、錯誤類別、JSON 回應
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = 'ERROR') { super(message); }
}

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// 錯誤訊息附上對方回傳的說明（最多 200 字，不含任何標頭或金鑰）
export const withDetail = (msg: string, detail: string) => `${msg}${detail ? `：${detail}` : ''}`;

// 讀取回應內容，超過 max 位元組就停止下載並回傳 null（先看 Content-Length，沒有時邊讀邊算），避免外部網址回傳超大檔案佔滿記憶體
export async function readLimited(res: Response, max: number): Promise<Uint8Array | null> {
  const len = Number(res.headers.get('content-length'));
  if (Number.isFinite(len) && len > max) { await res.body?.cancel().catch(() => {}); return null; }
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader(); const parts: Uint8Array[] = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(size); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
