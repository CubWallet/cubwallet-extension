/**
 * Aave-style health / collateral-ratio bar mapping.
 * Smartcoin uses the maintenance collateral ratio as the liquidation tick.
 * Credit borrow uses posted collateral versus the required amount.
 */

export type HealthTone = 'safe' | 'warn' | 'danger' | 'unknown';

export interface HealthBarModel {
  tone: HealthTone;
  valuePct: number;
  liquidationPct: number;
  warnPct: number;
  dangerWidth: number;
  warnWidth: number;
  safeWidth: number;
  scaleMin: number;
  scaleMax: number;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function pctOnScale(value: number, min: number, max: number): number {
  if (!(max > min)) return 0;
  return clamp(((value - min) / (max - min)) * 100, 0, 100);
}

export function classifyHealthTone(value: number | null | undefined, liquidation: number, warnAt: number, zeroIsUnknown = true): HealthTone {
  if (value == null || !Number.isFinite(value) || value < 0 || !Number.isFinite(liquidation) || liquidation < 0) return 'unknown';
  if (value === 0 && zeroIsUnknown) return 'unknown';
  if (value <= liquidation) return 'danger';
  if (value <= warnAt) return 'warn';
  return 'safe';
}

/** Map a ratio onto a 0–100 bar with danger / warn / safe segments. */
export function mapHealthBar(opts: {
  value: number | null | undefined;
  liquidation: number;
  warnAt?: number;
  scaleMin?: number;
  scaleMax?: number;
  zeroIsUnknown?: boolean;
}): HealthBarModel {
  const liquidation = Number.isFinite(opts.liquidation) && opts.liquidation >= 0 ? opts.liquidation : 1;
  const warnAt = opts.warnAt != null && Number.isFinite(opts.warnAt) && opts.warnAt > liquidation
    ? opts.warnAt
    : liquidation * 1.1;
  const scaleMin = opts.scaleMin != null && Number.isFinite(opts.scaleMin) ? opts.scaleMin : 0;
  const fallbackMax = Math.max(warnAt * 2, liquidation * 2.5, (opts.value ?? 0) * 1.15, liquidation + 1);
  const scaleMax = opts.scaleMax != null && Number.isFinite(opts.scaleMax) && opts.scaleMax > scaleMin
    ? Math.max(opts.scaleMax, (opts.value ?? 0) * 1.05, warnAt * 1.2)
    : fallbackMax;
  const liquidationPct = pctOnScale(liquidation, scaleMin, scaleMax);
  const warnPct = pctOnScale(warnAt, scaleMin, scaleMax);
  const value = opts.value;
  const tone = classifyHealthTone(value, liquidation, warnAt, opts.zeroIsUnknown !== false);
  return {
    tone,
    valuePct: value != null && Number.isFinite(value) ? pctOnScale(value, scaleMin, scaleMax) : 0,
    liquidationPct,
    warnPct,
    dangerWidth: liquidationPct,
    warnWidth: Math.max(0, warnPct - liquidationPct),
    safeWidth: Math.max(0, 100 - warnPct),
    scaleMin,
    scaleMax,
  };
}

/** Smartcoin collateral ratio uses chain x1000 units (1750 = 175%). */
export function mapSmartcoinHealthBar(opts: {
  crX1000: number | null | undefined;
  mcr: number;
}): HealthBarModel {
  const mcr = Number.isFinite(opts.mcr) && opts.mcr > 0 ? opts.mcr : 1750;
  const cr = opts.crX1000 != null && Number.isFinite(opts.crX1000) ? opts.crX1000 : mcr;
  const scaleMin = Math.max(0, Math.min(1000, mcr * 0.7, cr * 0.85));
  const scaleMax = Math.max(mcr * 2.4, cr * 1.25, mcr + 800, scaleMin + 800);
  return mapHealthBar({
    value: opts.crX1000,
    liquidation: mcr,
    warnAt: mcr * 1.1,
    scaleMin,
    scaleMax,
  });
}

/** Credit coverage: posted / required. 1.0 is the minimum accepted collateral. */
export function creditCoverageRatio(posted: bigint, required: bigint): number | null {
  if (required <= 0n || posted < 0n) return null;
  return Number(posted) / Number(required);
}

export function mapCreditHealthBar(opts: {
  posted: bigint;
  required: bigint;
}): HealthBarModel {
  const ratio = creditCoverageRatio(opts.posted, opts.required);
  return mapHealthBar({
    value: ratio,
    liquidation: 1,
    warnAt: 1.1,
    scaleMin: 0,
    scaleMax: Math.max(2, (ratio ?? 0) * 1.15, 1.5),
    zeroIsUnknown: false,
  });
}

/** Remaining repay window. Liquidation sits at expiry (0 remaining). */
export function creditDealRemainingRatio(latestRepayTime: string, nowMs = Date.now(), windowMs = 14 * 86400_000): number | null {
  const raw = String(latestRepayTime ?? '').trim();
  if (!raw) return null;
  const ms = Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw}Z`);
  if (!Number.isFinite(ms)) return null;
  const left = ms - nowMs;
  if (!(windowMs > 0)) return null;
  return left / windowMs;
}

export function mapCreditDealHealthBar(latestRepayTime: string, nowMs = Date.now()): HealthBarModel {
  const ratio = creditDealRemainingRatio(latestRepayTime, nowMs);
  return mapHealthBar({
    value: ratio == null ? null : Math.max(0, ratio),
    liquidation: 0,
    warnAt: 3 / 14,
    scaleMin: 0,
    scaleMax: 1,
    zeroIsUnknown: false,
  });
}

/** Single-tone meter fill for consumer health display. Uses the mapped value position. */
export function healthMeterFill(model: Pick<HealthBarModel, 'valuePct' | 'tone'>): number {
  if (model.tone === 'unknown') return 0;
  if (!Number.isFinite(model.valuePct)) return 0;
  return Math.max(0, Math.min(100, model.valuePct));
}

export function healthToneLabel(tone: HealthTone, zh: boolean, kind: 'ratio' | 'coverage' | 'term' = 'ratio'): string {
  if (tone === 'unknown') return zh ? '风险未知' : 'Unknown risk';
  if (kind === 'coverage') {
    if (tone === 'danger') return zh ? '抵押不足' : 'Undercollateralized';
    if (tone === 'warn') return zh ? '接近最低抵押' : 'Near minimum collateral';
    return zh ? '抵押充足' : 'Collateralized';
  }
  if (kind === 'term') {
    if (tone === 'danger') return zh ? '即将到期或已到期' : 'Due or overdue';
    if (tone === 'warn') return zh ? '临近还款期限' : 'Repayment due soon';
    return zh ? '期限充足' : 'Time remaining';
  }
  if (tone === 'danger') return zh ? '强平风险' : 'Liquidation risk';
  if (tone === 'warn') return zh ? '接近强平' : 'Near liquidation';
  return zh ? '安全' : 'Safe';
}
