// 瀏覽器擷取（書籤小工具）：使用者在自己的瀏覽器開好競品頁面後點書籤，讀取頁面文字與結構，交給後台的擷取視窗確認後送出
// - 不在背景自動擷取、不繞過驗證：只讀取使用者當下看到的頁面
// - 資料用 postMessage 交給後台視窗（指定後台的網址來源），後台以登入中的帳號上傳；書籤本身不保存任何金鑰
// - 長度上限與資料庫 ca_add_browser_page 相同（資料庫端會再截斷一次）

export const CAPTURE_LIMITS = { title: 200, text: 8000, description: 300, headings: 30, headingText: 120, nav: 30, navText: 40, ctas: 20, ctaText: 24, note: 200 };
export const CAPTURE_MSG = 'ca-capture';
export const CAPTURE_ACK = 'ca-capture-ack';

// 在競品頁面上執行（書籤小工具）：只能使用瀏覽器內建 API，不能引用本檔案的其他變數（會被轉成字串放進書籤）
export function extractPage(doc, win) {
  var clean = function (t) { return String(t || '').replace(/\s+/g, ' ').trim(); };
  var uniq = function (list, n, len) { var out = []; for (var i = 0; i < list.length && out.length < n; i++) { var t = clean(list[i]); if (t && t.length <= len && out.indexOf(t) < 0) out.push(t); } return out; };
  var vis = function (el) { var r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  // 主要內容排在前面：頁首、選單、頁尾、側欄的文字移到最後（避免 8000 字的額度都用在選單上；仍保留不刪除）
  var CHROME = 'header, nav, footer, aside, [role=navigation], [role=banner], [role=contentinfo]';
  var read = function (root) {
    if (!root) return '';
    var body = clean(root.innerText || ''); var tail = []; var els = root.querySelectorAll(CHROME);
    for (var j = 0; j < els.length; j++) {
      var up = els[j].parentElement && els[j].parentElement.closest(CHROME);
      if (up && up !== root && root.contains(up)) continue; // 只處理最外層，內層已包含在外層文字中
      var t = clean(els[j].innerText || ''); var k = t ? body.indexOf(t) : -1;
      if (k >= 0) { body = body.slice(0, k) + ' ' + body.slice(k + t.length); tail.push(t); }
    }
    return clean(body + ' ' + tail.join(' '));
  };
  var main = doc.querySelector('main') || doc.body;
  var text = read(main);
  if (text.length < 200 && doc.body && main !== doc.body) text = read(doc.body);
  var headings = []; var hs = doc.querySelectorAll('h1, h2, h3');
  for (var i = 0; i < hs.length && headings.length < 30; i++) { var ht = clean(hs[i].innerText); if (ht && ht.length <= 120 && vis(hs[i])) headings.push({ level: Number(hs[i].tagName.slice(1)), text: ht }); }
  var nav = [].map.call(doc.querySelectorAll('nav a, header a'), function (a) { return a.innerText; });
  var ctas = [].filter.call(doc.querySelectorAll('button, a[role=button], [class*=button i], [class*=btn i]'), vis).map(function (b) { return b.innerText; });
  var desc = doc.querySelector('meta[name=description]');
  return {
    url: String(win.location.href), title: clean(doc.title).slice(0, 200), text: text.slice(0, 8000),
    meta: { description: clean(desc && desc.content).slice(0, 300), headings: headings, nav: uniq(nav, 30, 40), ctas: uniq(ctas, 20, 24), forms: doc.querySelectorAll('form').length,
      priceLike: /(NT\$|TWD|\$|元|起)\s*[\d,]{3,}/.test(text) },
    viewport: win.innerWidth || 0,
  };
}

// 書籤程式碼：讀取頁面 → 開啟後台擷取視窗 → 每 0.5 秒送一次資料直到後台回覆（最多 2 分鐘，讓使用者有時間登入）
export function buildBookmarklet({ appUrl, projectId, siteId }) {
  const target = `${appUrl}#ca-capture-${projectId}~${siteId}`;
  const origin = new URL(appUrl).origin;
  const js = `(function(){try{var d=(${extractPage.toString()})(document,window);var w=window.open(${JSON.stringify(target)},'ca_capture','width=760,height=900');`
    + `if(!w){alert('瀏覽器擋住了彈出視窗，請允許後再點一次');return;}var n=0;var t=setInterval(function(){n++;try{w.postMessage({type:${JSON.stringify(CAPTURE_MSG)},v:1,data:d},${JSON.stringify(origin)});}catch(e){}if(n>240)clearInterval(t);},500);`
    + `window.addEventListener('message',function(e){if(e.origin===${JSON.stringify(origin)}&&e.data&&e.data.type===${JSON.stringify(CAPTURE_ACK)})clearInterval(t);});`
    + `}catch(e){alert('這個網站不允許執行擷取工具，請改用手動上傳截圖');}})();`;
  return `javascript:${encodeURIComponent(js)}`;
}

// 後台收到的資料：只接受預期的欄位與型別，並套用長度上限（來自其他網站的資料一律視為不可信）
const str = (v, n) => String(typeof v === 'string' ? v : '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, n);
const strList = (v, n, len) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string').map((x) => str(x, len)).filter(Boolean).slice(0, n);
export function normalizeCapture(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const url = str(raw.url, 2000);
  if (!/^https?:\/\//i.test(url)) return null;
  const m = raw.meta && typeof raw.meta === 'object' ? raw.meta : {};
  const L = CAPTURE_LIMITS;
  return {
    url, title: str(raw.title, L.title), text: str(raw.text, L.text),
    meta: {
      description: str(m.description, L.description),
      headings: (Array.isArray(m.headings) ? m.headings : []).filter((h) => h && /^[1-6]$/.test(String(h.level))).map((h) => ({ level: Number(h.level), text: str(h.text, L.headingText) })).filter((h) => h.text).slice(0, L.headings),
      nav: strList(m.nav, L.nav, L.navText), ctas: strList(m.ctas, L.ctas, L.ctaText),
      forms: Number.isInteger(m.forms) && m.forms >= 0 && m.forms < 1000 ? m.forms : 0, priceLike: m.priceLike === true,
    },
    viewport: Number.isFinite(raw.viewport) ? raw.viewport : 0,
  };
}

// 網域比對（與資料庫 ca_host 相同：小寫、去掉 www.）
export const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
export const sameSite = (a, b) => !!hostOf(a) && hostOf(a) === hostOf(b);

// 頁面類型猜測（使用者可改）：依網址路徑
export function guessCategory(url) {
  let p = '';
  try { p = new URL(url).pathname.toLowerCase(); } catch { return 'other'; }
  if (/^\/?([a-z]{2}(-[a-z]{2})?\/?)?$/.test(p)) return 'home';
  if (/search|productlist|result|keyword/.test(p)) return 'search';
  if (/product\/\d|itinerary|tours?\/[^/]+\/?$|detail|\/p\//.test(p)) return 'detail';
  if (/list|category|destination|region/.test(p)) return 'listing';
  if (/contact|service|help/.test(p)) return 'contact';
  if (/about/.test(p)) return 'about';
  if (/login|signin|member|account/.test(p)) return 'auth';
  if (/blog|article|news|guide/.test(p)) return 'article';
  return 'other';
}
export const deviceOf = (viewport) => (viewport && viewport < 768 ? 'mobile' : 'desktop');
