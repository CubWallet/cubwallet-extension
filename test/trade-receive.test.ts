import { describe, it, expect } from 'vitest';
import { renderSVG } from 'uqr';
import { receiveQrPayload } from '../apps/trade/src/lib/receive';

describe('trade receive: QR payload', () => {
  it('encodes the BitShares account name, which CubWallet send resolves', () => {
    expect(receiveQrPayload('abit')).toBe('abit');
    expect(receiveQrPayload('committee-account')).toBe('committee-account');
  });

  it('generates the QR SVG locally and does not call an external service', () => {
    const svg = renderSVG(receiveQrPayload('abit'), { border: 2 });
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain('</svg>');
    // The only URL in the SVG is the W3C namespace; no external QR endpoint.
    expect(svg.replace('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:\/\//i);
    expect(svg).not.toMatch(/qrserver|chart\.googleapis|api\.qr/i);
  });
});
