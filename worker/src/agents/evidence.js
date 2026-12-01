// 依據檢查與資料充足度
// - 每一條發現都必須引用真實擷取的頁面（pageId），有指定裝置時該裝置必須有截圖
// - 依據全部不成立的發現會被剔除，並回報剔除數量
// - 資料不足時不呼叫模型，直接標記原因

// 檢查一個依據是否成立
export function evidenceOk(ref, pagesById, { siteIds } = {}) {
  if (!ref || typeof ref !== 'object') return false;
  const page = pagesById.get(ref.pageId);
  if (!page || page.status !== 'done') return false;
  if (siteIds && !siteIds.includes(page.site_id)) return false;
  if (ref.device && !page.shots?.[ref.device]) return false;
  return true;
}

/**
 * 依設定的欄位清理結果：
 *   fields: ['issues', 'strengths'] → 這些陣列的每一項需要 evidence: [{ pageId, device }]
 * 回傳 { data, dropped, droppedRefs }
 */
export function filterByEvidence(data, fields, pagesById, opts = {}) {
  let dropped = 0; let droppedRefs = 0;
  const out = { ...data };
  for (const f of fields) {
    if (!Array.isArray(out[f])) continue;
    out[f] = out[f].map((item) => {
      const refs = Array.isArray(item?.evidence) ? item.evidence : [];
      const good = refs.filter((r) => evidenceOk(r, pagesById, opts));
      droppedRefs += refs.length - good.length;
      return { ...item, evidence: good };
    }).filter((item) => {
      if (item.evidence.length) return true;
      dropped++; return false;
    });
  }
  return { data: out, dropped, droppedRefs };
}

// 各 Agent 的最低資料需求；不符合時回傳原因（不呼叫模型）
export function sufficiency(agent, pages, { devices = ['desktop', 'mobile'] } = {}) {
  const done = pages.filter((p) => p.status === 'done');
  if (!done.length) return '沒有成功擷取的頁面';
  const withShot = (d) => done.filter((p) => p.shots?.[d]);
  if (agent === 'uiux') {
    if (!devices.some((d) => withShot(d).length)) return '沒有任何截圖';
    if (done.length < 2) return null; // 1 頁仍可分析，但會在 dataGaps 標示樣本不足
  }
  if (agent === 'rwd') {
    if (!devices.includes('desktop') || !devices.includes('mobile')) return '分析範圍沒有同時包含 Desktop 與 Mobile';
    if (!done.some((p) => p.shots?.desktop && p.shots?.mobile)) return '沒有同一頁同時具有 Desktop 與 Mobile 截圖';
  }
  if (agent === 'design' && !done.some((p) => p.style?.colors?.length)) return '沒有可用的樣式數據';
  if (agent === 'function' && done.length < 2) return '成功擷取的頁面少於 2 頁，無法分析操作流程';
  return null;
}

// 樣本數提醒（仍會分析，但寫入 dataGaps）
export function sampleGaps(pages, { minPages = 3 } = {}) {
  const done = pages.filter((p) => p.status === 'done');
  const gaps = [];
  if (done.length < minPages) gaps.push(`只有 ${done.length} 頁成功擷取，樣本較少，結論僅供參考`);
  const failed = pages.filter((p) => p.status === 'failed').length;
  if (failed) gaps.push(`有 ${failed} 頁擷取失敗，未納入分析`);
  return gaps;
}
