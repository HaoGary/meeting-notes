// 市場數據頁與 Worker 必須一致的設定（Worker 測試會比對：worker/test/threat.test.js）
// 電子發票口徑低估的產業（代收轉付比例高，實測：旅行業 2026-10 全國僅約 9,900 萬元）：畫面顯示短提醒；Worker（agents/market.js）有給 AI 的完整說明，產業代碼須相同
export const UNDERCOUNT = { '79': '旅行業多用代收轉付收據，發票金額偏低，請看趨勢，不要當成市場規模。' };
// 新進業者「明顯增加」門檻：與 Worker 威脅偵測（threat/detect.js 的 ENTRANTS.index）相同
export const ENTRANT_INDEX = 1.15;
