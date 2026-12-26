// 在頁面中執行：擷取文字、結構、連結、表單與計算後樣式（樣式資料目前沒有 Agent 使用，保留在 ca_pages.style）
// 注意：此函式會被序列化後在瀏覽器執行，不能引用外部變數
export function extractInPage({ maxText = 8000 } = {}) {
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const main = document.querySelector('main, [role=main], article') || document.body;
  const text = clean(main.innerText).slice(0, maxText);
  // 主要內容中的圖片、嵌入內容（例如只有檢驗報告圖片的頁面沒有文字，但不是空頁）
  const media = main.querySelectorAll('img, iframe, embed, object, canvas, video, svg image').length;
  const headings = [...document.querySelectorAll('h1, h2, h3')].filter(vis).slice(0, 40).map((h) => ({ level: Number(h.tagName[1]), text: clean(h.innerText).slice(0, 120) })).filter((h) => h.text);
  const links = [...document.querySelectorAll('a[href]')].map((a) => a.href).filter((h) => /^https?:/i.test(h));
  // 連結文字提示：看起來會進入詳情、預訂、報名的連結（給擷取優先順序用）
  const HINT = /(報名|訂購|預訂|預約|立即|購買|詳情|詳細|查看|看更多|了解更多|行程內容|book|buy|detail|view|more)/i;
  const linkHints = [...new Set([...document.querySelectorAll('a[href]')].filter((a) => /^https?:/i.test(a.href) && HINT.test(clean(a.innerText || a.getAttribute('aria-label') || a.title || '').slice(0, 30))).map((a) => a.href))].slice(0, 200);
  const PERSONAL = /(name|email|e-mail|mail|phone|tel|mobile|cellphone|address|姓名|名字|電話|手機|信箱|郵件|地址|身分證)/i;
  const SEARCH_SUBMIT = /^(搜尋|搜索|查詢|篩選|search|find|filter|go|開始搜尋|立即搜尋|找行程)$/i;
  const BOOK_CTA = /(報名|立即訂購|立即預訂|立即購買|馬上訂|我要訂|加入購物車|book now|buy now|add to cart|reserve now)/i;
  const PAGER = /^(next|下一頁|下頁|›|»|>|最後一頁)$/i;
  // 轉換類連結（聯絡、加盟、預約、報名…）：覆蓋率缺少「轉換」頁面時優先擷取
  const CONVERT = /(聯絡|聯繫|客服|加盟|合作|洽詢|詢問|諮詢|預約|報名|訂購|填寫|表單|contact|join|franchise|inquiry|enquiry|apply|booking|reserve)/i;
  const STORE = /(門市|據點|店鋪|分店|找店|門店|store locator|find a store|our stores|locations)/i;
  const storeHints = [...new Set([...document.querySelectorAll('a[href]')].filter((a) => /^https?:/i.test(a.href) && (([t]) => STORE.test(t) && !/(消息|新聞|活動|優惠|news)/i.test(t))([clean(a.innerText || a.getAttribute('aria-label') || a.title || '').slice(0, 30)])).map((a) => a.href))].slice(0, 50);
  const convertHints = [...new Set([...document.querySelectorAll('a[href]')].filter((a) => /^https?:/i.test(a.href) && CONVERT.test(clean(a.innerText || a.getAttribute('aria-label') || a.title || '').slice(0, 30))).map((a) => a.href))].slice(0, 100);
  const navOf = (sel) => [...document.querySelectorAll(sel)].filter(vis).map((a) => clean(a.innerText)).filter((t) => t && t.length <= 20);
  let nav = navOf('header nav a, nav a, [role=navigation] a');
  // 沒有 <nav> 標記的網站：改用頁首區域（header 或頁面最上方 220px 內）的連結
  if (nav.length < 3) {
    const top = [...document.querySelectorAll('header a, [class*=header i] a, [id*=header i] a, [class*=menu i] a')].filter(vis).filter((a) => a.getBoundingClientRect().top + window.scrollY < 220);
    nav = [...nav, ...top.map((a) => clean(a.innerText)).filter((t) => t && t.length <= 20)];
  }
  const isField = (i) => !['hidden', 'submit', 'button', 'reset', 'image'].includes(i.type);
  // 沒有 <form> 標籤的輸入區（常見於 SPA）：以包含按鈕的最近容器分組
  const loose = new Map();
  for (const i of [...document.querySelectorAll('input, select, textarea')].filter((x) => !x.closest('form') && isField(x) && vis(x))) {
    let box = i.parentElement;
    for (let d = 0; box && d < 6 && !box.querySelector('button, input[type=submit], [role=button]'); d++) box = box.parentElement;
    if (box && box !== document.body) loose.set(box, true);
  }
  const forms = [...[...document.querySelectorAll('form')].filter(vis), ...[...loose.keys()].filter((b) => ![...loose.keys()].some((o) => o !== b && o.contains(b)))].slice(0, 10).map((f) => {
    const fields = [...f.querySelectorAll('input, select, textarea')].filter(isField);
    const label = (i) => clean(i.labels?.[0]?.innerText || i.getAttribute('aria-label') || i.placeholder || i.name || '').slice(0, 40);
    return {
      fields: fields.length, required: fields.filter((i) => i.required || i.getAttribute('aria-required') === 'true').length,
      labels: fields.slice(0, 20).map(label), types: fields.slice(0, 20).map((i) => i.type || i.tagName.toLowerCase()),
      submit: clean(f.querySelector('button[type=submit], input[type=submit], button:not([type])')?.innerText || f.querySelector('input[type=submit]')?.value || (f.tagName !== 'FORM' && f.querySelector('button, [role=button]')?.innerText) || '').slice(0, 30),
      loose: f.tagName !== 'FORM' || undefined,
    };
  }).map((f) => {
    // 搜尋欄（目的地、日期、關鍵字＋「搜尋」）不算轉換表單；有個資欄位（姓名、email、電話…）或必填欄位才算
    const personal = f.types.some((t) => t === 'email' || t === 'tel') || f.labels.some((l) => PERSONAL.test(l));
    const searchy = SEARCH_SUBMIT.test(f.submit);
    return { ...f, kind: personal || (!searchy && f.required > 0) ? 'conversion' : searchy ? 'search' : 'other' };
  });
  const buttons = [...document.querySelectorAll('button, a[role=button], .btn, [class*=button i]')].filter(vis).slice(0, 60);
  const ctas = buttons.map((b) => clean(b.innerText)).filter((t) => t && t.length <= 24).slice(0, 20);
  const images = document.images.length;
  const imagesNoAlt = [...document.images].filter((i) => !i.getAttribute('alt')).length;
  const priceLike = /(NT\$|TWD|\$|元|起)\s*[\d,]{3,}/.test(text);
  const bookCta = ctas.filter((t) => BOOK_CTA.test(t)).length;
  const pager = ctas.some((t) => PAGER.test(t)) || ctas.filter((t) => /^\d{1,3}$/.test(t)).length >= 3;
  const cards = document.querySelectorAll('[class*=card i], article, li [class*=item i]').length;

  // ── 計算後樣式取樣：統計顏色、字體、字級、圓角、間距（只取可見元素，最多 800 個）──
  const tally = (m, k, n = 1) => { if (k) m[k] = (m[k] || 0) + n; };
  const colors = {}; const bgs = {}; const borders = {}; const fonts = {}; const sizes = {}; const radius = {}; const spacing = {};
  const toHex = (c) => {
    const m = String(c).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
    if (!m || (m[4] !== undefined && Number(m[4]) < 0.5)) return null;
    return `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')}`;
  };
  const els = [...document.querySelectorAll('body *')].filter((el) => !['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'PATH', 'BR'].includes(el.tagName.toUpperCase())).slice(0, 3000).filter(vis).slice(0, 800);
  for (const el of els) {
    const cs = getComputedStyle(el);
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasText) {
      tally(colors, toHex(cs.color));
      tally(fonts, cs.fontFamily.split(',')[0].replace(/["']/g, '').trim());
      tally(sizes, `${Math.round(parseFloat(cs.fontSize))}|${cs.fontWeight}|${(parseFloat(cs.lineHeight) / parseFloat(cs.fontSize) || 0).toFixed(2)}`);
    }
    tally(bgs, toHex(cs.backgroundColor));
    if (parseFloat(cs.borderTopWidth) > 0) tally(borders, toHex(cs.borderTopColor));
    const r = Math.round(parseFloat(cs.borderTopLeftRadius)); if (r > 0) tally(radius, String(r > 500 ? 999 : r));
    for (const k of ['paddingTop', 'paddingLeft', 'marginBottom', 'gap']) { const v = Math.round(parseFloat(cs[k])); if (v > 0 && v <= 160) tally(spacing, String(v)); }
  }
  const top = (m, n) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, c]) => ({ value: k, count: c }));
  const sample = (sel, n = 4) => [...document.querySelectorAll(sel)].filter(vis).slice(0, n).map((el) => {
    const cs = getComputedStyle(el);
    return { text: clean(el.innerText || el.value || el.placeholder).slice(0, 30), color: toHex(cs.color), bg: toHex(cs.backgroundColor), border: parseFloat(cs.borderTopWidth) > 0 ? toHex(cs.borderTopColor) : null,
      radius: Math.round(parseFloat(cs.borderTopLeftRadius)), height: Math.round(el.getBoundingClientRect().height), paddingY: Math.round(parseFloat(cs.paddingTop)), paddingX: Math.round(parseFloat(cs.paddingLeft)),
      fontSize: Math.round(parseFloat(cs.fontSize)), fontWeight: cs.fontWeight, shadow: cs.boxShadow !== 'none' ? cs.boxShadow.slice(0, 80) : null };
  });
  const style = {
    colors: top(colors, 12), backgrounds: top(bgs, 12), borders: top(borders, 8), fonts: top(fonts, 6), sizes: top(sizes, 16), radius: top(radius, 8), spacing: top(spacing, 16),
    buttons: sample('button, a[class*=btn i], a[class*=button i], [role=button]', 6), inputs: sample('input[type=text], input[type=email], input[type=search], input:not([type]), select, textarea', 4),
    cards: sample('[class*=card i], article', 3),
  };

  // schema.org 結構化資料（JSON-LD）：只帶原文，價格由 Worker 以程式解析；點餐頁常是每個商品一段，最多 200 段、每段 50KB、合計 600KB
  const jsonLd = []; let ldSize = 0;
  for (const x of document.querySelectorAll('script[type="application/ld+json"]')) {
    const t = x.textContent || '';
    if (!t.trim() || t.length > 50_000 || ldSize + t.length > 600_000 || jsonLd.length >= 200) continue;
    jsonLd.push(t); ldSize += t.length;
  }

  return {
    jsonLd,
    title: clean(document.title).slice(0, 200),
    description: clean(document.querySelector('meta[name=description]')?.content).slice(0, 300),
    lang: document.documentElement.lang || null,
    text, media, headings, links, linkHints, convertHints, storeHints, nav: [...new Set(nav)].slice(0, 30), forms, ctas, images, imagesNoAlt,
    viewportMeta: document.querySelector('meta[name=viewport]')?.content || null,
    scrollHeight: document.documentElement.scrollHeight,
    features: {
      passwordInput: !!document.querySelector('input[type=password]'), searchInput: !!document.querySelector('input[type=search], input[name=q], input[name=keyword]'),
      formFields: forms.reduce((n, f) => n + f.fields, 0), convFields: forms.filter((f) => f.kind === 'conversion').reduce((n, f) => n + f.fields, 0), searchForm: forms.some((f) => f.kind === 'search'), bookCta, pager, article: !!document.querySelector('article') && text.length > 1500, mainText: text.length, priceLike, cards,
    },
    style,
  };
}

// 可能是防機器人驗證頁（Cloudflare、Akamai、reCAPTCHA…）：記錄並停止，不嘗試繞過
export function looksLikeChallenge({ status, title = '', text = '' }) {
  const t = `${title} ${text.slice(0, 600)}`.toLowerCase();
  return [403, 429, 503].includes(status) && /(just a moment|attention required|verify you are human|captcha|access denied|checking your browser|請稍候|驗證您是人類|bot detection|are you a robot)/i.test(t)
    || /(cf-chl|challenge-platform|verify you are human|captcha-delivery)/i.test(t);
}
