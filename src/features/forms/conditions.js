// 欄位顯示條件：visibleIf = { logic: 'and' | 'or', rules: [{ attributeId, op, value }] }
export const isEmptyValue = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);

export const CONDITION_OPS = {
  eq: { label: '等於', needsValue: true },
  neq: { label: '不等於', needsValue: true },
  contains: { label: '包含', needsValue: true },
  gt: { label: '大於', needsValue: true },
  lt: { label: '小於', needsValue: true },
  filled: { label: '有填寫', needsValue: false },
  empty: { label: '未填寫', needsValue: false },
};

// 依來源欄位類型可用的比較方式
export function opsFor(type) {
  if (type === 'checkbox') return ['contains', 'filled', 'empty'];
  if (type === 'radio' || type === 'select') return ['eq', 'neq', 'filled', 'empty'];
  if (type === 'number' || type === 'currency' || type === 'date' || type === 'time') return ['eq', 'neq', 'gt', 'lt', 'filled', 'empty'];
  return ['eq', 'neq', 'contains', 'filled', 'empty'];
}
// 可以當作條件來源的欄位類型
export const CONDITION_SOURCE_TYPES = ['text', 'textarea', 'number', 'currency', 'date', 'time', 'radio', 'checkbox', 'select'];

function test(rule, v) {
  const want = rule.value;
  switch (rule.op) {
    case 'filled': return !isEmptyValue(v);
    case 'empty': return isEmptyValue(v);
    case 'eq': return !isEmptyValue(v) && String(v) === String(want);
    case 'neq': return String(v ?? '') !== String(want ?? '');
    case 'contains': return Array.isArray(v) ? v.includes(want) : String(v ?? '').includes(String(want ?? ''));
    case 'gt': return !isEmptyValue(v) && (typeof v === 'number' ? v > Number(want) : String(v) > String(want));
    case 'lt': return !isEmptyValue(v) && (typeof v === 'number' ? v < Number(want) : String(v) < String(want));
    default: return true;
  }
}

// 判斷欄位是否顯示；被隱藏的欄位作為條件來源時視為未填寫（避免連鎖顯示錯亂）
export function computeVisibility(schema, values) {
  const items = (schema?.sections || []).flatMap((s) => s.items).filter((it) => it.kind === 'field');
  const visible = {};
  for (let pass = 0; pass < 5; pass += 1) {
    let changed = false;
    for (const it of items) {
      const rules = it.visibleIf?.rules || [];
      let show = true;
      if (rules.length) {
        const results = rules.map((r) => test(r, visible[r.attributeId] === false ? null : values[r.attributeId]));
        show = it.visibleIf.logic === 'or' ? results.some(Boolean) : results.every(Boolean);
      }
      if (visible[it.attributeId] !== show) { visible[it.attributeId] = show; changed = true; }
    }
    if (!changed) break;
  }
  return visible;
}

export function describeCondition(visibleIf, attrsById) {
  const rules = visibleIf?.rules || [];
  if (!rules.length) return '';
  const parts = rules.map((r) => {
    const a = attrsById[r.attributeId]; if (!a) return '?';
    let val = r.value;
    if (a.config?.options) val = a.config.options.find((o) => o.value === r.value)?.label ?? r.value;
    return `${a.name}${CONDITION_OPS[r.op]?.label || ''}${CONDITION_OPS[r.op]?.needsValue ? `「${val ?? ''}」` : ''}`;
  });
  return `當 ${parts.join(visibleIf.logic === 'or' ? ' 或 ' : ' 且 ')} 時顯示`;
}
