/**
 * Holder actions: force-settle a smartcoin (`asset_settle`), burn a
 * non-market-issued asset (`asset_reserve`), and send funds to null-account
 * (`transfer` to 1.2.3). Field rules follow bitshares-core
 * `asset_settle_operation`, `asset_reserve_operation`, and the evaluators.
 */
import { NULL_ACCOUNT_ID } from './account-control';
import { GRAPHENE_100_PERCENT } from './asset-ops';
import { OPS_BY_NAME, type Operation } from './ops';
import { feedAsDebtPerCollateral, type PriceLike } from './smartcoin';
import { opName } from './defi-ops';

export const DISABLE_FORCE_SETTLE = 0x10;
const FEE = { amount: 0, asset_id: '1.3.0' };

export interface BiText { zh: string; en: string }

export interface SettleMarketInput {
  isBitasset: boolean;
  flags: number;
  globallySettled: boolean;
  individuallySettled: boolean;
  predictionMarket: boolean;
  feedNull: boolean;
  /** bitasset_options.force_settlement_offset_percent, GRAPHENE_100_PERCENT = 100%. */
  offsetPercent: number;
  /** bitasset_options.maximum_force_settlement_volume, GRAPHENE_100_PERCENT = 100%. */
  maxVolumePercent: number;
}

function op(name: string, data: Record<string, unknown>): Operation {
  const id = OPS_BY_NAME.get(name)?.id;
  if (id == null) throw new Error(`未知操作 ${name}`);
  return [id, data];
}

function accountOk(id: string): void {
  if (!/^1\.2\.\d+$/.test(id)) throw new Error('账户 ID 格式不正确');
}
function assetOk(id: string): void {
  if (!/^1\.3\.\d+$/.test(id)) throw new Error('资产 ID 格式不正确');
}
function amountOk(amount: bigint): void {
  if (amount <= 0n) throw new Error('数量必须大于 0');
}

/** `can_force_settle()` is true when the disable_force_settle flag (0x10) is off. */
export function canForceSettleFlag(flags: number): boolean {
  return (Number(flags) & DISABLE_FORCE_SETTLE) === 0;
}

/** Market-issued assets cannot be reserved (`asset_reserve_invalid_on_mia`). */
export function canReserveAsset(isBitasset: boolean): boolean {
  return !isBitasset;
}

export function symbolConfirmed(typed: string, symbol: string): boolean {
  return typed.trim().toUpperCase() === String(symbol ?? '').trim().toUpperCase() && symbol.trim().length > 0;
}

/**
 * Why `asset_settle` would fail on chain, or null when the request itself is allowed.
 * After global settlement the chain still accepts settle and pays from the settlement fund.
 */
export function settleBlockReason(m: SettleMarketInput): BiText | null {
  if (!m.isBitasset) {
    return { zh: '只有智能币可以强制清算。普通用户发行资产不能提交 asset_settle。', en: 'Only a smartcoin can be force-settled. A user-issued asset cannot submit asset_settle.' };
  }
  if (m.predictionMarket && !m.globallySettled) {
    return { zh: '预测市场必须先全局清算,才能强制清算。', en: 'A prediction market must be globally settled before it can be force-settled.' };
  }
  const flagOk = canForceSettleFlag(m.flags);
  if (!flagOk && !m.globallySettled && !m.individuallySettled) {
    return { zh: '该资产已禁止强制清算,且当前没有全局清算或个人清算基金。', en: 'Force settlement is disabled, and there is no global or individual settlement fund.' };
  }
  if (!m.globallySettled && !m.individuallySettled && m.feedNull) {
    return { zh: '当前没有有效喂价,且资产尚未全局清算,链上会拒绝强制清算。', en: 'There is no valid price feed and the asset is not globally settled, so the chain would reject force settlement.' };
  }
  if (!m.globallySettled && flagOk) {
    if (m.offsetPercent >= GRAPHENE_100_PERCENT) {
      return { zh: '清算偏移为 100%,到期后链上会取消强制清算并退回资产。', en: 'The settlement offset is 100%, so the chain would cancel the force settlement and return the asset.' };
    }
    if (m.maxVolumePercent <= 0) {
      return { zh: '每期最大强制清算量为 0,到期后无法兑付。', en: 'Maximum force-settlement volume is 0, so the request could not be paid.' };
    }
  }
  return null;
}

/**
 * Estimated backing received. Force settlement uses the feed at fill time, minus
 * `force_settlement_offset_percent`. Global settlement pays `amount * settlement_price`
 * with no offset. This is an estimate: delay, fees, and volume limits still apply.
 */
export function estimateSettlePayout(input: {
  amount: bigint;
  debtAssetId: string;
  globallySettled: boolean;
  offsetPercent: number;
  feed?: PriceLike | null;
  settlementPrice?: PriceLike | null;
}): bigint | null {
  if (input.amount <= 0n) return null;
  const price = input.globallySettled ? input.settlementPrice : input.feed;
  if (!price) return null;
  try {
    const f = feedAsDebtPerCollateral(price, input.debtAssetId);
    let payout = (input.amount * f.quote) / f.base;
    if (!input.globallySettled) {
      const keep = GRAPHENE_100_PERCENT - Math.max(0, Math.min(GRAPHENE_100_PERCENT, input.offsetPercent));
      payout = (payout * BigInt(keep)) / BigInt(GRAPHENE_100_PERCENT);
    }
    return payout;
  } catch {
    return null;
  }
}

export function buildAssetSettle(account: string, assetId: string, amount: bigint): Operation {
  accountOk(account);
  assetOk(assetId);
  amountOk(amount);
  return op('asset_settle', {
    fee: FEE,
    account,
    amount: { amount: amount.toString(), asset_id: assetId },
    extensions: [],
  });
}

export function buildBlackholeTransfer(from: string, assetId: string, amount: bigint): Operation {
  accountOk(from);
  assetOk(assetId);
  amountOk(amount);
  if (from === NULL_ACCOUNT_ID) throw new Error('不能从 null-account 转出');
  return op('transfer', {
    fee: FEE,
    from,
    to: NULL_ACCOUNT_ID,
    amount: { amount: amount.toString(), asset_id: assetId },
    extensions: [],
  });
}

function posAmount(v: unknown, label: string): void {
  const s = String((v as { amount?: unknown })?.amount ?? '');
  if (!/^\d+$/.test(s) || BigInt(s) <= 0n) throw new Error(`${label}数量必须大于 0`);
  assetOk(String((v as { asset_id?: string })?.asset_id ?? ''));
}

/** Single holder operation the wallet confirmation flow may sign. */
export function isWalletHolderOps(ops: Operation[]): boolean {
  if (ops.length !== 1) return false;
  const name = opName(ops[0]!);
  if (name === 'asset_settle' || name === 'asset_reserve') return true;
  if (name !== 'transfer') return false;
  return String((ops[0]![1] as { to?: unknown }).to ?? '') === NULL_ACCOUNT_ID;
}

export function assertWalletHolderOps(ops: Operation[], accountId: string): void {
  if (!isWalletHolderOps(ops)) throw new Error('不是持有人清算、销毁或转入黑洞操作');
  accountOk(accountId);
  const [op0] = ops;
  const name = opName(op0!);
  const data = op0![1] as Record<string, unknown>;
  if (name === 'asset_settle') {
    if (String(data.account ?? '') !== accountId) throw new Error('操作账户必须是当前钱包账户');
    posAmount(data.amount, '清算');
    return;
  }
  if (name === 'asset_reserve') {
    if (String(data.payer ?? '') !== accountId) throw new Error('操作账户必须是当前钱包账户');
    posAmount(data.amount_to_reserve, '销毁');
    return;
  }
  if (String(data.from ?? '') !== accountId) throw new Error('操作账户必须是当前钱包账户');
  if (String(data.to ?? '') !== NULL_ACCOUNT_ID) throw new Error('转入黑洞必须转到 null-account (1.2.3)');
  posAmount(data.amount, '转账');
}

export function pendingSettleAmount(row: { balance?: unknown }): string {
  const bal = row.balance;
  if (bal && typeof bal === 'object' && 'amount' in (bal as object)) return String((bal as { amount: unknown }).amount ?? '0');
  return String(bal ?? '0');
}

export function pendingSettleAssetId(row: { balance?: unknown; settlement_asset_id?: unknown }): string {
  const bal = row.balance;
  if (bal && typeof bal === 'object' && 'asset_id' in (bal as object)) return String((bal as { asset_id: unknown }).asset_id ?? '');
  return String(row.settlement_asset_id ?? '');
}
