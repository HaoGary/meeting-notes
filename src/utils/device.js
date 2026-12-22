// 由 User-Agent 產生易讀的裝置名稱（顯示於「登入裝置」）
export function deviceLabel(ua = typeof navigator !== 'undefined' ? navigator.userAgent : '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome'
    : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '瀏覽器';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '未知系統';
  return `${browser} · ${os}`;
}

// 分頁在背景（使用者看不到）：輪詢時跳過請求，回到前景的下一次輪詢就會更新
export const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
