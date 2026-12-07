// 截圖分析（settings.mode = 'shots'）：使用者上傳截圖並描述需求，AI 一次看全部截圖依需求比較
// - 比較對象存在 ca_sites，截圖為 source = 'manual' 的 ca_pages
// - 每張截圖給編號 I1、I2…；所有結論都要引用截圖編號，程式換回頁面依據，沒有有效引用的結論剔除
// - 輸出轉成 compare／optimize／master 三種既有格式，「分析結果」「報告」「PDF」直接共用
// - 執行紀錄記在 agent = 'compare'（ca_agent_runs 的 agent 欄位有固定清單，不改資料結構）
import { z } from 'zod';
import { cleanText, dedupeGaps } from './common.js';
import { estimateImageTokens, estimateTextTokens, screenshotTiles } from './context.js';
import { AREAS } from './optimize.js';
import { addUnverified, basisText, confidenceOf, isHypothetical, isUnverified, mergeUnverified, rankItems, unverifiedText } from './verify.js';

const VERDICTS = ['lead', 'par', 'lag', 'unknown'];
const Point = z.object({ text: z.string().describe('20 字以內的短句'), shots: z.array(z.string()).describe('依據的截圖編號，例如 ["I1","I3"]，至少 1 個') });

export function shotsSchema(keys, own) {
  const rec = own
    ? z.object({
      area: z.enum(AREAS), title: z.string().describe('建議標題，動詞開頭，18 字內'),
      current: z.string().describe('我方現況：我方截圖中實際看到的做法或問題，40 字以內'),
      competitor: z.string().nullable().describe('其他對象的做法，40 字以內；沒有可對照的填 null'),
      gap: z.string().describe('差距，30 字以內'), solution: z.string().describe('改善做法，40 字以內'),
      metric: z.string().describe('驗證指標：上線後看什麼，定性描述'),
      impact: z.enum(['高', '中', '低']), cost: z.enum(['低', '中', '高']),
      ownShots: z.array(z.string()).describe('我方截圖編號，至少 1 個'), compShots: z.array(z.string()).describe('其他對象的截圖編號；competitor 為 null 時填空陣列'),
    })
    : z.object({
      area: z.enum(AREAS), title: z.string().describe('做法標題，18 字內'),
      problem: z.string().describe('常見的問題或缺口，40 字以內'), solution: z.string().describe('值得參考的具體做法與對象，40 字以內'),
      benefit: z.string().describe('效益，定性描述，30 字以內'), cost: z.enum(['低', '中', '高']),
      shots: z.array(z.string()).describe('展示該做法的截圖編號，至少 1 個'),
    });
  return z.object({
    summary: z.string().describe('直接回答使用者的分析需求，1–3 句、150 字以內'),
    keyPoints: z.array(z.string()).describe('最多 3 條重點，每條 30 字以內'),
    rows: z.array(z.object({
      topic: z.string().describe('比較面向，10 字以內（依需求決定，例如流程：步驟數、分支與例外、卡關點；首頁：第一印象、導覽、行動呼籲）'),
      takeaway: z.string().describe('這個面向的比較結論，30 字以內'),
      cells: z.array(z.object({
        target: z.enum(keys), verdict: z.enum(VERDICTS).describe('lead＝較好；par＝相近；lag＝較弱；unknown＝截圖看不出來'),
        pros: z.array(z.string()).describe('優點 0–2 點，每點 20 字以內'), cons: z.array(z.string()).describe('缺點 0–2 點，每點 20 字以內'),
        shots: z.array(z.string()).describe('這一格依據的截圖編號（必須是該對象的截圖）'),
      })).describe('每個比較對象一格'),
    })).describe('3–6 個有明顯差異的比較面向'),
    perTarget: z.array(z.object({ target: z.enum(keys), strengths: z.array(Point).describe('1–3 條'), weaknesses: z.array(Point).describe('0–3 條') })),
    recommendations: z.array(rec).describe(own ? '3–6 條改善建議' : '3–6 條值得參考的做法'),
    unverified: z.array(z.object({ target: z.enum(keys), text: z.string().describe('截圖中看不到、無法確認的內容，40 字以內') })).describe('最多 6 條'),
    dataGaps: z.array(z.string()),
  });
}

const RULES = `規則（必須遵守）：
- 只能根據提供的截圖與使用者的說明判斷，不可依據你對品牌的既有印象，也不可推測截圖看不到的內容（載入速度、互動、送出後的畫面、登入後內容）。
- 所有結論都要在 shots 引用截圖編號（I1、I2…），只能用輸入中列出的編號；比較表每一格只能引用該對象自己的截圖。
- 截圖看不到、無法確認的內容寫進 unverified，不可寫成缺點。
- 禁止假設語氣：不可使用「若、如果、假如、可能、或許、也許、建議確認」。
- 流程圖：依圖中的步驟、判斷分支、例外與返回路徑比較；文字看不清楚時寫進 dataGaps，不要猜。
- 文字中直接寫對象名稱，不要寫截圖編號或代號。一律使用繁體中文。`;

/**
 * project.settings.brief：分析需求；sites：比較對象；pages：手動截圖
 */
export async function buildShotsSpec({ project, sites, pages, store, model, maxOutputTokens = 12000, maxImages = 24 }) {
  const own = sites.find((s) => s.is_own) || null;
  const keys = sites.map((_, i) => `T${i + 1}`);
  const pagesById = new Map(pages.map((p) => [p.id, p]));
  const base = { agent: 'compare', siteId: null, model, maxOutputTokens, schema: shotsSchema(keys.length ? keys : ['T1'], !!own), evidenceFields: [], pagesById, reasoningEffort: 'low' };
  const shots = sites.flatMap((s) => pages.filter((p) => p.site_id === s.id && p.source === 'manual' && p.status === 'done')
    .sort((a, b) => (a.meta?.step ?? 99) - (b.meta?.step ?? 99) || String(a.crawled_at).localeCompare(String(b.crawled_at))));
  const missing = sites.filter((s) => !shots.some((p) => p.site_id === s.id));
  if (sites.length < 2) return { ...base, instructions: '', insufficient: '比較對象少於 2 個' };
  if (missing.length) return { ...base, instructions: '', insufficient: `「${missing.map((s) => s.name).join('、')}」沒有截圖` };
  const brief = String(project.settings?.brief || '').trim();
  const instructions = `你是 UX 與產品分析顧問。使用者上傳了幾個比較對象的截圖，請依使用者的分析需求比較。\n${RULES}\n${own ? `- 「${own.name}」是我方：建議以我方為改善對象，ownShots 至少引用 1 張我方截圖；不要寫優先級，優先級由系統計算。` : '- 沒有標示我方：recommendations 整理各對象值得參考的做法，不可出現「我方」。'}`;
  const content = [{ type: 'input_text', text: `分析需求：${brief}\n\n比較對象：${sites.map((s, i) => `${keys[i]}＝${s.name}${s.is_own ? '（我方）' : ''}`).join('、')}` }];
  let est = estimateTextTokens(instructions) + 400; let tiles = 0; const idOf = new Map(); const gaps = [];
  const perShot = shots.length > maxImages / 2 ? 1 : 2; // 截圖多時每張只取前段
  for (const [n, p] of shots.slice(0, maxImages).entries()) {
    const ref = `I${n + 1}`; const device = Object.keys(p.shots || {})[0];
    const k = keys[sites.findIndex((s) => s.id === p.site_id)];
    let buf; try { buf = await store.download(p.shots[device]); } catch { gaps.push(`「${p.title}」截圖無法讀取`); continue; }
    const t = await screenshotTiles(buf, device, { maxTiles: perShot }).catch(() => []);
    if (!t.length) continue;
    idOf.set(ref, p);
    content.push({ type: 'input_text', text: `\n[截圖 ${ref}] 對象 ${k}（${sites.find((s) => s.id === p.site_id).name}）${p.meta?.step ? `・步驟 ${p.meta.step}` : ''}・${device === 'mobile' ? 'Mobile' : 'Desktop'}${p.meta?.note ? `・說明：${p.meta.note}` : ''}` });
    for (const x of t) { content.push({ type: 'input_image', image: x.dataUrl, detail: 'high' }); est += estimateImageTokens(x); tiles++; }
  }
  if (shots.length > maxImages) gaps.push(`截圖超過 ${maxImages} 張，只分析前 ${maxImages} 張`);
  if (!tiles) return { ...base, instructions, insufficient: '截圖都無法讀取' };

  const keyToSite = Object.fromEntries(sites.map((s, i) => [keys[i], s]));
  const clean = (t) => cleanText(String(t || ''), pagesById).replace(/\bI\d{1,2}\b/g, '').replace(/\bT\d\b/g, (m) => keyToSite[m]?.name || m).replace(/\s{2,}/g, ' ').trim();
  const evOf = (refs, siteId) => [...new Set(refs || [])].map((r) => idOf.get(String(r).trim().toUpperCase())).filter((p) => p && (!siteId || p.site_id === siteId))
    .map((p) => ({ siteId: p.site_id, pageId: p.id, device: Object.keys(p.shots || {})[0] || null }));
  const short = (t, n) => { const s = clean(t); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

  return {
    ...base, instructions, input: [{ role: 'user', content }], estInputTokens: est, gaps, meta: { pages: [...idOf.values()].map((p) => p.id), tiles },
    postProcess: (o) => {
      let dropped = 0; let rejected = 0; const unv = {};
      for (const u of o.unverified || []) addUnverified(unv, keyToSite[u.target]?.id, unverifiedText(clean(u.text)));
      // 比較表
      const rows = (o.rows || []).map((row) => {
        const cells = {};
        for (const c of row.cells || []) {
          const s = keyToSite[c.target]; if (!s || cells[s.id]) continue;
          const keep = (t) => { if (!isUnverified(t) && !/未發現/.test(t)) return true; addUnverified(unv, s.id, `${clean(row.topic)}：${clean(t)}`); return false; };
          const pros = (c.pros || []).filter(keep).map((t) => short(t, 30)).filter(Boolean).slice(0, 2);
          const cons = (c.cons || []).filter(keep).map((t) => short(t, 30)).filter(Boolean).slice(0, 2);
          const ev = evOf(c.shots, s.id);
          if (c.verdict === 'unknown' || !ev.length || (!pros.length && !cons.length)) { if (c.verdict !== 'unknown') dropped++; cells[s.id] = { verdict: 'unknown', pros: [], cons: [], text: '資料不足', evidence: [] }; continue; }
          cells[s.id] = { verdict: c.verdict, pros, cons, text: [...pros, ...cons.map((t) => `待改善：${t}`)].join('；'), evidence: ev };
        }
        for (const s of sites) if (!cells[s.id]) cells[s.id] = { verdict: 'unknown', pros: [], cons: [], text: '資料不足', evidence: [] };
        if (Object.values(cells).filter((c) => c.verdict !== 'unknown').length < 2) { dropped++; return null; }
        return { topic: short(row.topic, 16), takeaway: short(row.takeaway, 60), cells };
      }).filter(Boolean);
      // 各對象優勢與待改善
      const perSite = {};
      for (const pt of o.perTarget || []) {
        const s = keyToSite[pt.target]; if (!s) continue;
        const point = (p) => { if (isUnverified(p.text)) { addUnverified(unv, s.id, clean(p.text)); return null; } const ev = evOf(p.shots, s.id); if (!ev.length) { dropped++; return null; } return { text: short(p.text, 30), evidence: ev }; };
        perSite[s.id] = { strengths: (pt.strengths || []).map(point).filter(Boolean).slice(0, 3), weaknesses: (pt.weaknesses || []).map(point).filter(Boolean).slice(0, 3) };
      }
      // 建議
      let items = [];
      for (const r of o.recommendations || []) {
        const texts = own ? [r.title, r.current, r.competitor, r.gap, r.solution] : [r.title, r.problem, r.solution];
        if (texts.some(isHypothetical) || isUnverified(own ? r.current : r.problem)) { rejected++; continue; }
        if (own) {
          const ownEvidence = evOf(r.ownShots, own.id);
          if (!ownEvidence.length || !r.title || !r.current || !r.gap || !r.metric) { dropped++; continue; }
          const compEvidence = r.competitor ? evOf(r.compShots).filter((e) => e.siteId !== own.id) : [];
          const competitor = r.competitor && compEvidence.length ? clean(r.competitor) : null;
          const ownShots = new Set(ownEvidence.map((e) => e.pageId)).size; const compShots = new Set(compEvidence.map((e) => e.pageId)).size;
          items.push({ area: r.area, title: clean(r.title), current: clean(r.current), competitor, gap: clean(r.gap), solution: clean(r.solution), metric: clean(r.metric),
            task: null, taskLabel: '依分析需求', impact: r.impact, cost: r.cost, ownShots, compShots, confidence: confidenceOf(ownShots, compShots),
            ownEvidence, compEvidence: competitor ? compEvidence : [], evidence: [...ownEvidence, ...(competitor ? compEvidence : [])].slice(0, 6),
            sites: [...new Set([own.id, ...(competitor ? compEvidence.map((e) => e.siteId) : [])])].map((id) => sites.find((s) => s.id === id)?.name), problem: clean(r.current), benefit: clean(r.metric) });
        } else {
          const ev = evOf(r.shots); if (!ev.length || !r.title) { dropped++; continue; }
          items.push({ priority: 'P1', area: r.area, title: clean(r.title), problem: clean(r.problem), solution: clean(r.solution), benefit: clean(r.benefit), cost: r.cost,
            evidence: ev.slice(0, 6), sites: [...new Set(ev.map((e) => e.siteId))].map((id) => sites.find((s) => s.id === id)?.name) });
        }
      }
      items = (own ? rankItems(items).map((x) => ({ ...x, basis: basisText(x) })) : items).map((x, i) => ({ id: `o${i + 1}`, ...x }));
      const unverified = mergeUnverified(unv);
      const dataGaps = dedupeGaps((o.dataGaps || []).map(clean), gaps);
      return {
        summary: clean(o.summary), rows, perSite, cited: [], dimensions: [], matrix: [], unverified, dataGaps,
        highlights: rows.map((r) => ({ title: r.topic, detail: r.takeaway, evidence: Object.values(r.cells).flatMap((c) => c.evidence).slice(0, 6), sites: sites.filter((s) => r.cells[s.id].verdict !== 'unknown').map((s) => s.name) })),
        shots: { brief, keyPoints: (o.keyPoints || []).map(clean).filter(Boolean).slice(0, 3),
          optimize: { target: own ? { siteId: own.id, name: own.name } : null, items, rejected, unverified: {}, dataGaps: [] } },
        _dropped: dropped,
      };
    },
  };
}
