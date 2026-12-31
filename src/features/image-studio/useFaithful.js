// 像素保真合成：每次拆分（run）在背景執行緒計算一次；看得到的部分換回原圖像素，被遮住處保留 AI 補畫並可標示
// faithful[`${圖片 key}|${run}`] = { status: running | done | error, byIndex: { [層序]: { url, aiUrl, aiRatio, warn } }, stats, error }
// 產生的 blob 網址在頁面卸載時釋放
import { useEffect, useRef, useState } from 'react';

export default function useFaithful() {
  const [faithful, setFaithful] = useState({});
  const [faithfulOn, setFaithfulOn] = useState(true);
  const blobUrls = useRef([]);
  useEffect(() => () => blobUrls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  // 計算一次拆分（key）的像素保真結果：originalUrl 為原圖（再次拆解時為父圖層），items 為該次的圖層
  const startFaithful = (key, originalUrl, list) => {
    const items = [...list].sort((a, b) => a.index - b.index);
    if (!originalUrl || items.some((l) => !l.url)) return;
    setFaithful((x) => ({ ...x, [key]: { status: 'running' } }));
    import('./composeClient')
      .then(({ composeFaithful }) => composeFaithful(originalUrl, items.map((l) => l.url)))
      .then((r) => {
        blobUrls.current.push(...r.urls, ...r.aiUrls.filter(Boolean));
        const byIndex = Object.fromEntries(items.map((l, i) => [l.index, { url: r.urls[i], aiUrl: r.aiUrls[i], aiRatio: r.stats.layers[i].aiRatio, warn: r.stats.layers[i].warn }]));
        setFaithful((x) => ({ ...x, [key]: { status: 'done', byIndex, stats: r.stats } }));
      })
      .catch((e) => setFaithful((x) => ({ ...x, [key]: { status: 'error', error: e.message } })));
  };
  return { faithful, faithfulOn, setFaithfulOn, startFaithful };
}
