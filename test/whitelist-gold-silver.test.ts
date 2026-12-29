import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lookalikeOf, pngProblem, validateWhitelist } from '../src/lib/whitelist';
import { assetIconPath } from '../src/lib/asset-icons';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('GOLD and SILVER official smartcoins on the whitelist', () => {
  const { file, problems } = validateWhitelist(JSON.parse(read('assets/whitelist.json')), { strict: true });
  const bySym = Object.fromEntries(file.assets.map((e) => [e.symbol, e]));

  it('validates and includes official bitGOLD / bitSILVER (committee-account)', () => {
    expect(problems).toEqual([]);
    expect(bySym.GOLD).toMatchObject({
      network: 'mainnet',
      id: '1.3.106',
      symbol: 'GOLD',
      issuer: 'committee-account',
      logo: 'logos/gold.png',
      rank: 16,
    });
    expect(bySym.GOLD.tags).toEqual(expect.arrayContaining(['smartcoin', 'gold']));
    expect(bySym.SILVER).toMatchObject({
      network: 'mainnet',
      id: '1.3.105',
      symbol: 'SILVER',
      issuer: 'committee-account',
      logo: 'logos/silver.png',
      rank: 17,
    });
    expect(bySym.SILVER.tags).toEqual(expect.arrayContaining(['smartcoin', 'silver']));
    expect(bySym.EUR).toMatchObject({ id: '1.3.120', issuer: 'committee-account', logo: 'logos/eur.png' });
    expect(existsSync(join(root, 'assets/logos/gold.png'))).toBe(true);
    expect(existsSync(join(root, 'assets/logos/silver.png'))).toBe(true);
    expect(pngProblem(new Uint8Array(readFileSync(join(root, 'assets/logos/gold.png'))))).toBeNull();
    expect(pngProblem(new Uint8Array(readFileSync(join(root, 'assets/logos/silver.png'))))).toBeNull();
    expect(assetIconPath('GOLD', '1.3.106')).toBe('asset-icons/gold.png');
    expect(assetIconPath('SILVER', '1.3.105')).toBe('asset-icons/silver.png');
  });

  it('flags lookalike GOLD and SILVER symbols', () => {
    const verified = [
      { id: '1.3.106', symbol: 'GOLD' },
      { id: '1.3.105', symbol: 'SILVER' },
    ];
    expect(lookalikeOf('G0LD', verified)).toBe('GOLD');
    expect(lookalikeOf('GOLDD', verified)).toBe('GOLD');
    expect(lookalikeOf('S1LVER', verified)).toBe('SILVER');
    expect(lookalikeOf('SILVR', verified)).toBe('SILVER');
    expect(lookalikeOf('GOLD', verified, '1.3.106')).toBeNull();
    expect(lookalikeOf('SILVER', verified, '1.3.105')).toBeNull();
  });
});
