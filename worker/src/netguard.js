// 網路防護：只允許連到公開網際網路（避免輸入的網址被用來存取 Cloud Run 內部位址，例如 metadata server）
// - 擷取前與瀏覽器每個請求都會檢查：主機名稱解析後的所有 IP 都必須是公開位址
// - 測試時可設定 ALLOW_PRIVATE_HOSTS=1（只用於本機測試網站）
import dns from 'node:dns/promises';
import net from 'node:net';

const BLOCKED_NAMES = /^(localhost|metadata|metadata\.google\.internal|.*\.internal|.*\.local)$/i;

export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127) || a >= 224 || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
  }
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x.startsWith('::ffff:')) return isPrivateIp(x.slice(7));
    return x === '::' || x === '::1' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe8') || x.startsWith('fe9') || x.startsWith('fea') || x.startsWith('feb') || x.startsWith('ff');
  }
  return true;
}

export function createNetGuard({ allowPrivate = process.env.ALLOW_PRIVATE_HOSTS === '1' } = {}) {
  const cache = new Map(); // host → Promise<boolean>
  const check = (host) => {
    if (allowPrivate) return Promise.resolve(true);
    const h = host.replace(/^\[|\]$/g, '');
    if (BLOCKED_NAMES.test(h)) return Promise.resolve(false);
    if (net.isIP(h)) return Promise.resolve(!isPrivateIp(h));
    if (!cache.has(h)) {
      cache.set(h, dns.lookup(h, { all: true, verbatim: true })
        .then((list) => list.length > 0 && list.every((r) => !isPrivateIp(r.address)))
        .catch(() => false));
    }
    return cache.get(h);
  };
  return {
    async allowedUrl(url) {
      let u; try { u = new URL(url); } catch { return false; }
      if (!['http:', 'https:'].includes(u.protocol)) return false;
      return check(u.hostname);
    },
    // 套用到 Playwright context：擋下所有連到非公開位址的請求（含 iframe、XHR、重新導向）
    async attach(context) {
      await context.route('**/*', async (route) => {
        const url = route.request().url();
        if (url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
        if (await this.allowedUrl(url)) return route.continue();
        return route.abort('blockedbyclient');
      });
    },
  };
}
