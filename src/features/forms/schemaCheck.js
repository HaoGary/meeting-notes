// 版面檢查：儲存草稿時檢查結構（checkSchema），發布前再檢查內容是否完整（publishProblems）
// 正式版（第 4 輪）後端會用相同規則再驗證一次
import { LAYOUT_FORMAT, fieldItems } from './schema';
import { CONDITION_OPS } from './conditions';

const MAX_SECTIONS = 30;
const MAX_ITEMS = 200;

export function checkSchema(schema, attrsById) {
  if (!schema || schema.format !== LAYOUT_FORMAT || !Array.isArray(schema.sections)) return '版面格式不正確';
  if (!schema.sections.length) return '表單至少需要 1 個區塊';
  if (schema.sections.length > MAX_SECTIONS) return `區塊最多 ${MAX_SECTIONS} 個`;
  const ids = new Set(); const attrs = new Set(); let count = 0;
  for (const sec of schema.sections) {
    if (!sec.id || ids.has(sec.id)) return '區塊 ID 重複';
    ids.add(sec.id);
    if (String(sec.title || '').length > 60) return '區塊標題最多 60 字';
    if (String(sec.description || '').length > 300) return '區塊說明最多 300 字';
    if (!Array.isArray(sec.items)) return '版面格式不正確';
    for (const it of sec.items) {
      count += 1;
      if (!it.id || ids.has(it.id)) return '欄位 ID 重複';
      ids.add(it.id);
      if (!Number.isInteger(it.span) || it.span < 1 || it.span > 12) return '欄位寬度需為 1–12';
      if (it.rows != null && (!Number.isInteger(it.rows) || it.rows < 1 || it.rows > 20)) return '欄位高度需為 1–20';
      if (it.kind === 'text') {
        if (String(it.content || '').length > 2000) return '說明文字最多 2000 字';
      } else if (it.kind === 'field') {
        const a = attrsById[it.attributeId];
        if (!a) return '版面中有不存在的屬性';
        if (attrs.has(it.attributeId)) return `「${a.name}」在表單中重複出現`;
        attrs.add(it.attributeId);
        const o = it.overrides || {};
        if (o.label != null && String(o.label).length > 60) return '顯示名稱最多 60 字';
        if (o.placeholder != null && String(o.placeholder).length > 80) return '提示文字最多 80 字';
      } else return '版面格式不正確';
    }
  }
  if (count > MAX_ITEMS) return `欄位最多 ${MAX_ITEMS} 個`;
  // 顯示條件只能參照同一張表單內的欄位
  for (const it of fieldItems(schema)) {
    for (const r of it.visibleIf?.rules || []) {
      if (!attrs.has(r.attributeId) || r.attributeId === it.attributeId) return `「${attrsById[it.attributeId].name}」的顯示條件參照了表單中沒有的欄位`;
      if (!CONDITION_OPS[r.op]) return '顯示條件的比較方式不正確';
    }
  }
  return null;
}

export function publishProblems(schema, attrsById) {
  const out = [];
  const fields = fieldItems(schema);
  if (!fields.length) out.push('表單至少需要 1 個欄位才能發布');
  for (const it of fields) {
    const a = attrsById[it.attributeId];
    if (a?.type === 'subtable' && !(a.config.columns || []).length) out.push(`子表格「${a.name}」還沒有設定欄位`);
    for (const r of it.visibleIf?.rules || []) {
      if (CONDITION_OPS[r.op]?.needsValue && (r.value == null || r.value === '')) out.push(`「${it.overrides?.label || a?.name}」的顯示條件缺少比較值`);
    }
  }
  return out;
}
