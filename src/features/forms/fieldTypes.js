// 表單中心：欄位類型定義（設計器工具箱、屬性管理、動態表單共用）
// - attribute: true 代表會儲存資料、需要建立「屬性」；說明文字只屬於版面，不存資料
// - choice: 需要選項；value: 資料型別（儲存在 form_records.data 的格式）
import ShortTextOutlined from '@mui/icons-material/ShortTextOutlined';
import NotesOutlined from '@mui/icons-material/NotesOutlined';
import NumbersOutlined from '@mui/icons-material/NumbersOutlined';
import PaymentsOutlined from '@mui/icons-material/PaymentsOutlined';
import EventOutlined from '@mui/icons-material/EventOutlined';
import ScheduleOutlined from '@mui/icons-material/ScheduleOutlined';
import RadioButtonCheckedOutlined from '@mui/icons-material/RadioButtonCheckedOutlined';
import CheckBoxOutlined from '@mui/icons-material/CheckBoxOutlined';
import ArrowDropDownCircleOutlined from '@mui/icons-material/ArrowDropDownCircleOutlined';
import AttachFileOutlined from '@mui/icons-material/AttachFileOutlined';
import ImageOutlined from '@mui/icons-material/ImageOutlined';
import SubjectOutlined from '@mui/icons-material/SubjectOutlined';
import TableChartOutlined from '@mui/icons-material/TableChartOutlined';

export const FIELD_TYPES = [
  { type: 'text', label: '單行文字', icon: ShortTextOutlined, attribute: true, value: 'string', span: 6 },
  { type: 'textarea', label: '多行文字', icon: NotesOutlined, attribute: true, value: 'string', span: 12, rows: 3 },
  { type: 'number', label: '數字', icon: NumbersOutlined, attribute: true, value: 'number', span: 4 },
  { type: 'currency', label: '金額', icon: PaymentsOutlined, attribute: true, value: 'number', span: 4 },
  { type: 'date', label: '日期', icon: EventOutlined, attribute: true, value: 'date', span: 4 },
  { type: 'time', label: '時間', icon: ScheduleOutlined, attribute: true, value: 'time', span: 4 },
  { type: 'radio', label: '單選', icon: RadioButtonCheckedOutlined, attribute: true, choice: true, value: 'string', span: 6 },
  { type: 'checkbox', label: '多選', icon: CheckBoxOutlined, attribute: true, choice: true, value: 'array', span: 6 },
  { type: 'select', label: '下拉選單', icon: ArrowDropDownCircleOutlined, attribute: true, choice: true, value: 'string', span: 6 },
  { type: 'file', label: '檔案上傳', icon: AttachFileOutlined, attribute: true, value: 'files', span: 6 },
  { type: 'image', label: '圖片上傳', icon: ImageOutlined, attribute: true, value: 'files', span: 6 },
  { type: 'description', label: '說明文字', icon: SubjectOutlined, attribute: false, span: 12 },
  { type: 'subtable', label: '子表格', icon: TableChartOutlined, attribute: true, value: 'rows', span: 12, rows: 4 },
];
export const FIELD_TYPE = Object.fromEntries(FIELD_TYPES.map((t) => [t.type, t]));
export const ATTRIBUTE_TYPES = FIELD_TYPES.filter((t) => t.attribute);
export const isChoice = (type) => !!FIELD_TYPE[type]?.choice;
// 子表格的欄位不能再放子表格或檔案（第一階段）
export const SUBTABLE_COLUMN_TYPES = ['text', 'textarea', 'number', 'currency', 'date', 'time', 'radio', 'checkbox', 'select'];

export const CODE_RE = /^[a-z][a-z0-9_]{1,39}$/;
export const CODE_HINT = '小寫英文開頭，可用英數字與底線，2–40 字';

export const TEXT_FORMATS = [
  ['', '不限格式'], ['email', 'Email'], ['phone', '電話號碼'], ['url', '網址'], ['id_tw', '身分證字號'], ['pattern', '自訂規則（正規表示式）'],
];
export const CURRENCIES = ['TWD', 'USD', 'JPY', 'EUR', 'CNY', 'HKD'];
export const FILE_ACCEPTS = [
  ['', '所有檔案'], ['.pdf', 'PDF'], ['.doc,.docx', 'Word'], ['.xls,.xlsx,.csv', 'Excel／CSV'], ['.pdf,.doc,.docx,.xls,.xlsx', '常見文件'],
];

// 新屬性的預設設定
export function defaultConfig(type) {
  const base = { placeholder: '', default: null, required: false, validation: {} };
  if (isChoice(type)) return { ...base, options: [{ value: 'opt1', label: '選項 1', active: true }, { value: 'opt2', label: '選項 2', active: true }], default: type === 'checkbox' ? [] : null };
  if (type === 'currency') return { ...base, validation: { currency: 'TWD', decimals: 0, min: 0 } };
  if (type === 'number') return { ...base, validation: { decimals: 0 } };
  if (type === 'file') return { ...base, validation: { maxFiles: 5, maxSizeMB: 10, accept: '' } };
  if (type === 'image') return { ...base, validation: { maxFiles: 5, maxSizeMB: 5 } };
  if (type === 'subtable') return { ...base, columns: [], validation: { minRows: 0, maxRows: 50 } };
  return base;
}

// 新選項的值：opt + 下一個數字（選項值建立後不變，資料儲存的是值，改標籤不影響既有資料）
export const nextOptionValue = (options) => {
  let n = options.length + 1;
  while (options.some((o) => o.value === `opt${n}`)) n += 1;
  return `opt${n}`;
};

// 屬性設定摘要（列表顯示用）
export function configSummary(attr, attrsById = {}) {
  const c = attr.config || {}; const v = c.validation || {};
  const out = [];
  if (c.required) out.push('預設必填');
  if (isChoice(attr.type)) {
    const act = (c.options || []).filter((o) => o.active !== false);
    out.push(`${act.length} 個選項${act.length < (c.options || []).length ? `（${(c.options || []).length - act.length} 個停用）` : ''}`);
  }
  if (attr.type === 'text' && v.format) out.push(TEXT_FORMATS.find(([k]) => k === v.format)?.[1]);
  if ((attr.type === 'text' || attr.type === 'textarea') && v.maxLength) out.push(`最多 ${v.maxLength} 字`);
  if (attr.type === 'currency') out.push(v.currency || 'TWD');
  if ((attr.type === 'number' || attr.type === 'currency') && (v.min != null || v.max != null)) out.push(`${v.min ?? '—'} ～ ${v.max ?? '—'}`);
  if (attr.type === 'file' || attr.type === 'image') out.push(`最多 ${v.maxFiles || 1} 個、每個 ${v.maxSizeMB || 10} MB`);
  if (attr.type === 'subtable') out.push(`${(c.columns || []).length} 個欄位：${(c.columns || []).map((x) => attrsById[x.attributeId]?.name).filter(Boolean).slice(0, 3).join('、')}${(c.columns || []).length > 3 ? '…' : ''}`);
  return out.filter(Boolean).join('・');
}
