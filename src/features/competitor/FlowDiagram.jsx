// 操作流程圖（Flow Diagram）：以節點（Node）與連接線（Edge）呈現步驟順序、條件分支、合併與返回路徑
// - 資料為 Worker 產生的結構化 JSON（flow.nodes / flow.edges），前端用 React Flow 動態繪製；舊資料（只有 steps）自動轉成直線流程
// - dagre 自動排列避免重疊；支援橫向／縱向、拖曳畫布、縮放、適應畫面；點節點看詳細資訊
import { useEffect, useMemo, useState } from 'react';
import { Background, BaseEdge, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useEdgesState, useNodesState, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import dagre from '@dagrejs/dagre';
import { Alert, Box, Chip, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded';
import { useDevice } from '../../hooks/useDevice';
import { shortPath, cleanSourceNote } from './constants';
import { useDoc } from './doc';

// 節點類型：step（各站觀察流程）；action（使用者操作）、system（系統處理）用於建議流程
const SIZE = { start: [140, 44], end: [140, 44], step: [196, 66], action: [196, 70], system: [196, 70], decision: [168, 100] };
const TYPE_LABEL = { start: '開始', end: '結束', step: '步驟', action: '使用者操作', system: '系統處理', decision: '條件判斷' };
// 連線：next 下一步、branch 條件分支、back 返回、alt 替代操作、error 異常處理
export const EDGE_COLOR = { next: '#64748b', branch: '#6d28d9', back: '#d97706', alt: '#0d9488', error: '#dc2626' };
const EDGE_DASH = { back: '6 4', alt: '3 3', error: '6 3' };
const EDGE_LABEL = { back: '返回', alt: '替代', error: '異常' };
export const EDGE_NAME = { next: '下一步', branch: '條件分支', back: '返回', alt: '替代操作', error: '異常處理' };

// 舊格式（steps／stepPages）轉為節點與連線
export function toGraph(flow) {
  if (flow?.nodes?.length) return { nodes: flow.nodes, edges: flow.edges || [] };
  const steps = flow?.steps || [];
  const nodes = steps.map((label, i) => ({ id: `s${i}`, type: i === 0 ? 'start' : i === steps.length - 1 ? 'end' : 'step', label, detail: null, pageId: flow.stepPages?.[i] || null, friction: null }));
  const edges = nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: nodes[i].id, target: n.id, label: null, kind: 'next' }));
  return { nodes, edges };
}

// dagre 自動排列：節點位置與連線路徑都由 dagre 計算，避免節點與連線重疊（返回路徑不參與排列，另外從側邊繞回）
function layout(graph, dir) {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: dir, nodesep: dir === 'LR' ? 40 : 48, edgesep: 24, ranksep: dir === 'LR' ? 70 : 60, marginx: 16, marginy: 16 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of graph.nodes) { const [w, h] = SIZE[n.type] || SIZE.step; g.setNode(n.id, { width: w, height: h }); }
  for (const e of graph.edges) if (e.kind !== 'back') g.setEdge(e.source, e.target, e.label ? { width: e.label.length * 12 + 16, height: 20, labelpos: 'c' } : { width: 0, height: 0 });
  dagre.layout(g);
  const pos = new Map(graph.nodes.map((n) => { const p = g.node(n.id); const [w, h] = SIZE[n.type] || SIZE.step; return [n.id, { x: (p?.x ?? 0) - w / 2, y: (p?.y ?? 0) - h / 2 }]; }));
  const routes = new Map();
  for (const e of graph.edges) if (e.kind !== 'back') { const r = g.edge(e.source, e.target); if (r?.points?.length) routes.set(`${e.source}>${e.target}`, r); }
  return { pos, routes };
}

// 折線轉圓角路徑
function roundedPath(pts, r = 10) {
  if (pts.length < 2) return '';
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]; const a = pts[i - 1]; const b = pts[i + 1];
    const d1 = Math.hypot(p.x - a.x, p.y - a.y); const d2 = Math.hypot(b.x - p.x, b.y - p.y);
    const k1 = Math.min(r, d1 / 2) / (d1 || 1); const k2 = Math.min(r, d2 / 2) / (d2 || 1);
    d += ` L ${p.x - (p.x - a.x) * k1} ${p.y - (p.y - a.y) * k1} Q ${p.x} ${p.y} ${p.x + (b.x - p.x) * k2} ${p.y + (b.y - p.y) * k2}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L ${last.x} ${last.y}`;
}
// 依 dagre 路徑繪製的連線
function RoutedEdge({ id, data, markerEnd, style, label, labelStyle, labelBgStyle, labelBgPadding, labelBgBorderRadius }) {
  return <BaseEdge id={id} path={roundedPath(data.points)} markerEnd={markerEnd} style={style} label={label} labelX={data.lx} labelY={data.ly}
    labelStyle={labelStyle} labelShowBg labelBgStyle={labelBgStyle} labelBgPadding={labelBgPadding} labelBgBorderRadius={labelBgBorderRadius} />;
}
const EDGE_TYPES = { routed: RoutedEdge };

// ── 節點（統一樣式）──
function Handles({ dir }) {
  const lr = dir === 'LR';
  const hidden = { opacity: 0, width: 6, height: 6, border: 0, pointerEvents: 'none' };
  return (
    <>
      <Handle type="target" position={lr ? Position.Left : Position.Top} style={hidden} />
      <Handle type="source" position={lr ? Position.Right : Position.Bottom} style={hidden} />
      {/* 返回路徑從另一側繞回，避免與主線重疊 */}
      <Handle id="back-s" type="source" position={lr ? Position.Bottom : Position.Right} style={hidden} />
      <Handle id="back-t" type="target" position={lr ? Position.Bottom : Position.Right} style={hidden} />
    </>
  );
}
const ring = (selected) => (selected ? '0 0 0 3px rgba(79,70,229,.35)' : '0 1px 2px rgba(0,0,0,.06)');

function StepNode({ data, selected }) {
  const { node, page, dir } = data;
  const [w, h] = SIZE[node.type] || SIZE.step;
  const ai = node.source === 'ai'; const system = node.type === 'system';
  return (
    <Box sx={{ width: w, minHeight: h, boxSizing: 'border-box', px: 1.25, py: 0.85, borderRadius: system ? 1 : 2, bgcolor: ai ? '#faf5ff' : system ? '#f8fafc' : '#fff', cursor: 'pointer', boxShadow: ring(selected),
      border: '1.5px solid', borderStyle: node.pageId && !ai ? 'solid' : 'dashed', borderColor: node.friction ? '#f59e0b' : ai ? '#a78bfa' : node.pageId ? '#a5b4fc' : '#cbd5e1', position: 'relative' }}>
      {(ai || system) && (
        <Typography component="span" fontSize={10} fontWeight={700} sx={{ display: 'inline-block', mb: 0.25, px: 0.5, borderRadius: 0.5, color: ai ? '#6d28d9' : '#475569', bgcolor: ai ? '#ede9fe' : '#e2e8f0' }}>
          {ai ? 'AI 規劃建議' : '系統處理'}{ai && system ? '・系統' : ''}
        </Typography>
      )}
      <Handles dir={dir} />
      {node.friction && <WarningAmberRounded sx={{ position: 'absolute', top: 6, right: 6, fontSize: 15, color: '#d97706' }} aria-label="有卡關點" />}
      <Typography fontSize={13} fontWeight={600} lineHeight={1.35} pr={node.friction ? 2 : 0} sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{node.label}</Typography>
      {node.sites?.length > 0 ? <Typography fontSize={11} color="text.secondary" noWrap mt={0.25}>參考：{node.sites.join('、')}</Typography>
        : node.pageId && <Typography fontSize={11} color="text.secondary" noWrap mt={0.25} sx={{ fontFamily: 'ui-monospace, monospace' }}>{shortPath(page?.path || '', 26)}</Typography>}
    </Box>
  );
}
function DecisionNode({ data, selected }) {
  const { node, dir } = data;
  const [w, h] = SIZE.decision;
  return (
    <Box sx={{ width: w, height: h, position: 'relative', cursor: 'pointer', filter: selected ? 'drop-shadow(0 0 4px rgba(79,70,229,.6))' : 'none' }}>
      <Handles dir={dir} />
      <svg width={w} height={h} style={{ position: 'absolute', inset: 0 }} aria-hidden>
        <polygon points={`${w / 2},2 ${w - 2},${h / 2} ${w / 2},${h - 2} 2,${h / 2}`} fill="#f5f3ff" stroke={selected ? '#4f46e5' : '#8b5cf6'} strokeWidth="1.5" />
      </svg>
      <Box sx={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', px: 4.5, textAlign: 'center' }}>
        <Typography fontSize={12.5} fontWeight={600} lineHeight={1.3} sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{node.label}</Typography>
      </Box>
    </Box>
  );
}
function TerminalNode({ data, selected }) {
  const { node, dir } = data;
  const [w, h] = SIZE[node.type];
  const start = node.type === 'start';
  return (
    <Box sx={{ width: w, height: h, boxSizing: 'border-box', borderRadius: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', px: 1.5, cursor: 'pointer', boxShadow: ring(selected),
      bgcolor: start ? '#ecfdf5' : '#f1f5f9', border: '1.5px solid', borderColor: start ? '#10b981' : '#64748b' }}>
      <Handles dir={dir} />
      <Typography fontSize={12.5} fontWeight={700} noWrap color={start ? '#047857' : '#334155'}>{node.label}</Typography>
    </Box>
  );
}
const NODE_TYPES = { step: StepNode, action: StepNode, system: StepNode, decision: DecisionNode, start: TerminalNode, end: TerminalNode };

// ── 畫布 ──
function Canvas({ graph, dir, pagesById, selected, onSelect, height, fitAll = false }) {
  const { fitView, getViewport, setViewport } = useReactFlow();
  const built = useMemo(() => {
    const { pos, routes } = layout(graph, dir);
    const nodes = graph.nodes.map((n) => ({
      id: n.id, type: NODE_TYPES[n.type] ? n.type : 'step', position: { x: pos.get(n.id).x, y: pos.get(n.id).y },
      data: { node: n, page: n.pageId ? pagesById[n.pageId] : null, dir }, selected: n.id === selected,
      ariaLabel: `${TYPE_LABEL[n.type] || '步驟'}${n.source === 'ai' ? '（AI 規劃建議）' : ''}：${n.label}`,
    }));
    const edges = graph.edges.map((e) => {
      const kind = e.kind || 'next'; const color = EDGE_COLOR[kind] || EDGE_COLOR.next;
      const route = routes.get(`${e.source}>${e.target}`);
      const mid = route ? route.points[Math.floor(route.points.length / 2)] : null;
      return {
        id: e.id || `${e.source}-${e.target}`, source: e.source, target: e.target, label: e.label || EDGE_LABEL[kind],
        ...(kind === 'back' || !route ? { type: 'smoothstep', sourceHandle: kind === 'back' ? 'back-s' : undefined, targetHandle: kind === 'back' ? 'back-t' : undefined }
          : { type: 'routed', data: { points: route.points, lx: route.x ?? mid.x, ly: route.y ?? mid.y } }),
        markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color },
        style: { stroke: color, strokeWidth: 1.6, strokeDasharray: EDGE_DASH[kind] },
        labelStyle: { fontSize: 11.5, fontWeight: 600, fill: color }, labelBgStyle: { fill: '#fff' }, labelBgPadding: [4, 2], labelBgBorderRadius: 4,
        pathOptions: { borderRadius: 10, offset: kind === 'back' ? 28 : 16 },
      };
    });
    return { nodes, edges };
  }, [graph, dir, pagesById, selected]);
  const [nodes, setNodes, onNodesChange] = useNodesState(built.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(built.edges);
  useEffect(() => { setNodes(built.nodes); setEdges(built.edges); }, [built, setNodes, setEdges]);
  // 排列方向改變或資料更新時重新適應畫面
  // 橫向流程太長、縮到最小仍放不下時，從開始節點（最左側）開始顯示，其餘可拖曳畫布查看
  useEffect(() => {
    const t = setTimeout(async () => {
      // 報告（fitAll）：整張圖都要在畫布內，不裁切
      if (fitAll) { await fitView({ padding: 0.05, minZoom: 0.05, maxZoom: 1 }); return; }
      await fitView({ padding: 0.15, minZoom: 0.55 });
      const v = getViewport();
      if (dir === 'LR' && v.zoom <= 0.56) setViewport({ x: 16, y: v.y, zoom: v.zoom });
    }, 30);
    return () => clearTimeout(t);
  }, [graph, dir, fitAll, fitView, getViewport, setViewport]);
  // 列印：整張流程圖縮放到畫布內，避免右側或下方的節點被裁切；列印結束後恢復
  useEffect(() => {
    const before = () => { fitView({ padding: 0.04, minZoom: 0.05, maxZoom: 1 }); };
    const after = () => { if (fitAll) before(); else fitView({ padding: 0.15, minZoom: 0.55 }); };
    const mql = window.matchMedia?.('print'); const onMedia = (e) => (e.matches ? before() : after());
    window.addEventListener('beforeprint', before); window.addEventListener('afterprint', after); mql?.addEventListener('change', onMedia);
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after); mql?.removeEventListener('change', onMedia); };
  }, [fitView, fitAll]);
  return (
    <Box className="ca-flow-canvas" sx={{ height, border: 1, borderColor: 'divider', borderRadius: 1.5, bgcolor: '#fafbfc', '& .react-flow__edge-textbg': { stroke: 'none' },
      '@media print': { breakInside: 'avoid', '& .react-flow__controls, & .react-flow__attribution': { display: 'none' } } }}>
      <ReactFlow nodes={nodes} edges={edges} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} nodeTypes={NODE_TYPES} edgeTypes={EDGE_TYPES} nodesDraggable={false}
        onNodeClick={(_, n) => onSelect(n.id)} onPaneClick={() => onSelect(null)}
        fitView fitViewOptions={fitAll ? { padding: 0.05, minZoom: 0.05, maxZoom: 1 } : { padding: 0.15, minZoom: 0.55 }} minZoom={0.05} maxZoom={1.8} nodesConnectable={false} edgesFocusable={false} panOnDrag zoomOnPinch zoomOnScroll={false} preventScrolling={false}>
        <Background gap={18} size={1} color="#e5e7eb" />
        <Controls showInteractive={false} position="bottom-right" />
      </ReactFlow>
    </Box>
  );
}

// 節點詳細資訊
function NodeDetail({ graph, nodeId, pagesById, chips, features }) {
  const n = graph.nodes.find((x) => x.id === nodeId);
  if (!n) return null;
  const label = (id) => graph.nodes.find((x) => x.id === id)?.label || id;
  const out = graph.edges.filter((e) => e.source === n.id); const inc = graph.edges.filter((e) => e.target === n.id);
  const page = n.pageId ? pagesById[n.pageId] : null;
  const kindText = { back: '返回', branch: '分支', alt: '替代操作', error: '異常處理' };
  const edgeText = (e, other) => `${kindText[e.kind] || ''}${e.label ? `「${e.label}」` : ''}${kindText[e.kind] || e.label ? ' → ' : ''}${other}`;
  const feature = n.feature && features?.get(n.feature);
  const evidence = n.evidence?.length ? n.evidence : null;
  return (
    <Stack gap={1}>
      <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap"><Chip size="small" label={TYPE_LABEL[n.type] || '步驟'} sx={{ height: 20, fontSize: 11 }} />
        {n.source === 'ai' && <Chip size="small" label="AI 規劃建議" sx={{ height: 20, fontSize: 11, color: '#6d28d9', bgcolor: '#ede9fe' }} />}
        {n.source === 'observed' && <Chip size="small" label="競品觀察" sx={{ height: 20, fontSize: 11, color: '#047857', bgcolor: '#ecfdf5' }} />}</Stack>
      <Typography fontSize={15} fontWeight={700}>{n.label}</Typography>
      {cleanSourceNote(n.detail) && <Typography fontSize={13} color="text.secondary" lineHeight={1.7}>{cleanSourceNote(n.detail)}</Typography>}
      {n.friction && <Alert severity="warning" icon={<WarningAmberRounded fontSize="small" />} sx={{ py: 0, fontSize: 12.5 }}>卡關點：{cleanSourceNote(n.friction)}</Alert>}
      {feature && <Typography fontSize={12.5} color="text.secondary">對應功能：{feature.name}</Typography>}
      {evidence && (
        <Box>
          <Typography fontSize={12} fontWeight={700} color="text.secondary" mb={0.5}>參考畫面{n.sites?.length ? `（${n.sites.join('、')}）` : ''}</Typography>
          {chips(evidence)}
        </Box>
      )}
      {!evidence && page && (
        <Box>
          <Typography fontSize={12} fontWeight={700} color="text.secondary" mb={0.25}>對應頁面</Typography>
          <Typography fontSize={12.5} mb={0.5}>{page.title || page.path}</Typography>{chips([{ pageId: n.pageId }])}
        </Box>
      )}
      {(inc.length > 0 || out.length > 0) && (
        <Box>
          <Typography fontSize={12} fontWeight={700} color="text.secondary" mb={0.25}>連接</Typography>
          {inc.map((e) => <Typography key={`i${e.id}`} fontSize={12.5} color="text.secondary">來自：{label(e.source)}{e.label ? `（${e.label}）` : ''}</Typography>)}
          {out.map((e) => <Typography key={`o${e.id}`} fontSize={12.5}>下一步：{edgeText(e, label(e.target))}</Typography>)}
        </Box>
      )}
    </Stack>
  );
}

/**
 * 單一流程的流程圖
 * flow：{ name, nodes, edges, frictions } 或舊格式 { name, steps, stepPages }
 */
// 報告：依流程圖的長寬比選擇排列方向（在約 A4 橫式可用範圍 1000×620 內縮放比例較大的方向），列印時不被裁切也較易閱讀
function bestDir(graph) {
  const zoomOf = (d) => {
    const { pos } = layout(graph, d);
    let w = 0; let h = 0;
    for (const n of graph.nodes) { const p = pos.get(n.id); const [nw, nh] = SIZE[n.type] || SIZE.step; w = Math.max(w, p.x + nw); h = Math.max(h, p.y + nh); }
    return Math.min(1000 / (w + 60), 620 / (h + 60));
  };
  return zoomOf('TB') > zoomOf('LR') ? 'TB' : 'LR';
}

export default function FlowDiagram({ flow, pagesById, chips, features, title = true }) {
  const { isMobile } = useDevice();
  const doc = useDoc();
  const graph = useMemo(() => toGraph(flow), [flow]);
  const [dir, setDir] = useState(() => (doc ? bestDir(graph) : isMobile ? 'TB' : 'LR'));
  const [selected, setSelected] = useState(null);
  const depth = graph.nodes.length;
  // 報告：固定高度（約 A4 橫式一頁內），列印時整張圖縮放到畫布內
  // 手機縱向（設計稿 M40）：畫布加高並整張圖放入畫布，從開始到結束一次看完（仍可縮放、拖曳）
  const mobileFull = isMobile && !doc && dir === 'TB';
  const height = doc ? { xs: 420, sm: 620 } : dir === 'LR' ? { xs: 320, md: 340 } : mobileFull ? { xs: Math.min(960, 120 + depth * 76) } : { xs: Math.min(620, 120 + depth * 70), md: Math.min(660, 140 + depth * 76) };
  return (
    <Box>
      {/* 手機（設計稿 M40）：固定縱向、不顯示橫向／縱向切換 */}
      {(title || !isMobile || doc) && <Stack direction="row" alignItems="center" gap={1} mb={1} flexWrap="wrap">
        <Typography fontWeight={700} fontSize={14} flex={1}>{title ? flow.name : ''}</Typography>
        {(!isMobile || doc) && <ToggleButtonGroup className="ca-flow-dir" sx={{ '@media print': { display: 'none' } }} size="small" exclusive value={dir} onChange={(_, v) => v && setDir(v)} aria-label={`${flow.name}排列方向`}>
          <ToggleButton value="LR" sx={{ px: 1.25, py: 0.25, fontSize: 12 }}>橫向</ToggleButton>
          <ToggleButton value="TB" sx={{ px: 1.25, py: 0.25, fontSize: 12 }}>縱向</ToggleButton>
        </ToggleButtonGroup>}
      </Stack>}
      <Stack gap={1.25}>
        <ReactFlowProvider>
          <Box role="figure" aria-label={`${flow.name}流程圖：${graph.nodes.map((n) => n.label).join('、')}`}>
            <Canvas graph={graph} dir={dir} pagesById={pagesById} selected={selected} onSelect={setSelected} height={height} fitAll={!!doc || mobileFull} />
          </Box>
        </ReactFlowProvider>
        {/* 節點詳細：選取節點後才顯示，沒有資訊時不顯示空白區塊 */}
        {selected && graph.nodes.some((n) => n.id === selected) && (
          <Box data-testid="ca-flow-detail" sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, p: 1.5, bgcolor: 'background.paper' }}>
            <NodeDetail graph={graph} nodeId={selected} pagesById={pagesById} chips={chips} features={features} />
          </Box>
        )}
      </Stack>
    </Box>
  );
}
