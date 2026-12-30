/**
 * Build a BitShares liquidity-pool creation.
 *
 * Chain rules (bitshares-core `liquidity_pool_create_operation::validate` and
 * `liquidity_pool_create_evaluator` / `liquidity_pool_deposit_evaluator`):
 * - asset A must have a smaller id than asset B
 * - the share asset is a user-issued asset (not a smartcoin or prediction market)
 * - the share asset is issued by the pool creator, has zero supply, and is not
 *   already bound to a pool
 * - taker and withdrawal fees are hundredths of a percent, 0–10000 (100%)
 * - the first deposit may only be made by the pool owner; shares minted equal
 *   the larger of the two raw amounts, and each amount must fit in max supply
 *
 * A new share asset and the pool (and an optional first deposit) are one
 * transaction. The new asset id and pool id come from `get_next_object_id`
 * and are only valid if this transaction is the next creator of that object.
 */
import { parseAmount } from './amount';
import {
  CORE_ASSET, GRAPHENE_100_PERCENT, MAX_ASSET_PRECISION, MAX_SHARE_SUPPLY, MAX_SYMBOL_LENGTH,
  NEW_ASSET_PLACEHOLDER, buildAssetCreate, defaultCoreRate, validatePrecision, validateSymbol, wholeToSat,
  type AssetOptionsInput,
} from './asset-ops';
import { OPS_BY_ID, OPS_BY_NAME, type Operation } from './ops';
import { quoteDeposit } from './swap';

/** `asset_issuer_permission_flags::disable_new_supply`. Blocks minting pool shares. */
export const DISABLE_NEW_SUPPLY = 0x400;
/** `asset_issuer_permission_flags::white_list`. Deposit requires the account to be allowed to hold the share asset. */
export const WHITE_LIST_FLAG = 0x02;
export const DEFAULT_SHARE_PRECISION = 8;
/** 0.2% — stored as 20 hundredths of a percent. */
export const DEFAULT_TAKER_FEE_TEXT = '0.2';
/** 0% — new pools start with no withdrawal fee. */
export const DEFAULT_WITHDRAWAL_FEE_TEXT = '0';

export class PoolInputError extends Error {
  readonly en: string;
  constructor(zh: string, en: string) {
    super(zh);
    this.name = 'PoolInputError';
    this.en = en;
  }
}

function fail(zh: string, en: string): never {
  throw new PoolInputError(zh, en);
}

export interface Bilingual {
  zh: string;
  en: string;
}

export interface ShareAssetSnapshot {
  id: string;
  symbol: string;
  precision: number;
  issuer: string;
  /** Integer supply. Empty when the chain did not return it. */
  currentSupply: string;
  maxSupply: string;
  marketIssued: boolean;
  predictionMarket: boolean;
  boundPoolId: string | null;
  flags: number;
}

export interface PoolAssetRef {
  id: string;
  symbol: string;
  precision: number;
}

export interface PoolCreateDraft {
  accountId: string;
  assetA: PoolAssetRef | null;
  assetB: PoolAssetRef | null;
  takerFeeText: string;
  withdrawalFeeText: string;
  shareMode: 'new' | 'existing';
  newSymbol: string;
  newPrecision: number;
  newMaxSupplyWhole: string;
  newDescription: string;
  nextAssetId: string | null;
  existing: ShareAssetSnapshot | null;
  isLifetime: boolean;
  nextPoolId: string | null;
  deposit: boolean;
  depositAText: string;
  depositBText: string;
  /** Raw balances of the ordered assets, when known. */
  balanceA?: string | null;
  balanceB?: string | null;
}

export interface PoolCreateBuilt {
  operations: Operation[];
  tagged: [string, Record<string, unknown>][];
  assetA: PoolAssetRef;
  assetB: PoolAssetRef;
  shareAssetId: string;
  shareSymbol: string;
  sharePrecision: number;
  maxSupply: bigint;
  takerFeePercent: number;
  withdrawalFeePercent: number;
  /** Predicted pool id when the first deposit is included. */
  poolId: string | null;
  deposit: { amountA: bigint; amountB: bigint; shares: bigint } | null;
  steps: Bilingual[];
}

const ASSET_ID = /^1\.3\.(\d+)$/;
const POOL_ID = /^1\.19\.\d+$/;
const ACCOUNT_ID = /^1\.2\.\d+$/;

export function assetInstance(id: string): bigint {
  const m = ASSET_ID.exec(id);
  if (!m) fail('资产 ID 无效', 'Invalid asset id');
  return BigInt(m[1]!);
}

/** Lower object id becomes asset A, matching the chain's `asset_a < asset_b` rule. */
export function orderPoolAssets<T extends { id: string }>(x: T, y: T): [T, T] {
  if (x.id === y.id) fail('流动池的两种资产不能相同', 'The two pool assets must be different');
  return assetInstance(x.id) < assetInstance(y.id) ? [x, y] : [y, x];
}

export function formatPoolFeePercent(raw: number): string {
  if (!Number.isInteger(raw) || raw < 0) return '—';
  const whole = Math.floor(raw / 100);
  const frac = raw % 100;
  if (frac === 0) return `${whole}%`;
  if (frac % 10 === 0) return `${whole}.${frac / 10}%`;
  return `${whole}.${String(frac).padStart(2, '0')}%`;
}

export function parsePoolFeePercent(raw: string, which: 'taker' | 'withdrawal'): number {
  const label = which === 'taker'
    ? { zh: '兑换手续费', en: 'Swap fee' }
    : { zh: '提取手续费', en: 'Withdrawal fee' };
  const t = String(raw ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(t)) fail(`${label.zh}格式无效`, `${label.en} format is invalid`);
  const [i, f = ''] = t.split('.');
  if (f.length > 2) fail(`${label.zh}最多两位小数(最小 0.01%)`, `${label.en} can have at most two decimal places (minimum 0.01%)`);
  const n = Number(i) * 100 + Number((f + '00').slice(0, 2));
  if (!Number.isInteger(n) || n < 0 || n > GRAPHENE_100_PERCENT) {
    fail(`${label.zh}须在 0–100% 之间`, `${label.en} must be between 0% and 100%`);
  }
  return n;
}

/** A 5+ character symbol avoids the short-symbol fee tiers. `BTS` + `CNY` → `BTS.CNY`. */
export function suggestShareSymbol(symbolA: string, symbolB: string): string {
  const clean = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const a = clean(symbolA);
  const b = clean(symbolB);
  if (!a || !b) return '';
  const dotted = `${a}.${b}`;
  if (dotted.length >= 5 && dotted.length <= MAX_SYMBOL_LENGTH) return dotted;
  let plain = `${a}${b}LP`;
  if (plain.length < 5) plain = `${plain}SHARE`.slice(0, 8);
  if (plain.length > MAX_SYMBOL_LENGTH) plain = plain.slice(0, MAX_SYMBOL_LENGTH);
  if (!/^[A-Z]/.test(plain)) plain = `L${plain}`.replace(/[^A-Z0-9]/g, '').slice(0, MAX_SYMBOL_LENGTH);
  if (!/[A-Z0-9]$/.test(plain)) plain = `${plain.slice(0, MAX_SYMBOL_LENGTH - 1)}X`;
  return plain;
}

/** Largest whole-token max supply that still fits in the chain integer limit. */
export function defaultShareSupplyWhole(precision: number): string {
  if (!Number.isInteger(precision) || precision < 0 || precision > MAX_ASSET_PRECISION) return '';
  return (MAX_SHARE_SUPPLY / 10n ** BigInt(precision)).toString();
}

export function shareAssetIssues(
  asset: ShareAssetSnapshot,
  accountId: string,
  assetA: string,
  assetB: string,
): Bilingual[] {
  const issues: Bilingual[] = [];
  if (!ASSET_ID.test(asset.id)) issues.push({ zh: '份额资产 ID 无效', en: 'The share asset id is invalid' });
  if (!asset.symbol) issues.push({ zh: '份额资产符号无效', en: 'The share asset symbol is invalid' });
  if (asset.issuer !== accountId) {
    issues.push({ zh: '份额资产必须由当前账户发行', en: 'The share asset must be issued by this account' });
  }
  if (asset.marketIssued || asset.predictionMarket) {
    issues.push({ zh: '份额资产不能是智能资产或预测市场', en: 'The share asset cannot be a smartcoin or a prediction market' });
  }
  if (asset.currentSupply === '') {
    issues.push({ zh: '无法确认份额资产供应量为 0', en: 'Could not confirm that the share asset supply is zero' });
  } else if (!/^\d+$/.test(asset.currentSupply) || BigInt(asset.currentSupply) !== 0n) {
    issues.push({ zh: '份额资产供应量必须为 0', en: 'The share asset supply must be zero' });
  }
  if (asset.boundPoolId) {
    issues.push({
      zh: `该资产已经绑定了流动池 ${asset.boundPoolId}`,
      en: `This asset is already bound to pool ${asset.boundPoolId}`,
    });
  }
  if ((asset.flags & DISABLE_NEW_SUPPLY) !== 0) {
    issues.push({ zh: '该资产已禁止增发,不能作为份额资产', en: 'This asset cannot mint new supply, so it cannot be a share asset' });
  }
  if ((asset.flags & WHITE_LIST_FLAG) !== 0) {
    issues.push({ zh: '份额资产不能开启白名单,否则无法持有新铸出的份额', en: 'The share asset cannot have the whitelist flag, or new shares cannot be held' });
  }
  if (!/^\d+$/.test(asset.maxSupply) || BigInt(asset.maxSupply) <= 0n) {
    issues.push({ zh: '份额资产的最大供应量必须大于 0', en: 'The share asset max supply must be greater than 0' });
  }
  if (ASSET_ID.test(assetA) && (asset.id === assetA || asset.id === assetB)) {
    issues.push({ zh: '份额资产不能与池中的资产相同', en: 'The share asset cannot be the same as either pool asset' });
  }
  return issues;
}

function taggedOp(name: string, data: Record<string, unknown>): [string, Record<string, unknown>] {
  return [name, data];
}

function toOperation(pair: [string, Record<string, unknown>]): Operation {
  const id = OPS_BY_NAME.get(pair[0])?.id;
  if (id == null) throw new Error(`未知操作 ${pair[0]}`);
  return [id, pair[1]];
}

const FEE = { amount: 0, asset_id: CORE_ASSET };

/**
 * `strict` is for the submit path. A half-filled form returns null instead of an error.
 * Invalid values (bad fee, ineligible share asset, unsorted pair that is actually the same asset) always throw.
 */
export function compilePoolCreate(draft: PoolCreateDraft, strict: boolean): PoolCreateBuilt | null {
  if (!ACCOUNT_ID.test(draft.accountId)) fail('账户 ID 无效', 'Invalid account id');
  const taker = parsePoolFeePercent(draft.takerFeeText, 'taker');
  const withdrawal = parsePoolFeePercent(draft.withdrawalFeeText, 'withdrawal');
  if (!draft.assetA || !draft.assetB) {
    if (!strict) return null;
    fail('请选择资产 A 和资产 B', 'Choose asset A and asset B');
  }
  const [assetA, assetB] = orderPoolAssets(draft.assetA, draft.assetB);
  if (!Number.isInteger(assetA.precision) || assetA.precision < 0 || assetA.precision > MAX_ASSET_PRECISION) {
    fail('资产 A 的精度无效', 'Asset A precision is invalid');
  }
  if (!Number.isInteger(assetB.precision) || assetB.precision < 0 || assetB.precision > MAX_ASSET_PRECISION) {
    fail('资产 B 的精度无效', 'Asset B precision is invalid');
  }

  let shareAssetId = '';
  let shareSymbol = '';
  let sharePrecision = 0;
  let maxSupply = 0n;
  const tagged: [string, Record<string, unknown>][] = [];
  const steps: Bilingual[] = [];

  if (draft.shareMode === 'new') {
    const symbolText = draft.newSymbol.trim();
    if (symbolText) validateSymbol(symbolText);
    if (!draft.isLifetime) {
      if (!strict) return null;
      fail(
        '创建份额资产需要终身会员。可以改用当前账户已发行的合格资产,或先升级为终身会员。',
        'Creating a share asset requires a lifetime member. Use an eligible asset this account already issued, or upgrade the account first.',
      );
    }
    if (!symbolText) {
      if (!strict) return null;
      fail('请填写份额资产符号', 'Enter a share-asset symbol');
    }
    const symbol = validateSymbol(symbolText);
    const precision = validatePrecision(draft.newPrecision);
    const whole = draft.newMaxSupplyWhole.trim();
    if (!whole) {
      if (!strict) return null;
      fail('请填写份额资产的最大供应量', 'Enter the share asset max supply');
    }
    maxSupply = wholeToSat(whole, precision);
    if (!draft.nextAssetId || !ASSET_ID.test(draft.nextAssetId)) {
      fail('无法确定新份额资产的编号,请稍后重试', 'Could not determine the new share asset id. Try again.');
    }
    if (draft.nextAssetId === assetA.id || draft.nextAssetId === assetB.id) {
      fail('新份额资产的编号与池中资产冲突,请稍后重试', 'The new share asset id collides with a pool asset. Try again.');
    }
    const options: AssetOptionsInput = {
      maxSupply,
      marketFeePercent: 0,
      maxMarketFee: 0n,
      issuerPermissions: 0x01,
      flags: 0,
      description: draft.newDescription.trim().slice(0, 200),
      coreExchangeRate: defaultCoreRate(precision, NEW_ASSET_PLACEHOLDER),
    };
    const created = buildAssetCreate({
      issuer: draft.accountId,
      symbol,
      precision,
      options,
      bitasset: null,
      predictionMarket: false,
    });
    tagged.push(taggedOp('asset_create', created[1] as Record<string, unknown>));
    shareAssetId = draft.nextAssetId;
    shareSymbol = symbol;
    sharePrecision = precision;
    steps.push({
      zh: `创建份额资产 ${symbol}(精度 ${precision},最大供应 ${whole}),预计编号 ${shareAssetId}`,
      en: `Create share asset ${symbol} (precision ${precision}, max supply ${whole}), expected id ${shareAssetId}`,
    });
  } else {
    if (!draft.existing) {
      if (!strict) return null;
      fail('请选择一个已有的份额资产', 'Choose an existing share asset');
    }
    const issues = shareAssetIssues(draft.existing, draft.accountId, assetA.id, assetB.id);
    if (issues.length) fail(issues.map((i) => i.zh).join('；'), issues.map((i) => i.en).join('; '));
    shareAssetId = draft.existing.id;
    shareSymbol = draft.existing.symbol;
    sharePrecision = draft.existing.precision;
    maxSupply = BigInt(draft.existing.maxSupply);
    steps.push({
      zh: `使用已有份额资产 ${shareSymbol} (${shareAssetId})`,
      en: `Use existing share asset ${shareSymbol} (${shareAssetId})`,
    });
  }

  const poolData: Record<string, unknown> = {
    fee: FEE,
    account: draft.accountId,
    asset_a: assetA.id,
    asset_b: assetB.id,
    share_asset: shareAssetId,
    taker_fee_percent: taker,
    withdrawal_fee_percent: withdrawal,
    extensions: [],
  };
  tagged.push(taggedOp('liquidity_pool_create', poolData));
  steps.push({
    zh: `创建流动池 ${assetA.symbol} / ${assetB.symbol},兑换费 ${formatPoolFeePercent(taker)},提取费 ${formatPoolFeePercent(withdrawal)},份额 ${shareSymbol}`,
    en: `Create pool ${assetA.symbol} / ${assetB.symbol}, swap fee ${formatPoolFeePercent(taker)}, withdrawal fee ${formatPoolFeePercent(withdrawal)}, share ${shareSymbol}`,
  });

  let deposit: PoolCreateBuilt['deposit'] = null;
  let poolId: string | null = null;
  if (draft.deposit) {
    const aText = draft.depositAText.trim();
    const bText = draft.depositBText.trim();
    if (!aText || !bText) {
      if (!strict) return null;
      fail('首笔注资需要同时填写两种资产的数量', 'The first deposit needs an amount of each asset');
    }
    if (!draft.nextPoolId || !POOL_ID.test(draft.nextPoolId)) {
      fail('无法确定新流动池的编号。可以先创建池子,再到池页面注资。', 'Could not determine the new pool id. Create the pool first, then deposit from the pool page.');
    }
    const amountA = parseAmount(aText, assetA.precision);
    const amountB = parseAmount(bText, assetB.precision);
    const quoted = quoteDeposit({
      id: draft.nextPoolId,
      asset_a: assetA.id,
      asset_b: assetB.id,
      balance_a: 0,
      balance_b: 0,
      share_asset: shareAssetId,
      taker_fee_percent: taker,
      withdrawal_fee_percent: withdrawal,
      virtual_value: 0,
    }, amountA, amountB, 0n, maxSupply);
    if (draft.balanceA != null && draft.balanceA !== '' && amountA > BigInt(draft.balanceA)) {
      fail(`${assetA.symbol} 余额不足`, `Not enough ${assetA.symbol}`);
    }
    if (draft.balanceB != null && draft.balanceB !== '' && amountB > BigInt(draft.balanceB)) {
      fail(`${assetB.symbol} 余额不足`, `Not enough ${assetB.symbol}`);
    }
    poolId = draft.nextPoolId;
    deposit = { amountA, amountB, shares: quoted.shares };
    tagged.push(taggedOp('liquidity_pool_deposit', {
      fee: FEE,
      account: draft.accountId,
      pool: poolId,
      amount_a: { amount: amountA.toString(), asset_id: assetA.id },
      amount_b: { amount: amountB.toString(), asset_id: assetB.id },
      extensions: [],
    }));
    steps.push({
      zh: `首笔注入 ${aText} ${assetA.symbol} + ${bText} ${assetB.symbol},预计获得份额 ${quoted.shares.toString()}(链上取两边数量的较大值)`,
      en: `Initial deposit ${aText} ${assetA.symbol} + ${bText} ${assetB.symbol}, estimated shares ${quoted.shares.toString()} (the chain uses the larger raw amount)`,
    });
  }

  const operations = tagged.map(toOperation);
  assertPoolCreateBundle(operations);
  return {
    operations,
    tagged,
    assetA,
    assetB,
    shareAssetId,
    shareSymbol,
    sharePrecision,
    maxSupply,
    takerFeePercent: taker,
    withdrawalFeePercent: withdrawal,
    poolId,
    deposit,
    steps,
  };
}

export function poolCreateFeeLabel(name: string): Bilingual {
  if (name === 'asset_create') return { zh: '创建份额资产', en: 'Create the share asset' };
  if (name === 'liquidity_pool_create') return { zh: '创建流动池', en: 'Create the pool' };
  if (name === 'liquidity_pool_deposit') return { zh: '首笔注资', en: 'Initial deposit' };
  return { zh: name, en: name };
}

/** Structural checks that do not need chain state. Used before preview and broadcast. */
export function assertPoolCreateShape(d: Record<string, unknown>): void {
  if (!ACCOUNT_ID.test(String(d.account ?? ''))) throw new Error('创建流动池的账户无效');
  const a = String(d.asset_a ?? '');
  const b = String(d.asset_b ?? '');
  const s = String(d.share_asset ?? '');
  if (!ASSET_ID.test(a) || !ASSET_ID.test(b)) throw new Error('流动池资产 ID 无效');
  if (!ASSET_ID.test(s)) throw new Error('流动池份额资产 ID 无效');
  if (a === b) throw new Error('流动池的两种资产不能相同');
  if (assetInstance(a) >= assetInstance(b)) throw new Error('资产 A 的编号必须小于资产 B');
  if (s === a || s === b) throw new Error('份额资产不能与池中资产相同');
  const taker = Number(d.taker_fee_percent);
  const withdrawal = Number(d.withdrawal_fee_percent);
  if (!Number.isInteger(taker) || taker < 0 || taker > GRAPHENE_100_PERCENT) throw new Error('兑换手续费须在 0–100% 之间');
  if (!Number.isInteger(withdrawal) || withdrawal < 0 || withdrawal > GRAPHENE_100_PERCENT) throw new Error('提取手续费须在 0–100% 之间');
}

function opData(op: Operation): Record<string, unknown> {
  return op[1] as Record<string, unknown>;
}

function opNameOf(op: Operation): string {
  return OPS_BY_ID.get(op[0])?.name ?? '';
}

/** Ordering rules for a wallet transaction that creates a pool. */
export function assertPoolCreateBundle(ops: Operation[]): void {
  const creates = ops.filter((op) => opNameOf(op) === 'liquidity_pool_create');
  if (creates.length > 1) throw new Error('一笔交易只能创建一个流动池');
  if (creates.length !== 1) return;
  assertPoolCreateShape(opData(creates[0]!));
  const assetCreates = ops.filter((op) => opNameOf(op) === 'asset_create');
  if (assetCreates.some((op) => opData(op).bitasset_opts || opData(op).is_prediction_market)) {
    throw new Error('份额资产不能是智能资产');
  }
  const createAt = ops.findIndex((op) => opNameOf(op) === 'liquidity_pool_create');
  const assetAt = ops.findIndex((op) => opNameOf(op) === 'asset_create');
  if (assetAt >= 0 && assetAt > createAt) throw new Error('创建份额资产必须排在创建流动池之前');
  const deposits = ops.filter((op) => opNameOf(op) === 'liquidity_pool_deposit');
  if (deposits.length > 1) throw new Error('创建流动池时只能附带一笔注资');
  if (deposits.length === 1) {
    const depAt = ops.findIndex((op) => opNameOf(op) === 'liquidity_pool_deposit');
    if (depAt < createAt) throw new Error('注资必须排在创建流动池之后');
    const c = opData(creates[0]!);
    const dep = opData(deposits[0]!);
    const amountA = dep.amount_a as { asset_id?: string } | undefined;
    const amountB = dep.amount_b as { asset_id?: string } | undefined;
    if (String(amountA?.asset_id ?? '') !== String(c.asset_a) || String(amountB?.asset_id ?? '') !== String(c.asset_b)) {
      throw new Error('注资资产必须与流动池的两种资产一致');
    }
  }
}
