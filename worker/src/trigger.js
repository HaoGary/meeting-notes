// 喚醒服務（Cloud Run Service，與 Worker 同一個映像檔）：
// 組織政策禁止建立服務帳號金鑰時使用。Supabase Edge Function 以共用密鑰呼叫 POST /run，
// 這個服務用自己的執行身分（ca-dispatcher，不需要金鑰）向 Cloud Run 啟動 ca-worker Job。
// 環境變數：TRIGGER_SECRET（Secret Manager）、GCP_PROJECT_ID、GCP_REGION、CA_JOB_NAME、PORT（Cloud Run 自動提供）
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';

const env = process.env;
const SECRET = env.TRIGGER_SECRET || '';
let lastRun = 0;

const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
const secretOk = (given) => {
  const a = Buffer.from(String(given || '')); const b = Buffer.from(SECRET);
  return SECRET.length >= 32 && a.length === b.length && timingSafeEqual(a, b);
};

// 執行身分的 access token（Cloud Run 內建 metadata server，不需要金鑰）
async function accessToken() {
  const r = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', { headers: { 'Metadata-Flavor': 'Google' } });
  if (!r.ok) throw new Error(`無法取得執行身分 token（${r.status}）`);
  return (await r.json()).access_token;
}

async function runJob() {
  const url = `https://run.googleapis.com/v2/projects/${env.GCP_PROJECT_ID}/locations/${env.GCP_REGION}/jobs/${env.CA_JOB_NAME || 'ca-worker'}:run`;
  const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' }, body: '{}' });
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`Cloud Run HTTP ${r.status}: ${text.slice(0, 300)}`), { status: r.status });
  let op = {}; try { op = JSON.parse(text); } catch { /* 非 JSON */ }
  return op?.metadata?.name || op?.name || null;
}

http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/healthz') return send(res, 200, { ok: true });
  if (req.method !== 'POST' || req.url !== '/run') return send(res, 404, { error: 'not found' });
  if (!secretOk(req.headers['x-trigger-secret'])) return send(res, 401, { error: 'unauthorized' });
  if (Date.now() - lastRun < 30_000) return send(res, 200, { started: false, reason: 'recently_started' });
  try {
    lastRun = Date.now();
    const execution = await runJob();
    console.log('[trigger] 已啟動', execution);
    return send(res, 200, { started: true, execution });
  } catch (e) {
    lastRun = 0;
    console.error('[trigger] 失敗', e.message);
    return send(res, 502, { error: e.message });
  }
}).listen(Number(env.PORT) || 8080, () => console.log('[trigger] listening'));
