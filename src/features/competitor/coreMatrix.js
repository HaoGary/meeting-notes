// 功能差異矩陣只比較 10 項重要功能：比較 Agent 依產業挑選的 keyFeatures；舊結果沒有時用預設的 CORE_FEATURES，依原本的群組順序
import { CORE_FEATURES } from './constants';

export const keyFeatureNames = (c) => (c?.keyFeatures?.items?.length ? c.keyFeatures.items.map((x) => x.feature) : CORE_FEATURES);
export const coreMatrix = (c) => { const names = keyFeatureNames(c); return (c?.matrix || []).filter((m) => names.includes(m.feature)); };
