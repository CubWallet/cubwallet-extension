/** 内置 DApp 浏览器的地址规范化与来源校验。来源规则与扩展后台 `allowedOrigin` 保持一致。 */

export const DAPP_SHORTCUTS: { title: string; titleEn: string; url: string }[] = [
  { title: 'BitShares 工具', titleEn: 'BitShares Tools', url: 'https://bitshares-tool.deed.page/' },
  { title: 'P2P', titleEn: 'P2P', url: 'https://p2p.bitface.date/' },
  { title: '区块浏览', titleEn: 'Explorer', url: 'https://bitsharescan.deed.page/' },
];

const BLOCKED_SCHEMES = /^(javascript|file|data|blob|about|intent|content):/i;

/** 与扩展后台相同：https 源，或本机 http://localhost / http://127.0.0.1。 */
export function allowedDappOrigin(origin: string | undefined | null): origin is string {
  if (!origin) return false;
  return /^https:\/\/[^/]+$/.test(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

export function originOfUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

/**
 * 把用户输入收成可打开的 http(s) 地址。
 * 无协议时默认补 https://；拒绝 javascript: 等危险协议。
 */
export function normalizeDappUrl(input: string): string | null {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  if (BLOCKED_SCHEMES.test(raw)) return null;
  let candidate = raw;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) candidate = `https://${candidate}`;
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.protocol === 'http:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') return null;
    if (!u.hostname) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function isAllowedDappUrl(url: string): boolean {
  const origin = originOfUrl(url);
  return allowedDappOrigin(origin);
}
