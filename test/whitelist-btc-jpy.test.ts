import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateWhitelist } from '../src/lib/whitelist';
import { PATHS } from '../src/ui/icon-paths';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('BTC and JPY official smartcoins on the whitelist', () => {
  const { file, problems } = validateWhitelist(JSON.parse(read('assets/whitelist.json')), { strict: true });
  const bySym = Object.fromEntries(file.assets.map((e) => [e.symbol, e]));

  it('validates and includes official bitBTC / bitJPY (committee-account)', () => {
    expect(problems).toEqual([]);
    const btc = bySym.BTC;
    const jpy = bySym.JPY;
    expect(btc).toMatchObject({
      network: 'mainnet',
      id: '1.3.103',
      symbol: 'BTC',
      issuer: 'committee-account',
      logo: 'logos/btc.png',
      rank: 13,
    });
    expect(btc.tags).toEqual(expect.arrayContaining(['smartcoin', 'btc']));
    expect(jpy).toMatchObject({
      network: 'mainnet',
      id: '1.3.119',
      symbol: 'JPY',
      issuer: 'committee-account',
      logo: 'logos/jpy.png',
      rank: 14,
    });
    expect(jpy.tags).toEqual(expect.arrayContaining(['smartcoin', 'stablecoin']));
    expect(bySym.EVRAZ.rank).toBe(15);
    expect(bySym.GOLD.rank).toBe(16);
    expect(bySym.SILVER.rank).toBe(17);
    expect(existsSync(join(root, 'assets/logos/btc.png'))).toBe(true);
    expect(existsSync(join(root, 'assets/logos/jpy.png'))).toBe(true);
  });

  it('trade site reads the same bundled whitelist (no local copy)', () => {
    expect(read('apps/trade/src/lib/data.tsx')).toContain("import whitelist from '../../../../assets/whitelist.json'");
  });
});

describe('wallet verified badge matches the trade-site seal', () => {
  it('shares the verified path and VerifiedBadge component', () => {
    expect(PATHS.verified).toContain('M12 2l2.4 2.1');
    expect(PATHS.verified).toEqual(expect.stringContaining('M8.5 12l2.5 2.5 4.5-5'));
    const trade = read('apps/trade/src/components/ui.tsx');
    expect(trade).toContain("verified: 'M12 2l2.4 2.1");
    expect(read('src/ui/kit.tsx')).toContain('export function VerifiedBadge');
    expect(read('src/ui/kit.tsx')).toContain('name="verified"');
    const home = read('src/ui/home.tsx');
    expect(home).toContain('VerifiedBadge');
    expect(read('src/ui/send.tsx')).toContain('VerifiedBadge');
    expect(read('src/ui/asset-detail.tsx')).toContain('VerifiedBadge');
    expect(read('src/ui/swap.tsx')).toContain('VerifiedBadge');
    // do not change Header / lock files in this work
    expect(home).toContain('function Home(');
  });
});
