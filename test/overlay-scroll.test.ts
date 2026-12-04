import { describe, expect, it } from 'vitest';
import { thumbGeometry } from '../src/ui/overlay-scroll';

describe('overlay scrollbar geometry', () => {
  it('shows nothing when the page fits', () => {
    expect(thumbGeometry(0, 600, 600)).toBeNull();
    expect(thumbGeometry(0, 500, 600)).toBeNull();
  });
  it('sizes the thumb by the visible fraction, with a minimum', () => {
    expect(thumbGeometry(0, 1200, 600)).toEqual({ top: 0, height: 300 });
    expect(thumbGeometry(0, 60000, 600)?.height).toBe(28);
  });
  it('moves from the top to the bottom of the track', () => {
    expect(thumbGeometry(600, 1200, 600)).toEqual({ top: 300, height: 300 });
    expect(thumbGeometry(300, 1200, 600)).toEqual({ top: 150, height: 300 });
  });
  it('clamps overscroll', () => {
    expect(thumbGeometry(-40, 1200, 600)?.top).toBe(0);
    expect(thumbGeometry(9999, 1200, 600)?.top).toBe(300);
  });
});
