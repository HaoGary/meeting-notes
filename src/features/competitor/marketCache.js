// 市場數據查詢快取：政府開放資料每月才更新一次，同一次開啟網頁 30 分鐘內重複查詢（切換分頁、切換期間）直接用上次結果
// 快取 Promise，同時發出的相同查詢只送一次；失敗的結果不保留，下次重新查詢
const TTL_MS = 30 * 60e3;
const store = new Map();

export function cachedMarket(api, name, ...args) {
  const key = `${name}:${JSON.stringify(args)}`;
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.p;
  const p = api.market[name](...args);
  store.set(key, { at: Date.now(), p });
  p.catch(() => { if (store.get(key)?.p === p) store.delete(key); });
  return p;
}
