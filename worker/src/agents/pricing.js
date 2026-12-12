// 模型單價（US$ / 1M tokens）。來源：OpenAI 官方價格頁（2026-11 查詢；gpt-6.1-terra 於 2026-12-13 查詢）。
// gpt-5-mini 已於 2026-12-11 停用（官方建議改用 gpt-6.1-terra），單價保留供舊紀錄計算
// 可用環境變數 CA_PRICING 覆寫或新增，例如：{"gpt-5-mini":{"input":0.25,"cached":0.025,"output":2}}
export const DEFAULT_PRICING = {
  'gpt-5-mini': { input: 0.25, cached: 0.025, output: 2 },
  'gpt-5.5': { input: 2.5, cached: 0.25, output: 15 },
  'gpt-6.1-terra': { input: 1, cached: 0.05, output: 5 },
};

export function loadPricing(env = process.env) {
  let extra = {};
  if (env.CA_PRICING) {
    try { extra = JSON.parse(env.CA_PRICING); } catch { throw new Error('CA_PRICING 不是有效的 JSON'); }
  }
  return { ...DEFAULT_PRICING, ...extra };
}

// 依實際用量計算費用；快取 token 以快取單價計
export function costOf(pricing, model, { input = 0, cached = 0, output = 0 }) {
  const p = pricing[model];
  if (!p) throw new Error(`沒有模型「${model}」的單價，請在 CA_PRICING 設定`);
  const fresh = Math.max(0, input - cached);
  return (fresh * p.input + cached * (p.cached ?? p.input) + output * p.output) / 1e6;
}

// 呼叫前的最高預估：輸入全部以原價、輸出以上限計
export function maxCostOf(pricing, model, { input = 0, maxOutput = 0 }) {
  const p = pricing[model];
  if (!p) throw new Error(`沒有模型「${model}」的單價，請在 CA_PRICING 設定`);
  return (input * p.input + maxOutput * p.output) / 1e6;
}
