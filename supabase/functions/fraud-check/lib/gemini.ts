// Gemini 3.5 Flash-Lite（Interactions API）：結構化 JSON 輸出、思考程度 minimal；電話分類與簡訊判讀共用
import { SearchError } from './rules.ts';

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const GEMINI_REVISION = '2026-05-20';
export const FLASH_LITE = 'gemini-3.5-flash-lite';

export async function geminiJson(prompt: string, schema: unknown, { apiKey, fetchImpl = fetch, maxTokens = 1200 }: { apiKey: string; fetchImpl?: typeof fetch; maxTokens?: number }) {
  const res = await fetchImpl(GEMINI_URL, {
    method: 'POST', headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json', 'Api-Revision': GEMINI_REVISION },
    body: JSON.stringify({ model: FLASH_LITE, input: [{ type: 'text', text: prompt }], response_format: { type: 'text', mime_type: 'application/json', schema },
      generation_config: { thinking_level: 'minimal', max_output_tokens: maxTokens } }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new SearchError(`AI 分析暫時無法使用（HTTP ${res.status}）`, 'AI_ERROR');
  // deno-lint-ignore no-explicit-any
  const data: any = await res.json();
  let text = '';
  for (const step of data?.steps ?? []) if (step?.type === 'model_output') for (const c of step.content ?? []) if (c?.type === 'text') text += c.text ?? '';
  // deno-lint-ignore no-explicit-any
  let out: any; try { out = JSON.parse(text); } catch { throw new SearchError('AI 分析結果無法解析', 'AI_BAD_JSON'); }
  const usage = data?.usage ?? null;
  const tokens = usage ? { input: Number(usage.total_input_tokens) || 0, output: (Number(usage.total_output_tokens) || 0) + (Number(usage.total_thought_tokens) || 0) } : null;
  return { out, tokens };
}
