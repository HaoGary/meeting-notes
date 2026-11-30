// 版面操作（純函式，回傳新的 schema，不修改原物件）
import { newId } from '../schema';

const copy = (s) => structuredClone(s);

export function findItem(schema, id) {
  for (const sec of schema.sections) {
    const index = sec.items.findIndex((it) => it.id === id);
    if (index >= 0) return { section: sec, index, item: sec.items[index] };
  }
  return null;
}
export const sectionOf = (schema, itemId) => findItem(schema, itemId)?.section || null;

export function updateItem(schema, id, patch) {
  const s = copy(schema);
  const f = findItem(s, id); if (!f) return schema;
  Object.assign(f.item, typeof patch === 'function' ? patch(f.item) : patch);
  return s;
}
export function updateSection(schema, id, patch) {
  const s = copy(schema);
  const sec = s.sections.find((x) => x.id === id); if (!sec) return schema;
  Object.assign(sec, patch);
  return s;
}
export function insertItem(schema, sectionId, index, item) {
  const s = copy(schema);
  const sec = s.sections.find((x) => x.id === sectionId) || s.sections[s.sections.length - 1];
  sec.items.splice(index == null || index < 0 ? sec.items.length : index, 0, item);
  return s;
}
export function removeItem(schema, id) {
  const s = copy(schema);
  for (const sec of s.sections) sec.items = sec.items.filter((it) => it.id !== id);
  return s;
}
export function moveItem(schema, id, toSectionId, toIndex) {
  const f = findItem(schema, id); if (!f) return schema;
  const s = removeItem(schema, id);
  const target = s.sections.find((x) => x.id === toSectionId);
  if (!target) return schema;
  target.items.splice(Math.max(0, Math.min(toIndex ?? target.items.length, target.items.length)), 0, structuredClone(f.item));
  return s;
}
export function addSection(schema, afterId) {
  const s = copy(schema);
  const sec = { id: newId('s'), title: '新區塊', description: '', items: [] };
  const i = afterId ? s.sections.findIndex((x) => x.id === afterId) : -1;
  s.sections.splice(i >= 0 ? i + 1 : s.sections.length, 0, sec);
  return { schema: s, section: sec };
}
export function removeSection(schema, id) {
  const s = copy(schema);
  s.sections = s.sections.filter((x) => x.id !== id);
  return s;
}
export function moveSection(schema, from, to) {
  const s = copy(schema);
  const [sec] = s.sections.splice(from, 1);
  s.sections.splice(to, 0, sec);
  return s;
}
// 移除欄位時，一併清掉其他欄位參照它的顯示條件
export function dropConditionRefs(schema, attributeId) {
  const s = copy(schema);
  for (const sec of s.sections) for (const it of sec.items) {
    if (!it.visibleIf?.rules) continue;
    it.visibleIf.rules = it.visibleIf.rules.filter((r) => r.attributeId !== attributeId);
    if (!it.visibleIf.rules.length) delete it.visibleIf;
  }
  return s;
}
