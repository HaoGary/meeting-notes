// 競品分析模組的共用標籤（語意色與字級見 tones.js；規範說明：docs「競品分析模組 UI 一致性盤點與統一規範」）
import { createElement, forwardRef, useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import { TONE, pair } from './tones.js';

const TONE_SURFACE = TONE.neutral.surface;
const TONE_BG = TONE.neutral.bg;

export { TONE, FS, pair } from './tones.js';

// 共用標籤：高 20、圓角 6、11.5／600；c = [文字色, 底色]，或 tone = 語意組名稱
// forwardRef：可直接放在 MUI Tooltip 裡（Tooltip 需要子元素的 ref）
export const Tag = forwardRef(function Tag({ c, tone = 'neutral', label, children, title, sx, ...rest }, ref) {
  const [fg, bg] = c || pair(tone);
  return createElement(Box, {
    ref, component: 'span', title, ...rest,
    sx: { display: 'inline-flex', alignItems: 'center', gap: 0.5, flex: 'none', height: 20, px: 0.75, borderRadius: '6px', fontSize: 11.5, fontWeight: 600, lineHeight: 1, whiteSpace: 'nowrap', color: fg, bgcolor: bg, ...sx },
  }, label ?? children);
});

// 可選取的清單列（事件清單、口碑主題、縣市清單等）：選取用主色淺底、未選取用中性淺底、滑過加深一階、鍵盤焦點外框
export const selectRowSx = (on, idle = TONE_SURFACE) => ({
  bgcolor: on ? 'primary.light' : idle,
  '&:hover': { bgcolor: on ? 'primary.light' : TONE_BG },
  '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' },
});

// 圖表／指標卡片（市場數據、威脅預警的內容卡）：外框 1px divider、圓角 12、內距 16（手機 12）、無陰影
// 有標題列的區塊請用 OverviewTab 的 Section
export const Card = forwardRef(function Card({ sx, children, ...rest }, ref) {
  return createElement(Paper, { ref, variant: 'outlined', ...rest, sx: { borderRadius: 1.5, p: { xs: 1.5, sm: 2 }, minWidth: 0, ...sx } }, children);
});

// 圖表寬度：以容器實際寬度當座標寬度（1 單位 = 1px），座標軸與圖例文字在各種寬度都維持 11.5px，不隨縮放變大變小
// 回傳 [ref, width]；第一次量到寬度之前用 fallback
export function useChartWidth(fallback) {
  const ref = useRef(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => { const x = Math.round(e.contentRect.width); if (x > 0) setW((o) => (Math.abs(o - x) > 1 ? x : o)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, Math.max(240, w)];
}
