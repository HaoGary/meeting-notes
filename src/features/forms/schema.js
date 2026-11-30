// 表單版面格式（form_versions.schema）
// {
//   format: 'form-layout@1',
//   sections: [{ id, title, description, collapsible, items: [
//     { id, kind: 'field', attributeId, span: 1–12, rows?, newRow?, overrides: { label, placeholder, required, default }, visibleIf?: { logic: 'and'|'or', rules: [{ attributeId, op, value }] } },
//     { id, kind: 'text', content, span },
//   ] }],
// }
// 版面只保存「屬性 ID」與排版設定；資料（form_records.data）以屬性 ID 為鍵，與版面分開儲存，
// 所以調整版面、移除欄位都不會改動既有資料。
export const LAYOUT_FORMAT = 'form-layout@1';
export const newId = (p = 'i') => `${p}${Math.random().toString(36).slice(2, 9)}`;
export const emptySchema = () => ({ format: LAYOUT_FORMAT, sections: [{ id: newId('s'), title: '', description: '', items: [] }] });

// 版面中的欄位（不含說明文字）
export const fieldItems = (schema) => (schema?.sections || []).flatMap((s) => s.items || []).filter((it) => it.kind === 'field');
// 版面直接引用與子表格間接引用的屬性 ID
export function referencedAttributeIds(schema, attrsById = {}) {
  const ids = new Set();
  for (const it of fieldItems(schema)) {
    ids.add(it.attributeId);
    for (const col of attrsById[it.attributeId]?.config?.columns || []) ids.add(col.attributeId);
  }
  return ids;
}
export const fieldCount = (schema) => fieldItems(schema).length;

// 深拷貝並重新產生區塊／項目 ID（複製表單時使用，屬性 ID 不變）
export function cloneSchema(schema) {
  const s = JSON.parse(JSON.stringify(schema || emptySchema()));
  for (const sec of s.sections || []) { sec.id = newId('s'); for (const it of sec.items || []) it.id = newId('i'); }
  return s;
}
