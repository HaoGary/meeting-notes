// Competitor Comparison Agent：跨網站比較
// - 分數表、功能矩陣由程式從單站結果彙整（不經 AI）
// - AI 撰寫比較摘要、「競品分析矩陣」（面向 × 網站，每格一句短評＋領先／相近／落後）、各站優勢／弱點
// - 每一格、每一點都要引用事實編號；沒有有效引用的格子改為「資料不足」，不會被當成結論
import { z } from 'zod';
import { briefText, profileText, cleanText, dedupeGaps } from './common.js';
import { estimateTextTokens } from './context.js';
import { factsText, resolveFacts, stripFactIds } from './facts.js';
import { addUnverified, isSystemIssue, isUnverified, mergeUnverified } from './verify.js';
import { FEATURES } from './function.js';

// 預設的 10 項核心功能（AI 沒有挑選或挑選無效時使用；與前端 constants.js 的 CORE_FEATURES 相同，兩邊分開部署）
export const CORE_FEATURES = ['站內搜尋', '篩選與排序', '商品／服務詳情', '價格資訊', '線上購買／預訂', '線上付款', '會員登入／註冊', '客服電話／門市資訊', '詢問／聯絡表單', '評價／口碑'];
const FEATURE_NAMES = FEATURES.map(([n]) => n);
export const KEY_FEATURE_COUNT = 10;

const Point = z.object({ text: z.string().describe('20 字以內的關鍵字短句，不寫網站名稱與編號'), facts: z.array(z.string()).describe('支持這一點的事實編號，例如 ["F3","F12"]，至少 1 個') });
// 比較的缺點、弱點中「X 未發現」＝擷取頁面中沒看到，不代表網站沒有：移到未驗證項目
const NOT_FOUND = /未發現|未見|未看到/; // 擷取頁面中沒看到：不等於網站沒有，移到未驗證項目
export const VERDICTS = ['lead', 'par', 'lag', 'unknown'];

export function compareSchema(siteKeys) {
  return z.object({
    summary: z.string().describe('最關鍵的差異，1–2 句、80 字以內；直接寫網站名稱'),
    rows: z.array(z.object({
      topic: z.string().describe('比較面向，10 字以內，例如「首頁搜尋入口」「行動版體驗」「信任與保障」「會員與訂單」「預訂流程」'),
      takeaway: z.string().describe('這個面向的比較結論，一句話、30 字以內'),
      cells: z.array(z.object({
        site: z.enum(siteKeys),
        verdict: z.enum(VERDICTS).describe('lead＝這個面向較好；par＝相近；lag＝較弱；unknown＝資料不足無法判斷'),
        pros: z.array(z.string()).describe('這個網站在此面向的優點，0–2 點，每點 20 字以內的短句，不寫網站名稱；沒有就空陣列'),
        cons: z.array(z.string()).describe('這個網站在此面向的缺點，0–2 點，每點 20 字以內的短句，不寫網站名稱；沒有就空陣列'),
        facts: z.array(z.string()).describe('支持這一格的事實編號（必須是該網站的事實）；unknown 可為空陣列'),
      })).describe('每個網站一格，順序與網站清單相同'),
    })).describe('競品分析矩陣：3–6 個網站之間有明顯差異的比較面向；沒有差異的面向不要列'),
    keyFeatures: z.array(z.object({
      feature: z.enum(FEATURE_NAMES).describe('功能清單中的名稱，原樣照抄'),
      reason: z.string().describe('為什麼對這個產業的顧客重要，20 字以內'),
    })).describe(`從功能清單挑出對這個產業與網站類型的顧客最重要的 ${KEY_FEATURE_COUNT} 項，依重要性排序`),
    perSite: z.array(z.object({ site: z.enum(siteKeys), strengths: z.array(Point).describe('最具代表性的優勢 1–3 條'), weaknesses: z.array(Point).describe('最需要改善的項目 1–3 條') })).describe('每個網站一筆'),
    dataGaps: z.array(z.string()),
  });
}

const INSTRUCTIONS = `你是競品分析顧問，根據各網站的分析事實進行跨網站比較。
共通規則（必須遵守）：
- 只能使用輸入的「事實清單」「分數表」「功能矩陣」，不可依據你對品牌的既有印象，也不可推測看不到的內容（流量、轉換率、營收、載入速度）。
- 每一個優勢、弱點、矩陣格子都必須在 facts 引用該網站的事實編號；沒有事實支持的格子 verdict 填 unknown、text 寫「資料不足」。
- 矩陣是給主管快速閱讀的：面向要具體（不要「整體體驗」這種籠統名稱），每格分別列出該網站在此面向的「優點」與「缺點」（各 0–2 點短句），不要背景說明。
- 優點、缺點都要有該網站的事實支持；沒有觀察到的就留空陣列，不要為了對稱硬寫。
- 精簡但不可遺漏：同一件事只寫一次；矩陣已寫的差異，優勢／弱點只在它是該網站最具代表性的特點時才再列。
- 沒有明顯差異就不要硬寫；網站間都相近的面向不列入矩陣。
- verdict 是同一面向內各網站互相比較的結果；同一列至少要有 2 個網站不是 unknown。
- 文字中直接寫網站名稱，不要寫事實編號或網站代號（S1、F3 之類）。
- 分數是 AI 依截圖判讀的結果，差距 5 分以內視為相近，不要誇大。
- 功能矩陣的 not_found 代表「擷取頁面中未發現」，不可寫成「沒有」。
- 擷取範圍、截圖數量、頁面重複這類系統擷取問題不是網站的缺點，不可寫進優缺點；寫進 dataGaps。
- 「未確認」「無法確認」「證據不足」這類資料不足的情況不是缺點，不可寫進缺點、弱點或矩陣；寫進 dataGaps。
- 標示為我方的網站，比較時以「我方」稱呼並放在比較的核心；沒有標示我方網站時，不可出現「我方」。
- 無法比較的項目（例如某站資料不足）寫進 dataGaps，最多 5 條。
- 重要功能（keyFeatures）：依輸入的「產業」（沒有時依專案說明與各網站的主要營業內容）判斷，從功能清單挑出對這類網站的顧客完成主要任務（找商品或服務、了解詳情、購買或聯絡）最重要的 10 項，依重要性排序；以顧客需求判斷，不要依各網站目前有沒有這個功能來挑；reason 寫這項功能對該產業顧客的用途。
- 一律使用繁體中文。`;

export function buildCompareSpec({ project, sites, facts: F, pagesById, model, maxOutputTokens = 8000, statuses = [], industry = null }) {
  const base = { agent: 'compare', siteId: null, model, maxOutputTokens, instructions: INSTRUCTIONS, evidenceFields: [], pagesById, reasoningEffort: 'low' };
  const analyzed = sites.filter((s) => F.facts.some((f) => f.siteId === s.id));
  if (analyzed.length < 2) return { ...base, schema: compareSchema(['S1']), insufficient: '有分析結果的網站少於 2 個，無法比較' };
  const keys = sites.map((s) => F.siteKeys[s.id]);
  const name = (id) => sites.find((s) => s.id === id)?.name;
  const fmtVal = { yes: '有', partial: '部分', not_found: '未發現' };
  const text = [
    `專案：${project.name}`,
    briefText(project), profileText(project),
    `網站：${sites.map((s) => `${F.siteKeys[s.id]}＝${s.name}${s.is_own ? '（我方）' : ''}`).join('、')}`,
    statuses.length ? `資料不足或未完成的分析：${statuses.join('；')}` : null,
    `產業：${industry || '未確認（依專案說明與網站內容判斷）'}`,
    `功能清單（挑選重要功能用）：${FEATURE_NAMES.join('、')}`,
    `分數表（0–100，空白＝無資料）：\n${F.scores.map((d) => `${d.label}：${sites.map((s) => `${s.name} ${d.scores[s.id] ?? '—'}`).join('｜')}`).join('\n') || '無'}`,
    `功能矩陣：\n${F.matrix.map((m) => `${m.feature}：${sites.map((s) => `${s.name} ${fmtVal[m.values[s.id]] || '—'}`).join('｜')}`).join('\n') || '無'}`,
    `事實清單（編號｜網站｜面向｜類型｜內容）：\n${factsText(F.facts, sites)}`,
  ].filter(Boolean).join('\n\n');
  const clean = (t) => stripFactIds(cleanText(t, pagesById));
  return {
    ...base, schema: compareSchema(keys), input: [{ role: 'user', content: [{ type: 'input_text', text }] }],
    estInputTokens: estimateTextTokens(INSTRUCTIONS + text) + 200, meta: { facts: F.facts.length, tiles: 0, pages: [] },
    postProcess: (o) => {
      let dropped = 0;
      const moved = {}; // 程式保險檢查：含「無法確認」等字眼的優缺點移到未驗證項目
      const point = (p) => { const r = resolveFacts(p.facts, F.factById); if (!r.valid.length) { dropped++; return null; } return { text: clean(p.text), evidence: r.evidence }; };
      const keyToId = Object.fromEntries(Object.entries(F.siteKeys).map(([id, k]) => [k, id]));
      const perSite = {}; const sysGaps = []; // 系統擷取問題不是網站缺點
      for (const ps of o.perSite || []) {
        const id = keyToId[ps.site]; if (!id) continue;
        // 優勢／弱點只能引用該網站自己的事實（功能差距 M 編號除外）
        const own = (p) => { if (isSystemIssue(p.text)) { sysGaps.push(`${name(id)}：${clean(p.text)}`); return null; } if (isUnverified(p.text) || NOT_FOUND.test(p.text)) { addUnverified(moved, id, clean(p.text)); return null; } const r = point(p); if (!r) return null; if (!r.evidence.some((e) => e.siteId === id)) { dropped++; return null; } return r; };
        perSite[id] = { strengths: (ps.strengths || []).map(own).filter(Boolean), weaknesses: (ps.weaknesses || []).map(own).filter(Boolean) };
      }
      // 矩陣：每格的依據必須是該網站的事實（我方可用功能差距 M 編號）；沒有有效依據改為資料不足
      const short = (t, n) => { const s2 = clean(t); return s2.length > n ? `${s2.slice(0, n - 1)}…` : s2; };
      const rows = (o.rows || []).map((row) => {
        const cells = {};
        for (const c of row.cells || []) {
          const id = keyToId[c.site]; if (!id || cells[id]) continue;
          const mine = resolveFacts(c.facts, F.factById).valid.filter((fid) => F.factById.get(fid).siteId === id);
          const ev = resolveFacts(mine, F.factById).evidence;
          const keep = (t) => { if (!isUnverified(t) && !NOT_FOUND.test(t)) return true; addUnverified(moved, id, `${clean(row.topic)}：${clean(t)}`); return false; };
          const pros = (c.pros || []).filter(keep).map((t) => short(t, 30)).filter(Boolean).slice(0, 2);
          const cons = (c.cons || []).filter(keep).map((t) => short(t, 30)).filter(Boolean).slice(0, 2);
          const empty = !pros.length && !cons.length;
          if (c.verdict !== 'unknown' && (!ev.length || empty)) { dropped++; cells[id] = { verdict: 'unknown', pros: [], cons: [], text: '資料不足', evidence: [] }; continue; }
          // text：給報告、優化建議等舊格式使用的一句話摘要
          cells[id] = c.verdict === 'unknown' ? { verdict: 'unknown', pros: [], cons: [], text: '資料不足', evidence: [] }
            : { verdict: c.verdict, pros, cons, text: [...pros, ...cons.map((t) => `待改善：${t}`)].join('；'), evidence: ev };
        }
        for (const s of sites) if (!cells[s.id]) cells[s.id] = { verdict: 'unknown', pros: [], cons: [], text: '資料不足', evidence: [] };
        if (Object.values(cells).filter((c) => c.verdict !== 'unknown').length < 2) { dropped++; return null; }
        return { topic: short(row.topic, 16), takeaway: short(row.takeaway, 60), cells };
      }).filter(Boolean);
      // 相容舊版畫面、優化建議與報告：由矩陣產生「關鍵差異」
      const highlights = rows.map((r) => {
        const evidence = Object.values(r.cells).flatMap((c) => c.evidence).slice(0, 6);
        return { title: r.topic, detail: r.takeaway, evidence, sites: sites.filter((s) => r.cells[s.id].verdict !== 'unknown').map((s) => s.name) };
      });
      // 已被矩陣與優弱勢引用的單站發現（畫面的「重點發現」不再重複列出）
      const cited = new Set();
      const cite = (ids) => { for (const id of resolveFacts(ids, F.factById).valid) { const f = F.factById.get(id); if (f.src) cited.add(`${f.siteId}|${f.src}`); } };
      for (const row of o.rows || []) for (const c of row.cells || []) if (c.verdict !== 'unknown') cite(c.facts);
      for (const ps of o.perSite || []) for (const p of [...(ps.strengths || []), ...(ps.weaknesses || [])]) cite(p.facts);
      // 重要功能：只接受功能清單內、不重複的名稱；少於 5 項視為無效改用預設清單，5–9 項時以預設清單依序補足 10 項
      const picks = []; const seen = new Set();
      for (const k of o.keyFeatures || []) { if (FEATURE_NAMES.includes(k.feature) && !seen.has(k.feature)) { seen.add(k.feature); picks.push({ feature: k.feature, reason: clean(k.reason).slice(0, 40), source: 'ai' }); } }
      let keyFeatures = null;
      if (picks.length >= 5) {
        for (const f of CORE_FEATURES) { if (picks.length >= KEY_FEATURE_COUNT) break; if (!seen.has(f)) { seen.add(f); picks.push({ feature: f, reason: null, source: 'default' }); } }
        keyFeatures = { items: picks.slice(0, KEY_FEATURE_COUNT), basis: industry || null };
      }
      return {
        summary: clean(o.summary), rows, highlights, perSite, cited: [...cited], keyFeatures, tech: F.tech || null,
        dimensions: F.scores, matrix: F.matrix, unverified: mergeUnverified(F.unverified, moved),
        dataGaps: dedupeGaps([...(o.dataGaps || []).map(clean), ...sysGaps]), _dropped: dropped,
      };
    },
  };
}
