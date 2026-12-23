/**
 * Limit-order create helpers: permanent expiration and on_fill take-profit.
 * Chain units follow BitShares: GRAPHENE_100_PERCENT = 10000, and
 * time_point_sec::maximum is 2106-02-07T06:28:15.
 */

export const GRAPHENE_100_PERCENT = 10_000;
export const LIMIT_ORDER_EXPIRATION_MAX = '2106-02-07T06:28:15';
export const TAKE_PROFIT_EXPIRATION_MAX_SEC = 0xffff_ffff;
export const CORE_ASSET_ID = '1.3.0';

/** Asset whose symbol is exactly `symbol`. Prefix hits such as USD1 are ignored. */
export function assetWithExactSymbol<T extends { symbol: string }>(rows: Array<T | null | undefined> | null | undefined, symbol: string): T | null {
  const want = String(symbol ?? '').trim().toUpperCase();
  if (!want || !rows) return null;
  for (const row of rows) {
    if (row && String(row.symbol).toUpperCase() === want) return row;
  }
  return null;
}

export type TakeProfitMode = 'none' | 'once' | 'loop';

export interface TakeProfitInput {
  mode: Exclude<TakeProfitMode, 'none'>;
  spreadPercent: number;
  sizePercent: number;
  expirationSeconds: number;
  feeAssetId?: string;
}

export interface TakeProfitAction {
  fee_asset_id: string;
  spread_percent: number;
  size_percent: number;
  expiration_seconds: number;
  repeat: boolean;
  extensions: [];
}

const CHAIN_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

export function isPermanentExpiration(expiration: string | null | undefined): boolean {
  const raw = String(expiration ?? '').trim().replace(/Z$/, '').slice(0, 19);
  return raw === LIMIT_ORDER_EXPIRATION_MAX;
}

/** Days from `now`, or the chain maximum when `days` is `'forever'`. */
export function limitOrderExpiration(days: number | 'forever', now = Date.now()): string {
  if (days === 'forever') return LIMIT_ORDER_EXPIRATION_MAX;
  const d = Math.max(1, Math.min(365, Math.floor(Number(days) || 28)));
  return new Date(now + d * 86400_000).toISOString().slice(0, 19);
}

export function takeProfitExpirationSeconds(days: number | 'forever'): number {
  if (days === 'forever') return TAKE_PROFIT_EXPIRATION_MAX_SEC;
  const d = Math.max(1, Math.min(365, Math.floor(Number(days) || 28)));
  return d * 86400;
}

/** Human percent (`1` = 1%) to Graphene hundredths of a percent. */
export function parseGraphenePercent(raw: string, label: string, max = GRAPHENE_100_PERCENT): number {
  const t = String(raw ?? '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new Error(`${label}格式不正确`);
  const [i, f = ''] = t.split('.') as [string, string?];
  const n = Number(i) * 100 + Number((f + '00').slice(0, 2));
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${label}必须大于 0`);
  if (n > max) throw new Error(`${label}不能超过 ${max / 100}%`);
  return n;
}

export function formatGraphenePercent(units: number): string {
  const n = Number(units);
  if (!Number.isFinite(n)) return String(units);
  const pct = n / 100;
  return Number.isInteger(pct) ? String(pct) : pct.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export function buildTakeProfitAction(input: TakeProfitInput): TakeProfitAction {
  const spread = Number(input.spreadPercent);
  const size = Number(input.sizePercent);
  const seconds = Number(input.expirationSeconds);
  if (!Number.isInteger(spread) || spread <= 0 || spread > 0xffff) throw new Error('止盈价差必须大于 0');
  if (!Number.isInteger(size) || size <= 0 || size > GRAPHENE_100_PERCENT) throw new Error('止盈数量须在 0% 到 100% 之间');
  if (!Number.isInteger(seconds) || seconds <= 0 || seconds > TAKE_PROFIT_EXPIRATION_MAX_SEC) throw new Error('止盈有效期必须大于 0 秒');
  const fee = input.feeAssetId ?? CORE_ASSET_ID;
  if (!/^1\.3\.\d+$/.test(fee)) throw new Error('止盈手续费资产无效');
  return {
    fee_asset_id: fee,
    spread_percent: spread,
    size_percent: size,
    expiration_seconds: seconds,
    repeat: input.mode === 'loop',
    extensions: [],
  };
}

export function takeProfitFromOnFill(onFill: unknown): TakeProfitAction | null {
  if (!Array.isArray(onFill) || !onFill.length) return null;
  const first = onFill[0];
  const data = Array.isArray(first) ? first[1] : first;
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.spread_percent == null || d.size_percent == null || d.expiration_seconds == null) return null;
  return {
    fee_asset_id: String(d.fee_asset_id ?? CORE_ASSET_ID),
    spread_percent: Number(d.spread_percent),
    size_percent: Number(d.size_percent),
    expiration_seconds: Number(d.expiration_seconds),
    repeat: d.repeat === true,
    extensions: [],
  };
}

export function buildLimitOrderCreate(input: {
  seller: string;
  sellAmount: string;
  sellAssetId: string;
  receiveAmount: string;
  receiveAssetId: string;
  expiration: string;
  fillOrKill: boolean;
  takeProfit?: TakeProfitInput | null;
}): ['limit_order_create', Record<string, unknown>] {
  if (!/^1\.2\.\d+$/.test(input.seller)) throw new Error('挂单账户无效');
  if (!CHAIN_TIME.test(input.expiration)) throw new Error('挂单须指定过期时间');
  const data: Record<string, unknown> = {
    fee: { amount: 0, asset_id: CORE_ASSET_ID },
    seller: input.seller,
    amount_to_sell: { amount: String(input.sellAmount), asset_id: input.sellAssetId },
    min_to_receive: { amount: String(input.receiveAmount), asset_id: input.receiveAssetId },
    expiration: input.expiration.slice(0, 19),
    fill_or_kill: !!input.fillOrKill,
    extensions: input.takeProfit
      ? { on_fill: [[0, buildTakeProfitAction(input.takeProfit)]] }
      : [],
  };
  return ['limit_order_create', data];
}

export function takeProfitSummary(action: TakeProfitAction, lang: 'zh' | 'en' = 'zh'): string {
  const kind = action.repeat
    ? (lang === 'en' ? 'repeating take profit' : '循环止盈')
    : (lang === 'en' ? 'one-time take profit' : '一次性止盈');
  const spread = formatGraphenePercent(action.spread_percent);
  const size = formatGraphenePercent(action.size_percent);
  const life = action.expiration_seconds >= TAKE_PROFIT_EXPIRATION_MAX_SEC
    ? (lang === 'en' ? 'never expires' : '永久')
    : (lang === 'en' ? `${Math.round(action.expiration_seconds / 86400)} d` : `${Math.round(action.expiration_seconds / 86400)} 天`);
  return lang === 'en'
    ? `${kind}, spread ${spread}%, size ${size}%, ${life}`
    : `${kind}，价差 ${spread}%，数量 ${size}%，${life}`;
}
