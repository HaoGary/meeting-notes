// 動態表單：欄位有效設定（屬性 + 表單覆寫）、初始值、驗證
// 第 3 輪儲存資料與第 4 輪後端驗證都使用相同規則
import { computeVisibility, isEmptyValue } from './conditions';
import { fieldItems } from './schema';
import { isoToday } from './format';

export { isEmptyValue };

// 表單內的有效設定：表單可覆寫顯示名稱、提示文字、必填、預設值；其餘跟著屬性
export function fieldMeta(item, attr) {
  const o = item?.overrides || {}; const c = attr?.config || {};
  return {
    label: o.label || attr?.name || '',
    placeholder: o.placeholder ?? c.placeholder ?? '',
    required: o.required ?? !!c.required,
    default: o.default !== undefined ? o.default : c.default ?? null,
  };
}

const resolveDefault = (type, d) => {
  if (type === 'date' && d === 'today') return isoToday();
  if (type === 'checkbox') return Array.isArray(d) ? [...d] : [];
  if (type === 'subtable' || type === 'file' || type === 'image') return [];
  return d ?? null;
};

export const defaultValueFor = (item, attr) => resolveDefault(attr.type, fieldMeta(item, attr).default);

export function initialValues(schema, attrsById) {
  const out = {};
  for (const it of fieldItems(schema)) {
    const a = attrsById[it.attributeId]; if (!a) continue;
    out[a.id] = resolveDefault(a.type, fieldMeta(it, a).default);
  }
  return out;
}
export const emptyRow = (attr, attrsById) => Object.fromEntries((attr.config.columns || []).map((c) => {
  const ca = attrsById[c.attributeId];
  return [c.attributeId, ca ? resolveDefault(ca.type, ca.config.default) : null];
}));

const FORMATS = {
  email: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Email 格式不正確'],
  phone: [/^[0-9+\-()#\s]{6,20}$/, '電話號碼格式不正確'],
  url: [/^https?:\/\/[^\s]+\.[^\s]+$/, '網址需以 http:// 或 https:// 開頭'],
};
// 身分證字號（含檢查碼）
function validTwId(v) {
  if (!/^[A-Z][12]\d{8}$/.test(v)) return false;
  const codes = 'ABCDEFGHJKLMNPQRSTUVXYWZIO';
  const n = codes.indexOf(v[0]) + 10;
  const digits = [Math.floor(n / 10), n % 10, ...v.slice(1).split('').map(Number)];
  const w = [1, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1];
  return digits.reduce((s, d, i) => s + d * w[i], 0) % 10 === 0;
}
const decimalsOf = (n) => (String(n).split('.')[1] || '').length;

// 單一欄位驗證；回傳錯誤訊息或 null
export function validateField(attr, meta, value) {
  const v = attr.config?.validation || {};
  if (isEmptyValue(value)) return meta.required ? (attr.type === 'file' || attr.type === 'image' ? '請上傳檔案' : ['radio', 'select', 'checkbox'].includes(attr.type) ? '請選擇' : '此欄位為必填') : null;
  switch (attr.type) {
    case 'text': case 'textarea': {
      const s = String(value);
      if (v.minLength && s.length < v.minLength) return `至少需要 ${v.minLength} 個字`;
      if (v.maxLength && s.length > v.maxLength) return `最多 ${v.maxLength} 個字`;
      if (attr.type === 'text' && v.format) {
        if (v.format === 'id_tw') return validTwId(s.toUpperCase()) ? null : '身分證字號格式不正確';
        if (v.format === 'pattern') { try { return new RegExp(v.pattern).test(s) ? null : v.patternMessage || '格式不正確'; } catch { return null; } }
        const [re, msg] = FORMATS[v.format] || []; if (re && !re.test(s)) return msg;
      }
      return null;
    }
    case 'number': case 'currency': {
      if (typeof value !== 'number' || Number.isNaN(value)) return '請輸入數字';
      if (v.min != null && value < v.min) return `不可小於 ${v.min}`;
      if (v.max != null && value > v.max) return `不可大於 ${v.max}`;
      if (decimalsOf(value) > (v.decimals ?? 0)) return (v.decimals ?? 0) ? `最多 ${v.decimals} 位小數` : '請輸入整數';
      return null;
    }
    case 'date': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '日期格式不正確';
      if (v.noPast && value < isoToday()) return '不可早於今天';
      if (v.noFuture && value > isoToday()) return '不可晚於今天';
      return null;
    }
    case 'time': {
      if (!/^\d{2}:\d{2}$/.test(value)) return '時間格式不正確';
      if (v.minTime && value < v.minTime) return `不可早於 ${v.minTime}`;
      if (v.maxTime && value > v.maxTime) return `不可晚於 ${v.maxTime}`;
      return null;
    }
    case 'radio': case 'select': {
      const o = (attr.config.options || []).find((x) => x.value === value);
      return o ? null : '選項不存在';
    }
    case 'checkbox': {
      if (!Array.isArray(value)) return '格式不正確';
      if (v.minSelect && value.length < v.minSelect) return `至少選 ${v.minSelect} 項`;
      if (v.maxSelect && value.length > v.maxSelect) return `最多選 ${v.maxSelect} 項`;
      return null;
    }
    case 'file': case 'image': {
      if (v.maxFiles && value.length > v.maxFiles) return `最多 ${v.maxFiles} 個檔案`;
      if (v.maxSizeMB && value.some((f) => f.size > v.maxSizeMB * 1024 * 1024)) return `每個檔案不可超過 ${v.maxSizeMB} MB`;
      return null;
    }
    default: return null;
  }
}

// 整份表單驗證：隱藏的欄位不驗證；子表格逐列驗證（錯誤鍵為 attrId.row.colAttrId）
export function validateValues(schema, attrsById, values) {
  const errors = {};
  const visible = computeVisibility(schema, values);
  for (const it of fieldItems(schema)) {
    const a = attrsById[it.attributeId]; if (!a || visible[a.id] === false) continue;
    const meta = fieldMeta(it, a); const value = values[a.id];
    if (a.type === 'subtable') {
      const rows = Array.isArray(value) ? value : [];
      const v = a.config.validation || {};
      if (meta.required && !rows.length) errors[a.id] = '請至少新增 1 列';
      else if (v.minRows && rows.length < v.minRows) errors[a.id] = `至少需要 ${v.minRows} 列`;
      else if (v.maxRows && rows.length > v.maxRows) errors[a.id] = `最多 ${v.maxRows} 列`;
      rows.forEach((row, i) => {
        for (const c of a.config.columns || []) {
          const ca = attrsById[c.attributeId]; if (!ca) continue;
          const e = validateField(ca, { required: !!ca.config.required }, row[c.attributeId]);
          if (e) errors[`${a.id}.${i}.${ca.id}`] = e;
        }
      });
      continue;
    }
    const e = validateField(a, meta, value);
    if (e) errors[a.id] = e;
  }
  return { errors, visible };
}
