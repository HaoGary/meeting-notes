// AI 圖像工作室彈窗：手機版底部按鈕滿寬、均分（沿用全站 DialogActions 的間距；用格線均分，按鈕內距不同也等寬）
import { MQ } from '../../styles/breakpoints';

export const actionsSx = { [MQ.mobile]: { display: 'grid', gridAutoFlow: 'column', gridAutoColumns: '1fr', '& > *': { minWidth: 0, m: '0 !important' } } };
