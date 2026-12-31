// 可疑網址查詢：只分析網址本身與政府公開資料，不連線到被查詢的網站（避免觸發惡意內容）
// - 官方黑名單：165 遭停止解析涉詐網站（警政署 CSV）、數位產業署停止解析網址清單（JSON），每天同步一次
// - 網域註冊日期：IANA RDAP（各註冊局官方 RDAP 服務）
// - 網址特徵：IP 網址、國際化網域（xn--）、仿冒品牌、短網址、常見濫用頂級網域、@ 混淆、過多子網域
// - 查無資料不代表安全
import { domainToUnicode } from 'node:url';

export const SOURCES = {
  npa165: { label: '165 遭停止解析涉詐網站', url: 'https://opdadm.moi.gov.tw/api/v1/no-auth/resource/api/dataset/29E8E643-88ED-4952-B21E-BD42A3B7108C/resource/F568ED0E-B6AE-4695-A669-92FC41EC723D/download', page: 'https://data.gov.tw/dataset/176455' },
  moda: { label: '數位產業署停止解析網址清單', url: 'https://www-api.moda.gov.tw/OpenData/Files/16352', page: 'https://data.gov.tw/dataset/165027' },
} as const;
export type Source = keyof typeof SOURCES;

export type ParsedUrl = { input: string; href: string; host: string; hostUnicode: string; domain: string; isIp: boolean; scheme: string; path: string; hasAt: boolean; punycode: boolean };

// 兩段式公共尾碼（常見）：用來取得主網域；其他一律取最後兩段
const TWO_PART = /\.(com|net|org|gov|edu|idv|mil|co|ac|or|ne|go|gob|nic)\.[a-z]{2}$/;

export function registrable(host: string) {
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  return parts.slice(TWO_PART.test(host) ? -3 : -2).join('.');
}

export function parseUrl(input: unknown): ParsedUrl | null {
  let s = String(input ?? '').trim().replace(/[\u200b-\u200d\ufeff]/g, '').replace(/^[<"'（(]+|[>"'）)。，,]+$/g, '');
  if (!s || s.length > 2048 || /\s/.test(s)) return null;
  s = s.replace(/^hxxps?/i, (m) => m.replace(/x/gi, 't')).replace(/\[\.\]/g, '.'); // 去除常見的「防誤點」寫法
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[');
  if (!isIp && (!host.includes('.') || !/^[a-z0-9.-]+$/.test(host) || host.length > 253)) return null;
  return {
    input: String(input).slice(0, 300), href: `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname.slice(0, 120)}`,
    host, hostUnicode: isIp ? host : domainToUnicode(host) || host, domain: isIp ? host : registrable(host), isIp,
    scheme: u.protocol.replace(':', ''), path: u.pathname, hasAt: /^[a-z]+:\/\/[^/]*@/i.test(s), punycode: host.split('.').some((p) => p.startsWith('xn--')),
  };
}

// 黑名單比對的候選：完整主機名稱與每一層上層網域（到主網域為止）
export function candidates(p: ParsedUrl) {
  if (p.isIp) return [p.host];
  const parts = p.host.split('.');
  const min = p.domain.split('.').length;
  const out: string[] = [];
  for (let i = 0; i <= parts.length - min; i++) out.push(parts.slice(i).join('.'));
  return out;
}

// ── 網址特徵 ──
const SHORTENERS = new Set(['bit.ly', 'reurl.cc', 'tinyurl.com', 'pse.is', 'lihi.cc', 'lihi1.com', 'lihi2.com', 'lihi3.com', 'ppt.cc', 'goo.gl', 't.co', 'is.gd', 'cutt.ly', 'rebrand.ly', 'shorturl.at', 'tiny.cc', 'ow.ly', 'rb.gy', 'v.gd', 'x.gd', 's.id', 'risu.io', 'myppt.cc', 'lurl.cc']);
const ABUSED_TLD = new Set(['top', 'xyz', 'shop', 'vip', 'icu', 'buzz', 'cyou', 'cfd', 'sbs', 'click', 'link', 'rest', 'live', 'online', 'site', 'store', 'fun', 'monster', 'bond', 'lol', 'win', 'work', 'support', 'help', 'cc', 'ws', 'tk', 'ml', 'ga', 'cf', 'gq']);
// 常被仿冒的品牌：名稱出現在網址裡，但主網域不是官方網域
export const BRANDS: { name: string; keys: RegExp; official: string[] }[] = [
  { name: 'PChome', keys: /pchome|pc24h|24hpc/, official: ['pchome.com.tw'] },
  { name: '蝦皮', keys: /shopee|shoppe/, official: ['shopee.tw', 'shopee.com', 'shopee.sg'] },
  { name: 'momo', keys: /momoshop|momo-?buy/, official: ['momoshop.com.tw', 'momo.dm'] },
  { name: '露天', keys: /ruten/, official: ['ruten.com.tw'] },
  { name: '中華郵政', keys: /post-?gov|chunghwa-?post|twpost|taiwan-?post|postserv/, official: ['post.gov.tw'] },
  { name: '監理服務', keys: /mvdis|thb-?gov|fine-?pay/, official: ['mvdis.gov.tw', 'thb.gov.tw'] },
  { name: 'LINE', keys: /line-?(me|login|pay|tw)|linepay/, official: ['line.me', 'line.biz', 'linecorp.com'] },
  { name: 'Apple', keys: /apple-?id|icloud-?|appleid/, official: ['apple.com', 'icloud.com'] },
  { name: 'Google', keys: /google-?(verify|account|login)|gmail-?/, official: ['google.com', 'gmail.com'] },
  { name: 'Facebook', keys: /facebook-?|fb-?(login|support|verify)|meta-?(support|verify)/, official: ['facebook.com', 'fb.com', 'meta.com'] },
  { name: '國泰世華', keys: /cathaybk|cathay-?bank/, official: ['cathaybk.com.tw'] },
  { name: '中國信託', keys: /ctbc/, official: ['ctbcbank.com', 'ctbc.com.tw'] },
  { name: '玉山銀行', keys: /esunbank|e-?sun/, official: ['esunbank.com', 'esunbank.com.tw'] },
  { name: '台新銀行', keys: /taishin/, official: ['taishinbank.com.tw'] },
  { name: '富邦', keys: /fubon/, official: ['fubon.com', 'taipeifubon.com.tw'] },
  { name: '台灣銀行', keys: /bot-?(com|bank)|bankoftaiwan/, official: ['bot.com.tw'] },
  { name: '證券交易所', keys: /twse/, official: ['twse.com.tw'] },
  { name: '藍新金流', keys: /newebpay/, official: ['newebpay.com'] },
  { name: '綠界金流', keys: /ecpay/, official: ['ecpay.com.tw'] },
  { name: '7-ELEVEN', keys: /7-?eleven|ibon/, official: ['7-11.com.tw', 'ibon.com.tw'] },
  { name: '全家', keys: /family-?mart|famiport/, official: ['family.com.tw'] },
];

export type UrlSignal = { key: string; label: string; detail: string; weight: number };

export function urlSignals(p: ParsedUrl): UrlSignal[] {
  const out: UrlSignal[] = [];
  const tld = p.host.split('.').pop() || '';
  if (p.isIp) out.push({ key: 'ip', label: '直接使用 IP 位址', detail: '正規網站很少用 IP 位址當網址', weight: 20 });
  if (p.punycode) out.push({ key: 'punycode', label: '國際化網域（可能用相似字元）', detail: `實際網域為 ${p.host}`, weight: 25 });
  if (p.hasAt) out.push({ key: 'at', label: '網址含有 @ 混淆', detail: '@ 前面的文字會被忽略，實際前往後面的網域', weight: 20 });
  if (!p.isIp && SHORTENERS.has(p.domain)) out.push({ key: 'shortener', label: '短網址', detail: '看不到實際目的地，請勿直接點開', weight: 10 });
  if (!p.isIp && ABUSED_TLD.has(tld) && !SHORTENERS.has(p.domain)) out.push({ key: 'tld', label: `常被濫用的網域尾碼（.${tld}）`, detail: '不代表一定是詐騙，但需提高警覺', weight: 10 });
  if (!p.isIp && p.host.split('.').length - p.domain.split('.').length >= 3) out.push({ key: 'subdomain', label: '子網域層數過多', detail: p.host, weight: 10 });
  const flat = p.host.replace(/\./g, '-');
  for (const b of BRANDS) {
    if (b.keys.test(flat) && !b.official.some((d) => p.host === d || p.host.endsWith(`.${d}`))) {
      out.push({ key: 'brand', label: `疑似仿冒「${b.name}」`, detail: `網址含有品牌名稱，但不是官方網域（${b.official.join('、')}）`, weight: 30 });
      break;
    }
  }
  return out;
}

export const isGovTw = (host: string) => /(^|\.)gov\.tw$/.test(host);

// ── 黑名單資料解析 ──
export type BlockRow = { domain: string; source: Source; label: string | null; listed_on: string | null };
const ymd = (s: unknown) => {
  const t = String(s ?? '').trim();
  const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const roc = /^(\d{2,3})[/.-]?(\d{2})[/.-]?(\d{2})$/.exec(t); // 民國年
  return roc ? `${Number(roc[1]) + 1911}-${roc[2]}-${roc[3]}` : null;
};
const hostOf = (s: unknown) => parseUrl(s)?.host ?? null;

// 數位產業署 JSON：[{ 一頁式數位經濟詐騙網站, 偽冒網址, 網域名稱, 停止解析日期 }]
export function parseModa(j: unknown): BlockRow[] {
  if (!Array.isArray(j)) return [];
  // deno-lint-ignore no-explicit-any
  return j.map((r: any) => ({ domain: hostOf(r?.['網域名稱']) || hostOf(r?.['偽冒網址']) || '', source: 'moda' as const, label: String(r?.['一頁式數位經濟詐騙網站'] ?? '').slice(0, 120) || null, listed_on: ymd(r?.['停止解析日期']) }))
    .filter((r) => r.domain);
}

// 簡易 CSV（支援引號）
export function csvRows(text: string) {
  const rows: string[][] = []; let row: string[] = []; let cur = ''; let q = false;
  const s = text.replace(/^\ufeff/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

// 警政署 165 CSV：欄位 WEBSITE_NM、WEBURL、CNT、STA_SDATE、STA_EDATE（依政府資料開放平臺欄位說明）
export function parseNpa(text: string): BlockRow[] {
  const rows = csvRows(text);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toUpperCase());
  const iUrl = head.findIndex((h) => h === 'WEBURL' || h.includes('網址'));
  const iName = head.findIndex((h) => h === 'WEBSITE_NM' || h.includes('名稱'));
  const iDate = head.findIndex((h) => h === 'STA_EDATE' || h.includes('迄'));
  if (iUrl < 0) return [];
  return rows.slice(1).map((r) => ({ domain: hostOf(r[iUrl]) || '', source: 'npa165' as const, label: iName >= 0 ? r[iName]?.trim().slice(0, 120) || null : null, listed_on: iDate >= 0 ? ymd(r[iDate]) : null }))
    .filter((r) => r.domain);
}

// ── RDAP：網域註冊日期 ──
let bootstrap: { at: number; map: Map<string, string> } | null = null;
export async function rdapBase(tld: string, fetchImpl: typeof fetch = fetch) {
  if (!bootstrap || Date.now() - bootstrap.at > 864e5) {
    const r = await fetchImpl('https://data.iana.org/rdap/dns.json', { signal: AbortSignal.timeout(5_000) });
    if (!r.ok) throw new Error(`bootstrap ${r.status}`);
    // deno-lint-ignore no-explicit-any
    const j: any = await r.json();
    const map = new Map<string, string>();
    for (const [tlds, urls] of j?.services ?? []) for (const t of tlds) map.set(String(t).toLowerCase(), String(urls?.[0] || ''));
    bootstrap = { at: Date.now(), map };
  }
  return bootstrap.map.get(tld) || null;
}

export async function rdapRegistered(domain: string, fetchImpl: typeof fetch = fetch): Promise<{ registered: string | null; error: string | null }> {
  try {
    const base = await rdapBase(domain.split('.').pop() || '', fetchImpl);
    if (!base) return { registered: null, error: '這個網域尾碼沒有提供 RDAP 查詢' };
    const r = await fetchImpl(`${base.replace(/\/?$/, '/')}domain/${domain}`, { headers: { Accept: 'application/rdap+json' }, signal: AbortSignal.timeout(5_000) });
    if (r.status === 404) return { registered: null, error: '查無註冊資料（網域可能不存在或已被停用）' };
    if (!r.ok) return { registered: null, error: `註冊資料查詢失敗（HTTP ${r.status}）` };
    // deno-lint-ignore no-explicit-any
    const j: any = await r.json();
    // deno-lint-ignore no-explicit-any
    const ev = (j?.events ?? []).find((e: any) => e?.eventAction === 'registration');
    const d = ev?.eventDate ? String(ev.eventDate).slice(0, 10) : null;
    return { registered: d && Number.isFinite(Date.parse(d)) ? d : null, error: d ? null : '註冊資料沒有提供建立日期' };
  } catch { return { registered: null, error: '註冊資料查詢逾時' }; }
}

export function ageSignal(registered: string | null, now = Date.now()): UrlSignal | null {
  if (!registered) return null;
  const days = Math.floor((now - Date.parse(registered)) / 864e5);
  if (days < 30) return { key: 'young', label: `網域剛註冊 ${Math.max(days, 0)} 天`, detail: `註冊日期 ${registered}；詐騙網站多半是新註冊的網域`, weight: 30 };
  if (days < 180) return { key: 'young', label: `網域註冊未滿半年（${days} 天）`, detail: `註冊日期 ${registered}`, weight: 15 };
  return null;
}

export type UrlLevel = 'high' | 'medium' | 'low' | 'insufficient';
export function scoreUrl(block: BlockRow[], signals: UrlSignal[], thirdParty: number) {
  let s = block.length ? 80 : 0;
  s += signals.reduce((n, x) => n + x.weight, 0);
  s += Math.min(3, thirdParty) * 20;
  s = Math.min(100, s);
  const level: UrlLevel = !block.length && !signals.length && !thirdParty ? 'insufficient' : s >= 70 ? 'high' : s >= 40 ? 'medium' : 'low';
  return { level, score: level === 'insufficient' ? null : s };
}
