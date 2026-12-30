/**
 * BitShares native liquidity-pool swap (liquidity_pool_exchange, op 63) — exact quote.
 * Mirrors bitshares-core libraries/chain/liquidity_pool_evaluator.cpp (exchange evaluator)
 * and database::calculate_market_fee (db_market.cpp). All integer maths in BigInt
 * (the chain uses int64 / uint128 with floor division; new counter balance rounds UP).
 */
export interface SwapAssetOptions {
  flags: number;
  market_fee_percent: number;
  max_market_fee: string | number;
  extensions?: { taker_fee_percent?: number } | unknown[];
  whitelist_markets?: string[];
  blacklist_markets?: string[];
  /** Account ids allowed to whitelist holders. Non-empty means the asset can restrict who may hold it. */
  whitelist_authorities?: string[];
}
export interface SwapAsset { id: string; symbol: string; precision: number; options: SwapAssetOptions }
export interface PoolObject {
  id: string;
  asset_a: string;
  asset_b: string;
  balance_a: string | number;
  balance_b: string | number;
  share_asset: string;
  taker_fee_percent: number;
  withdrawal_fee_percent: number;
  virtual_value: string | number;
  /** Present when the node was asked for pool statistics. */
  statistics?: Record<string, unknown>;
}
export interface Quote {
  poolId: string;
  sellAsset: string;
  receiveAsset: string;
  amountToSell: bigint;
  /** market fee of the sold asset (maker side), kept from the input */
  makerMarketFee: bigint;
  poolReceives: bigint;
  /** output before pool taker fee */
  delta: bigint;
  poolTakerFee: bigint;
  poolPays: bigint;
  /** market fee of the received asset (taker side) */
  takerMarketFee: bigint;
  /** what the account actually receives (must be >= min_to_receive) */
  receive: bigint;
  balanceIn: bigint;
  balanceOut: bigint;
  /** price impact from the curve alone, in basis points (fees excluded) */
  priceImpactBps: number;
  /** total shortfall vs spot price incl. all fees, in basis points */
  totalCostBps: number;
}

const HUNDRED = 10000n; // GRAPHENE_100_PERCENT
const CHARGE_MARKET_FEE = 0x01;

export const big = (v: string | number | bigint): bigint => (typeof v === 'bigint' ? v : BigInt(typeof v === 'number' ? Math.trunc(v) : String(v)));
const instance = (id: string) => Number(id.split('.')[2]);
/** pool asset order: asset_a has the smaller object id */
export function sortPair(x: string, y: string): [string, string] {
  return instance(x) < instance(y) ? [x, y] : [y, x];
}

function takerExt(o: SwapAssetOptions): number | undefined {
  const e = o.extensions as { taker_fee_percent?: number } | undefined;
  return e && !Array.isArray(e) && typeof e.taker_fee_percent === 'number' ? e.taker_fee_percent : undefined;
}

/** database::calculate_market_fee */
export function marketFee(asset: SwapAsset, amount: bigint, isMaker: boolean): bigint {
  const o = asset.options;
  if (!(o.flags & CHARGE_MARKET_FEE)) return 0n;
  if (isMaker && o.market_fee_percent === 0) return 0n;
  const tfp = takerExt(o);
  if (!isMaker && tfp === 0) return 0n;
  const pct = isMaker ? o.market_fee_percent : tfp ?? o.market_fee_percent;
  let fee = (amount * BigInt(pct)) / HUNDRED;
  const max = big(o.max_market_fee);
  if (fee > max) fee = max;
  return fee;
}

/** hardfork core-2350 market white/black lists (both assets). Returns an error text or null. */
export function marketRestriction(a: SwapAsset, b: SwapAsset): string | null {
  const chk = (x: SwapAsset, other: SwapAsset) => {
    const wl = x.options.whitelist_markets ?? [], bl = x.options.blacklist_markets ?? [];
    if (wl.length && !wl.includes(other.id)) return `${x.symbol} 不允许与 ${other.symbol} 交易(市场白名单)`;
    if (bl.includes(other.id)) return `${x.symbol} 禁止与 ${other.symbol} 交易(市场黑名单)`;
    return null;
  };
  return chk(a, b) ?? chk(b, a);
}

/** Exact on-chain result of liquidity_pool_exchange for the given pool state. Throws like the evaluator would. */
export function quoteExchange(pool: PoolObject, sellAssetId: string, amountToSell: bigint, assets: Record<string, SwapAsset>): Quote {
  if (amountToSell <= 0n) throw new Error('卖出数量必须大于 0');
  const balA = big(pool.balance_a), balB = big(pool.balance_b);
  if (balA <= 0n || balB <= 0n) throw new Error('流动池尚未注资(余额为 0)');
  const sellIsA = sellAssetId === pool.asset_a;
  if (!sellIsA && sellAssetId !== pool.asset_b) throw new Error('该流动池不包含卖出资产');
  const inAsset = assets[sellAssetId], outId = sellIsA ? pool.asset_b : pool.asset_a, outAsset = assets[outId];
  if (!inAsset || !outAsset) throw new Error('缺少资产参数');
  const vv = big(pool.virtual_value);
  const makerMarketFee = marketFee(inAsset, amountToSell, true);
  if (makerMarketFee >= amountToSell) throw new Error('卖出资产的市场手续费过高');
  const poolReceives = amountToSell - makerMarketFee;
  const balIn = sellIsA ? balA : balB, balOut = sellIsA ? balB : balA;
  const newIn = balIn + poolReceives;
  const newOut = (vv + newIn - 1n) / newIn; // round up
  if (newOut > balOut) throw new Error('Internal error (new balance > old)');
  const delta = balOut - newOut;
  const poolTakerFee = (delta * BigInt(pool.taker_fee_percent)) / HUNDRED;
  const poolPays = delta - poolTakerFee;
  const takerMarketFee = marketFee(outAsset, poolPays, false);
  const receive = poolPays - takerMarketFee;
  const bps = (num: bigint, den: bigint) => (den === 0n ? 0 : Number(((den - num) * 1000000n) / den) / 100);
  // ideal (spot) output for the same input: amount * balOut / balIn
  const spotForPoolReceives = (poolReceives * balOut) / balIn;
  const spotForInput = (amountToSell * balOut) / balIn;
  return {
    poolId: pool.id, sellAsset: sellAssetId, receiveAsset: outId, amountToSell, makerMarketFee, poolReceives, delta, poolTakerFee, poolPays, takerMarketFee, receive,
    balanceIn: balIn, balanceOut: balOut,
    priceImpactBps: Math.max(0, bps(delta, spotForPoolReceives)),
    totalCostBps: Math.max(0, bps(receive, spotForInput)),
  };
}

/** Quote every pool, best (largest receive) first; pools that would fail carry .error. */
export function rankPools(pools: PoolObject[], sellAssetId: string, amountToSell: bigint, assets: Record<string, SwapAsset>): { pool: PoolObject; quote?: Quote; error?: string }[] {
  const res = pools.map((pool) => {
    try {
      return { pool, quote: quoteExchange(pool, sellAssetId, amountToSell, assets) };
    } catch (e) {
      return { pool, error: (e as Error).message };
    }
  });
  return res.sort((x, y) => (x.quote && y.quote ? (y.quote.receive > x.quote.receive ? 1 : y.quote.receive < x.quote.receive ? -1 : 0) : x.quote ? -1 : y.quote ? 1 : 0));
}

/** min_to_receive for a slippage tolerance in basis points (floor, never below 1). */
export function minToReceive(receive: bigint, slippageBps: number): bigint {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 5000) throw new Error('滑点范围 0%–50%');
  const m = (receive * BigInt(10000 - slippageBps)) / 10000n;
  return m < 1n ? 1n : m;
}

/** Reverse an executed exchange back to the pool state just before it (for verification against history). */
export function preExchangeState(post: PoolObject, sellAssetId: string, amountToSell: bigint, received: bigint, fees: [bigint, bigint, bigint]): PoolObject {
  const [maker, takerMarket] = fees;
  const sellIsA = sellAssetId === post.asset_a;
  let a = big(post.balance_a), b = big(post.balance_b);
  if (sellIsA) { a -= amountToSell - maker; b += received + takerMarket; } else { b -= amountToSell - maker; a += received + takerMarket; }
  return { ...post, balance_a: a.toString(), balance_b: b.toString(), virtual_value: (a * b).toString() };
}

export const PRICE_IMPACT_WARN_BPS = 300;
export const PRICE_IMPACT_HIGH_BPS = 1000;

export interface DepositQuote {
  poolId: string;
  paidA: bigint;
  paidB: bigint;
  shares: bigint;
  shareAsset: string;
  initial: boolean;
}

export interface WithdrawQuote {
  poolId: string;
  shares: bigint;
  shareAsset: string;
  receiveA: bigint;
  receiveB: bigint;
  feeA: bigint;
  feeB: bigint;
  fullExit: boolean;
}

const HUNDRED_PCT = 10000n;

/** Exact on-chain result of liquidity_pool_deposit (core evaluator). */
export function quoteDeposit(pool: PoolObject, amountA: bigint, amountB: bigint, shareSupply: bigint, maxSupply: bigint): DepositQuote {
  if (amountA <= 0n || amountB <= 0n) throw new Error('注资数量必须大于 0');
  const balA = big(pool.balance_a), balB = big(pool.balance_b);
  if ((balA === 0n) !== (balB === 0n)) throw new Error('流动池余额异常');
  if ((balA === 0n) !== (shareSupply === 0n)) throw new Error('份额供给与池余额不一致');
  if (shareSupply >= maxSupply) throw new Error('份额资产已达到最大供给');
  if (balA === 0n) {
    const shares = amountA > amountB ? amountA : amountB;
    if (shares > maxSupply) throw new Error('首次注资数量不能超过份额资产的最大供给');
    return { poolId: pool.id, paidA: amountA, paidB: amountB, shares, shareAsset: pool.share_asset, initial: true };
  }
  const maxNew = maxSupply - shareSupply;
  const ifA = (shareSupply * amountA) / balA;
  const ifB = (shareSupply * amountB) / balB;
  let neu = ifA < ifB ? ifA : ifB;
  if (neu > maxNew) neu = maxNew;
  if (neu <= 0n) throw new Error('按当前比例注资得到的份额为 0,请增加数量');
  const paidA = (neu * balA + shareSupply - 1n) / shareSupply; // round up
  const paidB = (neu * balB + shareSupply - 1n) / shareSupply;
  if (paidA > amountA || paidB > amountB) throw new Error('注资数量不足以按池内比例分配');
  return { poolId: pool.id, paidA, paidB, shares: neu, shareAsset: pool.share_asset, initial: false };
}

/** Suggested amount of the other side so it is not the limiting factor (round up). */
export function proportionalDeposit(pool: PoolObject, knownIsA: boolean, known: bigint): bigint {
  if (known <= 0n) return 0n;
  const balA = big(pool.balance_a), balB = big(pool.balance_b);
  if (balA <= 0n || balB <= 0n) return 0n;
  return knownIsA ? (known * balB + balA - 1n) / balA : (known * balA + balB - 1n) / balB;
}

/** Exact on-chain result of liquidity_pool_withdraw (core evaluator). */
export function quoteWithdraw(pool: PoolObject, shareAmount: bigint, shareSupply: bigint): WithdrawQuote {
  if (shareAmount <= 0n) throw new Error('赎回份额必须大于 0');
  const balA = big(pool.balance_a), balB = big(pool.balance_b);
  if (balA <= 0n || balB <= 0n) throw new Error('流动池尚未注资');
  if (shareSupply < shareAmount) throw new Error('赎回份额超过当前供给');
  if (shareSupply === shareAmount) {
    return { poolId: pool.id, shares: shareAmount, shareAsset: pool.share_asset, receiveA: balA, receiveB: balB, feeA: 0n, feeB: 0n, fullExit: true };
  }
  let a = (shareAmount * balA) / shareSupply;
  let b = (shareAmount * balB) / shareSupply;
  if (a >= balA || b >= balB) throw new Error('内部错误:赎回超过池余额');
  const feeA = (a * BigInt(pool.withdrawal_fee_percent)) / HUNDRED_PCT;
  const feeB = (b * BigInt(pool.withdrawal_fee_percent)) / HUNDRED_PCT;
  if (feeA > a || feeB > b) throw new Error('撤出费率过高');
  a -= feeA; b -= feeB;
  if (a <= 0n && b <= 0n) throw new Error('赎回结果为 0,请增加份额');
  return { poolId: pool.id, shares: shareAmount, shareAsset: pool.share_asset, receiveA: a, receiveB: b, feeA, feeB, fullExit: false };
}
