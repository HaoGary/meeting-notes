// 版面操作（純函式，回傳新的 schema，不修改原物件）
// 只複製有變動的區塊與項目，其餘沿用原本的物件，讓畫布只重繪有變動的欄位
import { newId } from '../schema';

const mapSections = (schema, fn) => {
  let changed = false;
  const sections = schema.sections.map((sec) => { const next = fn(sec); if (next !== sec) changed = true; return next; });
  return changed ? { ...schema, sections } : schema;
};

export function findItem(schema, id) {
  for (const sec of schema.sections) {
    const index = sec.items.findIndex((it) => it.id === id);
    if (index >= 0) return { section: sec, index, item: sec.items[index] };
  }
  return null;
}
export const sectionOf = (schema, itemId) => findItem(schema, itemId)?.section || null;

export function updateItem(schema, id, patch) {
  return mapSections(schema, (sec) => (sec.items.some((it) => it.id === id)
    ? { ...sec, items: sec.items.map((it) => (it.id === id ? { ...it, ...(typeof patch === 'function' ? patch(it) : patch) } : it)) }
    : sec));
}
export function updateSection(schema, id, patch) {
  return mapSections(schema, (sec) => (sec.id === id ? { ...sec, ...patch } : sec));
}
export function insertItem(schema, sectionId, index, item) {
  const target = schema.sections.find((x) => x.id === sectionId) || schema.sections[schema.sections.length - 1];
  return mapSections(schema, (sec) => {
    if (sec !== target) return sec;
    const items = [...sec.items];
    items.splice(index == null || index < 0 ? items.length : index, 0, item);
    return { ...sec, items };
  });
}
export function removeItem(schema, id) {
  return mapSections(schema, (sec) => (sec.items.some((it) => it.id === id) ? { ...sec, items: sec.items.filter((it) => it.id !== id) } : sec));
}
export function moveItem(schema, id, toSectionId, toIndex) {
  const f = findItem(schema, id); if (!f) return schema;
  if (!schema.sections.some((x) => x.id === toSectionId)) return schema;
  const s = removeItem(schema, id);
  const target = s.sections.find((x) => x.id === toSectionId);
  return insertItem(s, toSectionId, Math.max(0, Math.min(toIndex ?? target.items.length, target.items.length)), f.item);
}
export function addSection(schema, afterId) {
  const sec = { id: newId('s'), title: '新區塊', description: '', items: [] };
  const sections = [...schema.sections];
  const i = afterId ? sections.findIndex((x) => x.id === afterId) : -1;
  sections.splice(i >= 0 ? i + 1 : sections.length, 0, sec);
  return { schema: { ...schema, sections }, section: sec };
}
export function removeSection(schema, id) {
  return { ...schema, sections: schema.sections.filter((x) => x.id !== id) };
}
export function moveSection(schema, from, to) {
  const sections = [...schema.sections];
  const [sec] = sections.splice(from, 1);
  sections.splice(to, 0, sec);
  return { ...schema, sections };
}
// 移除欄位時，一併清掉其他欄位參照它的顯示條件
export function dropConditionRefs(schema, attributeId) {
  const hasRef = (it) => it.visibleIf?.rules?.some((r) => r.attributeId === attributeId);
  return mapSections(schema, (sec) => (sec.items.some(hasRef) ? {
    ...sec,
    items: sec.items.map((it) => {
      if (!hasRef(it)) return it;
      const rules = it.visibleIf.rules.filter((r) => r.attributeId !== attributeId);
      const { visibleIf, ...rest } = it;
      return rules.length ? { ...rest, visibleIf: { ...visibleIf, rules } } : rest;
    }),
  } : sec));
}
