import { describe, expect, it } from 'vitest';
import {
  collectGridNftDefIds,
  gridNftAuroraColors,
  gridNftCompactPrice,
  gridNftDefPrefix,
  gridNftLabelLayout,
  gridNftPairLayout,
  gridNftRangeT,
  gridNftSpreadLabel,
  gridNftVisualCells,
  renderGridNftSvg,
  type GridNftArt,
} from '../apps/manage/src/lib/grid-nft';

const baseArt = (partial: Partial<GridNftArt> = {}): GridNftArt => ({
  seq: 1,
  shortId: 'a1b2c3',
  pair: 'BTS/CNY',
  minPrice: '0.0312',
  maxPrice: '0.0468',
  gridCount: 8,
  spreadBps: 50,
  inRange: true,
  accountName: 'clone',
  currentPrice: '0.039',
  assetAId: '1.3.0',
  assetBId: '1.3.113',
  instanceId: 'card-a',
  ...partial,
});

describe('grid NFT collectible card', () => {
  it('renders a deterministic 290×500 black-titanium vault card from the same inputs', () => {
    const a = renderGridNftSvg(baseArt());
    const b = renderGridNftSvg(baseArt());
    expect(a).toBe(b);
    expect(a).toContain('viewBox="0 0 290 500"');
    expect(a).toContain('BTS / CNY');
    expect(a).toContain('V3 GRID');
    expect(a).toContain('区间内');
    expect(a).toContain('clone #1');
    expect(a).toContain('MIN');
    expect(a).toContain('MAX');
    expect(a).toContain('CUBWALLET · BITSHARES V3 · 1.3.0 / 1.3.113');
    expect(a).not.toContain('textPath');
    expect(a).not.toContain('ID: clone #1');
    expect(gridNftSpreadLabel(50, 12)).toBe('0.5% · 12 格');
    expect(gridNftSpreadLabel(35, 8)).toBe('0.35% · 8 格');
    expect(gridNftVisualCells(4)).toBe(6);
    expect(gridNftVisualCells(20)).toBe(16);
  });

  it('gives different pairs distinct aurora palettes', () => {
    const pairs = ['BTS/CNY', 'BTS/USD', 'HONEST.USD/BTS', 'GDEX.ETH/BTS', 'XBTSX.BTC/BTS'];
    const palettes = pairs.map((pair) => gridNftAuroraColors(pair));
    const keys = palettes.map((p) => `${p.a}|${p.b}|${p.glowA}|${p.glowB}`);
    expect(new Set(keys).size).toBe(pairs.length);
    const svgs = pairs.map((pair, i) => renderGridNftSvg(baseArt({ pair, instanceId: `pair-${i}` })));
    for (let i = 0; i < svgs.length; i++) {
      expect(svgs[i]).toContain(gridNftPairLayout(pairs[i]!).text.replace('…', ''));
      expect(svgs[i]).toContain(palettes[i]!.a);
    }
  });

  it('keeps short and long symbols plus extreme prices inside the card', () => {
    expect(gridNftPairLayout('A/B').fontSize).toBe(22);
    expect(gridNftPairLayout('A/B').text).toBe('A / B');
    const longPair = gridNftPairLayout('HONEST.USD/XBTSX.BTC');
    expect(longPair.fontSize).toBeLessThan(22);
    expect(gridNftPairLayout('HONEST.USD/BTS').fontSize).toBeLessThan(22);
    expect(longPair.text.length).toBeLessThanOrEqual('HONEST.USD / XBTSX.BTC'.length);
    expect(gridNftCompactPrice('0.00000012')).toBe('0.00000012');
    expect(gridNftCompactPrice('2100000')).toBe('2100000');
    expect(gridNftCompactPrice('0.031200')).toBe('0.0312');
    const longName = gridNftLabelLayout('abcdefghijklmnopqrstuvwxyz0123456789abcdefghijk', 12);
    expect(longName.text.endsWith('#12')).toBe(true);
    const svg = renderGridNftSvg(baseArt({
      pair: 'HONEST.USD/XBTSX.BTC',
      minPrice: '0.00000012',
      maxPrice: '2100000',
      accountName: 'abcdefghijklmnopqrstuvwxyz0123456789abcdefghijk',
      seq: 12,
      instanceId: 'extremes',
    }));
    expect(svg).toContain('0.00000012');
    expect(svg).toContain('2100000');
    expect(svg).toContain('#12');
    expect(svg).toContain(`font-size="${longPair.fontSize}"`);
    expect(renderGridNftSvg(baseArt({ pair: 'HONEST.USD/BTS', instanceId: 'honest' }))).toContain('HONEST.USD / BTS');
  });

  it('assigns unique SVG def ids to every card instance', () => {
    const first = renderGridNftSvg(baseArt({ instanceId: 'list-1' }));
    const second = renderGridNftSvg(baseArt({ instanceId: 'list-2', seq: 2, shortId: 'a1b2c3' }));
    const idsA = collectGridNftDefIds(first);
    const idsB = collectGridNftDefIds(second);
    expect(idsA.length).toBeGreaterThan(6);
    expect(new Set(idsA).size).toBe(idsA.length);
    expect(new Set(idsB).size).toBe(idsB.length);
    expect(idsA.filter((id) => idsB.includes(id))).toEqual([]);
    expect(gridNftDefPrefix({ instanceId: 'list-1', shortId: 'a1b2c3', seq: 1, pair: 'BTS/CNY' }))
      .not.toBe(gridNftDefPrefix({ instanceId: 'list-2', shortId: 'a1b2c3', seq: 1, pair: 'BTS/CNY' }));
    expect(first).toContain('clipPath');
    expect(first).toContain('linearGradient');
    expect(first).toContain('radialGradient');
    expect(first).toContain('<filter');
    expect(first).toContain('clipPath');
  });

  it('places the laser core from the live price inside the range', () => {
    expect(gridNftRangeT('0.03', '0.05', '0.04', true)).toBeCloseTo(0.5, 5);
    expect(gridNftRangeT('0.03', '0.05', '0.02', false)).toBe(0);
    expect(gridNftRangeT('0.03', '0.05', '0.08', false)).toBe(1);
    const inn = renderGridNftSvg(baseArt({ inRange: true, currentPrice: '0.039' }));
    const out = renderGridNftSvg(baseArt({ inRange: false, currentPrice: '0.02', instanceId: 'out' }));
    expect(inn).toContain('#f7fbff');
    expect(inn).toContain('区间内');
    expect(out).toContain('#f0c27a');
    expect(out).toContain('超区间');
    expect(inn).not.toContain('textPath');
  });
});
