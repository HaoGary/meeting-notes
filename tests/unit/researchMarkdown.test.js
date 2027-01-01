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
