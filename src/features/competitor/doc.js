// 報告的文件式排版（Document-style）：報告內的 Section 改為標題＋內容，不加卡片外框
// level：2＝章節（H2）、3＝小節（H3）
import { createContext, useContext } from 'react';

export const DocContext = createContext(null);
export const useDoc = () => useContext(DocContext);
// 文件排版的標題層級（H1 在報告標題）
export const DOC_TYPE = {
  h1: { fontSize: { xs: 26, sm: 32 }, fontWeight: 800, lineHeight: 1.3, letterSpacing: '-0.01em' },
  h2: { fontSize: { xs: 20, sm: 23 }, fontWeight: 700, lineHeight: 1.4 },
  h3: { fontSize: { xs: 16.5, sm: 18 }, fontWeight: 700, lineHeight: 1.45 },
  h4: { fontSize: 15, fontWeight: 700, lineHeight: 1.5 },
};
// 表格樣式（參考 Claude 文件的呈現）：報告與分析結果頁共用
// 填滿內容寬度、文字換行；放不下時只有表格區左右滑動；淺灰細格線、淺灰表頭（粗體）、內容靠左、白底；網站以色點標示
export const DOC_TABLE_SX = {
  '& .MuiTableContainer-root': { overflowX: 'auto', WebkitOverflowScrolling: 'touch', '@media print': { overflowX: 'visible' } },
  '& table': { width: '100%', border: 'none !important', borderCollapse: 'collapse', fontSize: 14 },
  '& th, & td': { border: '1px solid #e2e0dc !important', bgcolor: '#fff !important', color: 'text.primary', textAlign: 'left !important', verticalAlign: 'top !important',
    px: '12px !important', py: '10px !important', fontSize: '14px !important', lineHeight: 1.65, overflowWrap: 'break-word' },
  '& thead th': { bgcolor: '#f4f3f1 !important', fontWeight: '700 !important', verticalAlign: 'middle !important', py: '11px !important' },
  '& thead tr + tr th': { fontWeight: '600 !important', fontSize: '13px !important', color: 'text.secondary !important', py: '7px !important' },
  '& tbody td:first-of-type': { fontWeight: 600 },
};
