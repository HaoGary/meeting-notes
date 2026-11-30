// 設計器左側：欄位工具箱（新欄位類型）與屬性庫（重複使用既有屬性）。可拖拉到畫布，或點一下加到目前位置
import { useMemo, useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { Box, InputAdornment, Stack, Tab, Tabs, TextField, Tooltip, Typography } from '@mui/material';
import Search from '@mui/icons-material/Search';
import CheckCircle from '@mui/icons-material/CheckCircle';
import { FIELD_TYPES, FIELD_TYPE } from '../fieldTypes';

function TypeTile({ t, onAdd }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `new:${t.type}`, data: { source: 'new', type: t.type, label: t.label } });
  const Icon = t.icon;
  return (
    <Box ref={setNodeRef} {...attributes} {...listeners} role="button" aria-label={`新增欄位：${t.label}`} aria-roledescription="可拖拉的欄位類型"
      onClick={() => onAdd({ source: 'new', type: t.type })} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onAdd({ source: 'new', type: t.type }); } }}
      sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.25, height: 40, border: 1, borderColor: 'divider', borderRadius: 1.5, bgcolor: 'background.paper', cursor: 'grab', userSelect: 'none', touchAction: 'none',
        opacity: isDragging ? 0.4 : 1, '&:hover': { borderColor: 'primary.main', color: 'primary.main', bgcolor: '#f5f7ff' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 1 } }}>
      <Icon sx={{ fontSize: 18, color: 'inherit', opacity: 0.85 }} />
      <Typography fontSize={13} noWrap>{t.label}</Typography>
    </Box>
  );
}

function AttrRow({ a, used, onAdd }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `attr:${a.id}`, data: { source: 'attr', attrId: a.id, label: a.name }, disabled: used });
  const Icon = FIELD_TYPE[a.type].icon;
  return (
    <Tooltip title={used ? '已在表單中（同一張表單每個屬性只能出現一次）' : ''} placement="right">
      <Box ref={setNodeRef} {...attributes} {...listeners} role="button" aria-disabled={used || undefined} aria-label={`加入屬性：${a.name}`}
        onClick={() => !used && onAdd({ source: 'attr', attrId: a.id })} onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !used) { e.preventDefault(); onAdd({ source: 'attr', attrId: a.id }); } }}
        sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.25, py: 0.75, borderRadius: 1.5, cursor: used ? 'default' : 'grab', userSelect: 'none', touchAction: 'none', opacity: isDragging ? 0.4 : 1,
          color: used ? 'text.disabled' : 'text.primary', '&:hover': used ? {} : { bgcolor: '#f5f7ff' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
        <Icon sx={{ fontSize: 17, color: used ? 'text.disabled' : 'text.secondary' }} />
        <Box flex={1} minWidth={0}>
          <Typography fontSize={13.5} noWrap>{a.name}</Typography>
          <Typography fontSize={11.5} color="text.disabled" noWrap sx={{ fontFamily: 'ui-monospace, monospace' }}>{a.code}</Typography>
        </Box>
        {used && <CheckCircle sx={{ fontSize: 16, color: 'success.main' }} />}
      </Box>
    </Tooltip>
  );
}

export default function Toolbox({ attributes, usedIds, onAdd }) {
  const [tab, setTab] = useState('types');
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return attributes.filter((a) => a.status === 'active' && (!k || a.name.toLowerCase().includes(k) || a.code.includes(k)))
      .sort((a, b) => Number(usedIds.has(a.id)) - Number(usedIds.has(b.id)) || a.name.localeCompare(b.name, 'zh-Hant'));
  }, [attributes, q, usedIds]);
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="fullWidth" sx={{ borderBottom: 1, borderColor: 'divider', minHeight: 44, '& .MuiTab-root': { minHeight: 44, fontSize: 13.5 } }}>
        <Tab value="types" label="欄位類型" />
        <Tab value="library" label={`屬性庫（${attributes.filter((a) => a.status === 'active').length}）`} />
      </Tabs>
      {tab === 'types' ? (
        <Box sx={{ p: 1.5, overflow: 'auto' }}>
          <Typography fontSize={12} color="text.disabled" mb={1.25}>拖拉到畫布，或點一下加到目前選取的位置。新欄位會同時建立一個屬性。</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
            {FIELD_TYPES.map((t) => <TypeTile key={t.type} t={t} onAdd={onAdd} />)}
          </Box>
        </Box>
      ) : (
        <Stack sx={{ minHeight: 0, flex: 1 }}>
          <Box sx={{ p: 1.5, pb: 1 }}>
            <TextField fullWidth size="small" placeholder="搜尋屬性" value={q} onChange={(e) => setQ(e.target.value)}
              slotProps={{ input: { startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }, htmlInput: { 'aria-label': '搜尋屬性庫' } }} />
          </Box>
          <Box sx={{ flex: 1, overflow: 'auto', px: 0.75, pb: 1.5 }}>
            {list.map((a) => <AttrRow key={a.id} a={a} used={usedIds.has(a.id)} onAdd={onAdd} />)}
            {!list.length && <Typography fontSize={13} color="text.disabled" sx={{ p: 2, textAlign: 'center' }}>沒有符合的屬性</Typography>}
          </Box>
        </Stack>
      )}
    </Box>
  );
}
