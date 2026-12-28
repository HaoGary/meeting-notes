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
