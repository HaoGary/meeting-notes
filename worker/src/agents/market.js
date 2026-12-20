// Market Insight Agent：市場數據 × 競品功能交叉分析
// - 市場指標（D 編號）由程式從資料庫（mk_overview／mk_by_city／mk_seasonality）計算，模型只能引用編號，不能自己寫數字
// - 競品觀察沿用事實清單（F／M 編號，附頁面依據）
// - 程式驗證：沒有市場指標依據的建議剔除；文字中出現指標以外的數字剔除；依據強度、我方現況、敘述類型由程式標示
import { z } from 'zod';
import { briefText, profileText, cleanText, dedupeGaps } from './common.js';
import { estimateTextTokens } from './context.js';
import { factsText, resolveFacts, stripFactIds } from './facts.js';

// 電子發票口徑低估的產業（前端 MarketTab 的 UNDERCOUNT 同步）
export const UNDERCOUNT = { '79': '旅行業多數交易以代收轉付收據開立，不使用統一發票，電子發票金額會明顯低估實際市場規模；請看趨勢與淡旺季，不要當成市場規模。' };

// 建議類型 → 相關的市場指標（程式依此檢查引用的指標與建議是否相關）
export const SUGGESTION_TYPES = ['門市／地區', '季節活動', '線上交易', '加盟／招募', '商品資訊', '客群／年齡', '其他'];
export const RELEVANT_METRICS = {
  '門市／地區': ['topCities', 'fastestCity', 'businesses', 'popTopCounties', 'popGrowthCounty', 'popOldTopCounties'],
  '季節活動': ['peak', 'low'],
  '線上交易': ['carrierShare', 'invoices', 'avgPerInvoice'],
  '加盟／招募': ['businesses', 'yoyPeriod', 'yoyMonth', 'fastestCity'],
  '商品資訊': ['avgPerInvoice'],
  '客群／年齡': ['popAgeMix', 'popAging', 'popOldTopCounties'],
  '其他': [],
};
// 整體產業指標（規模、整體年增率）：對任何建議都一樣成立，不能單獨證明某一項值得做
// 只引用這類指標的「對應既有項目」不採用；新建議的依據強度為弱
export const GENERIC_METRICS = ['amount', 'invoices', 'businesses', 'yoyPeriod', 'yoyMonth', 'popTotal'];
// 可對應到既有改善建議的建議類型：市場數據（縣市、淡旺季、載具、平均每張）能直接說明的類型
// 加盟／招募與介面類（其他）只有產業層級的數字，無法說明某項介面改善值得做，不對應（不掛「市場」標籤）
export const MAPPABLE_TYPES = ['門市／地區', '季節活動', '線上交易', '商品資訊', '客群／年齡'];
// 指標不能推論的內容（程式檢查，引用了就移除該指標；沒有其他指標時整條不採用）
// - 縣市分布是「商家所在地」，不是旅客要去的目的地；低估產業（旅行業）的縣市分布反映總公司登記地，一律不能當依據
// - 載具占比只說明發票開立與消費者存載具的方式，只能支持付款、結帳、電子發票類建議
// - 低估產業（旅行業等）的平均每張發票金額混合機票、票券等，不能代表行程預算或價位
const DEST = /目的地|旅遊地|景點|出遊地|前往|旅客去/;
// 不交給 AI 的指標：低估產業的縣市分布（總公司效應，任何主張都無法支持）
export const aiHidden = (m) => ['topCities', 'fastestCity'].includes(m.key) && !!UNDERCOUNT[m.code];
export function misusedMetric(m, text) {
  // 低估產業（旅行業）的縣市分布反映總公司登記地，不能支持任何客群、地區或服務範圍的主張
  if (['topCities', 'fastestCity'].includes(m.key) && UNDERCOUNT[m.code]) return true;
  if (['topCities', 'fastestCity'].includes(m.key)) return DEST.test(text);
  if (m.key === 'carrierShare') return !/付款|結帳|支付|線上交易|線上購買|訂購|下單|電子發票|載具/.test(text);
  if (m.key === 'avgPerInvoice' && UNDERCOUNT[m.code]) return /預算|價位|價格區間|團費/.test(text);
  // 人口是戶籍地人數與年齡結構：不能說成需求、購買力、市場規模，也不能推論競品的客群
  if (String(m.key).startsWith('pop')) return /需求(?:高|大|強|旺|較|多|增)|購買力|消費力|市場規模|營收|客群偏好|競品(?:的)?(?:顧客|客群|客人|會員)/.test(text);
  return false;
}
// 單月年增率波動大：沒有同時引用同產業的近 12 個月年增率時不能作為依據
export function monthWithTrend(ids, get) {
  return ids.filter((id) => { const m = get(id); return m?.key !== 'yoyMonth' || ids.some((x) => get(x)?.key === 'yoyPeriod' && get(x)?.code === m.code); });
}
// 季節指數最高與最低相差小於此值：視為季節差異小
export const WEAK_SEASON = 0.2;

// 市場口碑結論的類型（依 V 編號的口碑主題）
export const VOC_KINDS = ['產業共通痛點', '消費者核心需求', '品牌口碑', '選擇品牌的原因', '競品服務差異', '未被滿足的需求', '改善機會'];
export const MarketSchema = z.object({
  summary: z.string().describe('2–3 句、150 字以內：市場現況與最值得投入的方向；不寫數字'),
  opportunities: z.array(z.object({
    title: z.string().describe('機會標題，18 字內'),
    detail: z.string().describe('一句話、50 字以內說明為什麼是機會；不寫數字'),
    metrics: z.array(z.string()).describe('支持此機會的市場指標編號（D 開頭），至少 1 個'),
    facts: z.array(z.string()).describe('相關的競品事實編號（F／M 開頭），沒有填空陣列'),
  })).describe('1–4 個市場機會'),
  hypotheses: z.array(z.object({
    text: z.string().describe('待驗證的假設，一句話、40 字以內'),
    metrics: z.array(z.string()).describe('引發此假設的市場指標編號'),
    validation: z.string().describe('如何驗證，30 字以內'),
  })).describe('0–4 個資料無法直接證明、需要驗證的假設'),
  suggestions: z.array(z.object({
    feature: z.string().describe('建議的功能或產品方向，動詞開頭，18 字內'),
    type: z.enum(SUGGESTION_TYPES).describe('建議類型，用來檢查引用的市場指標是否相關'),
    marketFinding: z.string().describe('市場發現：依據哪個市場指標得出什麼結論，40 字以內；不寫數字，數字由系統帶入'),
    metrics: z.array(z.string()).describe('市場指標編號（D 開頭），至少 1 個'),
    competitorFacts: z.array(z.string()).describe('競品現況的事實編號（F／M 開頭）；沒有相關競品事實填空陣列'),
    ownFacts: z.array(z.string()).describe('我方現況的事實編號；沒有我方網站或沒有相關事實填空陣列'),
    ownStatus: z.enum(['已有', '部分', '未發現', '無法判斷']).describe('我方是否已有此功能；沒有我方網站填「無法判斷」'),
    actionId: z.string().describe('對應的既有改善建議編號（A 開頭）；這個市場訊號支持哪一項就填哪一項，沒有對應的項目填空字串'),
    priority: z.enum(['P0', 'P1', 'P2']).describe('只在 actionId 為空時使用（新的建議）；有對應項目時以該項目的優先級為準'),
    reason: z.string().describe('只在 actionId 為空時填寫：為什麼建議，30 字以內；有對應項目時填空字串'),
  })).describe('2–6 條：先對應到既有改善建議，沒有對應時才寫成新的建議'),
  toVerify: z.array(z.string()).describe('需要再確認的資料或問題，最多 5 條'),
  vocInsights: z.array(z.object({
    kind: z.enum(VOC_KINDS),
    text: z.string().describe('一句話、40 字以內的結論；不寫數字（來源數由系統顯示）'),
    refs: z.array(z.string()).describe('依據的口碑主題編號（V 開頭），至少 1 個'),
  })).describe('0–8 條，依消費者回饋（V 編號）整理；沒有口碑資料時為空陣列'),
});

const INSTRUCTIONS = `你是產品策略顧問，要把政府公開的市場數據與競品網站分析結果交叉比對，提出產品機會與功能建議。
資料說明：
- 市場指標（D 編號）來自財政部電子發票開放資料（依商家所在地、產業中類統計）、稅籍登記與內政部戶政司戶籍人口（全國人口），是系統計算好的數字。
- 競品事實（F／M 編號）來自實際擷取的網站頁面。
規則（必須遵守）：
- 數字只能透過引用 D 編號呈現；文字中不可自己寫任何數字、百分比、金額、月份數字或排名，系統會帶入正確數值。
- 不可加入輸入以外的市場資料、產業報告、對品牌的既有印象；不可把整體產業數據說成某個競品的營收或市占。
- 每條建議至少引用 1 個 D 編號；有相關競品做法時引用 F／M 編號；沒有依據的建議不要寫。
- 市場發現（marketFinding）是依指標的直接解讀；建議、機會是推論，假設（hypotheses）寫資料不能直接證明的推測。
- 電子發票只涵蓋開立統一發票的交易；輸入中標示「低估」的產業，不可用金額判斷市場大小，只看趨勢、淡旺季與地區分布。
- 有我方網站時，以我方角度撰寫並判斷我方現況；沒有標示我方網站（市場研究）時，不可出現「我方」，ownStatus 填「無法判斷」。
- type 選擇建議類型，並引用與類型相關的指標（門市／地區→縣市分布、營業家數、人口前 3 縣市；客群／年齡→年齡結構、高齡人口；季節活動→旺季／淡季；線上交易→載具占比、張數、平均每張；加盟／招募→營業家數、年增率、成長最快縣市；商品資訊→平均每張）。
- 縣市分布、成長最快縣市是「商家所在地」，不是旅客的目的地，不可用來推論目的地、景點或出遊地區的需求；載具占比只能支持付款、結帳、電子發票類的建議；標示「低估」產業的平均每張發票金額不能代表行程預算或價位。
- 人口指標（內政部戶政司，戶籍地）只能說明潛在客群住在哪裡與年齡結構，不可寫成需求、購買力或市場規模，也不可推論競品的客群；客群／年齡類建議要引用年齡結構或高齡人口指標。
- 旺季／淡季指標標示「季節差異小」時，不可寫成淡旺季明顯，季節活動建議的優先級不可為 P0。
- 對應既有項目必須是市場數據能直接支持的：例如門市／地區看縣市分布與成長最快縣市、季節活動看旺季淡季、線上交易看載具占比與平均每張；只引用消費金額、發票張數、營業家數、整體年增率這類整體產業指標的，不算支持，不要對應，也不要為了每一項都找依據而逐項背書。
- 只有「門市／地區、季節活動、線上交易、商品資訊」類型可以對應既有項目；加盟／招募與介面設計類的項目，市場數據無法直接支持，不要對應（可寫在市場機會）。
- 已有改善建議清單（A 編號）時：每條先判斷是否支持既有的某一項，是就填 actionId，feature 寫該市場訊號對應的功能（不要重寫那項建議的理由、價值或驗證方式）；只有清單中沒有的才寫成新的建議，填 priority 與 reason。
- 新建議的優先級：P0＝市場訊號明確且競品已有、我方缺少；P1＝市場訊號明確但競品做法不一；P2＝長期規劃。P0 最多 2 條。
- 文字中直接寫網站名稱，不要寫編號。一律使用繁體中文。
- 有消費者口碑主題（V 編號）時，在 vocInsights 整理產業共通痛點、核心需求、品牌口碑、選擇原因、競品差異、未被滿足的需求與改善機會；每條引用 V 編號，只能依主題的觀點，不可編造評論；標示「單一來源」的主題不可寫成多數消費者的看法；「業界觀點」是媒體與評測，不是消費者的聲音，只有業界觀點的主題不可寫成痛點、需求或口碑；不寫數字。`;

// ── 金額、比例格式（與前端 fmtMoney／fmtPct 相同規則） ──
export const fmtMoney = (n) => {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  if (Math.abs(v) >= 1e8) return `NT$${(v / 1e8).toFixed(v >= 1e10 ? 0 : 1)} 億`;
  if (Math.abs(v) >= 1e4) return `NT$${Math.round(v / 1e4).toLocaleString('en-US')} 萬`;
  return `NT$${Math.round(v).toLocaleString('en-US')}`;
};
export const fmtPct = (n, sign = true) => (n == null || !Number.isFinite(Number(n)) ? '—' : `${sign && n > 0 ? '+' : ''}${(Number(n) * 100).toFixed(1)}%`);

/**
 * 市場指標清單（程式計算，不經 AI）
 * industries: [{ code, name, overview, byCity, seasonality }]
 * 回傳 [{ id, code, industry, key, label, value, text, period }]
 */
export function buildMarketMetrics(industries) {
  const out = [];
  const add = (ind, key, label, value, text, period) => { if (value == null || text == null) return; out.push({ id: `D${out.length + 1}`, code: ind.code, industry: ind.name, key, label, value, text, period: period || null }); };
  for (const ind of industries) {
    const o = ind.overview || {};
    if (!o.hasData) continue;
    const p = o.period ? `${o.period.from}～${o.period.to}` : null;
    add(ind, 'amount', '消費金額（近 12 個月）', o.amount, fmtMoney(o.amount), p);
    add(ind, 'invoices', '發票張數（近 12 個月）', o.invoices, o.invoices != null ? `${Number(o.invoices).toLocaleString('en-US')} 張` : null, p);
    add(ind, 'avgPerInvoice', '平均每張發票金額', o.avgPerInvoice, o.avgPerInvoice != null ? `NT$${Math.round(o.avgPerInvoice).toLocaleString('en-US')}` : null, p);
    add(ind, 'yoyPeriod', '近 12 個月年增率', o.yoyPeriod, fmtPct(o.yoyPeriod), p);
    add(ind, 'yoyMonth', `最新月（${o.latestMonth}）年增率`, o.yoyMonth, fmtPct(o.yoyMonth), o.latestMonth);
    add(ind, 'carrierShare', '使用載具的金額占比', o.carrierShare, fmtPct(o.carrierShare, false), p);
    if (o.businesses) add(ind, 'businesses', '營業中家數（稅籍登記）', o.businesses.count, `${Number(o.businesses.count).toLocaleString('en-US')} 家`, o.businesses.statDate);
    // 淡旺季：季節指數（只用完整年度）
    const idx = (ind.seasonality?.index || []).filter((x) => x.index != null);
    if (idx.length === 12) {
      const sorted = [...idx].sort((a, b) => b.index - a.index);
      const peak = sorted.slice(0, 2); const low = sorted.slice(-2).reverse();
      const years = ind.seasonality.completeYears || [];
      const yp = years.length ? `${years[0]}～${years[years.length - 1]} 完整年度` : null;
      // 最高與最低指數相差小於 0.2：標示季節差異小（避免把小幅波動解讀成明顯淡旺季）
      const spread = sorted[0].index - sorted[sorted.length - 1].index;
      const weak = spread < WEAK_SEASON ? `・季節差異小（最高與最低相差 ${spread.toFixed(2)}）` : '';
      add(ind, 'peak', '旺季月份（季節指數最高）', peak.map((x) => x.month), peak.map((x) => `${x.month} 月（指數 ${x.index.toFixed(2)}）`).join('、') + weak, yp);
      add(ind, 'low', '淡季月份（季節指數最低）', low.map((x) => x.month), low.map((x) => `${x.month} 月（指數 ${x.index.toFixed(2)}）`).join('、') + weak, yp);
      if (weak) out[out.length - 1].weak = out[out.length - 2].weak = true;
    }
    // 地區：前 3 名占比、成長最快的縣市（前 10 名中）
    const rows = ind.byCity?.rows || [];
    const top = rows.slice(0, 3).filter((r) => r.share != null);
    if (top.length) add(ind, 'topCities', '消費金額前 3 名縣市（商家所在地）', top.map((r) => ({ city: r.city, share: r.share })), top.map((r) => `${r.city} ${fmtPct(r.share, false)}`).join('、'), p);
    const growth = rows.slice(0, 10).filter((r) => r.yoy != null).sort((a, b) => b.yoy - a.yoy)[0];
    if (growth) add(ind, 'fastestCity', '前 10 名縣市中年增率最高', { city: growth.city, yoy: growth.yoy }, `${growth.city} ${fmtPct(growth.yoy)}`, p);
  }
  return out;
}

// 人口指標（戶政司，全國；接在市場指標之後編號）：pop = { all, old }（mk_population 全部年齡、65 歲以上）
const POP = { code: 'POP', name: '全國人口' };
export function buildPopulationMetrics(pop, start = 0) {
  if (!pop?.all?.hasData) return [];
  const out = []; const { all, old } = pop;
  const add = (key, label, value, text) => { if (value == null || text == null) return; out.push({ id: `D${start + out.length + 1}`, code: POP.code, industry: POP.name, key, label, value, text, period: all.statMonth || null }); };
  const t = all.totals || {}; const yoy = t.targetPrev ? t.target / t.targetPrev - 1 : null;
  const wan = (n) => `${Math.round(n / 1e4).toLocaleString('en-US')} 萬人`;
  if (t.total) add('popTotal', '戶籍人口（全國）', t.total, `${wan(t.total)}${yoy != null ? `（比去年同月 ${fmtPct(yoy)}）` : ''}`);
  const top = (all.counties || []).slice(0, 3);
  if (top.length) add('popTopCounties', '人口前 3 縣市（戶籍地）', top.map((c) => ({ county: c.county, share: c.ofNation })), top.map((c) => `${c.county} ${fmtPct(c.ofNation, false)}`).join('、'));
  const grow = (all.counties || []).filter((c) => c.yoy != null && c.total >= 1e5).sort((a, b) => b.yoy - a.yoy)[0];
  if (grow) add('popGrowthCounty', '人口年增率最高的縣市（10 萬人以上）', { county: grow.county, yoy: grow.yoy }, `${grow.county} ${fmtPct(grow.yoy)}`);
  const bands = all.bands || []; const sum = bands.reduce((n, b) => n + b.male + b.female, 0);
  if (sum) {
    const share = (a, b) => bands.filter((x) => x.band >= a && x.band <= b).reduce((n, x) => n + x.male + x.female, 0) / sum;
    const mix = [['0–19 歲', 0, 15], ['20–39 歲', 20, 35], ['40–64 歲', 40, 60], ['65 歲以上', 65, 100]].map(([l, a, b]) => ({ label: l, share: share(a, b) }));
    add('popAgeMix', '年齡結構（全國）', mix, mix.map((x) => `${x.label} ${fmtPct(x.share, false)}`).join('、'));
  }
  const o = old?.totals || {};
  if (o.target && o.total) add('popAging', '65 歲以上人口（全國）', { count: o.target, share: o.target / o.total }, `${wan(o.target)}，占 ${fmtPct(o.target / o.total, false)}${o.targetPrev ? `，比去年同月 ${fmtPct(o.target / o.targetPrev - 1)}` : ''}`);
  const oldTop = (old?.counties || []).filter((c) => c.share != null).sort((a, b) => b.share - a.share).slice(0, 3);
  if (oldTop.length) add('popOldTopCounties', '65 歲以上占比最高的 3 縣市', oldTop.map((c) => ({ county: c.county, share: c.share })), oldTop.map((c) => `${c.county} ${fmtPct(c.share, false)}`).join('、'));
  return out;
}

const vocLine = (t, voc) => {
  const byCode = new Map((voc.items || []).map((x) => [x.code, x]));
  const pts = t.samples.map((c) => byCode.get(c)?.point).filter(Boolean).slice(0, 3).join('；');
  return `${t.id}｜${t.topic}｜消費者心得 ${t.sources}（負面 ${t.negative}、正面 ${t.positive}、中立 ${t.neutral}）｜業界觀點 ${t.views || 0}｜${t.multi ? '多來源' : t.sources ? '單一來源' : '只有業界觀點'}｜品牌：${t.brands.map((b) => `${b.name} ${b.sources}（負面 ${b.negative}）`).join('、') || '無'}${t.industry ? `｜產業整體 ${t.industry}` : ''}${pts ? `｜觀點：${pts}` : ''}`;
};
const metricLine = (m) => `${m.id}｜${m.industry}｜${m.label}｜${m.text}${m.period ? `（${m.period}）` : ''}`;
// 文字中的數字（含單位）：指標以外的數字不採用
const NUM = /\d[\d,.]*\s*(%|％|億|萬|元|家|張|倍|成)|第\s*\d+\s*名|\d+\s*月/g;
const numbersIn = (t) => (String(t || '').match(NUM) || []).map((x) => x.replace(/\s|,/g, ''));

// 口碑結論：引用的主題必須存在；不可有數字或比例用語（來源數不是市場比例）；
const CONSUMER_KINDS = ['產業共通痛點', '消費者核心需求', '品牌口碑', '選擇品牌的原因', '未被滿足的需求'];
const VOC_QUANT = /\d|[一二三四五六七八九十]成|過半|半數|多數|大部分|多半|普遍|所有消費者/;
//全部引用單一來源主題時標示 weak
export function vocInsights(list, voc, clean = (t) => String(t || '').trim()) {
  const byId = new Map((voc?.themes || []).map((t) => [t.id, t]));
  return (list || []).map((x) => {
    const refs = [...new Set((x.refs || []).map((r) => String(r).trim().toUpperCase()))].filter((r) => byId.has(r));
    const text = clean(String(x.text || '').replace(/(?<![A-Za-z0-9])V\d{1,2}(?![A-Za-z0-9])/g, '').replace(/[（(]\s*[)）]/g, ''));
    if (!refs.length || !text || VOC_QUANT.test(text) || !VOC_KINDS.includes(x.kind)) return null;
    // 痛點、需求、口碑、選擇原因、未被滿足的需求必須有消費者心得；只有媒體與評測的主題不可當成消費者的聲音
    if (CONSUMER_KINDS.includes(x.kind) && refs.every((r) => !byId.get(r).sources)) return null;
    return { kind: x.kind, text, refs, weak: refs.every((r) => !byId.get(r).multi) };
  }).filter(Boolean).slice(0, 8);
}

export function buildMarketSpec({ project, sites, facts: F, industries, metrics, pagesById, model, actions = [], voc = null, maxOutputTokens = 6000 }) {
  const base = { agent: 'market', siteId: null, model, maxOutputTokens, schema: MarketSchema, instructions: INSTRUCTIONS, evidenceFields: [], pagesById, reasoningEffort: 'low' };
  if (!industries.length) return { ...base, insufficient: '尚未確認產業' };
  if (!metrics.length) return { ...base, insufficient: '確認的產業沒有電子發票消費資料' };
  const own = sites.find((s) => s.is_own) || null;
  const warnings = industries.filter((i) => UNDERCOUNT[i.code]).map((i) => `${i.name}：${UNDERCOUNT[i.code]}`);
  // 只提供功能與功能差距（市場機會對應的是功能與需求）；優點與問題已由比較與改善建議處理，不重複交給 AI
  const useful = F.facts.filter((f) => ['feature', 'gap'].includes(f.kind)).slice(0, 40);
  const text = [
    `專案：${project.name}`,
    briefText(project), profileText(project),
    `網站：${sites.map((s) => `${s.name}${s.is_own ? '（我方）' : ''}`).join('、')}`,
    `確認的產業：${industries.map((i) => `${i.code} ${i.name}`).join('、')}`,
    warnings.length ? `低估提醒：\n${warnings.map((w) => `- ${w}`).join('\n')}` : null,
    `市場指標（電子發票、稅籍登記）：\n${metrics.filter((m) => !aiHidden(m)).map(metricLine).join('\n')}`,
    useful.length ? `競品事實（功能、功能差距）：\n${factsText(useful, sites)}` : '競品事實：無',
    voc?.themes?.length ? `消費者口碑主題（V 編號，系統依公開評論彙整；來源數是文章數不是評論數，單一來源不可當成共識）：\n${voc.themes.map((t) => vocLine(t, voc)).join('\n')}` : null,
    actions.length ? `既有改善建議（A 編號，已由競品分析產生；市場訊號支持其中一項時填 actionId）：\n${actions.map((a, i) => `A${i + 1}｜${a.priority || '—'}｜${a.title}`).join('\n')}` : '既有改善建議：無（全部寫成新的建議，actionId 填空字串）',
  ].filter(Boolean).join('\n\n');
  const actionByCode = new Map(actions.map((a, i) => [`A${i + 1}`, a]));
  const metricById = new Map(metrics.map((m) => [m.id, m]));
  // 移除指標編號（含「D4 與 D5」這類連接詞），避免留下「與 顯示…」
  const clean = (t) => stripFactIds(cleanText(t, pagesById))
    .replace(/(?<![A-Za-z0-9])D\d{1,3}(?:\s*(?:[、,，/／]|及|和|與|跟)\s*D\d{1,3})*(?![A-Za-z0-9])/g, '')
    .replace(/[（(]\s*[)）]/g, '').replace(/^\s*(?:[、,，]|及|和|與|跟)\s*/, '')
    // 編號移除後殘留的引導詞：「依據 ，消費集中…」→「消費集中…」
    .replace(/(^|[，,。；;])\s*(?:依據|根據|參考|從|由|如)\s*(?:指標)?\s*(?:[，,、：:]|顯示[，,]?)\s*/g, '$1').replace(/^[，,、\s]+/, '')
    // 「D1 顯示消費集中…」移除編號後只剩動詞開頭：補上主詞「數據顯示消費集中…」
    .replace(/(^|[，,。；;]\s*)(顯示|表示|指出|反映)(?:出)?\s*[，,：:]?\s*/g, '$1數據$2')
    .replace(/\s{2,}/g, ' ').trim();
  const pickMetrics = (ids) => [...new Set((ids || []).map((x) => String(x).trim().toUpperCase()))].filter((id) => metricById.has(id));
  const name = (id) => sites.find((s) => s.id === id)?.name;
  // 文字中的數字都要出現在引用指標的數值中
  const numbersOk = (texts, ids) => {
    const allowed = ids.map((id) => metricById.get(id).text.replace(/\s|,/g, '')).join('|');
    return texts.every((t) => numbersIn(t).every((n) => allowed.includes(n.replace(/[%％]$/, ''))));
  };
  const facts = (ids) => resolveFacts(ids, F.factById);

  return {
    ...base, input: [{ role: 'user', content: [{ type: 'input_text', text }] }],
    estInputTokens: estimateTextTokens(INSTRUCTIONS + text) + 300, meta: { metrics: metrics.length, facts: useful.length, tiles: 0, pages: [] },
    postProcess: (o) => {
      let dropped = 0; let rejected = 0; let weakLinks = 0;
      let misused = 0;
      // 移除不能支持此內容的指標（見 misusedMetric）
      const usable = (ids, texts) => { const text = texts.filter(Boolean).join(' '); const ok = monthWithTrend(ids.filter((id) => !misusedMetric(metricById.get(id), text)), (id) => metricById.get(id)); misused += ids.length - ok.length; return ok; };
      const metricRefs = (ids) => ids.map((id) => ({ id, label: `${metricById.get(id).industry}・${metricById.get(id).label}`, text: metricById.get(id).text }));
      const suggestions = [];
      for (const s of o.suggestions || []) {
        // 對應的既有改善建議（程式驗證編號）：有對應時不保留理由，優先級以該項目為準
        const action = actionByCode.get(String(s.actionId || '').trim().toUpperCase()) || null;
        const ids = usable(pickMetrics(s.metrics), [s.feature, s.reason, s.marketFinding, action?.title]);
        if (!ids.length) { dropped++; continue; } // 沒有市場依據（或引用的指標不能支持此建議）
        const t = { feature: clean(s.feature), marketFinding: clean(s.marketFinding), reason: action ? '' : clean(s.reason) };
        if (!t.feature || !t.marketFinding) { rejected++; continue; }
        if (!numbersOk([t.marketFinding, t.reason, t.feature], ids)) { rejected++; continue; } // 模型自己寫的數字
        const comp = facts(s.competitorFacts); const compIds = comp.valid.filter((id) => !own || F.factById.get(id).siteId !== own.id);
        const ownIds = own ? facts([...(s.ownFacts || []), ...(s.competitorFacts || [])]).valid.filter((id) => F.factById.get(id).siteId === own.id) : [];
        const compEvidence = facts(compIds).evidence;
        // 依據強度（程式計算）：先依市場指標數與競品頁面依據，再檢查採用的競品數、指標與建議類型的關聯、季節差異，任一不符降一級
        const base = ids.length >= 2 && compEvidence.length ? 2 : (compEvidence.length || ids.length >= 2) ? 1 : 0;
        const compSites = new Set(compIds.map((id) => F.factById.get(id).siteId)).size;
        const type = SUGGESTION_TYPES.includes(s.type) ? s.type : '其他';
        const cited = ids.map((id) => metricById.get(id));
        // 有效支持：至少 1 個與建議類型相關的特定指標（縣市、淡旺季、載具、平均每張…），不是只有整體產業指標
        const supported = cited.some((m) => !GENERIC_METRICS.includes(m.key) && (!RELEVANT_METRICS[type].length || RELEVANT_METRICS[type].includes(m.key)));
        if (action && (!supported || !MAPPABLE_TYPES.includes(type))) { weakLinks++; continue; } // 市場數據無法直接支持的對應（只有整體產業指標，或類型不適用）：不採用、不另列為新建議（避免與該項目重複）
        const reasons = [];
        if (compSites < 2) reasons.push(compSites ? '只有 1 個競品採用' : '沒有競品頁面依據');
        if (!cited.some((m) => RELEVANT_METRICS[type].includes(m.key))) reasons.push(`引用的市場指標與「${type}」關聯低`);
        if (type === '季節活動' && cited.some((m) => m.weak)) reasons.push('季節差異小');
        if (!supported && !reasons.some((r) => r.includes('關聯低'))) reasons.push('只引用整體產業指標（規模、年增率）');
        const strength = supported ? ['弱', '中', '強'][Math.max(0, base - (reasons.length ? 1 : 0))] : '弱';
        // 我方現況：沒有我方網站時不判斷；有我方但沒有我方依據時，「已有／部分」改為「無法判斷」
        const ownStatus = !own ? null : (['已有', '部分'].includes(s.ownStatus) && !ownIds.length) ? '無法判斷' : s.ownStatus;
        if (type === '季節活動' && reasons.includes('季節差異小') && s.priority === 'P0') s.priority = 'P1';
        suggestions.push({ ...t, type, priority: action ? action.priority || null : s.priority, actionId: action?.id || null, actionTitle: action?.title || null, strengthReasons: reasons, metrics: metricRefs(ids),
          competitorRef: compIds.length ? { sites: [...new Set(compIds.map((id) => name(F.factById.get(id).siteId)))], evidence: compEvidence } : null,
          ownStatus, ownEvidence: ownIds.length ? facts(ownIds).evidence : [], strength, kind: 'inference' });
      }
      // P0 最多 2 條，其餘降為 P1；依優先級與依據強度排序
      let p0 = 0; for (const s of suggestions) if (!s.actionId && s.priority === 'P0' && ++p0 > 2) s.priority = 'P1'; // 只限制新建議；對應項目沿用其優先級
      const order = { P0: 0, P1: 1, P2: 2 }; const so = { 強: 0, 中: 1, 弱: 2 };
      suggestions.sort((a, b) => (order[a.priority] ?? 3) - (order[b.priority] ?? 3) || so[a.strength] - so[b.strength]);
      const opportunities = [];
      for (const x of o.opportunities || []) {
        const ids = usable(pickMetrics(x.metrics), [x.title, x.detail]);
        const t = { title: clean(x.title), detail: clean(x.detail) };
        if (!ids.length) { dropped++; continue; }
        if (!t.title || !numbersOk([t.title, t.detail], ids)) { rejected++; continue; }
        const r = facts(x.facts);
        opportunities.push({ ...t, metrics: metricRefs(ids), sites: [...new Set(r.siteIds.map(name))], evidence: r.evidence, kind: 'inference' });
      }
      const hypotheses = (o.hypotheses || []).map((h) => ({ text: clean(h.text), validation: clean(h.validation), metrics: metricRefs(usable(pickMetrics(h.metrics), [h.text])), cited: pickMetrics(h.metrics).length, kind: 'hypothesis' }))
        .filter((h) => h.text && (!h.cited || h.metrics.length) && numbersOk([h.text, h.validation], h.metrics.map((m) => m.id)));
      return {
        industries: industries.map((i) => ({ code: i.code, name: i.name })),
        industryCodes: industries.map((i) => i.code),
        period: industries.find((i) => i.overview?.period)?.overview.period || null,
        metrics: metrics.map((m) => ({ ...m, kind: 'fact', source: String(m.key).startsWith('pop') ? '內政部戶政司' : ['businesses'].includes(m.key) ? '財政部稅籍登記' : '財政部電子發票開放資料' })),
        warnings,
        target: own ? { siteId: own.id, name: own.name } : null,
        summary: clean(numbersOk([o.summary], []) ? o.summary : ''),
        opportunities: opportunities.slice(0, 4), hypotheses: hypotheses.slice(0, 4).map(({ cited, ...h }) => h), suggestions: suggestions.slice(0, 6),
        toVerify: dedupeGaps((o.toVerify || []).map(clean)), rejected, weakLinks, misused,
        voc: voc ? { ...voc, insights: vocInsights(o.vocInsights, voc, clean) } : null,
        generatedAt: new Date().toISOString(), _dropped: dropped,
      };
    },
  };
}
