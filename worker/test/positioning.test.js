// 品牌與產品定位：價格統計（程式）、輸入編號、依據檢查與降級
// 測試資料取自「旅遊官網搜尋功能」第 18 次分析的實際擷取內容（網站摘要、客群、價格、口碑觀點）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pricesIn, priceStats, buildSources, buildPositioningSpec, positioningText, axesFor, AXES } from '../src/agents/positioning.js';

const sites = [{ id: 'own', name: '喜鴻', is_own: true }, { id: 'lion', name: '雄獅', is_own: false }, { id: 'kk', name: 'KKday', is_own: false }];
const pg = (id, site, extra = {}) => ({ id, site_id: site, status: 'done', source: 'crawl', category: 'listing', path: `/${id}`, title: `${id}`, ...extra });
const pages = [
  pg('o1', 'own', { category: 'home', text_excerpt: '日本東北 $37,900 元起 歐洲 $185,800 元起 郵輪 $88,800 元起 $142,000 元起 $29,900 元起' }),
  pg('o2', 'own', { category: 'detail', text_excerpt: '印尼 TWD 43,900 起 TWD43,900起 優惠 $3,000' }),
  pg('l1', 'lion', { text_excerpt: '桃竹苗 TWD 8,188 起 TWD 5,399 起 TWD 4,999 起 TWD 699 起' }),
  pg('l2', 'lion', { text_excerpt: '東北亞 TWD 37,900 起 TWD 27,888 起 $3000 TWD 93,800 起' }),
  pg('k1', 'kk', { source: 'manual', text_excerpt: null }),
];
const pagesById = new Map(pages.map((p) => [p.id, p]));
const research = {
  own: { summary: '喜鴻假期以國內外旅遊商品為核心，首頁依國外旅遊、遊輪、自由行、台灣旅遊及精選服務組織內容。', audience: '尋找國內外跟團、自由行或遊輪商品的旅客，以及有少人數、包團、客製旅遊或企業旅遊諮詢需求的客戶。',
    sections: [{ name: '小包團專區', description: '少人數成團的行程比較', evidence: [{ pageId: 'o1' }] }, { name: '旅遊諮詢與門市', description: '線上諮詢表單與門市資訊', evidence: [{ pageId: 'o2' }] }] },
  lion: { summary: '雄獅旅遊以旅遊商品與服務為核心，首頁提供團體、自由行、機票、訂房、票券與簽證等入口。', audience: '規劃國內外旅行的旅客，包括跟團與自由行旅客、親子家庭，以及有旅遊服務需求的企業與同業。',
    sections: [{ name: '旅遊商品與服務', description: '團體、自由行、機票、訂房、票券', evidence: [{ pageId: 'l1' }] }] },
  kk: { summary: 'KKday 的擷取頁面包含首頁，以及兩個搜尋相關頁面。', audience: '搜尋北海道相關商品或日本原生 eSIM 的使用者。', sections: [] },
};
const v = (code, siteId, sourceType, point) => ({ code, siteId, scope: 'brand', sourceType, point, url: `https://ex.com/${code}`, domain: 'ex.com', title: point, quote: '' });
const voc = { fetchedAt: '2026-12-24T00:00:00Z', items: [
  v('R1', 'lion', 'expert', '認為雄獅產品多且保障成熟但價格偏高'),
  v('R2', 'lion', 'consumer', '認為雄獅品牌安心但行程偏制式'),
  v('R3', 'own', 'ad', '喜鴻走經濟實惠路線'),
  v('R4', 'kk', 'expert', '認為KKday擅長在地與主題體驗'),
  v('R5', 'kk', 'expert', '評價預訂旅遊簡單且划算'),
  { ...v('R6', null, 'media', '報導旅遊平台退改困難'), scope: 'industry' },
] };
const project = { name: '旅遊官網搜尋功能', settings: { positioning: '中高價位團體旅遊', audience: '平均40歲以上' } };

test('金額擷取：同頁相同金額只算一次；條件金額（滿額、折抵）不算；折價券這類離群值由統計排除', () => {
  assert.deepEqual(pricesIn('TWD 43,900 起 TWD43,900起 優惠 $3,000').sort((a, b) => a - b), [3000, 43900]);
  assert.deepEqual(pricesIn('$37,900 元起 $29,900 元起').sort((a, b) => a - b), [29900, 37900]);
  assert.deepEqual(pricesIn('TWD 1,999起 NT$ 12,000 699 元起 滿$3000 剩 3 席 200 元起'), [1999, 12000, 699, 200]);
  assert.deepEqual(pricesIn(null), []);
});

test('促銷編號：程式統計促銷類型（PM），只屬於該網站；文字中的編號會被移除', () => {
  const promo = pg('l3', 'lion', { text_excerpt: '沖繩買一送一 賞櫻早鳥折3千 春節折$500 早鳥優惠' });
  const src = buildSources({ project, sites, research, voc, pages: [...pages, promo] });
  const pm = [...src.codes].filter(([k]) => k.startsWith('PM'));
  assert.equal(pm.length, 1); assert.equal(pm[0][1].siteId, 'lion');
  assert.deepEqual(pm[0][1].evidence, [{ type: 'page', pageId: 'l3' }]);
  assert.ok(src.lines.some((l) => /^PM1｜雄獅｜促銷類型｜.*買送 1 頁/.test(l)), src.lines.join('\n'));
  assert.ok(!src.lines.some((l) => /^PM\d+｜喜鴻/.test(l)), '喜鴻頁面沒有促銷字樣');
  const spec = buildPositioningSpec({ project, sites, research, voc, pages: [...pages, promo], pagesById, industryCodes: ['79'], model: 'gpt-5.5' });
  const out = spec.postProcess({ summary: 's', sites: [], positions: [], opportunities: [], guide: { fit: [], avoid: [] }, dataGaps: [] });
  const lion = out.sites.find((x) => x.siteId === 'lion');
  assert.deepEqual(lion.promos.counts, { bogo: 1, early: 1, discount: 1 }, '畫面用的促銷統計由程式帶入');
  assert.equal(lion.promos.examples.bogo.text, '沖繩買一送一');
  assert.equal(out.sites.find((x) => x.siteId === 'own').promos, null);
});

test('價格統計：少於 5 筆不統計；中位數與四分位數由程式計算', () => {
  const own = priceStats(pages.filter((p) => p.site_id === 'own'));
  assert.equal(own.sufficient, true); assert.equal(own.count, 6); assert.deepEqual(own.pages, ['o1', 'o2']);
  assert.equal(own.min, 29900); assert.equal(own.max, 185800); assert.equal(own.median, 66350);
  const few = priceStats([pg('x', 's', { text_excerpt: 'TWD 1,000 起 TWD 2,000 起' })]);
  assert.equal(few.sufficient, false); assert.equal(few.count, 2);
  assert.equal(priceStats(pages.filter((p) => p.site_id === 'kk')).count, 0, '手動截圖沒有文字');
});

test('輸入編號：每個編號屬於一個網站；口碑只用談該品牌的資料；我方設定只屬於我方；手動截圖網站加註', () => {
  const src = buildSources({ project, sites, research, voc, pages });
  const owner = (siteId) => [...src.codes].filter(([, c]) => c.siteId === siteId).map(([k]) => k);
  assert.ok(owner('own').some((k) => k.startsWith('U')), '我方設定');
  assert.ok(!owner('lion').some((k) => k.startsWith('U')));
  assert.ok(owner('lion').some((k) => k.startsWith('PR')), '雄獅價格統計');
  assert.ok(!owner('kk').some((k) => k.startsWith('PR')), 'KKday 沒有價格');
  assert.equal([...src.codes.values()].filter((c) => c.kind === 'K').length, 5, '產業層級的口碑不納入');
  assert.ok(src.lines.some((l) => /KKday（只有手動上傳截圖，內容有限）｜網站摘要/.test(l)));
  assert.ok(src.lines.some((l) => /廣告｜ex\.com｜喜鴻走經濟實惠路線/.test(l)), '口碑附來源類型');
});

test('資料不足：有定位資料的網站少於 2 個時不呼叫 AI', () => {
  const spec = buildPositioningSpec({ project, sites, research: { own: research.own }, voc: null, pages: [], pagesById, model: 'gpt-5.5' });
  assert.match(spec.insufficient, /少於 2 個/);
  const ok = buildPositioningSpec({ project, sites, research, voc, pages, pagesById, industryCodes: ['79'], model: 'gpt-5.5' });
  assert.ok(!ok.insufficient);
  assert.match(ok.input[0].content[0].text, /style｜旅遊型態｜團體旅遊 → 自由行/);
  assert.deepEqual(axesFor(['79']), AXES[79]); assert.deepEqual(axesFor(['47']), AXES.default);
});

test('依據檢查：引用別站或不存在的編號、寫數字、只依廣告、沒有依據的高價／平價都會降級', () => {
  const spec = buildPositioningSpec({ project, sites, research, voc, pages, pagesById, industryCodes: ['79'], model: 'gpt-5.5' });
  const src = buildSources({ project, sites, research, voc, pages });
  const code = (siteId, prefix, i = 0) => [...src.codes].filter(([k, c]) => c.siteId === siteId && k.startsWith(prefix))[i][0];
  const W = (s, i) => code(s, 'W', i); const K = (s, i) => code(s, 'K', i);
  const f = (text, basis, refs) => ({ text, basis, refs });
  const empty = f('', 'insufficient', []);
  const out = spec.postProcess({
    summary: `喜鴻主打團體旅遊（${W('own', 0)}），雄獅產品線較廣。`,
    sites: [
      { site: 'S1', audience: f('國內外跟團與客製旅遊客戶', 'fact', [W('own', 1)]), value: f('經濟實惠', 'fact', [K('own')]), products: f('海外團體旅遊與小包團', 'fact', [W('own', 2)]),
        price: f('中高價位', 'fact', [code('own', 'U')]), appeal: f('引用別站', 'fact', [W('lion', 0)]), differentiation: f('少人數小包團', 'inference', [W('own', 2)]) },
      { site: 'S2', audience: f('跟團、自由行與企業客戶', 'fact', [W('lion', 1)]), value: f('保障成熟', 'inference', [K('lion')]), products: f('團體旅遊、機票、住宿', 'fact', [W('lion', 2)]),
        price: f('價格偏高', 'inference', [code('lion', 'PR')]), appeal: f('產品超過 1000 項', 'fact', [W('lion', 0)]), differentiation: f('編造', 'fact', ['W999']) },
      { site: 'S3', audience: empty, value: f('在地與主題體驗', 'inference', [K('kk', 0)]), products: empty, price: empty, appeal: empty, differentiation: empty },
    ],
    axes: { x: 'style', y: 'style' },
    positions: [{ site: 'S1', x: -2, y: -1, refs: [W('own', 1)] }, { site: 'S2', x: -1, y: 0, refs: [W('lion', 0)] }, { site: 'S3', x: 2, y: 2, refs: [] }],
    opportunities: [{ kind: 'mismatch', text: '我方設定為中高價位，但外部文章寫經濟實惠', refs: [code('own', 'U'), K('own')] }, { kind: 'gap', text: '沒有依據', refs: ['K999'] }, { kind: 'whitespace', text: '價格超過 5 萬的市場', refs: [W('own', 0)] }],
    guide: { fit: ['強化小包團與專人服務'], avoid: ['機票訂房等單品販售'] },
    dataGaps: [],
  });
  const S = Object.fromEntries(out.sites.map((s) => [s.siteId, s]));
  assert.equal(out.summary, '喜鴻主打團體旅遊，雄獅產品線較廣。', '文字中的編號移除');
  assert.equal(S.own.fields.audience.basis, 'fact'); assert.equal(S.own.fields.audience.evidence[0].type, 'page');
  assert.equal(S.own.fields.value.basis, 'inference', '只依廣告不可當事實'); assert.equal(S.own.fields.value.promo, true);
  assert.equal(S.own.fields.price.text, '中高價位', '我方設定可支持價位'); assert.equal(S.own.fields.price.evidence[0].type, 'setting');
  assert.equal(S.own.fields.appeal.basis, 'insufficient', '引用別站的編號'); assert.equal(S.own.fields.appeal.text, null);
  assert.equal(S.lion.fields.price.basis, 'insufficient', '只有價格統計不可寫價格偏高');
  assert.equal(S.lion.fields.appeal.basis, 'insufficient', '文字有數字');
  assert.equal(S.lion.fields.differentiation.basis, 'insufficient', '不存在的編號');
  assert.equal(S.kk.fields.value.basis, 'inference');
  // 矩陣：x、y 相同時改用另一個維度；沒有依據的位置不放入矩陣，並說明原因
  assert.equal(out.axes.x.key, 'style'); assert.notEqual(out.axes.y.key, 'style');
  assert.deepEqual([S.own.position.x, S.own.position.y], [-2, -1]);
  assert.equal(S.kk.position, null); assert.equal(S.kk.reason, '只有手動截圖，定位依據不足');
  assert.equal(out.opportunities.length, 1, '沒有依據、有數字的機會剔除'); assert.equal(out.opportunities[0].kind, 'mismatch');
  assert.deepEqual(out.guide, { fit: ['強化小包團與專人服務'], avoid: ['機票訂房等單品販售'] });
  assert.ok(out._downgraded >= 4);
  assert.equal(S.own.prices.median, 66350, '價格統計由程式帶入');
  // 價格維度：位置沒有評價、設定或價格依據時不放入
  const p2 = spec.postProcess({ summary: 's', sites: [], axes: { x: 'price', y: 'style' }, positions: [{ site: 'S1', x: 1, y: -2, refs: [W('own', 1)] }, { site: 'S2', x: 1, y: -1, refs: [code('lion', 'PR')] }], opportunities: [], guide: { fit: [], avoid: [] }, dataGaps: [] });
  assert.equal(p2.sites.find((s) => s.siteId === 'own').position, null);
  assert.ok(p2.sites.find((s) => s.siteId === 'lion').position);
  assert.deepEqual(p2.guide, { fit: [], avoid: [] }, '我方欄位全部資料不足時不提供方向');
});

test('改善建議的輸入：只帶有依據的欄位，並列出不符合定位的方向', () => {
  const pos = { summary: '喜鴻主打團體旅遊。', sites: [
    { name: '喜鴻', isOwn: true, fields: { audience: { text: '跟團旅客', basis: 'fact' }, value: { text: null, basis: 'insufficient' }, differentiation: { text: '小包團', basis: 'inference' } } },
    { name: '雄獅', isOwn: false, fields: { products: { text: '團體、機票、住宿', basis: 'fact' } } }],
  guide: { fit: ['強化小包團'], avoid: ['機票單品'] } };
  const t = positioningText(pos);
  assert.match(t, /我方定位（系統整理）：目標客群：跟團旅客；差異化方向：小包團（推論）/);
  assert.ok(!t.includes('核心價值'));
  assert.match(t, /雄獅 定位：主力產品：團體、機票、住宿/);
  assert.match(t, /不符合我方定位的方向：機票單品（競品這樣做是策略差異/);
  assert.equal(positioningText({ insufficient: true }), null);
  assert.equal(positioningText(null), null);
});

// 第 18 次分析實測（Worker 0.44.0）：KKday「價格實惠」只依一篇評測文章卻標為事實；同一頁的依據在畫面重複出現；
// KKday 只有手動截圖，矩陣卻以單薄依據放在最角落；專案說明（搜尋功能）讓差異化機會變成頁面改善建議
test('實測修正：單一文章不算事實、依據去重、依據較少的位置標示、專案設定標示、不帶專案說明', () => {
  const spec = buildPositioningSpec({ project: { ...project, description: '重點看首頁搜尋功能' }, sites, research, voc, pages, pagesById, industryCodes: ['79'], model: 'gpt-5.5' });
  assert.ok(!spec.input[0].content[0].text.includes('重點看首頁搜尋功能'), '定位不帶專案說明，避免偏向頁面功能');
  assert.match(spec.instructions, /不要寫頁面功能或介面改善/);
  const src = buildSources({ project, sites, research, voc, pages });
  const all = (siteId, prefix) => [...src.codes].filter(([k, c]) => c.siteId === siteId && k.startsWith(prefix)).map(([k]) => k);
  const f = (text, basis, refs) => ({ text, basis, refs });
  const [kk1, kk2] = all('kk', 'K');
  const [l1, l2] = all('lion', 'K');
  const out = spec.postProcess({ summary: 's', axes: { x: 'style', y: 'service' }, opportunities: [], guide: { fit: [], avoid: [] }, dataGaps: [],
    sites: [
      { site: 'S1', price: f('中高價位', 'fact', all('own', 'U')), audience: f('跟團旅客', 'fact', all('own', 'W').slice(0, 2)) },
      { site: 'S2', appeal: f('品牌安心', 'fact', [l1, l2]) },
      { site: 'S3', price: f('價格實惠', 'fact', [kk2]), value: f('在地體驗', 'fact', [kk1, kk2]) },
    ],
    positions: [{ site: 'S1', x: -2, y: -1, refs: all('own', 'W').slice(0, 2) }, { site: 'S2', x: 0, y: 0, refs: [all('lion', 'W')[0]] }, { site: 'S3', x: 2, y: 2, refs: [all('kk', 'W')[0], kk1] }] });
  const S = Object.fromEntries(out.sites.map((x) => [x.siteId, x]));
  assert.equal(S.kk.fields.price.basis, 'inference', '只有一個網站的評價：推論');
  assert.equal(S.kk.fields.value.basis, 'inference', '兩篇都在 ex.com（同一網站）也不算獨立來源');
  assert.equal(S.lion.fields.appeal.basis, 'inference');
  assert.equal(S.own.fields.price.declared, true, '只依專案設定');
  assert.equal(S.own.fields.audience.declared, false);
  const ids = S.own.fields.audience.evidence.filter((e) => e.type === 'page').map((e) => e.pageId);
  assert.equal(ids.length, new Set(ids).size, '同一頁只出現一次');
  assert.equal(S.own.position.weak, false);
  assert.equal(S.lion.position.weak, true, '只有 1 個依據');
  assert.equal(S.kk.position.weak, true, '手動截圖網站的摘要＋單一網站的評測：依據較少');
});

test('瀏覽器擷取：手動頁面有文字時不算「只有手動截圖」；AI 輸入註明來源；價格統計用得到', async () => {
  const { pageBrief } = await import('../src/agents/context.js');
  const { coverageLimits } = await import('../src/agents/coverage.js');
  const cap = pg('k2', 'kk', { source: 'manual', category: 'search', text_excerpt: '北海道 一日遊 TWD 1,999 起 TWD 2,499 起 TWD 3,200 起 TWD 4,100 起 TWD 5,600 起', meta: { capture: 'browser', forUrl: 'https://www.kkday.com/zh-tw/product/productlist/北海道', note: '北海道搜尋' }, shots: {} });
  assert.match(pageBrief(cap), /來源: 使用者在自己的瀏覽器擷取的頁面（有頁面文字與結構，沒有原始碼；原始網址 https:\/\/www\.kkday\.com/);
  assert.match(pageBrief(cap), /內文摘錄: 北海道 一日遊/);
  assert.match(pageBrief(pages.find((p) => p.id === 'k1')), /只能依截圖判斷/, '一般手動截圖照舊');
  const src = buildSources({ project, sites, research, voc: null, pages: [...pages, cap] });
  assert.ok(!src.lines.some((l) => /KKday（只有手動上傳截圖/.test(l)), '有瀏覽器擷取的頁面：不標示只有手動截圖');
  assert.ok([...src.codes].some(([k, c]) => c.siteId === 'kk' && k.startsWith('PR')), '瀏覽器擷取的文字可統計價格');
  const lim = coverageLimits({ sites: [{ id: 'kk', name: 'KKday' }], pages: [cap], tasks: ['find'] });
  assert.ok(!lim.some((l) => /只有手動截圖/.test(l)), JSON.stringify(lim));
});

test('價格小幅變動（10% 內）：定位沿用上次的價格輸入，不重新分析；畫面的價格統計仍用最新數字', () => {
  const args = { project, sites, research, voc, pagesById, industryCodes: ['79'], model: 'gpt-5.5' };
  const text = (s) => s.input[0].content[0].text;
  const first = buildPositioningSpec({ ...args, pages });
  const out = first.refresh(first.postProcess({ summary: 's', sites: [], positions: [], opportunities: [], guide: { fit: [], avoid: [] }, dataGaps: [] }));
  assert.equal(out.pricesInput.own.median, priceStats(pages.filter((p) => p.site_id === 'own')).median, '記錄這次送給 AI 的價格統計');
  // 小幅變動：喜鴻一筆價格 142,000 → 146,000（第三四分位數變動約 2%）
  const small = pages.map((p) => (p.id === 'o1' ? { ...p, text_excerpt: p.text_excerpt.replace('$142,000', '$146,000') } : p));
  const fresh = priceStats(small.filter((p) => p.site_id === 'own'));
  assert.notEqual(fresh.p75, out.pricesInput.own.p75);
  const s2 = buildPositioningSpec({ ...args, pages: small, prevPrices: out.pricesInput });
  assert.equal(text(s2), text(first), '送給 AI 的內容不變，可沿用快取');
  const refreshed = s2.refresh(out, { cached: true });
  assert.equal(refreshed.sites.length, out.sites.length);
  assert.deepEqual(refreshed.pricesInput, out.pricesInput, '比對基準不跟著小幅變動漂移');
  // 沒有 prevPrices 時照舊用最新數字
  assert.notEqual(text(buildPositioningSpec({ ...args, pages: small })), text(first));
  // 大幅變動（中位數變動超過 10%）→ 用最新數字，重新分析
  const big = pages.map((p) => (p.id === 'o2' ? { ...p, text_excerpt: '$9,900 起 $12,900 起 $15,900 起 $19,900 起 $21,900 起' } : p));
  assert.notEqual(text(buildPositioningSpec({ ...args, pages: big, prevPrices: out.pricesInput })), text(first));
});

test('沿用快取時：畫面的價格統計更新為最新數字', () => {
  const args = { project, sites, research, voc, pagesById, industryCodes: ['79'], model: 'gpt-5.5' };
  const first = buildPositioningSpec({ ...args, pages });
  const out = first.refresh(first.postProcess({ summary: 's', sites: [], axes: { x: 'price', y: 'style' }, positions: [], opportunities: [], guide: { fit: [], avoid: [] }, dataGaps: [] }));
  const small = pages.map((p) => (p.id === 'o1' ? { ...p, text_excerpt: p.text_excerpt.replace('$142,000', '$146,000') } : p));
  const s2 = buildPositioningSpec({ ...args, pages: small, prevPrices: out.pricesInput });
  const r = s2.refresh(out, { cached: true });
  const own = r.sites.find((x) => x.siteId === 'own');
  assert.equal(own.prices.p75, priceStats(small.filter((p) => p.site_id === 'own')).p75);
  assert.equal(out.sites.find((x) => x.siteId === 'own').prices.p75, 128700, '不改動原本的結果物件');
});

test('舊結果沒有 pricesInput：以當時畫面的價格統計（即當時送給 AI 的數字）作為比對基準', () => {
  const args = { project, sites, research, voc, pagesById, industryCodes: ['79'], model: 'gpt-5.5' };
  const first = buildPositioningSpec({ ...args, pages });
  const old = first.postProcess({ summary: 's', sites: [], positions: [], opportunities: [], guide: { fit: [], avoid: [] }, dataGaps: [] });
  assert.equal(old.pricesInput, undefined);
  const r = first.refresh(old, { cached: true });
  assert.equal(r.pricesInput.own.median, old.sites.find((x) => x.siteId === 'own').prices.median);
});

test('筆數放寬到 30%（點餐頁品項數每次不同）：手搖飲實測清心福全 73→66→75 筆、價格水準不變 → 小幅變動；筆數變動超過 30% 或中位數超過 10% → 重新分析', async () => {
  const { priceNear } = await import('../src/agents/positioning.js');
  const s = (count, median, p25, p75) => ({ sufficient: true, count, median, p25, p75 });
  assert.equal(priceNear(s(66, 65, 60, 74), s(73, 70, 55, 75)), true, '第 24→25 次');
  assert.equal(priceNear(s(75, 65, 60, 75), s(66, 65, 60, 74)), true, '第 25→26 次（筆數 +14%）');
  assert.equal(priceNear(s(73, 70, 55, 75), s(85, 65, 60, 75)), true, '第 23→24 次（筆數 −14%）');
  assert.equal(priceNear(s(40, 65, 60, 75), s(66, 65, 60, 74)), false, '筆數 −39%（例如來源頁換了）');
  assert.equal(priceNear(s(66, 75, 60, 75), s(66, 65, 60, 74)), false, '中位數 +15%');
});
