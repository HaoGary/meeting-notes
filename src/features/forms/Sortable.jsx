// 可拖拉排序的直向清單（@dnd-kit）：滑鼠、觸控、鍵盤（Tab 到把手後按空白鍵、方向鍵移動）都能操作
import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Box, IconButton } from '@mui/material';
import DragIndicator from '@mui/icons-material/DragIndicator';

export function useDndSensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

function Row({ id, render, disabled }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  const handle = (label = '拖拉排序') => (
    <IconButton ref={setActivatorNodeRef} size="small" aria-label={label} disabled={disabled} {...attributes} {...listeners}
      sx={{ cursor: disabled ? 'default' : 'grab', touchAction: 'none', color: 'text.disabled', '&:active': { cursor: 'grabbing' } }}>
      <DragIndicator fontSize="small" />
    </IconButton>
  );
  return (
    <Box ref={setNodeRef} sx={{ transform: CSS.Transform.toString(transform), transition, position: 'relative', zIndex: isDragging ? 2 : 'auto', opacity: isDragging ? 0.85 : 1, ...(isDragging ? { boxShadow: 3, borderRadius: 1, bgcolor: 'background.paper' } : {}) }}>
      {render(handle, isDragging)}
    </Box>
  );
}

// items: [{ id, ... }]；renderItem(item, handle, isDragging)；onReorder(newItems)
export default function SortableList({ items, onReorder, renderItem, disabled }) {
  const sensors = useDndSensors();
  const onDragEnd = ({ active, over }) => {
    if (!over || active.id === over.id) return;
    const from = items.findIndex((x) => x.id === active.id); const to = items.findIndex((x) => x.id === over.id);
    onReorder(arrayMove(items, from, to));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={items.map((x) => x.id)} strategy={verticalListSortingStrategy}>
        {items.map((it) => <Row key={it.id} id={it.id} disabled={disabled} render={(handle, dragging) => renderItem(it, handle, dragging)} />)}
      </SortableContext>
    </DndContext>
  );
}
