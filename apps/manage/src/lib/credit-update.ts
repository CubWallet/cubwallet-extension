import { FEE } from './wallet';

/** Chain auto_repay: 0 off, 1 repay in full only when the balance covers it, 2 repay as much as possible. */
export function buildCreditDealUpdate(account: string, dealId: string, autoRepay: number): [string, Record<string, unknown>] {
  if (!/^1\.2\.\d+$/.test(account)) throw new Error('账户无效');
  if (!/^1\.22\.\d+$/.test(dealId)) throw new Error('借贷合约 ID 无效');
  if (!Number.isInteger(autoRepay) || autoRepay < 0 || autoRepay > 2) throw new Error('自动还款取值必须是 0、1 或 2');
  return ['credit_deal_update', { fee: FEE, account, deal_id: dealId, auto_repay: autoRepay, extensions: [] }];
}
