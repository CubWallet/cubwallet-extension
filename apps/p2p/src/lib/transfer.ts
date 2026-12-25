import type { Order, UnsignedTx } from './types';

export function transferOp(from: string, to: string, amount: string, asset: string, memo?: string): ['transfer', Record<string, unknown>] {
  const payload: Record<string, unknown> = {
    fee: { amount: '0', asset_id: '1.3.0' },
    from,
    to,
    amount: { amount, asset_id: asset },
    extensions: [],
  };
  if (memo) payload.memo = memo;
  return ['transfer', payload];
}

export function releaseTarget(order: Order): { from: string; to: string; amount: string; asset: string; memo: string } {
  return { from: order.trade_account, to: order.buyer, amount: order.amount, asset: order.asset, memo: order.id };
}

export function refundTarget(order: Order): { from: string; to: string; amount: string; asset: string; memo: string } {
  const to = order.seller;
  return { from: order.trade_account, to, amount: order.amount, asset: order.asset, memo: order.id };
}

export function withdrawTarget(tradeAccount: string, merchant: string, amount: string, asset: string): { from: string; to: string; amount: string; asset: string } {
  return { from: tradeAccount, to: merchant, amount, asset };
}

export function readTransfer(tx: UnsignedTx | null | undefined): { from: string; to: string; amount: string; asset: string } | null {
  const op = tx?.operations?.[0];
  if (!Array.isArray(op) || op.length < 2) return null;
  const body = op[1] as { from?: string; to?: string; amount?: { amount?: string; asset_id?: string } };
  if (!body?.from || !body.to || !body.amount?.amount || !body.amount.asset_id) return null;
  return { from: body.from, to: body.to, amount: String(body.amount.amount), asset: body.amount.asset_id };
}

export function assertReleaseTx(tx: UnsignedTx, order: Order): void {
  const got = readTransfer(tx);
  const expect = releaseTarget(order);
  if (!got || got.from !== expect.from || got.to !== expect.to || got.amount !== expect.amount || got.asset !== expect.asset) {
    throw new Error('放币交易与订单不一致');
  }
}
