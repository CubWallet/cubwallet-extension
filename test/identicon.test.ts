import { describe, expect, it } from 'vitest';
import { identiconCells, identiconColor, identiconHash } from '../src/lib/identicon';

/** Same algorithm as xiao93/bitsharescan Identicon (src/pages/Account.tsx). */
function scanHash(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  return hash;
}

describe('BitSharesScan identicon', () => {
  it('hash / color / 5×5 cells match the explorer for starfish and committee-account', () => {
    for (const name of ['starfish', 'committee-account']) {
      const hash = scanHash(name);
      expect(identiconHash(name)).toBe(hash);
      expect(identiconColor(name)).toBe(`hsl(${hash % 360} 58% 42%)`);
      const cells = identiconCells(name);
      expect(cells).toHaveLength(25);
      expect(cells).toEqual(Array.from({ length: 25 }, (_, index) => ((hash >> (index % 24)) ^ index) % 3 !== 0));
      expect(cells.some(Boolean)).toBe(true);
      expect(cells.some((c) => !c)).toBe(true);
    }
  });

  it('is determined only by the account name (case-sensitive)', () => {
    expect(identiconHash('starfish')).not.toBe(identiconHash('Starfish'));
    expect(identiconCells('starfish')).not.toEqual(identiconCells('committee-account'));
  });
});
