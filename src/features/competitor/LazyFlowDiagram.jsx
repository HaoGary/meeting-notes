// 流程圖延後載入：React Flow、dagre 等套件（約 180 KB）只在真的顯示流程圖時才下載
import { lazy, Suspense } from 'react';
import { Box, CircularProgress } from '@mui/material';

const FlowDiagram = lazy(() => import('./FlowDiagram'));

export default function LazyFlowDiagram(props) {
  return (
    <Suspense fallback={<Box sx={{ minHeight: 240, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><CircularProgress size={22} /></Box>}>
      <FlowDiagram {...props} />
    </Suspense>
  );
}
