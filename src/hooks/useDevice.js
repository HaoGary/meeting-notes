// 目前裝置類型：mobile（≤767）、tablet（768–1199）、desktop（≥1200）
// 列印期間不切換裝置版面（見 useStableMediaQuery）
import { useStableMediaQuery } from './useStableMediaQuery';

export function useDevice() {
  const isMobile = useStableMediaQuery((t) => t.breakpoints.down('sm'));
  const isDesktop = useStableMediaQuery((t) => t.breakpoints.up('lg'));
  return { isMobile, isTablet: !isMobile && !isDesktop, isDesktop };
}
