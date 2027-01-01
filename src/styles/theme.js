import { createElement } from 'react';
import { createTheme } from '@mui/material/styles';
import InputLabel from '@mui/material/InputLabel';
import { BREAKPOINTS, MQ } from './breakpoints';

// 下拉選單（TextField select）的標籤：MUI 會把 <label for> 指向選單的 div，瀏覽器回報「Incorrect use of <label for>」。
// 下拉選單不需要 for（選單已用 aria-labelledby 連到標籤，螢幕閱讀器照常讀出），只在 select 時拿掉；一般輸入框維持 for 對應 input。
function SelectAwareLabel({ htmlFor, ownerState, ...props }) {
  return createElement(InputLabel, { ...props, ownerState, htmlFor: ownerState?.select && !ownerState?.SelectProps?.native && !ownerState?.slotProps?.select?.native ? undefined : htmlFor });
}

// 正式整合時，改為沿用既有專案的 MUI theme。
const theme = createTheme({
  breakpoints: { values: BREAKPOINTS },
  palette: {
    primary: { main: '#4f46e5', light: '#eef2ff', dark: '#3730a3' },
    success: { main: '#059669' },
    warning: { main: '#d97706' },
    error: { main: '#dc2626' },
    background: { default: '#f6f7f9', paper: '#ffffff' },
    // hint：說明、麵包屑、空狀態等次要文字（白底與淺灰底對比 ≥ 4.5:1，符合 WCAG AA）；text.disabled 只用於停用狀態
    text: { primary: '#111827', secondary: '#4b5563', hint: '#6b7280' },
    divider: '#e5e7eb',
  },
  shape: { borderRadius: 8 },
  typography: {
    fontFamily: "'Inter','Noto Sans TC',-apple-system,'PingFang TC','Microsoft JhengHei',sans-serif",
    fontSize: 14,
    button: { textTransform: 'none', fontWeight: 600 },
    h6: { fontWeight: 650 },
  },
  components: {
    MuiButton: { defaultProps: { disableElevation: true }, styleOverrides: { root: { [MQ.mobile]: { minHeight: 40 } } } },
    // 手機版：確保點擊範圍至少 40px，輸入框字級 16px 避免 iOS 自動放大
    MuiIconButton: { styleOverrides: { root: { [MQ.mobile]: { minWidth: 40, minHeight: 40 } } } },
    // 依設計稿：輸入框高 40px（桌機 small 尺寸上下 10px；手機字級 16px 維持預設內距，高度同樣約 40px）
    MuiOutlinedInput: { styleOverrides: { root: { [MQ.mobile]: { minHeight: 40 }, '& input, & textarea': { [MQ.mobile]: { fontSize: 16 } },
      [`@media (min-width:${BREAKPOINTS.sm}px)`]: { '& .MuiInputBase-inputSizeSmall:not(.MuiInputBase-inputMultiline)': { paddingTop: 10, paddingBottom: 10 } } } } },
    // 彈窗規範（與共用 AppDialog 相同）：標題 17px／650、右上角關閉鈕；底部按鈕左右 24px、下 16px
    MuiDialogTitle: { styleOverrides: { root: { fontSize: 17, fontWeight: 650, [MQ.mobile]: { paddingLeft: 20, paddingRight: 48 } } } },
    // 彈窗內容上下加分隔線（與 AI 圖像工作室「資源設定」相同）：標題、內容、底部按鈕三段分明，內容捲動時也看得出邊界
    MuiDialogContent: { defaultProps: { dividers: true }, styleOverrides: { root: { [MQ.mobile]: { paddingLeft: 20, paddingRight: 20 } } } },
    // 手機版彈窗底部按鈕：滿寬、均分（按鈕內距統一，文字鈕與實心鈕等寬）；勾選項目（例如「建立後立即開始」）獨佔一列
    MuiDialogActions: { styleOverrides: { root: { padding: '8px 24px 16px', [MQ.mobile]: { padding: '8px 20px 16px', flexWrap: 'wrap', gap: 8, '& > :not(style) ~ :not(style)': { marginLeft: 0 },
      '& > .MuiButton-root, & > span': { flex: '1 1 0', minWidth: 0, margin: 0 }, '& > .MuiButton-root': { paddingLeft: 12, paddingRight: 12 },
      '& > span': { display: 'flex' }, '& > span > .MuiButton-root': { flex: 1, minWidth: 0, paddingLeft: 12, paddingRight: 12 },
      '& > .MuiFormControlLabel-root': { flexBasis: '100%', margin: 0 } } } } },
    MuiPopover: { styleOverrides: { paper: { maxWidth: 'calc(100vw - 16px)' } } },
    MuiMenu: { styleOverrides: { paper: { maxWidth: 'calc(100vw - 16px)' } } },
    MuiTextField: { defaultProps: { size: 'small', slots: { inputLabel: SelectAwareLabel } } },
    MuiInputBase: { styleOverrides: { root: { fontSize: 14 } } },
    MuiMenuItem: { styleOverrides: { root: { fontSize: 14 } } },
    MuiSelect: { defaultProps: { size: 'small' } },
    MuiTooltip: { defaultProps: { arrow: true, enterDelay: 400 } },
    MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
    MuiListItemButton: { styleOverrides: { root: { borderRadius: 6 } } },
    MuiChip: { styleOverrides: { root: { fontWeight: 500 } } },
    // 彈窗：手機版縮小外距、高度不超出螢幕，內容自行捲動
    MuiDialog: { styleOverrides: { paper: { borderRadius: 12, [MQ.mobile]: { '&:not(.MuiDialog-paperFullScreen)': { margin: 12, width: 'calc(100% - 24px)', maxWidth: 'calc(100% - 24px) !important', maxHeight: 'calc(100% - 24px)' } } } } },
    // ── 日期／時間選擇器 ──
    MuiPickersPopper: { styleOverrides: { paper: { borderRadius: 12, marginTop: 6, border: '1px solid #e5e7eb',
      boxShadow: '0 12px 32px rgba(17,24,39,.14), 0 2px 6px rgba(17,24,39,.06)' } } },
    MuiPickersLayout: { styleOverrides: { actionBar: { padding: '4px 12px 10px', '& .MuiButton-root': { fontWeight: 600 } } } },
    MuiPickersCalendarHeader: { styleOverrides: { root: { paddingLeft: 20, marginTop: 12 }, label: { fontSize: 15, fontWeight: 650 } } },
    MuiDayCalendar: { styleOverrides: { weekDayLabel: { fontSize: 12.5, fontWeight: 600, color: '#8a909c' } } },
    MuiPickersDay: { styleOverrides: { root: ({ theme }) => ({
      fontSize: 13.5, borderRadius: 8,
      '&:hover': { backgroundColor: theme.palette.primary.light },
      '&.Mui-selected': { fontWeight: 650, backgroundColor: theme.palette.primary.main },
      '&.Mui-selected:hover': { backgroundColor: theme.palette.primary.dark },
      '&.Mui-selected:focus': { backgroundColor: theme.palette.primary.main },
      '&.MuiPickersDay-today:not(.Mui-selected)': { border: 'none', color: theme.palette.primary.main, fontWeight: 700, backgroundColor: '#f5f6ff' },
      '&.MuiPickersDay-dayOutsideMonth': { color: '#c4c8d0' },
    }) } },
    MuiPickersYear: { styleOverrides: { yearButton: { fontSize: 14, borderRadius: 8 } } },
    MuiPickersMonth: { styleOverrides: { monthButton: { fontSize: 14, borderRadius: 8 } } },
    MuiMultiSectionDigitalClock: { styleOverrides: { root: { borderBottom: 'none' } } },
    MuiMultiSectionDigitalClockSection: { styleOverrides: {
      root: { width: 64, padding: 6, '&::after': { display: 'none' } },
      item: ({ theme }) => ({ fontSize: 14, borderRadius: 6, margin: '2px 0', width: '100%', justifyContent: 'center',
        '&:hover': { backgroundColor: theme.palette.primary.light },
        '&.Mui-selected': { backgroundColor: theme.palette.primary.main, fontWeight: 650 },
        '&.Mui-selected:hover': { backgroundColor: theme.palette.primary.dark } }),
    } },
  },
});
export default theme;

// Tiptap 內容樣式（ProseMirror 輸出的 HTML 無法用 sx 直接套，所以用 GlobalStyles）
export const proseStyles = (t) => ({
  '.prose': {
    outline: 'none', padding: '36px 56px 56px', minHeight: 480, fontSize: 15, lineHeight: 1.75, color: '#1f2937',
    [t.breakpoints.down('md')]: { padding: '28px 32px 48px' },
    [t.breakpoints.down('sm')]: { padding: '20px 18px 40px' },
    '& > * + *': { marginTop: '.6em' },
    '& > :first-of-type': { marginTop: 0 },
    p: { margin: 0 },
    h1: { fontSize: '1.9em', lineHeight: 1.3, margin: '1em 0 .3em', fontWeight: 700 },
    h2: { fontSize: '1.35em', lineHeight: 1.35, margin: '1.4em 0 .3em', fontWeight: 650, paddingBottom: 6, borderBottom: `1px solid ${t.palette.divider}` },
    h3: { fontSize: '1.12em', margin: '1.1em 0 .2em', fontWeight: 650 },
    'ul, ol': { paddingLeft: '1.5em', margin: '.3em 0' },
    'li > p': { margin: 0 },
    a: { color: t.palette.primary.main, textDecoration: 'underline', textUnderlineOffset: 2 },
    blockquote: { borderLeft: '3px solid #d1d5db', margin: '.8em 0', padding: '2px 0 2px 14px', color: t.palette.text.secondary },
    code: { background: '#f3f4f6', borderRadius: 4, padding: '1px 5px', fontSize: '.9em' },
    img: { maxWidth: '100%', height: 'auto', borderRadius: 6, display: 'block' },
    'img.ProseMirror-selectednode': { outline: `3px solid ${t.palette.primary.main}` },
    'ul[data-type="taskList"]': {
      listStyle: 'none', paddingLeft: 2,
      li: { display: 'flex', gap: 8, alignItems: 'flex-start' },
      'li > label': { flex: 'none', marginTop: 4, userSelect: 'none' },
      'li > label input': {
        appearance: 'none', WebkitAppearance: 'none', margin: 0, display: 'block',
        width: 16, height: 16, borderRadius: 4, cursor: 'pointer',
        backgroundColor: '#fff', border: '1.5px solid #b8bcc6',
        backgroundPosition: 'center', backgroundRepeat: 'no-repeat', backgroundSize: '12px 12px',
        transition: 'background-color .15s, border-color .15s',
        '&:hover': { borderColor: t.palette.primary.main },
        '&:focus-visible': { outline: `2px solid ${t.palette.primary.main}`, outlineOffset: 2 },
        '&:checked': {
          backgroundColor: t.palette.primary.main, borderColor: t.palette.primary.main,
          backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3.5 8.5l3 3 6-7' fill='none' stroke='%23fff' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`,
        },
        '&:disabled': { cursor: 'default', opacity: 1, backgroundColor: '#fff', borderColor: '#c9ccd3' },
        '&:disabled:checked': { backgroundColor: t.palette.primary.main, borderColor: t.palette.primary.main },
      },
      'li > div': { flex: 1, minWidth: 0 },
      'li[data-checked="true"] > div': { color: t.palette.text.disabled, textDecoration: 'line-through' },
    },
    '.tableWrapper': { overflowX: 'auto' },
    table: { borderCollapse: 'collapse', width: '100%', tableLayout: 'fixed', margin: '1em 0', overflow: 'hidden' },
    'td, th': { border: '1px solid #d9dce2', padding: '6px 10px', verticalAlign: 'top', position: 'relative', minWidth: 60 },
    th: { background: '#f6f7f9', fontWeight: 600, textAlign: 'left' },
    '.selectedCell::after': { content: '""', position: 'absolute', inset: 0, background: 'rgba(79,70,229,.12)', pointerEvents: 'none' },
    '.column-resize-handle': { position: 'absolute', right: -2, top: 0, bottom: 0, width: 4, background: t.palette.primary.main, pointerEvents: 'none' },
    '&.resize-cursor': { cursor: 'col-resize' },
    'p.is-empty::before': { content: 'attr(data-placeholder)', color: '#b8bcc6', float: 'left', height: 0, pointerEvents: 'none' },
  },
});
