// 功能差異矩陣只比較 10 項重要功能：比較 Agent 依產業挑選的 keyFeatures；舊結果沒有時用預設的 CORE_FEATURES，依原本的群組順序
import { CORE_FEATURES } from './constants';

export const keyFeatureNames = (c) => (c?.keyFeatures?.items?.length ? c.keyFeatures.items.map((x) => x.feature) : CORE_FEATURES);
// 功能狀態只分「有／無」：有（含部分提供）→ yes；未觀察到、沒有、未驗證、沒有分析 → no
export const binaryValue = (v) => (v === 'yes' || v === 'partial' ? 'yes' : 'no');
export const coreMatrix = (c) => {
  const names = keyFeatureNames(c);
  return (c?.matrix || []).filter((m) => names.includes(m.feature))
    .map((m) => ({ ...m, values: Object.fromEntries(Object.entries(m.values || {}).map(([k, v]) => [k, binaryValue(v)])) }));
};
