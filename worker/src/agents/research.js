// Website Research Agent：網站架構、頁面分類、導覽與內容區塊
// 數字（頁數、分類統計、Sitemap、深度）由程式從擷取資料計算；AI 只負責歸納架構與發現，並引用頁面
import { z } from 'zod';
import { COMMON_RULES, PageRef, cleanDeep, dedupeGaps, knownGapsText } from './common.js';
import { estimateTextTokens, pageBrief } from './context.js';
import { sampleGaps, sufficiency } from './evidence.js';

export const ResearchSchema = z.object({
  summary: z.string().describe('網站本身的架構與定位摘要，3–5 句；直接描述網站，不要寫「根據提供資料」「本分析」等字眼'),
  audience: z.string().nullable().describe('此網站要服務的顧客（例如：家庭客群、企業客戶、年輕玩家），依頁面內容推測；不是本報告的讀者；無法判斷填 null'),
  sections: z.array(z.object({
    name: z.string().describe('內容區塊或產品線名稱，例如「主要商品」「服務方案」「會員」'),
    description: z.string(),
    evidence: z.array(PageRef),
  })).describe('網站主要區塊，3–8 個'),
  findings: z.array(z.object({
    title: z.string(),
    detail: z.string(),
    evidence: z.array(PageRef),
  })).describe('架構與資訊組織的觀察（優點或問題），2–6 條'),
  dataGaps: z.array(z.string()),
});

const INSTRUCTIONS = `你是資訊架構分析師，根據擷取到的頁面清單與各頁資料，整理競品網站的架構。
${COMMON_RULES}
- 「擷取統計」是程式計算的事實，直接引用，不要改數字。
- audience 是「這個網站要賣給誰」（顧客類型），不是這份分析的讀者。
- 擷取頁數有限（每站約 10–50 頁），未擷取到的區塊不代表網站沒有，不要下「網站缺少 X」的結論，只能寫「擷取的頁面中未發現 X」。`;

// 客群必須描述網站的顧客；模型若寫成「本分析的讀者」（產品團隊、競品分析師等）則不採用
export const audienceOk = (t) => !!t && !/(本|此)(分析|報告)|競品分析|分析師|產品\s*\/?\s*設計|內容團隊|報告讀者|非終端消費者/.test(t);

export function siteStats(site, sitePages) {
  const done = sitePages.filter((p) => p.status === 'done');
  const categories = {};
  for (const p of done) categories[p.category] = (categories[p.category] || 0) + 1;
  const depths = {};
  for (const p of done) depths[p.depth] = (depths[p.depth] || 0) + 1;
  // 導覽：以「出現在幾頁」計數（每頁只算一次），出現 2 頁以上的優先；同次數時依首頁順序
  const navCount = new Map();
  for (const p of done) for (const n of new Set(p.meta?.nav || [])) navCount.set(n, (navCount.get(n) || 0) + 1);
  const home = done.find((p) => p.depth === 0 && !['key', 'manual'].includes(p.source)) || done[0];
  const homeOrder = new Map((home?.meta?.nav || []).map((n, i) => [n, i]));
  const rank = (n) => (homeOrder.has(n) ? homeOrder.get(n) : 999);
  const shared = [...navCount.entries()].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1] || rank(a[0]) - rank(b[0])).map(([n]) => n);
  const navigation = (shared.length >= 5 ? shared : [...new Set([...shared, ...(home?.meta?.nav || [])])]).slice(0, 15);
  return {
    pageCount: done.length, failed: sitePages.filter((p) => p.status === 'failed').length, categories, depths,
    fromSitemap: done.filter((p) => p.source === 'sitemap').length, sitemap: !!site.robots?.sitemapUrls, robotsFound: !!site.robots?.found,
    navigation,
  };
}

export async function buildResearchSpec({ site, pages, devices, model, maxOutputTokens = 4000 }) {
  const sitePages = pages.filter((p) => p.site_id === site.id);
  const pagesById = new Map(sitePages.map((p) => [p.id, p]));
  const base = { agent: 'research', siteId: site.id, model, maxOutputTokens, schema: ResearchSchema, instructions: INSTRUCTIONS,
    evidenceFields: ['sections', 'findings'], evidenceScope: { siteIds: [site.id] }, pagesById };
  const insufficient = sufficiency('research', sitePages, { devices });
  if (insufficient) return { ...base, insufficient };
  const stats = siteStats(site, sitePages);
  const gaps = sampleGaps(sitePages);
  const done = sitePages.filter((p) => p.status === 'done').sort((a, b) => a.depth - b.depth);
  const briefs = done.slice(0, 30).map((p) => pageBrief(p, { textChars: 300, headings: 8 }));
  const text = [`網站：${site.name}（${site.origin}）`, knownGapsText(gaps),
    `擷取統計：成功 ${stats.pageCount} 頁、失敗 ${stats.failed} 頁；分類 ${JSON.stringify(stats.categories)}；深度 ${JSON.stringify(stats.depths)}；來自 Sitemap ${stats.fromSitemap} 頁；robots.txt ${stats.robotsFound ? '有' : '無'}`,
    `常見導覽項目：${stats.navigation.join('｜') || '未擷取到'}`,
    ...briefs.map((b) => `\n── 頁面 ──\n${b}`)].join('\n');
  return { ...base, input: [{ role: 'user', content: [{ type: 'input_text', text }] }], estInputTokens: estimateTextTokens(INSTRUCTIONS + text) + 100, gaps,
    meta: { pages: done.map((p) => p.id), tiles: 0 },
    postProcess: (out) => ({ ...cleanDeep(out, pagesById), audience: audienceOk(out.audience) ? cleanDeep(out.audience, pagesById) : null, stats, navigation: stats.navigation, sitemap: stats.sitemap, dataGaps: dedupeGaps(out.dataGaps, gaps) }) };
}
