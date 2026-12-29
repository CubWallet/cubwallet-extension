import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { entryProblems, lookalikeOf, mergeWhitelist, pngProblem, validateWhitelist, type WhitelistEntry } from '../src/lib/whitelist';
import { displayPrice, formatOrderPrice, markupLimitPrice, marketMid } from '../src/lib/market-mid';
import { amountFromPrice } from '../src/lib/amount';
import { poolLiquidity } from '../src/lib/asset-rank';
import { simulateOperations, type Operation } from '../src/lib/simulate';
import { OPS_BY_NAME } from '../src/lib/ops';

const ROOT = path.resolve(__dirname, '..');
const bundled = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/whitelist.json'), 'utf8'));

const entry = (over: Partial<WhitelistEntry> = {}): WhitelistEntry => ({ network: 'mainnet', id: '1.3.5537', symbol: 'IOB.XRP', name: 'XRP (IOB gateway)', logo: 'logos/iob.xrp.png', rank: 3, ...over });

describe('whitelist file', () => {
  it('bundled whitelist is valid, starts with BTS and has unique ids', () => {
    const { file, problems } = validateWhitelist(bundled, { strict: true });
    expect(problems).toEqual([]);
    const main = file.assets.filter((e) => e.network === 'mainnet');
    expect(main[0]!.id).toBe('1.3.0');
    expect(new Set(main.map((e) => e.id)).size).toBe(main.length);
    expect(main).toHaveLength(17);
    expect(main.map((e) => e.symbol).at(-1)).toBe('SILVER');
    for (const e of file.assets) {
      expect(e.symbol.startsWith('XBTSX.') || e.symbol.startsWith('GDEX.')).toBe(false);
      expect(['xbtsx', 'xbtsx-wallet', 'xbtsx-eth', 'xbts-hive', 'xbts-etc', 'xbts-binance', 'gdex-team']).not.toContain(e.issuer);
      const bytes = new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets', e.logo)));
      expect(pngProblem(bytes), e.logo).toBeNull();
    }
  });
  it('rejects bad entries and duplicates', () => {
    expect(entryProblems(entry({ id: '1.2.5' }))).not.toEqual([]);
    expect(entryProblems(entry({ logo: 'logos/x.svg' }))).not.toEqual([]);
    expect(entryProblems(entry({ logo: '../secret.png' }))).not.toEqual([]);
    expect(entryProblems(entry({ website: 'javascript:alert(1)' }))).not.toEqual([]);
    expect(entryProblems(entry({ symbol: 'iob.xrp' }))).not.toEqual([]);
    const dup = { version: 1, assets: [entry(), entry({ symbol: 'OTHER' })] };
    expect(() => validateWhitelist(dup, { strict: true })).toThrow(/duplicate id/);
    const lenient = validateWhitelist(dup);
    expect(lenient.file.assets).toHaveLength(1);
    expect(() => validateWhitelist({ version: 2, assets: [] })).toThrow();
  });
  it('merges remote over bundled by asset id only', () => {
    const b = [entry({ id: '1.3.0', symbol: 'BTS', name: 'BitShares', logo: 'logos/bts.png', rank: 1 }), entry()];
    // a remote entry reusing the symbol with a different id is a separate asset, not an override
    const r = [entry({ name: 'XRP v2', rank: 3 }), entry({ id: '1.3.999', symbol: 'IOB.XRP', name: 'fake', rank: 2 })];
    const m = mergeWhitelist(b, r);
    expect(m.find((e) => e.id === '1.3.5537')!.name).toBe('XRP v2');
    expect(m.filter((e) => e.symbol === 'IOB.XRP')).toHaveLength(2);
    expect(m[0]!.id).toBe('1.3.0');
  });
  it('png checks: signature, square, size; svg never accepted', () => {
    const png = new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/logos/bts.png')));
    expect(pngProblem(png)).toBeNull();
    expect(pngProblem(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toMatch(/not a PNG/);
    expect(pngProblem(png, 100)).toMatch(/larger/);
    const wide = png.slice(); wide[19] = (wide[19]! + 1) & 0xff; // width ≠ height
    expect(pngProblem(wide)).toMatch(/square|≤/);
  });
});

describe('lookalikes', () => {
  const verified = [{ id: '1.3.5537', symbol: 'IOB.XRP' }, { id: '1.3.5649', symbol: 'HONEST.USD' }, { id: '1.3.113', symbol: 'CNY' }];
  it('flags imitations of verified assets', () => {
    expect(lookalikeOf('I0B.XRP', verified)).toBe('IOB.XRP');
    expect(lookalikeOf('IOBXRP', verified)).toBe('IOB.XRP');
    expect(lookalikeOf('XRP.IOB', verified)).toBe('IOB.XRP');
    expect(lookalikeOf('IOBB.XRP', verified)).toBe('IOB.XRP');
    expect(lookalikeOf('H0NEST.USD', verified)).toBe('HONEST.USD');
    expect(lookalikeOf('CNV', [{ id: '1.3.9', symbol: 'TWENTIX' }])).toBeNull();
    expect(lookalikeOf('TWENTIXX', [{ id: '1.3.9', symbol: 'TWENTIX' }])).toBe('TWENTIX');
    expect(lookalikeOf('G0LD', [{ id: '1.3.106', symbol: 'GOLD' }])).toBe('GOLD');
    expect(lookalikeOf('GOLDD', [{ id: '1.3.106', symbol: 'GOLD' }])).toBe('GOLD');
    expect(lookalikeOf('S1LVER', [{ id: '1.3.105', symbol: 'SILVER' }])).toBe('SILVER');
    expect(lookalikeOf('SILVR', [{ id: '1.3.105', symbol: 'SILVER' }])).toBe('SILVER');
  });
  it('does not flag the verified asset itself or unrelated names', () => {
    expect(lookalikeOf('IOB.XRP', verified, '1.3.5537')).toBeNull();
    expect(lookalikeOf('HONEST.MONEY', verified)).toBeNull();
    expect(lookalikeOf('CNYX', verified)).toBeNull();
    // XBTSX / GDEX are no longer verified, so they are not lookalike targets
    expect(lookalikeOf('XBTSX.BTC', verified)).toBeNull();
    expect(lookalikeOf('GDEX.BTC', verified)).toBeNull();
    // names under a verified gateway's own prefix can only be created by that gateway
    expect(lookalikeOf('IOB.XLM', verified)).toBeNull();
    expect(lookalikeOf('IOB.USDTT', verified)).toBeNull();
    expect(lookalikeOf('CNYCNY.BTC', verified)).toBeNull();
    expect(lookalikeOf('GOLD', [{ id: '1.3.106', symbol: 'GOLD' }], '1.3.106')).toBeNull();
    expect(lookalikeOf('SILVER', [{ id: '1.3.105', symbol: 'SILVER' }], '1.3.105')).toBeNull();
  });
});

describe('limit order mid price', () => {
  it('uses (bid + ask) / 2, then last price, then pool price', () => {
    expect(marketMid({ bid: '0.06', ask: '0.07', last: '0.08', pool: 0.05 })).toMatchObject({ mid: 0.065, source: 'book' });
    expect(marketMid({ bid: '0', ask: '0.07', last: '0.068', pool: 0.05 })).toMatchObject({ mid: 0.068, source: 'last' });
    expect(marketMid({ bid: null, ask: null, last: '0', pool: 0.05 })).toMatchObject({ mid: 0.05, source: 'pool' });
    expect(marketMid({})).toMatchObject({ mid: null, source: null });
  });
  it('formats the price for the input without collapsing small prices', () => {
    expect(formatOrderPrice(0.0681346, 4)).toBe('0.0681346'); // 4 decimals would keep only 3 significant digits → 6 sig
    expect(formatOrderPrice(15.73270261, 5)).toBe('15.7327');
    expect(formatOrderPrice(0.00001234567, 4)).toBe('0.0000123457');
    expect(formatOrderPrice(null, 4)).toBe('');
    expect(displayPrice(0.065)).toBe('0.065');
  });
  it('marks the limit price up from the market mid', () => {
    expect(markupLimitPrice(0.04, 1)).toBeCloseTo(0.0404, 10);
    expect(markupLimitPrice(0.04, 5)).toBeCloseTo(0.042, 10);
    expect(markupLimitPrice(0.04, 10)).toBeCloseTo(0.044, 10);
  });
  it('amountFromPrice accepts prices finer than the receive precision', () => {
    // sell 1000 BTS (precision 5) at 0.0000123457 X per BTS, X precision 4 → 0.0123 X
    expect(amountFromPrice(100_000_000n, 5, 4, '0.0000123457')).toBe(123n);
    expect(amountFromPrice(1_000_000n, 5, 4, '0.07')).toBe(7000n);
    expect(() => amountFromPrice(1n, 5, 4, '0')).toThrow();
  });
});

describe('pool liquidity ranking', () => {
  it('values assets in BTS through BTS pools and one hop', () => {
    const pools = [
      { id: '1.19.1', asset_a: '1.3.0', asset_b: '1.3.113', balance_a: '1000000000', balance_b: '700000', share_asset: '1.3.900' }, // 10k BTS / 70 CNY
      { id: '1.19.2', asset_a: '1.3.113', asset_b: '1.3.500', balance_a: '140000', balance_b: '200', share_asset: '1.3.901' }, // 14 CNY / 2 X
      { id: '1.19.3', asset_a: '1.3.900', asset_b: '1.3.0', balance_a: '5', balance_b: '5', share_asset: '1.3.902' }, // share asset pool: ignored
    ];
    const prec: Record<string, number> = { '1.3.0': 5, '1.3.113': 4, '1.3.500': 2 };
    const m = poolLiquidity(pools, (id) => prec[id]);
    expect(m.get('1.3.113')!.price_bts).toBeCloseTo(10000 / 70, 6);
    expect(m.get('1.3.500')!.tvl_bts).toBeCloseTo(14 * (10000 / 70), 3); // X side valued like 14 CNY
    expect(m.get('1.3.0')!.tvl_bts).toBeCloseTo(10000, 6);
    expect(m.has('1.3.900')).toBe(false);
  });
});

describe('proposal fee preview', () => {
  const op = (name: string, payload: Record<string, unknown>): Operation => [OPS_BY_NAME.get(name)!.id, payload];
  it('charges only the proposal_create fee now, not the inner operation fee', () => {
    const inner = op('transfer', { fee: { amount: '86869', asset_id: '1.3.0' }, from: '1.2.100', to: '1.2.200', amount: { amount: '100000', asset_id: '1.3.0' } });
    const s = simulateOperations([op('proposal_create', { fee: { amount: '976000', asset_id: '1.3.0' }, fee_paying_account: '1.2.100', proposed_ops: [{ op: inner }] })], {
      accountId: '1.2.100', accountName: 'alice', myAccountIds: ['1.2.100'], accountNames: { '1.2.100': 'alice', '1.2.200': 'bob' },
      assets: { '1.3.0': { symbol: 'BTS', precision: 5 } }, balances: { '1.3.0': 100_000_000n },
    });
    expect(s.fees).toHaveLength(1);
    expect(s.fees[0]!.amount).toBe(976000n);
  });
});
