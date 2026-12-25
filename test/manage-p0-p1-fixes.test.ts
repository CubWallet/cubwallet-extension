import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { activityPageScope } from '../apps/manage/src/lib/activity';
import { nextGeneration, pageScope, sameAsyncScope } from '../apps/manage/src/lib/async-guard';
import { assetFormDirty, assetPreviousFromChain } from '../apps/manage/src/lib/asset-draft';
import { confirmTextMatches } from '../apps/manage/src/lib/confirm';
import { creditBorrowPercentCap, creditBorrowSlice } from '../apps/manage/src/lib/credit-borrow';
import { shouldReloadDraft } from '../apps/manage/src/lib/draft-guard';
import { linkedOrderPriceAmounts, orderPriceMoved, orderUnitPriceText } from '../apps/manage/src/lib/orders-board';
import { permissionChainDrifted } from '../apps/manage/src/lib/permission-save';
import { corePercentBalance, reserveCoreFee } from '../apps/manage/src/lib/pool-add';
import { parseVestingWithdrawAmount } from '../apps/manage/src/lib/vesting-ui';
import { cloneAuthority, type Authority } from '../src/lib/authority';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

const auth = (t: number, keys: [string, number][]): Authority => ({
  weight_threshold: t, key_auths: keys, account_auths: [], address_auths: [],
});

describe('manage P0/P1 network scope and generation', () => {
  it('scopes activity pagination to account and network', () => {
    expect(activityPageScope('1.2.9', 'mainnet')).toBe('1.2.9:mainnet');
    expect(activityPageScope('1.2.9', 'testnet')).toBe('1.2.9:testnet');
    expect(pageScope('1.2.9', 'mainnet')).not.toBe(pageScope('1.2.9', 'testnet'));
  });

  it('drops a stale async write when generation, account, or network moved on', () => {
    expect(nextGeneration(3)).toBe(4);
    expect(sameAsyncScope({
      viewedId: '1.2.9', network: 'mainnet', generation: 2,
      liveViewedId: '1.2.9', liveNetwork: 'mainnet', liveGeneration: 2,
    })).toBe(true);
    expect(sameAsyncScope({
      viewedId: '1.2.9', network: 'mainnet', generation: 2,
      liveViewedId: '1.2.9', liveNetwork: 'testnet', liveGeneration: 2,
    })).toBe(false);
    expect(sameAsyncScope({
      viewedId: '1.2.9', network: 'mainnet', generation: 2,
      liveViewedId: '1.2.9', liveNetwork: 'mainnet', liveGeneration: 3,
    })).toBe(false);
  });

  it('reloads dirty drafts when the account or network scope changes', () => {
    expect(shouldReloadDraft({ dirty: true, accountChanged: false })).toBe(false);
    expect(shouldReloadDraft({ dirty: true, accountChanged: true })).toBe(true);
    const assets = read('../apps/manage/src/pages/Assets.tsx');
    expect(assets).toContain('s.network, s.viewed?.id');
    expect(assets).toContain('setSelectedId(\'\')');
    expect(assets).toContain('assetPreviousFromChain');
    const permissions = read('../apps/manage/src/pages/Permissions.tsx');
    expect(permissions).toContain('s.network, s.refreshKey');
    expect(permissions).toContain('sameAsyncScope');
    expect(permissions).toContain('permissionChainDrifted');
    const activity = read('../apps/manage/src/pages/Activity.tsx');
    expect(activity).toContain('activityPageScope');
    expect(activity).toContain('pagedRef.current = false');
    expect(activity).toContain('sameAsyncScope');
    const orders = read('../apps/manage/src/pages/Orders.tsx');
    expect(orders).toContain('sameAsyncScope');
    expect(orders).toContain('setEditId(\'\')');
    expect(orders).toContain('orderUnitPriceText');
    const proposals = read('../apps/manage/src/pages/Proposals.tsx');
    expect(proposals).toContain('sameAsyncScope');
    expect(proposals).toContain('parseVestingWithdrawAmount');
    const gov = read('../apps/manage/src/pages/Governance.tsx');
    expect(gov).toContain('pageScope(s.viewed?.id ?? \'\', s.network)');
    expect(gov).toContain('accountChanged');
    const session = read('../apps/manage/src/lib/session.tsx');
    expect(session).toContain('bump({ fresh: true })');
  });
});

describe('manage P0 save-time chain checks', () => {
  it('uses fresh issuer permissions and rejects a network or object change', () => {
    expect(assetPreviousFromChain({
      loadedId: '1.3.10', loadedSymbol: 'FOO', loadedNetwork: 'mainnet', liveNetwork: 'mainnet',
      fresh: { id: '1.3.10', symbol: 'FOO', options: { issuer_permissions: 3, flags: 1 } },
    })).toEqual({ previousPermissions: 3, previousFlags: 1 });
    expect(() => assetPreviousFromChain({
      loadedId: '1.3.10', loadedSymbol: 'FOO', loadedNetwork: 'mainnet', liveNetwork: 'testnet',
      fresh: { id: '1.3.10', symbol: 'FOO', options: { issuer_permissions: 3, flags: 1 } },
    })).toThrow(/网络已切换/);
    expect(() => assetPreviousFromChain({
      loadedId: '1.3.10', loadedSymbol: 'FOO', loadedNetwork: 'mainnet', liveNetwork: 'mainnet',
      fresh: { id: '1.3.11', symbol: 'BAR', options: { issuer_permissions: 3, flags: 1 } },
    })).toThrow(/资产对象已变化/);
  });

  it('rejects a permission save when on-chain owner or active drifted', () => {
    const owner = auth(1, [['BTS111', 1]]);
    const active = auth(1, [['BTS222', 1]]);
    expect(permissionChainDrifted({
      loadedOwner: cloneAuthority(owner), loadedActive: cloneAuthority(active), loadedMemo: 'BTS333',
      liveOwner: owner, liveActive: active, liveMemo: 'BTS333',
    })).toBe(false);
    expect(permissionChainDrifted({
      loadedOwner: cloneAuthority(owner), loadedActive: cloneAuthority(active), loadedMemo: 'BTS333',
      liveOwner: auth(2, [['BTS111', 1]]), liveActive: active, liveMemo: 'BTS333',
    })).toBe(true);
  });
});

describe('manage P1 form guards', () => {
  it('counts flag and permission edits as dirty so refresh cannot overwrite them', () => {
    const base = {
      editDesc: 'a', loadedDesc: 'a', editSupply: '1', loadedSupply: '1', editFee: '0', loadedFee: '0',
      editMaxFee: '1', loadedMaxFee: '1', wlAuth: '', loadedWlAuth: '', blAuth: '', loadedBlAuth: '',
      wlMkt: '', loadedWlMkt: '', blMkt: '', loadedBlMkt: '', mcr: '1750', loadedMcr: '1750',
      mssr: '1100', loadedMssr: '1100', producers: '', loadedProducers: '', feedPx: '',
      feedLife: '86400', loadedFeedLife: '86400', minFeeds: '1', loadedMinFeeds: '1',
      settleDelay: '86400', loadedSettleDelay: '86400', settleOffset: '0', loadedSettleOffset: '0',
      settleVol: '2000', loadedSettleVol: '2000', editPerms: 1, loadedPerms: 1, editFlags: 0, loadedFlags: 0,
    };
    expect(assetFormDirty(base)).toBe(false);
    expect(assetFormDirty({ ...base, editFlags: 1 })).toBe(true);
    expect(assetFormDirty({ ...base, editPerms: 3 })).toBe(true);
    expect(assetFormDirty({ ...base, createPerms: 3, defaultCreatePerms: 1, createFlags: 0, defaultCreateFlags: 0 })).toBe(true);
  });

  it('reserves the core fee on a 100% BTS percent fill', () => {
    expect(reserveCoreFee('100000', '2500')).toEqual({ spendable: '97500', reserved: true });
    expect(corePercentBalance('1.3.0', '100000', 100, '2500')).toBe('97500');
    expect(corePercentBalance('1.3.0', '100000', 50, '2500')).toBe('100000');
    expect(corePercentBalance('1.3.121', '100000', 100, '2500')).toBe('100000');
    const pools = read('../apps/manage/src/pages/Pools.tsx');
    expect(pools).toContain('corePercentBalance');
    expect(pools).toContain('pool-deposit-quote');
    expect(pools).toContain('pool-withdraw-quote');
    const grid = read('../apps/manage/src/pages/PoolGrid.tsx');
    expect(grid).toContain('corePercentBalance');
    expect(grid).toContain('fee-reserved');
  });

  it('slices credit percent buttons from the plan cap rather than offer balance', () => {
    expect(creditBorrowPercentCap(400n)).toBe(400n);
    expect(creditBorrowSlice(creditBorrowPercentCap(400n), 25)).toBe(100n);
    expect(creditBorrowSlice(creditBorrowPercentCap(400n), 100)).toBe(400n);
    const credit = read('../apps/manage/src/pages/Credit.tsx');
    expect(credit).toContain('creditAcceptPlan');
    expect(credit).toContain('creditBorrowPercentCap');
    expect(credit).not.toContain('BigInt(offer.currentBalance || \'0\')');
  });

  it('keeps large order prices as exact decimal strings', () => {
    const row = {
      priceBase: '1000000000000000000',
      priceQuote: '3',
      sellPrecision: 8,
      receivePrecision: 8,
    };
    const text = orderUnitPriceText(row);
    expect(text).toBe('0.000000000000000003');
    expect(text).not.toMatch(/e/i);
    expect(linkedOrderPriceAmounts({
      sellAmount: '10000000000', targetPrice: text!, sellPrecision: 8, receivePrecision: 8,
    }).newReceive).toBe('0.00000003');
    expect(orderPriceMoved(text, '0.000000000000000003')).toBe(false);
    expect(orderPriceMoved(text, '0.000000000000000004')).toBe(true);
    const huge = orderUnitPriceText({
      priceBase: '1', priceQuote: '12345678901234567890', sellPrecision: 0, receivePrecision: 0,
    });
    expect(huge).toBe('12345678901234567890');
    expect(orderPriceMoved(huge, '12345678901234567890')).toBe(false);
  });

  it('caps proposal vesting withdraws at the selected row withdrawable amount', () => {
    expect(parseVestingWithdrawAmount('1.5', 5, 150000n)).toBe(150000n);
    expect(() => parseVestingWithdrawAmount('1.6', 5, 150000n)).toThrow(/超过当前可提取数量/);
    const proposals = read('../apps/manage/src/pages/Proposals.tsx');
    expect(proposals).toContain('parseVestingWithdrawAmount');
    expect(proposals).toContain('vestingRow.withdrawable');
  });

  it('routes high-risk manage actions through the in-page confirm dialog', () => {
    expect(confirmTextMatches(' Alice ', 'alice')).toBe(true);
    expect(confirmTextMatches('FOO', 'BAR')).toBe(false);
    const permissions = read('../apps/manage/src/pages/Permissions.tsx');
    expect(permissions).toContain('confirmAction');
    expect(permissions).toContain('requireText: s.viewed.name');
    const assets = read('../apps/manage/src/pages/Assets.tsx');
    expect(assets).toContain('requireText: String(a.symbol');
    expect(assets).toContain('确认销毁这些资产');
    const stable = read('../apps/manage/src/pages/Stablecoin.tsx');
    expect(stable).toContain('confirmAction');
    expect(stable).toContain('低于维持线');
    expect(stable).toContain('确认发起强制清算');
    const proposals = read('../apps/manage/src/pages/Proposals.tsx');
    expect(proposals).toContain('确认撤销对该提案的批准');
    const host = read('../apps/manage/src/components/ConfirmHost.tsx');
    expect(host).toContain('confirm-require-text');
  });
});
