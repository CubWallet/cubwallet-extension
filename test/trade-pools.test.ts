import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { href, parseRoute } from '../apps/trade/src/lib/router';
import {
  feeQuery, parseFeeQuery, poolHref, poolTitle, redeemableAmounts, sharePercent, textHidesInternalIds,
} from '../apps/trade/src/lib/pool-display';
import {
  fetchLpConfig, parseLpConfig, parseLpPrepare, parseLpSubmit, prepareLpCreate, submitLpCreate, LP_API_ORIGIN,
} from '../apps/trade/src/lib/lp-api';
import { signActiveTransaction } from '../apps/trade/src/lib/wallet';
import { DEFAULT_WITHDRAWAL_FEE_TEXT } from '../src/lib/pool-create';
import type { PoolObject } from '../src/lib/swap';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const pool: PoolObject = {
  id: '1.19.57',
  asset_a: '1.3.0',
  asset_b: '1.3.113',
  balance_a: '10000000',
  balance_b: '200000',
  share_asset: '1.3.9000',
  taker_fee_percent: 20,
  withdrawal_fee_percent: 0,
  virtual_value: '0',
};
const bts = { id: '1.3.0', symbol: 'BTS', precision: 5 };
const cny = { id: '1.3.113', symbol: 'CNY', precision: 4 };

describe('trade pool routes and labels', () => {
  it('adds pool routes without putting object ids in the path', () => {
    expect(parseRoute('#/pools')).toEqual({ page: 'pools', tab: 'all' });
    expect(parseRoute('#/pools/positions')).toEqual({ page: 'pools', tab: 'positions' });
    expect(parseRoute('#/pools/create')).toEqual({ page: 'pools', tab: 'create' });
    expect(parseRoute('#/pool/bts/cny?fee=0.2')).toEqual({ page: 'pool', left: 'BTS', right: 'CNY', fee: '0.2', index: 1 });
    expect(href({ page: 'pools' })).toBe('#/pools');
    expect(href({ page: 'pools', tab: 'create' })).toBe('#/pools/create');
    expect(poolHref(bts, cny, 20)).toBe('#/pool/BTS/CNY?fee=0.2');
    expect(poolHref(bts, cny, 20)).not.toMatch(/1\.(2|3|19)\./);
  });

  it('labels a pool as the two assets and the taker fee', () => {
    expect(poolTitle(bts, cny, 20)).toBe('BTS / CNY · 0.2%');
    expect(poolTitle(cny, bts, 20)).toBe('BTS / CNY · 0.2%');
    expect(textHidesInternalIds(poolTitle(bts, cny, 20))).toBe(true);
    expect(feeQuery(20)).toBe('0.2');
    expect(parseFeeQuery('0.2')).toBe(20);
    expect(parseFeeQuery('0.2%')).toBe(20);
  });

  it('shows share quantity, percent and redeemable assets', () => {
    expect(sharePercent(25n, 100n)).toBe('25%');
    const redeem = redeemableAmounts(pool, 50n, 100n);
    expect(redeem.a).toBeGreaterThan(0n);
    expect(redeem.b).toBeGreaterThan(0n);
    const line = `${poolTitle(bts, cny, 20)} 50 · ${sharePercent(50n, 100n)}`;
    expect(textHidesInternalIds(line)).toBe(true);
    expect(line).not.toMatch(/CUBLP|share_asset/i);
  });
});

describe('trade pool create client', () => {
  it('parses fee tiers and prices from config', () => {
    const cfg = parseLpConfig({
      fee_tiers: [{ id: 't20', taker_fee_percent: 20 }, '0.5'],
      prices: { BTS: 0.01, CNY: 0.14 },
      create_fee_bts: '1000',
    });
    expect(cfg.feeTiers.map((t) => t.label)).toEqual(['0.2%', '0.5%']);
    expect(cfg.prices.BTS).toBe(0.01);
    expect(cfg.createFeeBts).toBe('1000');
  });

  it('treats a missing config as unavailable', async () => {
    await expect(fetchLpConfig(async () => ({ ok: false, status: 404, json: async () => ({ error: '接口不存在' }) }))).rejects.toThrow('建池服务暂不可用');
  });

  it('posts prepare and submit bodies and keeps the unsigned transaction', async () => {
    const seen: { url: string; body?: string }[] = [];
    const fetchImpl = async (url: string, init?: { body?: string }) => {
      seen.push({ url, body: init?.body });
      if (url.endsWith('/api/lp/prepare')) {
        return {
          ok: true, status: 200,
          json: async () => ({
            transaction: { ref_block_num: 1, ref_block_prefix: 2, expiration: '2026-12-30T00:00:00', operations: [['transfer', { fee: { amount: 1, asset_id: '1.3.0' } }]], extensions: [], signatures: [] },
            details: { fee: '1000' },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ txid: 'ab'.repeat(20) }) };
    };
    const prepared = await prepareLpCreate({
      account: 'alice', asset_a: 'BTS', asset_b: 'CNY', amount_a: '100000', amount_b: '2000', fee_tier: 't20',
    }, fetchImpl);
    expect(prepared.transaction.operations).toHaveLength(1);
    expect(JSON.parse(seen[0]!.body!)).toEqual({
      account: 'alice', asset_a: 'BTS', asset_b: 'CNY', amount_a: '100000', amount_b: '2000', fee_tier: 't20',
    });
    expect(seen[0]!.url).toBe(`${LP_API_ORIGIN}/api/lp/prepare`);
    const txid = await submitLpCreate({ transaction: prepared.transaction, signatures: ['cd'.repeat(65)] }, fetchImpl);
    expect(txid).toBe('ab'.repeat(20));
    expect(JSON.parse(seen[1]!.body!)).toMatchObject({ signatures: ['cd'.repeat(65)] });
    expect(parseLpPrepare({ transaction: prepared.transaction, details: {} }).transaction).toBeTruthy();
    expect(parseLpSubmit({ transaction_id: 'ef'.repeat(20) })).toBe('ef'.repeat(20));
  });

  it('asks the wallet to sign with active authority and not broadcast', async () => {
    const calls: unknown[] = [];
    const provider = {
      request: async (args: unknown) => {
        calls.push(args);
        return { txid: '11'.repeat(32), broadcasted: false, signed_transaction: { signatures: ['aa'] } };
      },
    };
    const tx = { operations: [] };
    await signActiveTransaction(provider as never, tx, ['1.2.9']);
    expect(calls[0]).toEqual({ method: 'bts_signActiveTransaction', params: { transaction: tx, signers: ['1.2.9'] } });
  });
});

describe('trade pool UI and wallet method', () => {
  it('defaults the withdrawal fee to 0 and keeps create unavailable copy', () => {
    expect(DEFAULT_WITHDRAWAL_FEE_TEXT).toBe('0');
    expect(read('apps/trade/src/pages/PoolCreate.tsx')).toContain('建池费');
    expect(read('apps/trade/src/pages/PoolCreate.tsx')).toContain('formatCreateFee');
    expect(read('apps/trade/src/pages/PoolCreate.tsx')).toContain('account: w.account.name');
    expect(read('apps/trade/src/pages/PoolCreate.tsx')).toContain('signed.broadcasted');
    expect(read('apps/trade/src/pages/PoolCreate.tsx')).toContain('lpUnavailableMessage');
    expect(read('apps/trade/src/lib/lp-api.ts')).toContain('建池服务暂不可用');
    expect(read('apps/trade/index.html')).toContain('https://p2p.bitface.date');
  });

  it('does not render share symbols or object ids in pool pages', () => {
    for (const file of ['apps/trade/src/pages/Pools.tsx', 'apps/trade/src/pages/PoolDetail.tsx', 'apps/trade/src/pages/PoolCreate.tsx']) {
      const src = read(file);
      expect(src).not.toMatch(/CUBLP/);
      expect(src).not.toMatch(/share\.symbol/);
      expect(src).not.toMatch(/1\.19\./);
      expect(src).not.toMatch(/data-testid="pool-title">\{[^}]*id/);
    }
    expect(read('apps/trade/src/components/Header.tsx')).toContain("t('流动池', 'Pools')");
    expect(read('apps/trade/src/pages/Pools.tsx')).toContain('setRows((cur) => (cur.length ? [] : cur))');
    expect(read('apps/trade/src/styles.css')).toContain('white-space: nowrap');
  });

  it('adds an active-only sign method that never broadcasts', () => {
    const bg = read('src/background/index.ts');
    expect(bg).toContain("case 'bts_signActiveTransaction'");
    expect(bg).toContain('此请求只允许使用活跃权限签名');
    expect(bg).toContain('activeOnly');
    const signCase = bg.slice(bg.indexOf("case 'bts_signActiveTransaction'"), bg.indexOf("case 'bts_signMessage'"));
    expect(signCase).toContain("broadcast = method === 'bts_signAndBroadcast'");
    expect(read('src/ui/approval.tsx')).toContain('只用活跃权限签名，不会广播');
    expect(read('src/content/inpage.ts')).toContain('bts_signActiveTransaction');
    expect(read('docs/zh/api.md')).toContain('bts_signActiveTransaction');
    expect(read('docs/zh/errors.md')).toContain('此请求只允许使用活跃权限签名');
    expect(read('src/lib/error-en.ts')).toContain('This request may only be signed with the active authority');
  });
});
