// 報告 Agent：整合各分析模組結果做二次分析（去重、找關聯、提煉重點），產生綜合報告
// - 輸入：比較（我方優缺點、關鍵差異、功能差距）、改善建議、市場洞察（指標與機會）、威脅（含相關事件與新聞）、資料限制
// - 每項輸入有來源編號（C／H／G／O／D／P／T／E）；AI 只能引用這些編號，不能自己產生事實或數字
// - 程式負責：來源驗證（沒有來源的事實降為推論或剔除）、數字檢查、優先順序與急迫性計算、來源連結
import { z } from 'zod';
import { briefText, profileText, cleanText } from './common.js';
import { aiHidden, monthWithTrend } from './market.js';
import { estimateTextTokens } from './context.js';

const LV = { high: '高', medium: '中', low: '低' };
const ref = z.array(z.string()).describe('引用的來源編號（例如 C1、O2、D3、T1），至少 1 個');
export const ReportSchema = z.object({
  headline: z.string().describe('一句話的局勢判斷，60 字以內'),
  findings: z.array(z.object({ text: z.string().describe('發現，50 字以內'), type: z.enum(['fact', 'inference']).describe('fact＝來源直接顯示的事實；inference＝由多個來源推論'), refs: ref })).describe('3–5 項最重要的發現，依重要性排序；不可重複'),
  insights: z.array(z.object({
    title: z.string().describe('洞察標題，16 字以內'),
    finding: z.string().describe('發現：看到什麼，50 字以內'),
    why: z.string().describe('原因：為什麼會這樣，50 字以內；無法從來源判斷時寫「資料不足以判斷原因」'),
    impact: z.string().describe('影響：對我方的意義，50 字以內'),
    refs: ref,
  })).describe('2–4 則；優先寫跨模組的關聯（例如競品動態＋市場季節），不要重述單一發現'),
  strengths: z.array(z.object({ text: z.string().describe('我方相對競品的優勢，40 字以內'), refs: ref })).describe('最多 4 項，合併相似內容'),
  weaknesses: z.array(z.object({ text: z.string().describe('我方相對競品的劣勢，40 字以內'), refs: ref })).describe('最多 4 項，合併相似內容'),
  recommendations: z.array(z.object({
    title: z.string().describe('建議，動詞開頭，18 字以內'),
    solves: z.string().describe('解決什麼問題或掌握什麼機會，40 字以內'),
    refs: ref,
  })).describe('最多 6 項；優先引用既有改善建議（O 編號），相似的合併成一項；不要寫優先級'),
  conclusion: z.object({
    situation: z.string().describe('目前競爭局勢，80 字以內'),
    nextSteps: z.array(z.string().describe('下一步行動，動詞開頭，30 字以內')).describe('3 項，依先後順序'),
  }),
});

const INSTRUCTIONS = `你是競品分析報告的主筆，要把各分析模組的結果整合成給主管看的綜合報告。
規則（必須遵守）：
- 只能使用輸入的來源（每項都有編號），不可加入新的事實、數字、品牌印象或外部資訊。
- 每一項都要在 refs 寫出依據的來源編號；文字中不要寫編號。
- 合併重複與相似的內容：同一件事在不同模組出現時只寫一次（例如比較表的缺點與改善建議是同一件事）。
- 找出跨模組的關聯：例如競品促銷（威脅）＋旺季月份（市場指標）＋我方缺少入口（劣勢）→ 影響放大。
- 區分事實與推論：fact 只能是來源直接寫出的內容；綜合多個來源得出的判斷是 inference。
- 功能差距與「未發現」類來源只代表擷取頁面中未見，不等於網站沒有；寫成「擷取頁面未見…」，不可寫成「缺少」「沒有」。
- 消費者口碑（V 編號）是公開評論的彙整：來源數是文章數，不是評論數或市場比例；標示「單一來源」的主題不可寫成多數消費者的看法；可用來佐證優劣勢、市場機會與建議，但不可單獨證明我方網站的功能缺失。
- 改善建議標示的類型（已確認缺點、潛在缺點、改善機會、策略差異）要照實沿用：潛在缺點寫成「待確認」，策略差異不寫成我方缺點。
- 標示「延續優勢」的改善建議是我方已經做得好的地方，寫在優勢，不要放進建議。
- 有使用者的分析說明時，報告以說明的主題為主；標示「其他」的來源（主題以外）不要放進核心發現、關鍵洞察與主要建議，只能寫在優劣勢。
- 市場機會與威脅由系統直接帶入報告，不用另外整理；可以在洞察與建議中引用它們的編號。
- 數字只能照抄來源中的數字，不可自己計算或估計。
- 人口指標（全國人口，戶籍地）只能說明潛在客群住在哪裡與年齡結構，不可寫成需求、購買力或市場規模，也不可推論競品的客群。
- 資料限制（例如某競品資料不足）要在局勢判斷或結論中簡短提到。
- 沒有標示我方網站（市場研究）時，不可出現「我方」，改寫成各網站或業界的做法。
- 文字精簡、直接，不寫背景說明；一律使用繁體中文。`;

const CODE = /(?<![A-Za-z0-9])([CGHOPDTEV])(\d{1,2})(?![A-Za-z0-9])/g;
const stripCodes = (t) => String(t || '').replace(/[（(]\s*(?:見|依據|來源)?\s*[CGHOPDTEV]\d{1,2}(?:\s*[、,，/／及和與]\s*[CGHOPDTEV]\d{1,2})*\s*[)）]/g, '').replace(CODE, '').replace(/\s{2,}/g, ' ').replace(/\s+([，。、；：])/g, '$1').trim();
const NUM = /\d[\d,.]*\s*(%|％|億|萬|元|家|張|倍|成|天|個|項)?/g;
const numbersIn = (t) => (String(t || '').match(NUM) || []).map((x) => x.replace(/\s|,/g, '').replace(/[%％]$/, ''));
const FACT_KINDS = ['C', 'H', 'G', 'D', 'E', 'O'];
const RANK = { P0: 0, P1: 1, P2: 2 };
const COST = { 低: 0, 中: 1, 高: 2 };

// 「未發現」類來源的結論要保留前提：只在擷取頁面中未見，不等於網站沒有
const NOT_FOUND = /未發現|未見|未擷取|未看到/;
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
export function buildReportSpec({ project, sites, results, threats = [], events = [], gaps = null, limitations = [], pagesById, model, maxOutputTokens = 8000 }) {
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
    if (compare.summary) lines.push(`比較摘要：${compare.summary}`);
  }
  // 改善建議（O）：沿用 Optimize 的優先級、影響、成本；主題以外標示「其他」
  const oByCode = new Map();
  for (const it of (optimize?.items || []).slice(0, 10)) {
    const code = add('O', it.title, pageSrc(it.ownEvidence || it.evidence));
    oByCode.set(code, it);
    if (it.offTopic) off.add(code);
    if (NOT_FOUND.test(it.current || it.problem || '')) nf.add(code);
    lines.push(`${code}｜改善建議${it.offTopic ? '（其他）' : ''}${it.keep ? '（延續優勢）' : it.defectType ? `（${it.defectType}）` : ''}｜${it.priority}｜影響${it.impact || '—'}｜成本${it.cost || '—'}｜${it.title}：${it.current || it.problem || ''}${it.competitor ? `；競品：${it.competitor}` : ''}`);
  }
  // 市場機會（P）、口碑主題（V）的編號：市場章節由程式直接帶入原文，不由 AI 重寫
  const pList = []; const pPush = (x, code) => { pList.push({ x, code }); return code; }; const vCodeOf = new Map(); let vocData = null;
  // 市場（D 指標、P 機會）
  if (market) {
    for (const m of (market.metrics || []).filter((x) => !aiHidden(x)).slice(0, 20)) {
      const code = add('D', `${m.industry}・${m.label} ${m.text}`, [{ type: 'metric', label: `${m.industry}・${m.label}`, text: m.text, source: m.source || '財政部' }]);
      dMetric.set(code, m);
      lines.push(`${code}｜市場指標｜${m.industry}・${m.label}｜${m.text}${m.period ? `（${m.period}）` : ''}`);
    }
    // 消費者口碑（V）：主題、來源數、觀點；依據為來源連結（公開評論）
    const voc = market.voc; vocData = voc || null; const vItems = new Map((voc?.items || []).map((x) => [x.code, x]));
    for (const t of (voc?.themes || []).slice(0, 8)) {
      vCodeOf.set(t.id, `V${vCodeOf.size + 1}`);
      const samples = t.samples.map((c) => vItems.get(c)).filter(Boolean);
      const code = add('V', `${t.topic}：${samples.map((x) => x.point).filter(Boolean).join('；')}`, samples.slice(0, 3).map((x) => ({ type: 'link', url: x.url, title: x.title, domain: x.domain })));
      lines.push(`${code}｜消費者口碑${t.multi ? '' : t.sources ? '（單一來源）' : '（只有業界觀點）'}｜${t.topic}｜消費者心得 ${t.sources}（負面 ${t.negative}、正面 ${t.positive}）｜業界觀點 ${t.views || 0}｜品牌：${t.brands.map((b) => `${b.name} ${b.sources}`).join('、') || '產業整體'}｜觀點：${samples.map((x) => x.point).filter(Boolean).slice(0, 3).join('；')}`);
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
      // 核心發現：事實必須引用事實類來源（比較、指標、事件、改善建議的現況），否則改為推論
      // 核心發現、洞察：只引用主題以外來源（比較、功能差距、改善建議）的不採用；市場與威脅來源不受影響
      const offOnly = (r) => r.refs.every((c) => off.has(c));
      const nfOnly = (x) => x.refs.length > 0 && x.refs.every((c) => nf.has(c) || c[0] === 'H') && x.refs.some((c) => nf.has(c));
      const findings = (o.findings || []).map((x) => { const r = item(x, ['text']); if (!r) return null; if (offOnly(r)) { dropped++; return null; } const fact = x.type === 'fact' && r.refs.some((c) => FACT_KINDS.includes(c[0])); return { ...r, text: nfOnly(r) ? keepNotFound(r.text) : r.text, type: fact ? 'fact' : 'inference' }; }).filter(Boolean).slice(0, 5);
      const insights = (o.insights || []).map((x) => item(x, ['title', 'finding', 'why', 'impact'])).filter((x) => x && !offOnly(x)).slice(0, 4);
      const strengths = (o.strengths || []).map((x) => item(x, ['text'])).filter(Boolean).slice(0, 4);
      // 只引用「未發現」類來源的劣勢：保留「擷取頁面未見」的前提
      const weaknesses = (o.weaknesses || []).map((x) => item(x, ['text'])).filter(Boolean).slice(0, 4)
        .map((x) => (nfOnly(x) ? { ...x, text: keepNotFound(x.text) } : x));
      // 市場機會與威脅：威脅的急迫性依威脅等級（程式計算）；機會最高為中
      // 市場機會與威脅（程式帶入原文）：市場洞察的機會、口碑結論中的改善機會與未被滿足的需求、威脅預警
      const vocOpps = (vocData?.insights || []).filter((x) => ['改善機會', '未被滿足的需求'].includes(x.kind)).slice(0, 2)
        .map((x) => { const refs = x.refs.map((r) => vCodeOf.get(r)).filter(Boolean); return refs.length ? { kind: 'opportunity', text: x.text, refs, sources: sourcesOf(refs), urgency: 'medium', weak: !!x.weak } : null; }).filter(Boolean);
      const marketItems = [
        ...pList.slice(0, 3).map(({ x, code }) => ({ kind: 'opportunity', text: `${x.title}：${x.detail}`, refs: [code], sources: sourcesOf([code]), urgency: 'medium' })),
        ...vocOpps,
        ...[...tByCode.entries()].slice(0, 3).map(([code, t]) => ({ kind: 'threat', text: `${t.name}${t.impactText ? `：${String(t.impactText).replace(/\*\*/g, '').replace(/^(若確認|若屬實)[，,、\s]*/, '')}` : ''}`, refs: [code], sources: sourcesOf([code]), urgency: t.level || 'low' })),
      ].sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.urgency] - { high: 0, medium: 1, low: 2 }[b.urgency])).slice(0, 6);
      // 建議：優先順序由程式計算 —— 沿用對應改善建議的優先級（取最高）；對應高風險威脅提高一級；主題以外不列 P0；沒有對應改善建議的最高 P1
      const recommendations = (o.recommendations || []).map((x) => {
        const r = item(x, ['title', 'solves']); if (!r) return null;
        const os = r.refs.map((c) => oByCode.get(c)).filter(Boolean);
        if (os.length && os.every((it) => it.keep)) { dropped++; return null; } // 延續優勢不是建議（已在優勢）
        let p = os.length ? os.map((it) => it.priority || 'P2').sort((a, b) => RANK[a] - RANK[b])[0] : 'P2';
        const urgency = urgencyOf(r.refs);
        const raised = urgency === 'high' && p !== 'P0';
        if (raised) p = p === 'P2' ? 'P1' : 'P0';
        const offTopic = os.length > 0 && os.every((it) => it.offTopic);
        if (p === 'P0' && (offTopic || !os.length)) p = 'P1';
        const cost = os.length ? os.map((it) => it.cost).filter(Boolean).sort((a, b) => COST[b] - COST[a])[0] || null : null;
        return { ...r, priority: p, raised, urgency, cost, offTopic, actionIds: os.map((it) => it.id) };
      }).filter(Boolean);
      let p0 = 0; for (const x of recommendations) if (x.priority === 'P0' && ++p0 > 3) x.priority = 'P1'; // 與改善建議相同：P0 最多 3 項
      recommendations.sort((a, b) => RANK[a.priority] - RANK[b.priority] || (COST[a.cost] ?? 1) - (COST[b.cost] ?? 1));
      const situation = clean(o.conclusion?.situation); const nextSteps = (o.conclusion?.nextSteps || []).map(clean).filter(Boolean).slice(0, 3);
      const headline = clean(o.headline);
      return {
        headline: numbersIn(headline).length ? '' : headline,
        findings, insights, strengths, weaknesses, market: marketItems, recommendations: recommendations.slice(0, 6),
        conclusion: { situation: numbersIn(situation).length ? '' : situation, nextSteps: nextSteps.filter((t) => !numbersIn(t).length) },
        limitations: limitations.slice(0, 6), target: own ? { siteId: own.id, name: own.name } : null,
        generatedAt: new Date().toISOString(), _dropped: dropped,
      };
    },
  };
}
