// 產業辨識（競品分析 › 市場數據 第二階段）
// 1. 從已擷取頁面的完整 HTML 找統一編號（以檢查碼驗證，避免電話、訂單號碼誤判）
// 2. 以全國營業(稅籍)登記 CSV（串流）查出登記的行業代號（事實資料，標示「登記」）
// 3. 我方（市場研究：所有網站）沒有登記資料時，才由 Master Agent 從有消費資料的產業中推薦（標示「AI 推薦」）
// 結果寫在 Master 分析結果 data.industries；使用者在畫面確認後才用於市場數據。
import { TAX_CSV_URL, consumptionCodeOf, fetchLines, parseCsvLine } from './market.js';

const LABEL = /(營利事業統一編號|統一編號|統一編碼|公司統編|統編|稅籍編號|BAN|Tax\s*ID)/i;

// 統一編號檢查碼（財政部規則：加權積的各位數相加，能被 5 整除；第 7 碼為 7 時另一種算法也可）
export function validBan(ban) {
  if (!/^\d{8}$/.test(ban) || /^0{8}$/.test(ban)) return false;
  const w = [1, 2, 1, 2, 1, 2, 4, 1];
  const parts = [...ban].map((d, i) => { const p = Number(d) * w[i]; return Math.floor(p / 10) + (p % 10); });
  const sum = parts.reduce((a, b) => a + b, 0);
  if (sum % 5 === 0) return true;
  return ban[6] === '7' && (sum + 1) % 5 === 0;
}

// 只採用緊接在「統一編號」等字樣後面的 8 位數字
export function findBans(html) {
  const text = String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ');
  const out = [];
  const re = new RegExp(`${LABEL.source}[\\s:：#()（）/]{0,6}(\\d{8})(?!\\d)`, 'gi');
  for (const m of text.matchAll(re)) { const ban = m[2]; if (validBan(ban) && !out.includes(ban)) out.push(ban); }
  return out;
}

// 首頁、關於、聯絡、隱私等頁面最常出現統一編號；每站最多看 4 頁
const PRIORITY = [/^\/?$/, /about|company|關於/i, /contact|聯絡/i, /privacy|terms|policy|隱私|條款/i];
export function pickPages(pages, siteId, max = 4) {
  const own = pages.filter((p) => p.site_id === siteId && p.html_path && p.status === 'done');
  const score = (p) => { const i = PRIORITY.findIndex((re) => re.test(p.path || '')); return i < 0 ? 9 : i; };
  return own.sort((a, b) => score(a) - score(b) || (a.depth || 0) - (b.depth || 0)).slice(0, max);
}

// 串流稅籍 CSV，只取指定統編的行業代號（主行業在前）
export async function lookupBans(bans, lines) {
  const want = new Set(bans); const found = new Map(); let header = null;
  for await (const raw of lines) {
    const line = raw.replace(/^﻿/, '');
    if (!line.trim()) continue;
    if (!header) {
      const cols = parseCsvLine(line);
      header = { ban: cols.indexOf('統一編號'), name: cols.indexOf('營業人名稱'), codes: ['行業代號', '行業代號1', '行業代號2', '行業代號3'].map((k) => [cols.indexOf(k), cols.indexOf(k.replace('行業代號', '名稱'))]) };
      if (header.ban < 0) throw new Error('稅籍資料沒有「統一編號」欄位');
      continue;
    }
    // 先用字串比對過濾，命中才解析整行（160 萬筆中只找幾筆）
    let hit = false; for (const b of want) if (line.includes(b)) { hit = true; break; }
    if (!hit) continue;
    const cols = parseCsvLine(line);
    const ban = cols[header.ban];
    if (!want.has(ban)) continue;
    const codes = header.codes.filter(([i]) => i >= 0 && /^\d{6}$/.test(cols[i] || '')).map(([i, n]) => ({ code: cols[i], name: n >= 0 ? cols[n] : null }));
    found.set(ban, { ban, name: cols[header.name] || null, codes });
    if (found.size === want.size) break;
  }
  return found;
}

// 每個網站的統編與登記行業；有統編才下載稅籍 CSV
export async function recognizeRegistry({ store, sites, pages, lines = () => fetchLines(TAX_CSV_URL), log = console.log }) {
  const perSite = [];
  for (const s of sites) {
    let ban = null;
    for (const p of pickPages(pages, s.id)) {
      try { const html = (await store.download(p.html_path)).toString('utf-8'); ban = findBans(html)[0] || null; } catch (e) { log(`[industry] 讀取 ${p.path} 失敗：${e.message}`); }
      if (ban) break;
    }
    perSite.push({ siteId: s.id, ban, codes: [] });
  }
  const bans = [...new Set(perSite.map((x) => x.ban).filter(Boolean))];
  if (bans.length) {
    try {
      const found = await lookupBans(bans, lines());
      for (const x of perSite) if (x.ban && found.has(x.ban)) x.codes = found.get(x.ban).codes;
    } catch (e) { log('[industry] 稅籍查詢失敗', e.message); }
  }
  return perSite;
}

// 決定建議產業：主要網站（我方；市場研究則為全部網站）有登記行業 → 登記；否則採 AI 推薦（只接受候選清單內的代碼）
export function suggestIndustries({ sites, registry, candidates, aiPicks = [] }) {
  const byCode = new Map(candidates.map((c) => [c.code, c]));
  const own = sites.find((s) => s.is_own);
  const primary = registry.filter((r) => (own ? r.siteId === own.id : true));
  const counts = new Map();
  for (const r of primary) for (const c of r.codes) { const k = consumptionCodeOf(c.code); if (byCode.has(k)) counts.set(k, (counts.get(k) || 0) + (r.codes[0] === c ? 2 : 1)); }
  if (counts.size) {
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([code]) => ({ code, name: byCode.get(code).name, source: 'registry' }));
  }
  const seen = new Set();
  return aiPicks.filter((p) => byCode.has(p.code) && !seen.has(p.code) && seen.add(p.code)).slice(0, 3)
    .map((p) => ({ code: p.code, name: byCode.get(p.code).name, source: 'ai', reason: String(p.reason || '').slice(0, 80) }));
}
