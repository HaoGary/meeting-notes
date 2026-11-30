// 表單資料：整理、搜尋、篩選、排序、顯示文字（預覽模式後端與前端共用；第 4 輪後端用 SQL 實作相同規則）
import { isEmptyValue } from './conditions';
import { fieldItems } from './schema';
import { fmtNumber } from './format';

// 系統欄位（列表可顯示、排序、篩選）
export const SYSTEM_COLUMNS = [
  { key: '_createdAt', label: '建立時間', type: 'datetime' },
  { key: '_createdBy', label: '建立者', type: 'user' },
  { key: '_updatedAt', label: '最後更新', type: 'datetime' },
  { key: '_updatedBy', label: '更新者', type: 'user' },
  { key: '_version', label: '填寫版本', type: 'version' },
];
export const SYSTEM = Object.fromEntries(SYSTEM_COLUMNS.map((c) => [c.key, c]));
export const isSystem = (k) => k?.startsWith('_');

// 儲存前整理：只保留目前版面中「顯示中」的欄位；隱藏欄位清空；已從版面移除的欄位保留原值
export function cleanRecordData(schema, attrsById, data, prev = {}, visible = {}) {
  const inLayout = new Set(fieldItems(schema).map((it) => it.attributeId));
  const out = {};
  for (const [k, v] of Object.entries(prev || {})) if (!inLayout.has(k)) out[k] = v;
  for (const id of inLayout) {
    const a = attrsById[id]; if (!a || visible[id] === false) continue;
    let v = data[id];
    if (typeof v === 'string') v = v.replace(/\s+$/, '');
    if (a.type === 'subtable' && Array.isArray(v)) {
      const cols = (a.config.columns || []).map((c) => c.attributeId);
      v = v.map((row) => Object.fromEntries(cols.filter((c) => !isEmptyValue(row?.[c])).map((c) => [c, row[c]]))).filter((row) => Object.keys(row).length);
    }
    if (!isEmptyValue(v)) out[id] = v;
  }
  return out;
}

// 欄位值的純文字（列表、搜尋、匯出用）
export function valueText(attr, v, attrsById = {}) {
  if (isEmptyValue(v) || !attr) return '';
  const label = (x) => (attr.config.options || []).find((o) => o.value === x)?.label ?? x;
  switch (attr.type) {
    case 'radio': case 'select': return label(v);
    case 'checkbox': return (Array.isArray(v) ? v : [v]).map(label).join('、');
    case 'number': return fmtNumber(v, attr.config.validation?.decimals ?? 0);
    case 'currency': return `${attr.config.validation?.currency || 'TWD'} ${fmtNumber(v, attr.config.validation?.decimals ?? 0)}`;
    case 'file': case 'image': return v.map((f) => f.name).join('、');
    case 'subtable': {
      const first = attr.config.columns?.[0]; const ca = first && attrsById[first.attributeId];
      return `${v.length} 列${ca ? `：${v.map((r) => valueText(ca, r[ca.id], attrsById)).filter(Boolean).slice(0, 3).join('、')}${v.length > 3 ? '…' : ''}` : ''}`;
    }
    default: return String(v);
  }
}
export const systemValue = (r, key) => ({ _createdAt: r.createdAt, _updatedAt: r.updatedAt, _createdBy: r.createdByName, _updatedBy: r.updatedByName, _version: r.versionNo }[key]);

// 篩選條件：{ key, op, value }，key 為屬性 ID 或系統欄位
export const FILTER_OPS = {
  contains: '包含', ncontains: '不包含', eq: '等於', neq: '不等於', gt: '大於', gte: '大於等於', lt: '小於', lte: '小於等於', in: '是其中之一', filled: '有填寫', empty: '未填寫',
};
export const NO_VALUE_OPS = ['filled', 'empty'];
export function filterOpsFor(type) {
  switch (type) {
    case 'text': case 'textarea': case 'user': return ['contains', 'ncontains', 'eq', 'neq', 'filled', 'empty'];
    case 'number': case 'currency': case 'version': return ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'filled', 'empty'];
    case 'date': case 'time': case 'datetime': return ['eq', 'gte', 'lte', 'filled', 'empty'];
    case 'radio': case 'select': return ['in', 'filled', 'empty'];
    case 'checkbox': return ['contains', 'in', 'filled', 'empty'];
    default: return ['filled', 'empty'];
  }
}
const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function match(f, attr, raw, attrsById) {
  const type = attr ? attr.type : SYSTEM[f.key]?.type;
  let v = type === 'datetime' ? (raw ? dayOf(raw) : null) : raw;
  if (f.op === 'filled') return !isEmptyValue(v);
  if (f.op === 'empty') return isEmptyValue(v);
  if (isEmptyValue(v)) return f.op === 'neq' || f.op === 'ncontains';
  const want = f.value;
  if (f.op === 'in') {
    const list = Array.isArray(want) ? want : [want];
    return Array.isArray(v) ? v.some((x) => list.includes(x)) : list.includes(v);
  }
  if (type === 'checkbox' && f.op === 'contains') return v.includes(want);
  if (['number', 'currency', 'version'].includes(type)) {
    const n = Number(want);
    return { eq: v === n, neq: v !== n, gt: v > n, gte: v >= n, lt: v < n, lte: v <= n }[f.op] ?? true;
  }
  const text = attr ? valueText(attr, v, attrsById) : String(v);
  const w = String(want ?? '');
  switch (f.op) {
    case 'contains': return text.toLowerCase().includes(w.toLowerCase());
    case 'ncontains': return !text.toLowerCase().includes(w.toLowerCase());
    case 'eq': return String(v) === w || text === w;
    case 'neq': return String(v) !== w && text !== w;
    case 'gt': return String(v) > w;
    case 'gte': return String(v) >= w;
    case 'lt': return String(v) < w;
    case 'lte': return String(v) <= w;
    default: return true;
  }
}
const raw = (r, key) => (isSystem(key) ? systemValue(r, key) : r.data?.[key]);

export function filterRecords(rows, filters, attrsById) {
  const valid = (filters || []).filter((f) => f.key && f.op && (NO_VALUE_OPS.includes(f.op) || !isEmptyValue(f.value)));
  if (!valid.length) return rows;
  return rows.filter((r) => valid.every((f) => match(f, attrsById[f.key], raw(r, f.key), attrsById)));
}

// 關鍵字：比對所有欄位的顯示文字（含選項名稱、子表格內容、檔名）與建立者
export function searchRecords(rows, q, attrsById) {
  const k = String(q || '').trim().toLowerCase();
  if (!k) return rows;
  const words = k.split(/\s+/);
  return rows.filter((r) => {
    const parts = [r.createdByName, r.updatedByName];
    for (const [id, v] of Object.entries(r.data || {})) {
      const a = attrsById[id]; if (!a) continue;
      parts.push(valueText(a, v, attrsById));
      if (a.type === 'subtable' && Array.isArray(v)) for (const row of v) for (const [cid, cv] of Object.entries(row)) parts.push(valueText(attrsById[cid], cv, attrsById));
    }
    const hay = parts.filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function sortRecords(rows, sort, attrsById) {
  if (!sort?.key) return rows;
  const a = attrsById[sort.key];
  const keyOf = (r) => {
    const v = raw(r, sort.key);
    if (isEmptyValue(v)) return null;
    if (!a) return v;
    if (['radio', 'select'].includes(a.type)) return (a.config.options || []).findIndex((o) => o.value === v);
    if (['checkbox', 'file', 'image', 'subtable'].includes(a.type)) return v.length;
    return v;
  };
  const dir = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((x, y) => {
    const p = keyOf(x); const q = keyOf(y);
    if (p == null && q == null) return y.createdAt - x.createdAt;
    if (p == null) return 1; if (q == null) return -1; // 空值永遠排最後
    const c = typeof p === 'number' && typeof q === 'number' ? p - q : String(p).localeCompare(String(q), 'zh-Hant', { numeric: true });
    return c * dir || y.createdAt - x.createdAt;
  });
}

// 預設列表欄位：版面前 6 個適合在表格顯示的欄位 + 最後更新
export function defaultColumns(schema, attrsById) {
  const cols = fieldItems(schema).map((it) => attrsById[it.attributeId]).filter((a) => a && !['textarea', 'file', 'image', 'subtable'].includes(a.type)).slice(0, 6).map((a) => a.id);
  return [...cols, '_updatedAt'];
}
