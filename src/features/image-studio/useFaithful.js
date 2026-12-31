// 像素保真合成：每次拆分（run）在背景執行緒計算一次；看得到的部分換回原圖像素，被遮住處保留 AI 補畫並可標示
// faithful[`${圖片 key}|${run}`] = { status: running | done | error, byIndex: { [層序]: { url, aiUrl, aiRatio, warn } }, stats, error }
// 產生的 blob 網址：drop() 移除不再顯示的結果時立即釋放，頁面卸載時全部釋放
import { useEffect, useRef, useState } from 'react';

export default function useFaithful() {
  const [faithful, setFaithful] = useState({});
  const [faithfulOn, setFaithfulOn] = useState(true);
  const urlsOf = useRef({}); // key → 該次結果的 blob 網址
  const seq = useRef({}); // key → 第幾次計算（計算中被 drop 時，晚回來的結果直接釋放）
  useEffect(() => () => Object.values(urlsOf.current).flat().forEach((u) => URL.revokeObjectURL(u)), []);
  // 計算一次拆分（key）的像素保真結果：originalUrl 為原圖（再次拆解時為父圖層），items 為該次的圖層
  const startFaithful = (key, originalUrl, list) => {
    const items = [...list].sort((a, b) => a.index - b.index);
    if (!originalUrl || items.some((l) => !l.url)) return;
    const n = (seq.current[key] || 0) + 1; seq.current[key] = n;
    setFaithful((x) => ({ ...x, [key]: { status: 'running' } }));
    import('./composeClient')
      .then(({ composeFaithful }) => composeFaithful(originalUrl, items.map((l) => l.url)))
      .then((r) => {
        const urls = [...r.urls, ...r.aiUrls.filter(Boolean)];
        if (seq.current[key] !== n) { urls.forEach((u) => URL.revokeObjectURL(u)); return; }
        urlsOf.current[key] = urls;
        const byIndex = Object.fromEntries(items.map((l, i) => [l.index, { url: r.urls[i], aiUrl: r.aiUrls[i], aiRatio: r.stats.layers[i].aiRatio, warn: r.stats.layers[i].warn }]));
        setFaithful((x) => ({ ...x, [key]: { status: 'done', byIndex, stats: r.stats } }));
      })
      .catch((e) => { if (seq.current[key] === n) setFaithful((x) => ({ ...x, [key]: { status: 'error', error: e.message } })); });
  };
  // 移除符合條件的結果並釋放記憶體（再次顯示時會重新計算）
  const dropFaithful = (match) => {
    const keys = Object.keys({ ...seq.current, ...urlsOf.current }).filter(match);
    if (!keys.length) return;
    for (const k of keys) { (urlsOf.current[k] || []).forEach((u) => URL.revokeObjectURL(u)); delete urlsOf.current[k]; seq.current[k] = (seq.current[k] || 0) + 1; }
    setFaithful((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !keys.includes(k))));
  };
  return { faithful, faithfulOn, setFaithfulOn, startFaithful, dropFaithful };
}
