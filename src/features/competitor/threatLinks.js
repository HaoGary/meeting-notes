// 威脅事件與其他分析的關聯（程式比對，不呼叫 AI）
// - 我方功能現況：Worker 評分時已比對功能檢核（explain.impact 含「我方已提供／我方未完整提供」）；新聞事件沒有對應功能，回傳 null（需人工確認）
// - 消費需求：依事件類型與文字對應口碑主題，只並列消費者來源數，不推論因果

const CATEGORY_TOPICS = { pricing: ['價格'], regulation: ['信任與保障'], user_needs: ['產品與體驗'] };
const KEYWORDS = [['價格', /價格|優惠|促銷|折扣|票價|團費|加碼/], ['客服與售後', /客服|售後|退改|退費|申訴/], ['信任與保障', /保障|規範|法規|執照|保險|詐騙/], ['資訊透明', /透明|明細|條款/], ['操作流程', /付款|下單|預約|篩選|搜尋|流程/], ['交期', /出發|等待|到貨/], ['人員服務', /領隊|導遊|服務人員/]];

// 'has'：我方已提供；'lacks'：我方未完整提供；null：沒有可比對的功能
export function ownStatusOf(explainImpact = '', rules = []) {
  const text = [explainImpact, ...rules.map(String)].join('；');
  if (/我方已提供/.test(text)) return 'has';
  if (/我方未完整提供/.test(text)) return 'lacks';
  return null;
}

// 相關口碑主題：事件類型對應＋事件文字關鍵字；只回傳有消費者來源的主題
export function vocLinksOf(t, voc) {
  const themes = voc?.themes || [];
  if (!themes.length || !t) return [];
  const text = [t.name, t.impactText, t.basis?.detail?.change].filter(Boolean).join(' ');
  const topics = new Set([...(CATEGORY_TOPICS[t.category] || []), ...KEYWORDS.filter(([, re]) => re.test(text)).map(([k]) => k)]);
  return themes.filter((x) => topics.has(x.topic) && x.sources > 0).map((x) => ({ topic: x.topic, sources: x.sources, negative: x.negative }));
}

// 沒有歸入任何威脅的偵測事件
export function unlinkedEvents(events = [], threats = []) {
  const used = new Set(threats.flatMap((t) => t.eventIds || []));
  return events.filter((e) => !(e.ids || [e.id]).some((id) => used.has(id)));
}
