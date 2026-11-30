// 表單中心（預覽模式）：頁籤、表單、版本、屬性、表單資料
// 規則與正式版（第 4 輪 Supabase 串接）相同：
// - 需要 forms.design 權限
// - 屬性（共用欄位定義）、表單版本（版面）、表單資料（以屬性 ID 為鍵）分開儲存
// - 屬性被表單引用、被子表格使用或已有資料時不可刪除；已有資料時不可變更類型；使用中的選項不可移除
// - 表單已有資料時不可刪除（改用停用）；頁籤內還有表單時不可刪除
import { CODE_RE, FIELD_TYPE, SUBTABLE_COLUMN_TYPES, isChoice } from '../features/forms/fieldTypes';
import { cloneSchema, emptySchema, fieldCount, referencedAttributeIds } from '../features/forms/schema';
import { checkSchema, publishProblems } from '../features/forms/schemaCheck';
import { cleanRecordData, filterRecords, searchRecords, sortRecords } from '../features/forms/records';
import { validateValues } from '../features/forms/validate';

const uid = (p) => `${p}${Math.random().toString(36).slice(2, 10)}`;
const clone = (x) => JSON.parse(JSON.stringify(x));
const DAY = 864e5;

// ── 示範資料 ──────────────────────────────────
const opts = (labels) => labels.map((label, i) => ({ value: `opt${i + 1}`, label, active: true }));
const A = (id, code, name, type, config = {}, extra = {}) => ({
  id, code, name, type, description: '', status: 'active',
  config: { placeholder: '', default: type === 'checkbox' ? [] : null, required: false, validation: {}, ...config }, ...extra,
});
const F = (attributeId, span, extra = {}) => ({ id: uid('i'), kind: 'field', attributeId, span, overrides: {}, ...extra });
const S = (title, items, extra = {}) => ({ id: uid('s'), title, description: '', items, ...extra });
const L = (...sections) => ({ format: 'form-layout@1', sections });

export function buildFormsSeed(now = Date.now()) {
  const t = (days) => now - days * DAY;
  const tabs = [
    { id: 'tab_admin', name: '行政管理', sort: 1 },
    { id: 'tab_sales', name: '業務／訂單', sort: 2 },
    { id: 'tab_service', name: '客戶服務', sort: 3 },
  ];
  const attributes = [
    A('a_applicant', 'applicant_name', '申請人', 'text', { required: true, validation: { maxLength: 40 } }),
    A('a_empno', 'employee_no', '員工編號', 'text', { placeholder: '例如 A0123', validation: { format: 'pattern', pattern: '^[A-Z]\\d{4}$', patternMessage: '格式為 1 個大寫英文字母加 4 位數字' } }),
    A('a_dept', 'department', '部門', 'select', { options: opts(['業務部', '票務部', '行政部', '財務部', '資訊部']) }),
    A('a_leave', 'leave_type', '假別', 'radio', { required: true, options: opts(['特休', '事假', '病假', '公假', '喪假']) }),
    A('a_start', 'start_date', '開始日期', 'date', { required: true }),
    A('a_end', 'end_date', '結束日期', 'date'),
    A('a_stime', 'start_time', '開始時間', 'time'),
    A('a_days', 'days', '天數', 'number', { validation: { decimals: 1, min: 0.5, max: 30 } }),
    A('a_reason', 'reason', '事由', 'textarea', { placeholder: '請簡述原因', validation: { maxLength: 500 } }),
    A('a_files', 'attachments', '附件', 'file', { validation: { maxFiles: 5, maxSizeMB: 10, accept: '' } }),
    A('a_amount', 'amount', '金額', 'currency', { validation: { currency: 'TWD', decimals: 0, min: 0 } }),
    A('a_phone', 'phone', '聯絡電話', 'text', { placeholder: '0912-345-678', validation: { format: 'phone' } }),
    A('a_email', 'email', 'Email', 'text', { placeholder: 'name@example.com', validation: { format: 'email' } }),
    A('a_tour', 'tour_product', '旅遊行程', 'select', { required: true, options: opts(['北海道雪祭 5 日', '京都大阪 6 日', '首爾美食 4 日', '峇里島 5 日', '冰島極光 8 日']) }),
    A('a_depart', 'departure_date', '出發日期', 'date', { required: true }),
    A('a_pax', 'pax', '人數', 'number', { default: 2, validation: { decimals: 0, min: 1, max: 50 } }),
    A('a_room', 'room_type', '房型', 'radio', { options: opts(['雙人房', '四人房', '單人房']) }),
    A('a_diet', 'diet', '飲食需求', 'checkbox', { options: opts(['素食', '不吃牛', '海鮮過敏', '兒童餐']) }),
    A('a_passport', 'passport_photo', '護照影本', 'image', { validation: { maxFiles: 10, maxSizeMB: 5 } }),
    A('a_tname', 'traveler_name', '旅客姓名', 'text', { required: true, validation: { maxLength: 40 } }),
    A('a_tbirth', 'traveler_birthday', '出生日期', 'date'),
    A('a_travelers', 'travelers', '同行旅客', 'subtable', { columns: [{ attributeId: 'a_tname' }, { attributeId: 'a_tbirth' }, { attributeId: 'a_room' }], validation: { minRows: 0, maxRows: 20 } }),
    A('a_ctype', 'complaint_type', '客訴類型', 'select', { required: true, options: opts(['行程安排', '住宿', '交通', '導遊／領隊', '其他']) }),
    A('a_severity', 'severity', '嚴重程度', 'radio', { options: opts(['低', '中', '高']), default: 'opt1' }),
    A('a_handling', 'handling_note', '處理說明', 'textarea'),
    A('a_purpose', 'trip_purpose', '出差目的', 'textarea', { required: true }),
    A('a_dest', 'destination', '出差地點', 'text', { required: true }),
    A('a_supplier', 'supplier_name', '供應商名稱', 'text', { required: true }),
    A('a_taxid', 'tax_id', '統一編號', 'text', { validation: { format: 'pattern', pattern: '^\\d{8}$', patternMessage: '統一編號為 8 位數字' } }),
    A('a_fax', 'fax', '傳真號碼', 'text', { validation: { format: 'phone' } }),
    A('a_legacy', 'legacy_note', '舊版備註', 'textarea', {}, { status: 'inactive', description: '舊系統轉入時使用，已停用' }),
  ].map((a, i) => ({ ...a, createdAt: t(60 - i * 0.5), updatedAt: t(40 - i), updatedBy: 'u1' }));

  const versions = []; const forms = [];
  const addForm = (form, vers) => {
    let published = null; let draft = null;
    vers.forEach((v, i) => {
      const row = { id: uid('v'), formId: form.id, versionNo: v.draft ? null : i + 1, status: v.draft ? 'draft' : 'published', schema: v.schema, note: v.note || '', createdAt: v.at, publishedAt: v.draft ? null : v.at, publishedBy: v.draft ? null : 'u1' };
      versions.push(row);
      if (v.draft) draft = row; else published = row;
    });
    forms.push({ listConfig: null, ...form, publishedVersionId: published?.id || null, draftVersionId: draft?.id || null, createdAt: vers[0].at, updatedAt: vers[vers.length - 1].at, updatedBy: 'u1' });
    return published;
  };
  const leaveV1 = L(S('申請人資料', [F('a_applicant', 6), F('a_empno', 6), F('a_dept', 6)]), S('請假內容', [F('a_leave', 12), F('a_start', 4), F('a_end', 4), F('a_days', 4), F('a_reason', 12, { rows: 3 })]));
  const leaveV2 = L(S('申請人資料', [F('a_applicant', 6), F('a_empno', 6), F('a_dept', 6)]),
    S('請假內容', [F('a_leave', 12), F('a_start', 4), F('a_end', 4), F('a_days', 4), F('a_reason', 12, { rows: 3 }), F('a_files', 12, { overrides: { label: '證明文件' } })]));
  const leaveV = addForm({ id: 'f_leave', tabId: 'tab_admin', name: '請假申請單', code: 'leave_request', description: '員工請假申請，送出後由主管審核', status: 'active' },
    [{ schema: leaveV1, at: t(50), note: '初版' }, { schema: leaveV2, at: t(20), note: '新增證明文件欄位' }]);
  const tripV1 = L(S('出差資訊', [F('a_applicant', 6), F('a_dept', 6), F('a_dest', 12), F('a_start', 6), F('a_end', 6), F('a_purpose', 12, { rows: 3 })]),
    S('費用', [F('a_amount', 6, { overrides: { label: '預估費用' } })]));
  const tripDraft = L(S('出差資訊', [F('a_applicant', 6), F('a_dept', 6), F('a_dest', 12), F('a_start', 4), F('a_end', 4), F('a_stime', 4), F('a_purpose', 12, { rows: 3 })]),
    S('費用', [F('a_amount', 6, { overrides: { label: '預估費用' } }), F('a_files', 6, { overrides: { label: '估價單' } })]));
  const tripV = addForm({ id: 'f_trip', tabId: 'tab_admin', name: '出差申請單', code: 'business_trip', description: '國內外出差申請與預估費用', status: 'active' },
    [{ schema: tripV1, at: t(35) }, { schema: tripDraft, at: t(2), draft: true }]);
  const signup = (withPassport, withNote) => L(
    S('報名行程', [F('a_tour', 8), F('a_depart', 4), F('a_pax', 4), F('a_room', 8)]),
    S('聯絡人', [F('a_applicant', 6, { overrides: { label: '聯絡人姓名' } }), F('a_phone', 6, { overrides: { required: true } }), F('a_email', 12)]),
    S('旅客資料', [
      ...(withNote ? [{ id: uid('i'), kind: 'text', span: 12, content: '請填寫所有同行旅客（含聯絡人本人），姓名需與護照相同。' }] : []),
      F('a_travelers', 12, { rows: 4 }), F('a_diet', 12), ...(withPassport ? [F('a_passport', 12)] : []),
    ]),
  );
  const signupV = addForm({ id: 'f_signup', tabId: 'tab_sales', name: '旅客報名表', code: 'tour_signup', description: '團體旅遊線上報名', status: 'active' },
    [{ schema: signup(false, false), at: t(45) }, { schema: signup(false, true), at: t(30), note: '加上填寫說明' }, { schema: signup(true, true), at: t(10), note: '新增護照影本' }]);
  const complaintV = addForm({ id: 'f_complaint', tabId: 'tab_service', name: '客訴處理單', code: 'complaint', description: '記錄客訴內容與處理結果', status: 'inactive' },
    [{ schema: L(S('客訴內容', [F('a_applicant', 6, { overrides: { label: '客戶姓名' } }), F('a_phone', 6), F('a_ctype', 6), F('a_severity', 6), F('a_reason', 12, { overrides: { label: '客訴內容', required: true }, rows: 4 })]), S('處理', [F('a_handling', 12, { rows: 3 })])), at: t(25) }]);
  addForm({ id: 'f_supplier', tabId: 'tab_sales', name: '供應商資料', code: 'supplier', description: '飯店、車行等合作供應商', status: 'draft' },
    [{ schema: L(S('基本資料', [F('a_supplier', 8), F('a_taxid', 4), F('a_phone', 6), F('a_email', 6)])), at: t(1), draft: true }]);

  // 表單資料：data 以屬性 ID 為鍵
  const records = [];
  const rec = (form, version, data, days, by = 'u1') => records.push({ id: uid('r'), formId: form, versionId: version.id, data, createdBy: by, createdAt: t(days), updatedBy: by, updatedAt: t(days - 0.2) });
  const names = ['王小明', '林怡君', '陳大文', '張美玲', '李志豪', '黃淑芬', '吳建宏', '劉佳穎'];
  names.slice(0, 6).forEach((n, i) => rec('f_leave', leaveV, { a_applicant: n, a_empno: `A01${20 + i}`, a_dept: `opt${(i % 5) + 1}`, a_leave: `opt${(i % 4) + 1}`, a_start: '2026-12-0' + (i + 1), a_end: '2026-12-0' + (i + 2), a_days: 1 + (i % 2) * 0.5, a_reason: '家中有事' }, 18 - i * 2, i % 2 ? 'u2' : 'u1'));
  names.slice(0, 3).forEach((n, i) => rec('f_trip', tripV, { a_applicant: n, a_dept: 'opt1', a_dest: ['東京', '高雄', '新加坡'][i], a_start: '2026-12-1' + i, a_end: '2026-12-1' + (i + 2), a_purpose: '拜訪當地合作夥伴', a_amount: [45000, 6800, 38000][i] }, 12 - i * 3));
  names.forEach((n, i) => rec('f_signup', signupV, {
    a_tour: `opt${(i % 5) + 1}`, a_depart: `2027-0${(i % 3) + 1}-1${i}`, a_pax: (i % 3) + 1, a_room: `opt${(i % 3) + 1}`, a_applicant: n, a_phone: `0912-345-6${i}${i}`, a_email: `guest${i + 1}@example.com`,
    a_diet: i % 3 === 0 ? ['opt1'] : i % 3 === 1 ? ['opt2', 'opt3'] : [],
    a_travelers: Array.from({ length: (i % 3) + 1 }, (_, k) => ({ a_tname: k ? `${n.slice(0, 1)}同行${k}` : n, a_tbirth: `198${k + i % 5}-0${(k % 9) + 1}-15`, a_room: `opt${(i % 3) + 1}` })),
  }, 28 - i * 3));
  [['王先生', 'opt2', 'opt3'], ['陳小姐', 'opt4', 'opt2']].forEach(([n, ct, sv], i) => rec('f_complaint', complaintV, { a_applicant: n, a_phone: '02-2345-678' + i, a_ctype: ct, a_severity: sv, a_reason: '飯店房間與行程說明不符', a_handling: i ? '' : '已致電致歉並退還差額' }, 20 - i * 5, 'u2'));
  return { tabs, attributes, forms, versions, records };
}

// ── API ──────────────────────────────────────
export function createFormsApi({ getDb, persist, me, can, delay, ApiError }) {
  const store = () => { const db = getDb(); if (!db.forms) { db.forms = buildFormsSeed(); persist(); } return db.forms; };
  const guard = async () => {
    const u = await me();
    if (!can(u, 'forms.design')) throw new ApiError(403, '沒有「表單設計」權限', { code: 'FORBIDDEN' });
    return u;
  };
  const err = (status, msg, data = {}) => new ApiError(status, msg, { code: 'VALIDATION', ...data });
  const userName = (id) => getDb().users?.find((u) => u.id === id)?.name || null;
  const attrsById = (s) => Object.fromEntries(s.attributes.map((a) => [a.id, a]));
  const version = (s, id) => (id ? s.versions.find((v) => v.id === id) : null);
  // 表單目前的版面：草稿優先（設計器編輯中的版本），沒有草稿就用已發布版本
  const currentSchemas = (s, f) => [version(s, f.draftVersionId), version(s, f.publishedVersionId)].filter(Boolean).map((v) => v.schema);
  const isEmpty = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);

  // 某屬性在資料中出現的次數（含子表格內）；選項值使用情形
  const valuesOf = (s, attrId) => {
    const out = [];
    for (const r of s.records) {
      if (!isEmpty(r.data?.[attrId])) out.push(r.data[attrId]);
      for (const v of Object.values(r.data || {})) if (Array.isArray(v)) for (const row of v) if (row && typeof row === 'object' && !Array.isArray(row) && !isEmpty(row[attrId])) out.push(row[attrId]);
    }
    return out;
  };
  const recordCountOf = (s, attrId) => s.records.filter((r) => !isEmpty(r.data?.[attrId]) || Object.values(r.data || {}).some((v) => Array.isArray(v) && v.some((row) => row && typeof row === 'object' && !isEmpty(row[attrId])))).length;
  const usageOf = (s, attrId) => {
    const byId = attrsById(s);
    const forms = s.forms.map((f) => {
      const pub = version(s, f.publishedVersionId); const draft = version(s, f.draftVersionId);
      const inPublished = !!pub && referencedAttributeIds(pub.schema, byId).has(attrId);
      const inDraft = !!draft && referencedAttributeIds(draft.schema, byId).has(attrId);
      return (inPublished || inDraft) ? { id: f.id, name: f.name, status: f.status, inPublished, inDraft } : null;
    }).filter(Boolean);
    const subtables = s.attributes.filter((a) => a.type === 'subtable' && (a.config.columns || []).some((c) => c.attributeId === attrId)).map((a) => ({ id: a.id, name: a.name, code: a.code }));
    return { forms, subtables, recordCount: recordCountOf(s, attrId) };
  };

  const toForm = (s, f) => {
    const pub = version(s, f.publishedVersionId); const draft = version(s, f.draftVersionId);
    return {
      id: f.id, tabId: f.tabId, tabName: s.tabs.find((x) => x.id === f.tabId)?.name || '', name: f.name, code: f.code, description: f.description, status: f.status,
      publishedVersion: pub ? { id: pub.id, versionNo: pub.versionNo, publishedAt: pub.publishedAt } : null,
      hasDraft: !!draft, draftUpdatedAt: draft ? draft.updatedAt || draft.createdAt : null,
      fieldCount: fieldCount((draft || pub)?.schema), recordCount: s.records.filter((r) => r.formId === f.id).length,
      updatedAt: f.updatedAt, updatedByName: userName(f.updatedBy),
    };
  };

  const dataGuard = async (mode) => {
    const u = await me();
    const key = mode === 'edit' ? 'forms.data_edit' : 'forms.data_view';
    if (!can(u, 'forms.data_view') || !can(u, key)) throw new ApiError(403, mode === 'edit' ? '沒有「新增與編輯表單資料」權限' : '沒有「檢視表單資料」權限', { code: 'FORBIDDEN' });
    return u;
  };
  const toRecord = (s, r) => ({
    id: r.id, formId: r.formId, data: clone(r.data || {}), versionId: r.versionId, versionNo: version(s, r.versionId)?.versionNo || null,
    createdAt: r.createdAt, createdBy: r.createdBy, createdByName: userName(r.createdBy), updatedAt: r.updatedAt, updatedBy: r.updatedBy, updatedByName: userName(r.updatedBy),
  });
  // 預覽模式沒有檔案伺服器：檔案轉成 data URL 存在瀏覽器（每筆資料合計 1.5 MB 以內）；正式版會上傳到 Supabase Storage
  const MOCK_FILE_LIMIT = 1.5 * 1024 * 1024;
  const readAsDataUrl = (file) => new Promise((resolve, reject) => { const fr = new FileReader(); fr.onload = () => resolve(fr.result); fr.onerror = () => reject(fr.error); fr.readAsDataURL(file); });
  async function storeFiles(data) {
    let total = 0;
    const walk = async (v) => {
      if (!Array.isArray(v)) return v;
      return Promise.all(v.map(async (x) => {
        if (x && typeof x === 'object' && x.file instanceof Blob) { total += x.file.size; return { name: x.name, size: x.size, type: x.type, url: await readAsDataUrl(x.file) }; }
        if (x && typeof x === 'object' && !Array.isArray(x) && !('name' in x && 'size' in x)) { const o = {}; for (const [k, y] of Object.entries(x)) o[k] = await walk(y); return o; }
        return x;
      }));
    };
    const out = {};
    for (const [k, v] of Object.entries(data || {})) out[k] = await walk(v);
    if (total > MOCK_FILE_LIMIT) throw err(413, '預覽模式的檔案合計不可超過 1.5 MB（正式版會上傳到檔案儲存空間，沒有這個限制）', { code: 'TOO_LARGE' });
    return out;
  }
  // 依已發布版面驗證並整理資料；與第 4 輪後端規則相同
  async function saveData(s, schema, data, prev) {
    const byId = attrsById(s);
    const stored = await storeFiles(data);
    const { errors, visible } = validateValues(schema, byId, stored);
    if (Object.keys(errors).length) throw err(422, `有 ${Object.keys(errors).length} 個欄位需要修正`, { code: 'VALIDATION', fieldErrors: errors });
    return cleanRecordData(schema, byId, stored, prev, visible);
  }
  const persistRecords = () => { try { persist(); } catch { throw err(507, '瀏覽器儲存空間已滿，請刪除部分含檔案的資料'); } };
  const toAttr = (s, a) => ({ ...clone(a), usage: usageOf(s, a.id), updatedByName: userName(a.updatedBy) });

  const checkFormInfo = (s, { name, code, tabId }, selfId) => {
    if (!String(name || '').trim()) throw err(422, '請輸入表單名稱', { field: 'name' });
    if (String(name).trim().length > 40) throw err(422, '表單名稱最多 40 字', { field: 'name' });
    if (!CODE_RE.test(code || '')) throw err(422, '表單代碼格式不正確', { field: 'code' });
    if (s.forms.some((f) => f.id !== selfId && f.code === code)) throw err(409, `表單代碼「${code}」已被使用`, { field: 'code', code: 'DUPLICATE' });
    if (!s.tabs.some((x) => x.id === tabId)) throw err(422, '請選擇頁籤', { field: 'tabId' });
  };

  const checkAttr = (s, a, prev) => {
    const name = String(a.name || '').trim();
    if (!name) throw err(422, '請輸入屬性名稱', { field: 'name' });
    if (name.length > 40) throw err(422, '屬性名稱最多 40 字', { field: 'name' });
    if (!CODE_RE.test(a.code || '')) throw err(422, '屬性代碼格式不正確', { field: 'code' });
    if (s.attributes.some((x) => x.id !== prev?.id && x.code === a.code)) throw err(409, `屬性代碼「${a.code}」已被使用`, { field: 'code', code: 'DUPLICATE' });
    if (!FIELD_TYPE[a.type]?.attribute) throw err(422, '請選擇欄位類型', { field: 'type' });
    const c = a.config || {}; const v = c.validation || {};
    if (isChoice(a.type)) {
      const os = c.options || [];
      if (!os.filter((o) => o.active !== false).length) throw err(422, '至少需要 1 個啟用中的選項', { field: 'options' });
      const labels = os.map((o) => String(o.label || '').trim());
      if (labels.some((l) => !l)) throw err(422, '選項名稱不可空白', { field: 'options' });
      if (new Set(labels).size !== labels.length) throw err(422, '選項名稱不可重複', { field: 'options' });
      if (new Set(os.map((o) => o.value)).size !== os.length) throw err(422, '選項值重複', { field: 'options' });
    }
    if (v.min != null && v.max != null && Number(v.min) > Number(v.max)) throw err(422, '最小值不可大於最大值', { field: 'validation' });
    if (v.minLength != null && v.maxLength != null && Number(v.minLength) > Number(v.maxLength)) throw err(422, '最少字數不可大於最多字數', { field: 'validation' });
    if (v.format === 'pattern') {
      if (!v.pattern) throw err(422, '請輸入自訂規則', { field: 'validation' });
      try { new RegExp(v.pattern); } catch { throw err(422, '自訂規則不是有效的正規表示式', { field: 'validation' }); }
    }
    if (a.type === 'subtable') {
      const cols = c.columns || [];
      if (new Set(cols.map((x) => x.attributeId)).size !== cols.length) throw err(422, '子表格欄位不可重複', { field: 'columns' });
      for (const col of cols) {
        const ca = s.attributes.find((x) => x.id === col.attributeId);
        if (!ca || ca.id === prev?.id) throw err(422, '子表格欄位不存在', { field: 'columns' });
        if (!SUBTABLE_COLUMN_TYPES.includes(ca.type)) throw err(422, `「${ca.name}」的類型不能放在子表格`, { field: 'columns' });
      }
    }
    if (prev) {
      const usage = usageOf(s, prev.id);
      if (prev.type !== a.type) {
        if (usage.recordCount) throw err(409, `已有 ${usage.recordCount} 筆資料使用此屬性，不能變更類型。若需要不同類型，請另外建立新屬性。`, { field: 'type', code: 'TYPE_LOCKED' });
        if (usage.subtables.length && !SUBTABLE_COLUMN_TYPES.includes(a.type)) throw err(409, `此屬性是子表格「${usage.subtables.map((x) => x.name).join('、')}」的欄位，不能改成${FIELD_TYPE[a.type].label}`, { field: 'type', code: 'TYPE_LOCKED' });
      }
      // 移除仍有資料使用的選項 → 阻止，建議改為停用
      if (isChoice(prev.type) && isChoice(a.type)) {
        const kept = new Set((c.options || []).map((o) => o.value));
        const removed = (prev.config.options || []).filter((o) => !kept.has(o.value));
        if (removed.length) {
          const used = new Set(valuesOf(s, prev.id).flatMap((x) => (Array.isArray(x) ? x : [x])));
          const inUse = removed.filter((o) => used.has(o.value));
          if (inUse.length) throw err(409, `選項「${inUse.map((o) => o.label).join('、')}」已有資料使用，不能刪除，請改為停用`, { field: 'options', code: 'OPTION_IN_USE', options: inUse.map((o) => o.value) });
        }
      }
    }
  };
  const cleanAttr = (a) => ({
    code: a.code, name: String(a.name).trim(), type: a.type, description: String(a.description || '').trim().slice(0, 200),
    config: { ...clone(a.config || {}), options: isChoice(a.type) ? (a.config.options || []).map((o) => ({ value: o.value, label: String(o.label).trim(), active: o.active !== false })) : undefined, columns: a.type === 'subtable' ? a.config.columns : undefined },
  });

  return {
    // ── 頁籤 ──
    async tabs() {
      await delay(80); await guard(); const s = store();
      return [...s.tabs].sort((a, b) => a.sort - b.sort).map((x) => ({ ...x, formCount: s.forms.filter((f) => f.tabId === x.id).length }));
    },
    async saveTab({ id, name }) {
      await delay(120); await guard(); const s = store();
      const n = String(name || '').trim();
      if (!n) throw err(422, '請輸入頁籤名稱');
      if (n.length > 20) throw err(422, '頁籤名稱最多 20 字');
      if (s.tabs.some((x) => x.id !== id && x.name === n)) throw err(409, `已有名為「${n}」的頁籤`);
      if (id) { const tab = s.tabs.find((x) => x.id === id); if (!tab) throw err(404, '找不到頁籤'); tab.name = n; persist(); return clone(tab); }
      const tab = { id: uid('tab_'), name: n, sort: Math.max(0, ...s.tabs.map((x) => x.sort)) + 1 };
      s.tabs.push(tab); persist(); return clone(tab);
    },
    async reorderTabs(ids) {
      await delay(80); await guard(); const s = store();
      ids.forEach((id, i) => { const tab = s.tabs.find((x) => x.id === id); if (tab) tab.sort = i + 1; });
      persist();
    },
    async deleteTab(id) {
      await delay(120); await guard(); const s = store();
      const n = s.forms.filter((f) => f.tabId === id).length;
      if (n) throw err(409, `頁籤內還有 ${n} 張表單，請先移到其他頁籤或刪除`, { code: 'IN_USE' });
      s.tabs = s.tabs.filter((x) => x.id !== id); persist();
    },

    // ── 表單 ──
    async list() {
      await delay(150); await guard(); const s = store();
      return s.forms.map((f) => toForm(s, f)).sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async create({ tabId, name, code, description }) {
      await delay(200); const u = await guard(); const s = store();
      checkFormInfo(s, { name, code, tabId });
      const id = uid('f_'); const now = Date.now();
      const draft = { id: uid('v'), formId: id, versionNo: null, status: 'draft', schema: emptySchema(), note: '', createdAt: now, publishedAt: null, publishedBy: null };
      s.versions.push(draft);
      const f = { id, tabId, name: name.trim(), code, description: String(description || '').trim(), status: 'draft', publishedVersionId: null, draftVersionId: draft.id, listConfig: null, createdAt: now, updatedAt: now, updatedBy: u.id };
      s.forms.push(f); persist(); return toForm(s, f);
    },
    async update(id, patch) {
      await delay(150); const u = await guard(); const s = store();
      const f = s.forms.find((x) => x.id === id); if (!f) throw err(404, '找不到表單');
      const next = { name: patch.name ?? f.name, code: patch.code ?? f.code, tabId: patch.tabId ?? f.tabId };
      checkFormInfo(s, next, id);
      Object.assign(f, { ...next, name: next.name.trim(), description: String(patch.description ?? f.description).trim(), updatedAt: Date.now(), updatedBy: u.id });
      persist(); return toForm(s, f);
    },
    // 複製：以目前版面（草稿優先）建立新表單的草稿；不複製資料與版本歷程
    async duplicate(id, { name, code, tabId }) {
      await delay(200); const u = await guard(); const s = store();
      const src = s.forms.find((x) => x.id === id); if (!src) throw err(404, '找不到表單');
      checkFormInfo(s, { name, code, tabId });
      const schema = cloneSchema(currentSchemas(s, src)[0]);
      const nid = uid('f_'); const now = Date.now();
      const draft = { id: uid('v'), formId: nid, versionNo: null, status: 'draft', schema, note: `複製自「${src.name}」`, createdAt: now, publishedAt: null, publishedBy: null };
      s.versions.push(draft);
      const f = { id: nid, tabId, name: name.trim(), code, description: src.description, status: 'draft', publishedVersionId: null, draftVersionId: draft.id, listConfig: clone(src.listConfig), createdAt: now, updatedAt: now, updatedBy: u.id };
      s.forms.push(f); persist(); return toForm(s, f);
    },
    async setStatus(id, status) {
      await delay(150); const u = await guard(); const s = store();
      const f = s.forms.find((x) => x.id === id); if (!f) throw err(404, '找不到表單');
      if (!['active', 'inactive'].includes(status)) throw err(422, '狀態不正確');
      if (status === 'active' && !f.publishedVersionId) throw err(409, '表單尚未發布任何版本，請先在設計器中發布', { code: 'NOT_PUBLISHED' });
      Object.assign(f, { status, updatedAt: Date.now(), updatedBy: u.id }); persist(); return toForm(s, f);
    },
    async remove(id) {
      await delay(200); await guard(); const s = store();
      const f = s.forms.find((x) => x.id === id); if (!f) throw err(404, '找不到表單');
      const n = s.records.filter((r) => r.formId === id).length;
      if (n) throw err(409, `表單已有 ${n} 筆資料，不能刪除。若不再使用，請改為停用。`, { code: 'HAS_RECORDS' });
      s.forms = s.forms.filter((x) => x.id !== id);
      s.versions = s.versions.filter((v) => v.formId !== id);
      persist();
    },
    async versions(id) {
      await delay(120); await guard(); const s = store();
      const f = s.forms.find((x) => x.id === id); if (!f) throw err(404, '找不到表單');
      return s.versions.filter((v) => v.formId === id)
        .map((v) => ({ id: v.id, versionNo: v.versionNo, status: v.status, note: v.note, createdAt: v.createdAt, publishedAt: v.publishedAt, publishedByName: userName(v.publishedBy),
          fieldCount: fieldCount(v.schema), recordCount: s.records.filter((r) => r.versionId === v.id).length, current: v.id === f.publishedVersionId }))
        .sort((a, b) => (b.versionNo ?? 1e9) - (a.versionNo ?? 1e9));
    },

    // ── 表單設計（第 2 輪）──
    // 取得設計器資料：草稿優先；沒有草稿時以已發布版本為基礎（第一次儲存才建立草稿）
    async getDesign(id) {
      await delay(150); await guard(); const s = store();
      const f = s.forms.find((x) => x.id === id); if (!f) throw err(404, '找不到表單');
      const pub = version(s, f.publishedVersionId); const draft = version(s, f.draftVersionId);
      return {
        form: toForm(s, f),
        schema: clone((draft || pub)?.schema || emptySchema()),
        draft: draft ? { updatedAt: draft.updatedAt || draft.createdAt } : null,
        published: pub ? { id: pub.id, versionNo: pub.versionNo, publishedAt: pub.publishedAt, schema: clone(pub.schema) } : null,
        recordAttributeIds: [...new Set(s.records.filter((r) => r.formId === id).flatMap((r) => Object.keys(r.data || {})))],
      };
    },
    // 儲存草稿；baseUpdatedAt 與目前草稿不同代表別人也在編輯 → 409
    async saveDraft(id, schema, { baseUpdatedAt } = {}) {
      await delay(120); const u = await guard(); const s = store();
      const f = s.forms.find((x) => x.id === id); if (!f) throw err(404, '找不到表單');
      const problem = checkSchema(schema, attrsById(s));
      if (problem) throw err(422, problem);
      let draft = version(s, f.draftVersionId); const now = Date.now();
      if (draft && baseUpdatedAt !== undefined && (draft.updatedAt || draft.createdAt) !== baseUpdatedAt) throw new ApiError(409, '其他人剛修改了這張表單的草稿，請重新整理後再編輯', { code: 'CONFLICT' });
      if (!draft) {
        draft = { id: uid('v'), formId: id, versionNo: null, status: 'draft', schema: null, note: '', createdAt: now, publishedAt: null, publishedBy: null };
        s.versions.push(draft); f.draftVersionId = draft.id;
      }
      draft.schema = clone(schema); draft.updatedAt = now;
      Object.assign(f, { updatedAt: now, updatedBy: u.id });
      persist(); return { updatedAt: now };
    },
    async discardDraft(id) {
      await delay(150); const u = await guard(); const s = store();
      const f = s.forms.find((x) => x.id === id); if (!f) throw err(404, '找不到表單');
      if (!f.publishedVersionId) throw err(409, '表單還沒有發布過的版本，無法捨棄草稿');
      s.versions = s.versions.filter((v) => v.id !== f.draftVersionId);
      Object.assign(f, { draftVersionId: null, updatedAt: Date.now(), updatedBy: u.id }); persist();
    },
    // 發布：草稿成為新版本（之後不再變動）；第一次發布的表單同時啟用
    async publish(id, { note } = {}) {
      await delay(250); const u = await guard(); const s = store();
      const f = s.forms.find((x) => x.id === id); if (!f) throw err(404, '找不到表單');
      const draft = version(s, f.draftVersionId);
      if (!draft) throw err(409, '沒有需要發布的變更');
      const problems = publishProblems(draft.schema, attrsById(s));
      if (problems.length) throw err(422, problems[0], { problems });
      const no = Math.max(0, ...s.versions.filter((v) => v.formId === id && v.versionNo).map((v) => v.versionNo)) + 1;
      const now = Date.now();
      Object.assign(draft, { versionNo: no, status: 'published', publishedAt: now, publishedBy: u.id, note: String(note || '').trim().slice(0, 200) });
      Object.assign(f, { publishedVersionId: draft.id, draftVersionId: null, status: f.status === 'draft' ? 'active' : f.status, updatedAt: now, updatedBy: u.id });
      persist(); return toForm(s, f);
    },
    // 以舊版本內容建立草稿（覆蓋目前草稿）
    async restoreVersion(id, versionId) {
      await delay(150); const u = await guard(); const s = store();
      const f = s.forms.find((x) => x.id === id); const v = version(s, versionId);
      if (!f || !v || v.formId !== id || v.status !== 'published') throw err(404, '找不到版本');
      const byId = attrsById(s);
      const schema = clone(v.schema);
      // 已刪除的屬性從版面移除
      for (const sec of schema.sections) sec.items = sec.items.filter((it) => it.kind !== 'field' || byId[it.attributeId]);
      const now = Date.now();
      let draft = version(s, f.draftVersionId);
      if (!draft) { draft = { id: uid('v'), formId: id, versionNo: null, status: 'draft', createdAt: now, publishedAt: null, publishedBy: null }; s.versions.push(draft); f.draftVersionId = draft.id; }
      Object.assign(draft, { schema, note: `由 v${v.versionNo} 還原`, updatedAt: now });
      Object.assign(f, { updatedAt: now, updatedBy: u.id }); persist();
    },

    // ── 表單資料（第 3 輪）：需 forms.data_view；新增、修改、刪除需 forms.data_edit ──
    records: {
      // 可以查看資料的表單（已發布過的版本才有資料頁）
      async forms() {
        await delay(120); await dataGuard('view'); const s = store();
        return s.forms.filter((f) => f.publishedVersionId).map((f) => toForm(s, f)).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
      },
      // 資料頁需要的設定：已發布版面、用到的屬性（含已從版面移除但仍有資料的欄位）、列表檢視設定
      async context(formId) {
        await delay(120); const u = await dataGuard('view'); const s = store();
        const f = s.forms.find((x) => x.id === formId); if (!f) throw err(404, '找不到表單');
        const pub = version(s, f.publishedVersionId);
        if (!pub) throw err(409, '表單尚未發布，還沒有資料頁', { code: 'NOT_PUBLISHED' });
        const byId = attrsById(s);
        const ids = referencedAttributeIds(pub.schema, byId);
        for (const r of s.records) if (r.formId === formId) for (const k of Object.keys(r.data || {})) ids.add(k);
        for (const id of [...ids]) for (const c of byId[id]?.config?.columns || []) ids.add(c.attributeId);
        const prefs = s.listPrefs?.[u.id]?.[formId] || null;
        return {
          form: toForm(s, f), schema: clone(pub.schema), attributes: [...ids].map((id) => byId[id]).filter(Boolean).map(clone),
          versions: Object.fromEntries(s.versions.filter((v) => v.formId === formId && v.versionNo).map((v) => [v.id, v.versionNo])),
          canEdit: can(u, 'forms.data_edit'), canDesign: can(u, 'forms.design'),
          view: clone(prefs || f.listConfig || null), defaultView: clone(f.listConfig || null),
        };
      },
      async list(formId, { q = '', filters = [], sort = { key: '_createdAt', dir: 'desc' }, page = 0, size = 20 } = {}) {
        await delay(150); await dataGuard('view'); const s = store();
        const f = s.forms.find((x) => x.id === formId); if (!f) throw err(404, '找不到表單');
        const byId = attrsById(s);
        const withMeta = s.records.filter((r) => r.formId === formId).map((r) => toRecord(s, r));
        let rows = searchRecords(withMeta, q, byId);
        rows = filterRecords(rows, filters, byId);
        rows = sortRecords(rows, sort, byId);
        return { total: rows.length, rows: rows.slice(page * size, page * size + size) };
      },
      async get(formId, id) {
        await delay(100); await dataGuard('view'); const s = store();
        const r = s.records.find((x) => x.id === id && x.formId === formId); if (!r) throw err(404, '找不到這筆資料，可能已被刪除');
        const all = s.records.filter((x) => x.formId === formId).sort((a, b) => b.createdAt - a.createdAt);
        return { ...toRecord(s, r), seq: all.length - all.indexOf(r) };
      },
      async create(formId, data) {
        await delay(250); const u = await dataGuard('edit'); const s = store();
        const f = s.forms.find((x) => x.id === formId); if (!f) throw err(404, '找不到表單');
        if (f.status !== 'active') throw err(409, '表單已停用，不能新增資料', { code: 'FORM_INACTIVE' });
        const pub = version(s, f.publishedVersionId);
        const clean = await saveData(s, pub.schema, data, {});
        const now = Date.now();
        const r = { id: uid('r'), formId, versionId: pub.id, data: clean, createdBy: u.id, createdAt: now, updatedBy: u.id, updatedAt: now };
        s.records.push(r); persistRecords(); return toRecord(s, r);
      },
      // 修改：只更新目前版面中的欄位；已從版面移除的欄位保留原值
      async update(formId, id, data, { baseUpdatedAt } = {}) {
        await delay(250); const u = await dataGuard('edit'); const s = store();
        const f = s.forms.find((x) => x.id === formId); const r = s.records.find((x) => x.id === id && x.formId === formId);
        if (!f || !r) throw err(404, '找不到這筆資料，可能已被刪除');
        if (baseUpdatedAt && r.updatedAt !== baseUpdatedAt) throw new ApiError(409, `${userName(r.updatedBy) || '其他人'}剛修改了這筆資料，請重新整理後再編輯`, { code: 'CONFLICT' });
        const pub = version(s, f.publishedVersionId);
        r.data = await saveData(s, pub.schema, data, r.data);
        Object.assign(r, { versionId: pub.id, updatedBy: u.id, updatedAt: Date.now() });
        persistRecords(); return toRecord(s, r);
      },
      async remove(formId, id) {
        await delay(200); await dataGuard('edit'); const s = store();
        if (!s.records.some((x) => x.id === id && x.formId === formId)) throw err(404, '找不到這筆資料');
        s.records = s.records.filter((x) => x.id !== id); persist();
      },
      // 列表檢視（顯示欄位、順序、排序、篩選）：存成自己的設定；有表單設計權限可設為所有人的預設
      async saveView(formId, view, { asDefault = false } = {}) {
        await delay(120); const u = await dataGuard('view'); const s = store();
        const f = s.forms.find((x) => x.id === formId); if (!f) throw err(404, '找不到表單');
        const clean = view ? { columns: (view.columns || []).slice(0, 30), sort: view.sort || null, filters: (view.filters || []).slice(0, 10) } : null;
        if (asDefault) {
          if (!can(u, 'forms.design')) throw err(403, '需要「表單設計」權限才能設定所有人的預設檢視', { code: 'FORBIDDEN' });
          f.listConfig = clean;
          if (s.listPrefs?.[u.id]) delete s.listPrefs[u.id][formId];
        } else {
          s.listPrefs = s.listPrefs || {}; s.listPrefs[u.id] = s.listPrefs[u.id] || {};
          if (clean) s.listPrefs[u.id][formId] = clean; else delete s.listPrefs[u.id][formId];
        }
        persist();
      },
    },

    // ── 屬性（共用欄位定義） ──
    attributes: {
      async list() {
        await delay(150); await guard(); const s = store();
        return s.attributes.map((a) => toAttr(s, a)).sort((a, b) => b.updatedAt - a.updatedAt);
      },
      async usage(id) {
        await delay(100); await guard(); const s = store();
        if (!s.attributes.some((a) => a.id === id)) throw err(404, '找不到屬性');
        return usageOf(s, id);
      },
      async save(attr) {
        await delay(200); const u = await guard(); const s = store();
        const prev = attr.id ? s.attributes.find((a) => a.id === attr.id) : null;
        if (attr.id && !prev) throw err(404, '找不到屬性');
        checkAttr(s, attr, prev);
        const now = Date.now();
        if (prev) { Object.assign(prev, cleanAttr(attr), { updatedAt: now, updatedBy: u.id }); persist(); return toAttr(s, prev); }
        const a = { id: uid('a_'), status: 'active', ...cleanAttr(attr), createdAt: now, updatedAt: now, updatedBy: u.id };
        s.attributes.push(a); persist(); return toAttr(s, a);
      },
      async duplicate(id) {
        await delay(150); const u = await guard(); const s = store();
        const src = s.attributes.find((a) => a.id === id); if (!src) throw err(404, '找不到屬性');
        let code = `${src.code}_copy`.slice(0, 40); let n = 2;
        while (s.attributes.some((a) => a.code === code)) code = `${src.code}_copy${n++}`.slice(0, 40);
        const now = Date.now();
        const a = { ...clone(src), id: uid('a_'), code, name: `${src.name}（副本）`.slice(0, 40), status: 'active', createdAt: now, updatedAt: now, updatedBy: u.id };
        s.attributes.push(a); persist(); return toAttr(s, a);
      },
      async setStatus(id, status) {
        await delay(120); const u = await guard(); const s = store();
        const a = s.attributes.find((x) => x.id === id); if (!a) throw err(404, '找不到屬性');
        if (!['active', 'inactive'].includes(status)) throw err(422, '狀態不正確');
        Object.assign(a, { status, updatedAt: Date.now(), updatedBy: u.id }); persist(); return toAttr(s, a);
      },
      // 安全刪除：被表單引用、被子表格使用、或已有資料時一律阻止
      async remove(id) {
        await delay(200); await guard(); const s = store();
        const a = s.attributes.find((x) => x.id === id); if (!a) throw err(404, '找不到屬性');
        const usage = usageOf(s, id);
        if (usage.forms.length || usage.subtables.length || usage.recordCount) {
          const why = [
            usage.forms.length && `被 ${usage.forms.length} 張表單使用`,
            usage.subtables.length && `是 ${usage.subtables.length} 個子表格的欄位`,
            usage.recordCount && `有 ${usage.recordCount} 筆資料保存了此欄位的值`,
          ].filter(Boolean).join('、');
          throw err(409, `「${a.name}」${why}，不能刪除。可改為停用。`, { code: 'IN_USE', usage });
        }
        s.attributes = s.attributes.filter((x) => x.id !== id); persist();
      },
    },
  };
}
