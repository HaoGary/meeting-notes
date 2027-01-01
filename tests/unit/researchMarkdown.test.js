import { describe, it, expect } from 'vitest';
import { parseMarkdown, parseInline } from '../../src/features/market-intel/markdown';

describe('研究報告 Markdown 解析（不使用 innerHTML）', () => {
  it('標題、段落、清單、表格', () => {
    const b = parseMarkdown('## 摘要\n- 第一點\n- 第二點\n\n內文第一行\n第二行\n\n1. 甲\n2. 乙\n\n| 項目 | 數值 |\n|---|---|\n| 人次 | 100 |\n');
    expect(b.map((x) => x.type)).toEqual(['heading', 'ul', 'p', 'ol', 'table']);
    expect(b[0]).toMatchObject({ level: 2, text: '摘要' });
    expect(b[1].items).toEqual(['第一點', '第二點']);
    expect(b[2].text).toBe('內文第一行 第二行');
    expect(b[4]).toMatchObject({ head: ['項目', '數值'], rows: [['人次', '100']] });
  });
  it('行內：粗體、連結；只接受 http(s) 連結', () => {
    expect(parseInline('見 **重點** 與 [觀光署](https://a.gov.tw/x) 及 [壞](javascript:alert(1))')).toEqual([
      { t: 'text', v: '見 ' }, { t: 'b', v: '重點' }, { t: 'text', v: ' 與 ' }, { t: 'a', v: '觀光署', href: 'https://a.gov.tw/x' }, { t: 'text', v: ' 及 ' }, { t: 'text', v: '壞' }, { t: 'text', v: ')' },
    ]);
  });
});

import { cleanResearch, researchStats, similarResearch } from '../../src/features/market-intel/markdown';

describe('深度研究：舊報告清理、統計與相似問題', () => {
  it('清掉文末轉址清單、[cite] 與反引號（與 Worker 0.57.0 相同規則）', () => {
    expect(cleanResearch('內文 `[A](https://a.gov.tw)[cite: 1]。\n\n**Sources:**\n1. [x](https://vertexaisearch.cloud.google.com/grounding-api-redirect/Q)')).toBe('內文 [A](https://a.gov.tw)。');
  });
  it('統計：tokens、搜尋次數、快取率、執行時間（舊資料沒有 metrics 時由用量推算）', () => {
    const s = researchStats({ startedAt: Date.parse('2027-01-01T09:19:03Z'), finishedAt: Date.parse('2027-01-01T09:38:14Z'),
      usage: { total_input_tokens: 269511, total_cached_tokens: 23064, total_output_tokens: 21705, total_thought_tokens: 28742, total_tool_use_tokens: 92809, grounding_tool_count: [{ type: 'google_search', count: 28 }] } });
    expect(s).toEqual({ input: 362320, output: 50447, searches: 28, cacheRate: 8.6, durationSec: 1151 });
    expect(researchStats({ usage: null })).toBeNull();
  });
  it('相似問題：同主題 30 天內已完成、字元重疊高的研究', () => {
    const now = Date.parse('2027-01-10T00:00:00Z');
    const items = [{ id: 'a', status: 'done', question: '台灣出境旅遊 2027 年的需求預估，哪些目的地成長最快、原因是什麼', finishedAt: now - 5 * 864e5 },
      { id: 'b', status: 'failed', question: '台灣出境旅遊 2027 年的需求預估', finishedAt: now }, { id: 'c', status: 'done', question: '日本自由行訂房通路', finishedAt: now - 40 * 864e5 }];
    expect(similarResearch('2027 年台灣出境旅遊需求預估，成長最快的目的地與原因', items, now)?.id).toBe('a');
    expect(similarResearch('韓國旅遊的消費者偏好研究', items, now)).toBeNull();
    expect(similarResearch('日本自由行訂房通路', items, now)).toBeNull(); // 超過 30 天
  });
});
