// 報告 Agent：整合各分析模組結果做二次分析（去重、找關聯、提煉重點），產生綜合報告
// - 輸入：比較（我方優缺點、關鍵差異、功能差距）、改善建議、市場洞察（指標與機會）、威脅（含相關事件與新聞）、資料限制
// - 每項輸入有來源編號（C／H／G／O／D／P／T／E）；AI 只能引用這些編號，不能自己產生事實或數字
// - 程式負責：來源驗證（fact／inference／hypothesis 依來源降級）、數字檢查、跨段落去重、重要性排序、補上未引用的高風險威脅、行動優先順序與急迫性
import { z } from 'zod';
import { briefText, profileText, cleanText } from './common.js';
import { positioningText } from './positioning.js';
import { aiHidden, monthWithTrend } from './market.js';
import { estimateTextTokens } from './context.js';

const LV = { high: '高', medium: '中', low: '低' };
const ref = z.array(z.string()).describe('引用的來源編號（例如 C1、O2、D3、T1），至少 1 個');
const basis = z.enum(['fact', 'inference', 'hypothesis']).describe('fact＝來源直接寫出的事實；inference＝綜合多個來源的判斷；hypothesis＝證據不足、需要驗證的假設');
// 0.43.0：統一為 5 段（核心結論、關鍵洞察、我方機會、潛在風險、行動建議）；移除一句話結論、核心發現、優劣勢、綜合結論與下一步（與其他段落重複）
export const ReportSchema = z.object({
  conclusion: z.string().describe('核心結論：本次分析最重要的判斷，1–2 句、90 字以內；寫局勢與最該處理的一件事，不逐站介紹'),
  insights: z.array(z.object({
    title: z.string().describe('重點名稱，14 字以內'),
    point: z.string().describe('發現：跨競品比較或交叉多個來源後看到的關鍵差異、趨勢或缺口，60 字以內'),
    soWhat: z.string().describe('為何值得關注：對我方產品、競爭力或使用者體驗的影響，50 字以內；不可重述發現'),
    basis, refs: ref,
  })).describe('1–5 則，只留有決策價值的；依重要性排序；三站都有的共通功能、常識性內容不要寫'),
  opportunities: z.array(z.object({
    title: z.string().describe('機會名稱，14 字以內'),
    detail: z.string().describe('值得投入或建立差異化的方向與依據，60 字以內（可延伸我方優勢或補上市場缺口）'),
    basis, refs: ref,
  })).describe('0–3 項；與關鍵洞察重複的不要再寫'),
  risks: z.array(z.object({
    title: z.string().describe('風險名稱，14 字以內'),
    detail: z.string().describe('需要優先關注的競爭威脅或我方落後項目，以及可能的影響，60 字以內'),
    basis, refs: ref,
  })).describe('0–3 項；與關鍵洞察重複的不要再寫'),
  actions: z.array(z.object({
    title: z.string().describe('行動，動詞開頭，18 字以內'),
    why: z.string().describe('對應哪個洞察、機會或風險（解決什麼），35 字以內'),
    metric: z.string().describe('成效指標：要看的具體指標，20 字以內'),
    refs: ref,
  })).describe('1–5 項；優先引用既有改善建議（O 編號），相似的合併；不要寫優先級'),
});

const INSTRUCTIONS = `你是資深市場分析師兼產品策略顧問，要把各分析模組的結果做二次分析，產出給主管做決策的總結。
總結不是前面內容的摘要：要跨競品比較、交叉不同來源（比較、改善建議、市場、口碑、威脅），只留下有決策價值的重點。
規則（必須遵守）：
- 只能使用輸入的來源（每項都有編號），不可加入新的事實、數字、品牌印象或外部資訊；不可為了補齊數量而捏造需求或競品缺點，沒有就少寫。
- 每一項都要在 refs 寫出依據的來源編號；文字中不要寫編號。
- 去重：同一件事只寫在一個段落（洞察、機會、風險擇一）；行動建議可以對應它們，但不要重述內容。
- 過濾：三站都有的共通功能、常識、單純描述現象而沒有影響的內容不要寫。
- 每則洞察、機會、風險都要說明為何值得關注與可能的影響，不只描述現象。
- 標示 basis：fact 只能是來源直接寫出的內容；綜合多個來源得出的判斷是 inference；只有單一來源、「未發現」類來源或 AI 推論支持時寫 hypothesis。
- 功能差距與「未發現」類來源只代表擷取頁面中未見，不等於網站沒有；寫成「擷取頁面未見…」。
- 消費者口碑（V 編號）的來源數是文章數，不是評論數或市場比例；標示「單一來源」的主題不可寫成多數消費者的看法，也不可單獨證明我方網站的功能缺失。
- 改善建議標示的類型要照實沿用：潛在缺點是待確認，策略差異不寫成缺點；標示「延續優勢」的是我方做得好的地方，可寫在機會，不放進行動。
- 威脅只依系統計算的風險等級判斷急迫性，不可把低風險的一般動態寫成重大威脅。
- 有使用者的分析說明時，總結以說明的主題為主；標示「其他」的來源（主題以外）不要放進核心結論、洞察與前段行動。
- 數字只能照抄來源中的數字，不可自己計算或估計；人口指標只能說明潛在客群住在哪裡與年齡結構，不可寫成需求或市場規模。
- 資料限制（例如某競品資料不足）會由系統列出，不用在結論中重複。
- 沒有標示我方網站（市場研究）時，不可出現「我方」，改寫成各網站或業界的做法。
- 文字精簡、直接，不寫背景說明與套話；一律使用繁體中文。`;

const CODE = /(?<![A-Za-z0-9])([CGHOPDTEV])(\d{1,2})(?![A-Za-z0-9])/g;
const stripCodes = (t) => String(t || '').replace(/[（(]\s*(?:見|依據|來源)?\s*[CGHOPDTEV]\d{1,2}(?:\s*[、,，/／及和與]\s*[CGHOPDTEV]\d{1,2})*\s*[)）]/g, '').replace(CODE, '').replace(/\s{2,}/g, ' ').replace(/\s+([，。、；：])/g, '$1').trim();
const NUM = /\d[\d,.]*\s*(%|％|億|萬|元|家|張|倍|成|天|個|項)?/g;
const numbersIn = (t) => (String(t || '').match(NUM) || []).map((x) => x.replace(/\s|,/g, '').replace(/[%％]$/, ''));
const FACT_KINDS = ['C', 'H', 'G', 'D', 'E', 'O'];
const RANK = { P0: 0, P1: 1, P2: 2 };
const COST = { 低: 0, 中: 1, 高: 2 };

// 「未發現」類來源的結論要保留前提：只在擷取頁面中未見，不等於網站沒有
const NOT_FOUND = /未發現|未見|未擷取|未看到|未顯示/;
export const keepNotFound = (t) => {
  if (NOT_FOUND.test(t)) return t;
  const m = String(t).match(/^(缺少|缺乏|沒有|欠缺|未提供|無)(.+)$/);
  return m ? `擷取頁面未見${m[2]}` : t; // 不是「我方缺少」的寫法（例如描述競品做得好）：不改寫
};

// 主題判斷（有分析說明時）：比較類來源（C／H／G）與說明沒有共同的關鍵詞 → 主題以外
// 主題詞＝分析說明＋主題內改善建議（AI 已判斷）的標題；動詞、通用詞不算
const STOP = new Set(['分析', '析目', '目前', '前的', '頁的', '的搜', '尋功', '功能', '網站', '我方', '競品', '服務', '提供', '內容', '資訊', '整體',
  '強化', '補強', '保留', '留並', '並凸', '凸顯', '顯多', '呈現', '串接', '接搜', '尋到', '到詳', '補上', '補齊', '提升', '優化', '加入', '新增', '入口', '完整', '頁面', '設計', '調整', '改善', '確認']);
const grams = (t) => { const x = String(t || '').replace(/[\s「」（）()、，,。：:；;！？?／/・\-A-Za-z0-9]+/g, ''); const g = new Set(); for (let i = 0; i < x.length - 1; i++) { const k = x.slice(i, i + 2); if (!STOP.has(k)) g.add(k); } return g; };
const onTopic = (brief, text) => { if (!brief.size) return true; for (const k of grams(text)) if (brief.has(k)) return true; return false; };

/**
 * results：各模組結果（compare／optimize／market／master 的 project 資料）；threats：目前的威脅（含最新評分與相關事件）
 */
export function buildReportSpec({ project, sites, results, threats = [], events = [], gaps = null, limitations = [], pagesById, model, maxOutputTokens = 5000 }) {
  const base = { agent: 'report', siteId: null, model, maxOutputTokens, schema: ReportSchema, instructions: INSTRUCTIONS, evidenceFields: [], pagesById, reasoningEffort: 'low' };
  const ok = (d) => (d && !d.insufficient ? d : null);
  const compare = ok(results.compare); const optimize = ok(results.optimize); const market = ok(results.market);
  if (!compare && !optimize?.items?.length) return { ...base, insufficient: '比較與改善建議都沒有完成，無法產生報告' };
  const own = sites.find((s) => s.is_own) || null;
  const briefG = grams(String(project?.description || '').slice(0, 200));
  if (briefG.size) for (const it of results.optimize?.items || []) if (!it.offTopic) for (const g of grams(it.title)) briefG.add(g);
  const off = new Set(); // 主題以外的來源編號（程式判斷）
  const nf = new Set(); // 「擷取頁面未發現」類來源：結論不可寫成「缺少」
  const dMetric = new Map(); // D 編號 → 市場指標（單月年增率檢查）
  const src = new Map(); // code → { kind, text, sources: [...] }
  const add = (kind, text, sources = []) => { const code = `${kind}${[...src.keys()].filter((k) => k[0] === kind).length + 1}`; src.set(code, { kind, text, sources }); return code; };
  const pageSrc = (ev = []) => ev.slice(0, 2).map((e) => ({ type: 'page', pageId: e.pageId, siteId: e.siteId, device: e.device || null }));

  // 比較：我方優缺點（C）、關鍵差異（H）、功能差距（G）
  const lines = [];
  if (compare) {
    const per = own ? compare.perSite?.[own.id] : null;
    if (per) {
      for (const [label, list] of [['我方優點', per.strengths], ['我方缺點', per.weaknesses]]) for (const x of list || []) {
        const t = typeof x === 'string' ? x : x.text; if (!t) continue;
        const code = add('C', `${label}：${t}`, pageSrc(x.evidence)); const o = !onTopic(briefG, t); if (o) off.add(code); if (NOT_FOUND.test(t)) nf.add(code);
        lines.push(`${code}｜${label}${o ? '（其他）' : ''}：${t}`);
      }
    }
    for (const h of (compare.highlights || []).slice(0, 6)) {
      const code = add('H', `${h.title}：${h.detail}`, pageSrc(h.evidence)); const o = !onTopic(briefG, `${h.title}${h.detail}`); if (o) off.add(code);
      lines.push(`${code}｜關鍵差異${o ? '（其他）' : ''}：${h.title}：${h.detail}`);
    }
    if (own) {
      // 功能差距：優先用事實清單的功能差距（附競品頁面依據）；沒有時依比較矩陣
      const list = gaps ? gaps.map((g) => ({ feature: g.feature, text: g.text, evidence: g.evidence || [] }))
        : (compare.matrix || []).filter((x) => x.values?.[own.id] !== 'yes' && sites.some((s) => s.id !== own.id && x.values?.[s.id] === 'yes'))
          .map((m) => ({ feature: m.feature, text: `${m.feature}（${sites.filter((s) => s.id !== own.id && m.values?.[s.id] === 'yes').map((s) => s.name).join('、')}有、我方未發現）`, evidence: [] }));
      for (const g of list.slice(0, 6)) {
        const code = add('G', g.text, pageSrc(g.evidence)); const o = !onTopic(briefG, g.feature); if (o) off.add(code); nf.add(code);
        lines.push(`${code}｜功能差距${o ? '（其他）' : ''}：${g.text}`);
      }
    }
    // 比較摘要不再傳入：內容與上方 C／H／G 來源重複（減少 Token）
  }
  // 改善建議（O）：沿用 Optimize 的優先級、影響、成本；主題以外標示「其他」
  const oByCode = new Map();
  for (const it of (optimize?.items || []).slice(0, 10)) {
    const code = add('O', it.title, pageSrc(it.ownEvidence || it.evidence));
    oByCode.set(code, it);
    if (it.offTopic) off.add(code);
    if (NOT_FOUND.test(it.current || it.problem || '') || it.defectType === '潛在缺點') nf.add(code); // 待確認的建議：引用它的結論一律為待驗證
    lines.push(`${code}｜改善建議${it.offTopic ? '（其他）' : ''}${it.keep ? '（延續優勢）' : it.defectType ? `（${it.defectType}）` : ''}｜${it.priority}｜影響${it.impact || '—'}｜成本${it.cost || '—'}｜${it.title}：${it.current || it.problem || ''}${it.competitor ? `；競品：${it.competitor}` : ''}`);
  }
  // 市場機會（P）、口碑主題（V）的編號：市場章節由程式直接帶入原文，不由 AI 重寫
  const pPush = (x, code) => code; const vCodeOf = new Map(); const weakV = new Set(); // weakV：單一來源或只有業界觀點的口碑主題
  // 市場（D 指標、P 機會）
  if (market) {
    for (const m of (market.metrics || []).filter((x) => !aiHidden(x)).slice(0, 20)) {
      const code = add('D', `${m.industry}・${m.label} ${m.text}`, [{ type: 'metric', label: `${m.industry}・${m.label}`, text: m.text, source: m.source || '財政部' }]);
      dMetric.set(code, m);
      lines.push(`${code}｜市場指標｜${m.industry}・${m.label}｜${m.text}${m.period ? `（${m.period}）` : ''}`);
    }
    // 消費者口碑（V）：主題、來源數、觀點；依據為來源連結（公開評論）
    const voc = market.voc; const vItems = new Map((voc?.items || []).map((x) => [x.code, x]));
    for (const t of (voc?.themes || []).slice(0, 8)) {
      vCodeOf.set(t.id, `V${vCodeOf.size + 1}`);
      const samples = t.samples.map((c) => vItems.get(c)).filter(Boolean);
      const code = add('V', `${t.topic}：${samples.map((x) => x.point).filter(Boolean).join('；')}`, samples.slice(0, 3).map((x) => ({ type: 'link', url: x.url, title: x.title, domain: x.domain })));
      if (!t.multi) weakV.add(code);
      lines.push(`${code}｜消費者口碑${t.multi ? '' : t.sources ? '（單一來源）' : '（只有業界觀點）'}｜${t.topic}｜消費者心得 ${t.sources}（負面 ${t.negative}、正面 ${t.positive}）｜業界觀點 ${t.views || 0}｜品牌：${t.brands.map((b) => `${b.name} ${b.sources}`).join('、') || '產業整體'}｜觀點：${samples.map((x) => x.point).filter(Boolean).slice(0, 3).join('；')}`);
    }
    // 口碑結論中的改善機會與未被滿足的需求（AI 推論，依據為 V 主題）
    for (const x of (voc?.insights || []).filter((y) => ['改善機會', '未被滿足的需求'].includes(y.kind)).slice(0, 2)) {
      const refs = (x.refs || []).map((r) => vCodeOf.get(r)).filter(Boolean);
      if (refs.length) lines.push(`口碑結論（AI 推論${x.weak ? '，證據較弱' : ''}）｜${x.kind}｜${x.text}｜依據 ${refs.join('、')}`);
    }
    for (const x of (market.opportunities || []).slice(0, 4)) lines.push(`${pPush(x, add('P', `${x.title}：${x.detail}`, (x.metrics || []).map((m) => ({ type: 'metric', label: m.label, text: m.text, source: String(m.label).startsWith('全國人口') ? '內政部戶政司' : '財政部' }))))}｜市場機會（AI 推論）｜${x.title}：${x.detail}`);
    for (const w of market.warnings || []) lines.push(`資料限制：${w}`);
  }
  // 威脅（T）與相關事件（E）
  const evById = new Map(events.map((e) => [e.id, e]));
  const tByCode = new Map();
  for (const t of threats.slice().sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 6)) {
    const evs = (t.eventIds || []).map((id) => evById.get(id)).filter(Boolean).slice(0, 3);
    const evCodes = evs.map((e) => {
      const n = e.evidence?.find((x) => x.url) || null;
      return add('E', e.title, n ? [{ type: e.source_key === 'tavily_news' ? 'news' : 'link', url: n.url, domain: n.domain || null, title: e.title }] : []);
    });
    const code = add('T', `${t.name}（${LV[t.level] || ''}風險）`, [{ type: 'threat', name: t.name, level: t.level, score: t.score }]);
    tByCode.set(code, t);
    lines.push(`${code}｜威脅｜${LV[t.level] || ''}風險 ${t.score ?? ''}｜${t.status === 'confirmed' ? '已確認' : '潛在'}｜${t.name}：${t.impactText || ''}${evCodes.length ? `｜相關事件：${evCodes.join('、')}` : ''}`);
    evs.forEach((e, i) => lines.push(`${evCodes[i]}｜事件｜${String(e.occurred_at || '').slice(0, 10) || '日期不明'}｜${e.source_key === 'tavily_news' ? `新聞（${e.evidence?.[0]?.domain || '媒體'}）` : '網站或市場數據'}｜${e.title}`));
  }
  const text = [
    `專案：${project.name}`,
    briefText(project), profileText(project),
    positioningText(ok(results.positioning)) ? `品牌與產品定位（系統整理，供判斷建議是否符合我方定位；不是來源清單，不可引用）：\n${positioningText(ok(results.positioning))}` : null,
    `網站：${sites.map((s) => `${s.name}${s.is_own ? '（我方）' : ''}`).join('、')}`,
    `資料限制：${limitations.length ? limitations.slice(0, 6).join('；') : '無'}`,
    `來源清單：\n${lines.join('\n')}`,
  ].filter(Boolean).join('\n\n');

  const clean = (t) => stripCodes(cleanText(String(t || ''), pagesById));
  const valid = (refs) => [...new Set((refs || []).map((r) => String(r).trim().toUpperCase()).filter((r) => src.has(r)))];
  const sourcesOf = (codes) => {
    const out = []; const seen = new Set();
    for (const c of codes) for (const s of src.get(c).sources) { const k = JSON.stringify([s.type, s.pageId, s.url, s.label, s.name]); if (!seen.has(k)) { seen.add(k); out.push(s); } }
    return out.slice(0, 4);
  };
  // 數字只能來自引用來源的文字
  const numbersOk = (texts, codes) => { const allowed = codes.map((c) => src.get(c).text.replace(/\s|,/g, '')).join('|'); return texts.every((t) => numbersIn(t).every((n) => allowed.includes(n))); };
  let dropped = 0;
  const item = (x, fields) => {
    const codes = monthWithTrend(valid(x.refs), (c) => dMetric.get(c) || null); // 單月年增率不能單獨作為依據
    const t = Object.fromEntries(fields.map((f) => [f, clean(x[f])]));
    if (!codes.length || fields.some((f) => !t[f]) || !numbersOk(Object.values(t), codes)) { dropped++; return null; }
    return { ...t, refs: codes, sources: sourcesOf(codes) };
  };
  const urgencyOf = (codes) => {
    const ts = codes.map((c) => tByCode.get(c)).filter(Boolean);
    if (ts.some((t) => t.level === 'high')) return 'high';
    if (ts.some((t) => t.level === 'medium')) return 'medium';
    return ts.length ? 'low' : null;
  };

  return {
    ...base, input: [{ role: 'user', content: [{ type: 'input_text', text }] }],
    estInputTokens: estimateTextTokens(INSTRUCTIONS + text) + 300, meta: { sources: src.size, tiles: 0, pages: [] },
    postProcess: (o) => {
      dropped = 0;
      const offOnly = (r) => r.refs.every((c) => off.has(c));
      const nfOnly = (x) => x.refs.length > 0 && x.refs.every((c) => nf.has(c) || c[0] === 'H') && x.refs.some((c) => nf.has(c));
      // 證據驗證：fact 必須引用事實類來源；只有「未發現」、單一來源口碑或 AI 市場推論支持的一律為 hypothesis
      const weakOnly = (r) => r.refs.every((c) => nf.has(c) || c[0] === 'P' || (c[0] === 'V' && weakV.has(c)) || c[0] === 'H');
      const basisOf = (x, r) => {
        if (weakOnly(r) && r.refs.some((c) => c[0] !== 'H')) return 'hypothesis';
        if (x.basis === 'hypothesis') return 'hypothesis';
        return x.basis === 'fact' && r.refs.some((c) => FACT_KINDS.includes(c[0])) && !nfOnly(r) ? 'fact' : 'inference';
      };
      // 重要性：威脅等級、改善建議優先級、跨來源數量（比較／改善建議／市場與口碑／威脅）
      const GROUP = { C: 'cmp', G: 'cmp', H: 'cmp', O: 'opt', D: 'mkt', P: 'mkt', V: 'mkt', T: 'thr', E: 'thr' };
      const weightOf = (c) => {
        if (c[0] === 'T') return { high: 4, medium: 2, low: 0.5 }[tByCode.get(c)?.level] ?? 0.5;
        if (c[0] === 'O') { const it = oByCode.get(c); return ({ P0: 3, P1: 2, P2: 1 }[it?.priority] ?? 1) + (it?.defectType === '已確認缺點' ? 1 : 0) - (it?.offTopic ? 1.5 : 0); }
        if ('CGH'.includes(c[0])) return off.has(c) ? 0.2 : 1;
        return 0.5;
      };
      const scoreOf = (r) => r.refs.reduce((n, c) => n + weightOf(c), 0) + (new Set(r.refs.map((c) => GROUP[c[0]])).size - 1);
      const take = (list, fields, max) => (list || []).map((x) => {
        const r = item(x, fields); if (!r || offOnly(r)) { if (r) dropped++; return null; }
        const t = { ...r, basis: basisOf(x, r) };
        for (const f of fields) if (nfOnly(r)) t[f] = keepNotFound(t[f]);
        return { ...t, score: scoreOf(r), urgency: urgencyOf(r.refs) };
      }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, max + 2);
      // 跨段落去重：引用來源大幅重疊，或標題有共同關鍵詞且共用核心來源（比較、改善建議、威脅）→ 視為同一件事，保留先出現的段落
      const CORE = /^[CGHOT]/;
      const kw = (t) => grams(t);
      const same = (a, b) => {
        const A = new Set(a.refs); const inter = b.refs.filter((c) => A.has(c)).length;
        if (inter / new Set([...a.refs, ...b.refs]).size >= 0.5) return true;
        const ka = kw(a.title); const sharedKw = [...kw(b.title)].some((g) => ka.has(g));
        return sharedKw && b.refs.some((c) => CORE.test(c) && A.has(c));
      };
      const kept = [];
      const dedupe = (list, max) => { const out = []; for (const x of list) { if (kept.some((k) => same(k, x))) { dropped++; continue; } kept.push(x); out.push(x); if (out.length >= max) break; } return out; };
      const insights = dedupe(take(o.insights, ['title', 'point', 'soWhat'], 5), 5);
      const risks = dedupe(take(o.risks, ['title', 'detail'], 3), 3);
      // 高風險威脅一定要出現在總結：洞察與風險都沒有引用時，由程式補上（文字取自威脅預警）
      for (const [code, t] of tByCode) {
        if (t.level !== 'high' || [...insights, ...risks].some((x) => x.refs.includes(code))) continue;
        const detail = String(t.impactText || '').replace(/\*\*/g, '').replace(/^(若確認|若屬實)[，,、\s]*/, '');
        risks.unshift({ title: t.name, detail: detail || '高風險威脅，詳見威脅預警', basis: t.status === 'confirmed' ? 'inference' : 'hypothesis', refs: [code], sources: sourcesOf([code]), score: 4, urgency: 'high', auto: true });
      }
      risks.sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.urgency] ?? 3) - ({ high: 0, medium: 1, low: 2 }[b.urgency] ?? 3) || b.score - a.score);
      const opportunities = dedupe(take(o.opportunities, ['title', 'detail'], 3), 3);
      // 行動建議：優先順序由程式計算 —— 沿用對應改善建議的優先級（取最高）；對應高風險威脅提高一級；主題以外不列 P0 並排在後面
      const actionsAll = (o.actions || []).map((x) => {
        const r = item(x, ['title', 'why', 'metric']); if (!r) return null;
        const os = r.refs.map((c) => oByCode.get(c)).filter(Boolean);
        if (os.length && os.every((it) => it.keep)) { dropped++; return null; } // 延續優勢不是行動
        let p = os.length ? os.map((it) => it.priority || 'P2').sort((a, b) => RANK[a] - RANK[b])[0] : 'P2';
        const urgency = urgencyOf(r.refs);
        const raised = urgency === 'high' && p !== 'P0';
        if (raised) p = p === 'P2' ? 'P1' : 'P0';
        const offTopic = os.length > 0 && os.every((it) => it.offTopic);
        if (p === 'P0' && (offTopic || !os.length)) p = 'P1';
        const cost = os.length ? os.map((it) => it.cost).filter(Boolean).sort((a, b) => COST[b] - COST[a])[0] || null : null;
        return { ...r, priority: p, raised, urgency, cost, offTopic, actionIds: os.map((it) => it.id) };
      }).filter(Boolean);
      const actions = [];
      for (const x of actionsAll) { if (actions.some((k) => same(k, x))) { dropped++; continue; } actions.push(x); }
      let p0 = 0; for (const x of actions) if (x.priority === 'P0' && ++p0 > 3) x.priority = 'P1'; // 與改善建議相同：P0 最多 3 項
      actions.sort((a, b) => (a.offTopic - b.offTopic) || RANK[a.priority] - RANK[b.priority] || (COST[a.cost] ?? 1) - (COST[b.cost] ?? 1));
      const conclusion = clean(o.conclusion);
      const allCodes = [...src.keys()];
      const strip = ({ score, ...x }) => x; // eslint-disable-line no-unused-vars
      return {
        v: 2,
        conclusion: numbersOk([conclusion], allCodes) ? conclusion : '',
        insights: insights.map(strip), opportunities: opportunities.map(strip), risks: risks.map(strip), actions: actions.slice(0, 5),
        limitations: limitations.slice(0, 6), target: own ? { siteId: own.id, name: own.name } : null,
        generatedAt: new Date().toISOString(), _dropped: dropped,
      };
    },
  };
}
