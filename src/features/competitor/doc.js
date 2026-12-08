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
