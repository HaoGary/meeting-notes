import { describe, it, expect, beforeEach, vi } from 'vitest';

// 假的 Cache Storage（Node 沒有 caches）：以網址為 key 存 Response
const makeCaches = () => {
  const store = new Map();
  const cache = {
    match: async (req) => { const r = store.get(req.url); return r ? r.clone() : undefined; },
    put: async (req, res) => { store.set(req.url, res); },
    keys: async () => [...store.keys()].map((u) => new Request(u)),
    delete: async (req) => store.delete(typeof req === 'string' ? req : req.url),
  };
  return { store, api: { open: async () => cache } };
};

let mod; let fake; let fetchMock;
beforeEach(async () => {
  vi.resetModules();
  fake = makeCaches();
  globalThis.caches = fake.api;
  globalThis.location = { origin: 'http://localhost' };
  fetchMock = vi.fn(async (url) => new Response(new Blob([`img:${url}`], { type: 'image/png' })));
  globalThis.fetch = fetchMock;
  mod = await import('../../src/features/image-studio/imageCache');
});

describe('imageCache：以紀錄 ID 快取圖片（簽名網址每次不同，瀏覽器快取用不上）', () => {
  it('第一次下載並存起來；簽名網址換了也直接用快取，不再下載', async () => {
    const a = await mod.cachedUrl('id1', 'https://x.test/a.png?token=1');
    expect(a).toMatch(/^blob:/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mod.peek('id1')).toBe(a); // 同一次瀏覽：記憶體直接取得，畫面不閃
    vi.resetModules(); mod = await import('../../src/features/image-studio/imageCache'); // 模擬重新整理頁面
    const b = await mod.cachedUrl('id1', 'https://x.test/a.png?token=2');
    expect(b).toMatch(/^blob:/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('同時要求同一張只下載一次', async () => {
    const [a, b] = await Promise.all([mod.cachedUrl('id2', 'https://x.test/b.png'), mod.cachedUrl('id2', 'https://x.test/b.png')]);
    expect(a).toBe(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('非 https 網址（data:、blob:、預覽模式）不快取，原樣回傳', async () => {
    expect(await mod.cachedUrl('id3', 'data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(mod.cacheable('blob:http://localhost/1')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('下載失敗時回傳原網址（交給瀏覽器直接載入），不存壞資料', async () => {
    fetchMock.mockImplementationOnce(async () => new Response('x', { status: 403 }));
    expect(await mod.cachedUrl('id4', 'https://x.test/d.png')).toBe('https://x.test/d.png');
    expect(fake.store.size).toBe(0);
  });

  it('縮圖：無法縮圖的環境改存原圖；縮圖與原圖分開存', async () => {
    const t = await mod.cachedUrl('id5', 'https://x.test/e.png', { thumb: 480 });
    expect(t).toMatch(/^blob:/);
    expect([...fake.store.keys()].some((k) => k.includes(encodeURIComponent('id5@480')))).toBe(true);
    await mod.cachedUrl('id5', 'https://x.test/e.png');
    expect(fetchMock).toHaveBeenCalledTimes(1); // 原圖在做縮圖時已存，不重複下載
  });

  it('超過上限時刪掉最舊的；刪除圖片時清掉它的快取', async () => {
    for (let i = 0; i < mod.MAX_ENTRIES + 3; i++) await mod.cachedUrl(`n${i}`, `https://x.test/${i}.png`);
    await new Promise((r) => setTimeout(r, 0));
    expect(fake.store.size).toBe(mod.MAX_ENTRIES);
    expect([...fake.store.keys()].some((k) => k.endsWith('/n0'))).toBe(false);
    await mod.evict(['n5']);
    expect([...fake.store.keys()].some((k) => k.endsWith('/n5'))).toBe(false);
    expect(mod.peek('n5')).toBe(null);
  });

  it('圖層小縮圖：不支援縮圖的環境回傳原網址；同一網址只處理一次', async () => {
    const a = mod.smallThumb('data:image/png;base64,AAAA', 80);
    expect(mod.smallThumb('data:image/png;base64,AAAA', 80)).toBe(a);
    expect(await a).toBe('data:image/png;base64,AAAA');
    expect(await mod.smallThumb('', 80)).toBe('');
  });
});

describe('imageCache：釋放記憶體（不刪本機快取）', () => {
  it('release 釋放指定原圖、保留縮圖；再要同一張時從本機快取讀取，不重新下載', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const a = await mod.cachedUrl('r1', 'https://x.test/r1.png');
    await mod.cachedUrl('r2', 'https://x.test/r2.png');
    expect(mod.memStats().full).toBe(2);
    mod.release(['r1']);
    expect(revoke).toHaveBeenCalledWith(a);
    expect(mod.peek('r1')).toBeNull();
    expect(mod.peek('r2')).not.toBeNull();
    const again = await mod.cachedUrl('r1', 'https://x.test/r1.png?token=new');
    expect(again).toMatch(/^blob:/);
    expect(fetchMock).toHaveBeenCalledTimes(2); // r1、r2 各下載一次，釋放後重讀不下載
    revoke.mockRestore();
  });
  it('releaseFull 釋放全部原圖（離開頁面），作品牆縮圖保留', async () => {
    await mod.cachedUrl('f1', 'https://x.test/f1.png');
    await mod.cachedUrl('f2', 'https://x.test/f2.png');
    mod.releaseFull();
    expect(mod.memStats().full).toBe(0);
    expect(mod.peek('f1')).toBeNull();
  });
});
