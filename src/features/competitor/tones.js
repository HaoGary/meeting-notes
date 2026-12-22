// 競品分析模組的語意色與字級層級（純資料，不含 React；對應 MUI Theme 的主色、狀態色，不另建設計系統）
// - fg：文字、圖示、圖表主色；bg：標籤底色（白底上看得清楚）；surface：大面積區塊底色
export const TONE = {
  brand: { fg: '#4f46e5', bg: '#eef2ff', surface: '#f8f8ff' }, // 我方、改善建議、選取、圖表「本期」
  positive: { fg: '#047857', bg: '#d1fae5', surface: '#ecfdf5' }, // 優勢、有、領先、正面、競品觀察
  caution: { fg: '#b45309', bg: '#fef3c7', surface: '#fffbeb' }, // 劣勢、部分、中風險、待確認、P1
  negative: { fg: '#b91c1c', bg: '#fee2e2', surface: '#fef2f2' }, // 威脅、高風險、較弱、負面、P0
  info: { fg: '#1d4ed8', bg: '#dbeafe', surface: '#eff6ff' }, // 機會、事實、已確認、市場
  ai: { fg: '#6d28d9', bg: '#ede9fe', surface: '#f5f3ff' }, // AI 推論、AI 推薦、AI 規劃建議
  neutral: { fg: '#4b5563', bg: '#f3f4f6', surface: '#f9fafb' }, // 低風險、P2、其他、中立
};
// [文字色, 標籤底色]（既有程式以陣列傳顏色，沿用相同格式）
export const pair = (tone) => [TONE[tone].fg, TONE[tone].bg];

// 字級層級（6 級）：區塊標題 15、小節標題 14.5、內文 13.5、輔助文字 12.5、標籤與圖表標示 11.5、指標數字 22
export const FS = { section: 15, sub: 14.5, body: 13.5, aux: 12.5, tag: 11.5, kpi: 22 };

