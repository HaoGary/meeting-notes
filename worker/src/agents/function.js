// Function Analysis Agent：功能清單、操作流程、表單與互動
// - 功能清單使用固定檢核表（各網站相同項目，方便競品比較）
// - 「有／部分」必須引用頁面；擷取頁面中找不到的功能標為「未發現」，不判定為「沒有」
// - 表單欄位數、必填數由程式從擷取資料計算；AI 只描述問題
import { z } from 'zod';
import { COMMON_RULES, PageRef, cleanDeep, dedupeGaps, knownGapsText } from './common.js';
import { estimateImageTokens, estimateTextTokens, pageBrief, screenshotTiles } from './context.js';
import { sampleGaps, sufficiency } from './evidence.js';
import { isUnverified, stripTypeTags, unverifiedText } from './verify.js';

// 功能判定方式版本：判定規則或功能清單改變時加 1。威脅預警只比對同一版本的分析（不同版本的差異可能來自判定方式，不是網站改版）
export const FUNCTION_METHOD = 1;

// 功能檢核表（通用，適用各產業；舊版為旅遊專用清單）
export const FEATURES = [
  ['站內搜尋', '搜尋'], ['篩選與排序', '搜尋'],
  ['商品／服務詳情', '內容'], ['價格資訊', '內容'], ['最新消息／公告', '內容'],
  ['線上購買／預訂', '轉換'], ['線上付款', '轉換'], ['詢問／聯絡表單', '轉換'], ['優惠／促銷', '轉換'],
  ['會員登入／註冊', '會員'], ['訂單／紀錄查詢', '會員'], ['收藏／比較', '會員'],
  ['即時客服／聊天', '服務'], ['客服電話／門市資訊', '服務'], ['常見問題', '服務'],
  ['評價／口碑', '信任'], ['保障／認證資訊', '信任'],
  ['電子報／社群訂閱', '行銷'], ['App 下載', '行銷'], ['多語系', '行銷'],
];

const Feature = z.object({
  name: z.enum(FEATURES.map(([n]) => n)),
  value: z.enum(['yes', 'partial', 'not_found']).describe('yes＝有；partial＝有但不完整；not_found＝擷取的頁面中未發現'),
  detail: z.string().describe('觀察到的內容，或未發現的說明'),
  evidence: z.array(PageRef).describe('yes 與 partial 必須至少引用 1 頁；not_found 填空陣列'),
});
export const FunctionSchema = z.object({
  summary: z.string().describe('功能面摘要，2–4 句'),
  features: z.array(Feature).describe(`逐一判斷全部 ${FEATURES.length} 個項目`),
  flows: z.array(z.object({
    name: z.string().describe('流程名稱，例如「搜尋並購買商品」「填寫詢問表單」'),
    nodes: z.array(z.object({
      id: z.string().describe('節點代號，例如 n1、n2'),
      type: z.enum(['start', 'step', 'decision', 'end']).describe('start＝開始；step＝操作步驟或頁面；decision＝條件判斷（例如是否登入、是否有出發日期）；end＝結束'),
      label: z.string().describe('節點名稱，12 字以內'),
      detail: z.string().nullable().describe('這一步在頁面上看到的內容，40 字以內；沒有填 null'),
      pageId: z.string().nullable().describe('此步驟對應的擷取頁面；擷取資料中沒有對應頁面時填 null'),
      friction: z.string().nullable().describe('這一步在頁面上實際看到的卡關點，30 字以內；沒有或無法確認填 null（無法確認的寫進流程的 frictions 並標 unverified）'),
    })).describe('流程節點 3–12 個，必須有 1 個 start 與至少 1 個 end'),
    edges: z.array(z.object({
      from: z.string(), to: z.string(),
      label: z.string().nullable().describe('條件分支的說明，例如「已登入」「未登入」「返回修改」；一般順序填 null'),
      kind: z.enum(['next', 'branch', 'back']).describe('next＝下一步；branch＝條件分支；back＝返回前面的步驟'),
    })).describe('節點之間的連線（方向由 from 到 to）'),
    frictions: z.array(z.object({
      text: z.string().describe('卡關點，一句話、40 字以內；不要在文字中寫 observed、unverified'),
      type: z.enum(['observed', 'unverified']).describe('observed＝在截圖或頁面中實際看到的阻礙；unverified＝擷取頁面中看不到、無法確認的步驟或資訊'),
    })).describe('整條流程的卡關點；看不到、無法確認的一律標 unverified，不可當成問題'),
    evidence: z.array(PageRef),
  })).describe('主要操作流程，1–3 條；只描述能從擷取頁面推得的步驟'),
  formIssues: z.array(z.object({ pageId: z.string(), issues: z.array(z.string()) })).describe('各表單的問題（依欄位標籤、必填、送出按鈕判斷）'),
  dataGaps: z.array(z.string()),
});

const INSTRUCTIONS = `你是產品分析師，根據擷取的頁面資料判斷競品網站提供的功能與操作流程。
${COMMON_RULES}
- 功能清單必須逐一判斷全部項目。只有在頁面資料中看到明確證據（按鈕、連結、表單、文字）才能判定 yes 或 partial，並引用該頁。
- 功能清單是適用各產業的通用名稱，請依網站類型對應判斷（例如旅遊網站的行程、課程網站的課程都算「商品／服務詳情」；遊戲官網的預購或平台購買連結算「線上購買／預訂」）。
- 每個功能都要依頁面文字與附上的頁面截圖判定：截圖或文字中看到明確的按鈕、連結、表單、價格等 → yes 或 partial 並引用該頁；看完所有頁面文字與截圖仍找不到 → not_found（畫面顯示為「無」），不要猜測。
- 流程以節點（nodes）與連線（edges）描述：一般步驟用 step，條件判斷用 decision（至少 2 條 branch 連線並寫出條件），可返回前一步時用 back 連線，分支可在後面的節點合併。
- 流程步驟只能使用擷取到的頁面；中間無法確認的步驟 pageId 填 null 並在 frictions（type 標 unverified）或 dataGaps 說明，不要猜測看不到的步驟。
- 卡關點分兩種：observed 只能是截圖或頁面中實際看到的阻礙（例如按鈕被遮擋、必填欄位過多、找不到入口）；「未確認」「無法確認」「證據不足」這類看不到的內容一律標 unverified，它們不是網站的缺點。
- 表單問題只能依提供的欄位資料（欄位數、必填數、標籤、送出文字）判斷。搜尋／篩選類表單本來就常不設必填，不要把「必填 0」列為問題。
- summary 描述觀察到的功能；擷取頁面中未發現的功能寫「未發現」，不要寫「缺少」「沒有」。
- dataGaps 最多 5 條，每條一句。
- 流程節點與連線標籤寫實際看到的步驟，不要寫「假定」「若…」「可能」；看不到的步驟 pageId 填 null 並標 unverified。
- 「來源: 使用者手動上傳的截圖」的頁面沒有原始碼與文字，只能依附上的截圖判斷；依這類頁面得到的判斷，detail 或卡關點文字結尾加註「（依手動截圖）」。
- 標示「[頁面截圖]」的是擷取頁面的畫面截圖；其中註明「文字很少、內容以圖片呈現」的頁面（例如圖片菜單、價目表）只能看截圖判斷，依這類截圖得到的判斷，detail 結尾加註「（依頁面截圖）」。看不清楚的內容不要猜。`;

// 方案 3：文字很少、以圖片為主的頁面（圖片菜單、價目表）改用截圖判斷
export const isImagePage = (p) => p.status === 'done' && p.source !== 'manual' && Object.keys(p.shots || {}).length > 0
  && (p.meta?.media || 0) > 0 && (p.meta?.textLength ?? String(p.text_excerpt || '').length) < 300;

// 其他頁面也附截圖，讓 AI 依畫面判定功能（按鈕、浮動選單、圖片中的文字）；依頁面類型挑選，每站最多 maxShots 張（含圖片頁）
const SHOT_ORDER = ['home', 'detail', 'listing', 'search', 'form', 'contact', 'auth', 'other', 'article', 'about'];
// 補充用的頁面截圖（文字資料已完整的頁面）的寬度：預設 1024（原解析度）
// 0.42.0 曾改為 768，實測每次分析只省約 US$0.01，且出現認證標章判定變差，0.42.2 起調回 1024；
// 仍保留環境變數 FUNCTION_SHOT_WIDTH（512–1024）供日後測試
export const SUPPORT_SHOT_WIDTH = Math.min(1024, Math.max(512, Number(process.env.FUNCTION_SHOT_WIDTH) || 1024));

export async function buildFunctionSpec({ site, pages, devices, store, model, maxOutputTokens = 8000, maxManualShots = 4, maxPageShots = 3, maxShots = 8 }) {
  const sitePages = pages.filter((p) => p.site_id === site.id);
  const pagesById = new Map(sitePages.map((p) => [p.id, p]));
  const base = { agent: 'function', siteId: site.id, model, maxOutputTokens, schema: FunctionSchema, instructions: INSTRUCTIONS,
    evidenceFields: [], evidenceScope: { siteIds: [site.id] }, pagesById };
  const insufficient = sufficiency('function', sitePages, { devices });
  if (insufficient) return { ...base, insufficient };
  const gaps = sampleGaps(sitePages);
  const done = sitePages.filter((p) => p.status === 'done').sort((a, b) => a.depth - b.depth);
  // 表單：去掉 0 欄位的表單；同樣欄位＋送出文字的表單（例如每頁都有的登入框）只保留第一次出現
  const formSeen = new Set();
  const forms = done.flatMap((p) => (p.meta?.formsDetail || []).map((f) => ({ pageId: p.id, path: p.path, title: p.title, ...f })))
    .filter((f) => { if (!(f.fields > 0)) return false; const k = `${(f.labels || []).join('|')}#${f.submit || ''}#${f.fields}`; if (formSeen.has(k)) return false; formSeen.add(k); return true; });
  const text = [`網站：${site.name}（${site.origin}）`, knownGapsText(gaps),
    `功能檢核表：${FEATURES.map(([n, c]) => `${n}（${c}）`).join('、')}`,
    ...done.slice(0, 30).map((p) => `\n── 頁面 ──\n${pageBrief(p, { textChars: 500, headings: 10 })}`)].join('\n');
  const known = new Set(done.map((p) => p.id));
  // 手動上傳的截圖：沒有文字資料，附上截圖讓模型判斷（每站最多 4 張）
  const content = [{ type: 'input_text', text }]; let est = estimateTextTokens(INSTRUCTIONS + text) + 100; let tiles = 0;
  for (const p of done.filter((x) => x.source === 'manual').slice(0, maxManualShots)) {
    const device = Object.keys(p.shots || {})[0]; if (!device || !store) continue;
    let buf; try { buf = await store.download(p.shots[device]); } catch { gaps.push(`手動截圖「${p.title || p.path}」無法讀取`); continue; }
    const [t] = await screenshotTiles(buf, device, { maxTiles: 1 }).catch(() => []);
    if (!t) continue;
    content.push({ type: 'input_text', text: `[手動上傳截圖] pageId=${p.id} device=${device}${p.meta?.note ? ` 說明：${p.meta.note}` : ''}` });
    content.push({ type: 'input_image', image: t.dataUrl, detail: 'high' });
    est += estimateImageTokens(t); tiles++;
  }
  const imagePages = new Set();
  for (const p of done.filter(isImagePage).slice(0, maxPageShots)) {
    const device = (p.shots.desktop && 'desktop') || Object.keys(p.shots)[0]; if (!store) break;
    let buf; try { buf = await store.download(p.shots[device]); } catch { gaps.push(`頁面截圖「${p.title || p.path}」無法讀取`); continue; }
    const [t] = await screenshotTiles(buf, device, { maxTiles: 1 }).catch(() => []);
    if (!t) continue;
    content.push({ type: 'input_text', text: `[頁面截圖] pageId=${p.id} ${p.path} 文字很少、內容以圖片呈現` });
    content.push({ type: 'input_image', image: t.dataUrl, detail: 'high' });
    est += estimateImageTokens(t); tiles++; imagePages.add(p.id);
  }
  const shotPages = new Set(imagePages);
  const rank = (p) => { const i = SHOT_ORDER.indexOf(p.category); return (i < 0 ? SHOT_ORDER.length : i) * 10 + (p.depth || 0); };
  const rest = done.filter((p) => p.source !== 'manual' && !imagePages.has(p.id) && Object.keys(p.shots || {}).length).sort((a, b) => rank(a) - rank(b));
  // 每種頁面類型先取 1 張，再依序補滿
  const picked = []; const seenCat = new Set();
  for (const p of rest) if (!seenCat.has(p.category)) { seenCat.add(p.category); picked.push(p); }
  for (const p of rest) if (!picked.includes(p)) picked.push(p);
  for (const p of picked) {
    if (shotPages.size >= maxShots || !store) break;
    const device = (p.shots.desktop && 'desktop') || Object.keys(p.shots)[0];
    let buf; try { buf = await store.download(p.shots[device]); } catch { continue; }
    const [t] = await screenshotTiles(buf, device, { maxTiles: 1, tileWidth: SUPPORT_SHOT_WIDTH }).catch(() => []);
    if (!t) continue;
    content.push({ type: 'input_text', text: `[頁面截圖] pageId=${p.id} ${p.path}` });
    content.push({ type: 'input_image', image: t.dataUrl, detail: 'high' });
    est += estimateImageTokens(t); tiles++; shotPages.add(p.id);
  }
  return {
    ...base, input: [{ role: 'user', content }], estInputTokens: est, gaps,
    meta: { pages: done.map((p) => p.id), tiles, imagePages: [...imagePages], shotPages: [...shotPages] },
    postProcess: (out) => {
      const o = cleanDeep(out, pagesById);
      let dropped = 0;
      // 功能：引用無效的 yes／partial 改為 not_found（不可沒有依據就說「有」）
      const byName = new Map(o.features.map((f) => [f.name, f]));
      const features = FEATURES.map(([name, category]) => {
        const f = byName.get(name);
        if (!f) return { name, category, value: 'not_found', detail: '模型未回報', evidence: [] };
        const ev = (f.evidence || []).filter((e) => known.has(e.pageId));
        if (f.value !== 'not_found' && !ev.length) { dropped++; return { name, category, value: 'not_found', detail: `${f.detail}（沒有有效依據，改為未發現）`, evidence: [] }; }
        // 依據含手動上傳的截圖：程式加註「（依手動截圖）」，不依賴模型是否照做
        const manual = ev.some((e) => pagesById.get(e.pageId)?.source === 'manual');
        const browser = manual && ev.every((e) => pagesById.get(e.pageId)?.source !== 'manual' || pagesById.get(e.pageId)?.meta?.capture === 'browser');
        let detail = manual && f.value !== 'not_found' && !/依手動截圖|依瀏覽器擷取/.test(f.detail) ? `${f.detail}（${browser ? '依瀏覽器擷取' : '依手動截圖'}）` : f.detail;
        if (!manual && f.value !== 'not_found' && ev.some((e) => imagePages.has(e.pageId)) && !/依頁面截圖/.test(detail)) detail = `${detail}（依頁面截圖）`;
        return { name, category, value: f.value, detail, evidence: f.value === 'not_found' ? [] : ev };
      });
      // 流程：步驟的 pageId 必須存在；整條流程至少要有 1 個有效頁面
      const flows = o.flows.map((fl) => normalizeFlow(fl, known)).filter((fl) => { if (fl && fl.evidence.length) return true; dropped++; return false; });
      // 表單：數字由程式提供
      // 表單問題：「必填 0」是程式提供的數字不算問題；「無法判斷」屬於資料缺口，不列為問題
      // 擷取不到送出後畫面等「看不到」的內容不是表單問題，移到未驗證項目
      const unverified = [];
      const realIssue = (t) => { if (!t || /必填(數)?\s*(為|標示)?\s*0|非必填|沒有必填|無必填/.test(t)) return false; if (isUnverified(t)) { unverified.push(unverifiedText(t)); return false; } return true; };
      const issuesOf = new Map(o.formIssues.filter((x) => known.has(x.pageId)).map((x) => [x.pageId, x.issues.filter(realIssue)]));
      const formsOut = forms.slice(0, 10).map((f) => ({ name: f.title?.split(/[｜|：:–—]| - /)[0]?.trim() || f.path, pageId: f.pageId, fields: f.fields, required: f.required, submit: f.submit || null, issues: issuesOf.get(f.pageId) || [] }));
      // inputPages：本次判定看到的頁面（威脅偵測用來區分「競品改版」與「擷取範圍變化」）
      return { method: FUNCTION_METHOD, inputPages: done.map((p) => p.id), summary: o.summary.replace(/缺少/g, '未發現'), features, flows, forms: formsOut, unverified: [...new Set(unverified)].slice(0, 4), dataGaps: dedupeGaps(o.dataGaps, gaps), _dropped: dropped };
    },
  };
}

// 流程圖資料整理（結構化 JSON，前端用 React Flow 動態繪製）
// - 節點代號不可重複；連線兩端必須是存在的節點；頁面必須是擷取成功的頁面，否則改為 null
// - 保證有開始與結束節點；同時產生 steps／stepPages（依順序的步驟清單）給舊畫面與報告使用
const cutText = (t, n) => { const s = String(t || '').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
export function normalizeFlow(fl, known) {
  const nodes = []; const ids = new Set();
  for (const n of (fl.nodes || []).slice(0, 16)) {
    const id = String(n.id || '').trim(); if (!id || ids.has(id)) continue;
    ids.add(id);
    nodes.push({ id, type: ['start', 'step', 'decision', 'end'].includes(n.type) ? n.type : 'step', label: cutText(n.label, 20) || '（未命名）',
      detail: n.detail ? cutText(n.detail, 80) : null, pageId: n.pageId && known.has(n.pageId) ? n.pageId : null, friction: n.friction ? cutText(n.friction, 50) : null });
  }
  if (nodes.length < 2) return null;
  const seen = new Set();
  const edges = (fl.edges || []).filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to).filter((e) => { const k = `${e.from}>${e.to}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .map((e, i) => ({ id: `e${i + 1}`, source: e.from, target: e.to, label: e.label ? cutText(e.label, 12) : null, kind: ['next', 'branch', 'back'].includes(e.kind) ? e.kind : 'next' }));
  // 開始／結束：沒有標示時，以沒有進入連線的第一個節點當開始、沒有離開連線的最後一個節點當結束
  const fwd = edges.filter((e) => e.kind !== 'back');
  if (!nodes.some((n) => n.type === 'start')) { const n = nodes.find((x) => !fwd.some((e) => e.target === x.id)) || nodes[0]; if (n.type === 'step') n.type = 'start'; }
  if (!nodes.some((n) => n.type === 'end')) { const n = [...nodes].reverse().find((x) => !fwd.some((e) => e.source === x.id)); if (n && n.type === 'step') n.type = 'end'; }
  // 沒有任何連線時，依節點順序串接
  if (!edges.length) for (let i = 1; i < nodes.length; i++) edges.push({ id: `e${i}`, source: nodes[i - 1].id, target: nodes[i].id, label: null, kind: 'next' });
  // 依順序的步驟清單（從開始節點沿著非返回的連線走訪）
  const order = []; const visit = new Set(); const start = nodes.find((n) => n.type === 'start') || nodes[0];
  const queue = [start.id];
  while (queue.length) { const id = queue.shift(); if (visit.has(id)) continue; visit.add(id); order.push(id); for (const e of edges) if (e.source === id && e.kind !== 'back') queue.push(e.target); }
  for (const n of nodes) if (!visit.has(n.id)) order.push(n.id);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // 卡關點：observed 才是問題；unverified 或含「無法確認」等字眼的移到 unverified（舊資料為字串陣列）
  const observed = []; const unverified = [];
  for (const f of fl.frictions || []) {
    const raw = String(typeof f === 'string' ? f : f?.text || '').trim(); if (!raw) continue;
    const text = stripTypeTags(raw);
    ((typeof f === 'object' && f?.type === 'unverified') || isUnverified(raw) ? unverified : observed).push(text);
  }
  for (const n of nodes) if (n.friction) { const t = stripTypeTags(n.friction); if (isUnverified(n.friction)) { unverified.push(`${n.label}：${t}`); n.friction = null; } else { n.friction = t; observed.push(`${n.label}：${t}`); } }
  const frictions = [...new Set(observed)].slice(0, 6);
  const evidence = [...new Set([...(fl.evidence || []).map((e) => e.pageId), ...nodes.map((n) => n.pageId)])].filter((id) => id && known.has(id));
  return { name: cutText(fl.name, 30), nodes, edges, steps: order.map((id) => byId.get(id).label), stepPages: order.map((id) => byId.get(id).pageId), frictions, unverified: [...new Set(unverified.map((t) => unverifiedText(t)))].slice(0, 3), evidence };
}
