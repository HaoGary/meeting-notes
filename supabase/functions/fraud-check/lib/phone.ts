// 號碼解析：libphonenumber-js（max 版才能判斷手機／市話），預設台灣
// - 接受 09xx、02-xxxx、+886、886 開頭、台灣國際冠碼（002／005／006／007／009／019）與其他國際號碼
// - 回傳 E.164 與搜尋用的幾種常見寫法；無效號碼回傳 null，不呼叫任何外部服務
import { parsePhoneNumberFromString } from 'npm:libphonenumber-js@1.13.19/max';

const TYPE_LABEL: Record<string, string> = {
  MOBILE: '手機', FIXED_LINE: '市話', FIXED_LINE_OR_MOBILE: '市話或手機', TOLL_FREE: '免付費電話', PREMIUM_RATE: '付費語音', SHARED_COST: '分攤費用電話',
  VOIP: '網路電話', PERSONAL_NUMBER: '個人號碼', PAGER: '呼叫器', UAN: '企業代表號', VOICEMAIL: '語音信箱',
};

export type Phone = { e164: string; country: string | null; type: string | null; typeLabel: string; national: string; international: string; variants: string[] };

export function normalizePhone(input: unknown): Phone | null {
  let s = String(input ?? '').trim();
  if (!s || s.length > 32 || /[^\d+\-().\s#*]/.test(s)) return null;
  s = s.replace(/[\s().-]/g, '');
  if (/^(002|005|006|007|009|019)\d{6,}/.test(s)) s = `+${s.slice(3)}`; // 台灣國際冠碼
  else if (/^00\d{6,}/.test(s)) s = `+${s.slice(2)}`;
  else if (/^886\d{8,10}$/.test(s)) s = `+${s}`;
  const p = parsePhoneNumberFromString(s, 'TW');
  if (!p || !p.isValid()) return null;
  const type = p.getType() ?? null;
  const national = p.formatNational();
  const digits = national.replace(/\D/g, '');
  const variants = [...new Set([digits, national.replace(/\s/g, '-'), p.number, p.formatInternational()])].filter((v) => v.replace(/\D/g, '').length >= 7);
  return { e164: p.number, country: p.country ?? null, type, typeLabel: type ? TYPE_LABEL[type] ?? '其他' : '無法判斷', national, international: p.formatInternational(), variants: variants.slice(0, 4) };
}

// 查詢紀錄只存雜湊（加上伺服器端的鹽，避免反查號碼）
export async function hashNumber(e164: string, salt: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${e164}`));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}
