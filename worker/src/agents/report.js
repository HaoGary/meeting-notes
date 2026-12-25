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
// 0.45.0：報告只保留 3–5 項核心結論（決策用，30 秒內讀完）；每項 1–2 句，關鍵詞與數字以 **粗體** 標示
// （0.43.0 的 5 段結構：核心結論、關鍵洞察、我方機會、潛在風險、行動建議，前端仍可顯示舊報告）
export const KINDS = ['差異', '影響', '風險', '機會'];
export const ReportSchema = z.object({
  findings: z.array(z.object({
    kind: z.enum(KINDS).describe('差異＝我方與競品的關鍵差距或優勢；影響＝對轉換、營收或競爭力的影響；風險＝需要優先處理的威脅或落後；機會＝值得投入的發展方向'),
    text: z.string().describe('1–2 句、80 字以內的核心判斷：寫「所以呢」（差距造成什麼影響、該往哪裡走），不是重述來源；關鍵詞與來源中的重要數字用 **粗體**（最多 3 處）'),
    basis: z.enum(['fact', 'inference']).describe('fact＝來源直接寫出的事實；inference＝綜合多個來源的判斷'),
    refs: ref,
  })).describe('3–5 則，依決策重要性排序；依據不足就少寫，不要湊數'),
});

const INSTRUCTIONS = `你是資深市場分析師兼產品策略顧問，要從各分析模組的結果中提煉給主管做決策的核心結論，讓讀者 30 秒內掌握重點。
這不是摘要：不要把比較、改善建議、市場、威脅各寫一段；要跨來源判斷「最重要的 3–5 件事」，優先寫關鍵差異、影響、風險與發展機會。
規則（必須遵守）：
- 只能使用輸入的來源（每項都有編號），不可加入新的事實、數字、品牌印象或外部資訊；依據不足就少寫，不可湊數。
- 每項都要在 refs 寫出依據的來源編號；文字中不要寫編號。每項至少要有一個事實類來源（比較、改善建議、市場指標、威脅、多來源口碑），只有「未發現」、單一來源口碑或 AI 推論支持的不要寫。
- 每項 1–2 句、80 字以內：寫判斷與影響，不寫背景、分析過程、方法或「本分析發現」這類套話；不要照抄來源的句子（那些內容在其他分頁已經有）。
- 同一件事只寫一次；三站都有的共通功能、常識不要寫。
- 關鍵詞與重要數字用 **粗體**，每項最多 3 處；數字只能照抄來源中的數字，不可自己計算或估計。
- 功能差距與「未發現」類來源只代表擷取頁面中未見，不等於網站沒有；改善建議的「潛在缺點」是待確認，策略差異不寫成缺點。
- 威脅只依系統計算的風險等級判斷急迫性；消費者口碑的來源數是文章數，不是評論數或市場比例；人口指標不可寫成需求或市場規模。
- 有使用者的分析說明時，以說明的主題為主；標示「其他」的來源不要放進核心結論。
- 資料限制由系統列出，不用寫進結論。
- 沒有標示我方網站（市場研究）時，不可出現「我方」，改寫成各網站或業界的做法。
- 一律使用繁體中文。`;

const CODE = /(?<![A-Za-z0-9])([BCGHOPDTEV])(\d{1,2})(?![A-Za-z0-9])/g;
const stripCodes = (t) => String(t || '').replace(/[（(]\s*(?:見|依據|來源)?\s*[BCGHOPDTEV]\d{1,2}(?:\s*[、,，/／及和與]\s*[BCGHOPDTEV]\d{1,2})*\s*[)）]/g, '').replace(CODE, '').replace(/\s{2,}/g, ' ').replace(/\s+([，。、；：])/g, '$1').trim();
const NUM = /\d[\d,.]*\s*(%|％|億|萬|元|家|張|倍|成|天|個|項)?/g;
const numbersIn = (t) => (String(t || '').match(NUM) || []).map((x) => x.replace(/\s|,/g, '').replace(/[%％]$/, ''));
const FACT_KINDS = ['C', 'H', 'G', 'D', 'E', 'O'];
// 粗體：只保留成對的 **…**，每項最多 3 處、每處 16 字以內（超過的取消粗體）
export function boldClean(t) {
  let s = String(t || '');
  if ((s.match(/\*\*/g) || []).length % 2) s = s.replace(/\*\*/g, '');
  let n = 0;
  s = s.replace(/\*\*\s*(.*?)\s*\*\*/g, (m, inner) => (!inner ? '' : ++n > 3 || inner.length > 16 ? inner : `**${inner}**`));
  return s.replace(/\s{2,}/g, ' ').trim();
}
// 最多 2 句（模型偶爾寫太長）
export const shorten = (t) => { const parts = String(t || '').match(/[^。！？]+[。！？]?/g) || []; return parts.length > 2 ? parts.slice(0, 2).join('') : String(t || ''); };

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
  // 品牌與產品定位（B）：差異化機會（AI 推論，附頁面或網路評價依據）；有頁面或非宣傳評價依據的才算有力依據
  const bSolid = new Set();
  const pos = ok(results.positioning);
  for (const x of (pos?.opportunities || []).slice(0, 3)) {
    const ev = x.evidence || [];
    const sources = ev.filter((e) => e.type === 'page' || e.type === 'voc').slice(0, 3).map((e) => (e.type === 'page' ? { type: 'page', pageId: e.pageId, siteId: pagesById.get(e.pageId)?.site_id || null, device: null } : { type: 'link', url: e.url, title: e.title || e.point, domain: e.domain || null }));
    const code = add('B', x.text, sources);
    if (ev.some((e) => e.type === 'page' || (e.type === 'voc' && !['ad', 'brand'].includes(e.sourceType)))) bSolid.add(code);
    lines.push(`${code}｜品牌定位（AI 推論）｜${{ whitespace: '空白區隔', mismatch: '定位落差', gap: '競品主打' }[x.kind] || '機會'}｜${x.text}`);
  }
  const text = [
    `專案：${project.name}`,
    briefText(project), profileText(project),
    positioningText(ok(results.positioning)) ? `品牌與產品定位（系統整理，供判斷結論是否符合我方定位；差異化機會另列為 B 編號來源）：\n${positioningText(ok(results.positioning))}` : null,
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
      const offOnly = (codes) => codes.every((c) => off.has(c));
      // 有力依據：事實類來源（不含「未發現」類）、威脅、多來源口碑、有頁面或評價依據的品牌定位
      const solid = (codes) => codes.some((c) => (FACT_KINDS.includes(c[0]) && !nf.has(c)) || c[0] === 'T' || (c[0] === 'V' && !weakV.has(c)) || bSolid.has(c));
      const factOk = (codes) => codes.some((c) => FACT_KINDS.includes(c[0]) && !nf.has(c));
      const GROUP = { B: 'pos', C: 'cmp', G: 'cmp', H: 'cmp', O: 'opt', D: 'mkt', P: 'mkt', V: 'mkt', T: 'thr', E: 'thr' };
      const weightOf = (c) => {
        if (c[0] === 'T') return { high: 4, medium: 2, low: 0.5 }[tByCode.get(c)?.level] ?? 0.5;
        if (c[0] === 'O') { const it = oByCode.get(c); return ({ P0: 3, P1: 2, P2: 1 }[it?.priority] ?? 1) + (it?.defectType === '已確認缺點' ? 1 : 0) - (it?.offTopic ? 1.5 : 0); }
        if ('CGH'.includes(c[0])) return off.has(c) ? 0.2 : 1;
        return 0.5;
      };
      const scoreOf = (codes) => codes.reduce((n, c) => n + weightOf(c), 0) + (new Set(codes.map((c) => GROUP[c[0]])).size - 1);
      // 只是重述某個來源（其他分頁已呈現）：文字的關鍵詞幾乎都來自單一來源
      const norm = (t) => String(t || '').replace(/[\s，。、；：！？「」（）()]/g, '').replace(/^我方(優點|缺點)/, '');
      const restates = (plain, codes) => {
        const p0 = norm(plain); const g = grams(plain);
        return codes.some((c) => {
          const s0 = norm(src.get(c).text);
          if (s0.includes(p0) || (p0.includes(s0) && s0.length / p0.length >= 0.8)) return true;
          if (g.size < 4) return false;
          const sg = grams(src.get(c).text); let n = 0; for (const k of g) if (sg.has(k)) n++;
          return n / g.size >= 0.85;
        });
      };
      const out = [];
      for (const x of o.findings || []) {
        const codes = monthWithTrend(valid(x.refs), (c) => dMetric.get(c) || null);
        const text = shorten(boldClean(clean(x.text)));
        const plain = text.replace(/\*\*/g, '');
        if (!codes.length || !plain || !numbersOk([plain], codes) || offOnly(codes) || !solid(codes) || restates(plain, codes)) { dropped++; continue; }
        const basis = x.basis === 'fact' && factOk(codes) ? 'fact' : 'inference';
        const t = codes.some((c) => nf.has(c)) ? keepNotFound(text) : text;
        const item = { kind: KINDS.includes(x.kind) ? x.kind : '影響', text: t, basis, refs: codes, sources: sourcesOf(codes), urgency: urgencyOf(codes), score: scoreOf(codes) };
        // 去重：引用來源大幅重疊，或關鍵詞相同且共用核心來源 → 同一件事
        const dup = out.find((k) => { const A = new Set(k.refs); const inter = codes.filter((c) => A.has(c)).length; if (inter / new Set([...k.refs, ...codes]).size >= 0.5) return true; const kg = grams(k.text); return [...grams(plain)].filter((g) => kg.has(g)).length >= 4 && codes.some((c) => /^[CGHOT]/.test(c) && A.has(c)); });
        if (dup) { dropped++; continue; }
        out.push(item);
      }
      // 已確認的高風險威脅一定要出現：沒有被引用時由程式補上（文字取自威脅預警，不經 AI）
      for (const [code, t] of tByCode) {
        if (t.level !== 'high' || t.status !== 'confirmed' || out.some((x) => x.refs.includes(code))) continue;
        const detail = String(t.impactText || '').replace(/\*\*/g, '').replace(/^(若確認|若屬實)[，,、\s]*/, '').replace(/[。．]$/, '');
        out.push({ kind: '風險', text: `**${t.name}**（高風險）${detail ? `：${detail}` : ''}。`, basis: 'inference', refs: [code], sources: sourcesOf([code]), urgency: 'high', score: 4.5, auto: true });
      }
      out.sort((a, b) => b.score - a.score);
      const strip = ({ score: _s, ...x }) => x;
      return {
        v: 3, findings: out.slice(0, 5).map(strip),
        limitations: limitations.slice(0, 6), target: own ? { siteId: own.id, name: own.name } : null,
        generatedAt: new Date().toISOString(), _dropped: dropped + Math.max(0, out.length - 5),
      };
    },
  };
}
