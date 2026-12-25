import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertHighRiskConfirm, HIGH_RISK_NAME_REQUIRED, transactionIsHighRisk } from '../src/lib/sign-confirm';
import { assertSwapRouteConfirm, SWAP_HIGH_IMPACT_REQUIRED, SWAP_UNVERIFIED_REQUIRED } from '../src/lib/swap-guard';
import { assessSuppliedFees, FEE_HARD_RATIO, FEE_HIGH_RATIO, FEE_REJECT_MESSAGE, pairRequiredFees } from '../src/lib/fee-guard';
import { parseIncomingTransaction } from '../src/lib/incoming-tx';
import { MAX_OPS_PER_LEVEL, normalizeOperations, OPS_BY_NAME } from '../src/lib/ops';
import { PRICE_IMPACT_HIGH_BPS } from '../src/lib/swap';
import { frozenSwapSubmit, freezeSwapQuote } from '../src/lib/swap-confirm';
import type { SwapRouteView } from '../src/lib/messages';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('backend high-risk confirmation', () => {
  it('rejects a high-risk action without a matching confirmName', () => {
    expect(transactionIsHighRisk({ ops: [[OPS_BY_NAME.get('proposal_update')!.id, {}]] })).toBe(true);
    expect(transactionIsHighRisk({ ops: [[OPS_BY_NAME.get('withdraw_permission_create')!.id, {}]] })).toBe(true);
    expect(transactionIsHighRisk({ ops: [[OPS_BY_NAME.get('override_transfer')!.id, {}]] })).toBe(true);
    expect(transactionIsHighRisk({ simHighRisk: true })).toBe(true);
    expect(transactionIsHighRisk({ descRisk: 'high' })).toBe(true);
    expect(() => assertHighRiskConfirm({
      high: true, requiresOwner: false, expectedName: 'alice',
    })).toThrow(HIGH_RISK_NAME_REQUIRED);
    expect(() => assertHighRiskConfirm({
      high: true, requiresOwner: false, confirmName: 'bob', expectedName: 'alice',
    })).toThrow(HIGH_RISK_NAME_REQUIRED);
    expect(() => assertHighRiskConfirm({
      high: true, requiresOwner: false, confirmName: 'Alice', expectedName: 'alice',
    })).not.toThrow();
  });

  it('still requires the wallet password for owner operations', () => {
    expect(() => assertHighRiskConfirm({
      high: true, requiresOwner: true, confirmName: 'alice', expectedName: 'alice',
    })).toThrow(/钱包密码/);
    expect(() => assertHighRiskConfirm({
      high: true, requiresOwner: true, confirmName: 'alice', expectedName: 'alice', ownerPassword: 'secret',
    })).not.toThrow();
  });

  it('recomputes risk in resolveApproval, executeTransfer, executeWalletOps and executeSwapRoute', () => {
    const bg = read('src/background/index.ts');
    expect(bg).toContain('assertHighRiskConfirm(');
    expect(bg).toContain('transactionIsHighRisk(');
    expect(bg).toContain('assertSwapRouteConfirm(');
    expect(bg).toMatch(/async function resolveApproval[\s\S]*assertHighRiskConfirm/);
    expect(bg).toMatch(/async function executeTransfer[\s\S]*assertHighRiskConfirm/);
    expect(bg).toMatch(/async function executeWalletOps[\s\S]*assertHighRiskConfirm/);
    expect(bg).toMatch(/async function executeSwapRoute[\s\S]*assertSwapRouteConfirm/);
  });
});

describe('swap high-impact confirmation', () => {
  it('rejects execute when high impact or unverified hops are not acknowledged', () => {
    expect(() => assertSwapRouteConfirm({ priceImpactBps: PRICE_IMPACT_HIGH_BPS })).toThrow(SWAP_HIGH_IMPACT_REQUIRED);
    expect(() => assertSwapRouteConfirm({ priceImpactBps: PRICE_IMPACT_HIGH_BPS, ackHighImpact: true })).not.toThrow();
    expect(() => assertSwapRouteConfirm({ priceImpactBps: 10, unverified: true })).toThrow(SWAP_UNVERIFIED_REQUIRED);
    expect(() => assertSwapRouteConfirm({ priceImpactBps: 10, unverified: true, allowUnverified: true })).not.toThrow();
  });

  it('sends ackHighImpact from the swap page with the same field the backend reads', () => {
    const route: SwapRouteView = {
      id: '1.19.1', poolIds: ['1.19.1'], hops: [], fromAsset: '1.3.0', toAsset: '1.3.113',
      unverified: false, amountIn: '1', expectedOut: '1', minOut: '1', priceImpactBps: 1200,
      hop1ToleranceBps: 0, remainingSlippageBps: 50, intermediateDust: '0',
    };
    const frozen = freezeSwapQuote({ fromId: '1.3.0', toId: '1.3.113', amount: '1', slippageBps: 50, route, assets: {} });
    expect(frozenSwapSubmit(frozen, '1.2.5', false, true)).toMatchObject({ ackHighImpact: true, allowUnverified: false });
    expect(read('src/ui/swap.tsx')).toContain('ackHighImpact');
    expect(read('src/ui/swap.tsx')).toContain('high && ack');
    expect(read('src/background/index.ts')).toContain('ackHighImpact: req.ackHighImpact');
  });
});

describe('dApp fee guard', () => {
  const transfer = (fee: string, asset = '1.3.0'): [number, Record<string, unknown>] => [
    0, { fee: { amount: fee, asset_id: asset }, from: '1.2.1', to: '1.2.2', amount: { amount: '1', asset_id: '1.3.0' }, extensions: [] },
  ];

  it('raises risk when the supplied fee is more than 5x the required fee', () => {
    const quotes = pairRequiredFees([transfer('600')], [{ amount: '100', asset_id: '1.3.0' }]);
    const assessed = assessSuppliedFees(quotes);
    expect(FEE_HIGH_RATIO).toBe(5n);
    expect(assessed.high).toBe(true);
    expect(assessed.reject).toBe(false);
    expect(assessed.reasons.some((r) => /手续费/.test(r.zh))).toBe(true);
  });

  it('rejects a fee above the hard cap of 100x required', () => {
    const quotes = pairRequiredFees([transfer(String(100n * FEE_HARD_RATIO + 1n))], [{ amount: '100', asset_id: '1.3.0' }]);
    const assessed = assessSuppliedFees(quotes);
    expect(assessed.reject).toBe(true);
    expect(FEE_REJECT_MESSAGE).toContain('拒绝签名');
  });

  it('treats an unknown fee asset as high risk and does not rewrite incoming fees', () => {
    const assessed = assessSuppliedFees([{
      supplied: 50n, suppliedAsset: '1.3.9999', required: null, requiredAsset: null,
    }]);
    expect(assessed.high).toBe(true);
    const raw = {
      ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00',
      operations: [transfer('999999')], extensions: [], signatures: [],
    };
    const parsed = parseIncomingTransaction(raw);
    expect((parsed.tx.operations[0]![1] as { fee: { amount: string } }).fee.amount).toBe('999999');
    expect(read('src/lib/incoming-tx.ts')).toContain('assertFeesPreserved');
    expect(read('src/background/index.ts')).toContain('assessOperationFees');
    expect(read('src/background/index.ts')).toContain('FEE_REJECT_MESSAGE');
  });
});

describe('operation count limits', () => {
  const transfer = () => ['transfer', { fee: { amount: 0, asset_id: '1.3.0' }, from: '1.2.1', to: '1.2.2', amount: { amount: '1', asset_id: '1.3.0' }, extensions: [] }];

  it('rejects more than 50 operations', () => {
    expect(MAX_OPS_PER_LEVEL).toBe(50);
    expect(normalizeOperations(Array.from({ length: 50 }, transfer))).toHaveLength(50);
    expect(() => normalizeOperations(Array.from({ length: 51 }, transfer))).toThrow(/最多 50 个操作/);
  });
});
