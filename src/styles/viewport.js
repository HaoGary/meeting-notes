// 手機瀏覽器（iOS Safari、Android Chrome）視窗高度與鍵盤處理
// 1. --app-h：版面高度用 dvh（扣掉網址列與工具列），底部的儲存、生成按鈕不會被 Safari 工具列蓋住；不支援 dvh 時退回 100vh
// 2. iOS：輸入框字級小於 16px 時，點進去畫面會自動放大 → iOS 上所有輸入框至少 16px（Android、桌機維持原設計）
// 3. iOS 鍵盤彈出時會把整個版面往上推：彈窗、側邊面板改為貼齊「實際看得到的區域」（visualViewport），
//    高度隨鍵盤縮小、內容在彈窗內捲動，不會被推出畫面；背景不能被拖動
export const viewportStyles = {
  ':root': { '--app-h': '100vh', '--vv-h': '100%', '--vv-top': '0px' },
  '@supports (height: 100dvh)': { ':root': { '--app-h': '100dvh' } },
  'html, body': { overscrollBehavior: 'none' },
  '@supports (-webkit-touch-callout: none)': {
    'input, textarea, select': { fontSize: 'max(16px, 1em) !important' },
  },
  // 彈窗、側邊面板（不含下拉選單、提示框這類跟著元素定位的 Popover）
  '.MuiDialog-root, .MuiDrawer-modal': { top: 'var(--vv-top) !important', height: 'var(--vv-h)', bottom: 'auto !important' },
  '.MuiDialog-container': { height: '100%' },
  '.MuiDrawer-modal > .MuiDrawer-paper': { maxHeight: 'var(--vv-h)' },
};

// 只有鍵盤彈出（可視高度明顯小於視窗）時才改變，平常維持 100%
export function trackVisualViewport() {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  if (!vv) return;
  const root = document.documentElement.style;
  let raf = 0;
  const sync = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const keyboard = window.innerHeight - vv.height > 80;
      root.setProperty('--vv-h', keyboard ? `${Math.round(vv.height)}px` : '100%');
      root.setProperty('--vv-top', keyboard ? `${Math.round(vv.offsetTop)}px` : '0px');
    });
  };
  vv.addEventListener('resize', sync);
  vv.addEventListener('scroll', sync);
  sync();
}
