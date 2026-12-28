// 流程規劃（跨競品整合的建議流程，規格見 docs/competitor-flowplan-spec.md）
// - 輸入：各站單站功能分析結果、頁面摘要、各站截圖（Desktop 優先，有 Mobile 一併附上；合計最多 24 張，編號 I1、I2…）
// - AI 以資深 UI/UX 設計師＋產品規劃師角度，依功能目的／使用情境整合功能並規劃建議流程（數量、節點、分支由 AI 決定）
// - 程式把關：引用的截圖編號換回頁面依據；標 observed 但沒有有效依據的改為 ai（AI 規劃建議）；連線兩端必須存在；確保起點與終點
// - 執行紀錄與結果記在 agent = 'function'、site_id = null（ca_agent_runs 的 agent 欄位有固定清單，不改資料結構）
import { z } from 'zod';
import { briefText, profileText, cleanText } from './common.js';
import { estimateImageTokens, estimateTextTokens, screenshotTiles } from './context.js';

export const LEVELS = ['必要', '輔助', '選用'];
export const NODE_TYPES = ['start', 'action', 'system', 'decision', 'end'];
export const EDGE_KINDS = ['next', 'branch', 'back', 'alt', 'error'];

export const FlowplanSchema = z.object({
  summary: z.string().describe('整體規劃摘要，1 句、50 字以內'),
  features: z.array(z.object({
    key: z.string().describe('功能代號，例如 F1'),
    group: z.string().describe('功能目的／使用情境分組名稱，10 字以內（例如：找到商品、了解詳情、下單、找門市、售後與客服），不可用網站名稱分組'),
    name: z.string().describe('功能名稱，12 字以內；相似功能合併為一項'),
    desc: z.string().describe('功能說明與建議做法，60 字以內'),
    level: z.enum(LEVELS).describe('必要＝流程不可缺；輔助＝提升效率或信任；選用＝視資源再做'),
    source: z.enum(['observed', 'ai']).describe('observed＝截圖或頁面中實際看到的競品做法（必須引用截圖）；ai＝AI 規劃建議（競品沒有或由 AI 補充、推論、優化）'),
    shots: z.array(z.string()).describe('依據的截圖編號，例如 ["I2","I7"]；可引用多個網站；ai 可為空'),
    merged: z.array(z.string()).describe('合併了哪些競品的類似做法，每條 30 字以內、最多 3 條；ai 可為空'),
  })).describe('依參考價值整理的功能清單，8–24 項'),
  flows: z.array(z.object({
    name: z.string().describe('流程名稱，12 字以內'),
    goal: z.string().describe('使用者目標與適用情境，40 字以內'),
    rationale: z.array(z.string()).describe('相較競品的設計理由（減少哪些步驟、補上哪些環節或例外處理），每條 40 字以內，最多 4 條'),
    nodes: z.array(z.object({
      id: z.string().describe('節點代號，例如 n1'),
      type: z.enum(NODE_TYPES).describe('start＝起點；action＝使用者操作；system＝系統處理；decision＝條件判斷；end＝終點'),
      label: z.string().describe('節點名稱，14 字以內'),
      detail: z.string().nullable().describe('說明，60 字以內'),
      feature: z.string().nullable().describe('對應的功能代號，例如 F3；沒有填 null'),
      source: z.enum(['observed', 'ai']).describe('observed＝競品實際看到的步驟（必須引用截圖）；ai＝AI 規劃建議'),
      shots: z.array(z.string()).describe('依據的截圖編號；ai 可為空'),
    })),
    edges: z.array(z.object({
      from: z.string(), to: z.string(),
      kind: z.enum(EDGE_KINDS).describe('next＝下一步；branch＝條件分支（label 寫條件）；back＝返回；alt＝替代操作；error＝異常處理'),
      label: z.string().nullable().describe('條件或說明，10 字以內；沒有填 null'),
    })),
  })).describe('建議流程，數量與節點由你依功能需要決定'),
  principles: z.array(z.object({ text: z.string().describe('整合原則（短標題），10 字以內，結尾不加標點'), reason: z.string().describe('理由，20 字以內') })).describe('2–5 條'),
});

const INSTRUCTIONS = `你是資深 UI/UX 設計師與產品規劃師。請整合多個競品網站的功能與操作方式，重新規劃一套建議的功能與操作流程，供設計與開發參考。
規則（必須遵守）：
- 分析所有提供的截圖（I1、I2…，標有網站、頁面與裝置）與各站功能分析摘要，辨識具參考價值的功能、操作方式、互動機制與使用情境。
- 功能依「功能目的／使用情境」分組，不可依網站分組；不同網站的相似功能合併為一項，並在 merged 說明合併了哪些做法。
- 自行判斷功能的參考價值、等級（必要／輔助／選用）、整合方式、前後順序與相依關係，並設法減少不必要的步驟。
- 不可直接複製任何單一競品的流程；整合各競品優點，補上必要的條件判斷、返回路徑、替代操作與異常處理（例如查無結果、未登入、表單錯誤、門市未營業）。
- 流程圖的數量、節點、分支由你依需要決定；每條流程要有起點與終點；條件判斷至少 2 條分支並寫出條件。
- 來源標示：截圖中實際看到的競品功能或步驟標 observed，並在 shots 引用截圖編號（只能用輸入中列出的編號）；由你補充、推論或優化的內容一律標 ai。不可把 ai 的內容標成 observed。
- 只能依據截圖與提供的資料判斷競品做法，不可依品牌既有印象；看不清楚的內容不要當成 observed。
- 文字中直接寫網站名稱，不要寫截圖編號或頁面代號。一律使用繁體中文。`;

const SHOT_ORDER = ['home', 'search', 'listing', 'detail', 'form', 'contact', 'auth', 'other', 'article', 'about'];
// 標題結尾的標點（句號、逗號等）去掉，避免畫面出現「。：」
export const noEndPunct = (t) => String(t || '').replace(/[。．.，,、；;：:！!？?\s]+$/u, '');
const cut = (t, n) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

// 各站功能分析摘要（給 AI 的文字資料）
function siteText(site, fn, pages) {
  const lines = [`\n── 網站：${site.name}（${site.origin}）${site.is_own ? '（我方）' : ''} ──`];
  if (fn && !fn.insufficient) {
    const feats = (fn.features || []).filter((f) => f.value === 'yes' || f.value === 'partial');
    if (feats.length) lines.push(`看到的功能：${feats.map((f) => `${f.name}${f.value === 'partial' ? '（部分）' : ''}：${cut(f.detail, 50)}`).join('；')}`);
    for (const fl of (fn.flows || []).slice(0, 3)) lines.push(`觀察到的流程「${fl.name}」：${(fl.nodes || []).map((n) => n.label).join(' → ')}${fl.frictions?.length ? `｜卡關點：${fl.frictions.slice(0, 2).map((t) => cut(t, 40)).join('；')}` : ''}`);
    for (const f of (fn.forms || []).slice(0, 3)) lines.push(`表單「${f.name}」：${f.fields} 欄（必填 ${f.required}）${f.submit ? `，送出鈕「${f.submit}」` : ''}`);
  }
  const done = pages.filter((p) => p.site_id === site.id && p.status === 'done');
  lines.push(`擷取頁面：${done.slice(0, 12).map((p) => `${cut(p.title?.split(/[｜|]/)[0] || p.path, 16)}（${p.category}）`).join('、')}`);
  return lines.join('\n');
}

/**
 * sites：已擷取的網站；pages：本專案頁面；fnResults：{ siteId: 單站功能分析結果 }
 */
/** 功能分析結果中引用的頁面（任何層級的 pageId） */
export function citedPageIds(fn) {
  const ids = new Set();
  if (!fn || fn.insufficient) return ids;
  const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 'pageId' && typeof x === 'string') ids.add(x); else walk(x); } };
  walk(fn);
  return ids;
}

// 截圖減量（Token 優化第 2 階段 #7）：原本每次 24 張（輸入 3.5–4.2 萬 tokens），改為只附功能分析已引用的頁面、最多 12 張
export async function buildFlowplanSpec({ project, sites, pages, fnResults = {}, store, model, maxOutputTokens = 16000, maxImages = 12 }) {
  const pagesById = new Map(pages.map((p) => [p.id, p]));
  const base = { agent: 'function', callName: 'flowplan', siteId: null, model, maxOutputTokens, schema: FlowplanSchema, instructions: INSTRUCTIONS, evidenceFields: [], pagesById, reasoningEffort: 'medium' };
  const usable = sites.filter((s) => pages.some((p) => p.site_id === s.id && p.status === 'done' && Object.keys(p.shots || {}).length));
  if (usable.length < 1) return { ...base, insufficient: '沒有可用的擷取頁面' };
  const market = !sites.some((s) => s.is_own);
  const text = [`網站：${usable.map((s) => s.name).join('、')}`, market ? '（市場研究：沒有我方網站，規劃一套通用的建議方案，不可出現「我方」。）' : `（「${sites.find((s) => s.is_own).name}」是我方，建議方案以我方為設計對象。）`,
    briefText(project), profileText(project), ...usable.map((s) => siteText(s, fnResults[s.id], pages))].filter(Boolean).join('\n');
  const content = [{ type: 'input_text', text }];
  let est = estimateTextTokens(INSTRUCTIONS + text) + 600; let tiles = 0;
  const idOf = new Map(); const gaps = []; let n = 0;
  // 每站平均分配截圖；每種頁面類型先取 1 頁，Desktop 優先、有 Mobile 一併附上
  const per = Math.max(2, Math.floor(maxImages / usable.length));
  for (const s of usable) {
    const rank = (p) => { const i = SHOT_ORDER.indexOf(p.category); return (i < 0 ? SHOT_ORDER.length : i) * 10 + (p.depth || 0); };
    const cand = pages.filter((p) => p.site_id === s.id && p.status === 'done' && Object.keys(p.shots || {}).length).sort((a, b) => rank(a) - rank(b));
    const cited = citedPageIds(fnResults[s.id]);
    const order = []; const seenCat = new Set();
    let slots;
    if (cand.some((p) => cited.has(p.id))) {
      // 有功能分析結果：只附引用的頁面；先附每頁的 Desktop，配額還有剩再附 Mobile
      const picked = cand.filter((p) => cited.has(p.id));
      const devs = (p) => ['desktop', 'mobile'].filter((d) => p.shots[d]).concat(Object.keys(p.shots).filter((d) => !['desktop', 'mobile'].includes(d)));
      slots = [...picked.map((p) => [p, devs(p)[0]]), ...picked.flatMap((p) => devs(p).slice(1).map((d) => [p, d]))];
    } else {
      for (const p of cand) if (!seenCat.has(p.category)) { seenCat.add(p.category); order.push(p); }
      for (const p of cand) if (!order.includes(p)) order.push(p);
      slots = order.flatMap((p) => ['desktop', 'mobile'].filter((d) => p.shots[d]).concat(Object.keys(p.shots).filter((d) => !['desktop', 'mobile'].includes(d))).map((d) => [p, d]));
    }
    let used = 0;
    for (const [p, device] of slots) {
      if (used >= per || n >= maxImages || !store) break;
      let buf; try { buf = await store.download(p.shots[device]); } catch { continue; }
      const [t] = await screenshotTiles(buf, device, { maxTiles: 1 }).catch(() => []);
      if (!t) continue;
      const ref = `I${++n}`; idOf.set(ref, { siteId: s.id, pageId: p.id, device });
      content.push({ type: 'input_text', text: `\n[截圖 ${ref}] ${s.name}・${cut(p.title?.split(/[｜|]/)[0] || p.path, 20)}（${p.path}，${p.category}）・${device === 'mobile' ? 'Mobile' : 'Desktop'}${p.source === 'manual' ? '・使用者上傳' : ''}` });
      content.push({ type: 'input_image', image: t.dataUrl, detail: 'high' });
      est += estimateImageTokens(t); tiles++; used++;
    }
  }
  if (!tiles) return { ...base, insufficient: '沒有可用的截圖' };
  const siteName = Object.fromEntries(sites.map((s) => [s.id, s.name]));
  const clean = (t, len) => cut(cleanText(String(t || ''), pagesById).replace(/\bI\d{1,2}\b/g, '').replace(/[（(]\s*[)）]/g, ''), len);
  const evOf = (refs) => { const seen = new Set(); return (refs || []).map((r) => idOf.get(String(r).trim().toUpperCase())).filter((e) => e && !seen.has(`${e.pageId}#${e.device}`) && seen.add(`${e.pageId}#${e.device}`)).slice(0, 6); };
  const sitesOf = (ev) => [...new Set(ev.map((e) => siteName[e.siteId]).filter(Boolean))];

  return {
    ...base, input: [{ role: 'user', content }], estInputTokens: est, gaps, meta: { pages: [...new Set([...idOf.values()].map((e) => e.pageId))], tiles },
    postProcess: (o) => {
      let downgraded = 0;
      // 功能：代號不重複；observed 沒有有效依據 → ai
      const fkeys = new Set(); const features = [];
      for (const f of o.features || []) {
        const key = String(f.key || '').trim().toUpperCase() || `F${features.length + 1}`; if (fkeys.has(key) || !f.name) continue; fkeys.add(key);
        const evidence = evOf(f.shots);
        const source = f.source === 'observed' && evidence.length ? 'observed' : 'ai';
        if (f.source === 'observed' && source === 'ai') downgraded++;
        features.push({ key, group: clean(f.group, 12) || '其他', name: clean(f.name, 16), desc: clean(f.desc, 80), level: LEVELS.includes(f.level) ? f.level : '輔助', source,
          evidence: source === 'observed' ? evidence : [], sites: source === 'observed' ? sitesOf(evidence) : [], merged: source === 'observed' ? (f.merged || []).map((t) => clean(t, 40)).filter(Boolean).slice(0, 3) : [] });
      }
      const featureByKey = new Map(features.map((f) => [f.key, f]));
      // 流程：節點代號不重複；連線兩端必須存在；確保起點與終點；判斷節點至少 2 條分支
      const flows = [];
      for (const fl of o.flows || []) {
        const ids = new Set(); const nodes = [];
        for (const nd of (fl.nodes || []).slice(0, 40)) {
          const id = String(nd.id || '').trim(); if (!id || ids.has(id)) continue; ids.add(id);
          const feature = nd.feature && featureByKey.has(String(nd.feature).trim().toUpperCase()) ? String(nd.feature).trim().toUpperCase() : null;
          let evidence = evOf(nd.shots);
          if (nd.source === 'observed' && !evidence.length && feature && featureByKey.get(feature).source === 'observed') evidence = featureByKey.get(feature).evidence.slice(0, 3);
          const terminal = nd.type === 'start' || nd.type === 'end';
          const source = terminal ? null : nd.source === 'observed' && evidence.length ? 'observed' : 'ai';
          if (!terminal && nd.source === 'observed' && source === 'ai') downgraded++;
          nodes.push({ id, type: NODE_TYPES.includes(nd.type) ? nd.type : 'action', label: clean(nd.label, 18) || '（未命名）', detail: nd.detail ? clean(nd.detail, 80) : null,
            feature, source, evidence: source === 'observed' ? evidence : [], sites: source === 'observed' ? sitesOf(evidence) : [], pageId: source === 'observed' ? evidence[0]?.pageId || null : null });
        }
        if (nodes.length < 2) continue;
        const seen = new Set();
        const edges = (fl.edges || []).filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to && !seen.has(`${e.from}>${e.to}`) && seen.add(`${e.from}>${e.to}`))
          .map((e, i) => ({ id: `e${i + 1}`, source: e.from, target: e.to, kind: EDGE_KINDS.includes(e.kind) ? e.kind : 'next', label: e.label ? clean(e.label, 12) : null }));
        if (!edges.length) for (let i = 1; i < nodes.length; i++) edges.push({ id: `e${i}`, source: nodes[i - 1].id, target: nodes[i].id, kind: 'next', label: null });
        const fwd = edges.filter((e) => e.kind !== 'back');
        const terminalNode = (id, type, label) => ({ id, type, label, detail: null, feature: null, source: null, evidence: [], sites: [], pageId: null });
        if (!nodes.some((x) => x.type === 'start')) {
          const first = nodes.find((x) => !fwd.some((e) => e.target === x.id)) || nodes[0];
          nodes.unshift(terminalNode('__start', 'start', '開始'));
          edges.unshift({ id: 'e0', source: '__start', target: first.id, kind: 'next', label: null });
        }
        if (!nodes.some((x) => x.type === 'end')) { const last = [...nodes].reverse().find((x) => x.type !== 'start' && !fwd.some((e) => e.source === x.id)) || nodes[nodes.length - 1]; nodes.push(terminalNode('__end', 'end', '完成')); edges.push({ id: `e${edges.length + 1}`, source: last.id, target: '__end', kind: 'next', label: null }); }
        for (const nd of nodes) if (nd.type === 'decision' && edges.filter((e) => e.source === nd.id && e.kind !== 'back').length < 2) nd.type = nd.source === 'observed' ? 'action' : 'system';
        flows.push({ name: clean(fl.name, 16) || `流程 ${flows.length + 1}`, goal: clean(fl.goal, 60), rationale: (fl.rationale || []).map((t) => clean(t, 60)).filter(Boolean).slice(0, 4), nodes, edges,
          evidence: nodes.flatMap((x) => x.evidence).slice(0, 12) });
      }
      const principles = (o.principles || []).map((p) => ({ text: noEndPunct(clean(p.text, 20)), reason: clean(p.reason, 32) })).filter((p) => p.text).slice(0, 5);
      const groups = [...new Set(features.map((f) => f.group))];
      return { kind: 'flowplan', summary: clean(o.summary, 70), groups, features, flows, principles, _dropped: downgraded };
    },
  };
}
