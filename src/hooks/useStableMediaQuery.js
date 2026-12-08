// 與 MUI useMediaQuery 相同，但列印期間不更新：
// 列印時瀏覽器改用紙張寬度計算 media query，若此時重新渲染（例如手機版／桌機版切換、表格分組改變），
// 瀏覽器已排好的頁數與實際內容不一致，最後幾頁會被截掉。列印結束後再依螢幕寬度更新。
import { useEffect, useState } from 'react';
import { useTheme } from '@mui/material';

export function useStableMediaQuery(query) {
  const theme = useTheme();
  const q = (typeof query === 'function' ? query(theme) : query).replace(/^@media\s*/i, '');
  const read = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q).matches : false);
  const [matches, setMatches] = useState(read);
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mql = window.matchMedia(q); const printing = window.matchMedia('print');
    const update = () => { if (!printing.matches) setMatches(mql.matches); };
    update();
    mql.addEventListener('change', update);
    window.addEventListener('afterprint', update);
    return () => { mql.removeEventListener('change', update); window.removeEventListener('afterprint', update); };
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  return matches;
}
