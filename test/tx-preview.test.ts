import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OPS_BY_NAME } from '../src/lib/ops';
import type { Authority } from '../src/lib/authority';
import type { PreviewCtx } from '../src/lib/tx-preview';
import { buildTxPreview } from '../src/lib/tx-preview';
import type { Operation } from '../src/lib/simulate';
import { ChangePreview } from '../src/ui/change-preview';

const BTS = '1.3.0';
const CNY = '1.3.113';
const USD = '1.3.121';
const EUR = '1.3.120';
const HONEST = '1.3.6301';
const BTC = '1.3.4157';
const USDT = '1.3.5589';
const MINE = 'BTS6MRyAjQq8ud7hVNYcfnVPJqcVpscN5So8BhtHuGYqET5GDW5CV';
const OTHER = 'BTS8fjnhpyDZqrpQpmZQCHbNH7268o1xkAKLshBXcErzmvTwB9muZ';

function ctx(over: Partial<PreviewCtx> = {}): PreviewCtx {
  return {
    accountId: '1.2.100',
    accountName: 'alice',
    myAccountIds: ['1.2.100'],
    accountNames: { '1.2.100': 'alice', '1.2.200': 'bob', '1.2.300': 'carol', '1.2.5': 'proxy-to-self' },
    assets: {
      [BTS]: { symbol: 'BTS', precision: 5 },
      [CNY]: { symbol: 'CNY', precision: 4 },
      [USD]: { symbol: 'USD', precision: 4 },
    },
    balances: { [BTS]: 1_000_000n, [CNY]: 50_000n },
    balancesLoaded: true,
    walletPubs: [MINE],
    ...over,
  };
}

function op(name: string, payload: Record<string, unknown>): Operation {
  const def = OPS_BY_NAME.get(name);
  if (!def) throw new Error(`unknown op ${name}`);
  return [def.id, payload];
}

function auth(keys: [string, number][], threshold = 1, accounts: [string, number][] = []): Authority {
  return { weight_threshold: threshold, account_auths: accounts, key_auths: keys, address_auths: [] };
}

const fee = (amount: string, asset = BTS) => ({ amount, asset_id: asset });

describe('buildTxPreview balance changes', () => {
  it('merges a transfer and its fee into one decrease and names the recipient', () => {
    const p = buildTxPreview([
      op('transfer', {
        fee: fee('50000'), from: '1.2.100', to: '1.2.200',
        amount: { amount: '10000000', asset_id: BTS },
      }),
    ], ctx({ balances: { [BTS]: 20_000_000n } }));
    expect(p.immediate.map((l) => l.zh)).toEqual(['减少 100.5 BTS（转账 100 BTS，含手续费 0.5 BTS）']);
    expect(p.immediate[0]!.direction).toBe('out');
    expect(p.parties).toEqual([{ roleZh: '收款人', roleEn: 'recipient', name: 'bob' }]);
    expect(p.insufficient).toEqual([]);
    expect(p.unavailable).toBe(false);
  });

  it('freezes a limit-order sell and caps the receive as fill-dependent', () => {
    const p = buildTxPreview([
      op('limit_order_create', {
        fee: fee('1000'), seller: '1.2.100',
        amount_to_sell: { amount: '1000000', asset_id: BTS },
        min_to_receive: { amount: '6000', asset_id: CNY },
      }),
    ], ctx());
    expect(p.immediate.map((l) => l.zh)).toEqual([
      '减少 0.01 BTS（手续费）',
      '冻结 10 BTS（挂单卖出 10 BTS）',
      '按挂单价全部成交可得 0.6 CNY，视成交而定',
    ]);
    expect(p.immediate[1]!.direction).toBe('out');
    expect(p.immediate[1]!.kind).toBe('lock');
    expect(p.immediate[2]!.direction).toBe('in');
    expect(p.immediate[2]!.kind).toBe('fill');
    expect(p.immediate.map((l) => l.zh).join('\n')).not.toContain('最多增加');
    expect(p.immediate[1]!.zh).not.toContain('手续费');
  });

  it('treats a pool exchange and a credit borrow the same way: lock the spend, cap the proceeds', () => {
    const pool = buildTxPreview([
      op('liquidity_pool_exchange', {
        fee: fee('1227'), account: '1.2.100',
        amount_to_sell: { amount: '10000000', asset_id: BTS },
        min_to_receive: { amount: '63000', asset_id: CNY },
      }),
    ], ctx({ balances: { [BTS]: 50_000_000n } }));
    expect(pool.immediate.map((l) => l.zh)).toEqual([
      '减少 100.01227 BTS（兑换卖出 100 BTS，含手续费 0.01227 BTS）',
      '至少增加 6.3 CNY',
    ]);
    expect(pool.immediate[0]!.kind).toBe('exact');
    expect(pool.immediate.map((l) => l.zh).join('\n')).not.toContain('冻结');
    expect(pool.immediate.map((l) => l.zh).join('\n')).not.toContain('最多');

    const quoted = buildTxPreview([
      op('liquidity_pool_exchange', {
        fee: fee('100'), account: '1.2.100', pool: '1.19.7',
        amount_to_sell: { amount: '1000000', asset_id: BTS },
        min_to_receive: { amount: '62584', asset_id: CNY },
      }),
    ], ctx({
      balances: { [BTS]: 50_000_000n },
      poolQuotes: [{ poolId: '1.19.7', receiveAsset: CNY, expected: 62899n }],
    }));
    expect(quoted.immediate.find((l) => l.kind === 'floor')!.zh).toBe('至少增加 6.2899 CNY（按当前池价预计 6.2899 CNY）');
    expect(quoted.immediate.find((l) => l.kind === 'floor')!.en).toContain('at the current pool price');
    expect(quoted.immediate.find((l) => l.kind === 'floor')!.zh).not.toContain('约 6.2899');

    const credit = buildTxPreview([
      op('credit_offer_accept', {
        fee: fee('100'), borrower: '1.2.100', offer_id: '1.21.1',
        borrow_amount: { amount: '50000', asset_id: CNY },
        collateral: { amount: '200000', asset_id: BTS },
      }),
    ], ctx({ balances: { [BTS]: 5_000_000n } }));
    expect(credit.immediate.map((l) => l.zh)).toEqual([
      '减少 0.001 BTS（手续费）',
      '冻结 2 BTS（借贷抵押 2 BTS）',
      '增加 5 CNY（借入 5 CNY）',
    ]);
    expect(credit.immediate.map((l) => l.zh).join('\n')).not.toContain('最多');
    expect(credit.immediate.map((l) => l.zh).join('\n')).not.toContain('视成交而定');
  });

  it('keeps proposal operations out of the immediate balance', () => {
    const inner = op('transfer', {
      fee: fee('20000'), from: '1.2.100', to: '1.2.200',
      amount: { amount: '100000', asset_id: BTS },
    });
    const p = buildTxPreview([
      op('proposal_create', {
        fee: fee('100'), fee_paying_account: '1.2.100',
        proposed_ops: [{ op: inner }],
      }),
    ], ctx());
    expect(p.immediate.map((l) => l.zh)).toEqual(['减少 0.001 BTS（手续费）']);
    expect(p.later.map((l) => l.zh)).toEqual(['减少 1.2 BTS（转账 1 BTS，含手续费 0.2 BTS）']);
    expect(p.later[0]!.zh).not.toBe(p.immediate[0]!.zh);
    expect(p.parties.some((x) => x.name === 'bob')).toBe(true);
    expect(p.insufficient).toEqual([]);
  });

  it('merges several operations of the same asset and keeps a second asset separate', () => {
    const p = buildTxPreview([
      op('transfer', { fee: fee('10000'), from: '1.2.100', to: '1.2.200', amount: { amount: '100000', asset_id: BTS } }),
      op('transfer', { fee: fee('10000'), from: '1.2.100', to: '1.2.300', amount: { amount: '200000', asset_id: BTS } }),
      op('asset_issue', {
        fee: fee('1'), issuer: '1.2.200',
        asset_to_issue: { amount: '25000', asset_id: CNY },
        issue_to_account: '1.2.100',
      }),
    ], ctx({ balances: { [BTS]: 5_000_000n, [CNY]: 0n } }));
    expect(p.immediate.map((l) => l.zh)).toEqual([
      '减少 3.2 BTS（转账 3 BTS，含手续费 0.2 BTS）',
      '增加 2.5 CNY（发行 2.5 CNY）',
    ]);
    expect(p.parties).toEqual([
      { roleZh: '收款人', roleEn: 'recipient', name: 'bob' },
      { roleZh: '收款人', roleEn: 'recipient', name: 'carol' },
      { roleZh: '发行人', roleEn: 'issuer', name: 'bob' },
    ]);
  });

  it('names the null account as a burn lock on a transfer preview', () => {
    const p = buildTxPreview([
      op('transfer', { fee: fee('10000'), from: '1.2.100', to: '1.2.3', amount: { amount: '1000', asset_id: BTS } }),
    ], ctx());
    expect(p.parties).toEqual([{ roleZh: '收款人', roleEn: 'recipient', name: '空账户（销毁）' }]);
  });

  it('flags an insufficient balance without counting proposal-only spends', () => {
    const poor = buildTxPreview([
      op('transfer', {
        fee: fee('50000'), from: '1.2.100', to: '1.2.200',
        amount: { amount: '200000', asset_id: BTS },
      }),
    ], ctx({ balances: { [BTS]: 100_000n } }));
    expect(poor.insufficient).toHaveLength(1);
    expect(poor.insufficient[0]!.zh).toContain('余额不足，交易会失败');
    expect(poor.insufficient[0]!.zh).toContain('需要 2.5');
    expect(poor.insufficient[0]!.zh).toContain('当前 1');

    const laterOnly = buildTxPreview([
      op('proposal_create', {
        fee: fee('100'), fee_paying_account: '1.2.100',
        proposed_ops: [{ op: op('transfer', {
          fee: fee('1'), from: '1.2.100', to: '1.2.200',
          amount: { amount: '9000000', asset_id: BTS },
        }) }],
      }),
    ], ctx({ balances: { [BTS]: 100_000n } }));
    expect(laterOnly.insufficient).toEqual([]);
    expect(laterOnly.later[0]!.zh).toContain('减少 90');
  });

  it('does not flag a later hop that spends the previous pool minimum', () => {
    const hop = (pool: string, sellAsset: string, sell: string, recvAsset: string, min: string) => op('liquidity_pool_exchange', {
      fee: fee('1000'), account: '1.2.100', pool,
      amount_to_sell: { amount: sell, asset_id: sellAsset },
      min_to_receive: { amount: min, asset_id: recvAsset },
    });
    const funded = buildTxPreview([
      hop('1.19.1', BTS, '10000000', CNY, '50000'),
      hop('1.19.2', CNY, '50000', USD, '10000'),
    ], ctx({ balances: { [BTS]: 20_000_000n, [CNY]: 0n, [USD]: 0n } }));
    expect(funded.insufficient).toEqual([]);
    expect(funded.immediate.map((l) => l.zh).join('\n')).toContain('至少增加 5 CNY');
    expect(funded.immediate.map((l) => l.zh).join('\n')).toContain('兑换卖出 5 CNY');

    const viaCore = buildTxPreview([
      hop('1.19.3', CNY, '50000', BTS, '2000000'),
      hop('1.19.4', BTS, '2000000', USD, '10000'),
    ], ctx({ balances: { [BTS]: 5_000n, [CNY]: 50_000n, [USD]: 0n } }));
    expect(viaCore.insufficient).toEqual([]);
  });

  it('still flags a later hop that spends more than the previous minimum plus the starting balance', () => {
    const short = buildTxPreview([
      op('liquidity_pool_exchange', {
        fee: fee('1000'), account: '1.2.100', pool: '1.19.1',
        amount_to_sell: { amount: '10000000', asset_id: BTS },
        min_to_receive: { amount: '50000', asset_id: CNY },
      }),
      op('liquidity_pool_exchange', {
        fee: fee('1000'), account: '1.2.100', pool: '1.19.2',
        amount_to_sell: { amount: '60000', asset_id: CNY },
        min_to_receive: { amount: '10000', asset_id: USD },
      }),
    ], ctx({ balances: { [BTS]: 20_000_000n, [CNY]: 0n, [USD]: 0n } }));
    expect(short.insufficient).toHaveLength(1);
    expect(short.insufficient[0]!.zh).toContain('余额不足，交易会失败');
    expect(short.insufficient[0]!.zh).toContain('CNY');
    expect(short.insufficient[0]!.symbol).toBe('CNY');

    const firstHopShort = buildTxPreview([
      op('liquidity_pool_exchange', {
        fee: fee('1000'), account: '1.2.100', pool: '1.19.1',
        amount_to_sell: { amount: '10000000', asset_id: BTS },
        min_to_receive: { amount: '50000', asset_id: CNY },
      }),
      op('liquidity_pool_exchange', {
        fee: fee('1000'), account: '1.2.100', pool: '1.19.2',
        amount_to_sell: { amount: '50000', asset_id: CNY },
        min_to_receive: { amount: '10000', asset_id: USD },
      }),
    ], ctx({ balances: { [BTS]: 1_000_000n, [CNY]: 0n, [USD]: 0n } }));
    expect(firstHopShort.insufficient.some((row) => row.symbol === 'BTS' && row.zh.includes('余额不足，交易会失败'))).toBe(true);
    expect(firstHopShort.insufficient.some((row) => row.symbol === 'CNY')).toBe(false);
  });

  it('lets a later transfer spend a pool minimum, but not an unfilled limit-order receive', () => {
    const afterPool = buildTxPreview([
      op('liquidity_pool_exchange', {
        fee: fee('1000'), account: '1.2.100', pool: '1.19.1',
        amount_to_sell: { amount: '10000000', asset_id: BTS },
        min_to_receive: { amount: '50000', asset_id: CNY },
      }),
      op('transfer', {
        fee: fee('1000'), from: '1.2.100', to: '1.2.200',
        amount: { amount: '50000', asset_id: CNY },
      }),
    ], ctx({ balances: { [BTS]: 20_000_000n, [CNY]: 0n } }));
    expect(afterPool.insufficient).toEqual([]);

    const afterOrder = buildTxPreview([
      op('limit_order_create', {
        fee: fee('1000'), seller: '1.2.100',
        amount_to_sell: { amount: '10000000', asset_id: BTS },
        min_to_receive: { amount: '50000', asset_id: CNY },
      }),
      op('transfer', {
        fee: fee('1000'), from: '1.2.100', to: '1.2.200',
        amount: { amount: '50000', asset_id: CNY },
      }),
    ], ctx({ balances: { [BTS]: 20_000_000n, [CNY]: 0n } }));
    expect(afterOrder.insufficient).toHaveLength(1);
    expect(afterOrder.insufficient[0]!.zh).toContain('余额不足，交易会失败');
    expect(afterOrder.insufficient[0]!.symbol).toBe('CNY');
  });

  it('does not flag intermediate pool hops when the old server sets min_to_receive to 1', () => {
    const hop = (pool: string, sellAsset: string, sell: string, recvAsset: string, min: string) => op('liquidity_pool_exchange', {
      fee: fee('0'), account: '1.2.100', pool,
      amount_to_sell: { amount: sell, asset_id: sellAsset },
      min_to_receive: { amount: min, asset_id: recvAsset },
    });
    const p = buildTxPreview([
      hop('1.19.60', BTS, '699300000', CNY, '2472779'),
      hop('1.19.59', BTS, '99900000', EUR, '1'),
      hop('1.19.23', EUR, '1027', CNY, '352899'),
      hop('1.19.2', BTS, '199800000', CNY, '705016'),
      op('transfer', {
        fee: fee('0'), from: '1.2.100', to: '1.2.200',
        amount: { amount: '1000000', asset_id: BTS },
      }),
    ], ctx({
      assets: {
        [BTS]: { symbol: 'BTS', precision: 5 },
        [CNY]: { symbol: 'CNY', precision: 4 },
        [EUR]: { symbol: 'EUR', precision: 4 },
      },
      balances: { [BTS]: 2_000_000_000n, [CNY]: 0n, [EUR]: 0n },
      poolQuotes: [
        { poolId: '1.19.60', receiveAsset: CNY, expected: 2_485_206n, opIndex: 0 },
        { poolId: '1.19.59', receiveAsset: EUR, expected: 1027n, opIndex: 1 },
        { poolId: '1.19.23', receiveAsset: CNY, expected: 354_673n, opIndex: 2 },
        { poolId: '1.19.2', receiveAsset: CNY, expected: 708_559n, opIndex: 3 },
      ],
    }));
    expect(p.insufficient).toEqual([]);
    const eur = p.immediate.filter((l) => l.symbol === 'EUR').map((l) => l.zh).join('\n');
    expect(eur).toContain('至少增加 0.1027 EUR');
    expect(eur).toContain('兑换卖出 0.1027 EUR');
    expect(eur).not.toContain('0.0001 EUR');
  });

  it('credits a fill-or-kill hop so the next pool can sell the intermediate asset', () => {
    const p = buildTxPreview([
      op('limit_order_create', {
        fee: fee('0'), seller: '1.2.100', fill_or_kill: true,
        amount_to_sell: { amount: '10000000', asset_id: BTS },
        min_to_receive: { amount: '50000', asset_id: CNY },
      }),
      op('liquidity_pool_exchange', {
        fee: fee('0'), account: '1.2.100', pool: '1.19.2',
        amount_to_sell: { amount: '50000', asset_id: CNY },
        min_to_receive: { amount: '10000', asset_id: USD },
      }),
    ], ctx({ balances: { [BTS]: 20_000_000n, [CNY]: 0n, [USD]: 0n } }));
    expect(p.insufficient).toEqual([]);
    expect(p.immediate.map((l) => l.zh).join('\n')).toContain('至少增加 5 CNY');
  });

  it('credits an old-server fill-or-kill hop whose min_to_receive is the placeholder 1', () => {
    const p = buildTxPreview([
      op('limit_order_create', {
        fee: fee('0'), seller: '1.2.100', fill_or_kill: true,
        amount_to_sell: { amount: '99900000', asset_id: BTS },
        min_to_receive: { amount: '1', asset_id: HONEST },
      }),
      op('liquidity_pool_exchange', {
        fee: fee('0'), account: '1.2.100', pool: '1.19.443',
        amount_to_sell: { amount: '138750000000', asset_id: HONEST },
        min_to_receive: { amount: '9255929', asset_id: BTC },
      }),
    ], ctx({
      assets: {
        [BTS]: { symbol: 'BTS', precision: 5 },
        [HONEST]: { symbol: 'HONEST.MONEY', precision: 8 },
        [BTC]: { symbol: 'XBTSX.BTC', precision: 8 },
      },
      balances: { [BTS]: 200_000_000n, [HONEST]: 0n, [BTC]: 0n },
      poolQuotes: [{ poolId: '1.19.443', receiveAsset: BTC, expected: 9_255_929n, opIndex: 1 }],
    }));
    expect(p.insufficient).toEqual([]);
  });

  it('matches split legs of the same pool by operation index', () => {
    const p = buildTxPreview([
      op('liquidity_pool_exchange', {
        fee: fee('0'), account: '1.2.100', pool: '1.19.160',
        amount_to_sell: { amount: '1000', asset_id: BTC },
        min_to_receive: { amount: '1', asset_id: USDT },
      }),
      op('liquidity_pool_exchange', {
        fee: fee('0'), account: '1.2.100', pool: '1.19.9',
        amount_to_sell: { amount: '40000', asset_id: USDT },
        min_to_receive: { amount: '10000', asset_id: CNY },
      }),
      op('liquidity_pool_exchange', {
        fee: fee('0'), account: '1.2.100', pool: '1.19.160',
        amount_to_sell: { amount: '2000', asset_id: BTC },
        min_to_receive: { amount: '1', asset_id: USDT },
      }),
      op('liquidity_pool_exchange', {
        fee: fee('0'), account: '1.2.100', pool: '1.19.9',
        amount_to_sell: { amount: '80000', asset_id: USDT },
        min_to_receive: { amount: '10000', asset_id: CNY },
      }),
    ], ctx({
      assets: {
        [BTS]: { symbol: 'BTS', precision: 5 },
        [CNY]: { symbol: 'CNY', precision: 4 },
        [BTC]: { symbol: 'XBTSX.BTC', precision: 8 },
        [USDT]: { symbol: 'XBTSX.USDT', precision: 6 },
      },
      balances: { [BTS]: 1_000_000n, [BTC]: 3_000n, [USDT]: 0n, [CNY]: 0n },
      poolQuotes: [
        { poolId: '1.19.160', receiveAsset: USDT, expected: 40_000n, opIndex: 0 },
        { poolId: '1.19.9', receiveAsset: CNY, expected: 12_000n, opIndex: 1 },
        { poolId: '1.19.160', receiveAsset: USDT, expected: 80_000n, opIndex: 2 },
        { poolId: '1.19.9', receiveAsset: CNY, expected: 12_000n, opIndex: 3 },
      ],
    }));
    expect(p.insufficient).toEqual([]);

    const mismatched = buildTxPreview([
      op('liquidity_pool_exchange', {
        fee: fee('0'), account: '1.2.100', pool: '1.19.160',
        amount_to_sell: { amount: '1000', asset_id: BTC },
        min_to_receive: { amount: '1', asset_id: USDT },
      }),
      op('liquidity_pool_exchange', {
        fee: fee('0'), account: '1.2.100', pool: '1.19.9',
        amount_to_sell: { amount: '80000', asset_id: USDT },
        min_to_receive: { amount: '10000', asset_id: CNY },
      }),
    ], ctx({
      assets: {
        [BTS]: { symbol: 'BTS', precision: 5 },
        [CNY]: { symbol: 'CNY', precision: 4 },
        [BTC]: { symbol: 'XBTSX.BTC', precision: 8 },
        [USDT]: { symbol: 'XBTSX.USDT', precision: 6 },
      },
      balances: { [BTC]: 1_000n, [USDT]: 0n, [CNY]: 0n },
      poolQuotes: [
        { poolId: '1.19.160', receiveAsset: USDT, expected: 40_000n },
      ],
    }));
    expect(mismatched.insufficient.some((row) => row.symbol === 'XBTSX.USDT')).toBe(true);
  });

  it('still flags a payment asset that cannot cover the swap and the trailing service fee', () => {
    const p = buildTxPreview([
      op('liquidity_pool_exchange', {
        fee: fee('1000'), account: '1.2.100', pool: '1.19.60',
        amount_to_sell: { amount: '999000000', asset_id: BTS },
        min_to_receive: { amount: '2472779', asset_id: CNY },
      }),
      op('transfer', {
        fee: fee('1000'), from: '1.2.100', to: '1.2.200',
        amount: { amount: '1000000', asset_id: BTS },
      }),
    ], ctx({
      balances: { [BTS]: 999_500_000n, [CNY]: 0n },
      poolQuotes: [{ poolId: '1.19.60', receiveAsset: CNY, expected: 2_485_206n, opIndex: 0 }],
    }));
    expect(p.insufficient).toHaveLength(1);
    expect(p.insufficient[0]!.symbol).toBe('BTS');
    expect(p.insufficient[0]!.zh).toContain('余额不足，交易会失败');
    expect(p.insufficient[0]!.zh).toMatch(/需要 10,?000\.02/);
  });

  it('credits the USD to CNY fill-or-kill hop with the quoted output, not the worst-price minimum', () => {
    const hops = [
      op('limit_order_create', {
        fee: fee('0'), seller: '1.2.100', fill_or_kill: true,
        amount_to_sell: { amount: '999000', asset_id: USD },
        min_to_receive: { amount: '1200798000', asset_id: BTS },
      }),
      op('liquidity_pool_exchange', {
        fee: fee('0'), account: '1.2.100', pool: '1.19.60',
        amount_to_sell: { amount: '1706762216', asset_id: BTS },
        min_to_receive: { amount: '5638959', asset_id: CNY },
      }),
      op('transfer', {
        fee: fee('0'), from: '1.2.100', to: '1.2.200',
        amount: { amount: '10000', asset_id: USD },
      }),
    ];
    const balances = { [USD]: 10_100_000n, [BTS]: 2_000_000n, [CNY]: 0n };
    const quoted = buildTxPreview(hops, ctx({
      balances,
      hopExpected: [
        { opIndex: 0, receiveAsset: BTS, expected: 1_706_762_216n },
        { opIndex: 1, receiveAsset: CNY, expected: 5_667_296n },
      ],
      poolQuotes: [{ poolId: '1.19.60', receiveAsset: CNY, expected: 5_667_296n, opIndex: 1 }],
    }));
    expect(quoted.insufficient).toEqual([]);
    const bts = quoted.immediate.filter((l) => l.symbol === 'BTS').map((l) => l.zh).join('\n');
    expect(bts).toContain('至少增加 17,067.62216 BTS');
    expect(bts).toContain('兑换卖出 17,067.62216 BTS');

    const fallback = buildTxPreview(hops, ctx({ balances }));
    expect(fallback.insufficient.some((row) => row.symbol === 'BTS')).toBe(true);
  });

  it('credits a pool hop from the quoted output when the chain quote is missing', () => {
    const p = buildTxPreview([
      op('liquidity_pool_exchange', {
        fee: fee('0'), account: '1.2.100', pool: '1.19.59',
        amount_to_sell: { amount: '99900000', asset_id: BTS },
        min_to_receive: { amount: '1', asset_id: EUR },
      }),
      op('liquidity_pool_exchange', {
        fee: fee('0'), account: '1.2.100', pool: '1.19.23',
        amount_to_sell: { amount: '1027', asset_id: EUR },
        min_to_receive: { amount: '352899', asset_id: CNY },
      }),
    ], ctx({
      assets: {
        [BTS]: { symbol: 'BTS', precision: 5 },
        [CNY]: { symbol: 'CNY', precision: 4 },
        [EUR]: { symbol: 'EUR', precision: 4 },
      },
      balances: { [BTS]: 200_000_000n, [CNY]: 0n, [EUR]: 0n },
      hopExpected: [
        { opIndex: 0, receiveAsset: EUR, expected: 1027n },
        { opIndex: 1, receiveAsset: CNY, expected: 354_673n },
      ],
    }));
    expect(p.insufficient).toEqual([]);
  });

  it('accepts a new-server intermediate hop whose min_to_receive is the expected output', () => {
    const p = buildTxPreview([
      op('liquidity_pool_exchange', {
        fee: fee('0'), account: '1.2.100', pool: '1.19.59',
        amount_to_sell: { amount: '99900000', asset_id: BTS },
        min_to_receive: { amount: '1027', asset_id: EUR },
      }),
      op('liquidity_pool_exchange', {
        fee: fee('0'), account: '1.2.100', pool: '1.19.23',
        amount_to_sell: { amount: '1027', asset_id: EUR },
        min_to_receive: { amount: '352899', asset_id: CNY },
      }),
      op('transfer', {
        fee: fee('0'), from: '1.2.100', to: '1.2.200',
        amount: { amount: '1000000', asset_id: BTS },
      }),
    ], ctx({
      assets: {
        [BTS]: { symbol: 'BTS', precision: 5 },
        [CNY]: { symbol: 'CNY', precision: 4 },
        [EUR]: { symbol: 'EUR', precision: 4 },
      },
      balances: { [BTS]: 200_000_000n, [CNY]: 0n, [EUR]: 0n },
    }));
    expect(p.insufficient).toEqual([]);
  });

  it('does not claim insufficient balance when the chain read failed', () => {
    const p = buildTxPreview([
      op('transfer', {
        fee: fee('50000'), from: '1.2.100', to: '1.2.200',
        amount: { amount: '100000', asset_id: BTS },
      }),
    ], ctx({ balances: {}, balancesLoaded: false, queryFailed: true }));
    expect(p.unavailable).toBe(true);
    expect(p.unavailableZh).toContain('预览不可用');
    expect(p.insufficient).toEqual([]);
    expect(p.immediate[0]!.zh).toContain('减少 1.5 BTS');
  });

  it('previews 2100 transfers as one merged decrease', () => {
    const ops = Array.from({ length: 2100 }, () => op('transfer', {
      fee: fee('1'), from: '1.2.100', to: '1.2.200',
      amount: { amount: '1', asset_id: BTS },
    }));
    const p = buildTxPreview(ops, ctx({ balances: { [BTS]: 100_000n } }));
    expect(p.immediate).toHaveLength(1);
    expect(p.immediate[0]!.zh).toBe('减少 0.042 BTS（转账 0.021 BTS，含手续费 0.021 BTS）');
    expect(p.insufficient).toEqual([]);
  });
});

describe('buildTxPreview authority and risk', () => {
  it('says who receives owner authority, and warns when that removes our key', () => {
    const p = buildTxPreview([
      op('account_update', {
        fee: fee('20'), account: '1.2.100',
        owner: auth([[OTHER, 1]]),
      }),
    ], ctx({
      authorities: { '1.2.100': { owner: auth([[MINE, 1]]), active: auth([[MINE, 1]]) } },
    }));
    const text = p.risks.map((r) => r.zh).join('\n');
    expect(text).toContain('对方将能控制你的资金/账户');
    expect(text).toContain('公钥');
    expect(p.risks.some((r) => r.severity === 'lock' && r.zh.includes('移除了自己的'))).toBe(true);
  });

  it('uses the strongest warning when the new threshold can never be met', () => {
    const p = buildTxPreview([
      op('account_update', {
        fee: fee('20'), account: '1.2.100',
        active: auth([[MINE, 1]], 5),
      }),
    ], ctx({
      authorities: { '1.2.100': { active: auth([[MINE, 1]]) } },
    }));
    expect(p.risks.some((r) => r.severity === 'lock' && r.zh.includes('阈值无法达到'))).toBe(true);
  });

  it('warns only about members that are new or whose weight rose, and lists removals without red', () => {
    const before = auth([[MINE, 2], [OTHER, 1]], 1, [['1.2.300', 1]]);
    const after = auth([[MINE, 2], [OTHER, 2]], 2, [['1.2.200', 1]]);
    const p = buildTxPreview([
      op('account_update', {
        fee: fee('20'), account: '1.2.100',
        active: after,
      }),
    ], ctx({ authorities: { '1.2.100': { active: before } } }));
    const danger = p.risks.filter((r) => r.severity === 'danger').map((r) => r.zh);
    const info = p.risks.filter((r) => r.severity === 'info').map((r) => r.zh);
    expect(danger.some((z) => z.includes('把 active 权限交给账户 bob') && z.includes('对方将能控制你的资金/账户'))).toBe(true);
    expect(danger.some((z) => z.includes('公钥') && z.includes('从 1 提高到 2'))).toBe(true);
    expect(danger.some((z) => z.includes('carol'))).toBe(false);
    expect(danger.some((z) => z.includes(MINE.slice(0, 8)))).toBe(false);
    expect(info.some((z) => z.includes('将从 active 权限移除账户 carol'))).toBe(true);
    expect(info.some((z) => z.includes('阈值从 1 改为 2'))).toBe(true);
    expect(p.risks.filter((r) => r.severity === 'lock')).toEqual([]);
    expect(p.parties.some((x) => x.name === 'bob')).toBe(true);
  });

  it('does not paint every current member red when the chain authority was not loaded', () => {
    const p = buildTxPreview([
      op('account_update', {
        fee: fee('20'), account: '1.2.100',
        active: auth([[OTHER, 1]], 1, [['1.2.200', 1]]),
      }),
    ], ctx());
    expect(p.risks.some((r) => r.severity === 'danger')).toBe(false);
    expect(p.risks.some((r) => r.zh.includes('未能读取当前 active 权限'))).toBe(true);
  });

  it('warns about a new special authority only when it differs from the chain', () => {
    const same = buildTxPreview([
      op('account_update', {
        fee: fee('20'), account: '1.2.100',
        extensions: { active_special_authority: [1, { asset: '1.3.0', num_top_holders: 10 }] },
      }),
    ], ctx({
      authorities: { '1.2.100': { activeSpecial: [1, { asset: '1.3.0', num_top_holders: 10 }] } },
    }));
    expect(same.risks.some((r) => r.zh.includes('特殊权限'))).toBe(false);

    const next = buildTxPreview([
      op('account_update', {
        fee: fee('20'), account: '1.2.100',
        extensions: { owner_special_authority: [1, { asset: '1.3.0', num_top_holders: 5 }] },
      }),
    ], ctx({
      authorities: { '1.2.100': { ownerSpecial: [0, {}] } },
    }));
    expect(next.risks.some((r) => r.severity === 'danger' && r.zh.includes('将设置 owner 特殊权限'))).toBe(true);
  });

  it('describes a memo key change and a voting proxy', () => {
    const memo = buildTxPreview([
      op('account_update', {
        fee: fee('20'), account: '1.2.100',
        new_options: { memo_key: OTHER, voting_account: '1.2.5', votes: ['0:1'] },
      }),
    ], ctx({
      authorities: { '1.2.100': { memoKey: MINE, votingAccount: '1.2.5' } },
    }));
    expect(memo.risks.map((r) => r.zh).join('\n')).toContain('备注公钥将从');
    expect(memo.risks.some((r) => r.severity === 'lock')).toBe(false);

    const proxy = buildTxPreview([
      op('account_update', {
        fee: fee('20'), account: '1.2.100',
        new_options: { memo_key: MINE, voting_account: '1.2.200', votes: ['1:5', '0:2'] },
      }),
    ], ctx({
      authorities: { '1.2.100': { memoKey: MINE, votingAccount: '1.2.5' } },
    }));
    expect(proxy.risks.map((r) => r.zh).join('\n')).toContain('投票将委托给 bob 代理');
  });

  it('describes asset ownership, account transfer, whitelist, withdrawal permission and witness changes', () => {
    const issuer = buildTxPreview([
      op('asset_update_issuer', { fee: fee('1'), issuer: '1.2.100', asset_to_update: CNY, new_issuer: '1.2.200' }),
    ], ctx());
    expect(issuer.risks[0]!.zh).toContain('CNY');
    expect(issuer.risks[0]!.zh).toContain('bob');
    expect(issuer.risks[0]!.zh).toContain('所有权');

    const legacy = buildTxPreview([
      op('asset_update', { fee: fee('1'), issuer: '1.2.100', asset_to_update: CNY, new_issuer: '1.2.300', new_options: {} }),
    ], ctx());
    expect(legacy.risks.some((r) => r.zh.includes('carol') && r.zh.includes('所有权'))).toBe(true);

    const moved = buildTxPreview([
      op('account_transfer', { fee: fee('1'), account_id: '1.2.100', new_owner: '1.2.200' }),
    ], ctx());
    expect(moved.risks[0]!.severity).toBe('lock');
    expect(moved.risks[0]!.zh).toContain('对方将能控制你的资金/账户');

    const list = buildTxPreview([
      op('account_whitelist', { fee: fee('1'), authorizing_account: '1.2.100', account_to_list: '1.2.200', new_listing: 2 }),
    ], ctx());
    expect(list.risks[0]!.zh).toContain('bob');
    expect(list.risks[0]!.zh).toContain('黑名单');

    const withdraw = buildTxPreview([
      op('withdraw_permission_create', {
        fee: fee('1'), withdraw_from_account: '1.2.100', authorized_account: '1.2.200',
        withdrawal_limit: { amount: '300000', asset_id: BTS },
      }),
    ], ctx());
    expect(withdraw.risks[0]!.zh).toContain('bob');
    expect(withdraw.risks[0]!.zh).toContain('最多 3 BTS');
    expect(withdraw.risks[0]!.zh).toContain('对方将能转走这些资金');

    const witness = buildTxPreview([
      op('witness_update', { fee: fee('1'), witness: '1.6.1', witness_account: '1.2.100', new_signing_key: OTHER }),
    ], ctx());
    expect(witness.risks[0]!.zh).toContain('见证人');
    expect(witness.risks[0]!.zh).toContain('出块公钥');

    const committee = buildTxPreview([
      op('committee_member_update', { fee: fee('1'), committee_member: '1.5.1', committee_member_account: '1.2.100' }),
    ], ctx());
    expect(committee.risks[0]!.zh).toContain('理事会');
  });

  it('keeps a transfer spend separate from a limit-order lock on the same asset', () => {
    const p = buildTxPreview([
      op('transfer', { fee: fee('50000'), from: '1.2.100', to: '1.2.200', amount: { amount: '10000000', asset_id: BTS } }),
      op('limit_order_create', {
        fee: fee('1000'), seller: '1.2.100',
        amount_to_sell: { amount: '1000000', asset_id: BTS },
        min_to_receive: { amount: '6000', asset_id: CNY },
      }),
    ], ctx({ balances: { [BTS]: 20_000_000n } }));
    expect(p.immediate.map((l) => l.zh)).toEqual([
      '减少 100.51 BTS（转账 100 BTS，含手续费 0.51 BTS）',
      '冻结 10 BTS（挂单卖出 10 BTS）',
      '按挂单价全部成交可得 0.6 CNY，视成交而定',
    ]);
  });

  it('shows the raw chain integer when the asset record did not load', () => {
    const p = buildTxPreview([
      op('transfer', {
        fee: fee('1', '1.3.99999999'), from: '1.2.100', to: '1.2.200',
        amount: { amount: '1', asset_id: '1.3.99999999' },
      }),
    ], ctx({ assets: { [BTS]: { symbol: 'BTS', precision: 5 } }, balances: {} }));
    expect(p.immediate.map((l) => l.zh)).toEqual(['减少 2（资产 1.3.99999999，原始值）']);
    expect(p.immediate[0]!.en).toBe('Decrease 2 (asset 1.3.99999999, raw value)');
    expect(p.unknown.filter((u) => u.zh === '资产信息未能载入，数量为链上原始值')).toHaveLength(1);
    expect(p.immediate.map((l) => l.zh).join('\n')).not.toContain('资产信息未能载入');
  });

  it('names the asset and the raw amounts when balance is short, and says a missing chain asset will fail', () => {
    const short = buildTxPreview([
      op('transfer', {
        fee: fee('0', '1.3.99999999'), from: '1.2.100', to: '1.2.200',
        amount: { amount: '100000', asset_id: '1.3.99999999' },
      }),
    ], ctx({ assets: { [BTS]: { symbol: 'BTS', precision: 5 } }, balances: { '1.3.99999999': 1n }, balancesLoaded: true }));
    expect(short.immediate[0]!.zh).toBe('减少 100000（资产 1.3.99999999，原始值）');
    expect(short.insufficient[0]!.zh).toBe('余额不足，交易会失败（资产 1.3.99999999 需要 100000，当前 1，原始值）');
    expect(short.unknown.filter((u) => u.name === 'asset')).toHaveLength(1);

    const gone = buildTxPreview([
      op('transfer', {
        fee: fee('1', BTS), from: '1.2.100', to: '1.2.200',
        amount: { amount: '100000', asset_id: '1.3.99999999' },
      }),
    ], ctx({
      balances: { [BTS]: 10_000_000n },
      absentAssets: ['1.3.99999999'],
    }));
    expect(gone.unknown.some((u) => u.zh === '资产不存在，交易会失败（1.3.99999999）')).toBe(true);
    expect(gone.unknown.filter((u) => u.zh === '资产信息未能载入，数量为链上原始值')).toHaveLength(0);
    expect(gone.immediate.some((l) => l.zh.includes('100000（资产 1.3.99999999，原始值）'))).toBe(true);
  });

  it('describes a pool deposit as a cap that may be partly returned, not as a fill', () => {
    const p = buildTxPreview([
      op('liquidity_pool_deposit', {
        fee: fee('1'), account: '1.2.100', pool: '1.19.1',
        amount_a: { amount: '100000', asset_id: BTS },
        amount_b: { amount: '10000', asset_id: CNY },
      }),
    ], ctx());
    const lines = p.immediate.map((l) => l.zh);
    expect(lines.some((z) => z === '最多减少 1 BTS（按池子比例可能退回部分）' || z.includes('最多减少 1.00001 BTS（按池子比例可能退回部分）'))).toBe(true);
    expect(lines.join('\n')).toContain('按池子比例可能退回部分');
    expect(lines.join('\n')).not.toContain('视成交而定');
  });

  it('keeps Chinese out of the English preview', () => {
    const p = buildTxPreview([
      op('account_update', {
        fee: fee('20'), account: '1.2.100',
        active: auth([[OTHER, 2]], 1, [['1.2.200', 1]]),
      }),
      op('liquidity_pool_deposit', {
        fee: fee('1'), account: '1.2.100', pool: '1.19.1',
        amount_a: { amount: '100000', asset_id: BTS },
        amount_b: { amount: '10000', asset_id: CNY },
      }),
    ], ctx({ authorities: { '1.2.100': { active: auth([[MINE, 1]], 1, [['1.2.300', 1]]) } } }));
    const english = [...p.immediate, ...p.later].map((l) => l.en)
      .concat(p.risks.map((r) => r.en), p.laterRisks.map((r) => r.en), p.unknown.map((u) => u.en), p.insufficient.map((u) => u.en));
    for (const line of english) expect(line, line).not.toMatch(/[\u4e00-\u9fff]/);
    expect(p.risks.some((r) => r.en.includes('Gives active authority to account bob'))).toBe(true);
    expect(p.risks.some((r) => r.en.includes('Removes account carol from active'))).toBe(true);
  });

  it('says an unrecognized operation cannot be previewed', () => {
    const p = buildTxPreview([[200, { fee: fee('10'), payer: '1.2.100' }]], ctx());
    expect(p.unknown.some((u) => u.zh === '无法预览，请谨慎')).toBe(true);
    expect(p.immediate[0]!.zh).toContain('手续费');
  });

  it('labels authority changes inside a proposal as not immediate', () => {
    const inner = op('account_update', {
      fee: fee('20'), account: '1.2.100', owner: auth([[OTHER, 1]]),
    });
    const p = buildTxPreview([
      op('proposal_create', {
        fee: fee('100'), fee_paying_account: '1.2.100',
        proposed_ops: [{ op: inner }],
      }),
    ], ctx({ authorities: { '1.2.100': { owner: auth([[MINE, 1]]) } } }));
    expect(p.risks.some((r) => r.zh.includes('对方将能控制'))).toBe(false);
    expect(p.laterRisks.some((r) => r.zh.includes('对方将能控制你的资金/账户'))).toBe(true);
  });
});

describe('ChangePreview', () => {
  it('renders decreases in red, increases in green, and the proposal heading above nothing else', () => {
    const p = buildTxPreview([
      op('proposal_create', {
        fee: fee('100'), fee_paying_account: '1.2.100',
        proposed_ops: [{ op: op('transfer', {
          fee: fee('1'), from: '1.2.100', to: '1.2.200',
          amount: { amount: '100000', asset_id: BTS },
        }) }],
      }),
      op('transfer', {
        fee: fee('1'), from: '1.2.200', to: '1.2.100',
        amount: { amount: '50000', asset_id: CNY },
      }),
    ], ctx());
    const html = renderToStaticMarkup(React.createElement(ChangePreview, { preview: p, lang: 'zh' }));
    expect(html).toContain('签名前预览');
    expect(html).toContain('change-line out');
    expect(html).toContain('change-line in');
    expect(html).toContain('提案通过后才会发生');
    expect(html).toContain('收款人：');
    const en = renderToStaticMarkup(React.createElement(ChangePreview, { preview: p, lang: 'en' }));
    expect(en).toContain('recipient: bob');
    expect(en).not.toContain('recipient：');
    expect(html.indexOf('签名前预览')).toBeLessThan(html.indexOf('提案通过后才会发生'));
  });

  it('renders a lock warning and the insufficient-balance sentence', () => {
    const p = buildTxPreview([
      op('account_transfer', { fee: fee('1'), account_id: '1.2.100', new_owner: '1.2.200' }),
      op('transfer', {
        fee: fee('1'), from: '1.2.100', to: '1.2.200',
        amount: { amount: '9000000', asset_id: BTS },
      }),
    ], ctx({ balances: { [BTS]: 1000n } }));
    const html = renderToStaticMarkup(React.createElement(ChangePreview, { preview: p, lang: 'zh' }));
    expect(html).toContain('change-lock');
    expect(html).toContain('余额不足，交易会失败');
    expect(html).toContain('data-testid="preview-lock"');
  });

  it('shows preview unavailable when the chain read failed, and when no preview was produced', () => {
    const failed = buildTxPreview([
      op('transfer', { fee: fee('1'), from: '1.2.100', to: '1.2.200', amount: { amount: '1', asset_id: BTS } }),
    ], ctx({ queryFailed: true, balancesLoaded: false, balances: {} }));
    const html = renderToStaticMarkup(React.createElement(ChangePreview, { preview: failed, lang: 'zh' }));
    expect(html).toContain('预览不可用');
    expect(html).toContain('减少');
    const missing = renderToStaticMarkup(React.createElement(ChangePreview, { preview: null, lang: 'zh' }));
    expect(missing).toContain('签名前预览不可用');
    expect(renderToStaticMarkup(React.createElement(ChangePreview, { lang: 'zh' }))).toBe('');
  });
});
