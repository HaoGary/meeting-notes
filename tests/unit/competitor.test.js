// 競品分析：純邏輯函式的單元測試（npm run test:unit，數秒完成）
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS, MAX_KEY_PAGES, MAX_MANUAL_MB, MAX_MANUAL_SHOTS,
  chapterLabel, coverageNote, hasFeatureChapter, quotaFailure, isMarketMode, normalizeUrl, parseKeyPages, reportChapters, validateManualFiles, validateSettings,
} from '../../src/features/competitor/constants.js';
import { buildReportBlocks, toHtml, toMarkdown } from '../../src/features/competitor/reportMarkdown.js';
import { buildSwot } from '../../src/features/competitor/swot.js';

describe('normalizeUrl', () => {
  it('補上 https、主機轉小寫、去掉 fragment 與追蹤參數、去掉結尾斜線', () => {
    expect(normalizeUrl('Example.COM/menu/?utm_source=x&id=3#top')).toBe('https://example.com/menu/?id=3');
    expect(normalizeUrl('https://example.com/menu/')).toBe('https://example.com/menu');
    expect(normalizeUrl('https://example.com/')).toBe('https://example.com/');
  });
  it('不合法的網址回傳 null', () => {
    for (const bad of ['', '   ', 'localhost', 'ftp://example.com', 'javascript:alert(1)', 'http://exa mple.com']) expect(normalizeUrl(bad)).toBeNull();
  });
});

describe('parseKeyPages', () => {
  const site = 'https://www.example.com';
  it('同網站（www 與非 www 視為同一站）、標準化後去重複', () => {
    const r = parseKeyPages('https://example.com/a\nwww.example.com/a/\n\n  https://www.example.com/b?utm_medium=x  ', site);
    expect(r.error).toBeUndefined();
    expect(r.urls).toEqual(['https://example.com/a', 'https://www.example.com/a', 'https://www.example.com/b']);
  });
  it('其他網站、格式錯誤回報第一個錯誤', () => {
    expect(parseKeyPages('https://other.com/x', site).error).toMatch('必須是同一個網站（example.com）');
    expect(parseKeyPages('ftp://example.com/x', site).error).toMatch('網址格式不正確');
  });
  it(`超過 ${MAX_KEY_PAGES} 個時回報錯誤；剛好 ${MAX_KEY_PAGES} 個可以`, () => {
    const lines = (n) => Array.from({ length: n }, (_, i) => `https://example.com/p${i}`).join('\n');
    expect(parseKeyPages(lines(MAX_KEY_PAGES), site).urls).toHaveLength(MAX_KEY_PAGES);
    expect(parseKeyPages(lines(MAX_KEY_PAGES + 1), site).error).toMatch(`最多 ${MAX_KEY_PAGES} 個`);
  });
  it('空白輸入回傳空清單（由呼叫端提示）', () => {
    expect(parseKeyPages('\n  \n', site)).toEqual({ urls: [] });
  });
});

describe('validateSettings', () => {
  it('預設設定沒有錯誤', () => {
    expect(validateSettings({ ...DEFAULT_SETTINGS })).toEqual({});
  });
  it('逐項檢查：頁數、深度、裝置、分析重點、預算、排除路徑', () => {
    const e = validateSettings({ ...DEFAULT_SETTINGS, maxPages: 15, maxDepth: 9, devices: [], focus: ['uiux'], budgetUsd: 0.1, exclude: '/ok\nblog' });
    expect(Object.keys(e).sort()).toEqual(['budgetUsd', 'devices', 'exclude', 'focus', 'maxDepth', 'maxPages']);
    expect(e.exclude).toBe('「blog」需以 / 開頭');
  });
  it('預算邊界：0.5 與 20 可以，超出不行', () => {
    expect(validateSettings({ ...DEFAULT_SETTINGS, budgetUsd: 0.5 }).budgetUsd).toBeUndefined();
    expect(validateSettings({ ...DEFAULT_SETTINGS, budgetUsd: 20 }).budgetUsd).toBeUndefined();
    expect(validateSettings({ ...DEFAULT_SETTINGS, budgetUsd: 20.01 }).budgetUsd).toBeDefined();
    expect(validateSettings({ ...DEFAULT_SETTINGS, budgetUsd: 'abc' }).budgetUsd).toBeDefined();
  });
});

describe('validateManualFiles', () => {
  const file = (name, type = 'image/png', size = 1000) => ({ name, type, size });
  it('沒有檔案、超過張數、格式不支援、檔案過大', () => {
    expect(validateManualFiles([])).toBe('請選擇要上傳的截圖');
    expect(validateManualFiles([file('a.png'), file('b.png')], MAX_MANUAL_SHOTS - 1)).toMatch(`最多 ${MAX_MANUAL_SHOTS} 張`);
    expect(validateManualFiles([file('a.gif', 'image/gif')])).toMatch('「a.gif」格式不支援');
    expect(validateManualFiles([file('big.jpg', 'image/jpeg', MAX_MANUAL_MB * 1024 * 1024 + 1)])).toMatch(`超過 ${MAX_MANUAL_MB}MB`);
  });
  it('剛好達到上限與大小上限可以上傳；截圖分析的張數上限另外顯示', () => {
    expect(validateManualFiles([file('a.webp', 'image/webp', MAX_MANUAL_MB * 1024 * 1024)], MAX_MANUAL_SHOTS - 1)).toBeNull();
    expect(validateManualFiles([file('a.png'), file('b.png')], 4, 5)).toMatch('每個比較對象最多 5 張');
  });
});

// ── 報告章節 ──
const verdictCompare = {
  rows: [{ topic: '首屏搜尋', cells: { a: { verdict: 'lead', pros: ['首屏即可搜尋'], cons: [] }, b: { verdict: 'lag', pros: [], cons: ['搜尋在第二屏'] } } }],
  perSite: { a: { strengths: [{ text: '品牌一致' }], weaknesses: [] }, b: { strengths: [], weaknesses: ['沒有線上付款'] } },
  matrix: [{ feature: '站內搜尋', group: '搜尋', values: { a: 'yes', b: 'not_found' } }],
  keyFeatures: { basis: '餐飲業', items: [{ feature: '站內搜尋', reason: '先找到想喝的飲料' }] },
};
const sitesOwn = [{ id: 'a', name: '甲站', url: 'https://a.example', isOwn: true }, { id: 'b', name: '乙站｜分店', url: 'https://www.b.example', isOwn: false }];
const sitesMarket = sitesOwn.map((s) => ({ ...s, isOwn: false }));
const labels = (project, results) => reportChapters({ project, results }).map((x) => x.label);

describe('reportChapters', () => {
  it('完整資料：6 章依序編號', () => {
    expect(labels({ settings: {}, sites: sitesOwn }, { compare: { project: verdictCompare }, function: { project: { kind: 'flowplan' } }, market: { project: { summary: 'x' } } }))
      .toEqual(['1. 整體分析摘要', '2. 競品差異與改善機會', '3. 建議功能與流程', '4. 市場數據與產品機會']);
  });
  it('競品比較、功能差異、改善建議整合為一章；市場研究模式改為「競品差異與值得參考的做法」', () => {
    const old = { ...verdictCompare, rows: [] };
    expect(labels({ settings: {}, sites: sitesMarket }, { compare: { project: old } })).toEqual(['1. 整體分析摘要', '2. 競品差異與值得參考的做法']);
  });
  it('截圖分析不顯示市場章；資料不足的結果視為沒有', () => {
    expect(labels({ settings: { mode: 'shots' }, sites: sitesOwn }, { compare: { project: verdictCompare }, market: { project: { summary: 'x' } } }))
      .toEqual(['1. 整體分析摘要', '2. 競品差異與改善機會']);
    expect(labels({ settings: {}, sites: sitesOwn }, { compare: { project: { ...verdictCompare, insufficient: true } }, market: { project: { insufficient: true } } }))
      .toEqual(['1. 整體分析摘要', '2. 競品差異與改善機會']);
  });
  it('chapterLabel：沒有的章節回傳 null', () => {
    const ch = reportChapters({ project: { settings: {}, sites: sitesOwn }, results: {} });
    expect(chapterLabel(ch, 'diff')).toBe('2. 競品差異與改善機會');
    expect(chapterLabel(ch, 'actions')).toBeNull();
    expect(chapterLabel(ch, 'flowplan')).toBeNull();
  });
  it('isMarketMode 與 hasFeatureChapter（也接受 Worker 的 is_own 欄位）', () => {
    expect(isMarketMode({ settings: {}, sites: sitesOwn })).toBe(false);
    expect(isMarketMode({ settings: { mode: 'market' }, sites: sitesOwn })).toBe(true);
    expect(isMarketMode({ settings: {}, sites: [{ is_own: true }] })).toBe(false);
    expect(hasFeatureChapter(verdictCompare)).toBe(true);
    expect(hasFeatureChapter({ ...verdictCompare, matrix: [{ feature: '不在清單的功能', values: {} }] })).toBe(false);
    expect(hasFeatureChapter(null)).toBe(false);
  });
});

describe('buildReportBlocks／toMarkdown／toHtml（匯出到 Notion）', () => {
  const project = { name: '手搖飲｜比較', settings: {}, sites: sitesOwn };
  const results = {
    report: { createdAt: '2026-12-14T08:00:00Z', runNo: 3 },
    master: { project: { summary: '甲站領先搜尋', keyPoints: ['重點一'] } },
    compare: { project: verdictCompare },
    optimize: { project: { items: [{ priority: 'P0', title: '加入搜尋', problem: 'p', solution: 's', benefit: 'b', area: '功能', cost: '低' }] } },
  };
  const blocks = buildReportBlocks({ project, results });
  const md = toMarkdown(blocks);
  it('章節標題與 reportChapters 相同', () => {
    const heads = blocks.filter((b) => b.t === 'h2').map((b) => b.text);
    expect(heads).toEqual(reportChapters({ project, results }).map((x) => x.label));
  });
  it('競品差異：功能差異只分有／無；網站分析不輸出體驗面向（舊資料有也不輸出）；| 與換行會跳脫', () => {
    expect(md).toContain('| 功能 | 甲站（我方） | 乙站｜分店 | 挑選理由 |');
    expect(md).toContain('| 站內搜尋 | 有 | 無 | 先找到想喝的飲料 |');
    expect(md).not.toMatch(/部分|未觀察到/);
    expect(md).not.toContain('體驗面向');
    expect(md).not.toContain('| 比較面向 |');
    expect(md).not.toContain('各網站詳細分析');
    expect(md).not.toMatch(/我方優勢 \d+ 項/); // 不輸出數量指標
    expect(md).not.toContain('綜合洞察');
    const pipe = toMarkdown([{ t: 'table', head: ['a|b'], rows: [['x\ny']] }]);
    expect(pipe).toContain('| a\\|b |'); expect(pipe).toContain('| x y |');
  });
  it('HTML：跳脫特殊字元，**粗體** 轉 <b>', () => {
    const html = toHtml([{ t: 'p', text: '<script>alert(1)</script> **重點**' }, { t: 'table', head: ['h'], rows: [['<b>']] }]);
    expect(html).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt; <b>重點</b></p><table><thead><tr><th>h</th></tr></thead><tbody><tr><td>&lt;b&gt;</td></tr></tbody></table>');
  });
  it('其他發現併入改善主題並標示來源；摘要不顯示擷取狀態', () => {
    const sites2 = [...sitesOwn.map((x) => ({ ...x, status: 'done', pagesDone: 10 })), { id: 'k', name: 'KKday', status: 'failed', pagesDone: 0, error: '網站啟用防機器人驗證，已停止擷取（不嘗試繞過）' }];
    expect(coverageNote(sites2)).toBe('資料不完整：KKday 擷取失敗。');
    expect(coverageNote(sites2.slice(0, 2))).toBeNull();
    const md3 = toMarkdown(buildReportBlocks({ project: { ...project, sites: sites2 }, results: { ...results, optimize: { project: { items: [
      { priority: 'P0', title: '加入搜尋', problem: 'p', solution: 's', benefit: 'b', area: '功能', cost: '低' },
      { priority: 'P1', title: '補上 App 下載', problem: '未見 App 入口', solution: '頁尾加入', benefit: 'b', area: '功能', cost: '低', offTopic: true }] } } } }));
    expect(md3).not.toContain('資料不完整'); // 依需求不顯示擷取狀態
    expect(md3).toContain('### 整合改善建議');
    expect(md3).toContain('**P1｜補上 App 下載**（其他發現）');
    expect(md3).toContain('| 問題 | 未見 App 入口 |');
    expect(md3).toContain('**P0｜加入搜尋**（改善建議）');
  });
  it('沒有分析結果時各章顯示資料不足，不會出錯', () => {
    const md2 = toMarkdown(buildReportBlocks({ project, results: { report: null } }));
    expect(md2).toContain('摘要尚未產生');
    expect(md2).toContain('資料不足：沒有進行競品比較');
  });
});

import { buildActionPlan, actionOf, linkThreatActions, similarity } from '../../src/features/competitor/actionPlan.js';

describe('整合行動清單（actionPlan）', () => {
  // 正式資料型態（手搖飲料官網第 18 次分析的標題）
  const items = ['優化門市查詢入口', '簡化加盟表單', '釐清表單選項', '分流消費與加盟', '拆分加盟資訊頁', '補強圖片替代文字']
    .map((title, i) => ({ id: `o${i}`, title, priority: ['P0', 'P0', 'P0', 'P1', 'P1', 'P2'][i], compEvidence: i === 5 ? [{ pageId: 'pg9' }] : [] }));
  const suggestions = ['優化門市查詢動線', '簡化加盟洽詢表單', '建立加盟流程頁', '完善飲品資訊頁', '突出線上點餐入口'].map((feature) => ({ feature, priority: 'P1', marketFinding: 'x', metrics: [] }));

  it('依關鍵詞對應；泛用字（資訊、頁）不構成對應；對不上的保留在其他來源', () => {
    const p = buildActionPlan({ items, suggestions });
    expect(p.items[0].refs.market.map((x) => x.feature)).toEqual(['優化門市查詢動線']);
    expect(p.items[1].refs.market.map((x) => x.feature)).toEqual(['簡化加盟洽詢表單']);
    expect(p.items[4].refs.market).toEqual([]); // 「完善飲品資訊頁」不因「資訊頁」併入「拆分加盟資訊頁」
    expect(p.others.market.map((x) => x.feature)).toEqual(['建立加盟流程頁', '完善飲品資訊頁', '突出線上點餐入口']);
    expect(p.counts).toEqual({ market: 2, threats: 0 });
    expect(similarity('完善飲品資訊頁', '拆分加盟資訊頁').shared).toBe(0);
  });

  it('威脅以名稱與可做的功能比對；高風險威脅讓 P2 調升為 P1（市場研究模式不調整）', () => {
    const threats = [
      { id: 't1', name: 'TeaTop完善門市資訊', features: ['門市地圖查詢'], level: 'medium', score: 10 },
      { id: 't2', name: '競品補強圖片說明', features: ['圖片替代文字'], level: 'high', score: 20 },
      { id: 't3', name: '競品經營會員社群', features: ['會員登入註冊'], level: 'high', score: 15 },
    ];
    const p = buildActionPlan({ items, threats });
    expect(p.items[0].refs.threats.map((t) => t.id)).toEqual(['t1']);
    expect(p.items[5].priority).toBe('P1'); expect(p.items[5].raisedFrom).toBe('P2');
    expect(p.others.threats.map((t) => t.id)).toEqual(['t3']);
    expect(actionOf(p, 'threats', threats[0]).title).toBe('優化門市查詢入口');
    expect(actionOf(p, 'threats', threats[2])).toBeNull();
    expect(buildActionPlan({ items, threats, market: true }).items[5].priority).toBe('P2');
  });

  it('引用相同競品頁面且有 1 個共同關鍵詞也會對應；沒有改善建議時全部列在其他來源', () => {
    const p = buildActionPlan({ items, suggestions: [{ feature: '圖片加上說明', competitorRef: { evidence: [{ pageId: 'pg9' }] } }] });
    expect(p.items[5].refs.market[0].matchedBy).toBe('page');
    expect(buildActionPlan({ items: [], suggestions }).others.market).toHaveLength(5);
  });

  it('AI 回報的對應項目（actionId）優先於關鍵詞比對；無效編號回到關鍵詞比對', () => {
    const p = buildActionPlan({ items, suggestions: [{ feature: '突出線上點餐入口', actionId: 'o3' }, { feature: '優化門市查詢動線', actionId: 'nope' }] });
    expect(p.items[3].refs.market[0]).toMatchObject({ feature: '突出線上點餐入口', matchedBy: 'ai' });
    expect(p.items[0].refs.market[0].matchedBy).toBe('text');
    const linked = linkThreatActions([{ id: 't1', name: '競品經營會員社群' }, { id: 't2', name: '其他' }], { threats: [{ name: '競品經營會員社群', actionId: 'o4' }] });
    expect(linked.map((t) => t.actionId)).toEqual(['o4', undefined]);
    expect(actionOf(buildActionPlan({ items, threats: linked }), 'threats', linked[0]).id).toBe('o4');
    expect(linkThreatActions(null, {})).toBeNull();
    // 新格式且 AI 回報沒有對應（actionId: null）：不用關鍵詞比對
    const n = buildActionPlan({ items, suggestions: [{ feature: '優化門市查詢動線', actionId: null }] });
    expect(n.items[0].refs.market).toEqual([]); expect(n.others.market).toHaveLength(1);
    expect(linkThreatActions([{ id: 't1', name: 'A' }], { threats: [{ name: 'A', actionId: null }] })[0].actionId).toBeNull();
  });
});

import { checkRows, mergeNewsEvents } from '../../src/features/competitor/ThreatTab.jsx';

describe('威脅預警的已檢查項目（checkRows）', () => {
  it('正式資料型態：功能變化無法檢查、消費與新進入者未達門檻', () => {
    const rows = checkRows({ tiRunNo: 7, industriesConfirmed: true, feature: { comparableRuns: 0, required: 2, events: 0 },
      market: [{ code: '56', name: '餐飲業', hasData: true, yoyPeriod: 0.148, yoyMonth: 0.05, threshold: { yoyPeriod: -0.1, yoyMonth: -0.15 }, triggered: false }],
      entrants: [{ code: '56', name: '餐飲業', hasData: true, recent: 17523, previous: 16976, index: 1.034, threshold: 1.15, minRecent: 30, triggered: false }], errors: [] });
    expect(rows.map((r) => [r.label, r.state])).toEqual([['競品功能變化', 'wait'], ['消費下滑・餐飲業', 'clear'], ['新進入者・餐飲業', 'clear']]);
    expect(rows[2].value).toBe('近 12 個月 17,523 家／前 12 個月 16,976 家，相對整體 1.03 倍');
  });
  it('未確認產業、讀取失敗、沒有紀錄', () => {
    expect(checkRows({ industriesConfirmed: false, feature: { comparableRuns: 2, required: 2, events: 0 } }).map((r) => r.state)).toEqual(['clear', 'wait']);
    expect(checkRows({ industriesConfirmed: true, feature: {}, market: [], entrants: [], errors: ['entrants'] }).at(-1).value).toMatch(/讀取失敗/);
    expect(checkRows(null)).toEqual([]);
    const news = (n) => checkRows({ industriesConfirmed: false, feature: {}, news: n }).at(-1);
    expect(news({ enabled: false })).toMatchObject({ label: '新聞（Tavily）', state: 'wait', value: '未啟用（Worker 未設定 Tavily API Key）' });
    expect(news({ enabled: true, queries: 3, found: 12, used: 2, error: null })).toMatchObject({ state: 'hit', value: '搜尋 3 次，找到 12 則，採用 2 則' });
    expect(news({ enabled: true, queries: 3, found: 5, used: 0, error: null }).state).toBe('clear');
    expect(news({ enabled: true, queries: 0, found: 0, used: 0, error: 'Tavily 額度已用完' })).toMatchObject({ state: 'wait' });
  });
});

describe('mergeNewsEvents', () => {
  it('同對象同 cluster 的新聞合併成一筆，連結去重、日期取最早；其他事件不動', () => {
    const n = (id, url, at, cluster = '雄獅星宇') => ({ id, source: 'tavily_news', subject: 'news:s1:promotion', occurredAt: at, status: 'potential', detail: { cluster }, evidence: [{ type: 'news', url }] });
    const out = mergeNewsEvents([n('a', 'https://x/1', '2026-12-04'), n('b', 'https://y/2', '2026-11-30'), n('c', 'https://x/1', '2026-12-05'), n('d', 'https://z/3', '2026-12-01', '福容'), { id: 'e', source: 'run_diff', subject: 'feature:x', evidence: [] }]);
    expect(out.map((e) => e.ids)).toEqual([['a', 'b', 'c'], ['d'], ['e']]);
    expect(out[0].evidence.map((x) => x.url)).toEqual(['https://x/1', 'https://y/2']);
    expect(out[0].occurredAt).toBe('2026-11-30');
  });
});

describe('buildSwot', () => {
  const own = { id: 'a', name: '甲站', isOwn: true };
  const results = {
    compare: { project: { perSite: { a: { strengths: [1, 2, 3, 4, 5].map((i) => ({ text: `優${i}`, evidence: [{ pageId: 'p1' }, { pageId: 'p2' }] })), weaknesses: [{ text: '缺1', evidence: [] }] } } } },
    market: { project: { opportunities: [{ title: '季節入口', detail: '旺季明顯' }] } },
  };
  it('S／W 取自比較的我方優缺點（最多 4 項、只帶 1 個依據），O 取市場機會，T 依分數排序', () => {
    const x = buildSwot({ project: { sites: [own, { id: 'b', name: '乙' }] }, results, threats: [{ name: '小', level: 'low', score: 3, status: 'potential' }, { name: '大', level: 'high', score: 16, status: 'confirmed' }] });
    expect(x.own).toBe('甲站');
    expect(x.S.items.map((y) => y.text)).toEqual(['優1', '優2', '優3', '優4']); expect(x.S.more).toBe(1); expect(x.S.items[0].evidence).toEqual([{ pageId: 'p1' }]);
    expect(x.W.items.map((y) => y.text)).toEqual(['缺1']);
    expect(x.O.items).toEqual([{ text: '季節入口', sub: '旺季明顯' }]);
    expect(x.T.items.map((y) => y.text)).toEqual(['大', '小']); // 依分數排序，不顯示等級
  });
  it('缺少分析時標示原因；沒有我方網站不產生', () => {
    const x = buildSwot({ project: { sites: [own] }, results: {}, threats: null });
    expect([x.S.empty, x.O.empty, x.T.empty]).toEqual(['沒有競品比較結果', '尚未完成市場數據分析', '尚未分析威脅']);
    expect(buildSwot({ project: { sites: [own] }, results: {}, threats: [] }).T.empty).toBe('最近一次威脅分析沒有偵測到需要注意的威脅');
    expect(buildSwot({ project: { sites: [{ id: 'b', name: '乙' }] }, results })).toBeNull();
  });
});

describe('quotaFailure（AI 額度不足提示）', () => {
  const q = 'OpenAI 帳戶額度不足或已達用量上限';
  it('最近一次執行因額度不足失敗才提示；之後重跑成功不再提示', () => {
    const p = { id: 'p1', agentRuns: [
      { agent: 'market', status: 'done', startedAt: 1, finishedAt: 2 },
      { agent: 'market', status: 'failed', error: q, startedAt: 3, finishedAt: 4 },
      { agent: 'optimize', status: 'done', startedAt: 1, finishedAt: 2 }] };
    expect(quotaFailure(p)).toEqual({ key: 'p1:4', at: 4, items: ['AI 市場洞察'] });
    expect(quotaFailure({ ...p, agentRuns: [...p.agentRuns, { agent: 'market', status: 'done', startedAt: 5, finishedAt: 6 }] })).toBeNull();
    expect(quotaFailure({ id: 'p1', agentRuns: [{ agent: 'threat', status: 'failed', error: '逾時', finishedAt: 1 }] })).toBeNull();
  });
  it('整個分析工作因額度不足失敗也提示', () => {
    expect(quotaFailure({ id: 'p2', agentRuns: [], analysisJob: { status: 'failed', error: q, finishedAt: 9 } })).toEqual({ key: 'p2:9', at: 9, items: [] });
  });
});

describe('buildReportBlocks（綜合報告）', () => {
  const project = { name: 'P', settings: {}, sites: [{ id: 'a', name: '甲站', isOwn: true }, { id: 'b', name: '乙站', isOwn: false }] };
  const digest = { headline: '局勢', findings: [{ text: '甲首屏缺搜尋', type: 'fact', sources: [{ type: 'page', pageId: 'p1', siteId: 'a' }] }, { text: '旺季影響大', type: 'inference', sources: [{ type: 'metric', label: '旅行業・旺季月份', text: '3 月' }] }, { text: '高齡人口增加', type: 'fact', sources: [{ type: 'metric', label: '全國人口・65 歲以上人口（全國）', text: '484 萬人', source: '內政部戶政司' }] }],
    insights: [{ title: '洞察', finding: 'f', why: 'w', impact: 'i', sources: [{ type: 'news', domain: 'news.example', url: 'https://news.example/1' }] }],
    strengths: [{ text: '優', sources: [] }], weaknesses: [{ text: '劣1', sources: [] }, { text: '劣2', sources: [] }],
    market: [{ kind: 'threat', text: '促銷', urgency: 'high', sources: [{ type: 'threat', name: '促銷' }] }],
    recommendations: [{ title: '加入搜尋', solves: '找不到', priority: 'P0', raised: true, cost: '低', sources: [] }],
    conclusion: { situation: '落後', nextSteps: ['做 A', '做 B'] }, limitations: ['乙資料不足'] };
  const md = toMarkdown(buildReportBlocks({ project, results: { report: { createdAt: 0 } }, digest }));
  it('舊版（v1）報告：只列有依據的核心發現（待驗證不列），與畫面一致；沒有其他章節', () => {
    for (const t of ['# P', '甲站（我方）、乙站', '## 核心結論', '1. 甲首屏缺搜尋〔甲站截圖〕', '2. 旺季影響大（推論）〔財政部・旺季月份〕', '資料限制：乙資料不足']) expect(md).toContain(t);
    for (const t of ['## 關鍵洞察', '## 競爭優劣勢', '## 綜合結論', '附錄']) expect(md).not.toContain(t);
  });
});

describe('市場數據：目標客群年齡層與概況結論', () => {
  it('依目標客群預設年齡層', async () => {
    const { presetFromAudience } = await import('../../src/features/competitor/PopulationSection.jsx');
    expect(presetFromAudience('平均40歲以上')).toEqual(['40+', '40 歲以上', 40, null]);
    expect(presetFromAudience('25-44 歲上班族')).toEqual(['25-44', '25–44 歲', 25, 44]);
    expect(presetFromAudience('家庭客')).toBeNull();
  });
  it('概況結論由程式依數據產生', async () => {
    const { overviewLead } = await import('../../src/features/competitor/MarketTab.jsx');
    const season = { index: [{ month: 3, index: 1.73 }, { month: 12, index: 1.6 }, { month: 8, index: 0.73 }, { month: 7, index: 0.74 }, { month: 5, index: 1 }] };
    expect(overviewLead({ yoyPeriod: -0.033 }, season, '12')).toBe('近 12 個月比去年同期減少 3.3%；旺季在 3 月、12 月，淡季在 7 月、8 月。');
    expect(overviewLead({ yoyPeriod: null }, { index: [] }, '36')).toBe('資料不足以判斷趨勢。');
  });
});

import { popHighlights, rankCounties, growth } from '../../src/features/competitor/populationStats.js';
describe('潛在客群分布：排名與重點', () => {
  // 2026/11 戶籍人口・40 歲以上（實際資料節錄）
  const rows = [
    { county: '新北市', target: 2469420, share: 0.6125, ofNation: 0.1774, yoy: 0.0097 },
    { county: '桃園市', target: 1327736, share: 0.5628, ofNation: 0.0954, yoy: 0.0171 },
    { county: '臺北市', target: 1527155, share: 0.6316, ofNation: 0.1097, yoy: 0.0026 },
    { county: '嘉義縣', target: 299792, share: 0.6409, ofNation: 0.0215, yoy: -0.002 },
    { county: '連江縣', target: 7716, share: 0.5662, ofNation: 0.0006, yoy: 0.0196 },
    { county: '金門縣', target: 83472, share: 0.6087, ofNation: 0.006, yoy: null },
  ];
  it('排序大到小、沒有數值排最後', () => {
    expect(rankCounties(rows, 'yoy').map((c) => c.county)).toEqual(['連江縣', '桃園市', '新北市', '臺北市', '嘉義縣', '金門縣']);
  });
  it('重點只看 10 萬人以上：小基數的連江縣不列為成長最快', () => {
    expect(popHighlights(rows)).toEqual([
      { kind: 'largest', county: '新北市', value: 2469420, ofNation: 0.1774 },
      { kind: 'share', county: '嘉義縣', value: 0.6409 },
      { kind: 'growth', county: '桃園市', value: 0.0171 },
    ]);
  });
  it('全部年齡不列占比；沒有正成長不列成長最快', () => {
    const k = popHighlights(rows.map((r) => ({ ...r, yoy: -0.01 })), { wholeAge: true }).map((h) => h.kind);
    expect(k).toEqual(['largest']);
    expect(growth(102, 100)).toBeCloseTo(0.02);
    expect(growth(1, 0)).toBeNull();
  });
});

import { ownStatusOf, vocLinksOf, unlinkedEvents } from '../../src/features/competitor/threatLinks.js';
describe('威脅事件關聯（程式比對）', () => {
  it('我方功能現況取自評分說明；新聞事件沒有對應功能', () => {
    expect(ownStatusOf('屬於產業重要功能；我方未完整提供；2 個競品都有')).toBe('lacks');
    expect(ownStatusOf('我方已提供；只有 1 個競品')).toBe('has');
    expect(ownStatusOf('', ['影響 +1：我方未完整提供'])).toBe('lacks'); // 舊版規則字串
    expect(ownStatusOf('沒有加分條件')).toBeNull();
  });
  it('依事件類型與文字對應口碑主題，只列有消費者來源的主題', () => {
    const voc = { themes: [{ topic: '價格', sources: 4, negative: 2 }, { topic: '信任與保障', sources: 2, negative: 0 }, { topic: '客服與售後', sources: 0, negative: 0 }] };
    // 實際資料：第 11 次威脅分析
    expect(vocLinksOf({ name: 'KKday、雄獅同期加碼促銷', category: 'pricing', impactText: '旅客先看到競品優惠', basis: { detail: { change: '推出門票、機票、住宿優惠' } } }, voc)).toEqual([{ topic: '價格', sources: 4, negative: 2 }]);
    expect(vocLinksOf({ name: '政府釐清旅行業規範', category: 'regulation' }, voc)).toEqual([{ topic: '信任與保障', sources: 2, negative: 0 }]);
    expect(vocLinksOf({ name: 'KKday推當地解散方案', category: 'new_feature', impactText: '客服回覆' }, voc)).toEqual([]); // 客服主題沒有消費者來源
    expect(vocLinksOf({ name: 'x' }, null)).toEqual([]);
  });
  it('列出沒有歸入威脅的事件', () => {
    expect(unlinkedEvents([{ id: 'a', ids: ['a'] }, { id: 'b', ids: ['b', 'c'] }, { id: 'd' }], [{ eventIds: ['c'] }]).map((e) => e.id)).toEqual(['a', 'd']);
  });
});

import { groupThemes, featureSplit, themeIdOfFeature } from '../../src/features/competitor/opportunity.js';
describe('競品差異與改善機會：主題分組與功能矩陣', () => {
  // 實際資料（12/20 第 13 次分析的改善建議）
  const mk = (id, title, priority, cost, extra = {}) => ({ id, title, priority, cost, refs: { market: [], threats: [] }, ...extra });
  const plan = {
    items: [
      mk('o1', '補上搜尋口碑訊號', 'P1', '中', { defectType: '潛在缺點' }),
      mk('o2', '降低版面位移', 'P1', '中', { defectType: '已確認缺點' }),
      mk('o3', '保留多元搜尋入口', 'P2', '低', { defectType: '延續優勢' }),
      mk('o4', '凸顯團旅篩選條件', 'P2', '低', { defectType: '延續優勢' }),
      mk('o5', '避免提示遮擋表單', 'P1', '低', { offTopic: true }),
      mk('o6', '標明必填欄位', 'P1', '低', { offTopic: true }),
      mk('o7', '避免浮窗遮擋訂購', 'P1', '中', { offTopic: true, refs: { market: [], threats: [{ id: 't1' }] } }),
    ],
    others: { market: [{ feature: '旺季活動入口', priority: 'P2', marketFinding: '春季與年底為旺季' }], threats: [{ id: 't9', name: '政府釐清旅行業規範', strategy: '加旅行保障連結' }] },
  };
  it('依主題合併，保留每一項原本的優先級、成本與來源', () => {
    const g = groupThemes(plan);
    expect(g.map((x) => x.name)).toEqual(['改善訂購與表單體驗', '強化評價與信任資訊', '優化行程與內容資訊', '延續既有優勢']);
    const order = g[0];
    expect(order.entries.map((e) => e.title)).toEqual(['降低版面位移', '避免提示遮擋表單', '標明必填欄位', '避免浮窗遮擋訂購']);
    expect([order.priority, order.cost]).toEqual(['P1', '低～中']);
    expect(order.sources).toEqual(['改善建議', '其他發現', '威脅']);
    expect(order.summary).toBe('降低版面位移、避免提示遮擋表單、標明必填欄位 等 4 項');
    expect(g[1].entries.map((e) => e.title)).toEqual(['補上搜尋口碑訊號', '政府釐清旅行業規範']); // 威脅（保障）併入信任主題
    expect(g[2]).toMatchObject({ priority: 'P2', cost: '待評估', sources: ['市場'] });
    expect(g[3].entries.map((e) => e.it.id)).toEqual(['o3', 'o4']);
  });
  it('功能矩陣：差異、共同、我方優勢；功能對應主題', () => {
    const sites = [{ id: 'a', isOwn: true }, { id: 'b' }, { id: 'c' }];
    const m = [
      { feature: '站內搜尋', values: { a: 'yes', b: 'yes', c: 'yes' } },
      { feature: '評價／口碑', values: { a: 'yes', b: 'not_found', c: 'not_found' } },
      { feature: '詢問／聯絡表單', values: { a: 'not_found', b: 'yes', c: 'not_found' } },
    ];
    const f = featureSplit(m, sites);
    expect([f.diff.length, f.same.length, f.ownLead.map((x) => x.feature), f.allHave.length]).toEqual([2, 1, ['評價／口碑'], 1]);
    expect([themeIdOfFeature('評價／口碑'), themeIdOfFeature('線上付款'), themeIdOfFeature('多語系')]).toEqual(['trust', 'order', 'other']);
  });
  it('功能狀態只分有／無：部分算有，其餘（未觀察到、未驗證、缺資料）算無', async () => {
    const { coreMatrix } = await import('../../src/features/competitor/coreMatrix.js');
    const c = { keyFeatures: { items: [{ feature: '站內搜尋' }] }, matrix: [{ feature: '站內搜尋', values: { a: 'partial', b: 'not_found', c: 'unverified', d: 'yes' } }, { feature: '其他', values: { a: 'yes' } }] };
    const m = coreMatrix(c);
    expect(m).toHaveLength(1);
    expect(m[0].values).toEqual({ a: 'yes', b: 'no', c: 'no', d: 'yes' });
    expect(featureSplit(m, [{ id: 'a' }, { id: 'd' }]).diff).toHaveLength(0);
    expect(featureSplit(m, [{ id: 'a' }, { id: 'e' }]).diff).toHaveLength(1); // 缺資料＝無
    expect(c.matrix[0].values.a).toBe('partial'); // 不改動原始資料
  });
});

import { cleanSourceNote } from '../../src/features/competitor/constants.js';
describe('來源備註不顯示', () => {
  it('去掉（依頁面截圖）（依手動截圖）', () => {
    expect(cleanSourceNote('Cookie 提示遮住部分表單。（依頁面截圖）')).toBe('Cookie 提示遮住部分表單。');
    expect(cleanSourceNote('商品卡片顯示星等。(依手動截圖)')).toBe('商品卡片顯示星等。');
    expect(cleanSourceNote('依截圖比較（競品）')).toBe('依截圖比較（競品）');
  });
});

import { topActions, conclusionCounts } from '../../src/features/competitor/opportunity.js';
describe('分析結果（決策優先）：優先行動與數量標籤', () => {
  const it_ = (id, priority, extra = {}) => ({ id, priority, title: id, ...extra });
  it('優先行動：依 P0→P1→P2 排序、同級維持原順序，最多 3 項；排除其他發現與延續優勢', () => {
    const plan = { items: [it_('a', 'P1'), it_('b', 'P0'), it_('keep', 'P0', { defectType: '延續優勢' }), it_('off', 'P0', { offTopic: true }), it_('c', 'P0'), it_('d', 'P2')] };
    expect(topActions(plan).map((x) => x.id)).toEqual(['b', 'c', 'a']);
    expect(topActions(plan, 5).map((x) => x.id)).toEqual(['b', 'c', 'a', 'd']);
    expect(topActions({ items: [] })).toEqual([]);
  });
  it('數量標籤：沒有功能矩陣（截圖分析）時不顯示「功能差異 0 項」；有威脅、市場機會才顯示', () => {
    const themes = [{ id: 'search' }, { id: 'keep' }];
    expect(conclusionCounts({ matrixCount: 0, diff: 0, themes, hasOptimize: true, market: false, threats: [], opportunities: 0 }))
      .toEqual([['改善主題 1 類', 'neutral']]);
    expect(conclusionCounts({ matrixCount: 5, diff: 3, themes, hasOptimize: true, market: false, threats: [{ level: 'high' }, { level: 'low' }], opportunities: 2 }))
      .toEqual([['功能差異 3 項', 'neutral'], ['改善主題 1 類', 'neutral'], ['高風險威脅 1', 'negative'], ['市場機會 2', 'info']]);
    expect(conclusionCounts({ matrixCount: 5, diff: 0, themes, hasOptimize: false, market: true, threats: null, opportunities: 0 }))
      .toEqual([['功能差異 0 項', 'neutral']]); // 有矩陣、各站相同：0 項是有意義的結果
    expect(conclusionCounts({ matrixCount: 0, diff: 0, themes, hasOptimize: true, market: true, threats: null, opportunities: 0 }))
      .toEqual([['參考做法 1 類', 'neutral']]);
  });
});

describe('報告頁：核心結論（3–5 項）', () => {
  const project = { name: 'P', settings: {}, sites: [{ id: 'a', name: '甲站', isOwn: true }, { id: 'b', name: '乙站', isOwn: false }] };
  it('v3：直接使用；最多 5 項；粗體沿用；推論標示；依據換成來源名稱', async () => {
    const { coreFindings, usableDigest } = await import('../../src/features/competitor/ReportDigest.jsx');
    const f = (i) => ({ kind: '差異', text: `**重點${i}**：說明`, basis: i === 1 ? 'inference' : 'fact', sources: [{ type: 'page', pageId: 'p1', siteId: 'b' }] });
    const d = { v: 3, findings: [1, 2, 3, 4, 5, 6].map(f), limitations: ['乙資料不足'] };
    expect(coreFindings(d)).toHaveLength(5);
    expect(usableDigest({ v: 3, findings: [] })).toBe(true); // v3 沒有結論時顯示說明，不改回完整報告
    const md = toMarkdown(buildReportBlocks({ project, results: { report: { createdAt: 0 } }, digest: d }));
    for (const t of ['## 核心結論', '1. **重點1**：說明（推論）〔乙站截圖〕', '5. **重點5**：說明〔乙站截圖〕', '資料限制：乙資料不足']) expect(md).toContain(t);
    expect(md).not.toContain('重點6');
  });
  it('v2 舊報告：高風險、洞察、其他風險、機會依序取前 5 項，待驗證不列；沒有可用結論時改用完整報告版面', async () => {
    const { coreFindings, usableDigest } = await import('../../src/features/competitor/ReportDigest.jsx');
    const d = { v: 2, conclusion: 'c', actions: [{ title: '行動' }],
      insights: [{ title: '甲', point: '甲說明', basis: 'fact' }, { title: '乙', point: '乙說明', basis: 'hypothesis' }],
      risks: [{ title: '高', detail: '高說明', basis: 'inference', urgency: 'high' }, { title: '中', detail: '中說明', basis: 'fact', urgency: 'medium' }],
      opportunities: [{ title: '機', detail: '機說明', basis: 'inference' }] };
    expect(coreFindings(d).map((x) => [x.kind, x.title, x.detail])).toEqual([['風險', '高', '高說明'], ['差異', '甲', '甲說明'], ['風險', '中', '中說明'], ['機會', '機', '機說明']]);
    expect(usableDigest({ v: 2, insights: [{ title: 'x', point: 'y', basis: 'hypothesis' }], risks: [], opportunities: [] })).toBe(false);
  });
});

describe('報告頁：各分頁結論', () => {
  it('每個分頁一句：沿用各分頁的結論，取第一句；沒有資料的分頁不列；威脅依風險分數最高者', async () => {
    const { tabConclusions, firstSentence } = await import('../../src/features/competitor/constants.js');
    expect(firstSentence('第一句。第二句。')).toBe('第一句。');
    expect(firstSentence('本次比較 3 個網站、36 頁。建議優先處理首屏搜尋。')).toBe('建議優先處理首屏搜尋。'); // 背景敘述不是結論
    // 第 18 次分析的實際結論摘要（太長）：在分號處截斷，保留完整子句
    expect(firstSentence('首頁搜尋功能上，我方路徑完整、客服／諮詢支援較強，優先可補上搜尋公告、即時搜尋建議與口碑露出；但雄獅與 KKday 擷取資料不足，且未完成部分走查與 UX 評估。', 60)).toBe('首頁搜尋功能上，我方路徑完整、客服／諮詢支援較強，優先可補上搜尋公告、即時搜尋建議與口碑露出。');
    expect(firstSentence('沒有句號'.repeat(30), 20)).toHaveLength(20);
    const project = { settings: {} };
    const results = { master: { project: { summary: '我方搜尋領先。其他說明。' } }, market: { project: { summary: '旺季在春季與年底。' } }, positioning: { project: { summary: '我方主打團體旅遊。' } }, function: { project: { kind: 'flowplan', summary: '整合三站流程。' } } };
    const threats = [{ name: '小威脅', level: 'low', score: 2 }, { name: '競品促銷', level: 'high', score: 16 }];
    expect(tabConclusions({ project, results, threats }).map((x) => [x.tab, x.text])).toEqual([
      ['分析結果', '我方搜尋領先。'], ['市場數據', '旺季在春季與年底。'], ['品牌定位', '我方主打團體旅遊。'], ['威脅預警', '優先處理**「競品促銷」**（高風險 16）；共 2 個威脅。'], ['功能流程', '整合三站流程。'],
    ]);
    expect(tabConclusions({ project, results: {}, threats: [] }).map((x) => x.text)).toEqual(['最近一次威脅分析沒有偵測到需要注意的威脅。']);
    expect(tabConclusions({ project, results: {}, threats: null })).toEqual([]);
    expect(tabConclusions({ project: { settings: { mode: 'shots' } }, results, threats: null }).map((x) => x.key)).toEqual(['results', 'function']);
    const md = toMarkdown(buildReportBlocks({ project: { name: 'P', settings: {}, sites: [] }, results: { ...results, report: { createdAt: 0 } }, threats, digest: { v: 3, findings: [{ kind: '差異', text: 'x', basis: 'fact', sources: [] }] } }));
    expect(md).toContain('## 各分頁重點\n\n### 分析結果\n\n我方搜尋領先。\n\n### 市場數據\n\n旺季在春季與年底。'); // 舊報告沒有各分頁重點：沿用各分頁的一句結論
  });
});

describe('報告頁：v4 核心結論與各分頁重點', () => {
  const project = { name: 'P', settings: {}, sites: [{ id: 'a', name: '甲站', isOwn: true }, { id: 'b', name: '乙站', isOwn: false }] };
  const x = (title, detail, basis = 'fact') => ({ title, detail, basis, sources: [{ type: 'page', pageId: 'p1', siteId: 'b' }] });
  const d = { v: 4, findings: [{ kind: '風險', ...x('競品補上線上付款', '乙站預約後可直接付款。', 'inference') }], limitations: [],
    tabs: { results: [x('篩選比競品完整', '條件較多。')], market: [], positioning: [x('團體自助是空白區隔', '沒有競品。', 'inference')], threats: [], function: [x('a', '1'), x('b', '2'), x('c', '3'), x('d', '4')] } };
  it('各分頁依順序、只列有內容的分頁、每頁最多 3 項；舊報告回傳 null', async () => {
    const { digestTabs } = await import('../../src/features/competitor/ReportDigest.jsx');
    expect(digestTabs(d).map((t) => [t.tab, t.items.length])).toEqual([['分析結果', 1], ['品牌定位', 1], ['功能流程', 3]]);
    expect(digestTabs({ v: 3, findings: [] })).toBeNull();
  });
  it('匯出：「**標題**：說明」，推論標示、依據；各分頁以小標題分組，與畫面一致', () => {
    const md = toMarkdown(buildReportBlocks({ project, results: { report: { createdAt: 0 } }, digest: d }));
    for (const t of ['## 核心結論', '1. **競品補上線上付款**：乙站預約後可直接付款。（推論）〔乙站截圖〕', '## 各分頁重點', '### 分析結果', '- **篩選比競品完整**：條件較多。〔乙站截圖〕', '### 品牌定位', '- **團體自助是空白區隔**：沒有競品。（推論）〔乙站截圖〕', '### 功能流程']) expect(md).toContain(t);
    expect(md).not.toContain('### 市場數據'); expect(md).not.toContain('**d**');
  });
});

describe('資料限制簡述（畫面）', () => {
  it('各網站「未擷取到…」合併成一句列出網站；其他限制只取第一個逗號前；完整內容保留在詳細', async () => {
    const { shortLimitations } = await import('../../src/features/competitor/ReportDigest.jsx');
    // 書道筆墨官網第 3 次分析的實際資料限制
    const list = ['薰風堂：未擷取到表單或聯絡頁', '正大光明：未擷取到搜尋結果頁（只有分類列表頁）、商品詳情頁、表單或聯絡頁', '鳳凰顏料：未擷取到搜尋結果頁、表單或聯絡頁', '未執行 UX 啟發式評估，缺點判斷以功能檢核與截圖為主'];
    expect(shortLimitations(list)).toBe('部分頁面類型未擷取到（薰風堂、正大光明、鳳凰顏料）；未執行 UX 啟發式評估');
    expect(shortLimitations(['乙資料不足'])).toBe('乙資料不足');
    expect(shortLimitations([])).toBe('');
  });
});
