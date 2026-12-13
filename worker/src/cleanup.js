// 檔案清理：
// 1. 刪除專案或全部重新擷取後留下的檔案（ca_storage_cleanup 記錄的路徑前綴；仍被 ca_pages 使用的檔案保留）
// 2. 超過保留天數的截圖與 HTML（分析結果與報告保留）
export async function runCleanup({ store, log = console.log }) {
  for (const { prefix } of await store.cleanupPrefixes()) {
    const projectId = prefix.split('/')[0];
    let project = null;
    try { project = await store.getProject(projectId); } catch { /* 專案已刪除 */ }
    if (project?.status === 'crawling') continue; // 擷取中先不清，避免刪到剛上傳的檔案
    const keep = project ? await store.keptPaths(projectId) : new Set();
    const n = await store.removePrefix(prefix, (p) => keep.has(p));
    await store.doneCleanup(prefix);
    log(`[cleanup] ${prefix} 刪除 ${n} 個檔案`);
  }
  // 過期的單站分析快取
  if (store.siteCache) { try { await store.siteCache.cleanup(); } catch (e) { log(`[cleanup] 快取清理失敗：${e.message}`); } }
  const cfg = await store.getConfig();
  const days = Number(cfg.retentionDays) || 90;
  for (let round = 0; round < 10; round++) {
    const rows = await store.expiredPages(days);
    if (!rows.length) break;
    await store.removeFiles(rows.flatMap((r) => [...Object.values(r.shots || {}), r.html_path].filter(Boolean)));
    await store.clearShots(rows.map((r) => r.id));
    log(`[cleanup] 清除 ${rows.length} 頁超過 ${days} 天的截圖`);
  }
}
