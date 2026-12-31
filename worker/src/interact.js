// 方案 2：安全互動探索（規格見 docs/ai-competitor-analysis.md 第 9.3 節）
// 在首頁、列表頁、搜尋頁做「不會在對方系統產生資料」的互動，取得互動後才出現的網址與內容：
// 1. 展開：<details>、分頁籤（role=tab）、手風琴（aria-expanded=false）→ 展開後的文字併入該頁內容
// 2. 更多：「更多／查看更多／載入更多」按鈕（不是連到其他頁的連結），最多點 2 次 → 新出現的連結
// 3. 搜尋：判定為搜尋的 GET 表單（沒有個資欄位、送出鈕為搜尋等），下拉選單用第一個有值的選項 → 結果頁網址
//    任務走查（專案設定測試關鍵字時）：只在搜尋欄輸入該關鍵字；沒有 GET 搜尋表單時，在搜尋欄輸入後按 Enter（非 GET 請求一律攔截）
// 安全規則（程式強制）：
// - 互動期間攔截所有非 GET 請求（POST、PUT…），確保不會送出任何資料
// - 不點擊黑名單文字的按鈕（送出、報名、購買、登入…）；文字欄位只在搜尋欄輸入測試關鍵字，其他欄位不輸入
// - 不送出含姓名、電話、Email、地址、密碼等欄位的表單；不送出 POST 表單

export const BLOCK_TEXT = /(送出|確認|報名|預訂|預約|購買|立即訂|加入購物車|購物車|結帳|付款|登入|登錄|註冊|登出|刪除|訂閱|下載|submit|send|buy|order|checkout|pay|log ?in|sign ?in|sign ?up|register|log ?out|delete|subscribe|download)/i;
export const MORE_TEXT = /^(更多|查看更多|看更多|載入更多|顯示更多|展開|展開更多|more|load more|show more|view more)[\s.…>＞›»]*$/i;
export const SEARCH_SUBMIT = /^(搜尋|搜索|查詢|篩選|search|find|filter|go|開始搜尋|立即搜尋|找行程|找門市|搜尋門市)$/i;
const PERSONAL = /(name|email|e-mail|mail|phone|tel|mobile|cellphone|address|password|姓名|名字|電話|手機|信箱|郵件|地址|身分證|密碼|card|信用卡)/i;

/**
 * page：已載入完成的頁面；allow：{ forms, clicks } 本站剩餘次數；isAllowedUrl(url)：同網域、robots、排除路徑
 * 回傳 { urls: [{ url, via }], text: 互動後新增的文字, used: { forms, clicks } }
 */
export const SEARCH_FIELD = /(搜尋|搜索|關鍵字|關鍵詞|目的地|想去|search|keyword|query|destination|^q$|^kw$|^s$)/i;
export async function interactPage(page, { allow = { forms: 3, clicks: 10 }, isAllowedUrl = () => true, timeoutMs = 15_000, log = () => {}, keyword = '' } = {}) {
  const started = Date.now();
  const left = () => timeoutMs - (Date.now() - started);
  const used = { forms: 0, clicks: 0 };
  const urls = []; const seenUrls = new Set(); let walk = null;
  const addUrl = (u, via) => { if (u && !seenUrls.has(u) && isAllowedUrl(u)) { seenUrls.add(u); urls.push({ url: u, via }); } };
  // 互動期間攔截非 GET 請求（不送出任何資料）
  const guard = async (route) => { if (route.request().method() !== 'GET') { log(`[interact] 攔截 ${route.request().method()} ${route.request().url()}`); return route.abort(); } return route.fallback(); };
  await page.route('**/*', guard);
  const startUrl = page.url();
  const textOf = () => page.evaluate(() => (document.querySelector('main, [role=main], article') || document.body).innerText).catch(() => '');
  const linksOf = () => page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.href).filter((h) => /^https?:/i.test(h))).catch(() => []);
  const before = await textOf(); const beforeLinks = new Set(await linksOf());
  try {
    // 1. 展開：details 直接打開；分頁籤與手風琴逐一點擊
    await page.evaluate(() => document.querySelectorAll('details:not([open])').forEach((d) => { d.open = true; })).catch(() => {});
    const toggles = await page.$$('[role=tab][aria-selected="false"], button[aria-expanded="false"], [role=button][aria-expanded="false"]');
    for (const el of toggles.slice(0, 6)) {
      if (used.clicks >= allow.clicks || left() < 2000) break;
      const label = ((await el.innerText().catch(() => '')) || (await el.getAttribute('aria-label').catch(() => '')) || '').trim().slice(0, 40);
      if (!label || BLOCK_TEXT.test(label) || !(await el.isVisible().catch(() => false))) continue;
      if (await el.evaluate((e) => !!e.closest('nav, header') || (e.tagName === 'A' && /^https?:/.test(e.getAttribute('href') || ''))).catch(() => true)) continue; // 不點導覽列與一般連結
      await el.click({ timeout: 2000, noWaitAfter: true }).catch(() => {}); used.clicks++;
      await page.waitForTimeout(400);
      if (page.url() !== startUrl) { addUrl(page.url(), 'expand'); await page.goBack({ timeout: 8000 }).catch(() => {}); }
    }
    // 2. 更多：按鈕或沒有實際網址的連結
    const mores = await page.$$('button, [role=button], a[href="#"], a[href^="javascript"], a:not([href])');
    let moreClicks = 0;
    for (const el of mores) {
      if (moreClicks >= 2 || used.clicks >= allow.clicks || left() < 2000) break;
      const label = ((await el.innerText().catch(() => '')) || '').trim();
      if (!MORE_TEXT.test(label) || !(await el.isVisible().catch(() => false))) continue;
      await el.click({ timeout: 2000, noWaitAfter: true }).catch(() => {}); used.clicks++; moreClicks++;
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      if (page.url() !== startUrl) { addUrl(page.url(), 'more'); await page.goBack({ timeout: 8000 }).catch(() => {}); }
    }
    for (const l of await linksOf()) if (!beforeLinks.has(l)) addUrl(l, 'more');
    const after = await textOf();
    const extra = newText(before, after);
    // 3. 搜尋表單（GET、沒有個資欄位、送出鈕為搜尋）；不輸入文字，下拉選單選第一個有值的選項
    const forms = await page.$$('form');
    for (const f of forms) {
      if (used.forms >= allow.forms || left() < 4000) break;
      const info = await f.evaluate((form, args) => {
        const P = new RegExp(args.personal, 'i'); const S = new RegExp(args.search, 'i');
        const fields = [...form.querySelectorAll('input, select, textarea')].filter((i) => !['hidden', 'submit', 'button', 'reset', 'image'].includes(i.type));
        const label = (i) => `${i.name || ''} ${i.id || ''} ${i.placeholder || ''} ${i.getAttribute('aria-label') || ''} ${i.labels?.[0]?.innerText || ''}`;
        const personal = fields.some((i) => ['email', 'tel', 'password'].includes(i.type) || P.test(label(i)));
        const btn = form.querySelector('button[type=submit], input[type=submit], button:not([type])');
        const text = (btn?.innerText || btn?.value || '').replace(/\s+/g, '');
        const method = (form.getAttribute('method') || 'get').toLowerCase();
        const visible = form.getBoundingClientRect().height > 0;
        return { personal, text, method, visible, hasBtn: !!btn, textarea: fields.some((i) => i.tagName === 'TEXTAREA') };
      }, { personal: PERSONAL.source, search: SEARCH_SUBMIT.source }).catch(() => null);
      if (!info || !info.visible || !info.hasBtn || info.personal || info.textarea || info.method !== 'get' || !SEARCH_SUBMIT.test(info.text)) continue;
      let typed = false;
      if (keyword && !walk) {
        const input = await f.evaluateHandle((form, args) => { const F = new RegExp(args.field, 'i'); return [...form.querySelectorAll('input[type=search], input[type=text], input:not([type])')].find((i) => i.getBoundingClientRect().height > 0 && F.test(`${i.name || ''} ${i.id || ''} ${i.placeholder || ''} ${i.getAttribute('aria-label') || ''} ${i.type}`)) || null; }, { field: SEARCH_FIELD.source }).catch(() => null);
        const el = input?.asElement?.(); if (el) { await el.fill(keyword, { timeout: 2000 }).then(() => { typed = true; }).catch(() => {}); }
      }
      await f.evaluate((form) => form.querySelectorAll('select').forEach((s) => { if (!s.value) { const o = [...s.options].find((x) => x.value); if (o) { s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); } } })).catch(() => {});
      const btn = await f.$('button[type=submit], input[type=submit], button:not([type])');
      used.forms++;
      await Promise.all([page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {}), btn.click({ timeout: 3000 }).catch(() => {})]);
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
      if (page.url() !== startUrl) { if (typed && !walk) walk = { keyword, url: page.url(), method: 'form' }; addUrl(page.url(), 'search'); await page.goBack({ timeout: 8000 }).catch(() => {}); }
    }
    // 任務走查：沒有可用的 GET 搜尋表單時（例如沒有 <form> 的搜尋元件），在搜尋欄輸入關鍵字後按 Enter；
    // 網址沒變再點同一區塊內的「搜尋」按鈕（改在同一頁開啟結果，不另開分頁）；非 GET 請求一律攔截
    if (keyword && !walk && used.forms < allow.forms && left() > 5000) {
      const box = await page.evaluateHandle((args) => {
        const F = new RegExp(args.field, 'i'); const P = new RegExp(args.personal, 'i');
        return [...document.querySelectorAll('input[type=search], input[type=text], input:not([type])')].find((i) => {
          const l = `${i.name || ''} ${i.id || ''} ${i.placeholder || ''} ${i.getAttribute('aria-label') || ''} ${i.title || ''} ${i.labels?.[0]?.innerText || ''} ${i.type}`;
          const f = i.closest('form');
          return i.getBoundingClientRect().height > 0 && F.test(l) && !P.test(l) && (!f || (f.getAttribute('method') || 'get').toLowerCase() === 'get');
        }) || null;
      }, { field: SEARCH_FIELD.source, personal: PERSONAL.source }).catch(() => null);
      const el = box?.asElement?.();
      if (el) {
        used.forms++;
        const done = async (method) => { if (page.url() !== startUrl) { walk = { keyword, url: page.url(), method }; addUrl(page.url(), 'search'); await page.goBack({ timeout: 8000 }).catch(() => {}); return true; } return false; };
        await el.fill(keyword, { timeout: 2000 }).catch(() => {});
        await Promise.all([page.waitForLoadState('domcontentloaded', { timeout: 6000 }).catch(() => {}), el.press('Enter', { timeout: 2000 }).catch(() => {})]);
        await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
        if (!(await done('enter')) && left() > 3000) {
          // 同一區塊（往上最多 6 層）內文字為搜尋的按鈕
          const btn = await el.evaluateHandle((input, args) => {
            const S = new RegExp(args.search, 'i'); const B = new RegExp(args.block, 'i');
            for (let n = input.parentElement, d = 0; n && d < 6; n = n.parentElement, d++) {
              const b = [...n.querySelectorAll('button, a, input[type=submit], input[type=button], [role=button]')].find((x) => { const t = (x.innerText || x.value || x.getAttribute('aria-label') || '').replace(/\s+/g, ''); return x.getBoundingClientRect().height > 0 && S.test(t) && !B.test(t); });
              if (b) return b;
            }
            return null;
          }, { search: SEARCH_SUBMIT.source, block: BLOCK_TEXT.source }).catch(() => null);
          const b = btn?.asElement?.();
          if (b) {
            await el.fill(keyword, { timeout: 2000 }).catch(() => {});
            // 不另開分頁：結果在同一頁開啟（同一頁才有非 GET 攔截）
            await b.evaluate((x) => { x.removeAttribute('target'); x.closest('form')?.removeAttribute('target'); }).catch(() => {});
            await page.evaluate(() => { window.open = (u) => { if (u) location.href = u; return null; }; }).catch(() => {});
            await Promise.all([page.waitForLoadState('domcontentloaded', { timeout: 6000 }).catch(() => {}), b.click({ timeout: 3000 }).catch(() => {})]);
            await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
            await done('button');
          }
        }
      }
    }
    return { urls, text: extra, used, walk };
  } finally {
    await page.unroute('**/*', guard).catch(() => {});
  }
}

// 互動後新增的文字（以行為單位比對），最多 2,000 字
export function newText(before, after, max = 2000) {
  const old = new Set(String(before || '').split('\n').map((x) => x.trim()).filter(Boolean));
  const add = String(after || '').split('\n').map((x) => x.trim()).filter((x) => x && !old.has(x));
  return [...new Set(add)].join('\n').slice(0, max);
}
