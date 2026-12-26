// 價格與促銷擷取（程式，不經 AI）：測試文字取自「旅遊官網搜尋功能」「手搖飲料官網」實際擷取的頁面內文
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceCandidates, priceStats, promosIn, promoStats, offersFromJsonLd } from '../src/agents/prices.js';

const pg = (id, text, extra = {}) => ({ id, site_id: 's', status: 'done', source: 'crawl', text_excerpt: text, ...extra });

test('金額：接受 $49、45 元、TWD 43,900 起；排除加價、折價、滿額、折抵等條件金額', () => {
  const xs = priceCandidates('四天限定嘗鮮價 $49 起！ 金選烏瓦鮮奶茶 $59 二份起每份加價 $10。 飲料杯，飲品折價5元。 第二杯折10元 滿3000享9折 折抵上限500 TWD 43,900 起 黃枝香荔枝｜L $79');
  assert.deepEqual(xs.map((x) => x.value), [49, 59, 43900, 79]);
  assert.equal(xs.find((x) => x.value === 49).promo, true, '嘗鮮價是優惠價');
  assert.equal(xs.find((x) => x.value === 79).promo, false);
  assert.deepEqual(priceCandidates('早鳥優惠 省3000 $88,800 元起 現折$1 1元').map((x) => x.value), [88800]);
  assert.deepEqual(priceCandidates(null), []);
});

test('統計：依網站自己的價格水準排除離群值（旅遊的折價券、飲料的 1 元活動），少於 5 筆不統計', () => {
  const travel = priceStats([pg('o1', '日本東北 $37,900 元起 歐洲 $185,800 元起 郵輪 $88,800 元起 $142,000 元起 $29,900 元起'), pg('o2', '印尼 TWD 43,900 起 TWD43,900起 優惠 $3,000 TWD 1,200 領取')]);
  assert.equal(travel.sufficient, true); assert.equal(travel.count, 6); assert.equal(travel.median, 66350); assert.equal(travel.min, 29900);
  const drink = priceStats([pg('w1', '嘗鮮價 $49 起 金選烏瓦奶茶 $49 金選烏瓦波霸奶茶 $49 金選烏瓦鮮奶茶 $59 椪糖奶蓋 $69'), pg('w2', '黃枝香荔枝｜L $79 黃枝香柳橙｜L $79 隨手罐 $40 保冷袋 $29 抽獎 $1')]);
  assert.equal(drink.sufficient, true); assert.deepEqual([drink.min, drink.median, drink.max], [29, 54, 79]);
  assert.equal(drink.promo, 1, '嘗鮮價 1 筆');
  assert.equal(priceStats([pg('x', 'TWD 1,000 起 TWD 2,000 起')]).sufficient, false);
  assert.equal(priceStats([pg('k', null, { source: 'manual' })]).count, 0);
});

test('結構化價格：頁面的 schema.org Product／Offer 直接採用（不需內文有金額）', () => {
  const offers = offersFromJsonLd([
    JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name: '招牌高山青', offers: { '@type': 'AggregateOffer', lowPrice: 40, highPrice: 40, priceCurrency: 'TWD' } }),
    JSON.stringify({ '@graph': [{ '@type': 'Product', name: '珍珠紅茶', offers: [{ '@type': 'Offer', price: '50', priceCurrency: 'TWD' }] }, { '@type': 'BreadcrumbList' }] }),
    JSON.stringify({ '@type': 'Product', name: '贈品', offers: { price: 0 } }), '{bad json',
  ]);
  assert.deepEqual(offers, [{ name: '招牌高山青', low: 40, high: 40, currency: 'TWD' }, { name: '珍珠紅茶', low: 50, high: 50, currency: 'TWD' }]);
  const st = priceStats([pg('n', '', { meta: { offers: [...offers, { name: '青茶3Q', low: 55, high: 55 }, { name: '108茶王', low: 50, high: 50 }, { name: '白毫烏龍', low: 65, high: 65 }] } })]);
  assert.equal(st.sufficient, true); assert.equal(st.structured, 5); assert.equal(st.median, 50);
});

test('促銷：依類型統計（第二件、買送、折扣金額、早鳥、限時、優惠券），附原文片段', () => {
  const ps = promosIn('優多系列同品項第二杯折10元 野餐出遊必備 沖繩買一送一 賞櫻早鳥折3千 九州5日 春節折$500｜桃園旅遊 LINE 好友即可領取 文旦柚新品折 5 元優惠券！ 雙12限時搶優惠 早鳥優惠 省3000');
  assert.deepEqual([...new Set(ps.map((p) => p.type))].sort(), ['bogo', 'coupon', 'discount', 'early', 'limited', 'second']);
  assert.ok(ps.find((p) => p.type === 'second').text.includes('第二杯折10元'));
  const st = promoStats([pg('a', '沖繩買一送一 早鳥優惠 省3000'), pg('b', '早鳥折500 早鳥優惠')]);
  assert.equal(st.counts.early, 2, '同一頁同類型只算一次'); assert.equal(st.counts.bogo, 1); assert.deepEqual(st.pages, ['a', 'b']);
  assert.equal(promoStats([pg('c', '加盟資格 需年滿25歲')]).total, 0, '「滿」不是促銷');
});

test('統計：帶「起」的低價（TWD 699 起的一日遊）不當離群值；「第二份起加價」「不得與折價券合併」不是促銷', () => {
  const st = priceStats([pg('l', 'TWD 37,900 起 TWD 27,888 起 TWD 93,800 起 TWD 699 起 TWD 21,900 起 優惠 $1,000')]);
  assert.equal(st.min, 699); assert.equal(st.count, 5);
  assert.deepEqual(promosIn('第二份起每份加價 $10 本活動不得與其他優惠活動、折價券合併使用'), []);
});

test('頁面擷取：讀取 JSON-LD 原文（結構化價格由 Worker 解析，不經 AI）', async () => {
  const { chromium } = await import('playwright');
  const { extractInPage } = await import('../src/extract.js');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<script type="application/ld+json">{"@type":"Product","name":"招牌高山青","offers":{"@type":"AggregateOffer","lowPrice":40,"highPrice":40,"priceCurrency":"TWD"}}</script>
      <script type="application/ld+json">{"@type":"BreadcrumbList"}</script><main><p>${'菜單'.repeat(60)}</p></main>`);
    const d = await page.evaluate(extractInPage, {});
    assert.equal(d.jsonLd.length, 2);
    assert.deepEqual(offersFromJsonLd(d.jsonLd), [{ name: '招牌高山青', low: 40, high: 40, currency: 'TWD' }]);
  } finally { await browser.close(); }
});

test('頁面擷取：點餐頁每個商品一段 JSON-LD（實測 nidin 單店 50 項）時全部讀取，不只前 20 段', async () => {
  const { chromium } = await import('playwright');
  const { extractInPage } = await import('../src/extract.js');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const scripts = Array.from({ length: 60 }, (_, i) => `<script type="application/ld+json">{"@type":"Product","name":"品項${i}","offers":{"@type":"AggregateOffer","lowPrice":${40 + i},"highPrice":${40 + i}}}</script>`).join('');
    await page.setContent(`${scripts}<main><p>${'菜單'.repeat(60)}</p></main>`);
    const d = await page.evaluate(extractInPage, {});
    assert.equal(offersFromJsonLd(d.jsonLd).length, 60);
  } finally { await browser.close(); }
});
