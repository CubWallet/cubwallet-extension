import { describe, expect, it } from 'vitest';
import { allowedDappOrigin, DAPP_SHORTCUTS, isAllowedDappUrl, normalizeDappUrl, originOfUrl } from '../apps/android/src/dapp-url';

describe('android dapp url', () => {
  it('normalizes host-only input to https', () => {
    expect(normalizeDappUrl('bitshares-tool.deed.page')).toBe('https://bitshares-tool.deed.page/');
    expect(normalizeDappUrl('  https://p2p.bitface.date/  ')).toBe('https://p2p.bitface.date/');
  });

  it('allows localhost http and rejects public http and dangerous schemes', () => {
    expect(normalizeDappUrl('http://localhost:8080/app')).toBe('http://localhost:8080/app');
    expect(normalizeDappUrl('http://127.0.0.1/')).toBe('http://127.0.0.1/');
    expect(normalizeDappUrl('http://example.com')).toBeNull();
    expect(normalizeDappUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeDappUrl('file:///sdcard/a.html')).toBeNull();
  });

  it('matches extension origin rules', () => {
    expect(allowedDappOrigin('https://bitsharescan.deed.page')).toBe(true);
    expect(allowedDappOrigin('https://bitsharescan.deed.page/path')).toBe(false);
    expect(allowedDappOrigin('http://localhost:5173')).toBe(true);
    expect(originOfUrl('https://p2p.bitface.date/foo')).toBe('https://p2p.bitface.date');
    expect(isAllowedDappUrl('https://bitshares-tool.deed.page/')).toBe(true);
  });

  it('ships the required shortcut entries', () => {
    expect(DAPP_SHORTCUTS.map((s) => s.url)).toEqual([
      'https://bitshares-tool.deed.page/',
      'https://p2p.bitface.date/',
      'https://bitsharescan.deed.page/',
    ]);
  });
});
