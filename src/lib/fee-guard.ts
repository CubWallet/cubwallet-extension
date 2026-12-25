/**
 * Compare dApp-supplied operation fees with the node's required fees.
 * Incoming signed bytes are never rewritten: abnormal fees raise risk or reject signing.
 */
import type { Operation } from './ops';
import { OPS_BY_ID } from './ops';

export const FEE_HIGH_RATIO = 5n;
export const FEE_HARD_RATIO = 100n;
/** Fallback hard cap when the required fee cannot be estimated. */
export const FEE_EXTREME_AMOUNT = 10n ** 15n;

export interface FeeQuote {
  supplied: bigint;
  suppliedAsset: string;
  required: bigint | null;
  requiredAsset: string | null;
}

export interface FeeAssessment {
  high: boolean;
  reject: boolean;
  reasons: { zh: string; en: string }[];
}

export const FEE_HIGH_REASON = {
  zh: '手续费明显高于网络所需,请核对后再签名',
  en: 'The fee is much higher than the network requires. Check it before signing',
};
export const FEE_UNKNOWN_REASON = {
  zh: '手续费资产异常或无法估算网络所需手续费',
  en: 'The fee asset is unusual or the required network fee could not be estimated',
};
export const FEE_REJECT_MESSAGE = '手续费异常过高,已拒绝签名';

function asAmount(v: unknown): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return BigInt(Math.trunc(v));
  if (typeof v === 'string' && v.trim()) {
    try { return BigInt(v.trim()); } catch { return 0n; }
  }
  return 0n;
}

export function feeOfOp(op: Operation): { amount: bigint; assetId: string } {
  const fee = (op[1] as { fee?: { amount?: unknown; asset_id?: unknown } }).fee;
  return { amount: asAmount(fee?.amount), assetId: String(fee?.asset_id ?? '1.3.0') };
}

/** Flatten top-level and nested proposal fees in the same order as get_required_fees. */
export function collectOpFees(ops: Operation[], depth = 0): { amount: bigint; assetId: string }[] {
  if (depth > 3) return [];
  const out: { amount: bigint; assetId: string }[] = [];
  for (const op of ops) {
    out.push(feeOfOp(op));
    if (OPS_BY_ID.get(op[0])?.name === 'proposal_create') {
      const inner = ((op[1].proposed_ops as { op?: Operation }[] | undefined) ?? [])
        .map((w) => (w?.op ?? w) as Operation)
        .filter((x) => Array.isArray(x));
      out.push(...collectOpFees(inner, depth + 1));
    }
  }
  return out;
}

function requiredFeeOf(row: unknown): { amount: bigint; assetId: string } | null {
  const top = Array.isArray(row) ? row[0] : row;
  if (!top || typeof top !== 'object') return null;
  const fee = top as { amount?: unknown; asset_id?: unknown };
  if (fee.amount == null && fee.asset_id == null) return null;
  return { amount: asAmount(fee.amount), assetId: String(fee.asset_id ?? '1.3.0') };
}

/** Pair supplied fees with a get_required_fees response (proposal rows are nested). */
export function pairRequiredFees(ops: Operation[], required: unknown[], depth = 0): FeeQuote[] {
  if (depth > 3) return [];
  const out: FeeQuote[] = [];
  ops.forEach((op, i) => {
    const supplied = feeOfOp(op);
    const row = required[i];
    const req = requiredFeeOf(row);
    out.push({
      supplied: supplied.amount,
      suppliedAsset: supplied.assetId,
      required: req ? req.amount : null,
      requiredAsset: req ? req.assetId : null,
    });
    if (OPS_BY_ID.get(op[0])?.name === 'proposal_create') {
      const inner = ((op[1].proposed_ops as { op?: Operation }[] | undefined) ?? [])
        .map((w) => (w?.op ?? w) as Operation)
        .filter((x) => Array.isArray(x));
      const innerReq = Array.isArray(row) ? (row[1] as unknown[] | undefined) ?? [] : [];
      out.push(...pairRequiredFees(inner, innerReq, depth + 1));
    }
  });
  return out;
}

export function assessSuppliedFees(quotes: FeeQuote[]): FeeAssessment {
  const reasons: { zh: string; en: string }[] = [];
  let high = false;
  let reject = false;
  for (const q of quotes) {
    const unestimable = q.required == null || q.requiredAsset == null || q.requiredAsset !== q.suppliedAsset;
    if (unestimable) {
      if (q.supplied > 0n) {
        high = true;
        reasons.push(FEE_UNKNOWN_REASON);
      }
      if (q.supplied >= FEE_EXTREME_AMOUNT) reject = true;
      continue;
    }
    const required = q.required ?? 0n;
    if (required === 0n) {
      if (q.supplied > 0n) {
        high = true;
        reasons.push(FEE_HIGH_REASON);
      }
      if (q.supplied >= FEE_EXTREME_AMOUNT) reject = true;
      continue;
    }
    if (q.supplied > required * FEE_HARD_RATIO) {
      high = true;
      reject = true;
      reasons.push(FEE_HIGH_REASON);
    } else if (q.supplied > required * FEE_HIGH_RATIO) {
      high = true;
      reasons.push(FEE_HIGH_REASON);
    }
  }
  const unique = reasons.filter((r, i, a) => a.findIndex((x) => x.zh === r.zh) === i);
  return { high, reject, reasons: unique };
}
