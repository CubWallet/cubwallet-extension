import { plainAmount } from '../../../../src/lib/amount';
import type { AssetRef } from './data';

export interface CollateralEditRow {
  asset: AssetRef | null;
  perUnit: string;
}

export interface BorrowerEditRow {
  name: string;
  max: string;
}

/** Convert an on-chain collateral price into the readable amount required per 1 borrowed unit. */
export function collateralPerUnitText(baseAmount: string, quoteAmount: string, debtPrecision: number, collateralPrecision: number): string {
  const base = BigInt(baseAmount || '0');
  const quote = BigInt(quoteAmount || '0');
  if (base <= 0n || quote <= 0n) return '';
  const one = 10n ** BigInt(debtPrecision);
  const raw = (quote * one) / base;
  return plainAmount(raw > 0n ? raw : 1n, collateralPrecision);
}

export function borrowerCapText(raw: string, precision: number): string {
  try { return plainAmount(raw || '0', precision); } catch { return raw; }
}

export function sameCollateralRows(a: CollateralEditRow[], b: CollateralEditRow[]): boolean {
  const norm = (rows: CollateralEditRow[]) => rows
    .filter((r) => r.asset || r.perUnit.trim())
    .map((r) => `${r.asset?.id ?? ''}:${r.perUnit.trim()}`)
    .sort()
    .join('|');
  return norm(a) === norm(b);
}

export function sameBorrowerRows(a: BorrowerEditRow[], b: BorrowerEditRow[]): boolean {
  const norm = (rows: BorrowerEditRow[]) => rows
    .filter((r) => r.name.trim() || r.max.trim())
    .map((r) => `${r.name.trim().toLowerCase()}:${r.max.trim()}`)
    .sort()
    .join('|');
  return norm(a) === norm(b);
}

export function splitListInput(text: string): string[] {
  return text.split(/[\s,，]+/).map((x) => x.trim()).filter(Boolean);
}
