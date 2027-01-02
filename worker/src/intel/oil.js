// 市場數據「匯率與原物料」：原油現貨價（美國能源資訊署 EIA，經聖路易聯準銀行 FRED 提供 CSV，不需金鑰）
// EIA 為美國政府資料（公有領域）；FinMind 暫停期間取代 FinMind CrudeOilPrices
//   布蘭特 DCOILBRENTEU、西德州 DCOILWTICO，單位美元／桶，每個營業日一筆（EIA 約延遲數個工作天）
//   CSV：表頭「observation_date,<代碼>」（舊版為 DATE），缺值為「.」或空白 → 略過，不補值
export const FRED_HOST = 'fred.stlouisfed.org';
export const OIL_SERIES = { Brent: 'DCOILBRENTEU', WTI: 'DCOILWTICO' };
export const OIL_SOURCE = '美國能源資訊署 EIA（經 FRED）';
export const fredCsvUrl = (id, from) => `https://${FRED_HOST}/graph/fredgraph.csv?id=${id}${from ? `&cosd=${from}` : ''}`;
const snippet = (t) => String(t || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

export function parseFredCsv(text, name, from) {
  const raw = String(text || '').replace(/^\uFEFF/, '').trim();
  if (raw.startsWith('<')) throw new Error(`FRED 回傳網頁而非 CSV：${snippet(raw)}`);
  const lines = raw.split(/\r?\n/);
  const head = (lines[0] || '').split(',').map((x) => x.trim().toUpperCase());
  if (!/^(OBSERVATION_DATE|DATE)$/.test(head[0] || '') || head[1] !== OIL_SERIES[name]) throw new Error(`FRED CSV 表頭格式不符：${snippet(lines[0])}`);
  const out = [];
  for (const line of lines.slice(1)) {
    const [d, v] = line.split(',').map((x) => x.trim());
    const n = Number(v);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '') || !/^\d+(\.\d+)?$/.test(v || '') || !(n > 0) || (from && d < from)) continue;
    out.push({ key: `oil:${name}`, date: d, value: n, source: OIL_SOURCE, extra: { src: 'eia' } });
  }
  return out;
}

// 只連線 FRED 官方 HTTPS 網域；逾時 20 秒；連線中斷或 5xx 重試 1 次；不跟隨轉址
export async function fetchFred(url, { fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.hostname !== FRED_HOST) throw new Error('只允許連線 FRED 官方網站');
  for (let i = 0; ; i++) {
    let res = null;
    try { res = await fetchImpl(url, { headers: { Accept: 'text/csv' }, signal: AbortSignal.timeout(20_000), redirect: 'error' }); } catch { res = null; }
    if (res?.ok) return await res.text();
    if (i === 0 && (!res || res.status >= 500)) { await sleep(2000); continue; }
    throw new Error(res ? `FRED 回應 HTTP ${res.status}` : '無法連線 FRED');
  }
}

// 增量：從 EIA 來源最新日期的隔天開始；第一次回補 3 年（覆蓋同日期的 FinMind 舊資料）
export async function syncOil({ db, deps, today }) {
  const detail = {}; const errors = []; let rows = 0;
  // 兩種原油同時抓（互不相依）
  await Promise.all(Object.keys(OIL_SERIES).map(async (name) => {
    try {
      const last = await db.seriesLatest(`oil:${name}`, OIL_SOURCE);
      const from = last ? new Date(Date.parse(`${last}T00:00:00Z`) + 864e5).toISOString().slice(0, 10) : new Date(Date.parse(`${today}T00:00:00Z`) - 1095 * 864e5).toISOString().slice(0, 10);
      if (from > today) { detail[`oil:${name}`] = 0; return; }
      const out = parseFredCsv(await fetchFred(fredCsvUrl(OIL_SERIES[name], from), { fetchImpl: deps.fetchImpl, sleep: deps.sleep }), name, from);
      for (let i = 0; i < out.length; i += 500) await db.upsert('mi_series', out.slice(i, i + 500), 'key,date');
      rows += out.length; detail[`oil:${name}`] = out.length; await deps.touch?.();
    } catch (e) { errors.push(`${name === 'Brent' ? '布蘭特' : '西德州'}原油：${e.message}`); }
  }));
  return { rows, detail, errors };
}
