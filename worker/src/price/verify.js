// 價格來源頁驗證：以 Worker 既有的無頭瀏覽器讀取搜尋結果的來源網頁
// - 遵守 robots.txt；遇到防機器人驗證或錯誤就停止（不嘗試繞過）；只連公開網際網路（netguard）
// - 只讀一頁、不截圖、不跟隨連結；回傳頁面標題、內文與 JSON-LD 原文，價格由 collect.js 以程式解析
import { UA, USER_AGENT_TOKEN, fetchText, settle } from '../crawl.js';
import { parseRobots } from '../discover.js';
import { extractInPage, looksLikeChallenge } from '../extract.js';

// 店家公告彈窗會鎖住捲動，捲到才載入的分類就讀不到（實測 TeaTop nidin 點餐頁少抓「找鮮奶」8 筆）
// 只按彈窗內文字為「關閉／關閉視窗／我知道了／Close／×」的按鈕（或 Esc）；不點連結、不按送出鈕
export const CLOSE_LABEL = /^(?:關閉(?:視窗|公告)?|我知道了|知道了|close|×|✕|x)$/i;
export async function dismissDialogs(page, rounds = 3) {
  for (let i = 0; i < rounds; i++) {
    await page.keyboard.press('Escape').catch(() => {});
    const clicked = await page.evaluate((src) => {
      const re = new RegExp(src, 'i');
      const vw = innerWidth; const vh = innerHeight;
      const visible = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
      const covers = (e) => { const cs = getComputedStyle(e); if (cs.position !== 'fixed') return false; const r = e.getBoundingClientRect(); return r.width * r.height > vw * vh * 0.3; };
      const dialogs = [...document.querySelectorAll('[role="dialog"],[aria-modal="true"],dialog[open],.modal,.q-dialog,.el-dialog,.ant-modal,body *')]
        .filter((e) => visible(e) && (e.matches('[role="dialog"],[aria-modal="true"],dialog[open],.modal,.q-dialog,.el-dialog,.ant-modal') || covers(e)));
      for (const d of dialogs) {
        const btn = [...d.querySelectorAll('button,[role="button"]')].find((b) => visible(b) && !b.closest('a[href]') && !(b.type === 'submit' && b.form)
          && (re.test((b.innerText || '').trim()) || re.test((b.getAttribute('aria-label') || '').trim())));
        if (btn) { btn.click(); return true; }
      }
      return false;
    }, CLOSE_LABEL.source).catch(() => false);
    if (!clicked) break;
    await page.waitForTimeout(400);
  }
}

export function createVerifier({ browser, guard, timeoutMs = 30_000 }) {
  const robotsCache = new Map(); // origin → robots
  return async function verify(url) {
    let u; try { u = new URL(url); } catch { return { ok: false, error: '網址格式不正確' }; }
    if (!(await guard.allowedUrl(url))) return { ok: false, error: '網址指向非公開位址，不讀取' };
    if (!robotsCache.has(u.origin)) robotsCache.set(u.origin, parseRobots((await fetchText(`${u.origin}/robots.txt`, guard)) || '', USER_AGENT_TOKEN));
    if (!robotsCache.get(u.origin).allowed(url)) return { ok: false, error: '網站的 robots.txt 不允許讀取這個頁面' };
    const context = await browser.newContext({ userAgent: UA(false), locale: 'zh-TW', serviceWorkers: 'block', viewport: { width: 1280, height: 900 } });
    try {
      await guard.attach(context);
      await context.route(/\.(mp4|webm|mov|m3u8|mp3|woff2?|ttf)(\?|$)/i, (r) => r.abort());
      const page = await context.newPage();
      const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
      await dismissDialogs(page);
      await settle(page, { maxWaitMs: 2500, maxScroll: 15000 }).catch(() => {});
      const status = res?.status() || 0;
      const data = await page.evaluate(extractInPage, { maxText: 8000 }).catch(() => null);
      if (!data) return { ok: false, status, error: '無法讀取來源頁內容' };
      if (looksLikeChallenge({ status, title: data.title, text: data.text })) return { ok: false, status, error: '網站啟用防機器人驗證，未讀取（不嘗試繞過）' };
      if (status >= 400) return { ok: false, status, error: `來源頁回應 HTTP ${status}` };
      return { ok: true, status, finalUrl: page.url(), title: data.title, text: data.text, jsonLd: data.jsonLd || [] };
    } catch (e) {
      return { ok: false, error: /Timeout/i.test(String(e?.message)) ? '來源頁載入逾時' : '無法開啟來源頁' };
    } finally { await context.close().catch(() => {}); }
  };
}
